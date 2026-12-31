import {
  refundedOf,
  type Order,
  type ScanSource,
  type Side,
  type Site,
  type Stage,
  type Step,
} from '../api/_lib/orders.ts';
import {day, rounded, weekday} from './format.ts';
import {dayAfter} from './items.ts';
import {SITES} from './sites.ts';
import {today} from './today.ts';

/** What a tab lists: everything, or one side. */
export type Filter = 'all' | Side;

/** The stages of a parcel still travelling. */
export const OPEN: Stage[] = ['ongoing', 'paid', 'shipped', 'pickup', 'delivered'];
/** Sent back and not refunded in full yet, nor marked done: still under way, so among the open orders. */
const isSentBack = (order: Order) => Boolean(order.returned) && 'cancelled' !== order.stage && !order.markedDone;

/** An order still under way: its parcel travelling, or on its way back to the seller. */
export const isUnderWay = (order: Order): boolean =>
  (undefined !== order.stage && OPEN.includes(order.stage)) || isSentBack(order);

/**
 * The stage an order shows: its own, or once you sent it back with a return number, where the return parcel is (on its
 * way until its carrier says more).
 */
export const shownStage = (order: Order): Stage | undefined =>
  order.returned?.trackingNumber && isSentBack(order) ? (order.returned.stage ?? 'shipped') : order.stage;

/** Where the parcel you sent back is, for a return with a number. */
const returnLabel = (order: Order): string => {
  if (!order.returned?.trackingNumber) return 'Sent back';
  switch (shownStage(order)) {
    case 'pickup':
      return 'Waiting for the seller';
    case 'delivered':
      return 'Back with the seller';
    default:
      return 'On its way back';
  }
};

/** The steps the status bar shows. An order only known as "ongoing" has none. */
export const STEPS: Stage[] = ['paid', 'shipped', 'pickup', 'delivered'];

export const stageLabel = (order: Order): string => {
  if (isSentBack(order)) return returnLabel(order);
  switch (order.stage) {
    case 'ongoing':
      return 'In progress';
    case 'paid':
      return 'sale' === order.side ? 'To send' : 'purchase' === order.side ? 'Waiting to be sent' : 'Paid';
    case 'shipped':
      return 'On its way';
    case 'pickup':
      return 'purchase' === order.side ? 'Ready to collect' : 'At the pick-up point';
    case 'delivered':
      return 'Delivered';
    case 'done':
      return 'Done';
    case 'cancelled':
      return order.returned || order.refunds?.length ? 'Refunded' : 'Cancelled';
    default:
      return 'Not opened yet';
  }
};

export const withWhom = (order: Order): string => {
  if (!order.person) return '';
  if ('sale' === order.side) return `Sold to ${order.person}`;
  if ('purchase' === order.side) return `Bought from ${order.person}`;

  return order.person;
};

/** Money in for a sale, out for a purchase, like a bank statement. */
export const signOf = (order: Order): string =>
  !order.price ? '' : 'sale' === order.side ? '+' : 'purchase' === order.side ? '−' : '';

/** Chronopost gives its scans to the minute: a site step this close to the first or last scan is in their span. */
const SAME_MOMENT = 60 * 1000;

/**
 * An order's timeline: the site's own steps and the carrier's scans (from its Track page) by time. While the carrier's
 * scans run, a plain site step ("In depot") only relays them in fewer words, so the carrier's, with its place, are kept;
 * a site step with a note of its own ("Expected 11 Dec to 16 Dec"), or before or after the scans (paid, done), stays.
 */
const cameSteps = (order: Order): readonly (Step & {scan?: boolean})[] => {
  const scans = (order.scans ?? []).map(step => ({...step, scan: true}));
  if (0 === scans.length) return order.timeline;
  const first = Date.parse(scans[0].at) - SAME_MOMENT;
  const last = Date.parse(scans[scans.length - 1].at) + SAME_MOMENT;
  const own = order.timeline.filter(step => {
    const time = Date.parse(step.at);

    return step.detail || time < first || last < time;
  });

  return [...own, ...scans].sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
};

/** The timeline, then the way back once you sent it back: the day you did, and the return parcel's own scans. */
const mergedSteps = (order: Order): readonly (Step & {scan?: boolean})[] => {
  const came = cameSteps(order);
  if (!order.returned) return came;
  const scans = (order.returned.scans ?? []).map(step => ({...step, scan: true}));
  // You may say so here after its first scan.
  const [at] = [order.returned.at, ...scans.map(step => step.at)].sort(
    (one, other) => Date.parse(one) - Date.parse(other),
  );

  return [...came, {at, label: 'Sent back'}, ...scans].sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
};

/** Each order's timeline, worked out once: an order's object is kept as long as the server says the same of it. */
const STEPS_OF = new WeakMap<Order, readonly (Step & {scan?: boolean})[]>();

