// eBay's reader: your purchase history.

import {decodeEntities} from '../entities.js';
import {named, type Fact, type Stage, type Step} from '../orders.js';
import {isObject, moneyOf, ONE_DAY, type Json} from '../parse.js';
import {englishDays, FRENCH_MONTHS} from './common.js';

/** eBay's text: a plain string, or `{textSpans: [{text}]}`, or a list of either. */
const ebayText = (value: unknown): string => {
  if ('string' === typeof value) return decodeEntities(value).replace(/\s+/g, ' ').trim();
  if (Array.isArray(value)) return value.map(ebayText).join(' ').trim();
  if (isObject(value) && Array.isArray(value.textSpans)) return ebayText(value.textSpans.map(span => span?.text ?? ''));

  return '';
};

/** Month numbers from French ("déc") and English ("Dec") abbreviations. */
const MONTHS: Record<string, number> = Object.fromEntries([
  ...Object.keys(FRENCH_MONTHS).map((name, index) => [name, index]),
  ...['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].map((name, index) => [
    name,
    index,
  ]),
]);
const MONTH = 'janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc|jan|feb|mar|apr|may|jun|jul|aug|sep|dec';
const DAY_MONTH = new RegExp(`(\\d{1,2})\\s+(${MONTH})[a-zé]*\\.?(?:\\s+(\\d{4}))?`, 'i');
const MONTH_DAY = new RegExp(`\\b(${MONTH})[a-z]*\\.?\\s+(\\d{1,2})\\b(?:,?\\s+(\\d{4}))?`, 'i');

/**
 * The day a text names, as an ISO time at noon UTC: "08 déc. 2026", "Dec 8, 2026", or "29 août" with no year, which is
 * taken as the first such day from `after` on.
 */
const ebayDate = (text: string, after?: string): string | undefined => {
  const dayFirst = DAY_MONTH.exec(text);
  const monthFirst = dayFirst ? null : MONTH_DAY.exec(text);
  const [day, month, year] = dayFirst
    ? [dayFirst[1], dayFirst[2], dayFirst[3]]
    : monthFirst
      ? [monthFirst[2], monthFirst[1], monthFirst[3]]
      : [];
  const monthIndex = month ? MONTHS[month.toLowerCase()] : undefined;
  if (undefined === day || undefined === monthIndex) return undefined;
  const at = (fullYear: number) => new Date(Date.UTC(fullYear, monthIndex, Number(day), 12));
  if (year) return at(Number(year)).toISOString();
  if (!after) return undefined;
  const start = new Date(after);
  const sameYear = at(start.getUTCFullYear());

  return (sameYear.getTime() < start.getTime() - ONE_DAY ? at(start.getUTCFullYear() + 1) : sameYear).toISOString();
};

type EbayStatus = {label: string; stage?: Stage};

/** eBay's status lines, French and English, in English, with where each puts the order. First match wins. */
const EBAY_STATUSES: [RegExp, EbayStatus][] = [
  [/rembours|refund/i, {label: 'Refunded', stage: 'cancelled'}],
  [/annul|cancel/i, {label: 'Cancelled', stage: 'cancelled'}],
  [/litige|dispute|case closed/i, {label: 'Dispute closed', stage: 'done'}],
  [/livré|delivered/i, {label: 'Delivered', stage: 'delivered'}],
  [/retrait|collect|pick.?up/i, {label: 'Ready to collect', stage: 'pickup'}],
  [/sans suivi|without tracking|no tracking/i, {label: 'Sent, no tracking', stage: 'shipped'}],
  [/suivi|envoyé|expédié|tracking|shipped|dispatched|posted/i, {label: 'Tracking available', stage: 'shipped'}],
  [/pay|réglé/i, {label: 'Paid', stage: 'paid'}],
];

const ebayStatusOf = (...texts: string[]): EbayStatus | undefined => {
  for (const text of texts) {
    const found = EBAY_STATUSES.find(([pattern]) => pattern.test(text));
    if (found) return found[1];
  }

  return undefined;
};

/** How long eBay's own word on an order counts: past it, with no return window open, the order is over. */
const EBAY_SETTLED_DAYS = 60;

/** The objects anywhere in a value whose `_type` is `type`. */
const findTyped = (value: unknown, type: string, found: Json[] = []): Json[] => {
  if (Array.isArray(value)) for (const child of value) findTyped(child, type, found);
  else if (isObject(value)) {
    if (type === value._type) found.push(value);
    else for (const child of Object.values(value)) findTyped(child, type, found);
  }

  return found;
};

/** The first object anywhere in a value with a tracking number in its `params`: the "Track parcel" button. */
const findTracking = (value: unknown): Json | undefined => {
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = findTracking(child);
      if (found) return found;
    }
  } else if (isObject(value)) {
    if (isObject(value.params) && value.params.trackingNumber) return value;
    for (const child of Object.values(value)) {
      const found = findTracking(child);
      if (found) return found;
    }
  }

  return undefined;
};

