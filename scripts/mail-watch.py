#!/usr/bin/env python3
# Colisée's mail watcher: sends Colisée the mails of your Gmail label 🛒, Amazon's and Fnac's recent mails, the tracking mails
# of Vinted, Leboncoin and the carriers, and the parcel mails of the shops you labelled a mail of lately, one by one (POST /api/capture, site "mail"). Colisée's mail readers (api/_lib/mail.ts) turn a shop's
# mail into its order, and a carrier's into steps of the order with that parcel number; the others are left alone.
# It runs on the Pi every 30 minutes by day, then at 00:00, 02:00 and 06:00 (papyrus/pi/setup-colisee-mail.sh), and on the Mac
# as its backup (npm run schedule, dev.vumble.colisee-mail.plist): a quarter of an hour after each of the Pi's daytime
# runs and until 23:15, only when the Pi did not check. Usage's Watchers card can make either check less often, or not at
# all: a start that comes too early then ends at once. `--dev` sends to `npm run dev`, which also keeps each mail in captures/mail/ to
# write readers from.
#
# Gmail is read over IMAP with an app password (https://myaccount.google.com/apppasswords), the mails with BODY.PEEK so
# they stay unread. Where it finds the logins:
#   the Pi   ~/colisee-mail/gmail, two lines: your address, then the app password; the Colisée key in
#            ~/colisee-mail/auth-header ("authorization: Bearer <key>")
#   the Mac  the Keychain item "colisee-gmail" (its account is your address); the Colisée key is OWNER_KEY in
#            .env.local; --dev needs no key
#
#   mail-watch.py            the mails not sent before (their Gmail ids are kept in sent.json, see HOME)
#   mail-watch.py --again    every mail again (after a reader was added or changed)
#   mail-watch.py --trash    also moves the tracking mails Colisée used to Gmail's Trash (30 days to undo), and Vinted's
#                            and Leboncoin's notices (your ad is online), never the label's nor a mail you must act on.
#                            Amazon's, Fnac's and the shops': those of a parcel on its way or delivered, once used
#   mail-watch.py --backup   only if no machine checked the mails lately (20 minutes, longer when the Pi is set to
#                            check less often)
#
# On a Mac, a mail with the code of a parcel to collect becomes a reminder in Apple Reminders (the place, the code, the
# last day), as does one that something sold ("Send <item>" for Vinted's, "Confirm <item>" for Leboncoin's, the last
# day), and then goes to the Trash with --trash. Leboncoin's mail with the QR code to drop a parcel off makes "Send
# <item>", ticks "Confirm <item>" and stays until the parcel is sent. The Pi has no Reminders: it leaves those mails to
# the Mac, which looks for them even when the Pi checked the rest.
#
# The Mac also sends the carriers' texts of the last week (site "text"), read by a small app of their own
# (scripts/texts/, npm run texts): their steps join the orders, and their codes become reminders too. Texts stay in Messages.
#
#   mail-watch.py --dev      to npm run dev (http://127.0.0.1:5195) rather than colisee.vumble.dev
#
# Python 3.7 or later, standard library only (the Pi runs Volumio's Debian).
import argparse
import base64
import calendar
import email
import email.policy
import email.utils
import imaplib
import json
import os
import re
import socket
import subprocess
import sys
import time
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
# Amazon's and Fnac's recent mails, outside the label too (Fnac's from its customer service: the others are adverts).
RECENT_QUERY = 'from:(amazon OR service-clientele@fnac.com) newer_than:%sd' % os.environ.get('COLISEE_MAIL_DAYS', '30')
# A shop's mails of a parcel (by their subject), which never go to the label, when the label has a mail of that shop from
# the last SHOP_DAYS days: your order.
SHOP_QUERY = (
    'from:(%s) subject:(expédié OR expédiée OR expédition OR envoyé OR envoyée OR "en route" OR transit OR colis OR suivi'
    ' OR livré OR livrée OR livraison OR shipped OR shipment OR "on the way" OR "on its way" OR dispatched OR tracking'
    ' OR "out for delivery" OR delivered) newer_than:30d'
)
SHOP_DAYS = 60
# Senders that are no shop of their own: people's addresses.
PEOPLE = re.compile(r'@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|orange|free|sfr|laposte|wanadoo)\.')
# The mails to make a reminder of (a pick-up code, something you sold), whatever machine read the others.
REMIND_QUERY = (
    'from:(vinted OR leboncoin OR chronopost OR pickup OR mondialrelay)'
    ' {"code de retrait" subject:"s\'est vendu" subject:"QR code"}'
    ' newer_than:%sd' % os.environ.get('COLISEE_MAIL_DAYS', '30')
)
MAC = 'darwin' == sys.platform
# The Gmail label put on the mails this machine handed to Colisée and it took something from (or made a reminder of).
HANDLED = 'colisee/mac' if MAC else 'colisee/pi'
# Empty: its date says when this machine last checked.
CHECKED = os.path.join(HOME, 'checked')
# Left by Usage's listener when you press "run now" there: a check of everything, whatever the times chosen. Older than
# this many seconds, it was for a run that never came.
ASKED = os.path.join(HOME, 'asked')
ASKED_LASTS = 10 * 60
# Left by mail-idle.py when a mail came in: a check now, whatever the times chosen (on the Mac, still a backup's).
CAME = os.path.join(HOME, 'came')
# The app that reads the carriers' texts: the job that starts it, and the file it writes them in.
TEXTS_JOB = 'dev.vumble.colisee-texts'
TEXTS = os.path.expanduser('~/Library/Caches/colisee-mail/texts.json')
BATCH = 20
# --backup: a check this recent was another machine's (the Mac's own last one is 30 minutes old); longer when the Pi was
# set to check less often.
LATELY = 20 * 60
# How much earlier than its time a check may come: the Pi's timer starts up to a minute late, a check takes a few.
EARLY = 5 * 60
# Seconds to wait for an answer. A Mac that goes to sleep in the middle of a check loses its connection to Gmail, and
# with no limit the check would wait for hours, with no other one starting meanwhile.
PATIENCE = 60
# Seconds before it tries again.
PAUSE = 15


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
        sys.exit('Problem: no Gmail login: ~/colisee-mail/gmail on the Pi, the Keychain item "colisee-gmail" on the Mac.')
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


