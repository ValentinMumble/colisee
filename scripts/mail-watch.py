#!/usr/bin/env python3
# Colisée's mail watcher: sends Colisée the mails of your Gmail label 🛒, Amazon's recent mails, and the tracking mails
# of Vinted, Leboncoin and the carriers, one by one (POST /api/capture, site "mail"). Colisée's mail readers (api/_lib/mail.ts) turn a shop's
# mail into its order, and a carrier's into steps of the order with that parcel number; the others are left alone.
# It runs on the Pi every 30 minutes by day and every 4 hours at night (papyrus/pi/setup-colisee-mail.sh). On the Mac,
# `--dev` sends to `npm run dev`, which also keeps each mail in captures/mail/ to write readers from.
#
# Gmail is read over IMAP with an app password (https://myaccount.google.com/apppasswords), the mails with BODY.PEEK so
# they stay unread. Where it finds the logins:
#   the Pi   ~/colisee-mail/gmail, two lines: your address, then the app password; the Colisée key in
#            ~/colisee-mail/auth-header ("authorization: Bearer <key>")
#   the Mac  the Keychain item "colisee-gmail" (its account is your address); --dev needs no key
#
#   mail-watch.py            the mails not sent before (their Gmail ids are kept in sent.json, see HOME)
#   mail-watch.py --again    every mail again (after a reader was added or changed)
#   mail-watch.py --trash    also moves the tracking mails Colisée used to Gmail's Trash (30 days to undo), never the
#                            label's
#   mail-watch.py --dev      to npm run dev (http://127.0.0.1:5195) rather than colisee.vumble.dev
#
# Python 3.7 or later, standard library only (the Pi runs Volumio's Debian).
import argparse
import base64
import email
import email.policy
import email.utils
import imaplib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

# Where it keeps the Gmail ids it sent (and on the Pi its logins): ~/colisee-mail, on the Mac a cache folder.
HOME = os.path.expanduser(
    os.environ.get('COLISEE_MAIL_DIR', '~/Library/Caches/colisee-mail' if 'darwin' == sys.platform else '~/colisee-mail')
)
LIVE = 'https://colisee.vumble.dev/api/capture'
DEV = 'http://127.0.0.1:5195/api/capture'
# The label whose mails are orders (its last part, for a label under another one).
LABEL = os.environ.get('COLISEE_MAIL_LABEL', '🛒')
# The tracking mails of Vinted, Leboncoin and the carriers, from the last 30 days (COLISEE_MAIL_DAYS, to read older
# ones once): the steps of orders under way.
TRACKING_QUERY = (
    'from:(vinted OR leboncoin OR colissimo OR laposte OR chronopost OR pickup OR mondialrelay OR dpd OR ups OR dhl'
    ' OR gls OR colisprive OR relaiscolis OR inpost) newer_than:%sd' % os.environ.get('COLISEE_MAIL_DAYS', '30')
)
# Amazon's recent mails, outside the label too (never moved to the Trash).
RECENT_QUERY = 'from:amazon newer_than:%sd' % os.environ.get('COLISEE_MAIL_DAYS', '30')
BATCH = 20


def say(*words):
    print(*words, flush=True)


def credentials():
    """Your Gmail address and app password: the Pi's file, else the Mac's Keychain."""
    path = os.path.join(HOME, 'gmail')
    if os.path.exists(path):
        with open(path) as file:
            lines = [line.strip() for line in file if line.strip()]
        return lines[0], lines[1].replace(' ', '')
    found = subprocess.run(['security', 'find-generic-password', '-s', 'colisee-gmail'], capture_output=True, text=True)
    account = re.search(r'"acct"<blob>="([^"]+)"', found.stdout)
    if not account:
        sys.exit('No Gmail login: ~/colisee-mail/gmail on the Pi, the Keychain item "colisee-gmail" on the Mac.')
    secret = subprocess.run(
        ['security', 'find-generic-password', '-s', 'colisee-gmail', '-w'], capture_output=True, text=True
    )
    # Google shows the app password in groups of four letters: the spaces are not part of it.
    return account.group(1), secret.stdout.strip().replace(' ', '')


