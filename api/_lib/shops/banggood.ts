// Banggood's reader.

import {named, type Fact} from '../orders.js';
import {textOf} from '../parse.js';
import {decode, priceOf, purchase, stageOf} from './common.js';

/** Banggood: its orders page, one block per order; the payment column says where it stands ("Refunded"). */
export const readBanggood = (html: string): Fact[] =>
  html
    .split('<li id="order-list')
    .slice(1)
    // An order Banggood split in two is listed too, holding both halves' items: skip it, its halves are counted.
    .filter(chunk => !chunk.includes('has been split'))
    .map(chunk => {
      const id = chunk.match(/^(\d+)/)?.[1];
      // Its day only: the page gives a time in no stated zone.
      const createdAt = chunk.match(/class="date">[\s\S]*?<em>\s*(\d{4}-\d{2}-\d{2})/)?.[1];
      const names = [...chunk.matchAll(/<span class="img"[\s\S]*?<a[^>]+title="([^"]+)"/g)].map(match =>
        decode(match[1]),
      );
      const image = chunk.match(/<img[^>]+(?:data-src|src)="([^"]+)"/)?.[1];
      const status = textOf(chunk.match(/class="payment-text[^"]*">\s*<em>([\s\S]*?)<\/em>/)?.[1]);

      return purchase('banggood', {
        id,
        ...named(names),
        photo: image,
        ...priceOf(textOf(chunk.match(/<li class="amount">([\s\S]*?)<\/li>/)?.[1])),
        createdAt,
        stage: stageOf(status),
        timeline: createdAt ? [{at: createdAt, label: 'Paid'}] : [],
        url: `https://www.banggood.com/index.php?com=account&t=ordersDetail&ordersId=${id}`,
      });
    })
    .filter(fact => fact.id && fact.title);