def owner_header():
    """The Colisée key as a header: the Pi's file, else OWNER_KEY in the repo's .env.local (the Mac)."""
    path = os.path.join(HOME, 'auth-header')
    if os.path.exists(path):
        with open(path) as file:
            name, value = file.read().strip().split(': ', 1)
        return {name: value}
    env = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.env.local')
    with open(env) as file:
        found = re.search(r'^OWNER_KEY=["\']?([^"\'\n]+)', file.read(), re.M)
    if not found:
        sys.exit('Problem: no OWNER_KEY in %s' % env)
    return {'authorization': 'Bearer ' + found.group(1).strip()}


def last_check(target, auth):
    """
    How many minutes ago a machine last checked the mails, if that was lately, the version of Colisée's orders (None when
    it gives none), and how often each machine should check: {'pi': minutes, 'mac': minutes}, 0 for never.
    """
    request = urllib.request.Request(target + '?open=mail', headers=auth)
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=30) as answer:
                known = json.load(answer)
            break
        except urllib.error.HTTPError:
            raise
        except OSError:
            # A Mac just awake has no network for some seconds.
            if 5 == attempt:
                raise
            time.sleep(10)
    at, version, pace = known.get('readAt'), known.get('version'), known.get('every') or {}
    if not at:
        return None, version, pace
    ago = time.time() - calendar.timegm(time.strptime(at[:19], '%Y-%m-%dT%H:%M:%S'))
    lately = max(LATELY, (pace.get('pi', 0) - 10) * 60)
    return (round(ago / 60) if ago < lately else None), version, pace


def too_early(pace):
    """Why this machine should not check now, by the time chosen for it on Usage; None when it should."""
    minutes = pace.get('mac' if MAC else 'pi')
    if minutes is None:
        return None
    if 0 == minutes:
        return 'turned off on Usage'
    if not os.path.exists(CHECKED):
        return None
    ago = time.time() - os.path.getmtime(CHECKED)
    if 0 <= ago < minutes * 60 - EARLY:
        return 'checked %d min ago, set to every %d min' % (round(ago / 60), minutes)
    return None


def note_checked():
    """Notes that this machine just checked, for the next time it starts."""
    os.makedirs(HOME, exist_ok=True)
    with open(CHECKED, 'w'):
        pass
    for done in (ASKED, CAME):
        if os.path.exists(done):
            os.remove(done)


def is_asked():
    """Whether you just pressed "run now" on Usage. It stays so until a check ends, so one cut off tries again in full."""
    return os.path.exists(ASKED) and time.time() - os.path.getmtime(ASKED) < ASKED_LASTS


