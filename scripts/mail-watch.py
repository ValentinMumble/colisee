#!/usr/bin/env python3
# Colisée's mail watcher: sends Colisée the mails of your Gmail label 🛒, Amazon's and Fnac's recent mails, the tracking mails
# of Vinted, Leboncoin and the carriers, and the parcel mails of the shops you labelled a mail of lately, one by one (POST /api/capture, site "mail"). Colisée's mail readers (api/_lib/mail.ts) turn a shop's
# mail into its order, and a carrier's into steps of the order with that parcel number; the others are left alone.
# It runs on the Pi every 30 minutes by day, then at 00:00, 02:00 and 06:00 (papyrus/pi/setup-colisee-mail.sh), and at
# once when a mail comes in (mail-idle.py). Usage's Watchers card can make it check less often, or not at all: a start
# that comes too early then ends at once. On the Mac, `--reminders` (npm run schedule, dev.vumble.colisee-mail.plist)
# only makes the reminders the Pi left. `--dev` sends to `npm run dev`, which also keeps each mail in captures/mail/ to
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
#                            Amazon's, Fnac's and the shops': those of a parcel on its way or delivered, and refunds, once used
#   mail-watch.py --reminders   the Mac: makes the reminders the Pi left and copies the Pi's sent.json, nothing else
#
# A mail with the code of a parcel to collect becomes a reminder in Apple Reminders (the place, the code, the last day),
# as does one that something sold ("Send <item>" for Vinted's, "Confirm <item>" for Leboncoin's, the last day), and then
# goes to the Trash with --trash. Leboncoin's mail with the QR code to drop a parcel off makes "Send <item>" with a link
# to the code, and ticks "Confirm <item>". The Pi has no Reminders: it leaves each reminder with Colisée
# (POST {site: "mail", remind}), trashes the mail, and rings the Mac (the doorbell, papyrus/pi/usage-doorbell.py, passes
# the ring to Usage's listener on the Mac), which makes it at once, or when it wakes.
#
#   mail-watch.py --dev      to npm run dev (http://127.0.0.1:5195) rather than colisee.vumble.dev
#
# When the Pi is down, `mail-watch.py --trash` on the Mac (alias colisee-mails-mac in papyrus) does the Pi's whole
# check. It starts from the Pi's sent.json, copied over SSH each time the Mac makes its reminders (once an hour at least),
# so it sends only the mails the Pi had not; the Pi, back, sends those again (harmless: a mail's facts only fill in).
#
# Python 3.7 or later, standard library only (the Pi runs Volumio's Debian).
import argparse
import atexit
import base64
import email
import email.policy
import email.utils
import imaplib
import json
import os
import re
import socket
import ssl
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
# Whose mails the tracking and recent searches are for: Gmail's "from:" also finds a name, which anyone can give themselves
# ("Vinted" <someone@elsewhere.com>).
SENDERS = re.compile(
    r'(^|\.)(vinted\.(fr|com)|leboncoin\.fr|notif-colissimo-laposte\.info|laposte\.fr|colissimo\.fr|chronopost\.(fr|com)'
    r'|pickup\.fr|pkup\.fr|mondialrelay\.(fr|com)|dpd\.(fr|com|de|co\.uk)|ups\.com|dhl\.(com|fr|de)|gls-france\.com'
    r'|gls-group\.(com|eu)|colisprive\.(fr|com)|relaiscolis\.com|inpost\.(fr|com)'
    r'|amazon\.(fr|com|de|co\.uk|es|it|nl|be)|fnac\.com)$'
)
# Senders that are no shop of their own: people's addresses.
PEOPLE = re.compile(r'@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|orange|free|sfr|laposte|wanadoo)\.')
MAC = 'darwin' == sys.platform
# The Gmail label put on the mails this machine handed to Colisée and it took something from (or made a reminder of).
HANDLED = 'colisee/mac' if MAC else 'colisee/pi'
# Empty: its date says when this machine last checked.
CHECKED = os.path.join(HOME, 'checked')
# Left by mail-idle.py when a mail came in: a check now, whatever the times chosen. Older than this many seconds, it was
# for a run that never came.
CAME = os.path.join(HOME, 'came')
CAME_LASTS = 10 * 60
# Left on the Mac by Usage's listener when it starts the job (rung by the Pi, or "run now" on Usage).
ASKED = os.path.join(HOME, 'asked')
# On the Mac, the copy of the Pi's sent.json, taken while the Pi answers, for a check when it does not.
PI_SENT = os.path.join(HOME, 'sent-pi.json')
# The Pi's doorbell, where the watcher rings the Mac once it left reminders for it.
DOORBELL = 'http://127.0.0.1:8092/usage/reminders'
BATCH = 20
# How much earlier than its time a check may come: the Pi's timer starts up to a minute late, a check takes a few.
EARLY = 5 * 60
# Seconds to wait for an answer. A Mac that goes to sleep in the middle of a check loses its connection to Gmail, and
# with no limit the check would wait for hours, with no other one starting meanwhile.
PATIENCE = 60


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


