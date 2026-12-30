// What goes on around the orders: when each site was last read, how often to check, your wallets, and the reminders the
// Mac has to make.

import {HttpError} from '../http.js';
import type {ReadStatus} from '../orders.js';
import type {Wallet, WalletRead} from '../wallets.js';
import {CHANGED_AT, MISSED, ORDERS, READ_AT, redis, REMINDERS, WALLETS, WATCH_EVERY} from './keys.js';

/** The mails' on the Pi and the Mac, 17TRACK's, then the extension's: Vinted, Leboncoin and the Track pages. */
const USUAL_EVERY = {pi: 30, mac: 30, tracking: 60, vinted: 60, leboncoin: 30, pages: 180};

export type WatchEvery = typeof USUAL_EVERY;

/** The choices made, and the watchers' usual times for the others. */
export async function readWatchEvery(): Promise<WatchEvery> {
  return {...USUAL_EVERY, ...(await redis().hgetall<Partial<WatchEvery>>(WATCH_EVERY))};
}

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
