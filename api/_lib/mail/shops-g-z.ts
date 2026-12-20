// The readers of one shop's mails each: shops G to Z, by their mail domain. Only a mail that clearly shows a purchase
// gives an order: at least one item's name and the price paid. Anything less (an invoice, a "sent" mail with no
// prices, a mail that names the order only) gives nothing, so no order is ever made up from it.

import {named, type Fact} from '../orders.js';
import {moneyOf, textOf} from '../parse.js';
import {linesOf, linksOf, mailStage, picturesOf, shopOrder, siteDomain, type Mail, type MailReader} from './common.js';

/** An item as a mail lists it: its name, its line's price in cents, its picture. */
type Line = {name: string; price?: number; photo?: string};

/** A mail in Shopify's own layout: left to the Shopify reader, whichever shop sends it. */
const notShopify = (mail: Mail): boolean => !/order-list__item-title/.test(mail.html ?? '');

/** A price alone in a cell or on a line: "12,90 €", "€ 25.00", "5,00 $ USD", "1.5 euros", or "14.90" with its cents. */
const PRICE = /^-?\s?(?:[€$£]\s?)?\d[\d\s.,]*(?:\s?(?:€|\$|£|EUR|USD|GBP|euros?))*$/i;

/** Whether a cell or line is a price alone (a count or a phone number is not). */
const isPrice = (text: string): boolean => PRICE.test(text) && /[€$£]|EUR|USD|GBP|euro|[.,]\d{1,2}$/i.test(text);

/** A price in cents with its currency: in euros unless it names another one. */
const money = (text: string | undefined) => moneyOf(text, 'EUR');

/** What follows a label ("Total :"): the rest of its line, else the line after it. */
const valueAfter = (lines: string[], label: RegExp): string | undefined => {
  const index = lines.findIndex(line => label.test(line));
  if (index < 0) return undefined;

  return lines[index].replace(label, '').trim() || lines[index + 1];
};

