import {handle, HttpError, json, readJson} from './_lib/http.js';
import {isKept, isNotice, readByNumber, readMailDriver, readMailPickup, readMailToSend} from './_lib/mail.js';
import {SITES, type Fact, type Site} from './_lib/orders.js';
import {isOwner} from './_lib/owner.js';
import {isObject} from './_lib/parse.js';
import {readPage} from './_lib/readers.js';
import {
  allOrders,
  noteChanged,
  noteRead,
  listVersion,
  openOrderIds,
  orderOfParcel,
  queuedReminders,
  queueReminder,
  readStatus,
  remindersMade,
  readWatchEvery,
  saleToDo,
  saveAds,
  saveFacts,
  savePickupCode,
  saveScans,
  saveWallet,
  tieSoldParcel,
  tieToStored,
  trackPagesToRead,
} from './_lib/store.js';
import {keepUnread, oldestUnread, unreadTaken} from './_lib/unread.js';
import {addFound, refuseAd, saveAdRead, wantedAds} from './_lib/wishes.js';

/**
 * The extension's own origin. Safari's extension calls Colisée like any other site would, so its calls need the
 * cross-origin headers (Chrome's, with the host permission, skips that check). Other sites still get none.
 */
const EXTENSION = /^(safari-web-extension|chrome-extension):\/\//;

const allowExtension = (request: Request, response: Response): Response => {
  const origin = request.headers.get('origin');
  if (!origin || !EXTENSION.test(origin)) return response;
  response.headers.set('Access-Control-Allow-Origin', origin);
  response.headers.set('Vary', 'Origin');

  return response;
};

/** OPTIONS /api/capture: the browser asks first whether the extension may post. */
export function OPTIONS(request: Request) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Max-Age': '86400',
  };

  return allowExtension(request, new Response(null, {status: 204, headers}));
}

/** GET /api/capture: the extension's popup asks whether Colisée answers. */
/**
 * Answers the extension: that Colisée runs, or (`?open=vinted`, `?open=leboncoin`, owner only) which of that site's
 * orders are still under way, for it to read again, and when its orders were last read (by any browser); or
 * (`?open=carrier`) the Track pages of the parcels on their way, to open and read. `?open=mail`
 * tells the mail watcher when the mails were last checked (by any machine), and the version of the orders: while it is
 * the same, a mail or text whose order was missing has nothing new to find; and how often it should check.
 * `?open=reminders` gives the Mac the reminders the Pi's watcher left for it. `?open=wishlist` gives the Vinted and
 * Leboncoin ads on your wishlist (`vinted:<ad>`), whose price the extension reads when you open one, and what you want,
 * for it to tell whether another ad is one of these. `?open=unread` gives the oldest page kept for want of a reader.
 */
export async function GET(request: Request) {
  const site = new URL(request.url).searchParams.get('open');
  if (!site) return allowExtension(request, json({running: true}));

  return allowExtension(
    request,
    await handle(async () => {
      if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
      if ('carrier' === site) return json({ids: await trackPagesToRead()});
      if ('wishlist' === site) return json(await wantedAds());
      if ('unread' === site) return json({page: await oldestUnread()});
      if ('reminders' === site) return json({reminders: await queuedReminders()});
      if ('vinted' !== site && 'leboncoin' !== site && 'mail' !== site) {
        throw new HttpError(400, 'Expected vinted, leboncoin, carrier, wishlist, unread, reminders or mail');
      }

      const [ids, status, every, version] = await Promise.all([
        'mail' === site ? [] : openOrderIds(site),
        readStatus(),
        readWatchEvery(),
        'mail' === site ? listVersion() : undefined,
      ]);

      return json({ids, readAt: status.readAt[site] ?? null, version, every});
    }),
  );
}

/**
 * POST /api/capture: what the extension copied from one page of a site ({site, url, body}, the body as the page got
 * it). Colisée reads its orders out of it and lays them over the stored ones; the page itself is not kept, unless
 * nothing was read from it and it is worth a reader (unread.ts).
 */
export async function POST(request: Request) {
  const answer = await read(request);
  // Something read: the app's open pages load their lists again (GET /api/orders?changed).
  if (answer.ok) {
    const {read = 0, notice} = (await answer.clone().json()) as {read?: number; notice?: boolean};
    if (0 < read && !notice) await noteChanged();
  }

  return allowExtension(request, answer);
}

/**
 * What the mail of a sale leaves you to do, for a reminder. Leboncoin's name no order: one Colisée does not know yet
 * makes a reminder all the same while there is time for it; `settles` is what the reminders to confirm that item are
 * kept under, done with once its drop-off code is there.
 */
