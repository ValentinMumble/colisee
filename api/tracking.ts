import {handle, HttpError, json, readJson} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {noteChanged, readWatchEvery} from './_lib/store.js';
import {followParcel, refreshTracking} from './_lib/track17.js';

/** Whether 17TRACK is read this hour: every second one for 120 minutes, none for 0. */
const isTrackingHour = (minutes: number) =>
  0 < minutes && 0 === new Date().getUTCHours() % Math.max(1, Math.round(minutes / 60));

/**
 * POST /api/tracking `{}`: brings the purchases you follow up to date from 17TRACK. `{key, follow}`: starts or stops
 * following that purchase first. Says how many purchases it read and how many changed. A read that changed some (the
 * hourly one from the Pi at home, say) has the app's open pages load their lists again.
 *
 * The Pi asks every hour, with curl; when a longer time was chosen on Usage, some of those hours are skipped.
 */
export function POST(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const {key, follow} = await readJson(request);
    if (undefined === key) {
      const isTimer = request.headers.get('user-agent')?.startsWith('curl/');
      if (isTimer && !isTrackingHour((await readWatchEvery()).tracking)) {
        return json({parcels: 0, updated: 0, skipped: true});
      }
      const refreshed = await refreshTracking();
      if (0 < refreshed.updated) await noteChanged();

      return json(refreshed);
    }
    if ('string' !== typeof key || 'boolean' !== typeof follow) {
      throw new HttpError(400, 'Expected {} or {key: string, follow: boolean}');
    }

    return json(await followParcel(key, follow));
  });
}
