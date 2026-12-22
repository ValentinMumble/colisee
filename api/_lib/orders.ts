// Turns what the extension saved from Vinted, Leboncoin and eBay (the shops' readers are in shops.ts, and readers.ts
// says which reader reads which page) into one list of orders, in English whatever the site's language. Pure: no DOM,
// no Node, so the dev server and the app can both use it. The types and the merge are here; each site's readers are
// in their own file under orders/, and this file gives them out too, so importers keep one place to read from.

import type {Wallet} from './wallets.js';
import type {Json} from './parse.js';

export {readEbayPurchases} from './orders/ebay.js';
export {readLeboncoinConversations, readLeboncoinTransaction, readLeboncoinTransactions} from './orders/leboncoin.js';
export {
  readVintedConversation,
  readVintedInbox,
  readVintedJourney,
  readVintedLabel,
  readVintedOrder,
  readVintedShipment,
} from './orders/vinted.js';

export type Site =
  | 'vinted'
  | 'leboncoin'
  | 'ebay'
  | 'amazon'
  | 'cdiscount'
  | 'fnac'
  | 'aliexpress'
  | 'banggood'
  | 'decathlon'
  | 'darty'
  | 'ikea'
  | 'materielnet'
  | 'materielvelo'
  | 'helidigital'
  | 'originhobbies'
  | 'alltricks'
  | 'tradeinn'
  // Sold or bought off the sites (in person), added by hand.
  | 'person'
  | 'shop';

/** Every site Colisée reads: the two where you sell, eBay, then the shops you buy from. */
export const SITES: Site[] = [
  'vinted',
  'leboncoin',
  'ebay',
  'amazon',
  'cdiscount',
  'fnac',
  'aliexpress',
  'banggood',
  'decathlon',
  'darty',
  'ikea',
  'materielnet',
  'materielvelo',
  'helidigital',
  'originhobbies',
  'alltricks',
  'tradeinn',
  'person',
  // Any other shop: an order page you saved with the extension's "Save this order" (shops.ts, readAnyShop).
  'shop',
];
export type Side = 'sale' | 'purchase';
/**
 * Where an order is: under way with no more said (Leboncoin's list only says "ongoing"), paid, on its way, waiting at a
 * pick-up point, delivered, finished, or cancelled.
 */
/** One item of an order that holds several: its name, and its line's price in cents when the shop gives one. */
export type Item = {name: string; price?: number};

/** An item as a reader finds it, with its picture: the order takes it when it is named after that item. */
type Line = Item & {photo?: string};

/**
 * An order's name from its items: its dearest (the first, when the shop gives no prices), and how many more it holds.
 * The items are kept when there are several, so a resale can pair with any of them.
 */
export const named = (
  lines: (string | Line)[],
  count = lines.length,
): {title?: string; items?: Item[]; photo?: string} => {
  const found = lines.map(line => ('string' === typeof line ? {name: line} : line)).filter(line => line.name);
  const dearest =
    found.reduce<Line | undefined>(
      (best, line) =>
        undefined !== line.price && (undefined === best?.price || best.price < line.price) ? line : best,
      undefined,
    ) ?? found[0];
  if (!dearest) return {};
  const items = found.map(({name, price}) => (undefined === price ? {name} : {name, price}));

  return {
    title: 1 < count ? `${dearest.name} + ${count - 1} more` : dearest.name,
    ...(1 < items.length ? {items} : {}),
    ...(dearest.photo ? {photo: dearest.photo} : {}),
  };
};

/**
 * A planned delivery: its day ("2026-12-12") and window ("10:00" to "14:00"), in Paris time; `until`, the last day of a
 * plan over several. A shop's own plan is an `estimate`: it never replaces the carrier's.
 */
export type Expected = {day: string; until?: string; from?: string; to?: string; estimate?: boolean};

/** The carrier and number a parcel is handed to for its last stretch, with that number's Track page when known. */
export type LastMile = {carrier: string; number: string; url?: string};

export type Stage = 'ongoing' | 'paid' | 'shipped' | 'pickup' | 'delivered' | 'done' | 'cancelled';

/** The stages in the order a parcel goes through them. An order never moves back, except to be cancelled. */
export const STAGES: Stage[] = ['ongoing', 'paid', 'shipped', 'pickup', 'delivered', 'done', 'cancelled'];

/** Money a shop paid back (a return): when, how much in cents of the order's currency, and for what. */
export type Refund = {at: string; amount: number; what?: string};

