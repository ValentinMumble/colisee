import {useSyncExternalStore} from 'react';
import type {Ad} from '../api/_lib/ads.ts';
import type {Order, ReadStatus} from '../api/_lib/orders.ts';
import {
  adsAnswerOf,
  answerOf,
  fetchAds,
  fetchOrders,
  KEPT,
  KEPT_ADS,
  refreshTracking as askTracking,
  type AdsAnswer,
  type Answer,
  type Problem,
} from './api.ts';
import {cached} from './cache.ts';
import {flipsOf, type Flip} from './items.ts';
import {counts, eurosOf, isFollowable} from './order.ts';
import type {Reason} from './refresh.ts';
import {keepIfSame, reuseOrders} from './reuse.ts';

/**
 * Your orders and ads, held once for the whole app: those kept from the last visit (IndexedDB) first, then the
 * server's. Every tab and the title bar's totals read them here, so switching tabs draws at once, and each list is
 * loaded and refreshed in one place.
 */
export type Data = {
  /** Null until the first list comes, kept or the server's. */
  orders: Order[] | null;
  /** The server's version of these orders; undefined once they were changed here, so the next read brings them whole. */
  version?: string | null;
  status: ReadStatus;
  /** Why the orders could not be read or a change saved. */
  problem: Problem | null;
  /** 17TRACK being read (`busy`), and what it said if it went wrong. */
  tracking: {busy: boolean; said?: string};
  ads: Ad[] | null;
  adsVersion?: string | null;
  adsProblem: Problem | null;
};

let data: Data = {
  orders: null,
  status: {readAt: {}, missed: {}},
  problem: null,
  tracking: {busy: false},
  ads: null,
  adsProblem: null,
};
const listeners = new Set<() => void>();

const update = (change: Partial<Data>) => {
  data = {...data, ...change};
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

/** The orders and ads, drawn again when they change. */
export const useData = (): Data => useSyncExternalStore(subscribe, () => data);

/**
 * A list from the server: every order it says the same of stays the object on screen, so only what changed redraws.
 */
export const takeOrders = (answer: Answer) =>
  update({
    orders: reuseOrders(data.orders, answer.orders),
    version: answer.version,
    status: keepIfSame(data.status, {
      readAt: answer.readAt ?? {},
      missed: answer.missed ?? {},
      wallets: answer.wallets ?? {},
    }),
  });

/** A change shown at once, before the server saves it. */
export const setOrders = (orders: Order[]) => update({orders, version: undefined});

export const setProblem = (problem: Problem | null) => update({problem});

export const setAds = (ads: Ad[], adsVersion?: string | null) => update({ads: keepIfSame(data.ads, ads), adsVersion});

export const setAdsProblem = (adsProblem: Problem | null) => update({adsProblem});

/**
 * The server's orders again, kept; or why it could not give them. They only travel when they changed since, or when
 * `whole` asks for them all the same (a pull).
 */
export const reloadOrders = async (whole = false): Promise<Answer | {problem: Problem}> => {
  const {orders, version} = data;
  const loaded = await fetchOrders(orders && version && !whole ? {orders, version} : null);
  if ('problem' in loaded) {
    // With nothing kept either, the tabs say there is nothing yet rather than wait.
    update({problem: loaded.problem, ...(data.orders ? {} : {orders: []})});

    return loaded;
  }
  takeOrders(loaded);
  setProblem(null);

  return loaded;
};

/** The server's ads again, kept; or why it could not give them. As `reloadOrders`. */
export const reloadAds = async (whole = false) => {
  const {ads, adsVersion} = data;
  const loaded = await fetchAds(ads && adsVersion && !whole ? {ads, version: adsVersion} : null);
  if ('problem' in loaded) {
    update({adsProblem: loaded.problem, ...(data.ads ? {} : {ads: []})});
    return;
  }
  setAds(loaded.ads, loaded.version);
  setAdsProblem(null);
};

/** After a follow, how long to wait before each new read while 17TRACK has nothing yet (about 40 s in all). */
const FOLLOW_RETRIES = [3000, 6000, 10000, 20000];

/**
 * 17TRACK reads the purchases you follow (or starts or stops following one), then the orders come again. A parcel just
 * followed has no scans for a few seconds: it is read again a few times (reads cost nothing) until they come.
 */
export const refreshTracking = async (follow?: {key: string; follow: boolean}) => {
  update({tracking: {busy: true, said: data.tracking.said}});
  let said = await askTracking(follow);
  let loaded = await reloadOrders();
  for (const wait of follow?.follow ? FOLLOW_RETRIES : []) {
    const followed = 'orders' in loaded ? loaded.orders.find(order => order.key === follow?.key) : undefined;
    if (!followed?.followed || 0 < (followed.scans?.length ?? 0)) break;
    update({tracking: {busy: true, said: 'Waiting for 17TRACK…'}});
    await new Promise(resolve => setTimeout(resolve, wait));
    said = await askTracking();
    loaded = await reloadOrders();
  }
  update({tracking: {busy: false, said}});
};

const followsAny = (orders: Order[] | null) => Boolean(orders?.some(order => order.followed && isFollowable(order)));

/**
 * The lists again (coming back, a pull, the extension saving something). A pull, or coming back after a long while:
 * the purchases followed on 17TRACK too.
 */
export const refreshData = async (reason: Reason) => {
  const whole = 'pull' === reason;
  if ('back' !== reason && followsAny(data.orders)) await refreshTracking();
  else await reloadOrders(whole);
  await reloadAds(whole);
};

/** Signed out: nothing kept, nothing shown, until a key is given again. */
export const clearData = () =>
  update({
    orders: [],
    version: undefined,
    adsVersion: undefined,
    status: {readAt: {}, missed: {}},
    problem: 'signed-out',
    ads: [],
    adsProblem: null,
  });

let loading: Promise<void> | null = null;

/** Once a visit: the lists kept from the last one, then the server's, then 17TRACK for the purchases followed. */
export const loadData = (): Promise<void> => {
  loading ??= (async () => {
    const kept = await cached<Order[] | Answer>(KEPT);
    if (kept && !data.orders) takeOrders(answerOf(kept));
    const keptAds = await cached<Ad[] | AdsAnswer>(KEPT_ADS);
    if (keptAds && !data.ads) setAds(adsAnswerOf(keptAds).ads, adsAnswerOf(keptAds).version);
    const loaded = await reloadOrders();
    await reloadAds();
    if ('orders' in loaded && followsAny(loaded.orders)) void refreshTracking();
  })();

  return loading;
};

/**
 * What the totals and Stats count (no order ignored or cancelled, only those with a price in euros) and the sales
 * paired with purchases, by the key of each of their two orders. Worked out once for each list: pairing reads every
 * title against hundreds of others, and the rows, the title bar's "to check" tag and Stats all need it.
 */
const worked = new WeakMap<Order[], {counted: Order[]; pairs: Map<string, Flip>; paired: Flip[]}>();

export const statsOf = (orders: Order[]): {counted: Order[]; pairs: Map<string, Flip>; paired: Flip[]} => {
  const known = worked.get(orders);
  if (known) return known;
  const counted = orders.filter(counts);
  const pairs = flipsOf(counted, eurosOf);
  const result = {counted, pairs, paired: [...new Set(pairs.values())]};
  worked.set(orders, result);

  return result;
};
