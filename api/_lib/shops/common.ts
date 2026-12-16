// What the shops' readers share: prices and days as the shops write them, a stage from a shop's own words, a
// purchase fact, and how an order settles as the days pass.

import {fromParis} from '../carriers.js';
import {decodeEntities} from '../entities.js';
import type {Fact, Order, Site, Stage} from '../orders.js';
import {moneyOf, ONE_DAY} from '../parse.js';

/**
 * Shops leave orders open long after they are over (a 2022 parcel still "shipped"): a delivered order counts as done a
 * week on, anything else not cancelled two months on.
 */
const settle = (stage: Stage, at: string | undefined): Stage => {
  const age = at ? Date.now() - Date.parse(at) : 0;
  if ('delivered' === stage && age > 7 * ONE_DAY) return 'done';
  if ('done' !== stage && 'cancelled' !== stage && age > 60 * ONE_DAY) return 'done';

  return stage;
};

/** The sites that close their orders themselves (and orders added by hand, done from the start). */
const SELF_CLOSING: Site[] = ['vinted', 'leboncoin', 'person'];
/** eBay never closes an order: one placed this long ago is over (its reader also reads the return window). */
const EBAY_SETTLED = 60 * ONE_DAY;

/**
 * An order as it stands today: the shops' and eBay's are closed by Colisée as the days pass (a delivered shop order a
 * week on, anything else two months on, eBay's two months after it was placed), each time the orders are served, not
 * only when their pages are read again.
 */
export const settledToday = (order: Order): Order => {
  if (!order.stage || SELF_CLOSING.includes(order.site)) return order;
  const placed = Date.parse(order.createdAt ?? '');
  const stage =
    'ebay' === order.site
      ? 'done' !== order.stage && 'cancelled' !== order.stage && Date.now() - placed > EBAY_SETTLED
        ? 'done'
        : order.stage
      : settle(order.stage, order.updatedAt ?? order.createdAt);

  return stage === order.stage ? order : {...order, stage};
};

/** A shop's price: in euros unless it says otherwise. */
export const priceOf = (text: string | undefined) => moneyOf(text, 'EUR');

/** "18/11/2026" as "2026-11-18". */
export const slashDate = (text: string | undefined): string | undefined => {
  const match = text?.match(/(\d{2})\/(\d{2})\/(\d{4})/);

  return match ? `${match[3]}-${match[2]}-${match[1]}` : undefined;
};

/**
 * A shop's Paris time as UTC, with no zone (Cdiscount, "2025-12-06T23:27:42.707") or with a "Z" that is not true (Fnac,
 * "2026-12-16T09:59:26Z" for an order whose mail came at 09:00:04 UTC). A day alone stays as it is.
 */
export const parisTime = (at: string | null | undefined): string | undefined => {
  const match = at?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z?$/);
  const [year, month, day, hour, minute, second] = (match?.slice(1) ?? []).map(Number);

  return match ? fromParis(year, month, day, hour, minute, second) : (at ?? undefined);
};

export const FRENCH_MONTHS = [
  'janv',
  'févr',
  'mars',
  'avr',
  'mai',
  'juin',
  'juil',
  'août',
  'sept',
  'oct',
  'nov',
  'déc',
];

/** "18 Nov", for a step's note. */
export const shortDay = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', timeZone: 'Europe/Paris'});

export const decode = decodeEntities;

/**
 * An order's stage from a shop's own words (French or English). Waiting for you ("Prête à être récupérée", "À récupérer")
 * and on its way ("En cours de livraison", "Out for delivery") are told apart before the words of a parcel you have
 * ("Récupérée", "Livrée", "Delivered"); a payment or an order "reçu" or "received" is only paid.
 */
export const stageOf = (status: string): Stage => {
  if (/annul|cancel|refund|rembours|suspend/i.test(status)) return 'cancelled';
  if (/termin|complet|finish|clos/i.test(status)) return 'done';
  if (
    /[àa] (r[ée]cup[ée]rer|retirer)|pr[êe]te?s? (([àa] [êe]tre|pour( le)?) )?(r[ée]cup|retir|retrait)|ready (for|to) (pick|collect)|\bdisponible|retrait|pick.?up|to collect/i.test(
      status,
    )
  )
    return 'pickup';
  if (/(en )?cours de livraison|livraison en cours|en livraison|out for delivery|in delivery/i.test(status)) {
    return 'shipped';
  }
  // "Reçue" alone is the parcel reaching you (Darty's marketplace); "Commande reçue" is the shop getting your order.
  if (/r[ée]cup[ée]r[ée]|livr[ée]|deliver|re[çc]ue? par|colis re[çc]u|received by|^re[çc]ue?$/i.test(status.trim())) {
    return 'delivered';
  }
  if (/exp[ée]di[ée]|shipped|transit|en route|on its way|attente de r[ée]ception/i.test(status)) return 'shipped';

  return 'paid';
};

// A fact with no price (a tracking page, an order page that only names the items) sets no currency either, so it never
// turns a stored order in pounds into one in euros.
export const purchase = (site: Site, fact: Omit<Fact, 'site' | 'side'> & {stage: Stage}): Fact => ({
  site,
  side: 'purchase',
  ...(undefined === fact.price ? {} : {currency: 'EUR'}),
  ...fact,
  stage: settle(fact.stage, fact.updatedAt ?? fact.createdAt),
});

const ENGLISH_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * "22 December 2025" or "22 décembre 2025" as "2025-12-22". A day with no year ("Delivered 5 December") takes `year`,
 * or the next one when it would come before `after`.
 */
export const dayOf = (text: string | undefined, after?: string): string | undefined => {
  const match = text?.toLowerCase().match(/(\d{1,2})\s+([a-zéû]+)\.?(?:\s+(\d{4}))?/);
  if (!match) return undefined;
  let month = ENGLISH_MONTHS.findIndex(name => match[2].startsWith(name));
  if (month < 0) month = FRENCH_MONTHS.findIndex(name => match[2].startsWith(name));
  if (month < 0) return undefined;
  const pad = (value: number | string) => String(value).padStart(2, '0');
  let year = Number(match[3] ?? after?.slice(0, 4));
  if (!year) return undefined;
  let day = `${year}-${pad(month + 1)}-${pad(match[1])}`;
  if (!match[3] && after && day < after.slice(0, 10)) day = `${++year}-${pad(month + 1)}-${pad(match[1])}`;

  return day;
};

/** A day written "1 December 2024", "December 1, 2024" or "01/12/2024" (WordPress's date format is the shop's pick). */
export const wordPressDay = (text: string): string | undefined => {
  const numbers = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (numbers) return `${numbers[3]}-${numbers[2].padStart(2, '0')}-${numbers[1].padStart(2, '0')}`;
  const words = text.match(/^([a-z]+)\s+(\d{1,2}),?\s+(\d{4})$/i);

  return dayOf(words ? `${words[2]} ${words[1]} ${words[3]}` : text);
};
