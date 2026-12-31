# Colisée

Your Vinted, Leboncoin and eBay sales, purchases and parcels in one place, plus your orders from Amazon,
Cdiscount, AliExpress, Banggood, Decathlon, Darty, Fnac, IKEA, Materiel.net, Matériel Vélo, Helidigital, Origin
Hobbies, Alltricks and Tradeinn (their readers are in `api/_lib/shops/`, one file per shop). "Colis" (parcel) + the Colosseum.

None of the sites has an API for private sellers, so a Chrome extension reads what their pages show you while you browse
(your orders, parcels and ads). It never clicks, posts or buys anything there. Parcel tracking is the timeline each
order shows on its site, plus the carrier's scans: from the carrier's Track page when you open it from the order with
the extension, and for a purchase on its way you choose to "Follow on 17TRACK", from
[17TRACK](https://api.17track.net) (Mondial Relay, Vinted Go, Chronopost, Orange Connex and most others), read when
the app opens, on a pull (phone) or the refresh button (computer), and every hour from a small machine at home (below)
so they move with no app open. Following one registers its number with 17TRACK (the account's 200 free numbers are a
one-off; reads are free).

Your mail fills in the rest: the same machine sends Colisée each new mail of a Gmail label (🛒, where order mails go),
Amazon's and Fnac's recent mails, the tracking mails of Vinted, Leboncoin and the carriers, and the parcel mails of shops you labelled a mail of lately. Readers in `api/_lib/mail/` (one
per shop, plus the Shopify, PrestaShop, WooCommerce and Magento layouts many shops share) turn a shop's mail into its order, and
a pick-up point's mail into a step of the parcel's order. Leboncoin's and Vinted's move their orders on: sold, handed to
the carrier, delivered, finished, refunded (Leboncoin's); Vinted Go's "we have your parcel" also gives the sale its number, and its "arrives today" sets the day on a purchase. A mail in words no reader knows still moves on the order or parcel whose number it names (`api/_lib/mail/unknown.ts`), and one Colisée got nothing from is sent again after each deploy. A mail from a site Colisée also reads (Amazon, Vinted,
Decathlon...) lands on that site's order and only fills in what its pages did not give. An order needs an item and a
price; apps, downloads and bills are left out. Nothing is sent anywhere else.

The Wishlist tab holds what you want to buy: a name, the price you would pay, and links to shops. Colisée reads each
page's price when you add the link or tap "Check prices" (most shops give it; on Vinted and Leboncoin the extension
sends it when you open the ad on the Mac, and adds an ad that is clearly on your list, or asks when it is only likely; elsewhere you type it), and sorts the list into Buy now, Set your price, Too
dear and No price yet, each folded with a tap; books have their own section, with title, author, cover and a link to Goodreads, gifts one per person, and Arrange puts it all in your order by dragging. When a purchase looks like something
on the list, it asks whether you bought it: a yes moves it to Bought, with what you paid. Each item
has a picture (its shop's, or the first Bing finds for its name) and searches ready for Leboncoin, Vinted and Google
Shopping.

[How it works](docs/how-it-works.md): the parts, what happens when a page or a mail is read, what happens when something is
down, and how each part is updated.

![Colisée on a computer: the balance in the title bar, open orders under a heading per month](docs/desktop.png)

<p>
  <img src="docs/phone.png" alt="Colisée on a phone: open orders with their stage and status bar" width="300">
  <img src="docs/phone-order.png" alt="An open order on a phone: its timeline, carrier and tracking link" width="300">
</p>

![The Stats dashboard: the balance across the top, then each year as bars and delivery times beside each site's sales and purchases](docs/stats.png)

The screenshots show made-up orders: `node scripts/screenshots.mjs` takes them again (it starts Vite on port 5199
and answers the app's API with sample orders).

## Run it

```sh
npm install
npm run dev   # http://127.0.0.1:5195, with the shared Redis from .env.local (no key needed, other sites' pages refused)
npm test      # every reader and the save merge against made-up pages (api/_test/), the extension's site lists against the server's, Vercel's limits, flips, due days and search
```

Live at https://colisee.vumble.dev (Vercel project `colisee`). It holds one person's orders: the API answers only to
`OWNER_KEY`, pasted once in Setup (or opened as `/#owner=<key>`). Settings: `KV_REST_API_URL`, `KV_REST_API_TOKEN`
(the shared Upstash store), `OWNER_KEY` and `TRACK17_KEY` (the 17TRACK API account's Security Key).

## From a Raspberry Pi: hourly tracking and your mail

The purchases you follow on 17TRACK are only read while an app asks, so an always-on machine at home (here a Raspberry
Pi 3) asks every hour. It keeps the key in a curl header file (`authorization: Bearer <OWNER_KEY>`, mode 600) and runs a
systemd timer:

```ini
# /etc/systemd/system/colisee-tracking.service
[Service]
Type=oneshot
User=pi
ExecStart=/usr/bin/curl -sS --fail -m 120 -X POST -H @/home/pi/colisee-tracking/auth-header -H "content-type: application/json" -d "{}" https://colisee.vumble.dev/api/tracking

# /etc/systemd/system/colisee-tracking.timer
[Timer]
OnCalendar=hourly
RandomizedDelaySec=300
Persistent=true

[Install]
WantedBy=timers.target
```

`sudo systemctl enable --now colisee-tracking.timer`; each run logs `{"parcels":3,"updated":1}` (`journalctl -u
colisee-tracking`), and a read that finds new scans updates open pages within 15 seconds. Vinted and Leboncoin orders
are not read from there: they need a browser signed in to them (Vinted answers only its own pages), which a Pi 3 (1 GB,
32-bit) can't run; the extension in the Mac's browsers reads them.

`scripts/mail-watch.py` (Python 3.7+, standard library only) runs there the same way, every 30 minutes by day (08:00 to 22:00), then at 00:00, 02:00 and 06:00, each time fetching the script from this repo first. How often each watcher checks is chosen on Usage's Watchers card
(Redis `colisee:watch-every`, minutes, 0 for never): one started too early ends at once. Its "run now" starts the Mac's. `scripts/mail-idle.py` also runs on the Pi, always: it keeps two connections open to Gmail (IMAP IDLE), on All Mail and on the 🛒 label, and starts the watcher 30 seconds after a mail comes in or is moved into 🛒 (once for a mail both see). It reads Gmail
over IMAP with an app password (the mails stay unread) and posts each new mail to `/api/capture` as site `mail`. It keeps
the Gmail ids it sent; a tracking mail whose order Colisée doesn't have yet is sent again later. Its log says of each mail whether it went to the Trash or why it stays. Each run ends with
`{site: "mail", checked: true}`, the time the app shows as "Mails". `--trash` also moves
the tracking mails Colisée used to Gmail's Trash, and Vinted's and Leboncoin's notices (ad online, changed or removed,
money on its way to your bank), never the label's nor one you must act on, and labels each mail Colisée took something from `colisee/pi` or `colisee/mac`, by the machine that sent it. Vinted's "Confirmation requise" marks the purchase delivered, then goes. A mail with your pick-up code (Mondial Relay, Chronopost Pickup) becomes a
reminder on the Mac (Apple Reminders' default list: the place, the code, due on the last day; macOS asks once to allow
it), then goes, and so does the mail of a sale: "Send <item>" for Vinted's, "Confirm <item>" for Leboncoin's, due on
the last day for it. Leboncoin's mail with the drop-off QR code makes "Send <item>" with a link to the code (a picture Leboncoin serves), Pickup's barcode is linked the same way, and Colissimo's code for the driver makes "Code for the Colissimo driver: <code>" due on the delivery day; then they go too. Vinted's shipping label mail puts its parcel number and last day on the sale (found by its title until a page of Vinted ties the number), then goes (the PDF is in Vinted's app too).
The Pi leaves each reminder with Colisée (Redis `colisee:reminders`), trashes the mail and rings the Mac through Usage's
doorbell; the Mac makes it at once, or when it wakes, and closes Reminders if it was not open (`GET /api/capture?open=reminders`). Amazon's, Fnac's and the shops' mails of a parcel sent or delivered go too, and their refunds once kept, not their order mails. `npm run schedule` sets
up the Mac's part (`--reminders`: when the Pi rings, each time the Mac comes online, and once an hour), which only makes those reminders and copies the Pi's list of mails sent. When the Pi is down, `scripts/mail-watch.py --trash` on the Mac does its whole check, starting from that list. The code to collect a parcel also
shows on its order ("Code", tap to copy) while it waits at the pick-up point, with the picture to have scanned (Pickup's pass, Leboncoin's drop-off QR code, kept so it works offline), and on a phone first on every list (tap the heading to fold them, until a new code comes). `--again` sends them all again after a reader
change. On the Mac, `--dev` sends them to `npm run dev`, which keeps each one in `captures/mail/` to write readers from;
`npx vite-node scripts/read-mails.ts [text] [--missed]` shows what the readers make of them without saving anything.

## The extension

`chrome://extensions`, Developer mode, "Load unpacked", pick `extension/`. Then open your orders and ads on
Vinted and Leboncoin.

Safari on the Mac: `npm run safari` builds the small Mac app that carries the same folder (`safari/`, signed with
your Apple Development certificate) and puts it in /Applications. Turn Colisée on in Safari Settings, Extensions,
allow it on the sites and paste the key in its popup; it stays across restarts. Run it again after a change in
`extension/` (a new file there must be added to the Xcode project too). (Safari ignores the manifest's page world, so
`background.js` registers `page-hook.js` there itself.) Safari on the iPhone is not covered.

- While you browse, a small notice on the page says what it read, and how many of the page's data calls it could
  not read.
- Its popup: pause and resume, whether Colisée is running, a checklist of the pages still to open on each site, and
  the last reads. Badge: "+n" for a few seconds when it read n orders Colisée did not have, "off" while paused, "!"
  when Colisée did not answer.
- On an Amazon orders page it reads the rest of your order history itself (Amazon shows one year at a time, ten a
  page): every year once, the current and last year again on a later day, one page every 2 s. The page's notice
  says which year it reads: keep the tab open until it says it read them all.
- Amazon's tracking page for a parcel gives its carrier, number and expected day; the link to it comes from Amazon's
  "Expédié" mail, so the order has its Track button before you open anything there.
- On Materiel.net, "Mes commandes" loads its orders a year at a time: pick each year, and open "Détails" once per
  order for its item and photo (until then the order shows as "Order <number>"). On Matériel Vélo, the list of your
  orders is enough: its cards name the items, with their pictures and the carrier's tracking link. On Helidigital
  (PrestaShop), Origin Hobbies (WooCommerce), the list gives each order's date, total and status: open
  each order once for its items and picture. On Alltricks, "Mes commandes" shows a year at a time: pick each year, and
  open each order once for its items. On Tradeinn, "Mon compte" shows only your last 5 orders: pick each year in its
  year filter for the older ones. The extension also loads the tracking of each sent parcel there, as its tracking
  button does (carrier steps and the Mondial Relay link).
- On any Vinted or Leboncoin page, the home page as much as an order's (unless they were read in the last 2 minutes),
  it brings your open orders there up to date
  itself: the order lists for new ones, then each open order as its page would load it (Vinted's conversation,
  shipment, tracking, and the label of a sale to send; Leboncoin's transaction), one call every 1.5 s. No need to open each conversation. Any of
  their pages also reads your ads (at most every 5 minutes): Vinted's profile page, Leboncoin's "Mes annonces" call
  (kept from the last visit to that page).
  In Chrome and Safari it also does so with no page open. For Leboncoin, every 30 minutes, it sends the calls itself
  with the headers its pages last sent (kept in the extension's storage; refusals go to the popup's log); when Leboncoin
  refuses them (that sign-in expired), it opens "Mes transactions" in a background tab instead, as for Vinted. Vinted refuses
  calls that do not come from its pages, so while it has open orders not read for an hour (by either browser), the
  extension opens its inbox in a background tab, lets the page read them, and closes it when done (3 minutes at most).
  Usage's Watchers card can make these reads, and the Track pages' below, less frequent or turn them off.
- On a carrier's Track page (Mondial Relay, Vinted Go, La Poste and Colissimo, Chronopost and Shop2Shop, DPD,
  Relais Colis, GLS, Orange Connex) it copies the page, and its scans join the timeline of the order with that tracking
  number (`api/_lib/carriers.ts`; an order with no number takes one from you, typed or from a link, by "Add tracking number"; one that came with no carrier gets the one its shape tells; read so far: Chronopost and Shop2Shop, Mondial Relay, Vinted Go, La Poste, GLS, Orange Connex, and Amazon's own page). Every 3 hours it opens
  the pages of the parcels on their way itself, Amazon's too, one at a time in a background tab that closes once read. Where the site and the carrier tell the same moment, the
  carrier's scan, with its place, is the one shown. La Poste's planned day and time window, or Fnac's estimated
  days, show as the order's "Expected" line. When Orange Connex (eBay) or 17TRACK names the carrier that takes the parcel for its last stretch,
  its new number shows under the first one, with Last mile ↗ (an international postal number goes to La Poste's page),
  and that carrier's scans join the same order.
- On an order page at a shop Colisée has no site for, "Save this order" in the popup copies the page; it shows under
  "Other shops", with the shop's own name. Read so far: shops on PrestaShop, WooCommerce and Shopify (`readAnyShop`); other pages wait in
  `captures/shop/` for a reader. Their order pages show no pictures, so it also looks up the first item's picture (its
  product page on WooCommerce, the shop's search on PrestaShop; for Shopify, Colisée asks the shop's search when it
  saves the order).
- A sale or purchase made in person, with no page to read, is added with "+ In person" on Sales or Purchases (Remove, on
  the opened order, takes it back). It pairs with its purchase like any resale.
- On your own ad on Vinted or Leboncoin, a "Copy to ..." button opens the other site's new ad form in a new tab and
  fills in the title, description, price and photos (`extension/copy.js`). You pick the category and publish it.
- It sends each copy to `npm run dev` when it runs, which also keeps it in `captures/<site>/` (gitignored and
  .vercelignored: it holds your orders, messages and buyers' names); otherwise to the live site, with your key pasted
  in its popup. The live site keeps a page it has no reader for yet (an unknown carrier or shop) for a month at most
  (`colisee:unread`, `api/_lib/unread.ts`); `node scripts/unread-pages.mjs` takes them to `captures/` to write their
  readers from. `node scripts/replay-captures.mjs` reads all kept copies into Redis again after a reader changes.

## Orders

The sites are listed in `api/_lib/sites.ts` (the extension keeps its own list, which a test holds to it) and the store is
in `api/_lib/store/`, one file per subject. `api/_lib/orders.ts` reads each copy into orders (each site's readers in `api/_lib/orders/`), in English, kept in Redis (`colisee:orders`) and in the browser
(IndexedDB) for offline use: totals sold and bought in euros, counting what Stats counts (in the title bar, beside the name, on a bar split between them), then open and not opened yet orders by stage (on a phone one list, under a heading per stage with a rule in its colour), and finished ones in a clean list (on a wide screen the open ones are a board, a lane per stage
growing with its orders, shown as cards side by side, a parcel on its way showing its latest steps, an open one staying in its place with its steps and links in a panel under its row, the two joined into one shape like a tab, a click on either closing it; sorted by newest or
status, parcels on their way come soonest expected first) (from 1000px wide, the open and not opened yet ones are a board across the whole window, one column per stage: to send, on its way, at a pick-up point, delivered, its sales above its purchases (on a phone too, where the stages are one list), an empty one folded into a narrow strip; the board is as tall as its cards, with Finished, a list, right under it), with All, Sales, Purchases and Ads in the dock (on a wide screen, in the top bar with Stats; the last one you picked opens next time; Setup is at `/setup`, linked when a browser is not signed in), a sites menu (tick one or more) and a sort (newest, under a heading per month with what it sold and bought; price; status). Each row shows its photo (a squircle) with its site's disc, where it
stands (a coloured stage, the pick-up point a purchase goes to, its code (tap to copy) and the days left to collect it, and, while open, a four-dash status bar with the carrier's initial on a disc of its colour before it) and its price (+ in green for a sale, − in white
for a purchase; a green ↑ or a white ↓ on the photo's corner says which too); it opens onto its timeline, newest first (each step marked by where it came from: a square for the
site, a hollow square for the carrier's Track page read by the extension, a diamond for 17TRACK, a dot for a carrier's
mail, with when each was last read; the sources add up, so a sparse 17TRACK read adds its newest scan without wiping a Track page's fuller
history, a scan both give at the same minute shows once, and a run of the same scan at one depot shows once; each step
has its time, its day on the first of each day), then, for a flip, what the item cost or sold for on the other site and the gain, for a purchase the pick-up point
(name, hours, Map ↗), then one line with "Track on <carrier>", a button in the carrier's colour that opens its Track page (the carrier that has
the parcel now: the page with the latest scan, or Chronopost's for a Shop2Shop parcel Vinted links to DPD
Germany), and the tracking number in monospace (tap to copy it:
Parcel offers to add a number just copied), then Label ↗ (a Leboncoin or Vinted sale to send; Vinted's link works 7 days and is read again while the sale waits), Open on <site> ↗ (for an order known only from its mails, the site's page for it), Mark as done once it is sent (it goes to Finished now, until Not done; Redis `colisee:marked-done`), Sent back on a purchase you returned (the return parcel's number or link, optional: it stays open until refunded, its status and steps then those of the return parcel: "On its way back", "Back with the seller"; a shop's refund mail, Amazon's so far, takes the money back off its price (the price paid struck beside it) and the totals, and all of it back makes it Refunded) and Ignore, for an order that is not yours (bought for someone else): it stays in its list, "Ignored" beside its date and its price in grey, but
leaves the totals, month sums and flips, until Count it again (Redis `colisee:ignored`, POST `/api/orders`). The
address names the open order (`/ebay/12-34567-89012`). Above the lists:

- In red, an item sold on one site whose ad is still up on the other (with a link to take it down), and a site whose
  order page Colisée could not read (the site changed it: a reader to update). A site with open orders not read for
  12 hours says so too, and to open one of its pages in Chrome or Safari on the Mac.
- In the title bar, before the totals, the money you can withdraw from your Vinted and Leboncoin wallets (porte-monnaie),
  one per line after its site's disc, in green; a tap opens your balance on that site, its tooltip says what is on its way. On a phone it
  shows in place of the totals while there is any, with "Stats" beside it. The extension reads each wallet at the end of each read of that site's open orders, and whenever a page of the
  site loads it (Redis `colisee:wallets`, served with `/api/orders`).
- Search (title, person, carrier or tracking number), and the sites menu says when each site was last read (Vinted's and Leboncoin's also beside the refresh button, each a link that opens the site so the extension reads it again and closes the tab once done, unless you start using it, then when your mails were last checked; a site with open orders not read for 12 hours shows its time in orange, as "19 h ago"). On a
  phone the lists (and the Ads tab) open just past the sites, sort and search, and a little scroll up shows them; a
  tap on the tab you are on or on the title goes back there. The refresh button is left out there, as a pull does it. An open page loads
  its lists again by itself when the extension saves something or a 17TRACK read finds new scans (it asks every 15
  seconds: Redis `colisee:changed-at`). The lists only travel when they changed: the page sends the version it holds
  (Redis `colisee:versions`), and the server keeps the orders in memory between calls and reads only those changed since
  (`colisee:orders-changes`). One that just started begins from a compressed copy of them in Vercel's own cache
  (`api/_lib/cache.ts`), or from Redis's (`colisee:orders-packed`) when the cache forgot it.

A tap on the totals in the title bar opens **Stats** (`/stats`), a dashboard (on a wide screen, the headline figures across the top, then
two columns): the balance (sold, bought, the difference, what resales made), each
year's sales and purchases as bars, each site's, your resales (the 20 newest, the rest folded under "Show more"; things you bought and sold again: same item by title,
a short resale ad matching the start of a shop's long name, or the same model code ("Bf 109", "BF109") opening
the shop's name and followed by its specs, bought before, Vinted's "Lot 2 articles" bundles left
out; an order of several items stands as each of them, each resold once and costing its own price where the shop gives
one (Origin Hobbies and other WooCommerce shops, AliExpress, Decathlon, Fnac), else the whole order's; what each made
or lost, fees and postage left out; a tap opens the sale), To check (first while it has pairs, with a yellow "n to check" tag under the title bar's totals:
pairs Colisée is unsure of: two shared words or more, a spelling or a plural aside, making most of the shorter title
(the shop it was bought from counts, as "Decathlon" in the ad), or with the same model code ("TX16S MKII" and "TX16S
Mark 2"), or three with the same model mark or set number in a shop's long title ("M6D", "9496"), never two different
model numbers (sizes like 700x28 are none), nor an item sold for under a fifth of its price in an order of several;
when you say an order of several is the same, the item sharing the most words is the one resold; "Same
item" counts one in Resales, "Not the same" never pairs those two again; Redis `colisee:pairs`, POST `/api/orders`
`{key, pair, same}`), the average and biggest sale and purchase, and delivery times (typical days from payment to the door or pick-up point,
how fast you send a sale, by site and by carrier, over 45 days left out), and the pick-up points your purchases went to (parcels, last use, days). Ignored and
cancelled orders count nowhere.

Coming back
to Colisée (from a Vinted tab, say) loads the lists again, and so does pulling down at the top of the home-screen app.
A band under the title fills in yellow as you pull, says when to let go, and stays until the lists are there.
The look is a Swiss poster at night: black page, big bold Inter Tight (shipped with the app), heavy white rules, and a
bar down each order in its stage's colour, with four dashes for where the parcel is. The icon is a "c" made of those
rules and bars, drawn in `design/app-icon.svg`; `sh design/render-icons.sh` renders it everywhere it shows. The extension's popup
and its notice on the pages wear the same look, with their own copy of the font (SIL Open Font License).

- Vinted: the inbox lists the orders; opening one adds its side, price, carrier and timeline. For a parcel on its way, the
  extension loads its tracking (number, carrier link, scans) as the "informations de suivi" link would, once per
  order and tab.
- Leboncoin: "Mes transactions" lists purchases and sales (each tab once) with their state ("ongoing" shows as In
  progress, with the orders not sent yet: the list says no more). Opening a transaction adds its carrier, tracking link and parcel step; the
  messages list ties each order to its conversation (by ad and person), which "Open on Leboncoin" opens.
- Ads: your own ads from Leboncoin's "Mes annonces" and your Vinted profile (only while you are the one signed in),
  kept in `colisee:ads`. Posting, editing or taking an ad down on either site reads that list again, so the tab follows at once;
  any page of the site (or the background read) reads it too. The same item on both sites (titles with nearly the same words) is one row, in orange when it
  sold on one site and is still on sale on the other: on sale first, newest first (Vinted gives no day: a new ad
  dates from when Colisée first reads it, an older one from its item number) or by price, views or favourites, on the sites you tick, with its price, views, favourites and (Leboncoin)
  the day it was listed and messages. It opens onto each site's ad. An item sold on one site and still on sale on the
  other shows first, in orange, under "Sold, still on sale elsewhere": take that ad down. A sold ad otherwise leaves
  the tab for Sales; "Closed, not
  sold" keeps the ones that ended with no sale: gone from a complete list, or deleted ones from your Leboncoin
  conversations (which name your own ads; a conversation's page gives an ad its price once you open it). Mark one "Sold
  in person" (kept in `colisee:ads-sold-in-person`) and it becomes a sale, dated by its last message; "Not sold" on
  that sale takes it back.
- Links open in a new tab, or in the site's app where it claims the address (Vinted's inbox, Leboncoin's messages).
- eBay: purchases from the "Purchases" page (ebay.fr, .co.uk, .com), with the tracking link when eBay has one. Your
  sales pages (My eBay's sold list, Seller Hub's orders) are saved, with no reader yet. eBay
  never closes an order, so one is over once its return window has closed or 60 days after it was placed. The shops
  leave theirs open too: a delivered one is over a week later, anything else not cancelled after 60 days. Colisée
  applies both by the date each time it serves your orders, so they move to Finished with no new read. An order of
  several items is named after its dearest where the shop gives each item's price ("TX16S + 10 more"), else its first;
  a list that gives no prices never renames it. Prices in
  pounds or dollars are converted to euros at the European Central Bank's rate of the order's day (Frankfurter).
