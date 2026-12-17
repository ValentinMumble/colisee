// The readers of one shop's mails each: shops A to F, by their mail domain.

import {named, type Fact, type Stage} from '../orders.js';
import {moneyOf, textOf} from '../parse.js';
import {stageOf} from '../shops/common.js';
import {linesOf, linksOf, mailStage, picturesOf, shopOrder, trackingOf, type Mail, type MailReader} from './common.js';

/** A mail in Shopify's own layout: left to the Shopify reader, whichever shop sends it. */
const notShopify = (mail: Mail): boolean => !/order-list__item-title/.test(mail.html ?? '');

/** The line `offset` lines after the first one that fits `label`. */
const lineAfter = (lines: string[], label: RegExp, offset = 1): string | undefined => {
  const index = lines.findIndex(line => label.test(line));

  return index < 0 ? undefined : lines[index + offset];
};

/** A price alone on its line: "14,06 EUR", "€12.83", "$8.37", "130,00 €", "139,06 €*". */
const PRICE_LINE = /^-?\s?(?:[€$£]\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:€|EUR|USD|GBP|CHF))\s?\*?$/;

/** "EXAMPLE SHOP (NANTES)" as "Example Shop (Nantes)": only words in capitals change. */
const titleCase = (text: string): string =>
  text.replace(/\p{Lu}{2,}/gu, word => word.charAt(0) + word.slice(1).toLowerCase());

/** The items with their pictures, in order, when the mail shows one per item; as they are otherwise. */
const withPhotos = <Line extends object>(items: Line[], photos: string[]): (Line & {photo?: string})[] =>
  items.map((item, index) => (photos.length === items.length ? {...item, photo: photos[index]} : item));

/**
 * adidas: the order mail (each item above its price, colour and size) and the return mails. A return asked for means
 * the parcel came; one on its way back, or refunded, ends the order as cancelled.
 */
const adidas = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = lines
    .join('\n')
    .match(
      /(?:num[ée]ro de la commande|commande n°|order number|order no\.?|bestellnummer)\s*:?\s*([A-Z]{2,4}\d{6,})/i,
    )?.[1];
  if (!number) return [];
  const items = lines.flatMap((line, index) =>
    /^(couleurs?|colou?rs?|farbe)\s*:/i.test(line) && 2 <= index && PRICE_LINE.test(lines[index - 1])
      ? [{name: lines[index - 2], ...moneyOf(lines[index - 1])}]
      : [],
  );
  const photos = picturesOf(mail).filter(picture => /assets\.adidas\.com\/images\//.test(picture));
  const returned = /retour|return|rücksend/i.test(mail.subject);
  const stage: Stage = returned
    ? /en route|on (its|the) way|re[çc]u|received|rembours|refund/i.test(mail.subject)
      ? 'cancelled'
      : 'delivered'
    : mailStage(mail.subject);

  return [
    shopOrder(mail, {
      domain: 'adidas.com',
      number,
      shop: 'adidas',
      stage,
      ...named(withPhotos(items, photos)),
      ...moneyOf(lineAfter(lines, /^total$/i)),
      ...(returned ? {} : trackingOf(mail)),
    }),
  ];
};

/**
 * Bandcamp's receipts for records and other merch that ships, numbered by their transaction (in the links'
 * payment_id). Music bought to download only is left out, and so are the "on its way" mails, which name no
 * transaction. An item is named "Artist - Album": a record's line reads "Album, Record's name".
 */
