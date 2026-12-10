import {handle, HttpError, json} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {readOrders, readStatus} from './_lib/store.js';

/** GET /api/orders: the owner's orders, most recent first, with when each site was last read. */
export function GET(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');

    const [orders, status] = await Promise.all([readOrders(), readStatus()]);

    return json({orders, ...status});
  });
}
