// Leboncoin's readers: your transactions, one transaction's page, and your conversations.

import type {Fact, PickupPoint, Side, Stage} from '../orders.js';
import {isObject, type Json} from '../parse.js';
import {spelledOut} from './common.js';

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

const leboncoinParcelOf = (event: string): {label: string; stage?: Stage} | undefined => {
  // Leboncoin's word for a parcel with no news (before it is sent, on cancelled orders): no step.
  if ('unexpected' === event) return undefined;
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
      // The page's step "Attente d'envoi du colis": paid, the seller has not sent it yet.
      stage: parcel?.stage ?? (/attente d.envoi/i.test(String(body.step?.label ?? '')) ? 'paid' : undefined),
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
