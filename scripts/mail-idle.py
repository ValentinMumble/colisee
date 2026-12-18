#!/usr/bin/env python3
"""
Starts the mail watcher (mail-watch.py, beside this file) as soon as a mail comes in, on the Pi and on the Mac.

One connection stays open to Gmail's All Mail with IMAP IDLE: Gmail says at once when a mail comes in (the label's mails
never pass through the inbox). Your own sent mails and drafts don't count. Once mails stop coming for QUIET seconds,
it leaves the file `came` beside sent.json (a check now, whatever the time chosen on Usage) and starts the watcher:
- on the Pi, the service colisee-mail (papyrus/pi/setup-colisee-mail.sh), which reads all the mails;
- on the Mac, a minute later, the LaunchAgent dev.vumble.colisee-mail (--backup): with the Pi's check just done, it
  looks only for what to make a reminder of; with no check lately (the Pi down), it reads all the mails.
A watcher still running is waited for, so the mail is not missed by a check that started before it.

Gmail ends an IDLE after about 29 minutes, so it starts a new one every RENEW seconds. A lost connection (no network)
is made again, sooner at first, and at once after the Mac slept (its connection is dead by then, though nothing says
so); mails that came meanwhile then start the watcher. The watchers' own times stay, for what comes while this one is
down.
Python 3.7+, standard library only.
"""
import importlib.util
import os
import re
import select
import socket
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('mail_watch', os.path.join(HERE, 'mail-watch.py'))
watch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watch)

# Seconds with no new mail before the check: mails often come in twos (an order, then its invoice).
QUIET = 30
# The longest it waits for mails to stop coming.
QUIET_AT_MOST = 3 * 60
# On the Mac, the Pi's check (started QUIET seconds after the mail, about 15 seconds long) is done by then.
MAC_LATER = 60
RENEW = 25 * 60
# How often it looks at the clock while it waits: a jump longer than SLEPT means the computer slept.
LOOK_EVERY = 60
SLEPT = 2 * 60
# Seconds before connecting again, then twice as long each time, up to the last.
AGAIN = 15
AGAIN_AT_MOST = 5 * 60
# The longest a running watcher is waited for.
RUNNING_AT_MOST = 15 * 60
CAME = os.path.join(watch.HOME, 'came')
JOB = 'gui/%d/dev.vumble.colisee-mail' % os.getuid()
# The id the next mail was to get when the connection was lost: the mails from there on came meanwhile.
last = {'since': None}


def say(*words):
    watch.say(time.strftime('%d %b %H:%M:%S'), *words)


def idle(imap, seconds):
    """
    Waits up to `seconds` for Gmail to say something came in; returns whether it did. The answers are read from the
    socket itself: imaplib has no IDLE, and its reader cannot wait with a limit.
    """
    tag = imap._new_tag()
    sock = imap.sock
    sock.sendall(tag + b' IDLE\r\n')
    received, came, done = b'', False, False
    deadline = time.time() + seconds
    looked = time.time()
    while True:
        if time.time() - looked > SLEPT:
            raise watch.imaplib.IMAP4.abort('the computer slept')
        looked = time.time()
        while b'\r\n' in received:
            line, received = received.split(b'\r\n', 1)
            if re.match(rb'\* \d+ EXISTS', line):
                came = True
            if line.startswith(tag + b' '):
                if not line[len(tag) + 1 :].startswith(b'OK'):
                    raise watch.imaplib.IMAP4.abort(line.decode(errors='replace'))
                return came
        if not done and (came or time.time() >= deadline):
            sock.sendall(b'DONE\r\n')
            done = True
        if not sock.pending():
            wait = watch.PATIENCE if done else min(LOOK_EVERY, max(0, deadline - time.time()))
            ready, _, _ = select.select([sock], [], [], wait)
            if not ready:
                if done:
                    raise watch.imaplib.IMAP4.abort('no answer from Gmail')
                continue
        chunk = sock.recv(65536)
        if not chunk:
            raise watch.imaplib.IMAP4.abort('Gmail closed the connection')
        received += chunk


