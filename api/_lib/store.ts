import {gunzipSync, gzipSync} from 'node:zlib';
import {isDeepStrictEqual} from 'node:util';
import {Redis} from '@upstash/redis';
import type {Ad, AdsPage} from './ads.js';
import {recall, remember} from './cache.js';
import {readablePage, sameNumber, trackPageOf, type Scans} from './carriers.js';
import {HttpError} from './http.js';
import {
  CODE_READY,
  conversationKeys,
  layFacts,
  listOrders,
  planFacts,
  STAGES,
  type Fact,
  type Order,
  type ReadStatus,
  type Returned,
  type ScanSource,
  type Site,
  type Step,
  shipmentTiesOf,
  tiesOf,
  withShipmentOrders,
} from './orders.js';
import {carrierOfNumber, pageOfNumber, type trackingOf} from './numbers.js';
import {withShopPhoto} from './photos.js';
import {settledToday} from './shops.js';
import {countTraffic} from './traffic.js';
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
/** What you want to buy, by its id, each with the shops you linked (wishlist.ts, wishes.ts). */
export const WISHLIST = 'colisee:wishlist';
/** Your own order of the wishlist: its ids, first to last. */
export const WISHLIST_ORDER = 'colisee:wishlist-order';
/** The purchases' tracking numbers you follow on 17TRACK, each with when you chose to (track17.ts). */
export const FOLLOWED = 'colisee:track17';
/** Which orders have each followed number (a list of their keys), so the hourly read takes those and not all 900. */
export const FOLLOWED_ORDERS = 'colisee:track17-orders';
/** The ads you marked sold in person, by key, each with the time you marked it: kept apart, so a new read keeps it. */
export const SOLD_IN_PERSON = 'colisee:ads-sold-in-person';
/** The orders you chose to leave out (bought for someone else), by key, each with when: kept apart from the orders. */
export const IGNORED = 'colisee:ignored';
/** The orders you marked done yourself, by key, each with when: kept apart, so a new read does not open them again. */
export const MARKED_DONE = 'colisee:marked-done';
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
/**
 * How many times the orders (`orders`) and everything else the lists are made of (`others`: ads, conversations, your
 * answers) were changed. A page or a server holding a list asks for these two numbers rather than for the list: the
 * orders alone are 0.7 MB, and the shared Redis has 10 GB of reads a month for every app. `logged`: how many of the
 * changes to the orders CHANGES names. `packed`, `packedAt`: the version PACKED holds, and when it was read. `wishes`:
 * how many times the wishlist changed, which touches no other list.
 */
export const VERSIONS = 'colisee:versions';
/** The keys each change to the orders wrote or removed, the latest last: a server reads those, not all the orders. */
export const CHANGES = 'colisee:orders-changes';
/** All the orders compressed, as they were at some version: a server that starts reads this and the changes since. */
export const PACKED = 'colisee:orders-packed';

/** How often each watcher checks, in minutes (0: never), as chosen on Usage, which writes it. */
export const WATCH_EVERY = 'colisee:watch-every';

/** The mails' on the Pi and the Mac, 17TRACK's, then the extension's: Vinted, Leboncoin and the Track pages. */
const USUAL_EVERY = {pi: 30, mac: 30, tracking: 60, vinted: 60, leboncoin: 30, pages: 180};

export type WatchEvery = typeof USUAL_EVERY;

/** The choices made, and the watchers' usual times for the others. */
export async function readWatchEvery(): Promise<WatchEvery> {
  return {...USUAL_EVERY, ...(await redis().hgetall<Partial<WatchEvery>>(WATCH_EVERY))};
}

/**
 * The reminders the Pi's mail watcher asks for (a parcel to collect, a sale to confirm or send), by what each is of, until
 * the Mac has made them in Apple Reminders: the Pi then trashes the mail at once.
 */
export const REMINDERS = 'colisee:reminders';

/** A reminder to make, as the mail watcher writes it. `settles`: the reminders done with once it is made. */
export type QueuedReminder = {of: string; name: string; notes: string[]; until?: string; settles?: string};