/** The mail's table rows, the innermost ones only, as the text of their cells (empty cells left out). */
const rowsOf = (mail: Mail): string[][] =>
  [
    ...(mail.html ?? '')
      .replace(/<(style|script|head)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .matchAll(/<tr\b[^>]*>((?:(?!<tr\b)[\s\S])*?)<\/tr>/gi),
  ]
    .map(row =>
      [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => textOf(cell[1])).filter(Boolean),
    )
    .filter(cells => cells.length);

/** The rows that end an order's list of items: its totals, shipping and taxes. */
const TOTALS = /^(sous[- ]?total|subtotal|total|montant|frais|livraison|shipping|tva|vat|remise|discount)/i;

/**
 * The items a table lists under its header row (`header` fits one of its cells), until its totals: each row's name (its
 * longest cell that is no price or count) and its last price.
 */
const itemRows = (rows: string[][], header: RegExp): Line[] => {
  const start = rows.findIndex(row => row.some(cell => header.test(cell)));
  const items: Line[] = [];
  for (const row of start < 0 ? [] : rows.slice(start + 1)) {
    const prices = row.filter(isPrice);
    const [name] = row
      .filter(cell => !isPrice(cell) && !/^\d+$/.test(cell))
      .sort((one, other) => other.length - one.length);
    if (!name || !prices.length || TOTALS.test(row[0])) break;
    items.push({name, price: money(prices[prices.length - 1]).price});
  }

  return items;
};

/** The items with their pictures, when the mail shows one per item; as they are otherwise. */
const withPhotos = (items: Line[], photos: string[]): Line[] =>
  photos.length === items.length ? items.map((item, index) => ({...item, photo: photos[index]})) : items;

/** "EXAMPLE CYCLES" as "Example Cycles": only words in capitals change. */
const titleCase = (text: string): string =>
  text.replace(/\p{Lu}{2,}/gu, word => word.charAt(0) + word.slice(1).toLowerCase());

/** The order, only when the mail named what was bought and what it cost (a free item is no purchase). */
const sure = (fact: Fact): Fact[] => (fact.title && fact.price ? [fact] : []);

/** Google's receipts: "Order number: …", "Numéro de commande : …", "Numéro de commande Google : …", "Order: …". */
const GOOGLE_NUMBER = /^(?:order number|order|num[ée]ro de commande(?: google)?)\s*:\s*(\S+)$/i;

/** Lines among a receipt's items that are no name: a quantity, a shipping day, a date. */
const NOT_A_NAME = /^\d+$|^ships by|^\(by |\d{1,2}:\d{2}/i;

/** The lines that end a receipt's items. */
const RECEIPT_END = /^(total|montant total|shipping|livraison|tax|payment method|mode de paiement)\b|:$/i;

/**
 * Google's receipts for goods that ship (a phone bought on Google Play, a Google Store device): those that name where
 * the parcel goes. Apps, books, subscriptions, domains and other payments are no goods: left out.
 */
const google = (mail: Mail, url: URL): Fact[] => {
  const lines = linesOf(mail);
  if (!lines.some(line => /^(ship to|ships by|shipping status|adresse de livraison)\b/i.test(line))) return [];
  const at = lines.findIndex(line => GOOGLE_NUMBER.test(line));
  const number = lines[at]?.match(GOOGLE_NUMBER)?.[1];
  if (!number) return [];
  const header = lines.findIndex((line, index) => at < index && /^(price|prix)$/i.test(line));
  const items: Line[] = [];
  let name: string | undefined;
  for (const line of lines.slice((header < 0 ? at : header) + 1)) {
    if (RECEIPT_END.test(line)) break;
    if (isPrice(line)) {
      if (name) items.push({name, price: money(line).price});
      name = undefined;
    } else if (!name && !NOT_A_NAME.test(line)) name = line;
  }

  return sure(
    shopOrder(mail, {
      domain: /play/i.test(mail.name) ? 'play.google.com' : url.hostname,
      number,
      shop: mail.name || 'Google',
      stage: 'paid',
      ...named(items),
      ...money(valueAfter(lines, /^(?:montant total|total)\s*:\s*/i)),
    }),
  );
};

/** La Bécanerie: its order mails, items in a table. Its "ready" mails and invoices name no item. */
const becanerie = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number =
    valueAfter(lines, /^num[ée]ro de commande\s*:\s*/i)?.match(/^\d+$/)?.[0] ?? mail.subject.match(/n°\s*(\d+)/i)?.[1];
  if (!number) return [];

  return sure(
    shopOrder(mail, {
      domain: 'la-becanerie.com',
      number,
      shop: 'La Bécanerie',
      stage: mailStage(mail.subject),
      ...named(itemRows(rowsOf(mail), /^produit\(s\)$/i)),
      ...money(valueAfter(lines, /^total panier ttc\s*:\s*/i)),
    }),
  );
};

/**
 * momox's words for an item's state, after its title: ", Très bon état - À offrir", and since late 2026 " - Très bon
 * état - À offrir", " - D'occasion - bon état".
 */
const CONDITION =
  /,\s*[^,]*(?:occasion|état|etat|neuf)[^,]*$|\s-\s(?:d.occasion|(?:très )?bon état|état|(?:comme )?neuf)(?:\s-\s.*)?$/i;

/**
 * The items of momox's order mail: each title (its state left out) on the line above its "EAN:", then its unit price,
 * quantity and line price, the last price being its line's.
 */
const momoxItems = (lines: string[]): Line[] =>
  lines.flatMap((line, index) => {
    if (!/^EAN\s?:/i.test(lines[index + 1] ?? '')) return [];
    const after = lines.slice(index + 2);
    const end = after.findIndex(next => !isPrice(next) && !/^(\d+|quantit[ée].*|prix\b.*)$/i.test(next));
    const prices = (end < 0 ? after : after.slice(0, end)).filter(isPrice);

    return [{name: line.replace(CONDITION, ''), price: money(prices.at(-1)).price}];
  });

/** The total paid: on its label's line, or the last of the prices after it (the labels can all come first). */
const momoxTotal = (lines: string[]): string | undefined => {
  const label = /^(?:total|prix total \(tva incluse\))\s*:\s*/i;
  const index = lines.findIndex(line => label.test(line));
  if (index < 0) return undefined;
  const said = lines[index].replace(label, '').trim();
  if (said) return said;
  const after = lines.slice(index + 1);
  const end = after.findIndex(line => !isPrice(line) && !/^\d+$/.test(line));

  return (end < 0 ? after : after.slice(0, end)).filter(isPrice).at(-1);
};

/**
 * momox shop (second-hand books and media): its order mails from momox-shop.fr. Its "sent" mails list the books with no
 * prices and no parcel number: they only move on an order kept from its order mail. Its invoices (medimops.de) name the
 * order only.
 */
const momox = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = `${mail.subject}\n${lines.join('\n')}`.match(/(?:#\s*|n°\s*|commande\s+(?::\s*)?)(\d{6,})/i)?.[1];
  if (!number) return [];
  const about = {domain: 'momox-shop.fr', number, shop: 'momox shop', stage: mailStage(mail.subject)};
  if ('shipped' === about.stage) return [shopOrder(mail, about)];
  const pictures = picturesOf(mail).filter(picture => /medimops\.eu\/product\//.test(picture));

  return sure(
    shopOrder(mail, {
      ...about,
      ...named(withPhotos(momoxItems(lines), pictures)),
      ...money(momoxTotal(lines)),
    }),
  );
};

/** Probikeshop: its order mails, items in a table. Its "Suivi commande" mails name no item. */
const probikeshop = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = `${mail.subject}\n${lines.join('\n')}`.match(/commande\s*(?:n°\s*|:\s*)?(\d{5,})/i)?.[1];
  if (!number) return [];
  // "Example tyre 700x25c(123456) Couleur : Noir": the name ends at its reference.
  const items = itemRows(rowsOf(mail), /^produit\(s\)$/i).map(item => ({
    ...item,
    name: item.name.replace(/\s*\(\d+\).*$/, ''),
  }));

  return sure(
    shopOrder(mail, {
      domain: 'probikeshop.fr',
      number,
      shop: 'Probikeshop',
      stage: mailStage(mail.subject),
      ...named(items),
      ...money(valueAfter(lines, /^total\s*:\s*/i)),
    }),
  );
};

/**
 * Rue du Commerce: its marketplace's order mails (items in a table, and the seller). Its 2011 order mail lists the
 * items with no prices; its sent, carrier, invoice and cancellation mails name no item with its price.
 */
const rueDuCommerce = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = `${mail.subject}\n${lines.join('\n')}`.match(/(?:commande|RueDuCommerce-)\D{0,12}?(\d{7,})/i)?.[1];
  if (!number || /annul|r[ée]clamation|dossier|retourner|rembours|facture/i.test(mail.subject)) return [];
  const photos = picturesOf(mail).filter(picture => /\/p_\d+x\d+\//.test(picture));
  const seller = lines.join('\n').match(/^Vos articles (.+)$/m)?.[1];

  return sure(
    shopOrder(mail, {
      domain: 'rueducommerce.fr',
      number,
      shop: 'Rue du Commerce',
      stage: mailStage(mail.subject),
      ...named(withPhotos(itemRows(rowsOf(mail), /^d[ée]tails articles$/i), photos)),
      ...money(valueAfter(lines, /^montant total\s*:\s*/i)),
      ...(seller ? {person: seller} : {}),
    }),
  );
};

/**
 * VSX France (solex-motobecane.com): its order mail, each item's quantity, name and unit price. Its payment slip and
 * "sent" mail name no item, and its invoice repeats the order.
 */
const vsxFrance = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = valueAfter(lines, /^r[ée]f[ée]rence\s*:\s*/i);
  if (!number || !/^\d+$/.test(number) || /facture/i.test(mail.subject)) return [];
  const rows = rowsOf(mail);
  const start = rows.findIndex(row => row.some(cell => /^d[ée]signation$/i.test(cell)));
  const items: Line[] = [];
  for (const [count, name, unit, ...rest] of start < 0 ? [] : rows.slice(start + 1)) {
    if (rest.length || !/^\d+$/.test(count) || !unit || !isPrice(unit)) break;
    const price = money(unit).price;
    // "Example fuel filter (EX01)": the name ends before its reference.
    items.push({name: name.replace(/\s*\([^()]*\)$/, ''), price: undefined === price ? price : Number(count) * price});
  }

  return sure(
    shopOrder(mail, {
      domain: 'solex-motobecane.com',
      number,
      shop: 'VSX France',
      stage: mailStage(mail.subject),
      ...named(items),
      ...money(valueAfter(lines, /^montant total ttc\s*:\s*/i)),
    }),
  );
};

/**
 * Ulule: a pledge to a project, for a reward that ships (the mail gives a delivery address; a pledge for thanks or
 * news only is left out). Its mails give no order number, so the project's (in its picture's address) names the
 * pledge, and the project's name is its title. The mail sent once the project is funded adds that step.
 */
const ulule = (mail: Mail): Fact[] => {
  const photo = picturesOf(mail).find(picture => /img\.ulule\.com\/.*\/presales\/(?:\d\/)+\d+\//.test(picture));
  const project = photo?.match(/\/presales\/(?:\d\/)+(\d+)\//)?.[1];
  const title = mail.subject.match(/(?:au projet|to the project)\s+(.+?)\s+(?:est bien|has been|a [ée]t[ée])/i)?.[1];
  if (!project || !title) return [];
  const lines = linesOf(mail);
  const text = `${mail.subject}\n${lines.join('\n')}`;
  const ships =
    lines.some(line => /^(adresse de livraison|shipping address)$/i.test(line)) &&
    !/pas d.adresse de livraison|no shipping address/i.test(text);
  if (!ships) return [];
  const total = text.match(/total payment is (\S+)/i)?.[1] ?? lines.find(isPrice);
  const fact = shopOrder(mail, {
    domain: 'ulule.com',
    number: project,
    shop: 'Ulule',
    stage: 'paid',
    title,
    photo,
    ...money(total),
  });
  const funded = /successfully funded|a [ée]t[ée] financ[ée]|sent to the project owner/i.test(text);

  return sure(funded ? {...fact, timeline: fact.timeline?.map(step => ({...step, label: 'Project funded'}))} : fact);
};

/** Layouts other readers know (Shopify, WooCommerce, PrestaShop): left to them, whoever sends the mail. */
const LAYOUT = /order-list__item-title|woocommerce|prestashop/i;

/** Sites a mail names that are no shop's: mail, search, payments, social sites, carriers. */
const NOT_A_SHOP =
  /^(gmail|googlemail|google|hotmail|yahoo|outlook|paypal|facebook|instagram|twitter|youtube|gls-group|laposte|colissimo|mondialrelay|chronopost|dhl|ups)\./i;

/** The shop's own site, as a mail sent from its Gmail address names it ("sur example.com", "https://shop.example.fr"). */
const siteIn = (mail: Mail): string | undefined => {
  for (const text of [...linksOf(mail), ...linesOf(mail)]) {
    for (const match of text.matchAll(
      /(?<![@\w.-])(?:https?:\/\/)?((?:[a-z0-9-]+\.)+(?:com|fr|net|org|de|eu|be|shop|store))(?![\w-])/gi,
    )) {
      const domain = siteDomain(match[1]);
      if (!NOT_A_SHOP.test(domain)) return domain;
    }
  }

  return undefined;
};

/** "Votre commande N° 123456", "Votre numéro de commande est: 12/345/6": the number. */
const GMAIL_NUMBER = /(?:commande|order)\s*(?:n°|no\.?|#|number|num[ée]ro)?\s*(?:est)?\s*:?\s*([A-Z0-9]*\d[\w/-]*)/i;

/**
 * Mails from Gmail addresses: small shops that send their order mails from one. Read only when the mail is clearly an
 * order (its number, its items, a total) and names the shop's site; replies, forwards and mails from people are left
 * alone.
 */
const gmail = (mail: Mail): Fact[] => {
  if (/^(re|fwd?|tr)\s*:/i.test(mail.subject)) return [];
  const lines = linesOf(mail);
  const text = lines.join('\n');
  if (/forwarded message|message transf[ée]r[ée]/i.test(text)) return [];
  const number = text.match(GMAIL_NUMBER)?.[1];
  const domain = siteIn(mail);
  if (!number || !domain) return [];
  // "• Example nut (réf : 1234 ) : 2.5 €": the item, without its reference, and its price.
  const bullets = lines.flatMap(line => {
    const match = line.match(/^(?:•|&bull;)\s*(.+)\s:\s*(\d[\d.,]*\s*(?:€|euros?))$/i);

    return match ? [{name: match[1].replace(/\s*\(r[ée]f\b[^)]*\)/i, '').trim(), price: money(match[2]).price}] : [];
  });
  const said = mail.subject.match(/\b(?:chez|à|at|from)\s+(.+?)\s*!?$/i)?.[1];

  return sure(
    shopOrder(mail, {
      domain,
      number,
      shop: titleCase((mail.name || said || domain).replace(/\.(com|fr|net|org)$/i, '')),
      stage: mailStage(mail.subject),
      ...named([
        ...itemRows(rowsOf(mail), /^(description|articles?|produits?|produit\(s\)|d[ée]signation)$/i),
        ...bullets,
      ]),
      ...money(valueAfter(lines, /^total\s*:\s*/i)),
    }),
  );
};

/**
 * LDLC: its order mail ("Votre commande sur LDLC.com") lists each item under the "Tarif" header, its options after it,
 * then the total; its "Notification d'expedition" names the parcel and its carrier. Its invoices name the order only.
 */
const ldlc = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = lines.join('\n').match(/commande\s+([0-9]{6,}[A-Z]?)\b/)?.[1];
  if (!number) return [];
  const about = {domain: 'ldlc.com', number, shop: 'LDLC'};
  const parcel = lines.join(' ').match(/le colis\s+(\d{6,})\s+par\s+(.+?)\s*,/i);
  if (parcel) return [shopOrder(mail, {...about, stage: 'shipped', trackingNumber: parcel[1], carrier: parcel[2]})];
  const start = lines.findIndex(line => /^tarif$/i.test(line));
  const name = start < 0 ? undefined : lines[start + 1];

  return sure(
    shopOrder(mail, {...about, stage: 'paid', ...named(name ? [name] : []), ...money(valueAfter(lines, /^total$/i))}),
  );
};

/** Massdrop (now Drop): its "drop complete" mail is the receipt, "1 ×" then the item, then its total in dollars. */
const massdrop = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = `${mail.subject}\n${lines.join('\n')}`.match(/\b(MD-\d+-\d+)\b/)?.[1];
  const count = lines.findIndex(line => /^\d+\s*×$/.test(line));
  if (!number || count < 0) return [];

  return sure(
    shopOrder(mail, {
      domain: 'massdrop.com',
      number,
      shop: 'Massdrop',
      stage: 'paid',
      ...named([lines[count + 1]]),
      ...moneyOf(valueAfter(lines, /^total$/i), 'USD'),
    }),
  );
};

/** Pixmania: its order mail ("Prise en compte de votre commande N° …") lists the items under "Total par produit". */
const pixmania = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = `${mail.subject}\n${lines.join('\n')}`.match(/commande\s*(?:n°|:)?\s*:?\s*([A-Z]{3}\d{6,})/i)?.[1];
  const start = lines.findIndex(line => /^total par produit$/i.test(line));
  if (!number || start < 0) return [];
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^(taxe|total|frais)/i.test(line)) break;
    if (!/€/.test(line) && !/^\d+$/.test(line)) items.push(titleCase(line));
  }

  return sure(
    shopOrder(mail, {
      domain: 'pixmania.com',
      number,
      shop: 'Pixmania',
      stage: 'paid',
      ...named(items),
      ...money(valueAfter(lines, /^total ttc$/i)),
    }),
  );
};

