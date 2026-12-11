// Decathlon's reader.

import {named, type Fact, type Stage} from '../orders.js';
import {cents, type Json} from '../parse.js';
import {purchase, stageOf} from './common.js';

/** Decathlon: nine purchases a page, online orders and receipts from its stores alike. */
const DECATHLON_STAGES: Record<string, Stage> = {
  Finished: 'done',
  Delivered: 'delivered',
  Shipped: 'shipped',
  Canceled: 'cancelled',
  Cancelled: 'cancelled',
  Suspended: 'cancelled',
};

export const readDecathlon = (body: Json): Fact[] =>
  (body.items ?? []).map((item: Json) => {
    const products: Json[] = item.orderProducts ?? [];
    const createdAt = String(item.orderDate ?? '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2') || undefined;

    return purchase('decathlon', {
      id: item.orderNumber,
      // A store receipt can list a returned item with no name.
      photo: products[0]?.productMedia,
      ...named(
        products.map(product => ({
          name: product.productName,
          price: cents(product.productCurrentPrice),
          photo: product.productMedia,
        })),
        products.length,
      ),
      price: cents(item.orderTotalPrice),
      currency: item.orderCurrencyCode ?? 'EUR',
      person: item.isStoreOrder ? 'a Decathlon store' : undefined,
      createdAt,
      stage: DECATHLON_STAGES[item.orderStatus] ?? stageOf(item.orderStatus ?? ''),
      timeline: createdAt ? [{at: createdAt, label: 'Paid'}] : [],
      url: 'https://www.decathlon.fr/account/myPurchase',
    });
  });
