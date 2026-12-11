// The Shopify shops' reader (under "Other shops").

import {named, type Fact} from '../orders.js';
import {textOf} from '../parse.js';
import {priceOf, purchase, stageOf, wordPressDay} from './common.js';

/**
 * A Shopify shop's order page in its customer accounts (`account.<shop>/orders/<id>`), as the page draws it (its classes
 * are generated names, so it is read by its roles and words): the title "Commande 1234 – Shop – Compte", "Confirmée
 * le 27 oct. 2023", the status line, the items' table (one `role="row"` each: quantity, name, price), the "Total" line.
 * Its items show no pictures.
 */
export const readShopifyOrder = (url: URL, html: string): Fact[] => {
  const orderId = url.pathname.match(/\/orders\/(\d+)/)?.[1];
  const title = textOf(html.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1]);
  const table = html.slice(html.indexOf('role="table"'));
  const names = table
    .split('role="row"')
    .slice(1)
    .map(row => textOf(row.split('role="cell"')[2]?.match(/<span[^>]*>([\s\S]*?)<\/span>/)?.[1]))
    .filter(Boolean);
  if (!orderId || 0 === names.length) return [];
  const text = textOf(html.slice(html.indexOf('<body')).replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, ''));
  // "Statut du traitement de la commande : Confirmé Confirmé 27 oct. 2023": the words before the day.
  const said =
    text.match(/(?:Statut du traitement de la commande|Order status)\s*:\s*([^\d:]{1,60}?)\s+\d/i)?.[1] ?? '';
  const placed = text.match(/(?:Confirm[ée]e? le|Pass[ée]e le|Confirmed|Placed on)\s+(.+?\d{4})/i)?.[1];
  const total = text.match(/\bTotal\s+(?:[A-Z]{3}\s+)?(.+?)(?:\s+Tax|\s+TVA|$)/)?.[1];

  return [
    purchase('shop', {
      id: `${url.hostname.replace(/^(www|account)\./, '')}/${orderId}`,
      shop: title.split(/\s+[–-]\s+/)[1] || url.hostname.replace(/^(www|account)\./, ''),
      ...named(names),
      ...priceOf(total),
      createdAt: placed ? wordPressDay(placed) : undefined,
      stage: stageOf(said),
      url: url.origin + url.pathname,
    }),
  ];
};
