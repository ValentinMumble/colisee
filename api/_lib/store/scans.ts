// Parcels: a carrier's scans laid over the orders they are of, and which order or sale a parcel belongs to.

import {codePictureOf} from '../code-picture.js';
import {sameNumber, type Scans} from '../carriers.js';
import type {Pickup} from '../mail/common.js';
import {pageOfNumber} from '../numbers.js';
import {CODE_READY, type Order, type Returned, type ScanSource, STAGES, type Step} from '../orders.js';
import {saveFacts} from './facts.js';
import {allOrders, alone, ordersAt, storedSame, writeOrders} from './held.js';
import {MARKED_DONE, redis} from './keys.js';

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

/** A tracking number named in a link as a whole ("?numero=123456"), not as part of a longer number. */
export const linkNames = (link: string | undefined, number: string): boolean =>
  Boolean(link) &&
  new RegExp(`(^|[^A-Z0-9])${number.toUpperCase().replace(/[^A-Z0-9]/g, '')}([^A-Z0-9]|$)`).test(
    (link ?? '').toUpperCase(),
  );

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
    const latest = next.scans?.at(-1)?.at;
    if (latest && Date.parse(latest) > Date.parse(next.updatedAt ?? '0')) next.updatedAt = latest;
    // Each write has every open page, and Tillroll, read all the orders again.
    if ('17track' === from && isSameAsBefore(order, next, from)) continue;
    changed.push(next);
  }
  await writeOrders(changed);

  return {orders: found, added: 0, changed: changed.length};
}

/**
 * Lays a carrier's scans over the orders with that tracking number (the number of the order's Track link): they join
 * its timeline, and the stage moves forward (on its way, at the pick-up point, delivered), never back and never past
 * done or cancelled. Gives how many orders it changed. `keys`: the only orders to look at, when the caller knows which
 * have those numbers.
 */
export async function saveScans(scans: Scans[], from: ScanSource, keys?: string[]): Promise<SavedScans> {
  const read = scans.filter(scan => 0 < scan.steps.length || scan.stage);
  if (0 === read.length) return {orders: 0, added: 0, changed: 0};

  return alone(() => mergeScansIntoOrders(read, from, keys));
}

/** The order of the parcel with that number, and whether it is over: collected, cancelled or marked done by you. */
export async function orderOfParcel(trackingNumber: string): Promise<{order?: Order; over: boolean}> {
  const order = Object.values(await allOrders()).find(one => isOfParcel(one, trackingNumber));
  if (!order) return {over: false};

  const over =
    ['delivered', 'done', 'cancelled'].includes(order.stage ?? '') ||
    Boolean(await redis().hexists(MARKED_DONE, order.key));

  return {order, over};
}

/** Puts codes on an order as it is now: getting a picture takes a moment, in which another read may have changed it. */
const keepCodes = async (key: string, codes: Pick<Order, 'pickupCode' | 'codePicture'>): Promise<void> => {
  await alone(async () => {
    const order = (await allOrders())[key];
    if (order) await writeOrders([{...order, ...codes}]);
  });
};

/**
 * Keeps what a parcel is collected with on its order, while you have not collected it: the code to give and the picture
 * to have scanned (`barcode`, its address), so the order shows them.
 */
export async function savePickupCode(trackingNumber: string, {code, barcode}: Pickup): Promise<void> {
  const {order, over} = await orderOfParcel(trackingNumber);
  if (!order || over) return;
  const isNewCode = Boolean(code) && order.pickupCode !== code;
  // The mail comes again until you have the parcel: its picture is asked for once.
  const isNewPicture = Boolean(barcode) && (!order.codePicture || isNewCode);
  if (!isNewCode && !isNewPicture) return;
  await keepCodes(order.key, {
    ...(code ? {pickupCode: code} : {}),
    ...(barcode && isNewPicture ? {codePicture: await codePictureOf(barcode)} : {}),
  });
}

/** Keeps the QR code a sale is dropped off with on its order, until you sent it. */
export async function saveDropOffCode(key: string, qrCode: string): Promise<void> {
  const order = await saleToDo(key, 'send');
  if (!order || order.codePicture) return;
  await keepCodes(key, {codePicture: await codePictureOf(qrCode)});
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