def folder_name(raw):
    """An IMAP folder's name as written (IMAP spells non-ASCII names in a UTF-7 of its own: "&2D3fUg-" is 🛒)."""
    out, at = [], 0
    while at < len(raw):
        if '&' == raw[at]:
            end = raw.index('-', at)
            chunk = raw[at + 1 : end].replace(',', '/')
            out.append(
                base64.b64decode(chunk + '=' * (-len(chunk) % 4)).decode('utf-16-be') if chunk else '&'
            )
            at = end + 1
        else:
            out.append(raw[at])
            at += 1
    return ''.join(out)


def folders(imap):
    """Each folder: its flags (Gmail marks All Mail \\All and the Trash \\Trash), its IMAP name and its name."""
    _, lines = imap.list()
    found = []
    for line in lines:
        match = re.match(rb'\((?P<flags>[^)]*)\) "[^"]*" (?P<name>.+)$', line)
        if not match:
            continue
        raw = match.group('name').decode()
        raw = raw[1:-1] if raw.startswith('"') else raw
        found.append((match.group('flags').decode(), raw, folder_name(raw)))
    return found


def quoted(name):
    return '"' + name.replace('\\', '\\\\').replace('"', '\\"') + '"'


def gmail_ids(imap, uids):
    """Each mail's Gmail id (the same in every folder), by its IMAP number in this folder."""
    ids = {}
    for start in range(0, len(uids), 500):
        _, lines = imap.uid('FETCH', b','.join(uids[start : start + 500]), '(X-GM-MSGID)')
        for line in lines:
            match = re.search(rb'X-GM-MSGID (\d+) UID (\d+)|UID (\d+) X-GM-MSGID (\d+)', line or b'')
            if match:
                msgid, uid = (match.group(1), match.group(2)) if match.group(1) else (match.group(4), match.group(3))
                ids[uid] = msgid.decode()
    return ids


def content(message, kind):
    part = message.get_body(preferencelist=(kind,))
    try:
        return part.get_content() if part else None
    except (LookupError, ValueError):
        payload = part.get_payload(decode=True) or b''
        return payload.decode('utf-8', 'replace')


def capture_of(msgid, raw, source):
    """What Colisée is sent for one mail: its sender, subject, date and both its texts, at mail://<sender's domain>/."""
    message = email.message_from_bytes(raw, policy=email.policy.default)
    name, address = email.utils.parseaddr(str(message['from'] or ''))
    domain = address.rsplit('@', 1)[-1].lower() or 'unknown'
    try:
        date = email.utils.parsedate_to_datetime(str(message['date'])).isoformat()
    except (TypeError, ValueError):
        date = None
    body = {
        'source': source,
        'from': address,
        'name': name,
        'subject': str(message['subject'] or ''),
        'date': date,
        'text': content(message, 'plain'),
        'html': content(message, 'html'),
    }
    return {'site': 'mail', 'kind': 'mail', 'url': 'mail://%s/%s' % (domain, msgid), 'body': body}


def send(target, auth, capture):
    request = urllib.request.Request(
        target,
        data=json.dumps(capture).encode(),
        headers=dict({'content-type': 'application/json'}, **auth),
        method='POST',
    )
    with urllib.request.urlopen(request, timeout=60) as answer:
        return json.load(answer)


