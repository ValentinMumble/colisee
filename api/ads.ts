import {handle, HttpError, json, readJson} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {markSoldInPerson, readAdList} from './_lib/store.js';

/** GET /api/ads: the owner's own ads, newest first. */
export function GET(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');

    return json(await readAdList());
  });
}

/** POST /api/ads `{keys, sold}`: marks an item's ads sold in person (or not); gives the ads anew. */
export function POST(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const {keys, sold} = await readJson(request);
    const valid = Array.isArray(keys) && keys.length <= 10 && keys.every(key => 'string' === typeof key);
    if (!valid || 'boolean' !== typeof sold) throw new HttpError(400, 'Expected {keys: string[], sold: boolean}');

    return json(await markSoldInPerson(keys, sold));
  });
}