const toSendOf = async (mail: URL, body: unknown, told: Fact | undefined, tied: Fact | undefined) => {
  const toSend = told && readMailToSend(mail, body);
  if (!toSend) return undefined;
  const {step, until, hour} = toSend;
  const now = new Date().toLocaleString('sv-SE', {timeZone: 'Europe/Paris'});
  const isLate = Boolean(until) && `${until} ${hour}` < now;
  if (isLate && (!tied || 'confirm' === step)) return undefined;
  const sale = tied ? await saleToDo(`${tied.site}:${tied.id}`, step) : undefined;
  if (tied && !sale) return undefined;
  const {title, person, url} = {...told, ...sale};
  const confirms = `${told.site}:confirm:${told.title}:`;
  const key = 'confirm' === step ? `${confirms}${mail.pathname.slice(1)}` : told.id ? sale?.key : `${mail}`;

  return {...toSend, key, title, person, url, ...(toSend.keep || toSend.qrCode ? {settles: confirms} : {})};
};

const read = (request: Request) =>
  handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const input = await readJson(request);
    const {site, url, kind, body, status, request: asked, checked, remind, reminded, wish} = input;
    // The pages scripts/unread-pages.mjs saved ({unreadTaken: [id, ...]}): kept no more.
    if (input.unreadTaken) {
      await unreadTaken(input.unreadTaken);

      return json({read: 0, orders: 0, added: 0});
    }
    // A reminder the Pi's mail watcher asks for, which the Mac makes ({site: 'mail', remind}); then the ones it made
    // ({site: 'mail', reminded: [of, ...]}).
    if ('mail' === site && remind) {
      await queueReminder(remind);

      return json({read: 0, orders: 0, added: 0, queued: true});
    }
    if ('mail' === site && reminded) {
      await remindersMade(reminded);

      return json({read: 0, orders: 0, added: 0});
    }
    // The mail watcher finished a run (scripts/mail-watch.py, every 30 minutes by day on the Pi): the app shows when.
    if ('mail' === site && true === checked) {
      await noteRead('mail', true);

      return json({read: 0, orders: 0, added: 0});
    }
    if ('string' !== typeof url || (!SITES.includes(site as Site) && 'carrier' !== site && 'mail' !== site)) {
      throw new HttpError(400, 'Expected a site, an address and a body');
    }
    // An ad on your wishlist, as you opened it ({site, url, wish: {price, photo, gone}}).
    // With `found`, one it was not on yet: the ad goes on that item; with `not`, the ad is not that item.
    if (isObject(wish)) {
      const {found, not} = wish;
      if ('string' === typeof not) await refuseAd(not, url);
      const read =
        'string' === typeof found ? Number(await addFound(found, url, wish)) : not ? 1 : await saveAdRead(url, wish);

      return json({read, orders: 0, added: 0});
    }
    // A refusal or an error (an expired session, too many calls) is no page of the order: nothing to read, and no sign
    // that the reader needs an update.
    if ('number' === typeof status && (status < 200 || 300 <= status)) return json({read: 0, orders: 0, added: 0});
    let parsed: unknown = body;
    if ('string' === typeof body) {
      try {
        parsed = JSON.parse(body);
      } catch {
        // A page that is not JSON (eBay's) stays as text.
      }
    }
    let askedFor: unknown;
    try {
      askedFor = 'string' === typeof asked ? JSON.parse(asked) : undefined;
    } catch {
      // Not JSON: nothing to tell from it.
    }
    const {
      facts: readFacts,
      scans: readScans,
      ads,
      wallet,
      order,
    } = readPage({
      site: site as Site | 'carrier' | 'mail',
      url,
      body: parsed,
      request: askedFor,
    });
    // A mail no reader got anything from (a shop's new words): the order or parcel it names by a number Colisée has.
    const unknown =
      'mail' === site && 0 === readFacts.length + readScans.length && !isNotice(new URL(url), parsed)
        ? await readByNumber(new URL(url), parsed, async () => Object.values(await allOrders()))
        : undefined;
    const {facts, scans} = unknown ?? {facts: readFacts, scans: readScans};
    // A carrier's Track page: its scans join the order with that tracking number.
    if ('carrier' === site) {
      const kept = 0 === scans.length && (await keepUnread({site, url, kind, body}));

      return json({read: scans.length, ...(await saveScans(scans, 'extension')), ...(kept ? {kept} : {})});
    }
    // A mail (scripts/mail-watch.py): the orders a shop's mail tells, or the scans a carrier's mail tells, which join
    // the order with that tracking number. It is no page of the site it speaks of, so it says nothing of when that site
    // was last read. Read counts what Colisée took from it: the watcher may move such a mail to the Trash. A notice
    // (your ad is online) holds nothing to keep or do, so it counts as read.
    if ('mail' === site) {
      if (isNotice(new URL(url), parsed)) return json({read: 1, orders: 0, added: 0, notice: true});
      const tied = (await tieToStored(facts)).map(fact => ({...fact, fill: true}));
      const saved = await saveFacts(tied);
      for (const scan of scans) await tieSoldParcel(scan);
      const scanned = await saveScans(scans, 'mail');

      // What you need to collect its parcel, while you have not: the Mac's watcher makes a reminder of it.
      const [parcel] = scans;
      const pickup = parcel && readMailPickup(new URL(url), parsed);
      const {order: parcelOrder, over} = pickup ? await orderOfParcel(parcel.trackingNumber) : {over: true};
      const collect = over
        ? undefined
        : {
            ...pickup,
            number: parcel.trackingNumber,
            title: parcelOrder?.title,
            place: parcel.point?.name ?? parcelOrder?.point?.name,
            address: parcel.point?.address ?? parcelOrder?.point?.address,
          };
      if (collect?.code) await savePickupCode(parcel.trackingNumber, collect.code);
      // The code for the driver, while the parcel is not delivered: a reminder for the day it comes.
      const driver = parcel && readMailDriver(new URL(url), parsed);
      const {order: driverOrder, over: delivered} = driver ? await orderOfParcel(parcel.trackingNumber) : {over: true};
      const remind =
        driver && !delivered
          ? {
              // The code may change from one day to the next.
              of: `${parcel.trackingNumber}:${driver.code}`,
              name: `Code for the Colissimo driver: ${driver.code}`,
              notes: [...(driverOrder ? [driverOrder.title] : []), `Parcel ${parcel.trackingNumber}`],
              ...(driver.day ? {until: driver.day} : {}),
            }
          : undefined;
      // What you sold, while you have not confirmed or sent it: it makes a reminder of that too.
      const send = await toSendOf(new URL(url), parsed, facts[0], tied[0]);
      // Waiting: it speaks of an order Colisée does not have yet, or of something you have to collect, confirm or send, so the
      // watcher leaves it in your inbox and sends it again later.
      const waiting =
        tied.length < facts.length || (0 < scans.length && 0 === scanned.orders) || Boolean(collect ?? send ?? remind);

      return json({
        read: tied.length + scanned.orders,
        orders: saved.orders + scanned.orders,
        added: saved.added,
        waiting,
        collect,
        send,
        remind,
        // Where the mail puts its order: the watcher keeps Amazon's order mails, and trashes those of its parcels.
        stage: facts[0]?.stage ?? scans[0]?.stage,
        // A refund, kept on its order: the watcher trashes its mail too.
        ...(facts.some(fact => fact.refunds?.length) ? {refunded: true} : {}),
        // It may still hold something for you (a code for the driver, or words no reader knows): the watcher leaves it.
        ...((unknown?.keep ?? isKept(new URL(url), parsed)) ? {keep: true} : {}),
      });
    }
    // A replay (scripts/replay-captures.mjs) reads old pages again for their orders only: an old list of your ads would
    // undo the newer one, and each site's last read and the reader notices are about the pages read live.
    if (request.headers.get('x-colisee-replay')) return json({read: facts.length, ...(await saveFacts(facts))});
    // Your wallet on the site: what it holds now replaces what it held.
    if (wallet) {
      await saveWallet(site as Site, wallet);

      return json({read: 1, orders: 0, added: 0});
    }
    // Your ads dashboard: the Ads tab's list. Your Leboncoin conversations feed both: their deleted ads, and who each
    // order's buyer or seller is.
    const savedAds = ads ? await saveAds(ads) : 0;
    // A conversation's own page fills in its ad's price and also ties the conversation to its order, below.
    if (ads && !ads.merge && !ads.fill) {
      await noteRead(site as Site, true);

      return json({read: savedAds, orders: 0, added: 0});
    }
    // A page that always speaks of one order (a Vinted conversation, a Leboncoin transaction) and gives no facts for
    // an order Colisée knows means the site changed it and its reader needs an update.
    const missed = await noteRead(site as Site, 0 < savedAds + facts.length, order ? {key: order, url} : undefined);

    const saved = await saveFacts(facts);
    // Amazon's own tracking page gives its scans too: they join the order, which has its parcel's number by now.
    if (0 < scans.length) await saveScans(scans, 'extension');

    const read = savedAds + facts.length;
    const kept = 0 === read && (await keepUnread({site: site as Site, url, kind, body}));

    return json({read, ...saved, ...(missed ? {missed} : {}), ...(kept ? {kept} : {})});
  });
