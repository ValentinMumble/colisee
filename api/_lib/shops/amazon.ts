// Amazon's reader.

import {named, type Fact, type Stage, type Step} from '../orders.js';
import {textOf} from '../parse.js';
import {dayOf, decode, priceOf, purchase} from './common.js';

/**
 * Amazon: a year of orders, ten a page, one card each. A card has a status line per parcel ("Delivered 5 December",
 * "Cancelled", "Return complete", "Return received" for a parcel sent back and refunded); none on an order long over.
 */
export const readAmazon = (host: string, html: string): Fact[] =>
  html
    .split('class="order-card js-order-card"')
    .slice(1)
    .map(chunk => {
      const card = chunk.replace(/<script[\s\S]*?<\/script>/g, '');
      const header = (label: string) =>
        textOf(
          card.match(
            new RegExp(
              `a-text-caps">\\s*(?:${label})\\s*</span>\\s*</div>\\s*<div class="a-row">\\s*<span[^>]*>([^<]+)<`,
            ),
          )?.[1],
        );
      const id = textOf(card.match(/yohtmlc-order-id">[\s\S]*?<span[^>]*dir="ltr"[^>]*>([^<]+)</)?.[1]);
      const createdAt = dayOf(header('Order placed|Commande effectuée'));
      const statuses = [...card.matchAll(/delivery-box__primary-text[^"]*">([\s\S]*?)<\/span>/g)]
        .map(match => textOf(match[1]))
        .filter(Boolean);
      const names = [...card.matchAll(/yohtmlc-product-title">\s*<a[^>]*>([\s\S]*?)<\/a>/g)].map(match =>
        textOf(match[1]),
      );
      const tracking = card.match(/href="([^"]*(?:ship-track|progress-tracker)[^"]*)"/)?.[1];

      let stage: Stage = 'done';
      let deliveredAt: string | undefined;
      if (
        0 < statuses.length &&
        statuses.every(status =>
          /cancel|annul|return (complete|received)|retour (termin|reçu)|refund|rembours/i.test(status),
        )
      ) {
        stage = 'cancelled';
      } else if (
        statuses.some(
          status =>
            !/not yet|pas encore/i.test(status) &&
            /arriving|dispatched|shipped|on the way|out for delivery|expédi|en cours|arrivée/i.test(status),
        )
      ) {
        stage = 'shipped';
      } else if (statuses.some(status => /delivered|livré/i.test(status))) {
        stage = 'delivered';
        deliveredAt = dayOf(
          statuses.find(status => /delivered|livré/i.test(status)),
          createdAt,
        );
      } else if (statuses.some(status => /ordered|preparing|not yet|préparation|commandé/i.test(status))) {
        stage = 'paid';
      }
      const timeline: Step[] = createdAt ? [{at: createdAt, label: 'Paid'}] : [];
      if (deliveredAt) timeline.push({at: deliveredAt, label: 'Delivered'});
      else if ('cancelled' === stage && createdAt) timeline.push({at: createdAt, label: statuses[0]});

      return purchase('amazon', {
        id,
        ...named(names),
        photo: card.match(/class="product-image">[\s\S]*?<img[^>]+src="([^"]+)"/)?.[1],
        ...priceOf(header('Total')),
        createdAt,
        updatedAt: deliveredAt,
        stage,
        trackingUrl: tracking ? new URL(decode(tracking), `https://${host}`).href : undefined,
        timeline,
        url: `https://${host}/your-orders/order-details?orderID=${id}`,
      });
    })
    .filter(fact => fact.id && fact.title);