def has_come():
    """Whether a mail just came in (mail-idle.py); so until a check ends, like a press of "run now"."""
    return os.path.exists(CAME) and time.time() - os.path.getmtime(CAME) < ASKED_LASTS


def is_waiting(sent, of, version):
    """
    Whether that mail or text already got "waiting" with Colisée's orders as they are: sending it again would get the same
    answer, after reading all the orders (0.7 MB each time, of the 10 GB a month the apps share).
    """
    return version is not None and version == sent.get('waiting:' + of)


def wait(sent, of, version):
    """Notes that it waits, to send it again once Colisée's orders changed."""
    if version is not None:
        sent['waiting:' + of] = version


def deployment(version):
    """Which Colisée that is: the version of its orders starts with it."""
    return version.split('.')[0]


def is_settled(sent, of, source, version):
    """
    Whether a mail needs no sending now: Colisée took what it tells, or it waits. One outside the label that Colisée found
    nothing in is sent once more to each new Colisée, whose readers may know its words by then.
    """
    if of not in sent:
        return is_waiting(sent, of, version)
    return bool(sent[of]) or 'label' == source or version is None or deployment(version) == sent.get('unread:' + of)


# Makes a reminder in the default list, due all day on the last day to do it: name, notes, year, month, day.
REMINDER = '''
on run argv
    tell application "Reminders"
        set made to make new reminder at end of default list with properties {name:item 1 of argv, body:item 2 of argv}
        if 5 is (count of argv) then
            set lastDay to current date
            set time of lastDay to 0
            set day of lastDay to 1
            set year of lastDay to (item 3 of argv as integer)
            set month of lastDay to (item 4 of argv as integer)
            set day of lastDay to (item 5 of argv as integer)
            set allday due date of made to lastDay
        end if
        return id of made
    end tell
end run
'''


def tick(reminder):
    """Marks a reminder this script made as done. One you ticked or deleted since is left as it is."""
    command = ['osascript', '-e', 'tell application "Reminders" to set completed of reminder id "%s" to true' % reminder]
    try:
        done = 0 == subprocess.run(command, capture_output=True, text=True, timeout=120).returncode
    except subprocess.TimeoutExpired:
        done = False
    say('  reminder %s' % ('ticked' if done else 'not ticked, gone or no answer'))


def shown(name):
    """A reminder's name for the log, without the code it may end with: codes are only in Reminders."""
    return name if name.startswith(('Send ', 'Confirm ')) else name.split(': ')[0]


def told_of(answer):
    """What Colisée made of a mail or a text, for the log: " [new order]", " [shipped]", or nothing."""
    told = 'new order' if answer.get('added') else answer.get('stage')
    return ' [%s]' % told if told else ''


def reminder_of(answer):
    """
    The reminder a mail or a text asks for: what it is of (a parcel's number, a sale's key), its name, its notes and its
    last day. A parcel with no code in writing gives none: its mail stays.
    """
    parcel, sale, told = answer.get('collect'), answer.get('send'), answer.get('remind')
    if told:
        return told['of'], told['name'], told['notes'], told.get('until')
    if parcel and parcel.get('code'):
        place = parcel.get('place') or 'the pick-up point'
        # Carriers write their points in capitals.
        place = place.title() if place.isupper() else place
        notes = [parcel.get('title') or 'A parcel', parcel.get('address'), 'Parcel %s' % parcel['number']]
        return parcel['number'], 'Collect at %s: %s' % (place, parcel['code']), notes, parcel.get('until')
    if sale:
        sold = 'Sold to %s' % sale['person'] if sale.get('person') else 'Sold'
        hour = 'Before about %s on the last day' % sale['hour'] if sale.get('hour') else None
        code = 'The QR code to show is in the mail, still in your inbox' if sale.get('keep') else None
        do = 'Confirm' if 'confirm' == sale.get('step') else 'Send'
        return sale['key'], '%s %s' % (do, sale['title']), [sold, hour, code, sale.get('url')], sale.get('until')
    return None