const isQueuedReminder = (value: unknown): value is QueuedReminder => {
  const {of, name, notes} = (value ?? {}) as Partial<QueuedReminder>;

  return 'string' === typeof of && 'string' === typeof name && Array.isArray(notes);
};

/** Keeps a reminder for the Mac to make. */
export async function queueReminder(reminder: unknown): Promise<void> {
  if (!isQueuedReminder(reminder)) throw new HttpError(400, 'Expected a reminder: of, name and notes');
  const {of, name, notes, until, settles} = reminder;
  const kept = {of, name, notes: notes.map(String), ...(until ? {until} : {}), ...(settles ? {settles} : {})};
  await redis().hset(REMINDERS, {[of]: {...kept, queuedAt: new Date().toISOString()}});
}

/** The reminders waiting for the Mac, the oldest first. */
export async function queuedReminders(): Promise<QueuedReminder[]> {
  const kept = Object.values(
    (await redis().hgetall<Record<string, QueuedReminder & {queuedAt: string}>>(REMINDERS)) ?? {},
  );

  return kept.sort((one, other) => one.queuedAt.localeCompare(other.queuedAt));
}

/** The reminders the Mac made: no longer waiting. */
export async function remindersMade(ofs: unknown): Promise<void> {
  const made = Array.isArray(ofs) ? ofs.filter((of): of is string => 'string' === typeof of) : [];
  if (0 < made.length) await redis().hdel(REMINDERS, ...made);
}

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
  countTraffic('colisee', url, token);
  // Plain answers: base64, this client's default, is up to a third bigger, and the month's bandwidth is capped.
  client ??= new Redis({url, token, responseEncoding: false});

  return client;
}

type Versions = {orders?: number; others?: number; logged?: number; packed?: number; packedAt?: number};

const readVersions = async (): Promise<Versions | null> => await redis().hgetall<Versions>(VERSIONS);

/** Something the lists are made of changed, besides the orders themselves (`writeOrders` counts those). */
export const countChange = async (): Promise<void> => {
  await redis().hincrby(VERSIONS, 'others', 1);
};

/** What makes the lists out of the store: another deployment may read the same orders another way. */
const BUILD = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? String(Date.now());

/**
 * The version of the lists of orders and ads: the same as the one a page holds means its lists are still right. It
 * changes with the store, the deployment and the day (an order settles with time). Read it before the lists, so a
 * change made meanwhile shows at the next read. Null: nothing counted yet.
 */
export async function listVersion(): Promise<string | null> {
  const versions = await readVersions();
  if (!versions) return null;

  return [BUILD, new Date().toISOString().slice(0, 10), versions.orders ?? 0, versions.others ?? 0].join('.');
}

type Held = {version: number; logged: number; readAt: number; orders: Record<string, Order>};

/** How long a server adds changes to the orders it holds before it reads them all again, whatever the count says. */
const HELD_FOR = 60 * 60 * 1000;
/** How many changes CHANGES keeps. A server further behind reads all the orders. */
const CHANGES_KEPT = 200;
/** A change to more orders than this names none: reading them all costs about the same. */
const MANY = 200;
/** How long PACKED serves: each day all the orders are read once, whatever the count says. */
const PACKED_FOR = 24 * 60 * 60 * 1000;
/** PACKED is made again once this many orders (or changes) came since: reading them costs more than a new copy. */
const REPACK_AFTER = 60;
/** The orders as this server last read or wrote them, kept between calls. */
let held: Held | null = null;

type Packed = {version: number; logged: number; orders: string};
/** The copy in Vercel's cache, later than PACKED: good while PACKED is still the one it was made from (`packedAt`). */
type Near = Packed & {packedAt: number};

/** The names of the copies in Vercel's cache (cache.ts), and how long they stay there, in seconds. */
const NEAR_ORDERS = 'orders';
const NEAR_OTHERS = 'others';
const NEAR_FOR = 24 * 60 * 60;

const packedOf = ({version, logged, orders}: Held): Packed => ({
  version,
  logged,
  orders: gzipSync(JSON.stringify(orders)).toString('base64'),
});