/**
 * Son-Vidéo.com: its order mails ("Votre commande …") list each item as "1 x <name> : <price>" (on one line until 2016,
 * then over several), then "Montant total". Its sent mails and invoices name no order number, or no price.
 */
const sonVideo = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = `${mail.subject}\n${lines.join('\n')}`.match(
    /(?:n[o°]\s*de\s*commande\s*:|commande)\s*(\d{6,})/i,
  )?.[1];
  if (!number || !/commande/i.test(mail.subject) || /facture/i.test(mail.subject)) return [];
  const basket = lines.join(' ').match(/contenu du panier\s*:(.*?)montant/i)?.[1] ?? '';
  const items = [...basket.matchAll(/\d+\s*x\s+(.+?)\s*:\s*([\d\s.,]+\s*€)/g)].map(item => ({
    name: item[1].trim(),
    price: money(item[2]).price,
  }));

  return sure(
    shopOrder(mail, {
      domain: 'son-video.com',
      number,
      shop: 'Son-Vidéo.com',
      stage: 'paid',
      ...named(items),
      ...money(lines.join(' ').match(/montant total\s*:\s*([\d\s.,]+\s*€)/i)?.[1]),
    }),
  );
};

/** Shops whose kept mails name no item with its price: left alone, so no other reader makes up an order from them. */
const leftAlone = (): Fact[] => [];

