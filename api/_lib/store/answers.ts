// What you say of an order yourself: added by hand, ignored, done, its tracking number, sent back, a resale.

import {sameNumber} from '../carriers.js';
import {HttpError} from '../http.js';
import type {trackingOf} from '../numbers.js';
import type {Order, Returned} from '../orders.js';
import {saveFacts} from './facts.js';
import {alone, countChange, ordersAt, writeOrders} from './held.js';
import {FOLLOWED, FOLLOWED_ORDERS, IGNORED, MARKED_DONE, ORDERS, PAIRS, redis} from './keys.js';

/** What a sale or purchase made in person is: added by hand, as there is no page to read it from. */
export type ByHand = {side: 'sale' | 'purchase'; title: string; price: number; day: string};

/**
 * Adds a sale or purchase made off the sites (in person) as an order of its own ("person" site, done on its day). A
 * sale of something bought on a site pairs with that purchase like any resale.
 */
export async function addByHand({side, title, price, day}: ByHand): Promise<string> {
  const named = `${day}-${title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)}`;
  // Two of the same on one day (two chairs sold) are two orders: the second gets a number.
  let id = named;
  for (let count = 2; await redis().hexists(ORDERS, `person:${id}`); count++) id = `${named}-${count}`;
  await saveFacts([
    {
      site: 'person',
      side,
      id,
      title,
      price,
      currency: 'EUR',
      createdAt: day,
      updatedAt: day,
      stage: 'done',
      timeline: [{at: day, label: 'sale' === side ? 'Sold in person' : 'Bought in person'}],
    },
  ]);

  return `person:${id}`;
}

/** Takes back an order added by hand (only those: the others come back with the next read of their page). */
export async function removeByHand(key: string): Promise<void> {
  if (!key.startsWith('person:')) throw new HttpError(400, 'Only orders added by hand can be removed');
  await writeOrders([], [key]);
}

/** Leaves an order out of the totals and flips (bought for someone else), or counts it again. */
export async function ignoreOrder(key: string, ignore: boolean): Promise<void> {
  if (ignore) await redis().hset(IGNORED, {[key]: new Date().toISOString()});
  else await redis().hdel(IGNORED, key);
  await countChange();
}

/** Marks an order done, or leaves it to its site again. */
export async function markDone(key: string, done: boolean): Promise<void> {
  if (done) await redis().hset(MARKED_DONE, {[key]: new Date().toISOString()});
  else await redis().hdel(MARKED_DONE, key);
  await countChange();
}

/**
 * Gives an order the tracking number you typed, with its carrier and Track link, or takes it away (null). A purchase
 * with a number is on its way. What was read of another number's parcel goes. Says whether the order is there.
 */
export function setNumber(key: string, given: ReturnType<typeof trackingOf> | null): Promise<boolean> {
  return alone(async () => {
    const [order] = await ordersAt([key]);
    if (!order) return false;
    const {trackingNumber, carrier, trackingUrl, numberByYou, stage, ...rest} = order;
    const before = numberByYou ?? {stage, carrier, trackingUrl};
    let next: Order = {...rest, stage, trackingNumber, carrier, trackingUrl};
    if (!given || !sameNumber(trackingNumber, given.trackingNumber)) {
      const {scans, scansFrom, scansReadAt, scansRead, trackPage, lastMile, expected, ...plain} = next;
      next = {...plain, ...(expected?.estimate ? {expected} : {})};
      const old = trackingNumber?.replace(/\s+/g, '').toUpperCase();
      if (old) await Promise.all([redis().hdel(FOLLOWED, old), redis().hdel(FOLLOWED_ORDERS, old)]);
    }
    if (given) {
      const sent = 'purchase' === order.side && ['ongoing', 'paid'].includes(stage ?? 'ongoing');
      next = {...next, carrier: undefined, trackingUrl: undefined, ...given, numberByYou: before};
      if (sent) next.stage = 'shipped';
    } else {
      next = {...next, trackingNumber: undefined, carrier: before.carrier, trackingUrl: before.trackingUrl};
      if ('shipped' === stage) next.stage = before.stage;
    }
    await writeOrders([next]);

    return true;
  });
}

/**
 * Marks a purchase sent back, with the return parcel's number and Track link if you gave one, or takes the mark away
 * (null). What was read of the return parcel stays while its number does. Says whether the order is there.
 */
export function setReturned(key: string, given: ReturnType<typeof trackingOf> | undefined | null): Promise<boolean> {
  return alone(async () => {
    const [order] = await ordersAt([key]);
    if (!order) return false;
    const {returned, ...rest} = order;
    const {stage, scans, scansRead} =
      given && returned && sameNumber(returned.trackingNumber, given.trackingNumber) ? returned : ({} as Returned);
    const read = {...(stage ? {stage} : {}), ...(scans ? {scans, scansRead} : {})};
    await writeOrders([
      null === given ? rest : {...rest, returned: {at: returned?.at ?? new Date().toISOString(), ...given, ...read}},
    ]);

    return true;
  });
}

/** Says whether a sale resells a purchase, for a pair Colisée was unsure of (or any other). */
export async function answerPair(sale: string, purchase: string, same: boolean): Promise<void> {
  await redis().hset(PAIRS, {[`${sale} ${purchase}`]: same ? 'same' : 'different'});
  await countChange();
}