export const stepsOf = (order: Order): readonly (Step & {scan?: boolean})[] => {
  let steps = STEPS_OF.get(order);
  if (!steps) {
    steps = mergedSteps(order);
    STEPS_OF.set(order, steps);
  }

  return steps;
};

/**
 * The planned delivery while the parcel is on its way, or a purchase not sent yet, and its day has not passed: "Expected
 * Sat 12 Dec, 10:00 to 14:00", "Expected 22 Dec to 31 Dec".
 */
export const expectedOf = (order: Order, on = today()): string | undefined => {
  const plan = order.expected;
  const isComing = 'shipped' === order.stage || ('paid' === order.stage && 'purchase' === order.side);
  if (!plan || !isComing || (plan.until ?? plan.day) < on) return undefined;
  if (plan.until) return `Expected ${day(`${plan.day}T12:00:00`)} to ${day(`${plan.until}T12:00:00`)}`;
  const window = plan.from && plan.to ? `, ${plan.from} to ${plan.to}` : '';

  return `Expected ${weekday(`${plan.day}T12:00:00`)}${window}`;
};

const DAY = 24 * 60 * 60 * 1000;

/**
 * How long a parcel still waits for you at its pick-up point, from the last "Collect by 3 Jan" its carrier wrote: "3 days
 * left, until Sun 3 Jan". Nothing when no last day is known.
 */
export const daysLeftOf = (order: Order, on = today()): string | undefined => {
  if ('purchase' !== order.side || 'pickup' !== order.stage) return undefined;
  const step = [...stepsOf(order)].reverse().find(entry => entry.detail?.startsWith('Collect by '));
  const last = step?.detail && dayAfter(step.detail, step.at)?.slice(0, 10);
  if (!last) return undefined;
  const left = Math.round((Date.parse(last) - Date.parse(on)) / DAY);
  if (left < 0) return `Last day was ${weekday(`${last}T12:00:00`)}`;
  if (0 === left) return 'Last day today';

  return `${left} ${1 === left ? 'day' : 'days'} left, until ${weekday(`${last}T12:00:00`)}`;
};

/**
 * What to say next to the stage: while the parcel travels, the site's latest note (send by, expected; a carrier's depot
 * stays in the timeline); at a pick-up point, the days left to collect it; after, the day.
 */
export const noteOf = (order: Order, on = today()): string => {
  const latest = stepsOf(order).at(-1);
  // The way there is over: its notes say nothing of the way back.
  if (isSentBack(order)) return day(order.returned?.scans?.at(-1)?.at ?? order.returned?.at);
  const planned = expectedOf(order, on) ?? daysLeftOf(order, on);
  if (planned) return planned;
  if (order.stage && OPEN.includes(order.stage)) {
    const note = [...order.timeline].reverse().find(step => step.detail)?.detail;
    // "Send by" is over once the parcel is sent, "Expected" (or a shop's "Due") once it has come.
    const over =
      (note?.startsWith('Send by ') && 'paid' !== order.stage) ||
      (/^(Expected|Due) /.test(note ?? '') && 'paid' !== order.stage && 'shipped' !== order.stage);
    if (note && !over) return note;
  }

  return day(latest?.at ?? order.updatedAt ?? order.createdAt);
};

/** Where a scan came from: its own mark, or (kept from before scans were marked) the order's. */
export const sourceOf = (order: Order, step: Step): ScanSource => step.from ?? order.scansFrom ?? 'extension';

/** A purchase still on its way, with a tracking number: one you can follow on 17TRACK. */
export const isFollowable = (order: Order) =>
  'purchase' === order.side &&
  Boolean(order.trackingNumber) &&
  Boolean(order.stage) &&
  !['delivered', 'done', 'cancelled'].includes(order.stage ?? '');

/** An open order you can give a tracking number: one its site gives none for, or one you gave. */
export const canGiveNumber = (order: Order) =>
  !order.adKeys &&
  ['ongoing', 'paid', 'shipped', 'pickup'].includes(order.stage ?? '') &&
  (Boolean(order.numberByYou) || !order.trackingNumber);

/** A purchase you can say you sent back: one that came (or is coming), not already refunded in full. */
export const canSendBack = (order: Order) =>
  'purchase' === order.side && !order.adKeys && ['shipped', 'pickup', 'delivered', 'done'].includes(order.stage ?? '');

/** An order you can mark done yourself: sent, and not over yet for its site. */
export const canMarkDone = (order: Order) => ['shipped', 'pickup', 'delivered'].includes(order.stage ?? '');

/**
 * A sale's shipping label while it waits to be sent and its link still works: Vinted's is a signed link that stops after
 * its `X-Amz-Expires` seconds (7 days) from `X-Amz-Date`; Leboncoin's has no end.
 */