/** Keeps the orders compressed for the servers that start later. Failing only costs them a longer read. */
async function pack(from: Held, packedAt: number): Promise<void> {
  const packed = packedOf(from);
  try {
    await redis().multi().set(PACKED, packed).hset(VERSIONS, {packed: from.version, packedAt}).exec();
  } catch {
    // The next server to start tries again.
    return;
  }
  await remember(NEAR_ORDERS, {...packed, packedAt}, NEAR_FOR);
}

/**
 * The orders from the copy in Vercel's cache, else from PACKED, and the changes since; null when it is too old, or not
 * there. The copy in the cache follows, so the next server to start has only later changes to read.
 */
async function fromPacked({orders: version = 0, packed, packedAt = 0}: Versions): Promise<Held | null> {
  if (undefined === packed || PACKED_FOR < Date.now() - packedAt) return null;
  const found = await recall<Near>(NEAR_ORDERS);
  const near = found && packedAt === found.packedAt && version - found.version <= CHANGES_KEPT ? found : null;
  if (!near && CHANGES_KEPT < version - packed) return null;
  const kept = near ?? (await redis().get<Packed>(PACKED));
  if (!kept) return null;
  const orders = JSON.parse(gunzipSync(Buffer.from(kept.orders, 'base64')).toString()) as Record<string, Order>;
  const started: Held = {version: kept.version, logged: kept.logged, readAt: Date.now(), orders};
  const caughtUp = started.version === version ? started : await withChanges(started, version);
  if (!caughtUp) return null;
  // PACKED follows too, even while the cache answers: Tillroll starts from it.
  const behind = near ? version - packed : changedBetween(orders, caughtUp.orders);
  if (REPACK_AFTER < behind) await pack(caughtUp, packedAt);
  else if (!near || caughtUp !== started) await remember(NEAR_ORDERS, {...packedOf(caughtUp), packedAt}, NEAR_FOR);

  return caughtUp;
}

/** How many orders a catch-up read again (it keeps the others as they are, the same objects). */
const changedBetween = (before: Record<string, Order>, after: Record<string, Order>): number =>
  Object.keys(after).filter(key => before[key] !== after[key]).length;

/**
 * The orders a server holds with the changes made since, reading only the orders those name. Null when it cannot tell:
 * too many changes, or one that CHANGES does not name (a server of an earlier deployment wrote it).
 */
async function withChanges(before: Held, version: number): Promise<Held | null> {
  // A few more than needed, for changes made since the count was read.
  const asked = version - before.version + 5;
  const [versions, log] = await redis()
    .multi()
    .hgetall<Versions>(VERSIONS)
    .lrange<string[] | 'many'>(CHANGES, -asked, -1)
    .exec();
  const latest = versions?.orders ?? 0;
  const logged = versions?.logged ?? 0;
  const missed = latest - before.version;
  if (missed < 0 || missed !== logged - before.logged || log.length < missed) return null;
  const changes = 0 === missed ? [] : log.slice(-missed);
  const keys = [...new Set(changes.flatMap(change => ('many' === change ? [] : change)))];
  if (changes.includes('many') || MANY < keys.length) return null;
  const read = 0 === keys.length ? {} : await redis().hmget<Record<string, Order | null>>(ORDERS, ...keys);
  const orders = {...before.orders};
  for (const key of keys) {
    const order = read?.[key];
    if (order) orders[key] = order;
    else delete orders[key];
  }

  return {version: latest, logged, readAt: before.readAt, orders};
}

/**
 * Every order by key: those this server holds, or the compressed ones when it just started, with the ones changed since
 * read again; else all of them read. Not to be changed in place.
 */
export async function allOrders(): Promise<Record<string, Order>> {
  const versions = (await readVersions()) ?? {};
  const {orders: version, logged = 0} = versions;
  if (undefined !== version && held && Date.now() - held.readAt < HELD_FOR) {
    if (held.version === version) return held.orders;
    const caughtUp = await withChanges(held, version);
    if (caughtUp) return (held = caughtUp).orders;
  }
  const started = undefined === version ? null : await fromPacked(versions);
  if (started) return (held = started).orders;
  const orders = (await redis().hgetall<Record<string, Order>>(ORDERS)) ?? {};
  held = undefined === version ? null : {version, logged, readAt: Date.now(), orders};
  if (held) await pack(held, held.readAt);

  return orders;
}