/**
 * A purchase you sent back: when you said so, and the return parcel's number and Track link if you gave one, with where
 * that parcel is (`stage`) and its own scans, kept apart from those of the parcel that came to you.
 */
export type Returned = {
  at: string;
  trackingNumber?: string;
  carrier?: string;
  trackingUrl?: string;
  stage?: Stage;
  scans?: Step[];
  scansRead?: Partial<Record<ScanSource, string>>;
};

/** What was paid back for an order, in cents of its currency. */
export const refundedOf = (order: Pick<Order, 'refunds'>): number =>
  (order.refunds ?? []).reduce((sum, refund) => sum + refund.amount, 0);

/** One step of an order's timeline, in English. */
export type ScanSource = 'extension' | '17track' | 'mail' | 'text';

/** A step of an order's timeline; a carrier scan also says where it came from (a Track page or 17TRACK). */
export type Step = {at: string; label: string; detail?: string; from?: ScanSource};

export type Order = {
  /** `vinted:<conversation id>` or `leboncoin:<purchase id>`. */
  key: string;
  site: Site;
  side?: Side;
  title: string;
  /** The items of an order that holds several: a resale can pair with any of them. */
  items?: Item[];
  photo?: string;
  /** In cents. */
  price?: number;
  currency?: string;
  /** The price in euro cents, for a price in another currency: at the European Central Bank's rate of the order's day. */
  euros?: number;
  /** Leboncoin: the ad and the other person's ids, which tie the order to its conversation. */
  itemId?: string;
  personId?: string;
  /** Leboncoin: the order's conversation, found when it is served (store.ts). */
  conversationUrl?: string;
  /** The buyer for a sale, the seller for a purchase. */
  person?: string;
  createdAt?: string;
  updatedAt?: string;
  stage?: Stage;
  carrier?: string;
  trackingNumber?: string;
  /** The carrier's own tracking page for this parcel. */
  trackingUrl?: string;
  /** The number is one you gave (store.ts, setNumber): what the order said before, to put back if you take it away. */
  numberByYou?: {stage?: Stage; carrier?: string; trackingUrl?: string};
  timeline: Step[];
  /** The carrier's own scans, from its Track page (carriers.ts): shown in the timeline (src/Orders.tsx, stepsOf). */
  scans?: Step[];
  /** Where the latest scans came from: the carrier's Track page copied by the extension, or 17TRACK (track17.ts). */
  scansFrom?: ScanSource;
  /** When they were read. */
  scansReadAt?: string;
  /** When each source was last read (the scans hold both, each step saying its own). */
  scansRead?: Partial<Record<ScanSource, string>>;
  /** The Track page of the carrier that has the parcel now, read by the extension: Track ↗ goes there. */
  trackPage?: string;
  /** When the carrier plans to deliver (La Poste's Track page gives a time window), or the shop (Fnac). */
  expected?: Expected;
  /** The number the parcel takes for its last stretch, once its first carrier hands it on (eBay's Orange Connex). */
  lastMile?: LastMile;
  /** More parcels follow the one it has the number of: that one's delivery is not the order's. */
  partSent?: boolean;
  /** The numbers of its parcels before the one it has the number of (an order sent in parts): their news is past. */
  earlierParcels?: string[];
  /** The code to collect it with, from the carrier's mail or text, while it waits at a pick-up point. */
  pickupCode?: string;
  /** What the shop paid back (a refund mail): taken off the totals; all of it ends the order as cancelled. */
  refunds?: Refund[];
  /** You sent it back (POST /api/orders {key, returned}): it stays among the open orders until it is refunded. */
  returned?: Returned;
  url?: string;
  /** The shop's own name, for an order from a shop Colisée has no site for. */
  shop?: string;
  /**
   * The order number the shop prints in its mails, when its site keys the order by another id (Fnac's short number,
   * a PrestaShop reference): a mail's order under that number joins this one.
   */
  reference?: string;
  /** A purchase whose tracking you follow on 17TRACK (served, not stored). */
  followed?: boolean;
  /** An order you chose to leave out (bought for someone else): not in the totals or flips (served). */
  ignored?: boolean;
  /** An order you marked done yourself: the stage it stands at without your mark, for "Not done" (served). */
  markedDone?: Stage;
  /** A sale you marked in person in the Ads tab: the ads it marks, so "Not sold" can take it back. */
  adKeys?: string[];
  /**
   * A sale's pairs you answered (`flipsOf` in src/items.ts): each purchase's key, and whether it is the same item
   * (served).
   */
  pairs?: Record<string, boolean>;
  /** The pick-up point the parcel goes to (where a purchase waits for you). */
  point?: PickupPoint;
  /**
   * A sale's shipping label, to print or show at the drop-off point: Leboncoin's voucher, or Vinted's PDF (a link that
   * works for 7 days, read again while the sale waits to be sent).
   */
  labelUrl?: string;
};