export const labelOf = (order: Order, now = Date.now()): string | undefined => {
  if (!order.labelUrl || 'paid' !== order.stage) return undefined;
  try {
    const query = new URL(order.labelUrl).searchParams;
    const signed = query.get('X-Amz-Date')?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    const lasts = Number(query.get('X-Amz-Expires'));
    if (!signed || !lasts) return order.labelUrl;
    const [, year, month, day, hour, minute, second] = signed;
    const end = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`) + lasts * 1000;

    return now < end ? order.labelUrl : undefined;
  } catch {
    return undefined;
  }
};

/**
 * An order's price in euro cents, less what was paid back: its own, or the converted one for another currency
 * (undefined if no rate yet).
 */
export const eurosOf = (order: Order): number | undefined => {
  const paid = !order.currency || 'EUR' === order.currency ? order.price : order.euros;
  const back = refundedOf(order);
  if (undefined === paid || !back || !order.price) return paid;

  return Math.max(0, paid - Math.round((back * paid) / order.price));
};

/**
 * What the totals count, in the title bar and on Stats alike: an order not ignored, not cancelled, with a price in euros
 * (one known only from a site's list has none yet; one in pounds waits for its rate).
 */
export const counts = (order: Order): boolean =>
  !order.ignored && 'cancelled' !== order.stage && undefined !== eurosOf(order);

/** What you sold or bought: how many, for how much in euros, and on which site; prices with no rate yet apart. */
export const totalsOf = (orders: Order[], side: Side) => {
  const counted = orders.filter(order => order.side === side && counts(order));
  const sites = (Object.keys(SITES) as Site[])
    .map(site => ({site, count: counted.filter(order => order.site === site).length}))
    .filter(entry => 0 < entry.count);
  // Prices in another currency with no rate yet (the rate service did not answer): shown apart, never guessed.
  const apart = orders.filter(
    order =>
      order.side === side && 'cancelled' !== order.stage && undefined !== order.price && undefined === eurosOf(order),
  );

  return {
    count: counted.length,
    euros: counted.reduce((sum, order) => sum + (eurosOf(order) ?? 0), 0),
    apart: apart.map(order => rounded(order.price ?? 0, order.currency)).join(' · '),
    sites,
  };
};

/** The month an order was placed in: "2025-12" (none for an order with no day). */
export const monthOf = (order: Order): string => order.createdAt?.slice(0, 7) ?? '';

/** How the orders can be sorted. */
export const ORDER_SORTS = [
  {id: 'newest', label: 'Newest'},
  {id: 'price', label: 'Price'},
  {id: 'status', label: 'Status'},
] as const;

export type OrderSort = (typeof ORDER_SORTS)[number]['id'];

/**
 * The first day a parcel on its way should come, "2026-12-11": the carrier's planned day, else the site's "Expected 11
 * Dec to 15 Dec". None for any other order.
 */
export const expectedDayOf = (order: Order): string | undefined => {
  if ('shipped' !== order.stage) return undefined;
  if (order.expected) return order.expected.day;
  const step = [...order.timeline].reverse().find(entry => entry.detail?.startsWith('Expected '));

  return step?.detail ? dayAfter(step.detail, step.at)?.slice(0, 10) : undefined;
};

/**
 * Parcels on their way, soonest expected first (those with no expected day after them), in the places they hold in
 * the list: the other orders stay where they are.
 */
const soonestFirst = (orders: Order[]): Order[] => {
  const onTheWay = orders.filter(order => 'shipped' === order.stage);
  const soonest = [...onTheWay].sort((one, other) => {
    const [first, second] = [expectedDayOf(one), expectedDayOf(other)];
    if (first && second) return first.localeCompare(second);

    return first ? -1 : second ? 1 : 0;
  });
  let next = 0;

  return orders.map(order => ('shipped' === order.stage ? soonest[next++] : order));
};

/** Sorting by status: what needs you first (to send), then parcels on their way, then the rest; not opened last. */
const BY_STATUS: Stage[] = ['paid', 'ongoing', 'shipped', 'pickup', 'delivered', 'done', 'cancelled'];

/**
 * The list in the chosen order, within each section: newest first (by the day it was placed; with no day, last), by
 * price in euros, or by status (newest first within one status). Newest and status put parcels on their way soonest
 * expected first. Orders placed at the same time (one basket, several sellers) go by key: the server sends them in no
 * fixed order.
 */
export const sorted = (orders: Order[], sort: OrderSort): Order[] => {
  const newest = [...orders].sort(
    (one, other) => (other.createdAt ?? '').localeCompare(one.createdAt ?? '') || one.key.localeCompare(other.key),
  );
  if ('newest' === sort) return soonestFirst(newest);
  if ('status' === sort) {
    const rank = (order: Order) => {
      const stage = shownStage(order);

      return stage ? BY_STATUS.indexOf(stage) : BY_STATUS.length;
    };

    return soonestFirst(newest.sort((one, other) => rank(one) - rank(other)));
  }
  const value = (order: Order) => eurosOf(order) ?? order.price ?? 0;

  return newest.sort((one, other) => value(other) - value(one));
};

/** The id of an order's row on the page, to scroll to it. */
export const rowId = (key: string) => `order-${key}`;
