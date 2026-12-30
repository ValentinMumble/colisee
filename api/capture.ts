import {handle, HttpError, json, readJson} from './_lib/http.js';
import {SITES, type Site} from './_lib/orders.js';
import {isOwner} from './_lib/owner.js';
import {isObject} from './_lib/parse.js';
import {readPage} from './_lib/readers.js';
import {
  noteChanged,
  noteRead,
  listVersion,
  openOrderIds,
  queuedReminders,
  readStatus,
  readWatchEvery,
  saveAds,
  saveFacts,
  saveScans,
  saveWallet,
  trackPagesToRead,
} from './_lib/store.js';
import {takeMail, takeWatcherNote} from './_lib/take-mail.js';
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

/**
 * GET /api/capture: answers the extension: that Colisée runs, or (`?open=vinted`, `?open=leboncoin`, owner only) which of that site's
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

const read = (request: Request) =>
  handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const input = await readJson(request);
    const {site, url, kind, body, status, request: asked, wish} = input;
    // The pages scripts/unread-pages.mjs saved ({unreadTaken: [id, ...]}): kept no more.
    if (input.unreadTaken) {
      await unreadTaken(input.unreadTaken);

      return json({read: 0, orders: 0, added: 0});
    }
    // The mail watcher's own words: a reminder to make, the ones made, a run finished.
    if ('mail' === site && (await takeWatcherNote(input))) return json({read: 0, orders: 0, added: 0});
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
    const {facts, scans, ads, wallet, order} = readPage({
      site: site as Site | 'carrier' | 'mail',
      url,
      body: parsed,
      request: askedFor,
    });
    // A mail (scripts/mail-watch.py) is no page of the site it speaks of, so it says nothing of when that site was read.
    if ('mail' === site) return json(await takeMail(new URL(url), parsed, {facts, scans}));
    // A carrier's Track page: its scans join the order with that tracking number.
    if ('carrier' === site) {
      const kept = 0 === scans.length && (await keepUnread({site, url, kind, body}));

      return json({read: scans.length, ...(await saveScans(scans, 'extension')), ...(kept ? {kept} : {})});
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
