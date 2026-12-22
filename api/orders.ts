import {handle, HttpError, json, readJson} from './_lib/http.js';
import {isNumberCarrier, readTypedNumber, trackingOf} from './_lib/numbers.js';
import {isOwner} from './_lib/owner.js';
import {
  addByHand,
  answerPair,
  changedAt,
  ignoreOrder,
  listVersion,
  markDone,
  readOrders,
  readStatus,
  removeByHand,
  setNumber,
  setReturned,
  type ByHand,
} from './_lib/store.js';

/**
 * GET /api/orders: the owner's orders, most recent first, with their version and when each site was last read. With
 * `?since=<version>`, the orders are left out when the page holds that version already. With `?changed`, only when the
 * extension last saved something, for an open page to tell whether to ask again.
 */
export function GET(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const query = new URL(request.url).searchParams;
    if (query.has('changed')) return json({changedAt: await changedAt()});

    const version = await listVersion();
    if (version && version === query.get('since')) return json({version, ...(await readStatus())});
    const [orders, status] = await Promise.all([readOrders(), readStatus()]);

    return json({orders, version, ...status});
  });
}

/** A sale or purchase made in person, as sent: a title, a price in cents, a day. */
const isByHand = (entry: unknown): entry is ByHand => {
  const {side, title, price, day} = (entry ?? {}) as Partial<ByHand>;

  return (
    ('sale' === side || 'purchase' === side) &&
    'string' === typeof title &&
    0 < title.trim().length &&
    title.length <= 200 &&
    Number.isInteger(price) &&
    0 <= (price as number) &&
    (price as number) < 100_000_000 &&
    'string' === typeof day &&
    /^\d{4}-\d{2}-\d{2}$/.test(day)
  );
};

/**
 * POST /api/orders, one of:
 * - `{key, ignore}`: leaves an order out of the totals and flips, or counts it again;
 * - `{key, done}`: marks an order done, or leaves it to its site again;
 * - `{key, number, carrier, postcode}`: gives an order the tracking number you typed (or the one in a link), or takes it
 *   away (`number: null`);
 * - `{key, returned, number?, carrier?, postcode?}`: marks a purchase sent back (`returned: true`), with the return
 *   parcel's number or link if given, or takes the mark away (`returned: false`);
 * - `{add: {side, title, price, day}}`: adds a sale or purchase made in person (price in cents, day YYYY-MM-DD);
 * - `{key, remove: true}`: takes back one added by hand;
 * - `{key, pair, same}`: says whether the sale `key` resells the purchase `pair` (a pair Colisée was unsure of).
 */
export function POST(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const {key, ignore, done, add, remove, pair, same, number, carrier, postcode, returned} = await readJson(request);
    const validKey = 'string' === typeof key && 0 < key.length && key.length < 200;
    if (undefined !== add) {
      if (!isByHand(add)) throw new HttpError(400, 'Expected {add: {side, title, price, day}}');
      await addByHand({...add, title: add.title.trim()});
    } else if (true === remove && validKey) {
      await removeByHand(key);
    } else if (validKey && 'boolean' === typeof ignore) {
      await ignoreOrder(key, ignore);
    } else if (validKey && 'boolean' === typeof done) {
      await markDone(key, done);
    } else if (validKey && 'boolean' === typeof returned) {
      const text = 'string' === typeof number && number.length <= 2000 ? number.trim() : '';
      const typed = text ? readTypedNumber(text) : null;
      if (undefined === typed) throw new HttpError(422, 'No tracking number in it');
      const area = 'string' === typeof postcode && /^[A-Z0-9 -]{3,10}$/i.test(postcode) ? postcode.trim() : undefined;
      const given = typed ? trackingOf(typed, isNumberCarrier(carrier) ? carrier : undefined, area) : undefined;
      if (!(await setReturned(key, returned ? given : null))) throw new HttpError(404, 'No order with that key');
    } else if (validKey && (null === number || ('string' === typeof number && number.length <= 2000))) {
      const typed = null === number ? null : readTypedNumber(number);
      if (undefined === typed) throw new HttpError(422, 'No tracking number in it');
      const area = 'string' === typeof postcode && /^[A-Z0-9 -]{3,10}$/i.test(postcode) ? postcode.trim() : undefined;
      const given = typed && trackingOf(typed, isNumberCarrier(carrier) ? carrier : undefined, area);
      if (!(await setNumber(key, given))) throw new HttpError(404, 'No order with that key');
    } else if (
      // Stored as "<sale> <purchase>": keys never hold spaces.
      validKey &&
      !/\s/.test(key) &&
      'string' === typeof pair &&
      /^\S{1,200}$/.test(pair) &&
      'boolean' === typeof same
    ) {
      await answerPair(key, pair, same);
    } else {
      throw new HttpError(
        400,
        'Expected {key, ignore}, {key, done}, {key, number}, {key, returned}, {add}, {key, remove: true} or {key, pair, same}',
      );
    }
    const version = await listVersion();
    const [orders, status] = await Promise.all([readOrders(), readStatus()]);

    return json({orders, version, ...status});
  });
}
