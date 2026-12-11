// Vinted's readers: the inbox, a conversation, the order, its shipment, its label and its tracking window.

import {STAGES, type Fact, type Side, type Stage, type Step} from '../orders.js';
import {cents, isObject, type Json} from '../parse.js';
import {englishDays, spelledOut} from './common.js';

const plainText = (html: unknown): string | undefined => {
  if ('string' !== typeof html) return undefined;
  const text = html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return text || undefined;
};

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
