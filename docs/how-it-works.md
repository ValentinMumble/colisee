# How Colisée works

Colisée shows every order in one place, whichever site it was made on. None of the sites has an API for private sellers,
so everything it knows is read from what you already receive: the sites' pages, the carriers' pages and your mail. What
the app can do is in the [README](../README.md); this page is about how its parts fit together.

## The parts

```
 The Mac                                              Vercel
 ┌─────────────────────────────┐                     ┌──────────────────────────────┐
 │ Safari, with the extension  │──a copy of a page──▶│ /api/capture                 │
 │ (sites, carriers, your ads) │                     │   the readers (api/_lib/)    │
 └─────────────────────────────┘                     │              │               │
 ┌─────────────────────────────┐                     │              ▼               │
 │ mail-watch.py --reminders   │◀──reminders left────│ the shared Redis (colisee:*) │
 │ (makes them in Reminders)   │                     │              │               │
 └─────────────────────────────┘                     │              ▼               │
 The Raspberry Pi                                    │ /api/orders, /api/ads,       │
 ┌─────────────────────────────┐                     │ /api/wishlist                │──▶ the app, on a
 │ mail-idle.py, mail-watch.py │──each new mail─────▶│                              │    computer or a phone
 │ an hourly call              │──"read 17TRACK"────▶│ /api/tracking ──▶ 17TRACK    │
 └─────────────────────────────┘                     └──────────────────────────────┘
```

- **The extension** (`extension/`) copies the data the pages load while you browse, and sends it. It understands nothing
  of it: the server does.
- **The readers** (`api/_lib/`) turn a copy into facts about orders, in English. `readers.ts` is the table of which reader
  takes which page.
- **The store** (`api/_lib/store/`) lays the facts over what is known already, in Redis. Each key is explained in
  `keys.ts`.
- **The Pi** (`scripts/`) listens to your mail and asks for the hourly 17TRACK read, so parcels move with no app open.
- **The app** (`src/`) shows the lists. It keeps the last ones on the device, so it opens at once and without a network.

Every call needs the owner's key. `npm run dev` serves the same routes on the Mac with the same Redis, so what is done
there is real.

## What happens when a page is read

1. The page asks its own server for your orders. The extension copies the answer and sends it to `/api/capture`: to
   `npm run dev` when it runs, else to the live site.
2. The reader of that page gives facts: an order's key (`vinted:<conversation>`, `amazon:<order number>`), title, price,
   stage, steps.
3. The store adds them to the order. A stage only moves forward, so an old page never takes an order back.
4. It notes that something changed. An open app asks for that every 15 seconds, then reads its lists again.

The lists only travel when they changed: the page says which version it holds, and the server answers with nothing new
when it is still the right one.

## Who says what about an order

| Source             | How it gets there                                                                             | What it gives                                |
| ------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------- |
| The site's pages   | The extension, as you browse, and by itself for Vinted and Leboncoin                          | The order itself. It has the last word       |
| Your mail          | The Pi, within a minute or so of the mail                                                     | Whatever the site did not say yet, and codes |
| The carrier's page | The extension, when you open it, and by itself every 3 hours or so for a parcel on its way    | The carrier's scans, with their places       |
| 17TRACK            | The Pi asks every hour, for the purchases you chose to follow                                 | Scans, for carriers whose page is not read   |
| You                | A tracking number, a sale in person, "Mark as done", "Ignore", an answer about two like items | Kept apart, so the next read never undoes it |

A mail only fills in what is missing. Scans add up: each source replaces its own steps, never another's, and a step two
sources give for the same minute shows once.

A mail finds its order by the shop's order number, the parcel number or, when it names nothing else, the item's title. A
tracking mail whose order is not known yet waits, and is sent again later.

## What the extension reads by itself

Every 30 minutes while the browser runs, it looks at what is due:

| What            | How often     | How                                                                                      |
| --------------- | ------------- | ---------------------------------------------------------------------------------------- |
| Vinted          | Every hour    | Its inbox in a background tab, closed once read. Vinted refuses calls from anywhere else |
| Leboncoin       | Every 30 min  | The calls its pages make, with no tab. A tab when that sign-in has expired               |
| The Track pages | About 3 hours | One at a time in a background tab, closed once read                                      |

Vinted and the Track pages are left alone while nothing is under way there. Any Vinted or Leboncoin page you open reads
your open orders at once, unless that was done in the last 2 minutes. It never clicks, posts or buys, and a page that asks to prove you are no robot is left alone.

