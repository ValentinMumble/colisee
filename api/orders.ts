import {handle, HttpError, json, readJson} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {ignoreOrder, readOrders, readStatus} from './_lib/store.js';

/** GET /api/orders: the owner's orders, most recent first, with when each site was last read. */
export function GET(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');

    const [orders, status] = await Promise.all([readOrders(), readStatus()]);

    return json({orders, ...status});
  });
}

/** POST /api/orders `{key, ignore}`: leaves an order out of the totals, flips and To do, or counts it again. */
export function POST(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const {key, ignore} = await readJson(request);
    const valid = 'string' === typeof key && 0 < key.length && key.length < 200 && 'boolean' === typeof ignore;
    if (!valid) throw new HttpError(400, 'Expected {key: string, ignore: boolean}');
    await ignoreOrder(key, ignore);
    const [orders, status] = await Promise.all([readOrders(), readStatus()]);

    return json({orders, ...status});
  });
}
