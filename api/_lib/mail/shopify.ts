// Shopify's own order mails: the layout most Shopify shops keep (class names order-list__item-title, shop-name__text,
// order-number__text, subtotal-line__value), in any language.

import {named} from '../orders.js';
import {moneyOf, textOf} from '../parse.js';
import {linksOf, mailStage, shopOrder, siteDomain, trackingOf, type Mail, type MailReader} from './common.js';

/** The text of each element with that class, in order. */
const byClass = (html: string, name: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*class="[^"]*\\b${name}\\b[^"]*"[^>]*>([\\s\\S]*?)</\\1>`, 'g'))].map(
    match => textOf(match[2]),
  );

/** The pictures of the order's items, in order. */
const itemPictures = (html: string): (string | undefined)[] =>
  [...html.matchAll(/<img\b[^>]*>/g)]
    .map(match => match[0])
    .filter(tag => /order-list__product-image/.test(tag))
    .map(tag => tag.match(/\bsrc="([^"]+)"/)?.[1]);

/**
 * The shop's own address: its "View your order" link's (an /orders/ page), else the mail's first link to a page of the
 * shop (not Shopify's, a social site's or a mail).
 */
const shopDomainOf = (mail: Mail): string | undefined => {
  const links = linksOf(mail);
  for (const link of [...links.filter(one => /\/orders\//.test(one)), ...links]) {
    try {
      const {protocol, hostname} = new URL(link);
      if (
        !/^https?:$/.test(protocol) ||
        /shopify|facebook|instagram|twitter|youtube|tiktok|pinterest|klaviyo/.test(hostname)
      )
        continue;

      return siteDomain(hostname);
    } catch {
      // Not an address.
    }
  }

  return undefined;
};

/** "Order EXAMPLE-EU#1004", "Commande #10007", "Bestellung 1001": its number. */
const numberOf = (said: string): string | undefined =>
  said.match(/(?:order|commande|bestellung|pedido|ordine|n°)\s*(?:n[°o]\.?\s*)?:?\s*([#\w-]*\d[#\w-]*)/i)?.[1] ??
  said.match(/#\s*([\w-]*\d[\w-]*)/)?.[1];

const read = (mail: Mail, url: URL) => {
  const html = mail.html ?? '';
  const number = numberOf(byClass(html, 'order-number__text')[0] ?? '') ?? numberOf(mail.subject);
  if (!number) return [];
  const prices = byClass(html, 'order-list__item-price');
  const pictures = itemPictures(html);
  const items = byClass(html, 'order-list__item-title').map((title, index) => ({
    // "× 2" is its quantity (read as "Ã— 2" from a mail whose text was sent in another encoding than it says).
    name: title.replace(/\s*(×|Ã—|x)\s*\d+\s*$/, ''),
    ...moneyOf(prices[index]),
    photo: pictures[index],
  }));
  const titles = byClass(html, 'subtotal-line__title');
  const values = byClass(html, 'subtotal-line__value');
  const total = values[titles.findIndex(title => /^(total|totale|gesamt|summe)$/i.test(title))];
  const stage = mailStage(mail.subject);
  // A parcel's mail names its items with no price: not enough for an order of its own, it only adds to one kept.
  const isOnlyStep = 'paid' !== stage && undefined === moneyOf(total).price;

  return [
    shopOrder(mail, {
      domain: shopDomainOf(mail) ?? siteDomain(url.hostname),
      number,
      shop: byClass(html, 'shop-name__text')[0] || mail.name,
      stage,
      ...(isOnlyStep ? {} : named(items.map(({name, price, photo}) => ({name, price, photo})))),
      ...moneyOf(total),
      ...trackingOf(mail),
    }),
  ];
};

export const SHOPIFY: MailReader[] = [
  {name: 'Shopify', test: mail => /order-list__item-title/.test(mail.html ?? ''), read},
];
