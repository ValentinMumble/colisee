import type {Ad} from '../api/_lib/ads.ts';
import type {Order, Step} from '../api/_lib/orders.ts';

const WORDS = new Map<string, ReadonlySet<string>>();

/**
 * A title's words: no accents, no case, no punctuation. Kept once read: pairing sales with purchases compares every
 * title with hundreds of others.
 */
export const wordsOf = (title: string): ReadonlySet<string> => {
  let words = WORDS.get(title);
  if (!words) {
    words = new Set(
      title
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean),
    );
    WORDS.set(title, words);
  }

  return words;
};

/**
 * Two titles name the same item when nearly all the words of the shorter one are in the longer one, and they share
 * most of their words ("verre miroir" and "verre Clarity miroir"), at least `least` of them. Accents and case do not
 * count.
 */
export const sameTitle = (one: string, other: string, least = 1) => {
  const first = wordsOf(one);
  const second = wordsOf(other);
  const shared = [...first].filter(word => second.has(word)).length;

  return (
    least <= shared &&
    shared >= 0.9 * Math.min(first.size, second.size) &&
    shared >= 0.6 * Math.max(first.size, second.size)
  );
};

/** The same item, as one ad on each site that lists it. */
export type Item = {key: string; ads: Ad[]};

/** Ads by item: an ad joins the first item that names the same thing and has no ad on its site yet. */
export const itemsOf = (ads: Ad[]): Item[] => {
  const items: Item[] = [];
  for (const ad of ads) {
    const item = items.find(
      entry =>
        entry.ads.every(other => other.site !== ad.site) && entry.ads.some(other => sameTitle(other.title, ad.title)),
    );
    if (item) item.ads.push(ad);
    else items.push({key: ad.key, ads: [ad]});
  }

  return items;
};

export const isOpen = (item: Item) => item.ads.some(ad => ad.open);
/** Sold on one site and still on sale on the other: a reminder to take that ad down before someone else buys it. */
export const isSoldStillUp = (item: Item) => isOpen(item) && item.ads.some(ad => ad.sold);

/** Vinted's name for a bundle ("Lot 2 articles"): it says nothing of what is in it, so it pairs with nothing. */
const BUNDLE = /^lot (de )?\d+ articles?$/i;

/** Colisée's own note on an order of several items ("Pneu + 2 more"): no part of the item's name. */
const itemName = (title: string) => title.replace(/\s+\+\s+\d+ more$/, '');

/**
 * A sale resells a purchase's item when their titles name the same item (`sameTitle`, two words or more), or when nearly
 * all the sale's words, three or more, open the purchase's: a shop names the item first and describes it at length
 * after ("Lampe Marque Modèle, LED, 3 intensités, compatible..."), a resale ad in a few words ("Lampe Marque Modèle").
 * Only the purchase's first words count, as many as the sale's and three more: further on, a description names other
 * things ("Support de lampe de bureau pour Marque" is no "Lampe de bureau Marque").
 */
const resells = (sale: Order, purchase: Order) => {
  const [sold, bought] = [itemName(sale.title), itemName(purchase.title)];
  if (sameTitle(sold, bought, 2)) return true;
  const words = wordsOf(sold);
  const opening = new Set([...wordsOf(bought)].slice(0, words.size + 3));
  const shared = [...words].filter(word => opening.has(word)).length;

  return 3 <= shared && shared >= 0.9 * words.size;
};

/** A sale and the purchase it resells: the same item (by its title), bought before it was sold. Gain in euro cents. */
export type Flip = {sale: Order; purchase: Order; gain: number};

/**
 * Your flips, by the key of each of their two orders: each sale (cancelled ones left out) takes the latest purchase of
 * the same item before it that no earlier sale took (`resells`). Titles must share two words or more, so "Lampe" alone
 * pairs with nothing, and neither does a bundle. Prices are in euros (`euros`); fees and postage are not in them.
 */
