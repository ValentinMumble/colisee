import type {Ad} from '../api/_lib/ads.ts';
import type {Order, ReadStatus} from '../api/_lib/orders.ts';
import type {Wish} from '../api/_lib/wishlist.ts';
import {keep} from './cache.ts';
import {authHeaders} from './owner.ts';
import {markLoaded} from './refresh.ts';

/** Why a list may be old, or a change not saved: no connection, no key (or a wrong one), or the server failed. */
export type Problem = 'offline' | 'signed-out' | 'failed' | 'unsaved';

/** IndexedDB key of the last list of orders the server gave. */
export const KEPT = 'orders';
/** IndexedDB key of the last list of ads (the Ads tab, and the orders' reminder to take down an ad sold elsewhere). */
export const KEPT_ADS = 'ads';
/** IndexedDB key of the last wishlist. */
export const KEPT_WISHES = 'wishlist';

/**
 * The server's answer: your orders and their version, when each site was last read, and the sites whose pages it no
 * longer reads.
 */
export type Answer = {orders: Order[]; version?: string | null} & Partial<ReadStatus>;

/** Your ads and the version of their list. */
export type AdsAnswer = {ads: Ad[]; version?: string | null};

/** What you want to buy, and the version of the list. */
export type WishesAnswer = {wishes: Wish[]; version?: string};

/** An answer as kept: an older Colisée kept the bare list. */
export const answerOf = (kept: Order[] | Answer): Answer => (Array.isArray(kept) ? {orders: kept} : kept);

/** The ads as kept: an older Colisée kept the bare list. */
export const adsAnswerOf = (kept: Ad[] | AdsAnswer): AdsAnswer => (Array.isArray(kept) ? {ads: kept} : kept);

const jsonHeaders = () => {
  const headers = new Headers(authHeaders());
  headers.set('content-type', 'application/json');

  return headers;
};

/**
 * Reads a list from the server with your key and keeps it for the next visit, or says why it could not. With the list
 * held here, its version goes along and the server leaves the list out when it is still right (it is the bulk of what
 * Colisée reads from its store).
 */
const fetchKept = async <Held extends {version?: string | null}>(
  url: string,
  key: string,
  held: Held | null,
): Promise<{value: Held} | {problem: Problem}> => {
  try {
    const since = encodeURIComponent(held?.version ?? '');
    const response = await fetch(`${url}?since=${since}`, {cache: 'no-store', headers: authHeaders()});
    if (401 === response.status) return {problem: 'signed-out'};
    if (!response.ok) throw new Error(`Status ${response.status}`);
    // Left out, the list is the one held; the rest of the answer (when each site was last read) is always new.
    const value: Held = {...held, ...(await response.json())};
    await keep(key, value);
    markLoaded();

    return {value};
  } catch {
    return {problem: navigator.onLine ? 'failed' : 'offline'};
  }
};

/** The server's orders (kept for the next visit), or why it could not give them. `held`: those on screen. */
export const fetchOrders = async (held: Answer | null): Promise<Answer | {problem: Problem}> => {
  const loaded = await fetchKept<Answer>('/api/orders', KEPT, held);

  return 'value' in loaded ? loaded.value : loaded;
};

/** When the extension last saved something on the server (null: never), or undefined when it could not say. */
export const fetchChangedAt = async (): Promise<string | null | undefined> => {
  try {
    const response = await fetch('/api/orders?changed', {cache: 'no-store', headers: authHeaders()});
    if (!response.ok) return undefined;
    const {changedAt} = (await response.json()) as {changedAt?: string | null};

    return changedAt ?? null;
  } catch {
    return undefined;
  }
};

/** Your ads (kept for the next visit), or why the server could not give them. `held`: those on screen. */
export const fetchAds = async (held: AdsAnswer | null): Promise<AdsAnswer | {problem: Problem}> => {
  const loaded = await fetchKept<AdsAnswer>('/api/ads', KEPT_ADS, held);

  return 'value' in loaded ? loaded.value : loaded;
};

/** Your wishlist (kept for the next visit), or why the server could not give it. `held`: the one on screen. */
export const fetchWishes = async (held: WishesAnswer | null): Promise<WishesAnswer | {problem: Problem}> => {
  const loaded = await fetchKept<WishesAnswer>('/api/wishlist', KEPT_WISHES, held);

  return 'value' in loaded ? loaded.value : loaded;
};

/** Sends a change to the server as JSON, with your key: its answer, or why it was not saved. */
export const postJson = async <Value>(url: string, body: unknown): Promise<{value: Value} | {problem: Problem}> => {
  try {
    const response = await fetch(url, {method: 'POST', headers: jsonHeaders(), body: JSON.stringify(body)});
    if (401 === response.status) return {problem: 'signed-out'};
    if (!response.ok) throw new Error(`Status ${response.status}`);

    return {value: await response.json()};
  } catch {
    return {problem: navigator.onLine ? 'unsaved' : 'offline'};
  }
};

/**
 * Has the server read the purchases you follow from 17TRACK, after starting or stopping to follow one if asked; says
 * what went wrong, in a few words, or nothing when it went fine.
 */
export const refreshTracking = async (follow?: {key: string; follow: boolean}): Promise<string | undefined> => {
  try {
    const response = await fetch('/api/tracking', {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(follow ?? {}),
    });
    const answer: {parcels?: number; updated?: number; error?: string} = await response.json();
    if (!response.ok) return answer.error ?? `Couldn't refresh the tracking (${response.status})`;

    return undefined;
  } catch {
    return navigator.onLine ? "Couldn't refresh the tracking" : 'No connection';
  }
};
