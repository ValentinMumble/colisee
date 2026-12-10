import {readAds} from './_lib/ads.js';
import {readCarrier} from './_lib/carriers.js';
import {handle, HttpError, json, readJson} from './_lib/http.js';
import {readCapture, SITES, type Site} from './_lib/orders.js';
import {isOwner} from './_lib/owner.js';
import {openOrderIds, saveAds, saveFacts, saveScans} from './_lib/store.js';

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
 * orders are still under way, for it to read again.
 */
export async function GET(request: Request) {
  const site = new URL(request.url).searchParams.get('open');
  if (!site) return allowExtension(request, json({running: true}));

  return allowExtension(
    request,
    await handle(async () => {
      if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
      if ('vinted' !== site && 'leboncoin' !== site) throw new HttpError(400, 'Expected vinted or leboncoin');

      return json({ids: await openOrderIds(site)});
    }),
  );
}

/**
 * POST /api/capture: what the extension copied from one page of a site ({site, url, body}, the body as the page got
 * it). Colisée reads its orders out of it and lays them over the stored ones; the page itself is not kept.
 */
export async function POST(request: Request) {
  return allowExtension(request, await read(request));
}

const read = (request: Request) =>
  handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const {site, url, body, request: asked} = await readJson(request);
    if ('string' !== typeof url || (!SITES.includes(site as Site) && 'carrier' !== site)) {
      throw new HttpError(400, 'Expected a site, an address and a body');
    }
    let parsed: unknown = body;
    if ('string' === typeof body) {
      try {
        parsed = JSON.parse(body);
      } catch {
        // A page that is not JSON (eBay's) stays as text.
      }
    }
    // A carrier's Track page: its scans join the order with that tracking number.
    if ('carrier' === site) {
      const scans = readCarrier(url, parsed);

      return json({read: scans.length, ...(await saveScans(scans, 'extension'))});
    }
    // Your ads dashboard: the Ads tab's list. Your Leboncoin conversations feed both: their deleted ads, and who each
    // order's buyer or seller is.
    let askedFor: unknown;
    try {
      askedFor = 'string' === typeof asked ? JSON.parse(asked) : undefined;
    } catch {
      // Not JSON: nothing to tell from it.
    }
    const ads = readAds({site: site as Site, url, body: parsed, request: askedFor});
    const savedAds = ads ? await saveAds(ads) : 0;
    if (ads && !ads.merge) return json({read: savedAds, orders: 0, added: 0});
    const facts = readCapture({site: site as Site, url, body: parsed});

    return json({read: savedAds + facts.length, ...(await saveFacts(facts))});
  });