/** Saves and removes orders, counts the change and names its orders. The orders this server holds follow. */
export async function writeOrders(changed: Order[], removed: string[] = []): Promise<void> {
  if (0 === changed.length && 0 === removed.length) return;
  const written = Object.fromEntries(changed.map(order => [order.key, order]));
  const transaction = redis().multi();
  if (0 < changed.length) transaction.hset(ORDERS, written);
  if (0 < removed.length) transaction.hdel(ORDERS, ...removed);
  const keys = [...Object.keys(written), ...removed];
  transaction.rpush(CHANGES, MANY < keys.length ? 'many' : keys);
  transaction.ltrim(CHANGES, -CHANGES_KEPT, -1);
  transaction.hincrby(VERSIONS, 'logged', 1);
  transaction.hincrby(VERSIONS, 'orders', 1);
  const [logged, version] = (await transaction.exec<unknown[]>()).slice(-2).map(Number);
  // Another server wrote too: the next read brings its changes and this one.
  if (held?.version !== version - 1 || held.logged !== logged - 1) return;
  const orders = {...held.orders, ...written};
  for (const key of removed) delete orders[key];
  held = {...held, version, logged, orders};
}

/** What the lists are made of besides the orders: what `countChange` counts. */
type Others = {
  conversations: Record<string, string>;
  ads: Record<string, Ad>;
  soldInPerson: Record<string, string>;
  ignored: Record<string, string>;
  markedDone: Record<string, string>;
  pairs: Record<string, string>;
};
let heldOthers: {version: number; others: Others} | null = null;

/**
 * Those, from this server's memory or Vercel's cache while nothing counted a change to them. Not to be changed in place.
 */
async function allOthers(): Promise<Others> {
  const version = (await readVersions())?.others;
  if (undefined !== version && heldOthers?.version === version) return heldOthers.others;
  const near = undefined === version ? null : await recall<NonNullable<typeof heldOthers>>(NEAR_OTHERS);
  if (near && near.version === version) return (heldOthers = near).others;
  const read = async <Value>(key: string) => (await redis().hgetall<Record<string, Value>>(key)) ?? {};
  const [conversations, ads, soldInPerson, ignored, markedDone, pairs] = await Promise.all([
    read<string>(LEBONCOIN_CONVERSATIONS),
    read<Ad>(ADS),
    read<string>(SOLD_IN_PERSON),
    read<string>(IGNORED),
    read<string>(MARKED_DONE),
    read<string>(PAIRS),
  ]);
  const others = {conversations, ads, soldInPerson, ignored, markedDone, pairs};
  heldOthers = undefined === version ? null : {version, others};
  if (heldOthers) await remember(NEAR_OTHERS, heldOthers, NEAR_FOR);

  return others;
}

/** Whether two values are stored the same (a field left undefined is not stored). */
const storedSame = (one: unknown, other: unknown): boolean =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(one ?? null)), JSON.parse(JSON.stringify(other ?? null)));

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

const dayIn = (step: Step): string => minuteOf(step).slice(0, 10);

const tellsOneStep = (from: ScanSource): boolean => 'mail' === from || 'text' === from;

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
  // A mail or a text tells one step at a time, so their steps add up; a Track page's or 17TRACK's new read tells them all,
  // so it replaces its own earlier ones.
  const mine = tellsOneStep(from)
    ? [...own, ...fresh.filter(step => !own.some(old => old.at === step.at && old.label === step.label))]
    : newer
      ? fresh
      : own;
  const all = [...others, ...mine];
  const onPages = new Set(all.filter(step => 'extension' === step.from).map(minuteOf));
  // A carrier often sends a mail and a text of the same step, minutes apart: the text's is left out.
  const isToldElsewhere = (step: Step) =>
    'text' === step.from &&
    all.some(one => 'text' !== one.from && one.label === step.label && dayIn(one) === dayIn(step));

  return all
    .filter(step => 'extension' === step.from || !onPages.has(minuteOf(step)))
    .filter(step => !isToldElsewhere(step))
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