def company(domain):
    """A domain without its mail-only parts: "service.example.fr" as "example.fr", "mail.example.co.uk" as "example.co.uk"."""
    found = re.search(r'[\w-]+\.(?:(?:co|com|org)\.)?[\w-]+$', domain.lower())
    return found.group(0) if found else ''


def is_proven(raw):
    """
    Whether Gmail checked that a mail comes from the domain it shows: anyone can write any sender on a mail. Its verdict is
    the first of these headers, the others came with the mail. A shop with no rule of its own for that (no DMARC) counts
    when it signed the mail, or sent it from its own server.
    """
    message = email.message_from_bytes(raw, policy=email.policy.default)
    sender = company(email.utils.parseaddr(str(message['from'] or ''))[1].rsplit('@', 1)[-1])
    verdict = str((message.get_all('authentication-results') or [''])[0])
    # What is in quotes or brackets may be the sender's own words.
    server, *checks = [part.strip() for part in re.sub(r'"[^"]*"|\([^()]*\)', '', verdict).split(';')]
    if 'mx.google.com' != server or not sender:
        return False
    signed = [
        re.match(r'dkim=pass\s+header\.i=\S*@([\w.-]+)(?:\s|$)', check)
        or re.match(r'spf=pass\s+smtp\.mailfrom=(?:\S*@)?([\w.-]+)$', check)
        for check in checks
    ]
    return any(re.match(r'dmarc=pass\b', check) for check in checks) or any(
        company(found.group(1)) == sender for found in signed if found
    )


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
    """The version of Colisée's orders (None when it gives none), and how often to check: {'pi': minutes}, 0 for never."""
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
    return known.get('version'), known.get('every') or {}


def too_early(pace):
    """Why this machine should not check now, by the time chosen for it on Usage; None when it should."""
    minutes = pace.get('pi')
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
    if os.path.exists(CAME):
        os.remove(CAME)


