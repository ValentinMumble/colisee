// Turns what the extension saved from Vinted, Leboncoin and eBay (the shops' readers are in shops.ts, and readers.ts
// says which reader reads which page) into one list of orders, in English whatever the site's language. Pure: no DOM,
// no Node, so the dev server and the app can both use it.

import {decodeEntities} from './entities.js';
import {cents, isObject, moneyOf, ONE_DAY, type Json} from './parse.js';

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

/** A carrier's planned delivery: its day ("2026-12-12") and window ("10:00" to "14:00"), in Paris time. */
export type Expected = {day: string; from?: string; to?: string};

/** The carrier and number a parcel is handed to for its last stretch, with that number's Track page when known. */
export type LastMile = {carrier: string; number: string; url?: string};

export type Stage = 'ongoing' | 'paid' | 'shipped' | 'pickup' | 'delivered' | 'done' | 'cancelled';

/** The stages in the order a parcel goes through them. An order never moves back, except to be cancelled. */
export const STAGES: Stage[] = ['ongoing', 'paid', 'shipped', 'pickup', 'delivered', 'done', 'cancelled'];

/** One step of an order's timeline, in English. */
export type ScanSource = 'extension' | '17track';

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
  /** The day the carrier plans to deliver, with its time window when it gives one (La Poste's Track page). */
  expected?: Expected;
  /** The number the parcel takes for its last stretch, once its first carrier hands it on (eBay's Orange Connex). */
  lastMile?: LastMile;
  url?: string;
  /** The shop's own name, for an order from a shop Colisée has no site for. */
  shop?: string;
  /** A purchase whose tracking you follow on 17TRACK (served, not stored). */
  followed?: boolean;
  /** An order you chose to leave out (bought for someone else): not in the totals, flips or To do (served). */
  ignored?: boolean;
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
export type ReadStatus = {readAt: Record<string, string>; missed: Record<string, {at: string; page: string}>};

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
   * A name for an order this page lists without its items (a shop's order list): it stands in until a page that names
   * them is read, and never replaces their name.
   */
  untitled?: string;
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

const plainText = (html: unknown): string | undefined => {
  if ('string' !== typeof html) return undefined;
  const text = html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return text || undefined;
};

/** A site's code for something, spelled out: "ready_to_be_shipped" as "Ready to be shipped". */
const spelledOut = (code: string): string => {
  const words = code.replace(/[_-]+/g, ' ').trim();

  return words.charAt(0).toUpperCase() + words.slice(1);
};

const FRENCH_MONTHS: Record<string, string> = {
  janv: 'Jan',
  févr: 'Feb',
  mars: 'Mar',
  avr: 'Apr',
  mai: 'May',
  juin: 'Jun',
  juil: 'Jul',
  août: 'Aug',
  sept: 'Sep',
  oct: 'Oct',
  nov: 'Nov',
  déc: 'Dec',
};
const FRENCH_DAY = /(\d{1,2})\s+(janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc)/gi;

/** The days a French text names, in English: "11 déc." as "11 Dec". */
const englishDays = (text: string): string[] =>
  [...text.matchAll(FRENCH_DAY)].map(match => `${match[1]} ${FRENCH_MONTHS[match[2].toLowerCase()]}`);

type VintedEvent = {label: string; stage?: Stage};

/** Vinted's timeline events, by group and type, in English, with where each puts the order. */
const VINTED_EVENTS: Record<string, VintedEvent> = {
  'sale.success': {label: 'Paid', stage: 'paid'},
  'shipment.label_processing': {label: 'Label processing', stage: 'paid'},
  'shipment.label_success': {label: 'Shipping label ready', stage: 'paid'},
  'shipment.shipment_completed': {label: 'Sent', stage: 'shipped'},
  'shipment.shipped_tracked': {label: 'On its way', stage: 'shipped'},
  'shipment.held_at_post_office': {label: 'At the pick-up point', stage: 'pickup'},
  'delivery.delivery_completed': {label: 'Delivered', stage: 'delivered'},
  'completion.completed': {label: 'Finished', stage: 'done'},
  'feedback.buyer_feedback_left': {label: 'Buyer left a review'},
  'feedback.seller_feedback_left': {label: 'Seller left a review'},
  'feedback.system_feedback_left': {label: 'Automatic review'},
};

/** Where an event Vinted has not shown yet puts the order, from its group. */
const VINTED_GROUPS: Record<string, Stage> = {
  sale: 'paid',
  shipment: 'shipped',
  delivery: 'delivered',
  completion: 'done',
};

const vintedEventOf = (message: Json): VintedEvent => {
  const {event_group: group = '', event_type: type = ''} = message.data ?? {};
  const known = VINTED_EVENTS[`${group}.${type}`];
  if (known) return known;
  if (/cancel|refund/.test(`${group} ${type}`)) return {label: 'Cancelled', stage: 'cancelled'};
  // A label is made before the parcel leaves: still yours to send.
  if (/label/.test(type)) return {label: spelledOut(type), stage: 'paid'};

  return {label: spelledOut(type || group || 'update'), stage: VINTED_GROUPS[group]};
};

/** The one thing worth keeping from Vinted's French notes: the date to send by, or when the parcel should arrive. */
const vintedDetailOf = (message: Json): string | undefined => {
  const entity = message.data?.entity ?? {};
  const text = `${entity.title ?? ''} ${plainText(entity.subtitle ?? entity.body) ?? ''}`;
  if ('label_success' === message.data?.event_type) {
    const [day] = englishDays(text);

    return day && `Send by ${day}`;
  }
  const estimate = text.search(/livraison estimée/i);
  if (0 <= estimate) {
    const [from, to] = englishDays(text.slice(estimate));
    if (from) return to ? `Expected ${from} to ${to}` : `Expected ${from}`;
  }

  return undefined;
};

const vintedUrl = (conversationId: string) => `https://www.vinted.fr/inbox/${conversationId}`;

/** The inbox: one line per order, with its item and the other person, but not where it is. */
export const readVintedInbox = (body: Json): Fact[] =>
  (body.conversations ?? [])
    .filter((conversation: Json) => 'order' === conversation.conversation_type)
    .map((conversation: Json): Fact => {
      const item = conversation.data?.inventory_items?.[0];
      const photo = item?.photos?.[0];

      return {
        site: 'vinted',
        id: conversation.id,
        title: item?.title,
        photo: photo?.thumbnails?.find((thumbnail: Json) => thumbnail.width >= 150)?.url ?? photo?.url,
        person: conversation.opposite_users?.[0]?.data?.login_name,
        // The item ties the order to its ad in the Ads tab, which then counts it as sold.
        itemId: item?.id ? String(item.id) : undefined,
        createdAt: conversation.created_at,
        updatedAt: conversation.last_message?.created_at,
        url: vintedUrl(conversation.id),
      };
    });

/** One conversation: its status messages are the order's timeline (sold, sent, delivered, finished). */
export const readVintedConversation = (body: Json): Fact[] => {
  if ('order' !== body.conversation_type) return [];
  const events = (body.messages ?? [])
    .filter((message: Json) => ['status_message', 'action_message'].includes(message.data?.entity_type))
    .sort((one: Json, other: Json) => String(one.created_at).localeCompare(String(other.created_at)));
  const timeline: Step[] = events.map((message: Json) => ({
    at: message.created_at,
    label: vintedEventOf(message).label,
    detail: vintedDetailOf(message),
  }));
  const stage = events
    .map((message: Json) => vintedEventOf(message).stage)
    .filter(Boolean)
    .pop();

  return [
    {
      site: 'vinted',
      id: body.id,
      orderId: body.data?.order_id ?? body.data?.escrow_order_id,
      person: body.opposite_users?.[0]?.data?.login_name,
      createdAt: body.created_at,
      updatedAt: timeline.at(-1)?.at,
      stage,
      timeline,
      url: vintedUrl(body.id),
    },
  ];
};

/** The order's own state, where it says one. */
const VINTED_ORDER_STAGES: Record<string, Stage> = {
  ready_to_be_shipped: 'paid',
  shipped: 'shipped',
  completed: 'done',
};

/** The order itself: which side you are on, the price and the item. */
export const readVintedOrder = (body: Json): Fact[] => {
  const order = body.escrow_order;
  if (!isObject(order)) return [];
  const side: Side | undefined =
    'seller' === order.current_user_side ? 'sale' : 'buyer' === order.current_user_side ? 'purchase' : undefined;
  const person = 'sale' === side ? order.buyer?.login : order.seller?.login;
  const price = order.total_price ?? order.payment_data?.items_price?.price;

  return [
    {
      site: 'vinted',
      id: order.conversation_id,
      orderId: String(order.id),
      side,
      title: order.title ?? order.items?.[0]?.title,
      photo: order.items?.[0]?.photo_url ?? undefined,
      itemId: order.items?.[0]?.item_id ? String(order.items[0].item_id) : undefined,
      price: cents(price?.amount),
      currency: price?.currency_code,
      person,
      createdAt: order.created_at,
      stage: VINTED_ORDER_STAGES[order.status],
    },
  ];
};

/** The shipment: the carrier, and the pick-up point the parcel goes to; its status is a bare number. */
export const readVintedShipment = (url: URL, body: Json): Fact[] => {
  const orderId = url.pathname.match(/escrow_orders\/(\d+)\/shipment$/)?.[1];
  if (!orderId || !body.carrier?.name) return [];
  const point =
    'string' === typeof body.pickup_point_name || 'string' === typeof body.pickup_point_address
      ? {name: body.pickup_point_name ?? undefined, address: body.pickup_point_address ?? undefined}
      : undefined;

  const shipmentId = 'number' === typeof body.id || 'string' === typeof body.id ? String(body.id) : undefined;

  return [{site: 'vinted', orderId, shipmentId, carrier: body.carrier.name, point}];
};

/**
 * Vinted's shipping label for a sale (`/shipments/<n>/label_url`, which its page loads when you open a sale to send): a
 * link to the PDF that works for 7 days. It names only the shipment, which its shipment call ties to the order.
 */
export const readVintedLabel = (url: URL, body: Json): Fact[] => {
  const shipmentId = url.pathname.match(/\/shipments\/(\d+)\/label_url$/)?.[1];
  const labelUrl =
    'string' === typeof body.label_url && body.label_url.startsWith('https://') ? body.label_url : undefined;

  return shipmentId && labelUrl ? [{site: 'vinted', shipmentId, labelUrl}] : [];
};

/** French weekday abbreviations ("Mar. - Ven.", "Sam.") in English ("Tue–Fri", "Sat"). */
const WEEKDAYS: Record<string, string> = {
  lun: 'Mon',
  mar: 'Tue',
  mer: 'Wed',
  jeu: 'Thu',
  ven: 'Fri',
  sam: 'Sat',
  dim: 'Sun',
};
const englishWeekdays = (days: string): string =>
  days
    .replace(/\b(lun|mar|mer|jeu|ven|sam|dim)\.?/gi, (_, name: string) => WEEKDAYS[name.toLowerCase()])
    .replace(/\s*-\s*/g, '–');

/** Vinted's parcel events (its tracking window), in English, with where each puts the order. */
const VINTED_JOURNEY: Record<string, {label: string; stage?: Stage}> = {
  shipment_created: {label: 'Tracking number created'},
  shipped: {label: 'Handed to the carrier', stage: 'shipped'},
  in_transit: {label: 'In transit', stage: 'shipped'},
  out_for_delivery: {label: 'Out for delivery', stage: 'shipped'},
  // "Ton colis est en cours de livraison": on its way to you or your pick-up point, not there yet.
  in_delivery: {label: 'Out for delivery', stage: 'shipped'},
  delivered: {label: 'Delivered', stage: 'delivered'},
};

const vintedJourneyOf = (status: string): {label: string; stage?: Stage} => {
  const known = VINTED_JOURNEY[status];
  if (known) return known;
  if (/pick.?up|relay|point|locker|available/.test(status)) return {label: 'At the pick-up point', stage: 'pickup'};
  // Delivered as a word of its own ("delivered_to_buyer"), never "in_delivery" or "delivery_failed".
  if (/(^|_)delivered($|_)|collected|received/.test(status)) return {label: 'Delivered', stage: 'delivered'};
  if (/return/.test(status)) return {label: spelledOut(status)};
  if (/transit|ship|sent|sorting|hub/.test(status)) return {label: spelledOut(status), stage: 'shipped'};

  return {label: spelledOut(status)};
};

/**
 * An order's tracking window (`/transactions/<order>/shipment/journey_summary`), which Vinted loads only when you click
 * "informations de suivi": the tracking number and link, and the parcel's events.
 */
export const readVintedJourney = (url: URL, body: Json): Fact[] => {
  const orderId = url.pathname.match(/transactions\/(\d+)\/shipment\/journey_summary$/)?.[1];
  const journey = body.journey_summary;
  if (!orderId || !isObject(journey)) return [];
  const carrier = journey.current_carrier ?? journey.carriers?.[0] ?? {};
  const events: Json[] = Array.isArray(journey.details) ? journey.details : [];
  const timeline = events
    .filter(event => event.status && !Number.isNaN(Date.parse(event.timestamp)))
    .map(event => ({at: new Date(event.timestamp).toISOString(), label: vintedJourneyOf(String(event.status)).label}));
  const stages = [journey.status, ...events.map(event => event.status)]
    .filter(Boolean)
    .map(status => vintedJourneyOf(String(status)).stage)
    .filter((stage): stage is Stage => Boolean(stage));
  const stage = stages.sort((one, other) => STAGES.indexOf(other) - STAGES.indexOf(one))[0];

  return [
    {
      site: 'vinted',
      orderId,
      trackingNumber: carrier.tracking_code && String(carrier.tracking_code),
      trackingUrl: carrier.tracking_url,
      stage,
      timeline,
    },
  ];
};

/** Leboncoin's steps, as its transactions list names them. Other values show as they come. */
const LEBONCOIN_STAGES: Record<string, Stage> = {
  ongoing: 'ongoing',
  done: 'done',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  paid: 'paid',
  accepted: 'paid',
  pending: 'paid',
  shipped: 'shipped',
  sent: 'shipped',
  delivered: 'delivered',
};

/** Your purchases (`user_kind=buyer`) or sales (`user_kind=seller`), 25 at a time. */
export const readLeboncoinTransactions = (url: URL, body: unknown): Fact[] => {
  if (!Array.isArray(body)) return [];
  const side: Side = 'seller' === url.searchParams.get('user_kind') ? 'sale' : 'purchase';

  return body
    .filter(row => isObject(row) && row.id?.purchase_id)
    .map((row): Fact => ({
      site: 'leboncoin',
      id: String(row.id.purchase_id),
      side,
      title: row.item?.title,
      photo: row.item?.thumbnail_url,
      price: row.price ?? row.item?.price,
      currency: 'EUR',
      person: row.user_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      stage: LEBONCOIN_STAGES[row.step],
      timeline: LEBONCOIN_STAGES[row.step] ? undefined : [{at: row.updated_at, label: spelledOut(String(row.step))}],
      url: leboncoinOrderUrl(row.id.purchase_id),
    }));
};

const leboncoinOrderUrl = (purchaseId: unknown) => `https://www.leboncoin.fr/compte/part/transaction/${purchaseId}`;

/** Where Leboncoin's parcel events put the order, in English. Unknown events are matched by their words. */
const LEBONCOIN_PARCEL: Record<string, {label: string; stage: Stage}> = {
  shipped_by_sender: {label: 'Handed to the carrier', stage: 'shipped'},
  in_transit: {label: 'On its way', stage: 'shipped'},
  // "En cours de livraison": with the carrier's driver, on its way to the buyer or the pick-up point.
  managed_by_delivery_person: {label: 'Out for delivery', stage: 'shipped'},
  delivered: {label: 'Delivered', stage: 'delivered'},
};

const leboncoinParcelOf = (event: string): {label: string; stage?: Stage} => {
  const known = LEBONCOIN_PARCEL[event];
  if (known) return known;
  if (/pick.?up|relay|available|point/.test(event)) return {label: 'At the pick-up point', stage: 'pickup'};
  // Delivered as a word of its own, never a parcel with its delivery person or a delivery that failed.
  if (/(^|_)delivered($|_)|picked|collected|received/.test(event)) return {label: 'Delivered', stage: 'delivered'};
  if (/transit|ship|sent|carrier/.test(event)) return {label: 'On its way', stage: 'shipped'};

  return {label: spelledOut(event)};
};

/**
 * One transaction's page (`/pages/transactions/<purchase id>`, loaded when you open it): the carrier, its tracking
 * number and link, the parcel's last event, and the ad and person ids that tie it to its conversation.
 */
export const readLeboncoinTransaction = (body: Json): Fact[] => {
  if (!body.id) return [];
  const shipping = isObject(body[body.delivery_method]) ? body[body.delivery_method] : {};
  const label = shipping.label_information ?? {};
  const where = shipping.pickup_address;
  const point: PickupPoint | undefined = isObject(where)
    ? {
        name: 'string' === typeof shipping.pickup_name ? shipping.pickup_name : undefined,
        address: [where.street, [where.zipcode, where.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
        lat: shipping.pickup_coordinates?.latitude,
        lng: shipping.pickup_coordinates?.longitude,
        hours: Array.isArray(shipping.pickup_opening_schedule)
          ? shipping.pickup_opening_schedule.flatMap((entry: Json) =>
              'string' === typeof entry.days && 'string' === typeof entry.hours
                ? [`${englishWeekdays(entry.days)} ${entry.hours.replace(/ à /g, '–').replace(/ et /g, ', ')}`]
                : [],
            )
          : undefined,
      }
    : undefined;
  const event = body.parcel?.last_event_status;
  const parcel = event ? leboncoinParcelOf(String(event)) : undefined;
  const at = body.parcel?.last_event_occurred_at ?? body.updated_at;

  return [
    {
      site: 'leboncoin',
      id: String(body.id),
      side: body.is_seller ? 'sale' : 'purchase',
      title: body.item?.title,
      photo: body.item?.thumb_url,
      price: body.item?.prices?.total ?? body.item?.prices?.final,
      currency: 'EUR',
      person: body.partner?.name,
      personId: body.partner?.id,
      itemId: body.item?.id && String(body.item.id),
      updatedAt: body.updated_at,
      stage: parcel?.stage,
      carrier: body.delivery_method_label,
      trackingNumber: label.reference && String(label.reference),
      trackingUrl: label.tracking_url,
      point,
      labelUrl: body.is_seller && 'string' === typeof label.voucher_url ? label.voucher_url : undefined,
      timeline: parcel && at ? [{at: String(at).replace(/\.(\d{3})\d+Z$/, '.$1Z'), label: parcel.label}] : undefined,
      url: leboncoinOrderUrl(body.id),
    },
  ];
};

/** Your conversations (the list, 50 at a time, or one opened): each ties to an order by its ad and the other person. */
export const readLeboncoinConversations = (body: Json): Fact[] => {
  const conversations: Json[] = Array.isArray(body.conversations)
    ? body.conversations
    : body.conversation_id
      ? [body]
      : [];

  return conversations
    .filter(conversation => conversation.conversation_id)
    .map(conversation => ({
      site: 'leboncoin',
      conversation: {
        id: String(conversation.conversation_id),
        itemId: conversation.item?.id && String(conversation.item.id),
        title: conversation.item?.subject,
        personId: conversation.partners?.[0]?.id,
        person: conversation.partners?.[0]?.name,
      },
    }));
};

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

/** Fields that only tie facts together, or merge their own way. */
const LINKS = ['key', 'id', 'orderId', 'shipmentId', 'timeline', 'stage', 'conversation', 'untitled'];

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
  for (const [field, value] of Object.entries(fact)) {
    if (LINKS.includes(field) || undefined === value || null === value || '' === value) continue;
    (next as Json)[field] = value;
  }
  if (fact.untitled && !next.title) next.title = fact.untitled;
  // A page that names the items with no prices (a list) keeps the name a page with their prices chose.
  const priced = (items: Item[] | undefined) => items?.some(item => undefined !== item.price);
  if (order && fact.items && priced(order.items) && !priced(fact.items)) {
    next.title = order.title;
    next.items = order.items;
  }
  if (fact.timeline) next.timeline = mergeTimelines(next.timeline, fact.timeline);
  if (fact.stage && (!next.stage || STAGES.indexOf(next.stage) < STAGES.indexOf(fact.stage))) next.stage = fact.stage;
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
  const moves = [...tiesOf(facts)].map(([orderId, conversation]) => ({
    from: `vinted:order-${orderId}`,
    to: `vinted:${conversation}`,
  }));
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
