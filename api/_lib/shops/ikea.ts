// IKEA's reader.

import {named, type Fact} from '../orders.js';
import {textOf} from '../parse.js';
import {decode, priceOf, purchase, slashDate, stageOf} from './common.js';

/**
 * IKEA: its purchases page lists each one as a link whose label says it all: "Date d’achat- 18/11/2026 mercredi,
 * Commande récupérée, 94,93 €, Cliquez & emportez, HELMER, caisson… . IKEA 365+, poêle…".
 */
export const readIkea = (html: string): Fact[] =>
  html
    .split('<li id="purchase-')
    .slice(1)
    .map(chunk => {
      const id = chunk.match(/^(\d+)/)?.[1];
      const label = decode(chunk.match(/aria-label="([^"]*)"/)?.[1] ?? '');
      const status = textOf(chunk.match(/historyitem-description-0"[^>]*>([\s\S]*?)<\/p>/)?.[1]);
      const priceText = textOf(chunk.match(/historyitem-description-1"[^>]*>([\s\S]*?)<\/p>/)?.[1]);
      const kind = textOf(chunk.match(/badge__label">([\s\S]*?)<\/span>/)?.[1]);
      const items =
        kind && label.includes(`${kind}, `) ? label.slice(label.indexOf(`${kind}, `) + kind.length + 2) : '';
      const names = items
        .split(/\.\s+/)
        .map(item => item.replace(/\.$/, '').trim())
        .filter(Boolean);
      const createdAt = slashDate(label);

      return purchase('ikea', {
        id,
        ...named(names),
        photo: chunk.match(/<img[^>]+src="([^"]+)"/)?.[1],
        price: priceOf(priceText).price,
        createdAt,
        stage: stageOf(status),
        timeline: createdAt ? [{at: createdAt, label: 'Paid'}] : [],
        url: `https://www.ikea.com/fr/fr/purchases/${id}/`,
      });
    })
    .filter(fact => fact.id && fact.title);