export const SHOPS_G_Z: MailReader[] = [
  {name: 'Gmail senders', from: /(^|\.)gmail\.com$/, test: mail => !LAYOUT.test(mail.html ?? ''), read: gmail},
  {name: 'Google', from: /(^|\.)google\.com$/, test: mail => /receipt|re[çc]u/i.test(mail.subject), read: google},
  {name: 'La Bécanerie', from: /(^|\.)la-becanerie\.com$/, test: notShopify, read: becanerie},
  {name: 'LDLC', from: /(^|\.)ldlc\.com$/, test: notShopify, read: ldlc},
  {name: 'Massdrop', from: /(^|\.)massdrop\.com$/, read: massdrop},
  {name: 'Son-Vidéo.com', from: /(^|\.)son-video\.com$/, test: notShopify, read: sonVideo},
  {name: 'Pixmania', from: /(^|\.)pixmania\.com$/, test: notShopify, read: pixmania},
  {name: 'momox', from: /(^|\.)(momox-shop\.fr|momox\.de|medimops\.de)$/, test: notShopify, read: momox},
  {name: 'Probikeshop', from: /(^|\.)probikeshop\.fr$/, test: notShopify, read: probikeshop},
  {name: 'Rue du Commerce', from: /(^|\.)rueducommerce\.(com|fr)$/, test: notShopify, read: rueDuCommerce},
  {
    name: 'Cdiscount',
    from: /(^|\.)servicenotification\.net$/,
    test: mail => /cdiscount/i.test(`${mail.from} ${mail.name}`),
    // Colisée reads Cdiscount's orders on its site, steps included: its mails add nothing.
    read: leftAlone,
  },
  {name: 'VSX France', from: /(^|\.)solex-motobecane\.com$/, test: notShopify, read: vsxFrance},
  {name: 'Ulule', from: /(^|\.)ulule\.com$/, read: ulule},
  // Zoomalia: its order mails name the order only; its items and price are in your account on its site.
  {name: 'Zoomalia', from: /(^|\.)zoomalia\.com$/, test: notShopify, read: leftAlone},
];
