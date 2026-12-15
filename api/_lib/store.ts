import {Redis} from '@upstash/redis';
import type {Ad, AdsPage} from './ads.js';
import {sameNumber, trackPageOf, type Scans} from './carriers.js';
import {HttpError} from './http.js';
import {
  conversationKeys,
  layFacts,
  listOrders,
  planFacts,
  STAGES,
  type Fact,
  type Order,
  type ReadStatus,
  type ScanSource,
  type Site,
  type Step,
  shipmentTiesOf,
  tiesOf,
  withShipmentOrders,
} from './orders.js';
import {withShopPhoto} from './photos.js';
import {settledToday} from './shops.js';
import {withEuros} from './rates.js';
import type {Wallet, WalletRead} from './wallets.js';

/** Every order, by key (`vinted:<conversation>`, `leboncoin:<purchase>`). */
export const ORDERS = 'colisee:orders';
/** Vinted order numbers, each to its conversation: ties an order's shipment page to the order. */
export const VINTED_ORDERS = 'colisee:vinted-orders';
/** Vinted shipment numbers, each to its order number: ties a sale's shipping label to the order. */
export const VINTED_SHIPMENTS = 'colisee:vinted-shipments';
/** Leboncoin conversations, by ad and person (`conversationKeys`): ties each order to its conversation. */
export const LEBONCOIN_CONVERSATIONS = 'colisee:leboncoin-conversations';
/** Your own ads, by key (`leboncoin:<ad id>`). */
export const ADS = 'colisee:ads';
/** The purchases' tracking numbers you follow on 17TRACK, each with when you chose to (track17.ts). */
export const FOLLOWED = 'colisee:track17';
/** The ads you marked sold in person, by key, each with the time you marked it: kept apart, so a new read keeps it. */
export const SOLD_IN_PERSON = 'colisee:ads-sold-in-person';
/** The orders you chose to leave out (bought for someone else), by key, each with when: kept apart from the orders. */
export const IGNORED = 'colisee:ignored';
/** Your answers on pairs Colisée was unsure of, by "<sale key> <purchase key>": "same" item or "different". */
export const PAIRS = 'colisee:pairs';
/** When each site's orders or ads were last read, by site. */
export const READ_AT = 'colisee:read-at';
/** When something changed with no page asking (the extension saved a page, a 17TRACK read found new scans). */
export const CHANGED_AT = 'colisee:changed-at';
/** A site whose order page gave nothing for an order Colisée knows (its reader no longer fits): when, and which page. */
export const MISSED = 'colisee:missed';
/** What your Vinted and Leboncoin wallets hold, by site, as their pages last loaded it (wallets.ts). */
export const WALLETS = 'colisee:wallets';

/** A wallet just read: it replaces that site's. */
export async function saveWallet(site: string, wallet: WalletRead): Promise<void> {
  await redis().hset(WALLETS, {[site]: {...wallet, at: new Date().toISOString()}});
}

/**
 * After a page is read: when the site was last read, and whether one of its pages that always names an order (`expected`,
 * the order's key) gave nothing for an order Colisée knows, which means the site changed that page.
 */
export async function noteRead(site: string, read: boolean, expected?: {key: string; url: string}): Promise<boolean> {
  const at = new Date().toISOString();
  if (!read && expected) {
    if (!(await redis().hexists(ORDERS, expected.key))) return false;
    const page = new URL(expected.url).pathname.replace(/[0-9a-f-]{36}|\d{4,}/g, '<id>');
    await redis().hset(MISSED, {[site]: {at, page}});

    return true;
  }
  if (!read) return false;
  const pipeline = redis().pipeline();
  pipeline.hset(READ_AT, {[site]: at});
  if (expected) pipeline.hdel(MISSED, site);
  await pipeline.exec();

  return false;
}

/** Something changed with no page asking: open pages of the app load their lists again. */
export async function noteChanged(): Promise<void> {
  await redis().set(CHANGED_AT, new Date().toISOString());
}

/** When something last changed with no page asking, if ever. */
export async function changedAt(): Promise<string | null> {
  return (await redis().get<string>(CHANGED_AT)) ?? null;
}