export const flipsOf = (orders: Order[], euros: (order: Order) => number | undefined): Map<string, Flip> => {
  const counted = orders.filter(
    order =>
      'cancelled' !== order.stage && order.createdAt && undefined !== euros(order) && !BUNDLE.test(order.title.trim()),
  );
  const when = (order: Order) => order.createdAt ?? '';
  const purchases = counted
    .filter(order => 'purchase' === order.side)
    .sort((one, other) => when(one).localeCompare(when(other)));
  const sales = counted
    .filter(order => 'sale' === order.side)
    .sort((one, other) => when(one).localeCompare(when(other)));
  const taken = new Set<string>();
  const flips = new Map<string, Flip>();
  for (const sale of sales) {
    const purchase = purchases
      .filter(order => !taken.has(order.key) && when(order) < when(sale) && resells(sale, order))
      .at(-1);
    if (!purchase) continue;
    taken.add(purchase.key);
    const flip = {sale, purchase, gain: (euros(sale) ?? 0) - (euros(purchase) ?? 0)};
    flips.set(sale.key, flip);
    flips.set(purchase.key, flip);
  }

  return flips;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A day named with no year ("11 Dec") after a step, as a date: in the step's year, or the next one when it would fall
 * before the step (a step on 30 Dec that says "Send by 2 Jan").
 */
export const dayAfter = (named: string, step: string): string | undefined => {
  const match = named.match(/(\d{1,2}) ([A-Z][a-z]{2})/);
  const month = match ? MONTHS.indexOf(match[2]) : -1;
  if (!match || month < 0) return undefined;
  const from = new Date(step);
  let date = new Date(Date.UTC(from.getUTCFullYear(), month, Number(match[1]), 12));
  if (date.getTime() < from.getTime() - 24 * 3600 * 1000) {
    date = new Date(Date.UTC(from.getUTCFullYear() + 1, month, Number(match[1]), 12));
  }

  return date.toISOString();
};

/**
 * Steps in time order with a run of the same step at the same place told once: a carrier scans a parcel again and again
 * at one depot ("On its way, Aschaffenburg" four times in two hours). The run keeps its latest, when it was last seen.
 */
export const foldRepeats = <Kind extends Step>(steps: readonly Kind[]): Kind[] =>
  steps.filter((step, index) => {
    const next = steps[index + 1];

    return !next || next.label !== step.label || (next.detail ?? '') !== (step.detail ?? '');
  });

/** What an open order asks of you: a sale to send (by the day the site gives), or a purchase to collect (since when). */
export type Due = {order: Order; action: 'send' | 'collect'; by?: string; since?: string};

export const dueOf = (order: Order, steps: readonly Step[]): Due | undefined => {
  if ('sale' === order.side && 'paid' === order.stage) {
    const said = [...steps].reverse().find(step => step.detail?.startsWith('Send by '));

    return {order, action: 'send', by: said?.detail ? dayAfter(said.detail, said.at) : undefined};
  }
  if ('purchase' === order.side && 'pickup' === order.stage) {
    return {order, action: 'collect', since: steps.at(-1)?.at ?? order.updatedAt};
  }

  return undefined;
};

/** The orders that need you, the most pressing first: those with a day to send by, soonest first, then the rest. */
export const duesOf = (orders: Order[], stepsOf: (order: Order) => readonly Step[]): Due[] =>
  orders
    .flatMap(order => {
      const due = dueOf(order, stepsOf(order));

      return due ? [due] : [];
    })
    .sort(
      (one, other) =>
        (one.by ?? '9999').localeCompare(other.by ?? '9999') || (one.since ?? '').localeCompare(other.since ?? ''),
    );

/** Whether an order matches what you typed: every word in its title, person, tracking number, carrier, shop or id. */
export const matches = (order: Order, query: string): boolean => {
  const words = [...wordsOf(query)];
  if (0 === words.length) return true;
  const haystack = [...wordsOf([order.title, order.person, order.carrier, order.shop, order.key].join(' '))];
  const number = order.trackingNumber?.replace(/\s+/g, '').toLowerCase() ?? '';

  return words.every(word => number.includes(word) || haystack.some(entry => entry.startsWith(word)));
};
