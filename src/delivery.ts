import type {Order} from '../api/_lib/orders.ts';
import {carrierMark} from './carriers.ts';

/**
 * How long parcels take, read from each order's steps (the site's and the carrier's scans): from payment to the door
 * or the pick-up point, and for those whose steps say when the parcel left, the time to send it and the time on the
 * road.
 */

/** A step saying the parcel left its sender. */
const SENT = /^(Sent|Handed to the carrier|Picked up by La Poste|Shipped)$/;
/** A step saying the parcel reached the door or a pick-up point. */
const ARRIVED = /^(Delivered|At the pick-up point|Ready to collect)$/;
const PAID = /^(Paid|Payment accepted)$/;

/** Longer than this is no parcel on the road but a shop marking its orders delivered months later. */
export const LONGEST_DAYS = 45;

const DAY = 86_400_000;

export type Delivery = {
  order: Order;
  /** From payment to the door or the pick-up point. */
  days: number;
  /** From payment to the carrier. */
  sending?: number;
  /** From the carrier to the door or the pick-up point. */
  onTheRoad?: number;
  /** The carrier's short name: "Colissimo (LaPoste)" and "Colissimo Domicile" are Colissimo. */
  carrier?: string;
};

const firstAt = (order: Order, label: RegExp): string | undefined =>
  [...order.timeline, ...(order.scans ?? [])]
    .filter(step => label.test(step.label))
    .map(step => step.at)
    .sort()[0];

const between = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY;

/** How long an order's parcel took, or nothing for one that has not come or whose days make no sense. */
export const deliveryOf = (order: Order): Delivery | undefined => {
  const paid = firstAt(order, PAID) ?? order.createdAt;
  const arrived = firstAt(order, ARRIVED);
  if (!paid || !arrived) return undefined;
  const days = between(paid, arrived);
  if (days <= 0 || LONGEST_DAYS < days) return undefined;
  const sent = firstAt(order, SENT);
  const sending = sent ? between(paid, sent) : undefined;
  const carrier = order.carrier && carrierMark(order.carrier).name;

  return {
    order,
    days,
    ...(sent && undefined !== sending && 0 <= sending && sending <= days
      ? {sending, onTheRoad: between(sent, arrived)}
      : {}),
    ...(carrier ? {carrier} : {}),
  };
};

/** The typical value: half take less, half more (the median). */
export const typical = (values: number[]): number | undefined => {
  if (0 === values.length) return undefined;
  const sorted = [...values].sort((one, other) => one - other);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const ONE_DECIMAL = new Intl.NumberFormat('en-GB', {maximumFractionDigits: 1});

/** "6.5", "1", "0.8": days to one decimal. */
export const daysNumber = (days: number): string => ONE_DECIMAL.format(days);

/** "6.5 days", "1 day". */
export const daysText = (days: number): string => `${daysNumber(days)} ${'1' === daysNumber(days) ? 'day' : 'days'}`;
