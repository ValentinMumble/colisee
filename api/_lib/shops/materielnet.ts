// Materiel.net's readers: its order rows, and one order's details.

import {fromParis} from '../carriers.js';
import {named, type Fact} from '../orders.js';
import {textOf} from '../parse.js';
import {decode, purchase, slashDate, stageOf} from './common.js';

/** A price with its cents in a superscript, "522€ TTC<sup>90</sup>" (Materiel.net): in cents. */
const supPrice = (html: string | undefined): number | undefined => {
  const euros = html?.match(/(\d[\d\s\u00a0\u202f.]*)€/)?.[1];
  if (!euros) return undefined;

  return Number(euros.replace(/\D/g, '')) * 100 + Number(html?.match(/<sup[^>]*>\s*(\d{1,2})\s*<\/sup>/)?.[1] ?? 0);
};

/** "11/25/2025 12:14:24", month first, in Paris time (Materiel.net), as UTC. */
const monthFirst = (text: string | null | undefined): string | undefined => {
  const match = text?.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})/);
  const [month, day, year, hour, minute, second] = (match?.slice(1) ?? []).map(Number);

  return match ? fromParis(year, month, day, hour, minute, second) : undefined;
};

const MATERIEL_NET_ORDERS = 'https://secure.materiel.net/Account';

/** A Materiel.net order row's cell, by its name (`historic-cell--price`). */
const historicCell = (row: string, name: string): string | undefined =>
  row.match(new RegExp(`historic-cell--${name}[^"]*"[^>]*>([\\s\\S]*?)</div>`))?.[1];

/**
 * Materiel.net's order rows (its "Mes commandes" page, and the rows it loads for a year): number, seller, price, date
 * and status, but not the items, which load with each order's details. Keyed by the inner order id its "Détails" link
 * carries, which the details are asked with.
 */
export const readMaterielNetRows = (html: string): Fact[] =>
  html
    .split('historic__head')
    .slice(1)
    .map(row => {
      const link = decode(row.match(/href="([^"]*orderId=[^"]*)"/)?.[1] ?? '');
      const query = new URLSearchParams(link.split('?')[1] ?? '');
      const number = textOf(historicCell(row, 'ref')).replace(/^N[º°o]\s*/i, '');
      const seller = textOf(historicCell(row, 'seller'))
        .replace(/vendue? par\s*:?/i, '')
        .trim();
      const [status, tracking] = (historicCell(row, 'track') ?? '').split(/<div[^>]+class="tracking/);
      const trackingUrl = tracking?.match(/href="(https?:[^"]+)"/)?.[1];

      return purchase('materielnet', {
        id: query.get('orderId') ?? (number || undefined),
        untitled: number && `Order ${number}`,
        person: seller || 'Materiel.net',
        price: supPrice(historicCell(row, 'price')),
        createdAt: monthFirst(query.get('orderDate')) ?? slashDate(textOf(historicCell(row, 'date'))),
        stage: stageOf(textOf(status)),
        trackingUrl: trackingUrl && decode(trackingUrl),
        url: MATERIEL_NET_ORDERS,
      });
    })
    .filter(fact => fact.id);

/**
 * One Materiel.net order's details, loaded when its "Détails" opens: the items (name, picture, "Produit retourné" under
 * one sent back) and the total. An order whose items all went back counts as cancelled.
 */
export const readMaterielNetOrder = (url: URL, html: string): Fact[] => {
  const id = url.searchParams.get('orderId');
  const names = [...html.matchAll(/order-cell--designation[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/g)]
    .map(match => textOf(match[1]))
    .filter(Boolean);
  if (!id || 0 === names.length) return [];
  const picture = html.match(/order-cell--pic[^>]*>[\s\S]*?<img[^>]+?(?:data-src|src)="(https?:[^"]+)"/)?.[1];
  const returned = (html.match(/Produit retourn/gi) ?? []).length;

  return [
    purchase('materielnet', {
      id,
      ...named(names),
      // The list's 80px picture; the shop's image server has the same at 300px.
      photo: picture && decode(picture).replace(/\/r\d+\//, '/r300/'),
      price: supPrice(html.match(/order-cell--total[^>]*>([\s\S]*?)<\/div>/)?.[1]),
      createdAt: monthFirst(url.searchParams.get('orderDate')),
      stage: returned >= names.length ? 'cancelled' : 'paid',
      url: MATERIEL_NET_ORDERS,
    }),
  ];
};
