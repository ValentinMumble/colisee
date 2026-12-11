// Darty's reader.

import {named, type Fact, type Step} from '../orders.js';
import {cents, type Json} from '../parse.js';
import {purchase, slashDate, stageOf} from './common.js';

/** Darty: its orders, each in groups by seller (Darty itself, or marketplace sellers). */
export const readDarty = (body: Json): Fact[] =>
  (body.orders ?? []).map((order: Json) => {
    const groups: Json[] = order.orderLinesGrouped ?? [];
    const lines = groups.flatMap(group => group.orderLines ?? []);
    const names = lines.map(line => [line.product?.brand, line.product?.productRef].filter(Boolean).join(' '));
    const state = groups[0]?.groupState?.label ?? lines[0]?.orderState?.label ?? '';
    const createdAt = slashDate(order.date);
    const shippedAt = slashDate(lines[0]?.shippedDate);
    const timeline: Step[] = createdAt ? [{at: createdAt, label: 'Paid'}] : [];
    if (shippedAt) timeline.push({at: shippedAt, label: 'Shipped'});
    const deliveredAt = slashDate(groups[0]?.groupState?.additionalLabel ?? lines[0]?.orderState?.additionalLabel);
    if (deliveredAt) timeline.push({at: deliveredAt, label: 'Delivered'});
    const sellers = [...new Set(groups.map(group => group.sellerName).filter(Boolean))];

    return purchase('darty', {
      id: order.orderNumber,
      ...named(names),
      photo: lines.find(line => line.product?.pictures?.length)?.product.pictures.at(-1)?.imagePath,
      price: cents((order.totalProductsPrice ?? 0) + (order.totalShippingCosts ?? 0)),
      person: order.marketPlace ? sellers.join(', ') : 'Darty',
      createdAt,
      updatedAt: deliveredAt,
      stage: order.cancelled ? 'cancelled' : stageOf(state),
      timeline,
      url: 'https://www.darty.com/espace_client/mes-commandes',
    });
  });
