// The mails no reader understands (a shop changed its words, or Colisée has no reader for it): the order or the parcel
// they name by a number Colisée already has, and whether their subject says it was sent or delivered. They only move on
// an order already kept, and anything unsure (two orders could be, a delivery to come, a return) is left alone.

import type {Scans} from '../carriers.js';
import type {Fact, Order} from '../orders.js';
import {linesOf, trackingOf, type Mail} from './common.js';

/** Subjects about something else than a parcel on its way to you: a return, a refund, a delay, a review, a failure. */
const NOT_A_STEP =
  /annul|cancel|rembours|refund|retour|return|retard|delay|échec|échou|fail|probl[eè]m|\bavis\b|review|feedback|évalu|\bnot\b|\bpas\b|\bnon\b|impossible|unable/i;
/** Something still to come. */
const TO_COME =
  /\bser(?:a|ont)\b|\bva\b|\bvont\b|bient[ôo]t|\bsoon\b|\bwill\b|demain|tomorrow|pr[ée]vue?|aujourd|today|\barrive\b|pr[êe]te?s? [àa]|ready|en cours|being|out for delivery|\?/i;
const ON_THE_ROAD = /en cours de livraison|out for delivery|en (?:cours d.)?(?:acheminement|transit)|in transit/i;
const DELIVERED = /\blivr[ée]{1,2}s?(?![\p{L}])|\bdelivered\b/iu;
const SENT =
  /exp[ée]di(?:[ée]|tion)|envoy[ée]|en route|en chemin|remise? au transporteur|shipped|shipping confirmation|shipment|dispatched|on (?:its|the) way/i;

/** The step a subject tells, when it is plain. */
export const plainStage = (subject: string): 'shipped' | 'delivered' | undefined => {
  if (NOT_A_STEP.test(subject)) return undefined;
  if (ON_THE_ROAD.test(subject)) return 'shipped';
  const isToCome = TO_COME.test(subject);
  if (DELIVERED.test(subject)) return isToCome ? undefined : 'delivered';

  return SENT.test(subject) && !isToCome ? 'shipped' : undefined;
};

/** A name or a domain as plain letters and digits: "momox-shop.fr" as "momoxshopfr". */
const compact = (text: string): string =>
  text
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

/** Whether the sender is the order's shop: its domain has the first word of the shop's name, or of its own domain. */
const isFrom = (order: Order, domain: string): boolean => {
  const own = order.key.slice(`${order.site}:`.length).split('/');
  const names = [order.site, order.person, order.shop, 1 < own.length ? own[0] : undefined];

  return names.some(name => {
    const word = compact(name?.trim().split(/[\s.-]+/)[0] ?? '');

    return 3 < word.length && compact(domain).includes(word);
  });
};

/** The numbers a shop may call an order by: the one it is kept under, the one its site prints (Fnac's are capitals). */
const numbersOf = (order: Order): string[] =>
  [order.key.slice(`${order.site}:`.length).split('/').at(-1), order.reference]
    .filter((number): number is string => Boolean(number))
    .filter(number => (5 < number.length && /\d{2}/.test(number)) || /^[A-Z]{9,}$/.test(number));

const OPEN = ['ongoing', 'paid', 'shipped', 'pickup'];
const LATELY = 120 * 86_400_000;

/** A code you may need to get the parcel: such a mail stays in the inbox. */
const HAS_CODE =
  /code (?:de retrait|pin|secret)|(?:votre|your|pick-?up|collection) code|qr.?code|\bcode\s*:?\s*\d{4,}/i;

export type Unknown = {facts: Fact[]; scans: Scans[]; keep: boolean};

/** What a mail no reader understands tells of one of the orders, if anything. `keep`: it should stay in the inbox. */
export const readUnknownMail = (mail: Mail, domain: string, orders: Order[]): Unknown | undefined => {
  const stage = plainStage(mail.subject);
  const at = mail.date ? new Date(mail.date).toISOString() : undefined;
  if (!stage || !at) return undefined;
  const text = `${mail.subject}\n${linesOf(mail).join('\n')}`;
  const words = new Set(text.toUpperCase().match(/[A-Z0-9]+(?:-[A-Z0-9]+)*/g) ?? []);
  const open = orders.filter(order => {
    const before = Date.parse(at) - Date.parse(order.createdAt ?? '');

    return OPEN.includes(order.stage ?? '') && -86_400_000 < before && before < LATELY;
  });
  const steps = [{at, label: 'shipped' === stage ? 'Shipped' : 'Delivered'}];
  // A carrier's mail may ask something of you in words Colisée does not know, so it stays.
  const keep = 'tracking' === mail.source || HAS_CODE.test(text);

  const named = open.filter(
    order =>
      'purchase' === order.side &&
      isFrom(order, domain) &&
      numbersOf(order).some(number => words.has(number.toUpperCase())),
  );
  if (1 === named.length) {
    const [order] = named;
    const tracking = trackingOf(mail);
    const isParcel = !numbersOf(order).some(number => number.toUpperCase() === tracking.trackingNumber);
    const id = order.key.slice(`${order.site}:`.length);
    const fact: Fact = {site: order.site, id, side: 'purchase', stage, timeline: steps, ...(isParcel ? tracking : {})};

    return {facts: [fact], scans: [], keep};
  }
  if (1 < named.length) return undefined;

  const parcels = open.filter(({trackingNumber}) => trackingNumber && words.has(trackingNumber.toUpperCase()));
  if (1 !== parcels.length || !parcels[0].trackingNumber) return undefined;

  return {facts: [], scans: [{trackingNumber: parcels[0].trackingNumber, stage, steps}], keep};
};
