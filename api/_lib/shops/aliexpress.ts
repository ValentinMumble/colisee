// AliExpress's reader.

import {named, type Fact} from '../orders.js';
import type {Json} from '../parse.js';
import {FRENCH_MONTHS, purchase, stageOf} from './common.js';

/** "2 mars 2026" or "12 déc. 2025" as "2026-03-02". */
const frenchDate = (text: string | undefined): string | undefined => {
  const match = text?.toLowerCase().match(/(\d{1,2})\s+([a-zéû]+)\.?\s+(\d{4})/);
  const month = match ? FRENCH_MONTHS.findIndex(name => match[2].startsWith(name)) : -1;

  return match && 0 <= month
    ? `${match[3]}-${String(month + 1).padStart(2, '0')}-${match[1].padStart(2, '0')}`
    : undefined;
};

/** AliExpress: ten orders per load of its orders page (`pc_om_list_order_<id>` blocks). */
export const readAliexpress = (body: Json): Fact[] =>
  Object.entries((body.data?.data ?? {}) as Json)
    .filter(([key]) => key.startsWith('pc_om_list_order_'))
    .map(([, block]) => {
      const order: Json = block.fields ?? {};
      const lines: Json[] = order.orderLines ?? [];
      // "42,14€|42|14": the order's total. Orders before 2019 give none, only each line's price, in US dollars.
      const amountOf = (info: unknown): number | undefined => {
        const [, whole, fraction] = String(info ?? '').split('|');

        return whole ? Number(whole.replace(/\D/g, '')) * 100 + Number(fraction || 0) : undefined;
      };
      const linesTotal = lines.reduce(
        (sum, line) => sum + (amountOf(line.formatPriceInfo) ?? 0) * (line.quantity ?? 1),
        0,
      );
      const createdAt = frenchDate(order.orderDateText);
      const stage = stageOf(order.statusText ?? '');

      return purchase('aliexpress', {
        id: order.orderId,
        photo: lines[0]?.itemImgUrl,
        ...named(
          lines.map(line => ({
            name: line.itemTitle,
            price: (amountOf(line.formatPriceInfo) ?? 0) * (line.quantity ?? 1) || undefined,
            photo: line.itemImgUrl,
          })),
          order.orderLineSize ?? lines.length,
        ),
        price: amountOf(order.formatPriceInfo) ?? (linesTotal || undefined),
        currency: order.currencyCode ?? lines[0]?.currencyCode ?? 'EUR',
        person: order.storeName,
        createdAt,
        stage,
        timeline: createdAt ? [{at: createdAt, label: 'Paid'}] : [],
        url: order.orderDetailUrl,
      });
    })
    .filter(fact => fact.id);
