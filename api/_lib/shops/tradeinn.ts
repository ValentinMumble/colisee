// Tradeinn's readers: your account's order cards, and one order's tracking.

import {fromParis} from '../carriers.js';
import {named, type Fact, type Stage} from '../orders.js';
import {textOf} from '../parse.js';
import {decode, priceOf, purchase, slashDate} from './common.js';

/** "MONDIAL RELAY" as "Mondial Relay"; a short name ("DPD", "GLS") stays in capitals. */
const capitalized = (text: string): string =>
  text.replace(/\p{L}+/gu, word =>
    3 < word.length ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toUpperCase(),
  );

/**
 * Tradeinn (Bikeinn, Trekkinn and its other shops share one account): "Mon compte" (`/<shop>/fr/myaccount`) draws your
 * last 5 orders as cards, and "Voir plus" loads 20 more cards at a time (a POST to `/<shop>`, answered in HTML). A card
 * holds the order's number, day, total, its steps with the one reached shown (the others hidden by `-novisibility`),
 * the carrier's logo once sent, and its items with their pictures. No page of its own per order.
 */
export const readTradeinn = (url: URL, html: string): Fact[] =>
  html
    .split(/class="cuenta-pedido-wrapper/)
    .slice(1)
    .flatMap(card => {
      const number = card.match(/id="caja_box_(\d+)"/)?.[1];
      if (!number) return [];
      const day = (text: string | undefined) => slashDate(text?.replace(/-/g, '/'));
      const summary = card.slice(0, card.indexOf('class="cuenta-pedido"'));
      const reached = [...summary.matchAll(/<p class="txt-base txt__bold([^"]*)">([\s\S]*?)<\/p>/g)]
        .filter(match => !match[1].includes('-novisibility'))
        .map(match => textOf(match[2]));
      const said = reached.find(Boolean) ?? '';
      const sent = card.match(/Envoy[ée] par\s*<img[^>]+alt="([^"]+)"[\s\S]*?(\d{2}-\d{2}-\d{4})/);
      // The tracking button: view_tracking('<parcel number>', '<carrier>', '<language>', '<order>'), with no number
      // on older orders.
      const parcel = card.match(/view_tracking\('([^']+)',\s*'([^']*)'/);
      // "Votre commande a été annulée", shown (not hidden by -novisibility) on a cancelled order.
      const cancelled = /<p class="(?![^"]*-novisibility)[^"]*" id="js-ms_cancelado_/.test(card);
      const stage: Stage = cancelled
        ? 'cancelled'
        : /livr[ée]/i.test(said)
          ? 'delivered'
          : /envoy[ée]/i.test(said)
            ? 'shipped'
            : 'paid';
      const items = [
        ...card.matchAll(
          /class="cesta-producto-wrapper cesta-producto-info"[\s\S]*?<img[^>]+src="([^"]+)"[\s\S]*?<p class="txt-base">([\s\S]*?)<\/p>/g,
        ),
      ];

      return [
        purchase('tradeinn', {
          id: number,
          ...named(items.map(item => textOf(item[2]))),
          untitled: `Order ${number}`,
          photo: items[0] && new URL(decode(items[0][1]), url).href,
          ...priceOf(textOf(card.match(/Prix Total\s*<span[^>]*>([^<]+)</)?.[1])),
          createdAt: day(card.match(/Commande r[ée]alis[ée]e le\s*<span[^>]*>([\d-]+)</)?.[1]),
          updatedAt: 'paid' === stage ? undefined : day(sent?.[2]),
          stage,
          carrier: sent ? capitalized(sent[1]) : undefined,
          trackingNumber: parcel?.[1],
          trackingUrl: parcel && 'mondial' === parcel[2] ? tradeinnMondialRelay(parcel[1]) : undefined,
          url: new URL(`/${url.pathname.split('/')[1] || 'bikeinn'}/fr/myaccount`, url).href,
        }),
      ];
    });

/** Mondial Relay's Track page for a Tradeinn parcel, as Tradeinn links to it (its brand code is ES: no postcode needed). */
const tradeinnMondialRelay = (number: string): string =>
  `https://www.mondialrelay.fr/suivi-de-colis?codeMarque=ES&numeroExpedition=${encodeURIComponent(number)}&language=FR`;

/** Tradeinn's tracking steps (always in Spanish), in English. Others keep their own words. */
const TRADEINN_STEPS: [RegExp, string, Stage][] = [
  [/^entregado/i, 'Delivered', 'delivered'],
  [/^listo para recoger|^disponible/i, 'Ready for pick-up', 'pickup'],
  [/^en reparto/i, 'Out for delivery', 'shipped'],
  [/^en tr[áa]nsito/i, 'In transit', 'shipped'],
  [/^(admitido|recogido|enviado)/i, 'Sent', 'shipped'],
  [/^(incidencia|devuelto|devoluci[óo]n)/i, 'Problem', 'shipped'],
];

/**
 * Tradeinn's tracking of one order (`/calls.php?action=shipping_info&id_comanda=<n>`, what its tracking button shows,
 * loaded by the extension): the carrier's steps, newest first, each a time in Spanish time ("2026-12-07 18:30:00") and a
 * bold label ("Entregado"), plus a link to the carrier's Track page.
 */
export const readTradeinnTracking = (url: URL, html: string): Fact[] => {
  const orderId = url.searchParams.get('id_comanda');
  if (!orderId || 'shipping_info' !== url.searchParams.get('action')) return [];
  const steps = [
    ...html.matchAll(
      /<div class="[^"]*\btxt__grey40[^"]*">\s*(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?\s*<\/div>\s*<div class="[^"]*\btxt__bold[^"]*">([\s\S]*?)<\/div>/g,
    ),
  ]
    .map(([, year, month, day, hour, minute, second, label]) => {
      const said = textOf(label).replace(/\.$/, '');
      const known = TRADEINN_STEPS.find(([pattern]) => pattern.test(said));

      return {
        at: fromParis(Number(year), Number(month), Number(day), Number(hour), Number(minute), Number(second ?? 0)),
        label: known?.[1] ?? said,
        stage: known?.[2] ?? 'shipped',
      };
    })
    .sort((one, other) => one.at.localeCompare(other.at));
  if (0 === steps.length) return [];
  const link = decode(html.match(/href="(https:\/\/[^"]*numeroExpedition=[^"]+)"/)?.[1] ?? '');
  const number = link ? new URL(link).searchParams.get('numeroExpedition') : null;
  const last = steps[steps.length - 1];

  return [
    purchase('tradeinn', {
      id: orderId,
      timeline: steps.map(({at, label}) => ({at, label})),
      stage: last.stage,
      updatedAt: last.at,
      trackingNumber: number ?? undefined,
      trackingUrl: link || undefined,
    }),
  ];
};
