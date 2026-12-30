// Your own ads: kept, listed newest first, and marked sold in person.

import type {Ad, AdsPage} from '../ads.js';
import {HttpError} from '../http.js';
import type {Order} from '../orders.js';
import {allOrders, allOthers, countChange, storedSame} from './held.js';
import {ADS, redis, SOLD_IN_PERSON} from './keys.js';

/**
 * Your ads, newest first: by the day they were listed, then (Vinted gives no day) by their number, newer ones higher.
 * An ad with a sale under way counts as sold: Leboncoin keeps it on sale in its dashboard until the sale is over, but
 * its order names the ad (`itemId`).
 */
export async function readAdList(): Promise<Ad[]> {
  const [{ads: stored, soldInPerson}, orders] = await Promise.all([allOthers(), allOrders()]);
  const sales = new Map<string, Order>(
    Object.values(orders).flatMap(order =>
      'sale' === order.side && 'cancelled' !== order.stage && order.itemId
        ? [[`${order.site}:${order.itemId}`, order] as const]
        : [],
    ),
  );
  // A sold ad known only from your conversations has no price: its sale has one.
  const ads = Object.values(stored).map(ad => {
    const sale = sales.get(ad.key);
    if (sale) return {...ad, open: false, sold: true, price: ad.price ?? sale.price};

    return soldInPerson[ad.key] ? {...ad, open: false, sold: true, soldInPerson: true} : ad;
  });
  const numberOf = (ad: Ad) => Number(ad.key.slice(ad.key.indexOf(':') + 1)) || 0;
  // Vinted gives no listing day, but its item numbers grow with time: an item is no older than the first sale or
  // purchase of any Vinted item numbered after it. Each order's item, highest number first, with the earliest day
  // among it and the ones above.
  let earliest = '';
  const bounds = Object.values(orders)
    .flatMap(order =>
      'vinted' === order.site && order.itemId && order.createdAt
        ? [{number: Number(order.itemId), at: order.createdAt}]
        : [],
    )
    .sort((one, other) => other.number - one.number)
    .map(bound => {
      earliest = !earliest || bound.at < earliest ? bound.at : earliest;

      return {number: bound.number, at: earliest};
    });
  const now = new Date().toISOString();
  const vintedDay = (ad: Ad) => {
    const number = numberOf(ad);

    // Numbered above every order's item: newer than all of them.
    return bounds.filter(bound => number <= bound.number).at(-1)?.at ?? now;
  };
  const dayOf = (ad: Ad) =>
    ad.listedAt ?? ad.seenAt ?? ('vinted' === ad.site ? vintedDay(ad) : undefined) ?? ad.messagedAt ?? '';

  return ads.sort((one, other) => dayOf(other).localeCompare(dayOf(one)) || numberOf(other) - numberOf(one));
}

/** Marks your ads (an item's ad on each site) sold in person, or takes the mark back. Gives the ads anew. */
export async function markSoldInPerson(keys: string[], sold: boolean): Promise<Ad[]> {
  const store = redis();
  const known = await Promise.all(keys.map(key => store.hexists(ADS, key)));
  if (0 === keys.length || known.some(found => !found)) throw new HttpError(404, 'No such ad');
  if (sold) {
    const at = new Date().toISOString();
    await store.hset(SOLD_IN_PERSON, Object.fromEntries(keys.map(key => [key, at])));
  } else {
    await store.hdel(SOLD_IN_PERSON, ...keys);
  }
  await countChange();

  return readAdList();
}

/**
 * Keeps the ads a page lists. A page that lists them all marks that site's ads it no longer shows as deleted (they stay,
 * under Closed); a page that only mentions ads (your conversations) adds to the stored ones without replacing them; a
 * conversation's page only gives a stored ad the price it lacks.
 */
export async function saveAds(page: AdsPage): Promise<number> {
  const store = redis();
  const stored = (await store.hgetall<Record<string, Ad>>(ADS)) ?? {};
  const read = page.ads.flatMap((ad): Ad[] => {
    const known = stored[ad.key];
    if (page.fill)
      return known && undefined === known.price && undefined !== ad.price ? [{...known, price: ad.price}] : [];

    if (!page.merge) return [{...ad, seenAt: known ? known.seenAt : new Date().toISOString()}];

    return [
      known
        ? {
            ...known,
            open: known.open && ad.open,
            price: known.price ?? ad.price,
            deleted: ad.deleted ?? known.deleted,
            messagedAt: [ad.messagedAt, known.messagedAt].filter(Boolean).sort().at(-1),
          }
        : ad,
    ];
  });
  const gone = page.complete
    ? Object.values(stored).filter(
        ad => ad.site === page.site && !ad.deleted && !page.ads.some(listed => listed.key === ad.key),
      )
    : [];
  const changed = [...read, ...gone.map(ad => ({...ad, open: false, deleted: true}))].filter(
    ad => !storedSame(ad, stored[ad.key]),
  );
  if (0 < changed.length) {
    await store.hset(ADS, Object.fromEntries(changed.map(ad => [ad.key, ad])));
    await countChange();
  }

  return page.ads.length;
}