const bandcamp = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const links = linksOf(mail);
  const number =
    links.map(link => link.match(/[?&]payment_id=(\d+)/)?.[1]).find(Boolean) ??
    lineAfter(lines, /transaction ID|transaction de Bandcamp/i)?.match(/^\d+$/)?.[0];
  if (!number || !links.some(link => /\/physical_orders\b/.test(link))) return [];
  const html = mail.html ?? '';
  const found = [...html.matchAll(/<strong>([\s\S]*?)<\/strong>\s*,\s*(?:by|from|de|par|von|di)\s+([^<]+)/g)];
  const items = found.map((match, index) => {
    const start = match.index ?? 0;
    const said = textOf(match[1]);
    const album = said.split(', ')[0].replace(/^"(.*)"$/, '$1');
    const rest = textOf(html.slice(start + match[0].length, found[index + 1]?.index ?? html.length));
    const photo = [...html.slice(0, start).matchAll(/<img\b[^>]*\bsrc="([^"]*bcbits\.com\/img\/[^"]*)"/g)].pop()?.[1];

    return {
      name: `${textOf(match[2])} - ${album}`,
      ...moneyOf(rest.match(/[€$£]?\s?\d[\d.,]*\s?[A-Z]{3}\b/)?.[0]),
      photo,
    };
  });
  const total = lines.findIndex(line => /^total\s*:$/i.test(line));
  const code = /^[A-Z]{3}$/.test(lines[total + 2] ?? '') ? lines[total + 2] : '';
  const seller = mail.name.split(' / ')[1]?.trim();

  return [
    shopOrder(mail, {
      domain: 'bandcamp.com',
      number,
      shop: 'Bandcamp',
      stage: mailStage(mail.subject),
      ...named(items),
      ...(total < 0 ? {} : moneyOf(`${lines[total + 1]} ${code}`)),
      ...(seller ? {person: seller} : {}),
    }),
  ];
};

/**
 * Bike-Mailorder's own mails (Shopware): the order mail lists each item as brand, name and article code over its
 * quantity and price (a free gift at a negative price is left out); a bike's shipping mail gives the carrier's
 * shipment number.
 */