## What happens when a mail comes in

1. Gmail tells `mail-idle.py`, on the Pi, which starts `mail-watch.py` 30 seconds later. The watcher also runs on its own
   times, in case a mail was missed.
2. The watcher sends each new mail to `/api/capture`. Outside your own label, only mails that Gmail confirms come from
   the shop or carrier they name.
3. The server's answer says what to do with the mail: to the Trash once used, or left alone when you must act on it.
4. A mail that asks something of you (a parcel to collect, an item to send) becomes a reminder. The Pi has no Reminders
   app, so it leaves the reminder in Redis and rings the Mac, which makes it.

A mail with a code only goes to the Trash once its reminder is kept.

## When something is down

| Case                                     | What happens                                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| No network on the phone                  | The app shows the last lists it loaded, pick-up codes and their pictures included             |
| The Mac sleeps, or Safari is closed      | Nothing is read from the sites. Mail and 17TRACK go on. After 12 hours the app says so        |
| The Mac sleeps when a reminder is due    | The reminder waits in Redis, and is made when the Mac wakes                                   |
| The Pi is off                            | No mail, no hourly 17TRACK. Mails are caught up when it is back, or from the Mac (below)      |
| A site changes its page                  | A red notice names the site: its reader gives nothing for an order Colisée knows              |
| A page no reader knows (shop or carrier) | Kept for a month (`colisee:unread`), to write a reader from                                   |
| A mail in words no reader knows          | It can still move the order whose number it names. Else it is sent again after each deploy    |
| Redis is down                            | The app shows its last lists. What the extension copies meanwhile is lost until the next read |

## Where each part runs, and how it is updated

| Part                      | Runs on                             | Updated by                                                                              |
| ------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------- |
| App and functions         | Vercel                              | A push to `main`. An open page reloads into it by itself                                |
| The readers, a mail's too | Vercel                              | The same push: nothing to change on the Pi                                              |
| Extension                 | Safari on the Mac                   | `npm run safari`, after a new version in `manifest.json`                                |
| `mail-watch.py` on the Pi | `colisee-mail`, a systemd timer     | A push to `main`: it fetches itself before each run. GitHub may serve the old one 5 min |
| `mail-idle.py` on the Pi  | `colisee-mail-idle`, always on      | A push, then a restart of the service                                                   |
| The hourly 17TRACK call   | `colisee-tracking`, a systemd timer | Nothing to update: it is one `curl`                                                     |
| Reminders on the Mac      | A LaunchAgent (`npm run schedule`)  | It runs this checkout, changes not committed included                                   |

After a deploy, `https://colisee.vumble.dev/api/capture` answers `{"running":true}`.

## When something looks wrong

| What you see                        | Where to look                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| An order is late                    | The sites menu: when was its site last read? Then the extension's popup, for its last reads |
| A site reads nothing at all         | Safari: the extension needs "Always Allow" on that site                                     |
| A mail was not taken in             | On the Pi, `journalctl -u colisee-mail`: it says of each mail why it went or stayed         |
| Mails come late                     | On the Pi, `systemctl status colisee-mail-idle`                                             |
| No reminder                         | On the Mac, `~/Library/Logs/colisee-mail.log`                                               |
| Every function fails after a deploy | An import in `api/` without its `.js` ending: it works in dev, not on Vercel                |
| Open pages keep an old list         | A write that skipped `writeOrders()` or `countChange()` (below)                             |

When the Pi is down, `scripts/mail-watch.py --trash` on the Mac does its whole check.

## Changing it

- **A new site** starts with its line in `api/_lib/sites.ts`, then its readers in `readers.ts`, then the extension's own
  list (a test holds the two together). A new file in `extension/` also goes in the Xcode project. Safari then asks to
  allow the new site.
- **A new shop or carrier read outside the mail label** needs its domain in `SENDERS`, in `mail-watch.py`.
- **Every write of orders goes through `writeOrders()`**, and every other change to a list calls `countChange()`
  (`api/_lib/store/held.ts`). They count the versions that tell pages and servers to read again.
- **After changing a reader**, `node scripts/replay-captures.mjs` reads the kept copies again into Redis. For mails,
  `npx vite-node scripts/read-mails.ts` shows what the readers make of them and saves nothing.
- **At most 12 functions** fit in one deployment on this Vercel plan: a new action goes into a route that exists.
