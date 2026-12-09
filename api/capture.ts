import {readAds} from './_lib/ads.js';
import {readCarrier} from './_lib/carriers.js';
import {handle, HttpError, json, readJson} from './_lib/http.js';
import {readCapture, SITES, type Site} from './_lib/orders.js';
import {isOwner} from './_lib/owner.js';
import {saveAds, saveFacts, saveScans} from './_lib/store.js';

/** GET /api/capture: the extension's popup asks whether Colisée answers. */
export function GET() {
  return json({running: true});
}

/**
 * POST /api/capture: what the extension copied from one page of a site ({site, url, body}, the body as the page got
 * it). Colisée reads its orders out of it and lays them over the stored ones; the page itself is not kept.
 */
export function POST(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const {site, url, body} = await readJson(request);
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
    const ads = readAds({site: site as Site, url, body: parsed});
    const savedAds = ads ? await saveAds(ads) : 0;
    if (ads && !ads.merge) return json({read: savedAds, orders: 0, added: 0});
    const facts = readCapture({site: site as Site, url, body: parsed});

    return json({read: savedAds + facts.length, ...(await saveFacts(facts))});
  });
}