/** How fresh each site's orders and ads are, and the sites whose pages Colisée no longer reads (store.ts). */
export type ReadStatus = {
  readAt: Record<string, string>;
  missed: Record<string, {at: string; page: string}>;
  /** What your Vinted and Leboncoin wallets hold, by site (wallets.ts). */
  wallets?: Record<string, Wallet>;
};

/** A pick-up point: its name, address, place on a map, and opening hours in English ("Tue–Fri 10:00–12:30"). */
export type PickupPoint = {name?: string; address?: string; lat?: number; lng?: number; hours?: string[]};

/** What one saved page says about one order. */
export type Fact = Partial<Omit<Order, 'key' | 'site' | 'timeline'>> & {
  site: Site;
  /** Vinted: the conversation. Leboncoin: the purchase. */
  id?: string;
  /** Vinted's order number: its order and shipment pages name it, not the conversation. */
  orderId?: string;
  /** Vinted's shipment number: its label call names only that, and its shipment call ties it to the order number. */
  shipmentId?: string;
  timeline?: Step[];
  /**
   * A mail's fact: it only fills in what its order does not have yet (the site's own pages tell it better), while its
   * steps add up and its stage still moves forward.
   */
  fill?: boolean;
  /**
   * A name for an order this page lists without its items (a shop's order list): it stands in until a page that names
   * them is read, and never replaces their name.
   */
  untitled?: string;
  /**
   * A mail's own id for its order, used only when it ties to none Colisée keeps (a Leboncoin sale older than what the
   * site still shows): the mail then stands for the order.
   */
  orNew?: string;
  /** Leboncoin: a conversation, which is no order but ties to one by its ad and the other person (no `id`). */
  conversation?: Conversation;
};

/** A Leboncoin conversation: its id, its ad, and the other person. */
export type Conversation = {id: string; itemId?: string; title?: string; personId?: string; person?: string};

/** The keys a Leboncoin order and its conversation share: ad and person ids, or ad title and person name. */
export const conversationKeys = (match: {itemId?: string; personId?: string; title?: string; person?: string}) => [
  ...(match.itemId && match.personId ? [`item:${match.itemId}:${match.personId}`] : []),
  ...(match.title && match.person
    ? [`title:${match.title.trim().toLowerCase()}|${match.person.trim().toLowerCase()}`]
    : []),
];

/** The step of a sale whose shipping label or drop-off code is there: you confirmed it, it waits to be sent. */
export const CODE_READY = 'Shipping label ready';

/** How a parcel goes, where Fnac names no carrier: it never replaces a carrier known from elsewhere. */
const KIND_OF_POST = /^(tracked|registered) post$/i;

/** Fields that only tie facts together, or merge their own way. */
const LINKS = [
  'key',
  'id',
  'orderId',
  'shipmentId',
  'timeline',
  'stage',
  'conversation',
  'untitled',
  'fill',
  'partSent',
];

/** What an order says of its parcel: the next parcel of an order sent in parts takes their place. */
const PARCEL = ['carrier', 'trackingNumber', 'trackingUrl'];

/**
 * A time as UTC ("2026-12-09T22:13:00.000Z"), whatever form a page gave it in ("+01:00", "Z", a day alone; one with no
 * zone counts as UTC), so that times compare and match as text. One that does not read stays as it is.
 */
export const isoOf = (at: string): string => {
  const time = Date.parse(/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(at) ? `${at}Z` : at);

  return Number.isNaN(time) ? at : new Date(time).toISOString();
};

export const mergeTimelines = (one: Step[], other: Step[]): Step[] => {
  const steps = new Map(
    [...one, ...other].map(step => ({...step, at: isoOf(step.at)})).map(step => [`${step.at} ${step.label}`, step]),
  );

  return [...steps.values()].sort((first, second) => first.at.localeCompare(second.at));
};

/**
 * The key a fact's order is kept under. Vinted's order and shipment pages name the order, not the conversation:
 * `conversationOf` (order number to conversation) ties them, and an order not tied yet waits under `order-<number>`.
 */