def remind(answer):
    """
    Makes the reminder a mail or a text asks for, once per parcel or sale (a parcel's text after its mail, or its second
    mail, "still waiting", makes none); says whether there is one.
    """
    wanted = reminder_of(answer)
    if not wanted:
        return False
    of, name, notes, until = wanted
    path = os.path.join(HOME, 'reminders.json')
    made = {}
    if os.path.exists(path):
        with open(path) as file:
            made = json.load(file)
    if of in made:
        return True
    command = ['osascript', '-', name, '\n'.join(filter(None, notes))]
    if until:
        command += until.split('-')
    try:
        ran = subprocess.run(command, input=REMINDER, capture_output=True, text=True, timeout=120)
        problem = ran.stderr.strip() if ran.returncode else None
    except subprocess.TimeoutExpired:
        problem = 'Reminders did not answer (macOS may be asking to allow it)'
    if problem:
        say('Problem: no reminder for %s yet, tried again next time: %s' % (of, problem[:200]))
        return False
    made[of] = ran.stdout.strip()
    # A sale with its drop-off code is confirmed: the reminder to confirm it is done with.
    settles = (answer.get('send') or {}).get('settles')
    for key in [key for key in made if settles and key.startswith(settles)]:
        tick(made.pop(key))
    os.makedirs(HOME, exist_ok=True)
    with open(path + '.new', 'w') as file:
        json.dump(made, file)
    os.replace(path + '.new', path)
    say('  reminder made: %s' % shown(name))
    return True


def shops_of(imap, label):
    """
    The domains that sent the label's mails of the last SHOP_DAYS days, people's left out: a shop often tells of the order
    from one address and of its parcel from another.
    """
    imap.select(quoted(label), readonly=True)
    _, found = imap.uid('SEARCH', 'X-GM-RAW', quoted('newer_than:%dd' % SHOP_DAYS))
    uids = found[0].split()
    if not uids:
        return []
    _, lines = imap.uid('FETCH', b','.join(uids), '(BODY.PEEK[HEADER.FIELDS (FROM)])')
    senders = set()
    for line in lines:
        if isinstance(line, tuple):
            header = email.message_from_bytes(line[1], policy=email.policy.default)
            senders.add(email.utils.parseaddr(str(header['from'] or ''))[1].lower())
    shops = [one for one in senders if re.match(r'^[\w.+-]+@[\w.-]+$', one) and not PEOPLE.search(one)]
    # Without its mail-only parts: "service.example.fr" as "example.fr", "mail.example.co.uk" as "example.co.uk".
    return sorted({re.search(r'[\w-]+\.(?:(?:co|com|org)\.)?[\w-]+$', one).group(0) for one in shops})


def watch(imap, folder, search, source, sent, again, target, auth, trash, version, skip=()):
    """
    Sends the folder's mails that match the search and were not sent before (but those in `skip`); returns the Gmail
    ids of all the mails it found.
    """
    imap.select(quoted(folder), readonly=not trash)
    if search[-1].isascii():
        _, found = imap.uid('SEARCH', *search)
    else:
        # Gmail tells "expédié" from "expedie", and IMAP takes accents only on a line of their own.
        imap.literal = search[-1][1:-1].replace('\\"', '"').encode()
        _, found = imap.uid('SEARCH', 'CHARSET', 'UTF-8', *search[:-1])
    uids = found[0].split()
    ids = gmail_ids(imap, uids)
    todo = [
        uid
        for uid in uids
        if uid in ids
        and ids[uid] not in skip
        and (again or not is_settled(sent, ids[uid], source, version))
    ]
    say('%s: %d mails, %d to send' % (source, len(uids), len(todo)))
    to_trash, handled = [], []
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
                    sys.exit('Problem: Colisée refused the key.')
                continue
            # A parcel to collect, a sale to confirm or send: once its reminder is made, its mail has nothing more to
            # say, unless it holds the code to send it with: that one stays, and is sent again until the parcel is.
            mail = '%s: %s' % (capture['body']['from'], capture['body']['subject'][:70])
            if answer.get('read'):
                handled.append(uid)
            if MAC and remind(answer):
                if not answer.get('read'):
                    handled.append(uid)
                if (answer.get('send') or {}).get('keep'):
                    wait(sent, ids[uid], version)
                    continue
                if trash:
                    to_trash.append(uid)
                else:
                    sent[ids[uid]] = 1
                continue
            # A tracking or Amazon mail whose order Colisée does not have yet (the site not read since it was bought), or
            # whose parcel you have to collect or send, is sent again when Colisée's orders changed, until the order is
            # there, the parcel collected or sent, or the mail older than the search. One whose reminder could not be
            # made is sent again each time.
            if 'label' != source and answer.get('waiting'):
                if not (MAC and reminder_of(answer)):
                    wait(sent, ids[uid], version)
                    say('  %s %s' % ('left for the Mac' if reminder_of(answer) else 'no order yet for', mail))
                continue
            if answer.get('read'):
                say('  read %s%s' % (mail, told_of(answer)))
                # Amazon's, Fnac's or a shop's mail of an order stays, and so does the one with a locker's code; their other
                # parcel mails go.
                # One read only by a number in it stays when it may hold more (a code, a carrier's question).
                is_step = source not in ('recent', 'shop') or answer.get('stage') in ('shipped', 'delivered', 'done')
                if trash and is_step and not answer.get('keep'):
                    to_trash.append(uid)
                    continue
            else:
                say('  nothing in %s' % mail)
                if 'label' != source and version is not None:
                    sent['unread:' + ids[uid]] = deployment(version)
            sent[ids[uid]] = answer.get('read', 0)
    # Only with --trash, which opens the folder to change it: labelled before the move, after which these ids are gone.
    if trash and handled:
        imap.create(quoted(HANDLED))
        imap.uid('STORE', b','.join(handled), '+X-GM-LABELS', '(%s)' % quoted(HANDLED))
    if to_trash:
        trash_folder = next(raw for flags, raw, _ in folders(imap) if '\\Trash' in flags)
        imaplib.Commands.setdefault('MOVE', ('SELECTED',))
        imap.uid('MOVE', b','.join(to_trash), quoted(trash_folder))
        # Noted only now: when the connection drops before this, the next check sends them again and moves them.
        sent.update((ids[uid], 1) for uid in to_trash)
        say('  %d moved to the Trash' % len(to_trash))
    return set(ids.values())