export async function readStatus(): Promise<ReadStatus> {
  const [readAt, missed, wallets] = await Promise.all([
    redis().hgetall<Record<string, string>>(READ_AT),
    redis().hgetall<ReadStatus['missed']>(MISSED),
    redis().hgetall<Record<string, Wallet>>(WALLETS),
  ]);

  return {readAt: readAt ?? {}, missed: missed ?? {}, wallets: wallets ?? {}};
}

let client: Redis | null = null;

/** The shared Upstash Redis, from the variables Vercel adds when the store is connected. */
export function redis() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new HttpError(503, 'The order store is not connected yet');
  client ??= new Redis({url, token});

  return client;
}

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
 * both legs.
 */
const withTrackLink = (order: Order): Order => {
  const shop2shop =
    order.trackingNumber && /chronopost/i.test(order.carrier ?? '') && /dpd\.de/i.test(order.trackingUrl ?? '')
      ? trackPageOf('www.chronopost.fr', order.trackingNumber.replace(/\s+/g, ''))
      : undefined;
  const page = order.trackPage ?? shop2shop;

  return page ? {...order, trackingUrl: page} : order;
};

/**
 * Open on <site> for an order known only from its mails (a site read gives its own link): the site's page for that
 * order, from its number, or its orders page where the site keys orders by another id or has one page for all.
 */
const ORDER_PAGES: Partial<Record<Site, (id: string) => string>> = {
  aliexpress: id => `https://www.aliexpress.com/p/order/detail.html?orderId=${id}`,
  alltricks: id => `https://www.alltricks.fr/mon-compte/details-commandes/${id}`,
  amazon: id => `https://www.amazon.fr/your-orders/order-details?orderID=${id}`,
  banggood: id => `https://www.banggood.com/index.php?com=account&t=ordersDetail&ordersId=${id}`,
  cdiscount: id => `https://clients.cdiscount.com/DisplayOrderTrackingByScopusId/${id}.html`,
  darty: () => 'https://www.darty.com/espace_client/mes-commandes',
  decathlon: () => 'https://www.decathlon.fr/account/myPurchase',
  ebay: id => `https://order.ebay.fr/ord/show?orderId=${encodeURIComponent(id)}`,
  fnac: () => 'https://secure.fnac.com/account/order',
  ikea: id => `https://www.ikea.com/fr/fr/purchases/${id}/`,
};

const withOrderPage = (order: Order): Order => {
  if (order.url || order.conversationUrl) return order;
  const page = ORDER_PAGES[order.site]?.(order.key.slice(`${order.site}:`.length));

  return page ? {...order, url: page} : order;
};

export async function readOrders(): Promise<Order[]> {
  const [stored, conversations, ads, marks, followed, ignored, answered] = await Promise.all([
    redis().hgetall<Record<string, Order>>(ORDERS),
    redis().hgetall<Record<string, string>>(LEBONCOIN_CONVERSATIONS),
    redis().hgetall<Record<string, Ad>>(ADS),
    redis().hgetall<Record<string, string>>(SOLD_IN_PERSON),
    redis().hgetall<Record<string, string>>(FOLLOWED),
    redis().hgetall<Record<string, string>>(IGNORED),
    redis().hgetall<Record<string, string>>(PAIRS),
  ]);
  const pairs = new Map<string, Record<string, boolean>>();
  for (const [field, answer] of Object.entries(answered ?? {})) {
    const [sale, purchase] = field.split(' ');
    if (sale && purchase) pairs.set(sale, {...pairs.get(sale), [purchase]: 'same' === answer});
  }
  // What you said of an order: ignored, or which purchases a sale resells. Also on the sales you marked sold in person.
  const answeredOn = (order: Order): Order => {
    const marked = ignored?.[order.key] ? {...order, ignored: true} : order;

    return pairs.has(order.key) ? {...marked, pairs: pairs.get(order.key)} : marked;
  };
  const orders = Object.values(stored ?? {}).map(saved => {
    const kept = answeredOn(saved);
    const number = kept.trackingNumber?.replace(/\s+/g, '').toUpperCase();
    const order = withOrderPage(
      withTrackLink('purchase' === kept.side && number && followed?.[number] ? {...kept, followed: true} : kept),
    );
    if ('leboncoin' !== order.site) return order;
    const conversation = conversationKeys(order)
      .map(key => conversations?.[key])
      .find(Boolean);

    return conversation ? {...order, conversationUrl: `https://www.leboncoin.fr/messages/id/${conversation}`} : order;
  });

  return listOrders([...orders.map(settledToday), ...salesInPerson(ads ?? {}, marks ?? {}, orders).map(answeredOn)]);
}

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
  await redis().hdel(ORDERS, key);
}

