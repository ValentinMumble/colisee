// The PrestaShop shops' reader (Matériel Vélo, Helidigital, and any other under "Other shops").

import {named, type Fact, type Site, type Stage, type Step} from '../orders.js';
import {textOf} from '../parse.js';
import {decode, priceOf, purchase, shortDay, slashDate, stageOf} from './common.js';

/** A table's body rows, each as its cells: their attributes (a theme's `data-label`) and inner HTML. */
const rowsOf = (table: string): {attributes: string; html: string}[][] =>
  [
    ...(
      table.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1] ??
      // Some themes put the rows straight in the table, between its head and its foot.
      table.replace(/<thead[\s\S]*?<\/thead>|<tfoot[\s\S]*?<\/tfoot>/g, '')
    ).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g),
  ].map(row =>
    [...row[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map(cell => ({attributes: cell[1], html: cell[2]})),
  );

/** The table that starts at an element's id (`id="order-history"`), or holds it. */
const tableAt = (html: string, id: string): string => {
  const at = html.indexOf(`id="${id}"`);
  if (0 > at) return '';
  const start = html.lastIndexOf('<table', at) > html.lastIndexOf('</table>', at) ? html.lastIndexOf('<table', at) : at;

  return html.slice(start).match(/^[\s\S]*?<\/table>/)?.[0] ?? '';
};

/** A PrestaShop order reference, the nine capitals its mails name ("Commande QWERTYUIO"); older orders have none. */
const referenceOf = (text: string | undefined): string | undefined => text?.match(/^[A-Z]{9}$/)?.[0];

/** A PrestaShop order status, in English (its default French and English names). */
const PRESTASHOP_STATUSES: [RegExp, string][] = [
  [/paiement accept|payment accept/i, 'Payment accepted'],
  [/attente|awaiting/i, 'Awaiting payment'],
  [/pr[ée]paration|processing/i, 'Being prepared'],
  [/exp[ée]di[ée]|shipped/i, 'Shipped'],
  [/livr[ée]|delivered/i, 'Delivered'],
  [/rembours|refund/i, 'Refunded'],
  [/annul|cancel/i, 'Cancelled'],
];

/**
 * A PrestaShop shop's order page (`?controller=order-detail&id_order=<n>`), whatever its theme: the steps in its
 * `#order-history` table (newest first), the items in `#order-products`, the total on its `line-total` row, and the
 * carrier and tracking number in the table headed "Numéro de suivi". The shop's name is its `og:site_name`.
 */
const readPrestaShop = (url: URL, html: string, site: Site): Fact[] => {
  const orderId = url.searchParams.get('id_order');
  if (!orderId) return [];
  const host = url.hostname.replace(/^www\./, '');
  const name = decode(html.match(/<meta[^>]+property="og:site_name"[^>]+content="([^"]+)"/)?.[1] ?? '') || host;
  const timeline: Step[] = rowsOf(tableAt(html, 'order-history'))
    .reverse()
    .flatMap(([date, status]) => {
      const at = slashDate(textOf(date?.html));
      const said = textOf(status?.html).replace(/^-\s*/, '');

      return at && said ? [{at, label: PRESTASHOP_STATUSES.find(([pattern]) => pattern.test(said))?.[1] ?? said}] : [];
    })
    .sort((one, other) => one.at.localeCompare(other.at));
  const products = tableAt(html, 'order-products');
  const names = rowsOf(products).flatMap(cells => {
    const named = cells.find(cell => /data-label="(produit|product)"/i.test(cell.attributes));
    const text = textOf(
      named?.html ?? cells.map(cell => cell.html.match(/<strong[^>]*>([\s\S]*?)<\/strong>/)?.[1]).find(Boolean),
    );

    // "Mug - Couleur : Bleu": the item, without its options.
    return text ? [text.replace(/\s+-\s+[^-:]+:\s*.+$/, '')] : [];
  });
  const totalRow = products.match(/<tr[^>]*line-total[^>]*>([\s\S]*?)<\/tr>/)?.[1] ?? '';
  const total = [...totalRow.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].at(-1)?.[1];
  const shipping = (html.match(/<table[\s\S]*?<\/table>/g) ?? []).find(table =>
    /num[ée]ro de suivi|tracking/i.test(textOf(table.match(/<thead[\s\S]*?<\/thead>/)?.[0])),
  );
  const [shipped] = shipping ? rowsOf(shipping) : [];
  const tracking = shipped?.at(-1)?.html;
  const trackingLink = tracking?.match(/href="([^"]+)"/)?.[1];
  const trackingNumber = textOf(tracking).replace(/^-$/, '');
  const carrier = textOf(shipped?.[1]?.html).replace(/\.$/, '');
  const latest = timeline.at(-1);
  const stage = latest ? stageOf(latest.label) : 'paid';
  const due = slashDate(html.match(/Livraison pr[ée]vue le\s*(\d{2}\/\d{2}\/\d{4})/)?.[1]);
  if (latest && due && 'shipped' === stage) latest.detail = `Due ${shortDay(due)}`;
  const infos = html.slice(html.indexOf('id="order-infos"')).slice(0, 2000);
  return [
    purchase(site, {
      id: prestaShopId(site, url, orderId),
      // "Commande n°QWERTYUIO du 12/11/2026" ("Order reference QWERTYUIO" in English).
      reference: referenceOf(textOf(infos).match(/(?:Commande n°|Order reference)\s*([A-Z]+)\b/i)?.[1]),
      shop: 'shop' === site ? name : undefined,
      ...named(names),
      // The first item's picture, which the extension looks up on the shop when it saves the page (none on it).
      photo: decode(html.match(/<meta name="colisee:photo" content="([^"]+)"/)?.[1] ?? '') || undefined,
      ...priceOf(textOf(total)),
      createdAt: slashDate(textOf(infos)) ?? timeline[0]?.at,
      updatedAt: latest?.at,
      stage,
      carrier: carrier || undefined,
      trackingNumber: trackingNumber || undefined,
      trackingUrl: trackingLink && decode(trackingLink),
      timeline,
      url: prestaShopPage(url),
    }),
  ].filter(fact => fact.title);
};

/** A PrestaShop order's id: its number, with the shop's address for one under "Other shops". */
const prestaShopId = (site: Site, url: URL, orderId: string): string =>
  'shop' === site ? `${url.hostname.replace(/^www\./, '')}/${orderId}` : orderId;

/** A PrestaShop order page's own address: its controller and order number, nothing else from the query. */
const prestaShopPage = (link: URL): string => {
  const page = new URL(link.origin + link.pathname);
  for (const key of ['controller', 'id_order']) {
    const value = link.searchParams.get(key);
    if (value) page.searchParams.set(key, value);
  }

  return page.href;
};

/** A PrestaShop status as English, and the stage it means. */
const prestaShopStatus = (said: string): {label: string; stage: Stage} => {
  const label = PRESTASHOP_STATUSES.find(([pattern]) => pattern.test(said))?.[1] ?? said;

  return {label, stage: label ? stageOf(label) : 'paid'};
};

/**
 * An order card in a PrestaShop theme that draws your orders as cards (`c-history__item`, Matériel Vélo's): reference,
 * date, total and status, each item's picture with its full name in the alt text ("+2" on the last one for the items
 * not pictured), and "Suivre la commande", the carrier's tracking page.
 */
const readPrestaShopCard = (url: URL, card: string, site: Site): Fact | undefined => {
  const link = decode(card.match(/href="([^"]*controller=order-detail[^"]*)"/)?.[1] ?? '');
  const orderLink = link ? new URL(link, url) : undefined;
  const orderId = orderLink?.searchParams.get('id_order');
  if (!orderLink || !orderId) return undefined;
  const after = (label: string) =>
    textOf(card.match(new RegExp(`${label}\\s*</span>\\s*<span[^>]*>([\\s\\S]*?)</span>`, 'i'))?.[1]);
  // Only the card's own picture boxes: the last card runs on to the end of the page, footer pictures included.
  const pictures = [
    ...card.matchAll(/class="c-history__img"[^>]*>\s*<a[^>]*>\s*<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"/g),
  ];
  // "Pneu vélo course Continental Grand Prix 5000 (Coloris : noir - Dimension : 700x30)": the item, without its options.
  const names = pictures.map(match => decode(match[2]).replace(/\s*\([^()]*:[^()]*\)\s*$/, '')).filter(Boolean);
  const more = Number(card.match(/c-history__img--watermark[^>]*>\s*\+(\d+)/)?.[1] ?? 0);
  const tracking = card.match(/<a[^>]+href="(https?:[^"]+)"[^>]*>\s*Suivre la commande/i)?.[1];
  const trackingUrl = tracking && decode(tracking);
  const reference = after('Référence commande');

  return purchase(site, {
    id: prestaShopId(site, url, orderId),
    reference: referenceOf(reference),
    ...named(names, names.length + more),
    untitled: reference && `Order ${reference}`,
    photo: pictures[0] && decode(pictures[0][1]),
    ...priceOf(after('Montant total')),
    createdAt: slashDate(after('Date')),
    stage: prestaShopStatus(textOf(card.match(/c-history__data-status[^>]*>([\s\S]*?)<\/span>/)?.[1])).stage,
    trackingUrl,
    trackingNumber: trackingUrl?.match(/(\d{10,})(?!.*\d{10,})/)?.[1],
    url: prestaShopPage(orderLink),
  });
};

/**
 * A PrestaShop shop's order list (`historique-des-commandes`, `?controller=history`): one table row per order (or one
 * card, in a theme that draws them so), with its reference, date, total, status and a link to the order's page, which
 * names the items.
 */
const readPrestaShopHistory = (url: URL, html: string, site: Site): Fact[] => {
  if (html.includes('c-history__item')) {
    return html
      .split(/<div[^>]+class="c-history__item"/)
      .slice(1)
      .flatMap(card => readPrestaShopCard(url, card, site) ?? []);
  }
  const seen = new Set<string>();

  return (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).flatMap(row => {
    const links = [...row.matchAll(/href="([^"]*[?&](?:amp;)?id_order=\d+[^"]*)"/g)].map(match => decode(match[1]));
    const link = links.find(one => /order-detail|details-commande/.test(one)) ?? links[0] ?? '';
    const orderLink = link ? new URL(link, url) : undefined;
    const orderId = orderLink?.searchParams.get('id_order');
    if (!orderLink || !orderId || seen.has(orderId)) return [];
    seen.add(orderId);
    const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(match => match[1]);
    const reference = textOf(cells[0]);
    const said = textOf(row.match(/<span[^>]+class="[^"]*label[^"]*"[^>]*>([\s\S]*?)<\/span>/)?.[1]);

    return [
      purchase(site, {
        id: prestaShopId(site, url, orderId),
        reference: referenceOf(reference),
        untitled: `Order ${reference || orderId}`,
        ...priceOf(cells.map(textOf).find(text => /\d\s*€|€\s*\d/.test(text))),
        createdAt: slashDate(textOf(row)),
        stage: prestaShopStatus(said).stage,
        url: prestaShopPage(orderLink),
      }),
    ];
  });
};

/** Any page of a PrestaShop shop: an order's page, or the list of your orders. */
export const readPrestaShopPage = (url: URL, html: string, site: Site): Fact[] => {
  if (!/var prestashop\s*=/.test(html)) return [];
  if (url.searchParams.has('id_order')) return readPrestaShop(url, html, site);

  return readPrestaShopHistory(url, html, site);
};
