import {handle, HttpError, json, readJson} from './_lib/http.js';
import {asksOfYou, isNotice, readMailPickup} from './_lib/mail.js';
import {SITES, type Site} from './_lib/orders.js';
import {isOwner} from './_lib/owner.js';
import {readPage} from './_lib/readers.js';
import {
  noteChanged,
  isFinished,
  noteRead,
  openOrderIds,
  orderOfParcel,
  readStatus,
  saveAds,
  saveFacts,
  saveScans,
  saveWallet,
  tieToStored,
} from './_lib/store.js';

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
 * orders are still under way, for it to read again, and when its orders were last read (by any browser). `?open=mail`
 * tells the mail watcher when the mails were last checked (by any machine).
 */
export async function GET(request: Request) {
  const site = new URL(request.url).searchParams.get('open');
  if (!site) return allowExtension(request, json({running: true}));

  return allowExtension(
    request,
    await handle(async () => {
      if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
      if ('vinted' !== site && 'leboncoin' !== site && 'mail' !== site) {
        throw new HttpError(400, 'Expected vinted, leboncoin or mail');
      }

      const [ids, status] = await Promise.all(['mail' === site ? [] : openOrderIds(site), readStatus()]);

      return json({ids, readAt: status.readAt[site] ?? null});
    }),
  );
}

/**
 * POST /api/capture: what the extension copied from one page of a site ({site, url, body}, the body as the page got
 * it). Colisée reads its orders out of it and lays them over the stored ones; the page itself is not kept.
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
    const {site, url, body, status, request: asked, checked} = await readJson(request);
    // The mail watcher finished a run (scripts/mail-watch.py, every 30 minutes by day on the Pi): the app shows when.
    if ('mail' === site && true === checked) {
      await noteRead('mail', true);

      return json({read: 0, orders: 0, added: 0});
    }
    if ('string' !== typeof url || (!SITES.includes(site as Site) && 'carrier' !== site && 'mail' !== site)) {
      throw new HttpError(400, 'Expected a site, an address and a body');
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
    // A carrier's Track page: its scans join the order with that tracking number.
    if ('carrier' === site) return json({read: scans.length, ...(await saveScans(scans, 'extension'))});
    // A mail (scripts/mail-watch.py): the orders a shop's mail tells, or the scans a carrier's mail tells, which join
    // the order with that tracking number. It is no page of the site it speaks of, so it says nothing of when that site
    // was last read. Read counts what Colisée took from it: the watcher may move such a mail to the Trash. A notice
    // (your ad is online) holds nothing to keep or do, so it counts as read.
    if ('mail' === site) {
      if (isNotice(new URL(url), parsed)) return json({read: 1, orders: 0, added: 0, notice: true});
      const tied = (await tieToStored(facts)).map(fact => ({...fact, fill: true}));
      const saved = await saveFacts(tied);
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
      const [about] = tied;
      const asks = about && asksOfYou(new URL(url), parsed) && !(await isFinished(`${about.site}:${about.id}`));
      // Waiting: it speaks of an order Colisée does not have yet, or of something left for you to do (a parcel to
      // collect, a delivery to confirm), so the watcher leaves it in your inbox and sends it again later.
      const waiting =
        tied.length < facts.length || (0 < scans.length && 0 === scanned.orders) || Boolean(collect) || Boolean(asks);

      return json({
        read: tied.length + scanned.orders,
        orders: saved.orders + scanned.orders,
        added: saved.added,
        waiting,
        collect,
        // Where the mail puts its order: the watcher keeps Amazon's order mails, and trashes those of its parcels.
        stage: facts[0]?.stage ?? scans[0]?.stage,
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

    return json({read: savedAds + facts.length, ...(await saveFacts(facts)), ...(missed ? {missed} : {})});
  });
