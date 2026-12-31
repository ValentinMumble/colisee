// What a page or a mail says of orders (facts), tied to the orders Colisée keeps and laid over them.

import {
  conversationKeys,
  type Fact,
  layFacts,
  type Order,
  planFacts,
  shipmentTiesOf,
  tiesOf,
  withShipmentOrders,
} from '../orders.js';
import {withShopPhoto} from '../photos.js';
import {withEuros} from '../rates.js';
import {allOrders, alone, countChange, storedSame, writeOrders} from './held.js';
import {LEBONCOIN_CONVERSATIONS, ORDERS, redis, VINTED_ORDERS, VINTED_SHIPMENTS} from './keys.js';

/** A shop order's shop, from its key: "bike-mailorder" for `shop:bike-mailorder.de/123`. */
const shopNameOf = (key: string): string =>
  key
    .split(':')[1]
    ?.split('/')[0]
    ?.replace(/\.[a-z.]+$/, '') ?? '';

const sameTitle = (one: string | undefined, other: string): boolean =>
  one?.replace(/\s+/g, ' ').trim().toLowerCase() === other.replace(/\s+/g, ' ').trim().toLowerCase();

/** An item both name, one of them maybe with its brand first: three words or more, the shorter name in the longer. */
const sharesItem = (one: Pick<Order, 'title' | 'items'>, other: Pick<Fact, 'title' | 'items'>): boolean => {
  const namesOf = ({title, items}: Pick<Fact, 'title' | 'items'>) =>
    (items?.length ? items.map(item => item.name) : [title ?? '']).map(name =>
      name.replace(/\s+/g, ' ').trim().toLowerCase(),
    );
  const isIn = (short: string, long: string) => 3 <= short.split(' ').length && long.includes(short);

  return namesOf(one).some(name => namesOf(other).some(named => isIn(name, named) || isIn(named, name)));
};

/**
 * Whether a shop's order is one kept with another total, a discount or a gift counted in only one of them: at most 2%
 * apart, an item in common, and numbers of two lengths (its mail's and its account page's). Two numbers alike are two
 * orders.
 */
const isToldTwice = (order: Order, key: string, fact: Fact): boolean =>
  undefined !== order.price &&
  undefined !== fact.price &&
  Math.abs(order.price - fact.price) <= 0.02 * Math.max(order.price, fact.price) &&
  order.key.split('/').at(-1)?.length !== key.split('/').at(-1)?.length &&
  sharesItem(order, fact);

/**
 * The Vinted sale a mail speaks of by its order number (its label), when no page tied that number to a conversation yet:
 * the sale under way with that title, placed in the two months before, whose parcel has no other number. Two such sales
 * alike: neither, a page of Vinted will tell.
 */
const saleTitled = (fact: Fact, stored: Order[]): Order | undefined => {
  const told = Date.parse(fact.timeline?.[0]?.at ?? '');
  const alike = stored.filter(order => {
    const before = told - Date.parse(order.createdAt ?? '');

    return (
      'vinted' === order.site &&
      'sale' === order.side &&
      !order.key.startsWith('vinted:order-') &&
      'done' !== order.stage &&
      'cancelled' !== order.stage &&
      Boolean(fact.title) &&
      sameTitle(order.title, fact.title ?? '') &&
      (!order.trackingNumber || !fact.trackingNumber || order.trackingNumber === fact.trackingNumber) &&
      -86_400_000 < before &&
      before < 60 * 86_400_000
    );
  });

  return 1 === alike.length ? alike[0] : undefined;
};

/** What `tieToStored` does, over the orders given; `known` are the Vinted order numbers tied to their conversation. */
export function tieFacts(facts: Fact[], stored: Order[], known: Set<string> = new Set()): Fact[] {
  const kept = new Set(stored.map(order => order.key));
  const idOf = (order: Order, site: string) => order.key.slice(`${site}:`.length);

  return facts.flatMap(({orNew, ...fact}) => {
    if (!fact.id && !fact.orderId) {
      const named = stored
        .filter(one => one.site === fact.site && (!fact.side || one.side === fact.side))
        .sort((one, other) => String(other.createdAt ?? '').localeCompare(String(one.createdAt ?? '')));
      const told = Date.parse(fact.timeline?.[0]?.at ?? '');
      const order =
        named.find(one => fact.itemId && one.itemId === fact.itemId) ??
        // Several ads sold as one ("Lot de 4 articles") have a number of their own: the title is all they share.
        named.find(one => {
          const before = told - Date.parse(one.createdAt ?? '');

          return fact.title && sameTitle(one.title, fact.title) && -86_400_000 < before && before < 60 * 86_400_000;
        });

      if (order) return [{...fact, id: idOf(order, fact.site)}];

      return orNew && undefined !== fact.price ? [{...fact, id: orNew, createdAt: fact.timeline?.[0]?.at}] : [];
    }
    if (!fact.id && 'vinted' === fact.site && 'sale' === fact.side && !known.has(fact.orderId ?? '')) {
      const sale = saleTitled(fact, stored);

      return [sale ? {...fact, id: idOf(sale, 'vinted')} : fact];
    }
    const key = `${fact.site}:${fact.id}`;
    if (!fact.id || kept.has(key)) return [fact];
    // A mail names the order by the number the shop prints, where its site keys it by another id.
    const printed = stored.find(order => order.site === fact.site && order.reference === fact.id);
    if (printed) return [{...fact, id: idOf(printed, fact.site)}];
    if (undefined === fact.price && !fact.title && !fact.untitled) return [];
    const twin = stored.find(
      order =>
        order.site === fact.site &&
        shopNameOf(order.key) === shopNameOf(key) &&
        (order.price === fact.price || isToldTwice(order, key, fact)) &&
        Math.abs(Date.parse(order.createdAt ?? '') - Date.parse(fact.createdAt ?? '')) < 7 * 86_400_000,
    );

    return [twin ? {...fact, id: idOf(twin, fact.site)} : fact];
  });
}