def carriers_texts():
    """The carriers' texts of the last week, from the app that may read your messages; none when it is not there."""
    if not MAC or not os.path.exists(os.path.expanduser('~/Library/LaunchAgents/%s.plist' % TEXTS_JOB)):
        return []
    if os.path.exists(TEXTS):
        os.remove(TEXTS)
    # Started by macOS rather than from here: the permission to read messages is the app's own, not Python's.
    subprocess.run(['launchctl', 'kickstart', 'gui/%d/%s' % (os.getuid(), TEXTS_JOB)], capture_output=True)
    until = time.time() + PATIENCE / 2
    while not os.path.exists(TEXTS):
        if until < time.time():
            say('Problem: Colisée Texts gave no answer')
            return []
        time.sleep(0.2)
    with open(TEXTS) as file:
        answer = json.load(file)
    os.remove(TEXTS)
    if answer.get('problem'):
        say('Problem: %s' % answer['problem'])
    return answer['texts']


def watch_texts(sent, again, target, auth, version):
    """Sends the carriers' texts not sent before, after the mails: a mail tells the same parcel's last day too."""
    texts = carriers_texts()
    ids = {text['id']: 'text:' + text['id'] for text in texts}
    todo = [
        text
        for text in texts
        if again or (ids[text['id']] not in sent and not is_waiting(sent, ids[text['id']], version))
    ]
    if texts:
        say('texts: %d from carriers, %d to send' % (len(texts), len(todo)))
    for text in todo:
        body = {name: text[name] for name in ('from', 'date', 'text')}
        try:
            answer = send(target, auth, {'site': 'text', 'body': body})
        except urllib.error.HTTPError as error:
            say('  text from %s refused (%d): %s' % (text['from'], error.code, error.read()[:200]))
            if 401 == error.code:
                sys.exit('Problem: Colisée refused the key.')
            continue
        if reminder_of(answer) and not remind(answer):
            continue
        # No order has its parcel's number yet: sent again when Colisée's orders changed, until one does or the text is
        # a week old.
        if answer.get('waiting'):
            wait(sent, ids[text['id']], version)
            say('  no order yet for a text from %s' % text['from'])
            continue
        if answer.get('read'):
            say('  read a text from %s' % text['from'])
        sent[ids[text['id']]] = answer.get('read', 0)