/** The JSON blocks an eBay page carries in its `$MC=(window.$MC||[]).concat({...})` scripts. */
const ebayBlocksOf = (html: string): Json[] => {
  const blocks: Json[] = [];
  for (const match of html.matchAll(/\$MC=\(window\.\$MC\|\|\[\]\)\.concat\(/g)) {
    const start = (match.index ?? 0) + match[0].length;
    const end = html.indexOf('</script>', start);
    if (end < 0) continue;
    try {
      blocks.push(
        JSON.parse(
          html
            .slice(start, end)
            .trim()
            .replace(/\)\s*;?$/, ''),
        ),
      );
    } catch {
      // A block that is not plain JSON holds no orders.
    }
  }

  return blocks;
};

/** One order card of eBay's purchase history. */
const readEbayPurchase = (host: string, item: Json): Fact | undefined => {
  const cards: Json[] = item.itemCards;
  const first = cards[0];
  const details = first.__myb ?? {};

  // "Date de la commande :", "08 déc. 2026", "Total de la commande :", "62,76 USD", "Numéro de commande :", "12-34567-89012"
  const pairs = (item.secondaryMessage ?? []).map(ebayText);
  const valueOf = (label: RegExp) => {
    const index = pairs.findIndex((pair: string) => label.test(pair));

    return 0 <= index ? pairs[index + 1] : undefined;
  };
  const id = details.orderId ?? valueOf(/num[ée]ro|number/i);
  if (!id) return undefined;
  const createdAt = ebayDate(valueOf(/date/i) ?? '');
  const {price, currency} = moneyOf(valueOf(/total/i) ?? ebayText(first.additionalPrice));

  const delivery = details.deliveryMessage ?? details.deliveryEstimateMessage ?? {};
  const deliveryText = ebayText(delivery.title);
  const returnsText = ebayText(delivery.additionalText);
  const status = ebayStatusOf(ebayText(item.primaryMessage), deliveryText);

  let stage = status?.stage;
  const timeline: Step[] = createdAt ? [{at: createdAt, label: 'Paid'}] : [];
  const deliveredAt = 'delivered' === stage ? ebayDate(deliveryText, createdAt) : undefined;
  if (status && 'Paid' !== status.label) {
    const [from, to] = /estimée|estimated/i.test(deliveryText) ? englishDays(deliveryText) : [];
    const detail = from ? (to ? `Expected ${from} to ${to}` : `Expected ${from}`) : undefined;
    const at = deliveredAt ?? createdAt;
    if (at) timeline.push({at, label: status.label, ...(detail && 'shipped' === stage ? {detail} : {})});
  }

  // eBay never closes an order: it is over once its return window has closed, or long after it was placed.
  const returnsOpen = /jusqu|until/i.test(returnsText);
  const returnsOver = /expir|refus|not accepted|no returns/i.test(returnsText);
  const old = createdAt && Date.now() - Date.parse(createdAt) > EBAY_SETTLED_DAYS * ONE_DAY;
  const settled = (returnsOver && ('delivered' === stage || old)) || (old && !returnsOpen);
  if (stage && 'cancelled' !== stage && settled) stage = 'done';

  const tracking = findTracking(cards);
  const seller = (details.sellerInfo ?? []).map(ebayText).filter(Boolean);
  const titles = cards.map(card => ebayText(card.title)).filter(Boolean);
  const orderPage = (item.actions ?? []).find((entry: Json) => 'VIEW_ORDER_DETAILS' === entry?.action?.name);

  return {
    site: 'ebay',
    id,
    side: 'purchase',
    photo: first.image?.src ?? first.image?.URL,
    ...named(titles),
    price,
    currency,
    person: 1 < seller.length ? seller[seller.length - 1] : undefined,
    createdAt,
    updatedAt: deliveredAt,
    stage,
    trackingNumber: tracking?.params?.trackingNumber,
    trackingUrl: tracking?.URL,
    timeline,
    url: orderPage?.action?.URL ?? `https://order.${host}/ord/show?orderId=${encodeURIComponent(id)}`,
  };
};

/**
 * eBay's purchase history: the page's HTML (its orders are in the page's own JSON), or the JSON a next page loads.
 * Orders are keyed by their eBay order number.
 */
export const readEbayPurchases = (url: URL, body: unknown): Fact[] => {
  const host = url.hostname.replace(/^www\./, '');
  let sources: unknown[] = [body];
  if ('string' === typeof body) {
    if (!body.includes('PurchasesActivityContainer')) return [];
    sources = ebayBlocksOf(body);
  }
  const items = sources
    .flatMap(source => findTyped(source, 'PurchasesActivityContainerV2Module'))
    .flatMap(container => (Array.isArray(container.items) ? container.items : []))
    .filter((item: Json) => Array.isArray(item.itemCards) && 0 < item.itemCards.length);

  return items.flatMap((item: Json) => {
    const fact = readEbayPurchase(host, item);

    return fact ? [fact] : [];
  });
};
