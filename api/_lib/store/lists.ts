// The orders as the app and the extension ask for them: with your answers, their links, and which to read again.

import type {Ad} from '../ads.js';
import {readablePage, trackPageOf} from '../carriers.js';
import {carrierOfNumber, pageOfNumber} from '../numbers.js';
import {conversationKeys, listOrders, type Order, type Returned} from '../orders.js';
import {settledToday} from '../shops.js';
import {SITE_INFO} from '../sites.js';
import {allOrders, allOthers} from './held.js';
import {FOLLOWED, redis} from './keys.js';
import {readWatchEvery} from './status.js';

/**
 * The ads you marked sold in person, as sales: one per mark (one tap marks an item's ad on each site at the same time,
 * so ads marked together are one sale), dated by the ad's last message, else the day you marked it. None for an ad a
 * sale on the site already accounts for.
 */
const salesInPerson = (ads: Record<string, Ad>, marks: Record<string, string>, orders: Order[]): Order[] => {
  const onSite = new Set(
    orders.flatMap(order => ('sale' === order.side && order.itemId ? [`${order.site}:${order.itemId}`] : [])),
  );
  const byMark = new Map<string, Ad[]>();
  for (const [key, markedAt] of Object.entries(marks)) {
    const ad = ads[key];
    if (ad && !onSite.has(key)) byMark.set(markedAt, [...(byMark.get(markedAt) ?? []), ad]);
  }

  return [...byMark].map(([markedAt, marked]) => {
    const ad = marked.find(one => undefined !== one.price) ?? marked[0];
    const at =
      marked
        .flatMap(one => (one.messagedAt ? [one.messagedAt] : []))
        .sort()
        .at(-1) ?? markedAt;

    return {
      key: `${ad.site}:in-person-${ad.key.slice(ad.key.indexOf(':') + 1)}`,
      site: ad.site,
      side: 'sale',
      title: ad.title,
      photo: ad.photo,
      price: ad.price,
      createdAt: at,
      updatedAt: at,
      stage: 'done',
      timeline: [{at, label: 'Sold in person'}],
      adKeys: marked.map(one => one.key),
    };
  });
};

/**
 * Track ↗ goes to the carrier that has the parcel now: the Track page the extension last read with the latest scan, or,
 * for a Shop2Shop by Chronopost parcel that Vinted links to DPD Germany (its first leg), Chronopost's page, which shows
 * both legs. A number that came with no carrier and no link (Discogs' mails) gets those its shape tells.
 */
const withTrackLink = (order: Order): Order => {
  const {trackingNumber: number, carrier, trackingUrl} = order;
  const told = number && !carrier && !trackingUrl ? carrierOfNumber(number.replace(/\s+/g, '')) : undefined;
  if (told && number) {
    const link = order.trackPage ?? pageOfNumber(told, number.replace(/\s+/g, ''));

    return {...order, carrier: told, ...(link ? {trackingUrl: link} : {})};
  }
  const shop2shop =
    order.trackingNumber && /chronopost/i.test(order.carrier ?? '') && /dpd\.de/i.test(order.trackingUrl ?? '')
      ? trackPageOf('www.chronopost.fr', order.trackingNumber.replace(/\s+/g, ''))
      : undefined;
  const page = order.trackPage ?? shop2shop;

  return page ? {...order, trackingUrl: page} : order;
};

/** Open on <site> for an order known only from its mails: the site's page for it (sites.ts). */
const withOrderPage = (order: Order): Order => {
  if (order.url || order.conversationUrl) return order;
  const page = SITE_INFO[order.site].orderPage?.(order.key.slice(`${order.site}:`.length));

  return page ? {...order, url: page} : order;
};