/** Leaves an order out of the totals and flips (bought for someone else), or counts it again. */
export async function ignoreOrder(key: string, ignore: boolean): Promise<void> {
  if (ignore) await redis().hset(IGNORED, {[key]: new Date().toISOString()});
  else await redis().hdel(IGNORED, key);
}

/** Says whether a sale resells a purchase, for a pair Colisée was unsure of (or any other). */
export async function answerPair(sale: string, purchase: string, same: boolean): Promise<void> {
  await redis().hset(PAIRS, {[`${sale} ${purchase}`]: same ? 'same' : 'different'});
}

/** The order ids a site's pages use: Vinted's conversation, Leboncoin's transaction (keys made another way are left). */
const SITE_IDS = {vinted: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, leboncoin: /^\d+$/};

/**
 * A site's orders still under way (or not opened yet), the last to move first, by their ids on the site: the extension
 * reads each one again from any of that site's pages, so you need not open them one by one.
 */
export async function openOrderIds(site: keyof typeof SITE_IDS, limit = 25): Promise<string[]> {
  const stored = Object.values((await redis().hgetall<Record<string, Order>>(ORDERS)) ?? {});
  const when = (order: Order) => String(order.updatedAt ?? order.createdAt ?? '');

  return stored
    .filter(order => order.site === site && 'done' !== order.stage && 'cancelled' !== order.stage)
    .sort((one, other) => when(other).localeCompare(when(one)))
    .map(order => order.key.slice(site.length + 1))
    .filter(id => SITE_IDS[site].test(id))
    .slice(0, limit);
}

/**
 * Your ads, newest first: by the day they were listed, then (Vinted gives no day) by their number, newer ones higher.
 * An ad with a sale under way counts as sold: Leboncoin keeps it on sale in its dashboard until the sale is over, but
 * its order names the ad (`itemId`).
 */
export async function readAdList(): Promise<Ad[]> {
  const [stored, orders, inPerson] = await Promise.all([
    redis().hgetall<Record<string, Ad>>(ADS),
    redis().hgetall<Record<string, Order>>(ORDERS),
    redis().hgetall<Record<string, string>>(SOLD_IN_PERSON),
  ]);
  const sales = new Map<string, Order>(
    Object.values(orders ?? {}).flatMap(order =>
      'sale' === order.side && 'cancelled' !== order.stage && order.itemId
        ? [[`${order.site}:${order.itemId}`, order] as const]
        : [],
    ),
  );
  // A sold ad known only from your conversations has no price: its sale has one.
  const ads = Object.values(stored ?? {}).map(ad => {
    const sale = sales.get(ad.key);
    if (sale) return {...ad, open: false, sold: true, price: ad.price ?? sale.price};

    return inPerson?.[ad.key] ? {...ad, open: false, sold: true, soldInPerson: true} : ad;
  });
  const numberOf = (ad: Ad) => Number(ad.key.slice(ad.key.indexOf(':') + 1)) || 0;
  // Vinted gives no listing day, but its item numbers grow with time: an item is no older than the first sale or
  // purchase of any Vinted item numbered after it. Each order's item, highest number first, with the earliest day
  // among it and the ones above.
  let earliest = '';
  const bounds = Object.values(orders ?? {})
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
  const changed = [...read, ...gone.map(ad => ({...ad, open: false, deleted: true}))];
  if (0 < changed.length) await store.hset(ADS, Object.fromEntries(changed.map(ad => [ad.key, ad])));

  return page.ads.length;
}

/**
 * Lays a carrier's scans over the orders with that tracking number (the number of the order's Track link): they join
 * its timeline, and the stage moves forward (on its way, at the pick-up point, delivered), never back and never past
 * done or cancelled. Gives how many orders it changed.
 */
