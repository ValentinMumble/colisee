// Cdiscount's reader.

import {named, type Fact, type Step} from '../orders.js';
import {cents, type Json} from '../parse.js';
import {parisTime, purchase, shortDay, stageOf} from './common.js';

/** Cdiscount: a year of orders, as its history page's year filter loads them. */
export const readCdiscount = (body: Json): Fact[] =>
  (body.SaleFolders ?? []).map((folder: Json) => {
    const createdAt = parisTime(folder.CreationDate);
    const stage =
      'DLV' === folder.Status
        ? 'delivered'
        : 'SHI' === folder.Status
          ? 'shipped'
          : stageOf(folder.OrderStatusDisplay ?? '');
    const timeline: Step[] = createdAt ? [{at: createdAt, label: 'Paid'}] : [];
    if (('shipped' === stage || 'delivered' === stage) && folder.ShippingDate) {
      const expected = folder.DeliveryDateBegin && folder.DeliveryDateEnd;
      timeline.push({
        at: folder.ShippingDate,
        label: 'Shipped',
        ...(expected && 'shipped' === stage
          ? {detail: `Expected ${shortDay(folder.DeliveryDateBegin)} to ${shortDay(folder.DeliveryDateEnd)}`}
          : {}),
      });
    }
    const deliveredAt = 'delivered' === stage ? (folder.LastDeliveryDate ?? folder.DeliveryDateEnd) : undefined;
    if (deliveredAt) timeline.push({at: deliveredAt, label: 'Delivered'});

    return purchase('cdiscount', {
      id: folder.OrderNumber,
      ...named([folder.ProductName], 1 + (folder.OtherProductsCount ?? 0)),
      photo: folder.ProductImageUrl,
      price: cents(folder.ProductAmount),
      createdAt,
      updatedAt: deliveredAt,
      stage,
      timeline,
      url: `https://clients.cdiscount.com/DisplayOrderTrackingByScopusId/${folder.OrderNumber}.html`,
    });
  });