const bikeMailorder = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const text = lines.join('\n');
  const number = `${mail.subject}\n${text}`.match(
    /(?:num[ée]ro de commande|order number|bestellnummer)\s*:?\s*(\d{5,})/i,
  )?.[1];
  if (!number) return [];
  const items = lines.flatMap((line, index) => {
    if (!/^(quantit[ée]|quantity|anzahl|menge)\s*:/i.test(line)) return [];
    const parts: string[] = [];
    for (let back = index - 2; 0 <= back && parts.length < 3 && !lines[back].includes(':'); back--) {
      parts.unshift(lines[back]);
    }
    const price = lines[index + 1]?.match(/^(?:prix|price|preis)\s*:\s*(.+)$/i)?.[1];

    return parts.length && !price?.startsWith('-') ? [{name: parts.join(' '), ...moneyOf(price)}] : [];
  });
  const photos = picturesOf(mail).filter(picture => /imgbo\.lt\/media\//.test(picture));
  const totalAt = lines.findIndex(line => /^(somme totale|gesamtsumme|total amount|grand total)\s*:?$/i.test(line));
  const total = 0 <= totalAt ? lines.slice(totalAt + 1).find(line => PRICE_LINE.test(line)) : undefined;
  const shipment = text.match(/(?:shipment number|sendungsnummer|num[ée]ro d'envoi)\s*:?\s*(\d{6,})/i)?.[1];

  return [
    shopOrder(mail, {
      domain: 'bike-mailorder.de',
      number,
      shop: 'Bike-Mailorder',
      stage: shipment ? 'shipped' : mailStage(mail.subject),
      ...named(withPhotos(items, photos)),
      ...moneyOf(total),
      ...trackingOf(mail),
      ...(shipment ? {trackingNumber: shipment, ...(/\bDHL\b|dhl\.com/i.test(text) ? {carrier: 'DHL'} : {})} : {}),
    }),
  ];
};

/** A line that only tells an item's option: "Couleur: black", "Taille: XL/XXL". */
const OPTION_LINE = /^[^:]{1,25}:\s*\S/;

/** Bike24's order mails: each item's name, its options, its quantity, then its price. */
const bike24 = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = `${mail.subject}\n${lines.join('\n')}`.match(
    /(?:commande n°|num[ée]ro de commande|order (?:no\.?|number)|bestellnummer|bestellung nr\.?)\s*:?\s*(\d{6,})/i,
  )?.[1];
  if (!number) return [];
  const items = lines.flatMap((line, index) => {
    if (!/^(nombre|quantity|anzahl|menge|quantit[àa]|cantidad)\s*:/i.test(line)) return [];
    let back = index - 1;
    while (0 < back && OPTION_LINE.test(lines[back])) back--;
    const price = PRICE_LINE.test(lines[index + 1] ?? '') ? lines[index + 1] : undefined;

    return 0 <= back ? [{name: lines[back], ...moneyOf(price)}] : [];
  });
  const photos = picturesOf(mail).filter(picture => /images\.bike24\.com\/media\//.test(picture));

  return [
    shopOrder(mail, {
      domain: 'bike24.com',
      number,
      shop: 'Bike24',
      stage: mailStage(mail.subject),
      ...named(withPhotos(items, photos)),
      ...moneyOf(lineAfter(lines, /^(total|gesamt(summe)?|summe)\b/i)),
      ...trackingOf(mail),
    }),
  ];
};

/** dbrand's receipts (each skin as device, area and material over its price and quantity) and its "released" mails. */
const dbrand = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const text = lines.join('\n');
  const number =
    mail.subject.match(/order\s*#\s*(\d+)/i)?.[1] ?? lineAfter(lines, /^order number\b/i)?.match(/^#?(\d+)$/)?.[1];
  if (!number) return [];
  const start = lines.findIndex(line => /^products\b/i.test(line));
  const end = lines.findIndex(line => /^totals\b/i.test(line));
  const items: {name: string; price?: number}[] = [];
  let block: string[] = [];
  for (const line of 0 <= start ? lines.slice(start + 1, end < start ? undefined : end) : []) {
    if (/^(device|coverage|area|skin|material|price|quantity)$/i.test(line)) continue;
    if (!/^x\s*\d+$/i.test(line)) {
      block.push(line);
      continue;
    }
    const price = PRICE_LINE.test(block[block.length - 1] ?? '') ? block.pop() : undefined;
    const name = block.filter(part => !part.includes(':')).join(' ');
    if (name) items.push({name, ...moneyOf(price)});
    block = [];
  }
  const shipped = /released from our warehouse|has (been )?shipped|is on (its|the) way/i.test(text);

  return [
    shopOrder(mail, {
      domain: 'dbrand.com',
      number,
      shop: 'dbrand',
      stage: shipped ? 'shipped' : mailStage(mail.subject),
      ...named(items),
      ...moneyOf(text.match(/order total:?\s*([$€£]\s?[\d.,]+|[\d.,]+\s?[$€£])/i)?.[1]),
      ...trackingOf(mail),
    }),
  ];
};

/**
 * Discogs Marketplace: the new order, the seller's invoice (with shipping) and the status mails, all naming the order
 * number. An item reads "Artist - Title (Format) (Label - Catalog number)": the label part is dropped. The price is
 * the order's total once the invoice gives it, the items' until then.
 */
const discogs = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const text = lines.join('\n');
  const number = mail.subject.match(/order\s*#\s*([\d-]+)/i)?.[1] ?? text.match(/order:?\s*#\s*([\d-]+)/i)?.[1];
  if (!number) return [];
  const items = lines.flatMap((line, index) => {
    if (!/^item id\s*:/i.test(line) || index < 1) return [];
    const price = lines.slice(index + 1).find(next => PRICE_LINE.test(next));

    return [{name: lines[index - 1].replace(/\s*\([^()]*\)$/, ''), ...moneyOf(price)}];
  });
  const status = text.match(/status (?:of this order )?(?:has been |was )?(?:changed|updated) to:?\s*([^\n.]+)/i)?.[1];
  const seller =
    text.match(/purchase from (.+?) via Discogs/i)?.[1] ?? text.match(/order #\S+ from (.+?) has been/i)?.[1];

  return [
    shopOrder(mail, {
      domain: 'discogs.com',
      number,
      shop: 'Discogs',
      stage: stageOf(status ?? mail.subject.split(/\s+-\s+order\s*#/i)[0]),
      ...named(items),
      ...moneyOf(lineAfter(lines, /^total for this order\s*:?$/i) ?? lineAfter(lines, /^subtotal of items\s*:?$/i)),
      ...(seller ? {person: seller} : {}),
      ...trackingOf(mail),
    }),
  ];
};

/**
 * Dr. Martens: the web shop's order mails (each item above its product code), and the e-receipts of its stores (a
 * till receipt: "NAME SIZE QTY PRICE TOTAL" lines), bought and taken at once.
 */
const drMartens = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const text = lines.join('\n');
  const receipt = text.match(/receipt no\s*:?\s*(\d[\d-]{5,})/i)?.[1];
  if (receipt) {
    const items = lines.flatMap(line => {
      const match = line.match(/^(.+?)(?:\s+\S+)?\s+\d+\s+€\s?[\d.,]+\s+(€\s?[\d.,]+)$/);

      return match ? [{name: titleCase(match[1]), ...moneyOf(match[2])}] : [];
    });

    return [
      shopOrder(mail, {
        domain: 'drmartens.com',
        number: receipt,
        shop: 'Dr. Martens',
        stage: 'done',
        ...named(items),
        ...moneyOf(text.match(/^total\s+(€\s?[\d.,]+)$/im)?.[1]),
      }),
    ];
  }
  const number = `${mail.subject}\n${text}`.match(
    /(?:commande|order(?: number)?(?: is)?|num[ée]ro de commande est le)\s*:?\s*(\d{6,})/i,
  )?.[1];
  if (!number) return [];
  const items = lines.flatMap((line, index) =>
    /^(code produit|product code|produktcode)\s*:?$/i.test(line) && 1 <= index ? [lines[index - 1]] : [],
  );
  const photos = picturesOf(mail).filter(picture => /\/drmartens\/\d+\.\d+\.jpg/.test(picture));

  return [
    shopOrder(mail, {
      domain: 'drmartens.com',
      number,
      shop: 'Dr. Martens',
      stage: mailStage(mail.subject),
      ...named(
        withPhotos(
          items.map(name => ({name})),
          photos,
        ),
      ),
      ...moneyOf(lineAfter(lines, /^total\s*:$/i)),
      ...trackingOf(mail),
    }),
  ];
};

/** An amount as BrickLink writes it ("EUR 1.56", "US $1,250.00"), in cents; a part's can have three decimals. */
const brickLinkMoney = (text: string | undefined): {price?: number; currency?: string} => {
  const amount = text?.match(/\d[\d,]*(?:\.\d+)?/)?.[0];

  return amount ? {price: Math.round(Number(amount.replace(/,/g, '')) * 100), currency: moneyOf(text).currency} : {};
};

/**
 * BrickLink: the order mail and the seller's invoice, in plain text, each with its parts ("[Used] Black Plate 2 x 4 (x4)
 * ..... EUR 0.39 each = EUR 1.56") and its grand total; one without it (shipping still to be added), or at zero, is left out. Its
 * "has been shipped" mail, in the seller's own words, only moves the order on.
 */
const brickLink = (mail: Mail): Fact[] => {
  const number = mail.subject.match(/^(?:invoice for )?bricklink order #(\d+)/i)?.[1];
  if (!number) return [];
  const order = {
    domain: 'bricklink.com',
    number,
    shop: 'BrickLink',
    url: `https://www.bricklink.com/orderDetail.asp?ID=${number}`,
  };
  if (/\bshipped$/i.test(mail.subject.trim()))
    return [shopOrder(mail, {...order, stage: 'shipped', ...trackingOf(mail)})];
  if (!/^invoice for|\b(?:purchased|buys lego\S*) from\b/i.test(mail.subject)) return [];
  const lines = linesOf(mail);
  const total = brickLinkMoney(lines.find(line => /^grand total:/i.test(line)));
  const items = lines.flatMap(line => {
    const [, name, cost] = line.match(/^\[(?:new|used)\] (.+?) \(x\d+\) \.{3,}.* each = (.+)$/i) ?? [];

    return name ? [{name, ...brickLinkMoney(cost)}] : [];
  });
  if (!total.price || 0 === items.length) return [];
  // The buyer's details come first: the store is the seller's.
  const person = lines
    .filter(line => /^bricklink store name:/i.test(line))
    .at(-1)
    ?.replace(/^[^:]+:\s*/, '');

  return [shopOrder(mail, {...order, stage: 'paid', ...named(items), ...total, ...(person ? {person} : {})})];
};

export const SHOPS_A_F: MailReader[] = [
  {name: 'adidas', from: /(^|\.)adidas\.com$/, test: notShopify, read: adidas},
  {name: 'Bandcamp', from: /(^|\.)bandcamp\.com$/, test: notShopify, read: bandcamp},
  {name: 'Bike-Mailorder', from: /(^|\.)bike-mailorder\.(de|com)$/, test: notShopify, read: bikeMailorder},
  {name: 'Bike24', from: /(^|\.)bike24\.(net|com|de|fr)$/, test: notShopify, read: bike24},
  {name: 'BrickLink', from: /(^|\.)bricklink\.com$/, read: brickLink},
  {name: 'dbrand', from: /(^|\.)dbrand\.com$/, test: notShopify, read: dbrand},
  {name: 'Discogs', from: /(^|\.)discogs\.com$/, test: notShopify, read: discogs},
  {name: 'Dr. Martens', from: /(^|\.)drmartens\.com$/, test: notShopify, read: drMartens},
];