export function keyOf(fact: Fact, conversationOf: Map<string, string>): string | undefined {
  const id = fact.id ?? (fact.orderId && (conversationOf.get(fact.orderId) ?? `order-${fact.orderId}`));

  return id ? `${fact.site}:${id}` : undefined;
}

/**
 * A fact laid over what was known of its order: a later page wins over an earlier one, a fact that leaves something out
 * keeps what an earlier page said, the stage only moves forward, and the order date is the earliest any page gives (Vinted
 * re-dated its old orders to 1 Nov 2025).
 */
export function applyFact(order: Order | undefined, key: string, fact: Fact): Order {
  const next: Order = order ? {...order, key} : {key, site: fact.site, title: '', timeline: []};
  const isNextParcel = Boolean(
    order?.partSent && fact.trackingNumber && order.trackingNumber && fact.trackingNumber !== order.trackingNumber,
  );
  if (isNextParcel) {
    next.earlierParcels = [...new Set([...(order?.earlierParcels ?? []), order?.trackingNumber ?? ''])];
    for (const field of [...PARCEL, 'trackPage', 'lastMile', 'partSent']) delete (next as Json)[field];
  }
  if (fact.partSent && (!next.trackingNumber || next.trackingNumber === fact.trackingNumber)) next.partSent = true;
  for (const [field, value] of Object.entries(fact)) {
    if (LINKS.includes(field) || 'refunds' === field || undefined === value || null === value || '' === value) continue;
    // The number you gave goes with its carrier and Track link, until the site gives a number of its own.
    if (order?.numberByYou && !fact.trackingNumber && ('carrier' === field || 'trackingUrl' === field)) continue;
    const had = isNextParcel && PARCEL.includes(field) ? undefined : (order as Json | undefined)?.[field];
    const isVague = 'carrier' === field && KIND_OF_POST.test(String(value));
    if ((fact.fill || isVague) && undefined !== had && null !== had && '' !== had) continue;
    if ('expected' === field && fact.expected?.estimate && order?.expected && !order.expected.estimate) continue;
    (next as Json)[field] = value;
  }
  if (next.numberByYou && fact.trackingNumber && !fact.fill) {
    delete next.numberByYou;
    if (!fact.trackingUrl && fact.trackingNumber !== order?.trackingNumber) delete next.trackingUrl;
  }
  if (fact.untitled && !next.title) next.title = fact.untitled;
  // Refunds add up (one per item sent back), each told once: the same amount within a day is the same refund.
  if (fact.refunds?.length) {
    const kept = next.refunds ?? [];
    const isKept = (refund: Refund) =>
      kept.some(
        one => one.amount === refund.amount && Math.abs(Date.parse(one.at) - Date.parse(refund.at)) < 24 * 60 * 60_000,
      );
    next.refunds = [...kept, ...fact.refunds.filter(refund => !isKept(refund))];
  }
  // A page that names the items with no prices (a list) keeps the name a page with their prices chose.
  const priced = (items: Item[] | undefined) => items?.some(item => undefined !== item.price);
  if (order && fact.items && priced(order.items) && !priced(fact.items)) {
    next.title = order.title;
    next.items = order.items;
  }
  // A step the order already has is not told twice: from a mail, the same step a few hours apart; from any page, the
  // same step within minutes (a mail told it first) or the same day where one of the two gives only the day. (A parcel
  // can reach two depots within hours.)
  // A day alone is written at midnight, or at noon UTC (eBay).
  const dayOnly = (at: string) => /T(00|12):00:00\.000Z$/.test(isoOf(at));
  const told = (step: Step) =>
    next.timeline.some(kept => {
      if (kept.label !== step.label || kept.detail !== step.detail) return false;
      const apart = Math.abs(Date.parse(isoOf(kept.at)) - Date.parse(isoOf(step.at)));

      return apart < (dayOnly(kept.at) || dayOnly(step.at) ? 24 * 60 : fact.fill ? 6 * 60 : 5) * 60_000;
    });
  const steps = fact.timeline?.filter(step => !told(step));
  if (steps) next.timeline = mergeTimelines(next.timeline, steps);
  if (fact.stage && (!next.stage || STAGES.indexOf(next.stage) < STAGES.indexOf(fact.stage))) next.stage = fact.stage;
  // All of it paid back: the order is over, cancelled.
  if (next.refunds?.length && undefined !== next.price && next.price <= refundedOf(next)) next.stage = 'cancelled';
  const first = [order?.createdAt, fact.createdAt, next.timeline[0]?.at]
    .filter((at): at is string => Boolean(at))
    .map(isoOf)
    .sort()[0];
  if (first) next.createdAt = first;
  if (next.updatedAt) next.updatedAt = isoOf(next.updatedAt);

  return next;
}

