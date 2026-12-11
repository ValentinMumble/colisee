import type {Ad} from '../api/_lib/ads.ts';
import type {Order, ReadStatus} from '../api/_lib/orders.ts';
import {keep} from './cache.ts';
import {authHeaders} from './owner.ts';
import {markLoaded} from './refresh.ts';

/** Why a list may be old, or a change not saved: no connection, no key (or a wrong one), or the server failed. */
export type Problem = 'offline' | 'signed-out' | 'failed' | 'unsaved';

/** IndexedDB key of the last list of orders the server gave. */
export const KEPT = 'orders';
/** IndexedDB key of the last list of ads (the Ads tab, and the orders' reminder to take down an ad sold elsewhere). */
export const KEPT_ADS = 'ads';

/** The server's answer: your orders, when each site was last read, and the sites whose pages it no longer reads. */
export type Answer = {orders: Order[]} & Partial<ReadStatus>;

/** An answer as kept: an older Colisée kept the bare list. */
export const answerOf = (kept: Order[] | Answer): Answer => (Array.isArray(kept) ? {orders: kept} : kept);

const jsonHeaders = () => {
  const headers = new Headers(authHeaders());
  headers.set('content-type', 'application/json');

  return headers;
};

/** Reads a list from the server with your key, keeps it for the next visit, or says why it could not. */
const fetchKept = async <Value>(url: string, key: string): Promise<{value: Value} | {problem: Problem}> => {
  try {
    const response = await fetch(url, {cache: 'no-store', headers: authHeaders()});
    if (401 === response.status) return {problem: 'signed-out'};
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const value: Value = await response.json();
    await keep(key, value);
    markLoaded();

    return {value};
  } catch {
    return {problem: navigator.onLine ? 'failed' : 'offline'};
  }
};

/** The server's orders (kept for the next visit), or why it could not give them. */
export const fetchOrders = async (): Promise<Answer | {problem: Problem}> => {
  const loaded = await fetchKept<Order[] | Answer>('/api/orders', KEPT);

  return 'value' in loaded ? answerOf(loaded.value) : loaded;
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

/** Your ads (kept for the next visit), or why the server could not give them. */
export const fetchAds = async (): Promise<{ads: Ad[]} | {problem: Problem}> => {
  const loaded = await fetchKept<Ad[]>('/api/ads', KEPT_ADS);

  return 'value' in loaded ? {ads: loaded.value} : loaded;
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