/** The latest moment among steps, in milliseconds (none: 0); sources write their zones differently, so as times. */
const latestOf = (steps: Step[]): number => Math.max(0, ...steps.map(step => Date.parse(step.at) || 0));

const minuteOf = (step: Step): string => {
  const time = Date.parse(step.at);

  return Number.isNaN(time) ? step.at : new Date(time).toISOString().slice(0, 16);
};

/**
 * A parcel's scans after a read: each source's whole history (a Track page or 17TRACK gives all of it each time), side by
 * side, so a sparse read (17TRACK asking DPD Germany: 2 scans, where Chronopost's page gave 11) adds its newest scan
 * without wiping the rest. A source's new read replaces its own earlier steps unless it knows less (its latest scan is
 * older). A 17TRACK scan at the same minute as a Track page's is the same moment, told twice: the page's, which names
 * the place, is kept. Steps kept from before sources were marked count as `before` (the order's `scansFrom`).
 */
export const mergeScans = (kept: Step[], read: Step[], from: ScanSource, before: ScanSource): Step[] => {
  const sourced = kept.map(step => ({...step, from: step.from ?? before}));
  const own = sourced.filter(step => step.from === from);
  const others = sourced.filter(step => step.from !== from);
  const fresh = read.map(step => ({...step, from}));
  const newer = latestOf(fresh) >= latestOf(own);
  // A mail tells one step at a time, so the steps of each mail add up; a Track page's or 17TRACK's new read tells them
  // all, so it replaces its own earlier ones.
  const mine =
    'mail' === from
      ? [...own, ...fresh.filter(step => !own.some(old => old.at === step.at && old.label === step.label))]
      : newer
        ? fresh
        : own;
  const all = [...others, ...mine];
  const onPages = new Set(all.filter(step => 'extension' === step.from).map(minuteOf));

  return all
    .filter(step => 'extension' === step.from || !onPages.has(minuteOf(step)))
    .sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
};

const LOCK = 'colisee:orders-lock';
const LOCK_MS = 15_000;

/**
 * Runs a read, merge and write of the orders on its own. Pages saved at once (Chrome, Safari, the phone, dev and live
 * share the store) would each write back what they read, and the last write would undo the others' changes (fresh
 * scans, a stage moved on). Waits for its turn up to the lock's life, then goes ahead rather than lose the page.
 */
