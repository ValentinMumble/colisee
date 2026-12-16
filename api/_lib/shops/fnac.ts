// Fnac's reader.

import {named, type Expected, type Fact, type Stage, type Step} from '../orders.js';
import {cents, type Json} from '../parse.js';
import {parisTime, purchase, stageOf} from './common.js';

/** Fnac's statuses (an order's, a parcel's) as stages; one not listed is read from its words. */
const FNAC_STAGES: Record<string, Stage> = {
  ORDER_RECEIVED: 'paid',
  SHIPPED: 'shipped',
  DELIVERED: 'delivered',
  RECEIVED_BY_CUSTOMER: 'delivered',
  COLLECTED_IN_STORE: 'delivered',
  ORDER_COLLECTED_IN_STORE: 'delivered',
  COLLECTED_IN_DELIVERY_POINT: 'delivered',
  CANCELLED: 'cancelled',
  REFUNDED: 'cancelled',
  ORDER_REFUNDED: 'cancelled',
  TOTALLY_PROCESSED_IN_RETURN_INCIDENT: 'cancelled',
};

/** How far each stage goes, to find an order's least advanced parcel. */
const REACH: Stage[] = ['ongoing', 'paid', 'shipped', 'pickup', 'delivered', 'done'];

const fnacStage = (status: unknown): Stage => {
  const code = String(status ?? '');
  if (FNAC_STAGES[code]) return FNAC_STAGES[code];
  if (/AVAILABLE|READY|TO_COLLECT|WAITING_FOR_(PICKUP|COLLECT)/.test(code)) return 'pickup';

  return stageOf(code.toLowerCase().replace(/_/g, ' '));
};

/** Fnac's ways to send a parcel, by name; the store pick-ups have none. */
const FNAC_CARRIERS: Record<string, string> = {
  COLISSIMO_FRANCE: 'Colissimo',
  CHRONOPOST: 'Chronopost',
  RELAIS_COLIS: 'Relais Colis',
  LIVRAISON_SUIVI: 'Tracked post',
  LIVRAISON_RECOMMANDEE: 'Registered post',
};

/** When the parcels still to come should: from the first one's earliest day to the last one's latest. */
const planOf = (parcels: Json[]): Expected | undefined => {
  const coming = parcels.filter(
    parcel =>
      !['delivered', 'cancelled'].includes(fnacStage(parcel.status)) &&
      !parcel.theoreticalDeliveryDateExpired &&
      parcel.theoreticalDeliveryDateMin,
  );
  const days = coming
    .flatMap(parcel => [parcel.theoreticalDeliveryDateMin, parcel.theoreticalDeliveryDateMax])
    .filter(Boolean)
    .map(at => String(at).slice(0, 10))
    .sort();
  const [first, last] = [days[0], days.at(-1)];

  return first ? {day: first, ...(last === first ? {} : {until: last}), estimate: true} : undefined;
};

/**
 * Fnac: your orders as its "Mes commandes" page loads them (`/customercareapi/fr-fr/accounts/<you>/orders?page=1`, 25
 * a page): each with its parcels, their status and dates, and their articles with pictures. An order stands where its
 * least advanced parcel does (all of them cancelled or refunded: cancelled), and comes when Fnac says ("Livraison prévue
 * entre le 22 et le 31 décembre"). Totals are in euros. Orders are keyed by
 * their reference, and carry the shorter number Fnac's mails name.
 */
export const readFnac = (body: Json): Fact[] =>
  (body.items ?? []).map((order: Json) => {
    const parcels: Json[] = order.parcels ?? [];
    const articles: Json[] = parcels.flatMap(parcel => parcel.articles ?? []);
    const stages = parcels.map(parcel => fnacStage(parcel.status));
    const live = stages.filter(stage => 'cancelled' !== stage);
    const stage =
      0 === stages.length
        ? fnacStage(order.status)
        : 0 === live.length
          ? 'cancelled'
          : live.reduce((least, next) => (REACH.indexOf(next) < REACH.indexOf(least) ? next : least));
    const orderedAt = parisTime(order.orderDate);
    const shippedAt = parcels
      .map(parcel => parisTime(parcel.effectiveShippingDate))
      .filter(Boolean)
      .sort()[0];
    const deliveredAt = parcels
      .map(parcel => parisTime(parcel.deliveryDate))
      .filter(Boolean)
      .sort()
      .at(-1);
    const timeline: Step[] = orderedAt ? [{at: orderedAt, label: 'Paid'}] : [];
    if (shippedAt) timeline.push({at: shippedAt, label: 'Shipped'});
    if (deliveredAt && 'delivered' === stage) timeline.push({at: deliveredAt, label: 'Delivered'});
    const carrier = parcels.map(parcel => FNAC_CARRIERS[parcel.shippingMethod]).find(Boolean);

    return purchase('fnac', {
      // An order with no reference is left out, rather than all of them merged under "undefined".
      id: order.reference ? String(order.reference) : undefined,
      // The number Fnac shows you and prints in its mails ("N° de commande"), so a mail lands on this order.
      reference: order.userReference ? String(order.userReference) : undefined,
      // Fnac writes "An album --  A band" (and "A mouse -- " with no maker): "An album, A band".
      photo: articles.find(article => article.largePictureUrl ?? article.smallPictureUrl)?.largePictureUrl,
      ...named(
        articles.map(article => ({
          name: String(article.label ?? '')
            .replace(/\s*--\s*$/, '')
            .replace(/\s*--\s*/g, ', ')
            .replace(/\s+/g, ' ')
            .trim(),
          price: cents(article.totalPrice),
          photo: article.largePictureUrl ?? undefined,
        })),
      ),
      price: cents(order.amounts?.orderTotal),
      person: order.sellerName ?? 'Fnac',
      createdAt: orderedAt,
      updatedAt: deliveredAt ?? shippedAt,
      stage,
      carrier,
      expected: planOf(parcels),
      timeline,
      url: 'https://secure.fnac.com/account/order',
    });
  });