export async function readOrders(): Promise<Order[]> {
  const [stored, others, followed] = await Promise.all([
    allOrders(),
    allOthers(),
    redis().hgetall<Record<string, string>>(FOLLOWED),
  ]);
  const {conversations, ads, soldInPerson, ignored, markedDone, pairs: answered} = others;
  const pairs = new Map<string, Record<string, boolean>>();
  for (const [field, answer] of Object.entries(answered)) {
    const [sale, purchase] = field.split(' ');
    if (sale && purchase) pairs.set(sale, {...pairs.get(sale), [purchase]: 'same' === answer});
  }
  // What you said of an order: ignored, or which purchases a sale resells. Also on the sales you marked sold in person.
  const answeredOn = (order: Order): Order => {
    const marked = ignored[order.key] ? {...order, ignored: true} : order;

    return pairs.has(order.key) ? {...marked, pairs: pairs.get(order.key)} : marked;
  };
  const orders = Object.values(stored).map(saved => {
    const kept = answeredOn(saved);
    const number = kept.trackingNumber?.replace(/\s+/g, '').toUpperCase();
    const order = withOrderPage(
      withTrackLink('purchase' === kept.side && number && followed?.[number] ? {...kept, followed: true} : kept),
    );
    if ('leboncoin' !== order.site) return order;
    const conversation = conversationKeys(order)
      .map(key => conversations[key])
      .find(Boolean);

    return conversation ? {...order, conversationUrl: `https://www.leboncoin.fr/messages/id/${conversation}`} : order;
  });

  // Done by your mark until the order is over by itself (a cancelled one shows as cancelled, marked or not).
  const closedByYou = (order: Order): Order =>
    markedDone[order.key] && order.stage && 'done' !== order.stage && 'cancelled' !== order.stage
      ? {...order, stage: 'done', markedDone: order.stage}
      : order;

  return listOrders([
    ...orders.map(settledToday).map(closedByYou),
    ...salesInPerson(ads, soldInPerson, orders).map(answeredOn),
  ]);
}

/** The order ids a site's pages use: Vinted's conversation, Leboncoin's transaction (keys made another way are left). */
const SITE_IDS = {vinted: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, leboncoin: /^\d+$/};

/**
 * A site's orders still under way (or not opened yet), the last to move first, by their ids on the site: the extension
 * reads each one again from any of that site's pages, so you need not open them one by one.
 */
export async function openOrderIds(site: keyof typeof SITE_IDS, limit = 25): Promise<string[]> {
  const stored = Object.values(await allOrders());
  const when = (order: Order) => String(order.updatedAt ?? order.createdAt ?? '');

  return stored
    .filter(order => order.site === site && 'done' !== order.stage && 'cancelled' !== order.stage)
    .sort((one, other) => when(other).localeCompare(when(one)))
    .map(order => order.key.slice(site.length + 1))
    .filter(id => SITE_IDS[site].test(id))
    .slice(0, limit);
}

/** A Track page is opened again up to this much before its time: the extension asks about every 3 hours. */
const TRACK_PAGE_EARLY = 30 * 60_000;

/**
 * The carriers' Track pages of the parcels on their way, for the extension to open in the background and read: those
 * Colisée has a reader for and that were not read lately (by any browser, or opened by you; how often is chosen on
 * Usage), the longest unread first. A purchase you sent back has its return parcel's page read instead, until the
 * seller has it or you are refunded.
 */
export async function trackPagesToRead(limit = 15): Promise<string[]> {
  const {pages: minutes} = await readWatchEvery();
  if (0 === minutes) return [];
  const fresh = minutes * 60_000 - TRACK_PAGE_EARLY;
  const readAt = (parcel: Order | Returned) => Date.parse(parcel.scansRead?.extension ?? '') || 0;
  const pages = (await readOrders())
    .filter(order => !order.ignored)
    .flatMap((order): (Order | Returned)[] => {
      const {returned, stage, markedDone} = order;
      if (returned?.trackingNumber) {
        return 'cancelled' === stage || markedDone || 'delivered' === returned.stage ? [] : [returned];
      }

      return 'shipped' === stage || 'pickup' === stage ? [order] : [];
    })
    .filter(parcel => fresh < Date.now() - readAt(parcel))
    .sort((one, other) => readAt(one) - readAt(other))
    .flatMap(parcel => [
      readablePage(parcel.trackingUrl, parcel.trackingNumber),
      ...('lastMile' in parcel ? [readablePage(parcel.lastMile?.url, parcel.lastMile?.number)] : []),
    ])
    .filter(page => undefined !== page);

  return [...new Set(pages)].slice(0, limit);
}