def watch(imap, folder, search, source, sent, again, target, auth, trash, skip=()):
    """
    Sends the folder's mails that match the search and were not sent before (but those in `skip`); returns the Gmail
    ids of all the mails it found.
    """
    imap.select(quoted(folder), readonly=not trash)
    _, found = imap.uid('SEARCH', *search)
    uids = found[0].split()
    ids = gmail_ids(imap, uids)
    todo = [uid for uid in uids if uid in ids and ids[uid] not in skip and (again or ids[uid] not in sent)]
    say('%s: %d mails, %d to send' % (source, len(uids), len(todo)))
    to_trash = []
    for start in range(0, len(todo), BATCH):
        _, lines = imap.uid('FETCH', b','.join(todo[start : start + BATCH]), '(UID BODY.PEEK[])')
        for line in lines:
            if not isinstance(line, tuple):
                continue
            uid = re.search(rb'UID (\d+)', line[0]).group(1)
            capture = capture_of(ids[uid], line[1], source)
            try:
                answer = send(target, auth, capture)
            except urllib.error.HTTPError as error:
                say('  %s refused (%d): %s' % (capture['url'], error.code, error.read()[:200]))
                if 401 == error.code:
                    sys.exit('Colisée refused the key.')
                continue
            # A tracking or Amazon mail whose order Colisée does not have yet (the site not read since it was bought) is
            # sent again each time, until the order is there or the mail is older than the search.
            if 'label' != source and answer.get('waiting'):
                continue
            sent[ids[uid]] = answer.get('read', 0)
            if answer.get('read'):
                say('  read %s: %s' % (capture['body']['from'], capture['body']['subject'][:70]))
                if trash:
                    to_trash.append(uid)
    if to_trash:
        trash_folder = next(raw for flags, raw, _ in folders(imap) if '\\Trash' in flags)
        imaplib.Commands.setdefault('MOVE', ('SELECTED',))
        imap.uid('MOVE', b','.join(to_trash), quoted(trash_folder))
        say('  %d moved to the Trash' % len(to_trash))
    return set(ids.values())


def main():
    parser = argparse.ArgumentParser(description="Sends Colisée your order mails.")
    parser.add_argument('--again', action='store_true', help='send every mail again')
    parser.add_argument('--trash', action='store_true', help='move the tracking mails Colisée used to the Trash')
    parser.add_argument('--dev', action='store_true', help='send to npm run dev')
    options = parser.parse_args()

    target = DEV if options.dev else LIVE
    auth = {}
    if not options.dev:
        with open(os.path.join(HOME, 'auth-header')) as file:
            key, value = file.read().strip().split(': ', 1)
            auth = {key: value}
    state = os.path.join(HOME, 'sent-dev.json' if options.dev else 'sent.json')
    sent = {}
    if os.path.exists(state):
        with open(state) as file:
            sent = json.load(file)

    address, secret = credentials()
    imap = imaplib.IMAP4_SSL('imap.gmail.com')
    imap.login(address, secret)
    try:
        listed = folders(imap)
        label = next((raw for _, raw, name in listed if name.split('/')[-1].strip() == LABEL), None)
        every = next(raw for flags, raw, _ in listed if '\\All' in flags)
        # The label's mails are never moved, even when a tracking search finds them too.
        labelled = set()
        if label:
            labelled = watch(imap, label, ['ALL'], 'label', sent, options.again, target, auth, False)
        else:
            say('No label %s in this Gmail.' % LABEL)
        recent = ['X-GM-RAW', quoted(RECENT_QUERY)]
        labelled |= watch(imap, every, recent, 'recent', sent, options.again, target, auth, False, labelled)
        search = ['X-GM-RAW', quoted(TRACKING_QUERY)]
        watch(imap, every, search, 'tracking', sent, options.again, target, auth, options.trash, labelled)
        # Done: Colisée shows when the mails were last checked.
        try:
            send(target, auth, {'site': 'mail', 'checked': True})
        except (urllib.error.URLError, OSError) as error:
            say('Could not tell Colisée the check is done: %s' % error)
    finally:
        os.makedirs(HOME, exist_ok=True)
        with open(state + '.new', 'w') as file:
            json.dump(sent, file)
        os.replace(state + '.new', state)
        imap.logout()


if '__main__' == __name__:
    main()
