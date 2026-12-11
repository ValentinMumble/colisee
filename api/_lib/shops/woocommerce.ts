// The WooCommerce shops' reader (Origin Hobbies, and any other under "Other shops").

import {named, type Fact, type Site, type Stage} from '../orders.js';
import {textOf} from '../parse.js';
import {decode, priceOf, purchase, stageOf, wordPressDay} from './common.js';

/** A WooCommerce order's id: its number, with the shop's address for one under "Other shops". */
const wooCommerceId = (site: Site, url: URL, number: string): string =>
  'shop' === site ? `${url.hostname.replace(/^www\./, '')}/${number}` : number;

/**
 * A WooCommerce order's stage, from its status: "Completed" means sent (the shop is done with it, the parcel may still
 * travel), "Processing" and "On hold" paid and not sent yet, "Failed" never paid.
 */
const wooCommerceStage = (said: string): Stage => {
  if (/fail|[ée]chou/i.test(said)) return 'cancelled';
  if (/complet|termin/i.test(said)) return 'shipped';
  if (/pending|hold|processing|attente|en cours/i.test(said)) return 'paid';

  return stageOf(said);
};

/**
 * A WooCommerce shop's list of your orders (`my-account/orders`): one table row per order, with its number (linking to
 * `view-order/<n>`), date, status and total ("£25.00 for 2 items"), but not the items, which its order page names.
 */
const readWooCommerceList = (url: URL, html: string, site: Site): Fact[] =>
  (html.match(/<tr[^>]+woocommerce-orders-table__row[\s\S]*?<\/tr>/g) ?? []).flatMap(row => {
    const link = decode(row.match(/href="([^"]*\/(?:view-order|voir-commande)\/(\d+)[^"]*)"/)?.[1] ?? '');
    const number = link.match(/\/(?:view-order|voir-commande)\/(\d+)/)?.[1];
    if (!number) return [];
    const cell = (name: string) =>
      row.match(new RegExp(`woocommerce-orders-table__cell-order-${name}[^>]*>([\\s\\S]*?)</t[dh]>`))?.[1];
    const total = cell('total') ?? '';

    return [
      purchase(site, {
        id: wooCommerceId(site, url, number),
        untitled: `Order #${number}`,
        ...priceOf(textOf(total.replace(/<del[\s\S]*?<\/del>/g, ''))),
        createdAt: cell('date')?.match(/datetime="([^"]+)"/)?.[1],
        stage: wooCommerceStage(textOf(cell('status')) || (row.match(/__row--status-([\w-]+)/)?.[1] ?? '')),
        url: new URL(link, url).href.replace(/[?#].*$/, ''),
      }),
    ];
  });

/**
 * A WooCommerce order's page (`my-account/view-order/<n>`): "Order #123 was placed on 1 December 2024 and is currently
 * Completed", its items (`product-name`, the item's own link first), the total on the "Total:" line. The first item's
 * picture, looked up on its product page by the extension (shop-photo.js), comes as `colisee:photo`.
 */
const readWooCommerceOrder = (url: URL, html: string, site: Site): Fact[] => {
  const number = url.pathname.match(/\/(?:view-order|voir-commande)\/(\d+)/)?.[1];
  const table = html.match(/<table[^>]+woocommerce-table--order-details[\s\S]*?<\/table>/)?.[0] ?? '';
  // A combo's parts are named "The combo → The part": the part's own name.
  const names = [...table.matchAll(/<td[^>]+product-name[^>]*>([\s\S]*?)<\/td>/g)]
    .map(match =>
      textOf(match[1].replace(/<strong[^>]+product-quantity[\s\S]*?<\/strong>|<ul[\s\S]*?<\/ul>/g, ''))
        .split(/\s*(?:&rarr;|→)\s*/)
        .at(-1),
    )
    .filter((name): name is string => Boolean(name));
  if (!number || 0 === names.length) return [];
  // Each line's total, in the same order as the names (the table's head and foot hold no such cell).
  const totals = [...table.matchAll(/<td[^>]+product-total[^>]*>([\s\S]*?)<\/td>/g)].map(
    match => priceOf(textOf(match[1])).price,
  );
  const lines = names.map((name, index) => ({name, price: totals.length === names.length ? totals[index] : undefined}));
  const totalRow = (table.match(/<tr>\s*<th[^>]*>\s*Total\s*:?\s*<\/th>[\s\S]*?<\/tr>/i) ?? [])[0];
  const mark = (name: string) =>
    textOf(html.match(new RegExp(`<mark[^>]+order-${name}[^>]*>([\\s\\S]*?)</mark>`))?.[1]);
  const name = decode(html.match(/<meta[^>]+property="og:site_name"[^>]+content="([^"]+)"/)?.[1] ?? '');

  return [
    purchase(site, {
      id: wooCommerceId(site, url, number),
      shop: 'shop' === site ? name || url.hostname.replace(/^www\./, '') : undefined,
      ...named(lines),
      photo: decode(html.match(/<meta name="colisee:photo" content="([^"]+)"/)?.[1] ?? '') || undefined,
      ...priceOf(textOf(totalRow?.match(/<td[^>]*>([\s\S]*?)<\/td>/)?.[1])),
      createdAt: wordPressDay(mark('date')),
      stage: wooCommerceStage(mark('status')),
      url: url.origin + url.pathname,
    }),
  ];
};

/** Any page of a WooCommerce shop: an order's page, or the list of your orders. */
export const readWooCommercePage = (url: URL, html: string, site: Site): Fact[] =>
  /\/(view-order|voir-commande)\/\d+/.test(url.pathname)
    ? readWooCommerceOrder(url, html, site)
    : readWooCommerceList(url, html, site);