def copy_pi_sent():
    """On the Mac: copies the Pi's sent.json over SSH (host volumio), when the Pi answers. Says whether it did."""
    os.makedirs(HOME, exist_ok=True)
    copied = subprocess.run(
        ['scp', '-q', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', 'volumio:colisee-mail/sent.json', PI_SENT + '.new'],
        capture_output=True,
        text=True,
    )
    if copied.returncode:
        return False
    os.replace(PI_SENT + '.new', PI_SENT)
    return True


def has_come():
    """Whether a mail just came in (mail-idle.py); so until a check ends, so one cut off tries again."""
    return os.path.exists(CAME) and time.time() - os.path.getmtime(CAME) < CAME_LASTS


# Why a mail stays, for the log.
NO_ORDER = 'Colisée has no order for it yet, tried again when its orders change'
NOT_UNDERSTOOD = 'not understood, tried again after the next update of Colisée'
NOT_PROVEN = 'its sender is not one Colisée expects, or Gmail could not confirm it: check it is not a fake'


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


# Closes Reminders, unless you are in it.
CLOSE = '''
if application "Reminders" is running then
    if not (frontmost of application "Reminders") then tell application "Reminders" to quit
end if
'''


def close_reminders():
    """Closes Reminders once the run is over."""
    try:
        subprocess.run(['osascript', '-e', CLOSE], capture_output=True, timeout=30)
    except subprocess.TimeoutExpired:
        say('  Reminders left open: no answer')


def ask_reminders(command, script=None):
    """Runs a script on Reminders, which opens it; one that was not open before is closed at the end of the run."""
    if subprocess.run(['pgrep', '-x', 'Reminders'], capture_output=True).returncode:
        # Registered again when it was closed since: once is enough.
        atexit.unregister(close_reminders)
        atexit.register(close_reminders)
    return subprocess.run(command, input=script, capture_output=True, text=True, timeout=120)


def tick(reminder):
    """Marks a reminder this script made as done. One you ticked or deleted since is left as it is."""
    command = ['osascript', '-e', 'tell application "Reminders" to set completed of reminder id "%s" to true' % reminder]
    try:
        done = 0 == ask_reminders(command).returncode
    except subprocess.TimeoutExpired:
        done = False
    say('  reminder %s' % ('ticked' if done else 'not ticked, gone or no answer'))


def shown(name):
    """A reminder's name for the log, without the code it may end with: codes are only in Reminders."""
    return name if name.startswith(('Send ', 'Confirm ')) else name.split(': ')[0]


def told_of(answer):
    """What Colisée made of a mail or a text, for the log: " [new order]", " [shipped]", or nothing."""
    told = 'new order' if answer.get('added') else 'refunded' if answer.get('refunded') else answer.get('stage')
    return ' [%s]' % told if told else ''


def why_stays(answer, source, trash):
    """Why a mail Colisée read is not moved to the Trash, for the log; None when it is."""
    # Amazon's, Fnac's or a shop's mail of an order stays, and so does the one with a locker's code; their other parcel
    # mails go, and their refunds once kept on the order.
    # One read only by a number in it stays when it may hold more (a code, a carrier's question).
    is_step = (
        source not in ('recent', 'shop')
        or answer.get('stage') in ('shipped', 'delivered', 'done')
        or answer.get('refunded')
    )
    if 'label' == source:
        return "%s mails are never moved" % LABEL
    if not is_step:
        return 'an order mail, only parcel mails and refunds go'
    if answer.get('keep'):
        return 'it may hold something for you (a code, a question)'
    return None if trash else 'this check was run without --trash'


def tell_left(imap, uids, ids, sent):
    """Names the mails left from earlier checks, outside the label, each with why it is still there."""
    if not uids:
        return
    _, lines = imap.uid('FETCH', b','.join(uids), '(UID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)])')
    for line in lines:
        if not isinstance(line, tuple):
            continue
        of = ids[re.search(rb'UID (\d+)', line[0]).group(1)]
        header = email.message_from_bytes(line[1], policy=email.policy.default)
        address = email.utils.parseaddr(str(header['from'] or ''))[1]
        why = sent.get('why:' + of) or (
            # Mails handled before the reasons were noted.
            NO_ORDER if of not in sent else 'read before' if sent[of] else NOT_UNDERSTOOD
        )
        say('  left %s: %s' % (address, str(header['subject'] or '')[:70]))
        say('    stays: %s' % why)


def reminder_of(answer):
    """
    The reminder a mail or a text asks for: what it is of (a parcel's number, a sale's key), its name, its notes, its
    last day, and the reminders it settles. A parcel with no code, in writing or as a picture, gives none: its mail stays.
    """
    parcel, sale, told = answer.get('collect'), answer.get('send'), answer.get('remind')
    if told:
        return {'of': told['of'], 'name': told['name'], 'notes': told['notes'], 'until': told.get('until')}
    if parcel and (parcel.get('code') or parcel.get('barcode')):
        place = parcel.get('place') or 'the pick-up point'
        # Carriers write their points in capitals.
        place = place.title() if place.isupper() else place
        barcode = 'Code to show: %s' % parcel['barcode'] if parcel.get('barcode') else None
        notes = [parcel.get('title') or 'A parcel', parcel.get('address'), 'Parcel %s' % parcel['number'], barcode]
        name = 'Collect at %s' % place + (': %s' % parcel['code'] if parcel.get('code') else '')
        return {'of': parcel['number'], 'name': name, 'notes': list(filter(None, notes)), 'until': parcel.get('until')}
    if sale:
        sold = 'Sold to %s' % sale['person'] if sale.get('person') else 'Sold'
        hour = 'Before about %s on the last day' % sale['hour'] if sale.get('hour') else None
        code = 'QR code to show: %s' % sale['qrCode'] if sale.get('qrCode') else None
        if sale.get('keep'):
            code = 'The QR code to show is in the mail, still in your inbox'
        do = 'Confirm' if 'confirm' == sale.get('step') else 'Send'
        return {
            'of': sale['key'],
            'name': '%s %s' % (do, sale['title']),
            'notes': list(filter(None, [sold, hour, code, sale.get('url')])),
            'until': sale.get('until'),
            'settles': sale.get('settles'),
        }
    return None


# How many reminders this run left with Colisée for the Mac: the Pi rings it at the end.
left_for_mac = []


def remind(answer, target, auth):
    """
    The reminder a mail or a text asks for: on the Mac, made; on the Pi, left with Colisée for the Mac. Says whether that
    was done (none asked for: False).
    """
    wanted = reminder_of(answer)
    if not wanted:
        return False
    if MAC:
        return make(wanted)
    try:
        send(target, auth, {'site': 'mail', 'remind': wanted})
    except (urllib.error.URLError, OSError) as error:
        say('Problem: could not leave a reminder for the Mac, tried again next time: %s' % error)
        return False
    left_for_mac.append(wanted['of'])
    say('  reminder left for the Mac: %s' % shown(wanted['name']))
    return True


def make(wanted):
    """
    Makes a reminder in Apple Reminders, once per parcel or sale (a parcel's text after its mail, or its second mail,
    "still waiting", makes none); says whether it is there.
    """
    of, name, notes, until = wanted['of'], wanted['name'], wanted['notes'], wanted.get('until')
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
        ran = ask_reminders(command, REMINDER)
        problem = ran.stderr.strip() if ran.returncode else None
    except subprocess.TimeoutExpired:
        problem = 'Reminders did not answer (macOS may be asking to allow it)'
    if problem:
        say('Problem: no reminder for %s yet, tried again next time: %s' % (of, problem[:200]))
        return False
    made[of] = ran.stdout.strip()
    # A sale with its drop-off code is confirmed: the reminder to confirm it is done with.
    settles = wanted.get('settles')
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
    return sorted({company(one.rsplit('@', 1)[-1]) for one in shops})


def watch(imap, folder, search, source, sent, again, target, auth, trash, version, skip=(), senders=None):
    """
    Sends the folder's mails that match the search and were not sent before (but those in `skip`); returns the Gmail
    ids of all the mails it found. With `senders` (whose domains it expects), a mail from anyone else, or that only claims to
    be from one of them, is left alone.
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
    under_label = sum(1 for uid in uids if ids.get(uid) in skip)
    told = ', %d under %s' % (under_label, LABEL) if under_label else ''
    say('%s: %d mails, %d to send%s' % (source, len(uids), len(todo), told))
    if 'label' != source:
        left = [uid for uid in uids if uid in ids and ids[uid] not in skip and uid not in todo]
        tell_left(imap, left, ids, sent)
    to_trash, handled = [], []

    def stays(uid, why):
        # Kept for the next checks, which do not send the mail again but still say why it is there.
        if 'label' != source:
            sent['why:' + ids[uid]] = why
        say('    stays: %s' % why)

    for start in range(0, len(todo), BATCH):
        _, lines = imap.uid('FETCH', b','.join(todo[start : start + BATCH]), '(UID BODY.PEEK[])')
        for line in lines:
            if not isinstance(line, tuple):
                continue
            uid = re.search(rb'UID (\d+)', line[0]).group(1)
            capture = capture_of(ids[uid], line[1], source)
            sender = capture['body']['from'].rsplit('@', 1)[-1].lower()
            if senders and not (senders.search(sender) and is_proven(line[1])):
                say('  not sent %s: %s' % (capture['body']['from'], capture['body']['subject'][:70]))
                stays(uid, NOT_PROVEN)
                sent[ids[uid]] = 0
                if version is not None:
                    sent['unread:' + ids[uid]] = deployment(version)
                continue
            try:
                answer = send(target, auth, capture)
            except urllib.error.HTTPError as error:
                say('  %s refused (%d): %s' % (capture['url'], error.code, error.read()[:200]))
                if 401 == error.code:
                    sys.exit('Problem: Colisée refused the key.')
                say('    stays: tried again at the next check')
                continue
            # A parcel to collect, a sale to confirm or send: once its reminder is made, its mail has nothing more to
            # say, unless it holds the code to send it with: that one stays, and is sent again until the parcel is.
            mail = '%s: %s' % (capture['body']['from'], capture['body']['subject'][:70])
            if answer.get('read'):
                handled.append(uid)
            if remind(answer, target, auth):
                if not answer.get('read'):
                    handled.append(uid)
                # The sender only: a subject may give the code.
                say('    asked for by a mail of %s' % capture['body']['from'])
                if (answer.get('send') or {}).get('keep'):
                    wait(sent, ids[uid], version)
                    stays(uid, 'it holds the code to send the parcel with, until it is sent')
                    continue
                if trash:
                    to_trash.append(uid)
                    say('    to the Trash')
                else:
                    sent[ids[uid]] = 1
                    stays(uid, why_stays(answer, source, trash) or 'its reminder is made')
                continue
            # A tracking or Amazon mail whose order Colisée does not have yet (the site not read since it was bought), or
            # whose parcel you have to collect or send, is sent again when Colisée's orders changed, until the order is
            # there, the parcel collected or sent, or the mail older than the search. One whose reminder could not be
            # made is sent again each time.
            if 'label' != source and answer.get('waiting'):
                if reminder_of(answer):
                    say('  no reminder yet for %s' % mail)
                    stays(uid, 'its reminder could not be made, tried again at the next check')
                else:
                    wait(sent, ids[uid], version)
                    say('  no order yet for %s' % mail)
                    stays(uid, NO_ORDER)
                continue
            if answer.get('read'):
                say('  read %s%s' % (mail, told_of(answer)))
                why = why_stays(answer, source, trash)
                if not why:
                    to_trash.append(uid)
                    say('    to the Trash%s' % (', a notice with nothing to do' if answer.get('notice') else ''))
                    continue
                stays(uid, why)
            else:
                say('  nothing in %s' % mail)
                stays(uid, 'no order Colisée can read in it' if 'label' == source else NOT_UNDERSTOOD)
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
        for uid in to_trash:
            sent.pop('why:' + ids[uid], None)
        say('  %d moved to the Trash' % len(to_trash))
    return set(ids.values())


def make_left(target, auth):
    """The Mac: makes the reminders the Pi left with Colisée, and tells it which are made."""
    request = urllib.request.Request(target + '?open=reminders', headers=auth)
    # Dated, as Usage reads this log run by run.
    say('%s: making the reminders the Pi left' % time.strftime('%d %b %H:%M'))
    try:
        with urllib.request.urlopen(request, timeout=30) as answer:
            left = json.load(answer).get('reminders') or []
    except (urllib.error.URLError, OSError) as error:
        say('Problem: could not ask Colisée for the reminders the Pi left: %s' % error)
        return
    if not left:
        return
    say('reminders left by the Pi: %d' % len(left))
    made = [wanted['of'] for wanted in left if make(wanted)]
    if made:
        send(target, auth, {'site': 'mail', 'reminded': made})


def ring_mac():
    """The Pi: rings the Mac, through the doorbell, to make the reminders it just left."""
    request = urllib.request.Request(DOORBELL, data=b'', method='POST')
    try:
        with urllib.request.urlopen(request, timeout=20):
            pass
        say('Rang the Mac: it makes the reminders now')
    except urllib.error.HTTPError as error:
        say('The Mac makes the reminders when it is back (%d: %s)' % (error.code, error.read()[:100]))
    except OSError as error:
        say('Could not ring the Mac, it makes the reminders when it checks: %s' % error)


def main():
    parser = argparse.ArgumentParser(description="Sends Colisée your order mails.")
    parser.add_argument('--again', action='store_true', help='send every mail again')
    parser.add_argument('--trash', action='store_true', help='move the tracking mails Colisée used to the Trash')
    parser.add_argument('--reminders', action='store_true', help='the Mac: make the reminders the Pi left')
    parser.add_argument('--dev', action='store_true', help='send to npm run dev')
    options = parser.parse_args()

    target = DEV if options.dev else LIVE
    auth = {} if options.dev else owner_header()
    if options.reminders:
        copy_pi_sent()
        make_left(target, auth)
        if os.path.exists(ASKED):
            os.remove(ASKED)
        return
    version, pace = last_check(target, auth)
    # A run you start yourself always checks; the Pi's timer, only at the time chosen on Usage.
    came = has_come()
    early = too_early(pace) if not MAC and not came and not options.again and not options.dev else None
    if early:
        say('Skipped, %s' % early)
        return
    if came:
        say('A mail came, reading the mails')
    state = os.path.join(HOME, 'sent-dev.json' if options.dev else 'sent.json')
    sent = {}
    if os.path.exists(state):
        with open(state) as file:
            sent = json.load(file)
    # The Mac checks in the Pi's place: what the Pi sent is sent, so it starts from the Pi's list.
    if MAC and not options.dev:
        fresh = copy_pi_sent()
        if os.path.exists(PI_SENT):
            with open(PI_SENT) as file:
                sent = {**json.load(file), **sent}
            taken = time.strftime('%d %b %H:%M', time.localtime(os.path.getmtime(PI_SENT)))
            say("Starting from the Pi's list of mails sent (%s)" % ('just copied' if fresh else 'copied ' + taken))
        else:
            say("No copy of the Pi's list of mails sent: the mails this Mac has not sent itself are sent again")

    address, secret = credentials()
    socket.setdefaulttimeout(PATIENCE)
    # Python checks who answers only when asked to: without this, anyone on the Wi-Fi could pose as Gmail and get the login.
    imap = imaplib.IMAP4_SSL('imap.gmail.com', ssl_context=ssl.create_default_context())
    imap.login(address, secret)
    try:
        listed = folders(imap)
        label = next((raw for _, raw, name in listed if name.split('/')[-1].strip() == LABEL), None)
        every = next(raw for flags, raw, _ in listed if '\\All' in flags)
        # The label's mails are never moved, even when a tracking search finds them too.
        labelled = set()
        if label:
            labelled = watch(imap, label, ['ALL'], 'label', sent, options.again, target, auth, False, version)
        else:
            say('No label %s in this Gmail.' % LABEL)
        recent = ['X-GM-RAW', quoted(RECENT_QUERY)]
        labelled |= watch(
            imap, every, recent, 'recent', sent, options.again, target, auth, options.trash, version, labelled, SENDERS
        )
        search = ['X-GM-RAW', quoted(TRACKING_QUERY)]
        labelled |= watch(
            imap, every, search, 'tracking', sent, options.again, target, auth, options.trash, version, labelled, SENDERS
        )
        shops = shops_of(imap, label) if label else []
        if shops:
            search = ['X-GM-RAW', quoted(SHOP_QUERY % ' OR '.join(shops))]
            known = re.compile(r'(^|\.)(%s)$' % '|'.join(re.escape(shop) for shop in shops))
            watch(imap, every, search, 'shop', sent, options.again, target, auth, options.trash, version, labelled, known)
        note_checked()
        if left_for_mac:
            ring_mac()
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


if '__main__' == __name__:
    try:
        main()
    except (OSError, imaplib.IMAP4.error) as error:
        sys.exit('Problem: %s' % error)
