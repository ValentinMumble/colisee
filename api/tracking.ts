import {handle, HttpError, json, readJson} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {followParcel, refreshTracking} from './_lib/track17.js';

/**
 * POST /api/tracking `{}`: brings the purchases you follow up to date from 17TRACK. `{key, follow}`: starts or stops
 * following that purchase first. Says how many purchases it read and how many changed.
 */
export function POST(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const {key, follow} = await readJson(request);
    if (undefined === key) return json(await refreshTracking());
    if ('string' !== typeof key || 'boolean' !== typeof follow) {
      throw new HttpError(400, 'Expected {} or {key: string, follow: boolean}');
    }

    return json(await followParcel(key, follow));
  });
}