/** Orders worth showing (they have a title), most recent first. */
export function listOrders(orders: Iterable<Order>): Order[] {
  const latest = (order: Order) => order.updatedAt ?? order.createdAt ?? '';

  return [...orders].filter(order => order.title).sort((one, other) => latest(other).localeCompare(latest(one)));
}

/** The Vinted shipment numbers some of these facts tie to their order number (the shipment calls). */
export function shipmentTiesOf(facts: Fact[]): Map<string, string> {
  const tied = new Map<string, string>();
  for (const fact of facts) if (fact.shipmentId && fact.orderId) tied.set(fact.shipmentId, fact.orderId);

  return tied;
}

/** Facts that name only a Vinted shipment (a label) given the order number it belongs to; untied ones stay as they are. */
export const withShipmentOrders = (facts: Fact[], orderOf: Map<string, string>): Fact[] =>
  facts.map(fact =>
    fact.shipmentId && !fact.id && !fact.orderId && orderOf.has(fact.shipmentId)
      ? {...fact, orderId: orderOf.get(fact.shipmentId)}
      : fact,
  );

/** The Vinted order numbers some of these facts tie to their conversation. */
export function tiesOf(facts: Fact[]): Map<string, string> {
  const tied = new Map<string, string>();
  for (const fact of facts) if (fact.id && fact.orderId) tied.set(fact.orderId, fact.id);

  return tied;
}

/**
 * What a page's facts touch: each fact with the key of its order, the orders saved under a Vinted order number that now
 * move to their conversation, and so every stored order to read first.
 */
export type FactPlan = {keyed: {fact: Fact; key: string}[]; moves: {from: string; to: string}[]; keys: string[]};

export function planFacts(facts: Fact[], conversationOf: Map<string, string>): FactPlan {
  const keyed = facts.flatMap(fact => {
    const key = keyOf(fact, conversationOf);

    return key ? [{fact, key}] : [];
  });
  const moves = [
    ...[...tiesOf(facts)].map(([orderId, conversation]) => ({
      from: `vinted:order-${orderId}`,
      to: `vinted:${conversation}`,
    })),
    // An order a mail saved under the number the shop prints joins its order once the site's page names that number.
    ...keyed.flatMap(({fact, key}) =>
      fact.reference && `${fact.site}:${fact.reference}` !== key
        ? [{from: `${fact.site}:${fact.reference}`, to: key}]
        : [],
    ),
  ];
  const keys = [...new Set([...keyed.map(entry => entry.key), ...moves.map(move => move.from)])];

  return {keyed, moves, keys};
}

/**
 * Lays a page's facts over the stored orders, in place: an order saved under its Vinted order number before its
 * conversation was known moves to the conversation, then each fact goes over its order. Gives the orders it changed,
 * the ones it added (Colisée did not have them), and the keys it moved orders away from.
 */
export function layFacts(
  orders: Map<string, Order>,
  {keyed, moves}: FactPlan,
): {changed: Set<string>; added: string[]; moved: string[]} {
  const moved: string[] = [];
  for (const {from, to} of moves) {
    const early = orders.get(from);
    if (!early) continue;
    const later = orders.get(to);
    orders.set(to, later ? applyFact(early, to, {...later}) : {...early, key: to});
    orders.delete(from);
    moved.push(from);
  }
  const existed = new Set(orders.keys());
  const changed = new Set<string>();
  for (const {fact, key} of keyed) {
    orders.set(key, applyFact(orders.get(key), key, fact));
    changed.add(key);
  }
  for (const {to} of moves) if (orders.has(to)) changed.add(to);

  return {changed, added: [...changed].filter(key => !existed.has(key)), moved};
}

/** One order per key, from facts in the order they were saved: the merge the server runs, over an empty store. */
export function mergeFacts(saved: Fact[]): Order[] {
  const facts = withShipmentOrders(saved, shipmentTiesOf(saved));
  const orders = new Map<string, Order>();
  layFacts(orders, planFacts(facts, tiesOf(facts)));

  return listOrders(orders.values());
}
