import {handle, HttpError, json} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {readAdList} from './_lib/store.js';

/** GET /api/ads: the owner's own ads, newest first. */
export function GET(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');

    return json(await readAdList());
  });
}
