// Alltricks' readers: its order list, and one order's page.

import {named, type Fact, type Stage} from '../orders.js';
import {textOf} from '../parse.js';
import {decode, purchase, slashDate} from './common.js';

/** An Alltricks order's stage, from its list row's status ("Validée", "Annulée") and parcel line. */
const alltricksStage = (status: string, parcel: string): Stage => {
  if (/annul|rembours/i.test(status)) return 'cancelled';
  if (/livr[ée]/i.test(parcel)) return 'delivered';
  if (/exp[ée]di|achemin|transit/i.test(parcel)) return 'shipped';

  return 'paid';
};

/**
 * Alltricks' "Mes commandes", a month at a time (`?year=2024&month=10`, the months with orders listed in the form's
 * `data-months`): one `<tbody>` per order, with its number (linking to `details-commandes/<n>`), date, status ("Validée",
 * then "Votre colis a été livré le 27/02/2026"), the parcel's tracking link and the total in `data-price`. No items.
 */
export const readAlltricksList = (url: URL, html: string): Fact[] =>
  html
    .split(/<tbody[^>]+table--seller-orders__card/)
    .slice(1)
    .flatMap(card => {
      const order = card.slice(0, card.indexOf('</tbody>'));
      const number = order.match(/href="\/mon-compte\/details-commandes\/([\w-]+)"/)?.[1];
      if (!number) return [];
      const parcel = textOf(order.match(/<span class="sage-status[^"]*"[^>]*>([\s\S]*?)<\/span>/)?.[1]);
      const status = textOf(order.match(/<span class="status">[\s\S]*?<strong>([^<]*)/)?.[1]);
      const price = order.match(/data-price="([\d.]+)"/)?.[1];
      const tracking = order.match(/<span class="tracking">[\s\S]*?<a[^>]+href="([^"]+)"/)?.[1];
      const stage = alltricksStage(status, parcel);
      const deliveredAt = 'delivered' === stage ? slashDate(parcel) : undefined;

      return [
        purchase('alltricks', {
          id: number,
          untitled: `Order ${number}`,
          ...(price ? {price: Math.round(Number(price) * 100)} : {}),
          createdAt: slashDate(textOf(order.match(/<span class="date">([\s\S]*?)<\/span>\s*<\/span>/)?.[1])),
          updatedAt: deliveredAt,
          stage,
          trackingUrl: tracking && decode(tracking),
          url: new URL(`/mon-compte/details-commandes/${number}`, url).href,
        }),
      ];
    });

/**
 * An Alltricks order's page (`details-commandes/<n>`): its items with their pictures, the carrier ("Mode de livraison"),
 * and "Livré le" once delivered (no year: the list gives the day).
 */
export const readAlltricksOrder = (url: URL, html: string): Fact[] => {
  const number = url.pathname.match(/\/details-commandes\/([\w-]+)/)?.[1];
  const rows = html.match(/<tr class="box-tunnel__tr"[\s\S]*?<\/tr>/g) ?? [];
  const names = rows
    .map(row => textOf(row.match(/<td class="designation[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/)?.[1]))
    .filter(Boolean);
  if (!number || 0 === names.length) return [];
  const carrier = textOf(html.match(/Mode de livraison\s*:\s*<strong>([\s\S]*?)<\/strong>/)?.[1]);
  const status = textOf(html.match(/Statut de la commande\s*:\s*<strong>([\s\S]*?)<\/strong>/)?.[1]);

  return [
    purchase('alltricks', {
      id: number,
      ...named(names),
      photo: rows[0]?.match(/<td class="picture">[\s\S]*?<img[^>]+src="([^"]+)"/)?.[1],
      carrier: carrier || undefined,
      stage: alltricksStage(status, /Livr[ée] le\s*:/.test(html) ? 'livré' : ''),
      url: url.origin + url.pathname,
    }),
  ];
};