/** `keys`: the only orders to look at, when the caller knows which have those numbers. */
export async function saveScans(scans: Scans[], from: ScanSource, keys?: string[]): Promise<SavedScans> {
  const read = scans.filter(scan => 0 < scan.steps.length || scan.stage);
  if (0 === read.length) return {orders: 0, added: 0, changed: 0};

  return alone(() => mergeScansIntoOrders(read, from, keys));
}

/** The orders with these keys, read by themselves; those no longer there are left out. */
export async function ordersAt(keys: string[]): Promise<Order[]> {
  if (0 === keys.length) return [];
  const stored = (await redis().hmget<Record<string, Order | null>>(ORDERS, ...keys)) ?? {};

  return Object.values(stored).filter((order): order is Order => Boolean(order));
}

/** The order of the parcel with that number, and whether it is over: collected, cancelled or marked done by you. */
/** Keeps the code to collect a parcel with on its order, while you have not collected it: the order shows it. */
export async function savePickupCode(trackingNumber: string, code: string): Promise<void> {
  const {order, over} = await orderOfParcel(trackingNumber);
  if (!order || over || order.pickupCode === code) return;
  await writeOrders([{...order, pickupCode: code}]);
}

export async function orderOfParcel(trackingNumber: string): Promise<{order?: Order; over: boolean}> {
  const order = Object.values(await allOrders()).find(one => isOfParcel(one, trackingNumber));
  if (!order) return {over: false};

  const over =
    ['delivered', 'done', 'cancelled'].includes(order.stage ?? '') ||
    Boolean(await redis().hexists(MARKED_DONE, order.key));

  return {order, over};
}

const plain = (title: string): string => title.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The Vinted sale a parcel you dropped off is of, when its number is in no order: the only one of the month before whose
 * title starts with those words, not delivered yet and with no tracking number. None when two could be.
 */
export const soldAs = (orders: Order[], title: string, sent: string): Order | undefined => {
  const start = plain(title);
  if (start.length < 4) return undefined;
  const at = Date.parse(sent);
  const found = orders.filter(order => {
    const placed = Date.parse(order.createdAt ?? '');

    return (
      'vinted' === order.site &&
      'sale' === order.side &&
      ['ongoing', 'paid', 'shipped'].includes(order.stage ?? '') &&
      !order.trackingNumber &&
      placed <= at &&
      at - 30 * 86_400_000 < placed &&
      plain(order.title).startsWith(start)
    );
  });

  return 1 === found.length ? found[0] : undefined;
};

/** Gives a sale the number of the parcel you dropped off for it, told by its title, when no order has that number. */
export async function tieSoldParcel({trackingNumber, sold, steps}: Scans): Promise<void> {
  if (!sold) return;
  const orders = Object.values(await allOrders());
  if (orders.some(order => isOfParcel(order, trackingNumber))) return;
  const order = soldAs(orders, sold, steps[0].at);
  if (!order) return;
  const trackingUrl = pageOfNumber('Vinted Go', trackingNumber);
  const id = order.key.slice('vinted:'.length);
  await saveFacts([
    {site: 'vinted', id, side: 'sale', timeline: [], carrier: 'Vinted Go', trackingNumber, trackingUrl},
  ]);
}

/** The sale with that key, while you have not confirmed or sent it: nor is it over or marked done by you. */
export async function saleToDo(key: string, step: 'confirm' | 'send'): Promise<Order | undefined> {
  const order = (await allOrders())[key];
  if (!order || !['ongoing', 'paid'].includes(order.stage ?? 'ongoing')) return undefined;
  const isConfirmed = order.labelUrl || order.timeline.some(({label}) => CODE_READY === label);
  if ('confirm' === step && isConfirmed) return undefined;

  return (await redis().hexists(MARKED_DONE, key)) ? undefined : order;
}

export const isOfParcel = (order: Order, number: string): boolean =>
  sameNumber(order.trackingNumber, number) ||
  sameNumber(order.lastMile?.number, number) ||
  linkNames(order.trackingUrl, number);