async function alone<Result>(work: () => Promise<Result>): Promise<Result> {
  const token = crypto.randomUUID();
  const until = Date.now() + LOCK_MS;
  while (Date.now() < until && 'OK' !== (await redis().set(LOCK, token, {nx: true, px: LOCK_MS}))) {
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  try {
    return await work();
  } finally {
    if (token === (await redis().get<string>(LOCK))) await redis().del(LOCK);
  }
}

/** A tracking number named in a link as a whole ("?numero=123456"), not as part of a longer number. */
export const linkNames = (link: string | undefined, number: string): boolean =>
  Boolean(link) &&
  new RegExp(`(^|[^A-Z0-9])${number.toUpperCase().replace(/[^A-Z0-9]/g, '')}([^A-Z0-9]|$)`).test(
    (link ?? '').toUpperCase(),
  );

export async function saveScans(scans: Scans[], from: ScanSource): Promise<{orders: number; added: number}> {
  const read = scans.filter(scan => 0 < scan.steps.length || scan.stage);
  if (0 === read.length) return {orders: 0, added: 0};

  return alone(() => mergeScansIntoOrders(read, from));
}

async function mergeScansIntoOrders(read: Scans[], from: ScanSource): Promise<{orders: number; added: number}> {
  const stored = Object.values((await redis().hgetall<Record<string, Order>>(ORDERS)) ?? {});
  const changed: Order[] = [];
  for (const order of stored) {
    const scan = read.find(
      scan =>
        sameNumber(order.trackingNumber, scan.trackingNumber) ||
        sameNumber(order.lastMile?.number, scan.trackingNumber) ||
        linkNames(order.trackingUrl, scan.trackingNumber),
    );
    if (!scan) continue;
    const kept = order.scans ?? [];
    const merged = mergeScans(kept, scan.steps, from, order.scansFrom ?? 'extension');
    const now = new Date().toISOString();
    const next: Order =
      0 < scan.steps.length
        ? {...order, scans: merged, scansFrom: from, scansReadAt: now, scansRead: {...order.scansRead, [from]: now}}
        : {...order, scans: kept};
    // Track ↗ goes to the carrier whose page knows the latest scan (a Shop2Shop parcel: DPD Germany's, then
    // Chronopost's).
    if (scan.page && 'extension' === from && latestOf(scan.steps) >= latestOf(kept)) {
      next.trackPage = scan.page;
    }
    if (scan.lastMile) next.lastMile = scan.lastMile;
    if (scan.expected) next.expected = scan.expected;
    else if (null === scan.expected) delete next.expected;
    const settled = 'done' === order.stage || 'cancelled' === order.stage;
    if (scan.stage && !settled && STAGES.indexOf(order.stage ?? 'ongoing') < STAGES.indexOf(scan.stage)) {
      next.stage = scan.stage;
    }
    const latest = next.scans?.at(-1)?.at;
    if (latest && Date.parse(latest) > Date.parse(next.updatedAt ?? '0')) next.updatedAt = latest;
    changed.push(next);
  }
  if (0 < changed.length) await redis().hset(ORDERS, Object.fromEntries(changed.map(order => [order.key, order])));

  return {orders: changed.length, added: 0};
}

/** Lays what one page said over the stored orders. Gives how many orders it changed. */
/** A shop order's shop, from its key: "bike-mailorder" for `shop:bike-mailorder.de/123`. */
const shopNameOf = (key: string): string =>
  key
    .split(':')[1]
    ?.split('/')[0]
    ?.replace(/\.[a-z.]+$/, '') ?? '';

/**
 * Facts from a mail, tied to the orders Colisée already keeps:
 * - one that names only its ad or its title (a Leboncoin mail) goes to the latest order on its side with that ad, else
 *   with that title, placed in the two months before the mail;
 * - a shop order already kept under another number (saved from the shop's account page: Shopify numbers an order two
 *   ways), the same shop, price and week, goes to that order;
 * - one under the number a shop prints, where its site keys orders by another id (Fnac, PrestaShop), goes to the order
 *   with that `reference`;
 * - one with no title and no price (a shop's "shipped" mail) only adds to an order already kept.
 * A fact none of these finds an order for is dropped rather than kept as an order of its own.
 */
export async function tieToStored(facts: Fact[]): Promise<Fact[]> {
  if (0 === facts.length) return facts;

  return tieFacts(facts, Object.values((await redis().hgetall<Record<string, Order>>(ORDERS)) ?? {}));
}

const sameTitle = (one: string | undefined, other: string): boolean =>
  one?.replace(/\s+/g, ' ').trim().toLowerCase() === other.replace(/\s+/g, ' ').trim().toLowerCase();

/** What `tieToStored` does, over the orders given. */
export function tieFacts(facts: Fact[], stored: Order[]): Fact[] {
  const kept = new Set(stored.map(order => order.key));
  const idOf = (order: Order, site: string) => order.key.slice(`${site}:`.length);

  return facts.flatMap(fact => {
    if (!fact.id && !fact.orderId) {
      const named = stored
        .filter(one => one.site === fact.site && (!fact.side || one.side === fact.side))
        .sort((one, other) => String(other.createdAt ?? '').localeCompare(String(one.createdAt ?? '')));
      const told = Date.parse(fact.timeline?.[0]?.at ?? '');
      const order =
        named.find(one => fact.itemId && one.itemId === fact.itemId) ??
        // Several ads sold as one ("Lot de 4 articles") have a number of their own: the title is all they share.
        named.find(one => {
          const before = told - Date.parse(one.createdAt ?? '');

          return fact.title && sameTitle(one.title, fact.title) && -86_400_000 < before && before < 60 * 86_400_000;
        });

      return order ? [{...fact, id: idOf(order, fact.site)}] : [];
    }
    const key = `${fact.site}:${fact.id}`;
    if (!fact.id || kept.has(key)) return [fact];
    // A mail names the order by the number the shop prints, where its site keys it by another id.
    const printed = stored.find(order => order.site === fact.site && order.reference === fact.id);
    if (printed) return [{...fact, id: idOf(printed, fact.site)}];
    if (undefined === fact.price && !fact.title && !fact.untitled) return [];
    const twin = stored.find(
      order =>
        order.site === fact.site &&
        shopNameOf(order.key) === shopNameOf(key) &&
        order.price === fact.price &&
        Math.abs(Date.parse(order.createdAt ?? '') - Date.parse(fact.createdAt ?? '')) < 7 * 86_400_000,
    );

    return [twin ? {...fact, id: idOf(twin, fact.site)} : fact];
  });
}

export async function saveFacts(saved: Fact[]): Promise<{orders: number; added: number}> {
  if (0 === saved.length) return {orders: 0, added: 0};
  const store = redis();

  // A label names only its Vinted shipment: the order number comes from this page's shipment call, or an earlier one.
  const shipments = shipmentTiesOf(saved);
  const orderOf = new Map(shipments);
  const unknown = [
    ...new Set(
      saved.flatMap(fact =>
        fact.shipmentId && !fact.id && !fact.orderId && !shipments.has(fact.shipmentId) ? [fact.shipmentId] : [],
      ),
    ),
  ];
  if (0 < unknown.length) {
    const known = (await store.hmget<Record<string, string | null>>(VINTED_SHIPMENTS, ...unknown)) ?? {};
    for (const [shipment, orderId] of Object.entries(known)) if (orderId) orderOf.set(shipment, String(orderId));
  }
  const facts = withShipmentOrders(saved, orderOf);

  const conversations = facts.flatMap(fact => (fact.conversation ? [fact.conversation] : []));
  if (0 < conversations.length) {
    const index = Object.fromEntries(
      conversations.flatMap(conversation => conversationKeys(conversation).map(key => [key, conversation.id])),
    );
    if (0 < Object.keys(index).length) await store.hset(LEBONCOIN_CONVERSATIONS, index);
  }

  // Vinted order numbers tied to their conversation by this page, then the ones known from earlier pages.
  const tied = tiesOf(facts);
  const conversationOf = new Map(tied);
  const untied = [
    ...new Set(facts.flatMap(fact => (!fact.id && fact.orderId && !tied.has(fact.orderId) ? [fact.orderId] : []))),
  ];
  if (0 < untied.length) {
    const known = (await store.hmget<Record<string, string | null>>(VINTED_ORDERS, ...untied)) ?? {};
    for (const [orderId, conversation] of Object.entries(known))
      if (conversation) conversationOf.set(orderId, conversation);
  }

  const plan = planFacts(facts, conversationOf);
  // A page with no orders on it (a conversation list) stops here: Redis refuses a read or write of no fields.
  if (0 === plan.keys.length) return {orders: 0, added: 0};

  return alone(async () => {
    const stored = (await store.hmget<Record<string, Order | null>>(ORDERS, ...plan.keys)) ?? {};
    const orders = new Map<string, Order>();
    for (const [key, order] of Object.entries(stored)) if (order) orders.set(key, order);
    const {changed, added, moved} = layFacts(orders, plan);
    // A price in pounds or dollars (eBay) also gets its value in euros, at the rate of the order's day, and a Shopify
    // order with no picture gets one from the shop's search.
    await Promise.all(
      [...changed].map(async key => {
        const order = orders.get(key);
        if (order) orders.set(key, await withShopPhoto(await withEuros(order)));
      }),
    );

    const pipeline = store.pipeline();
    if (0 < changed.size) pipeline.hset(ORDERS, Object.fromEntries([...changed].map(key => [key, orders.get(key)])));
    if (0 < moved.length) pipeline.hdel(ORDERS, ...moved);
    if (0 < tied.size) pipeline.hset(VINTED_ORDERS, Object.fromEntries(tied));
    if (0 < shipments.size) pipeline.hset(VINTED_SHIPMENTS, Object.fromEntries(shipments));
    await pipeline.exec();

    return {orders: changed.size, added: added.length};
  });
}
