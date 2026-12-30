// The orders themselves: read whole as rarely as possible (kept in this server's memory, compressed in Redis and in
// Vercel's cache, with only the changes read again), and written in one place, which counts and names each change.

import {isDeepStrictEqual} from 'node:util';
import {gunzipSync, gzipSync} from 'node:zlib';
import type {Ad} from '../ads.js';
import {recall, remember} from '../cache.js';
import type {Order} from '../orders.js';
import {
  ADS,
  CHANGES,
  IGNORED,
  LEBONCOIN_CONVERSATIONS,
  MARKED_DONE,
  ORDERS,
  PACKED,
  PAIRS,
  redis,
  SOLD_IN_PERSON,
  VERSIONS,
} from './keys.js';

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

/** The orders with these keys, read by themselves; those no longer there are left out. */
export async function ordersAt(keys: string[]): Promise<Order[]> {
  if (0 === keys.length) return [];
  const stored = (await redis().hmget<Record<string, Order | null>>(ORDERS, ...keys)) ?? {};

  return Object.values(stored).filter((order): order is Order => Boolean(order));
}

/** An order without the codes it no longer needs: a purchase collected, a sale sent. */
const withoutUsedCodes = (order: Order): Order => {
  if (!order.pickupCode && !order.codePicture) return order;
  const isUsed =
    ['delivered', 'done', 'cancelled'].includes(order.stage ?? '') ||
    ('sale' === order.side && ['shipped', 'pickup'].includes(order.stage ?? ''));
  const {pickupCode: _code, codePicture: _picture, ...rest} = order;

  return isUsed ? rest : order;
};

/** Saves and removes orders, counts the change and names its orders. The orders this server holds follow. */
export async function writeOrders(changed: Order[], removed: string[] = []): Promise<void> {
  if (0 === changed.length && 0 === removed.length) return;
  const written = Object.fromEntries(changed.map(order => [order.key, withoutUsedCodes(order)]));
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
export async function allOthers(): Promise<Others> {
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
export const storedSame = (one: unknown, other: unknown): boolean =>
  isDeepStrictEqual(JSON.parse(JSON.stringify(one ?? null)), JSON.parse(JSON.stringify(other ?? null)));

const LOCK = 'colisee:orders-lock';

const LOCK_MS = 15_000;

/**
 * Runs a read, merge and write of the orders on its own. Pages saved at once (Chrome, Safari, the phone, dev and live
 * share the store) would each write back what they read, and the last write would undo the others' changes (fresh
 * scans, a stage moved on). Waits for its turn up to the lock's life, then goes ahead rather than lose the page.
 */
export async function alone<Result>(work: () => Promise<Result>): Promise<Result> {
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