/** How many orders the scans were of, and how many of those they changed. */
type SavedScans = {orders: number; added: number; changed: number};

/** 17TRACK is read every hour: with nothing new, the order is written again only when its last read is this old. */
const READ_AGAIN_AFTER = 12 * 3_600_000;

/** Whether a read only moved on when the order was last read, which was lately. */
const isSameAsBefore = (before: Order, after: Order, from: ScanSource): boolean => {
  const last = Date.parse(before.scansRead?.[from] ?? '');
  const {scansReadAt, scansRead} = before;

  return Date.now() - last < READ_AGAIN_AFTER && storedSame(before, {...after, scansReadAt, scansRead});
};

/** A return after a read of its parcel: its scans, and how far it is. Nothing when a mail tells what is known already. */
const withReturnScans = (returned: Returned, scan: Scans, from: ScanSource): Returned | undefined => {
  const kept = returned.scans ?? [];
  const told = (step: Step) => kept.some(old => from === old.from && old.at === step.at && old.label === step.label);
  if (tellsOneStep(from) && scan.steps.every(told)) return undefined;
  const isFurther =
    scan.stage && (!returned.stage || STAGES.indexOf(returned.stage) < STAGES.indexOf(scan.stage))
      ? {stage: scan.stage}
      : {};

  return {
    ...returned,
    ...isFurther,
    scans: mergeScans(kept, scan.steps, from, from),
    scansRead: {...returned.scansRead, [from]: new Date().toISOString()},
  };
};