/**
 * Facts from a mail, tied to the orders Colisée already keeps:
 * - one that names only its ad or its title (a Leboncoin mail) goes to the latest order on its side with that ad, else
 *   with that title, placed in the two months before the mail;
 * - one of a Vinted sale that names only its order number (its label), not tied to a conversation yet, goes to the sale
 *   under way with that title;
 * - a shop order already kept under another number (saved from the shop's account page: Shopify numbers an order two
 *   ways), the same shop and week, with the same price or nearly (a discount only one of them tells) and an item in
 *   common, goes to that order;
 * - one under the number a shop prints, where its site keys orders by another id (Fnac, PrestaShop), goes to the order
 *   with that `reference`;
 * - one with no title and no price (a shop's "shipped" mail) only adds to an order already kept.
 * A fact none of these finds an order for is dropped rather than kept as an order of its own.
 */
export async function tieToStored(facts: Fact[]): Promise<Fact[]> {
  if (0 === facts.length) return facts;
  const numbers = facts.flatMap(fact =>
    'vinted' === fact.site && 'sale' === fact.side && !fact.id && fact.orderId ? [fact.orderId] : [],
  );
  const tied = 0 < numbers.length ? await redis().hmget<Record<string, string | null>>(VINTED_ORDERS, ...numbers) : {};
  const known = new Set(numbers.filter(number => tied?.[number]));

  return tieFacts(facts, Object.values(await allOrders()), known);
}

/** Lays what one page said over the stored orders. Gives how many orders it changed. */
export async function saveFacts(saved: Fact[]): Promise<{orders: number; added: number}> {
  if (0 === saved.length) return {orders: 0, added: 0};
  const store = redis();

  // A label names only its Vinted shipment: the order number comes from this page's shipment call, or an earlier one.
  const shipments = shipmentTiesOf(saved);
  const orderOf = new Map(shipments);
  const unknown = [
    ...new Set(
      saved.flatMap(fact =>
        fact.shipmentId && !fact.id && !fact.orderId && !shipments.has(fact.shipmentId) ? [fact.shipmentId] : [],
      ),
    ),
  ];
  if (0 < unknown.length) {
    const known = (await store.hmget<Record<string, string | null>>(VINTED_SHIPMENTS, ...unknown)) ?? {};
    for (const [shipment, orderId] of Object.entries(known)) if (orderId) orderOf.set(shipment, String(orderId));
  }
  const facts = withShipmentOrders(saved, orderOf);

  const conversations = facts.flatMap(fact => (fact.conversation ? [fact.conversation] : []));
  if (0 < conversations.length) {
    const index = Object.fromEntries(
      conversations.flatMap(conversation => conversationKeys(conversation).map(key => [key, conversation.id])),
    );
    // Counted when it names one not known before: a conversation, its ad and its person keep their numbers for good.
    if (0 < Object.keys(index).length && 0 < (await store.hset(LEBONCOIN_CONVERSATIONS, index))) await countChange();
  }

  // Vinted order numbers tied to their conversation by this page, then the ones known from earlier pages.
  const tied = tiesOf(facts);
  const conversationOf = new Map(tied);
  const untied = [
    ...new Set(facts.flatMap(fact => (!fact.id && fact.orderId && !tied.has(fact.orderId) ? [fact.orderId] : []))),
  ];
  if (0 < untied.length) {
    const known = (await store.hmget<Record<string, string | null>>(VINTED_ORDERS, ...untied)) ?? {};
    for (const [orderId, conversation] of Object.entries(known))
      if (conversation) conversationOf.set(orderId, conversation);
  }

  const plan = planFacts(facts, conversationOf);
  // A page with no orders on it (a conversation list) stops here: Redis refuses a read or write of no fields.
  if (0 === plan.keys.length) return {orders: 0, added: 0};

  return alone(async () => {
    const stored = (await store.hmget<Record<string, Order | null>>(ORDERS, ...plan.keys)) ?? {};
    const orders = new Map<string, Order>();
    for (const [key, order] of Object.entries(stored)) if (order) orders.set(key, structuredClone(order));
    const {changed, added, moved} = layFacts(orders, plan);
    // A price in pounds or dollars (eBay) also gets its value in euros, at the rate of the order's day, and a Shopify
    // order with no picture gets one from the shop's search.
    await Promise.all(
      [...changed].map(async key => {
        const order = orders.get(key);
        if (order) orders.set(key, await withShopPhoto(await withEuros(order)));
      }),
    );

    // A page read again mostly says what is stored already: only what it changed is written.
    const different = [...changed].flatMap(key => {
      const order = orders.get(key);

      return order && !storedSame(order, stored[key]) ? [order] : [];
    });
    await writeOrders(different, moved);
    if (0 < tied.size) await store.hset(VINTED_ORDERS, Object.fromEntries(tied));
    if (0 < shipments.size) await store.hset(VINTED_SHIPMENTS, Object.fromEntries(shipments));

    return {orders: changed.size, added: added.length};
  });
}