def main():
    parser = argparse.ArgumentParser(description="Sends Colisée your order mails.")
    parser.add_argument('--again', action='store_true', help='send every mail again')
    parser.add_argument('--trash', action='store_true', help='move the tracking mails Colisée used to the Trash')
    parser.add_argument('--backup', action='store_true', help='only if no machine checked the mails lately')
    parser.add_argument('--dev', action='store_true', help='send to npm run dev')
    options = parser.parse_args()

    target = DEV if options.dev else LIVE
    auth = {} if options.dev else owner_header()
    only_reminders = False
    minutes, version, pace = last_check(target, auth)
    now = time.strftime('%d %b %H:%M')
    # What you start yourself always checks: the Mac's own job is the one with --backup, the Pi has only its timer.
    asked, came = is_asked(), has_come()
    early = too_early(pace) if not asked and not came and not options.again and not options.dev and (options.backup or not MAC) else None
    if early:
        say('%s: skipped, %s' % (now, early) if MAC else 'Skipped, %s' % early)
        return
    if asked:
        say('%s: asked on Usage, reading the mails' % now)
    elif came and not options.backup:
        say('%s: a mail came, reading the mails' % now if MAC else 'A mail came, reading the mails')
    elif options.backup:
        if minutes is not None and not MAC:
            say('%s: checked %d min ago, nothing to do' % (now, minutes))
            return
        if minutes is not None:
            say('%s: checked %d min ago, looking only for what to remind you of' % (now, minutes))
            only_reminders = True
        else:
            say('%s: no check lately, reading the mails' % now)
    state = os.path.join(HOME, 'sent-dev.json' if options.dev else 'sent.json')
    sent = {}
    if os.path.exists(state):
        with open(state) as file:
            sent = json.load(file)

    address, secret = credentials()
    socket.setdefaulttimeout(PATIENCE)
    imap = imaplib.IMAP4_SSL('imap.gmail.com')
    imap.login(address, secret)
    try:
        listed = folders(imap)
        label = next((raw for _, raw, name in listed if name.split('/')[-1].strip() == LABEL), None)
        every = next(raw for flags, raw, _ in listed if '\\All' in flags)
        # The label's mails are never moved, even when a tracking search finds them too.
        labelled = set()
        if only_reminders:
            if label:
                imap.select(quoted(label), readonly=True)
                labelled = set(gmail_ids(imap, imap.uid('SEARCH', 'ALL')[1][0].split()).values())
            search = ['X-GM-RAW', quoted(REMIND_QUERY)]
            watch(imap, every, search, 'tracking', sent, options.again, target, auth, options.trash, version, labelled)
            watch_texts(sent, options.again, target, auth, version)
            note_checked()
            return
        if label:
            labelled = watch(imap, label, ['ALL'], 'label', sent, options.again, target, auth, False, version)
        else:
            say('No label %s in this Gmail.' % LABEL)
        recent = ['X-GM-RAW', quoted(RECENT_QUERY)]
        labelled |= watch(
            imap, every, recent, 'recent', sent, options.again, target, auth, options.trash, version, labelled
        )
        search = ['X-GM-RAW', quoted(TRACKING_QUERY)]
        labelled |= watch(
            imap, every, search, 'tracking', sent, options.again, target, auth, options.trash, version, labelled
        )
        shops = shops_of(imap, label) if label else []
        if shops:
            search = ['X-GM-RAW', quoted(SHOP_QUERY % ' OR '.join(shops))]
            watch(imap, every, search, 'shop', sent, options.again, target, auth, options.trash, version, labelled)
        watch_texts(sent, options.again, target, auth, version)
        note_checked()
        # Done: Colisée shows when the mails were last checked.
        try:
            send(target, auth, {'site': 'mail', 'checked': True})
        except (urllib.error.URLError, OSError) as error:
            say('Could not tell Colisée the check is done: %s' % error)
    finally:
        os.makedirs(HOME, exist_ok=True)
        # A mail or text that got its answer waits no more, nor is one read at last to be sent again.
        sent = {
            of: told
            for of, told in sent.items()
            if not (of.startswith('waiting:') and of[8:] in sent or of.startswith('unread:') and sent.get(of[7:]))
        }
        with open(state + '.new', 'w') as file:
            json.dump(sent, file)
        os.replace(state + '.new', state)
        imap.logout()


def keep_trying(tries):
    """
    Checks the mails, again when the connection was lost: the Mac went to sleep in the middle, or has no network yet.
    Time stands still for this script while the Mac sleeps, so it tries again once the Mac is awake.
    """
    for left in reversed(range(tries)):
        try:
            return main()
        except (OSError, imaplib.IMAP4.abort) as error:
            if 0 == left:
                raise
            say('Cut off (%s), trying again' % error)
            time.sleep(PAUSE)


if '__main__' == __name__:
    try:
        keep_trying(3 if '--backup' in sys.argv else 1)
    except (OSError, imaplib.IMAP4.error) as error:
        sys.exit('Problem: %s' % error)