async function mergeScansIntoOrders(read: Scans[], from: ScanSource, keys?: string[]): Promise<SavedScans> {
  const stored = keys ? await ordersAt(keys) : Object.values(await allOrders());
  const changed: Order[] = [];
  let found = 0;
  for (const order of stored) {
    // The parcel you sent back: it moves the return along, not the order, which came to you already.
    const back = order.returned && read.find(one => sameNumber(order.returned?.trackingNumber, one.trackingNumber));
    if (order.returned && back) {
      found++;
      const returned = withReturnScans(order.returned, back, from);
      if (returned) changed.push({...order, returned});
      continue;
    }
    const scan = read.find(one => isOfParcel(order, one.trackingNumber));
    // News of a parcel before the one it waits for now (an order sent in parts): known, and past.
    if (!scan && read.some(one => order.earlierParcels?.some(number => sameNumber(number, one.trackingNumber))))
      found++;
    if (!scan) continue;
    found++;
    const kept = order.scans ?? [];
    const merged = mergeScans(kept, scan.steps, from, order.scansFrom ?? 'extension');
    // A mail with your pick-up code comes again at each check until you have the parcel: it has nothing new to write.
    const told = (step: Step) => kept.some(old => from === old.from && old.at === step.at && old.label === step.label);
    if (tellsOneStep(from) && scan.steps.every(told)) continue;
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
    // A mail or a text older than the latest scan says nothing of the plan any more.
    const isOutdated = tellsOneStep(from) && latestOf(scan.steps) < latestOf(kept);
    if (scan.expected && !isOutdated) next.expected = scan.expected;
    else if (null === scan.expected) delete next.expected;
    if (scan.point && !order.point && 'purchase' === order.side) next.point = scan.point;
    // One parcel of several has come: the order is still on its way.
    const isPartOnly = order.partSent && 'delivered' === scan.stage;
    const settled = 'done' === order.stage || 'cancelled' === order.stage;
    if (
      scan.stage &&
      !isPartOnly &&
      !settled &&
      STAGES.indexOf(order.stage ?? 'ongoing') < STAGES.indexOf(scan.stage)
    ) {
      next.stage = scan.stage;
    }
    // Collected: its code is no use any more.
    if (next.pickupCode && ['delivered', 'done', 'cancelled'].includes(next.stage ?? '')) delete next.pickupCode;
    const latest = next.scans?.at(-1)?.at;
    if (latest && Date.parse(latest) > Date.parse(next.updatedAt ?? '0')) next.updatedAt = latest;
    // Each write has every open page, and Tillroll, read all the orders again.
    if ('17track' === from && isSameAsBefore(order, next, from)) continue;
    changed.push(next);
  }
  await writeOrders(changed);

  return {orders: found, added: 0, changed: changed.length};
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
 *   ways), the same shop and week, with the same price or nearly (a discount only one of them tells) and an item in
 *   common, goes to that order;
 * - one under the number a shop prints, where its site keys orders by another id (Fnac, PrestaShop), goes to the order
 *   with that `reference`;
 * - one with no title and no price (a shop's "shipped" mail) only adds to an order already kept.
 * A fact none of these finds an order for is dropped rather than kept as an order of its own.
 */
export async function tieToStored(facts: Fact[]): Promise<Fact[]> {
  if (0 === facts.length) return facts;

  return tieFacts(facts, Object.values(await allOrders()));
}

const sameTitle = (one: string | undefined, other: string): boolean =>
  one?.replace(/\s+/g, ' ').trim().toLowerCase() === other.replace(/\s+/g, ' ').trim().toLowerCase();

/** An item both name, one of them maybe with its brand first: three words or more, the shorter name in the longer. */
const sharesItem = (one: Pick<Order, 'title' | 'items'>, other: Pick<Fact, 'title' | 'items'>): boolean => {
  const namesOf = ({title, items}: Pick<Fact, 'title' | 'items'>) =>
    (items?.length ? items.map(item => item.name) : [title ?? '']).map(name =>
      name.replace(/\s+/g, ' ').trim().toLowerCase(),
    );
  const isIn = (short: string, long: string) => 3 <= short.split(' ').length && long.includes(short);

  return namesOf(one).some(name => namesOf(other).some(named => isIn(name, named) || isIn(named, name)));
};

/**
 * Whether a shop's order is one kept with another total, a discount or a gift counted in only one of them: at most 2%
 * apart, an item in common, and numbers of two lengths (its mail's and its account page's). Two numbers alike are two
 * orders.
 */
const isToldTwice = (order: Order, key: string, fact: Fact): boolean =>
  undefined !== order.price &&
  undefined !== fact.price &&
  Math.abs(order.price - fact.price) <= 0.02 * Math.max(order.price, fact.price) &&
  order.key.split('/').at(-1)?.length !== key.split('/').at(-1)?.length &&
  sharesItem(order, fact);

/** What `tieToStored` does, over the orders given. */
export function tieFacts(facts: Fact[], stored: Order[]): Fact[] {
  const kept = new Set(stored.map(order => order.key));
  const idOf = (order: Order, site: string) => order.key.slice(`${site}:`.length);

  return facts.flatMap(({orNew, ...fact}) => {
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

      if (order) return [{...fact, id: idOf(order, fact.site)}];

      return orNew && undefined !== fact.price ? [{...fact, id: orNew, createdAt: fact.timeline?.[0]?.at}] : [];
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
        (order.price === fact.price || isToldTwice(order, key, fact)) &&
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
    // Counted when it names one not known before: a conversation, its ad and its person keep their numbers for good.
    if (0 < Object.keys(index).length && 0 < (await store.hset(LEBONCOIN_CONVERSATIONS, index))) await countChange();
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
    for (const [key, order] of Object.entries(stored)) if (order) orders.set(key, structuredClone(order));
    const {changed, added, moved} = layFacts(orders, plan);
    // A price in pounds or dollars (eBay) also gets its value in euros, at the rate of the order's day, and a Shopify
    // order with no picture gets one from the shop's search.
    await Promise.all(
      [...changed].map(async key => {
        const order = orders.get(key);
        if (order) orders.set(key, await withShopPhoto(await withEuros(order)));
      }),
    );

    // A page read again mostly says what is stored already: only what it changed is written.
    const different = [...changed].flatMap(key => {
      const order = orders.get(key);

      return order && !storedSame(order, stored[key]) ? [order] : [];
    });
    await writeOrders(different, moved);
    if (0 < tied.size) await store.hset(VINTED_ORDERS, Object.fromEntries(tied));
    if (0 < shipments.size) await store.hset(VINTED_SHIPMENTS, Object.fromEntries(shipments));

    return {orders: changed.size, added: added.length};
  });
}