def next_uid(imap):
    """The id the next mail of the folder will get."""
    _, found = imap.status(watch.quoted(imap.watched), '(UIDNEXT)')
    return int(re.search(rb'UIDNEXT (\d+)', found[0]).group(1))


def new_mails(imap, since):
    """How many mails came from someone else since that id, and the id the next one will get."""
    _, found = imap.uid('SEARCH', 'UID', '%d:*' % since)
    uids = [uid for uid in found[0].split() if int(uid) >= since]
    if not uids:
        return 0, since
    _, lines = imap.uid('FETCH', b','.join(uids), '(X-GM-LABELS)')
    labels = [line for line in lines if isinstance(line, bytes) and b'X-GM-LABELS' in line]
    mails = [line for line in labels if b'\\\\Sent' not in line and b'\\\\Draft' not in line]
    return len(mails), max(int(uid) for uid in uids) + 1


def is_running():
    """Whether the watcher runs now."""
    if watch.MAC:
        shown = subprocess.run(['launchctl', 'print', JOB], capture_output=True, text=True).stdout
        return 'state = running' in shown
    shown = subprocess.run(['systemctl', 'is-active', 'colisee-mail.service'], capture_output=True, text=True).stdout
    return shown.strip() in ('active', 'activating')


def start_watcher():
    """Starts the watcher, once one still running has ended."""
    if watch.MAC:
        time.sleep(MAC_LATER)
    waited = 0
    while is_running() and waited < RUNNING_AT_MOST:
        time.sleep(5)
        waited += 5
    os.makedirs(watch.HOME, exist_ok=True)
    with open(CAME, 'w'):
        pass
    if watch.MAC:
        started = subprocess.run(['launchctl', 'kickstart', JOB], capture_output=True, text=True)
    else:
        command = ['sudo', '-n', 'systemctl', 'start', '--no-block', 'colisee-mail.service']
        started = subprocess.run(command, capture_output=True, text=True)
    if started.returncode:
        say('Problem: could not start the watcher: %s' % (started.stderr or started.stdout).strip())


def listen():
    """Keeps one connection to Gmail, and starts the watcher after each new mail."""
    address, secret = watch.credentials()
    socket.setdefaulttimeout(watch.PATIENCE)
    imap = watch.imaplib.IMAP4_SSL('imap.gmail.com')
    imap.login(address, secret)
    try:
        imap.watched = next(raw for flags, raw, _ in watch.folders(imap) if '\\All' in flags)
        imap.select(watch.quoted(imap.watched), readonly=True)
        since, count = next_uid(imap), 0
        if last['since'] is not None:
            count, _ = new_mails(imap, last['since'])
        say('Listening for new mails')
        while True:
            last['since'] = since
            if not count:
                if not idle(imap, RENEW):
                    continue
                count, since = new_mails(imap, since)
            if not count:
                continue
            first = time.time()
            while time.time() - first < QUIET_AT_MOST and idle(imap, QUIET):
                more, since = new_mails(imap, since)
                count += more
            say('%d new mail%s: starting the watcher' % (count, '' if 1 == count else 's'))
            last['since'] = since
            start_watcher()
            count = 0
    finally:
        try:
            imap.logout()
        except (OSError, watch.imaplib.IMAP4.error):
            pass


if '__main__' == __name__:
    pause = AGAIN
    while True:
        began = time.time()
        try:
            listen()
        except (OSError, watch.imaplib.IMAP4.error) as error:
            # A connection that lasted resets the pause: this is a new loss, not the same one going on.
            if time.time() - began > AGAIN_AT_MOST:
                pause = AGAIN
            say('Cut off (%s), connecting again in %d s' % (error, pause))
            time.sleep(pause)
            pause = min(pause * 2, AGAIN_AT_MOST)
