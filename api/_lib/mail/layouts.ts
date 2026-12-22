// The layouts several shops share, other than Shopify's own (shopify.ts): PrestaShop's, WooCommerce's and Magento's
// order mails, Big Cartel's, and the mails of Shopify and Wix shops with a theme of their own. PayPal's receipts are left
// out (PAYPAL says why). A mail gives an order only when it names at least one item and the price paid: one that does
// not (a payment notice, a "sent" mail, a receipt) gives nothing, rather than a guess.

import {decodeEntities} from '../entities.js';
import {named, type Fact, type Stage} from '../orders.js';
import {moneyOf, textOf} from '../parse.js';
import {linesOf, linksOf, mailStage, shopOrder, siteDomain, trackingOf, type Mail, type MailReader} from './common.js';

/** An item as a mail shows it: its name, its line's price in cents, its picture. */
type Line = {name: string; price?: number; photo?: string};

/** Starts the line of a picture in `picturedLines` (a character no mail writes): its address follows. */
const PICTURE = '\uE000';

/**
 * The mail as text lines (linesOf), with its HTML comments gone (a review widget leaves one open in a product table)
 * and each picture on a line of its own: PICTURE, then its address.
 */
const picturedLines = (mail: Mail): string[] =>
  linesOf({
    ...mail,
    html:
      mail.html
        ?.replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi, `\n${PICTURE}$1\n`) ?? null,
  });

/** The mail as text lines, its comments and pictures gone. */
const textLines = (mail: Mail): string[] => picturedLines(mail).filter(line => !line.startsWith(PICTURE));

/** A line that is a price and nothing else: "23,99 €", "€ 6.12", "EUR 71,49", "43.98 EUR TTC", "28.50". */
const PRICE =
  /^(?:(?:EUR|USD|GBP|CHF)\s*)?[-–]?\s*[€£$]?\s*-?\s*\d[\d  .,]*\s*(?:[€£$]|EUR|USD|GBP|CHF)?(?:\s*(?:EUR|USD|GBP|CHF|TTC|HT))?$/i;

/** A price line: its currency or its cents tell it from a quantity ("1") or a year. */
const isPrice = (line: string | undefined): boolean =>
  undefined !== line && PRICE.test(line) && /[€£$]|\b(?:EUR|USD|GBP|CHF)\b|\d[.,]\d{2}(?!\d)/i.test(line);

/** A line without its label: "Total: €5.25" as "€5.25", "Price: 35 EUR" as "35 EUR". */
const unlabelled = (line: string): string => line.replace(/^[^\d€£$:]{1,30}:\s*/, '');

/**
 * The price a label gives, on its own line ("Total: €41.50") or on the next ("Total", then "€41.50"): the first label
 * that gives one, or the last (`last`) when items carry the same label above the order's total.
 */
const priceAfter = (lines: string[], label: RegExp, last = false): string | undefined => {
  const prices = lines.flatMap((line, index) => {
    const said = line.match(label);
    if (!said) return [];
    const rest = line.slice(said[0].length).trim();
    const price = rest ? rest : lines[index + 1];

    return isPrice(price) ? [price] : [];
  });

  return last ? prices.at(-1) : prices[0];
};

/** A mail you forwarded ("Fwd:", "TR:"): the shop's own mail is inside it. */
const isForwarded = (mail: Mail): boolean => /^\s*(fwd?|tr)\s*:/i.test(mail.subject);

/** Senders that are no shop's: mail services, and the domain Shopify sends from for its shops. */
const MAIL_SERVICES =
  /(^|\.)(gmail\.com|googlemail\.com|hotmail\.\w+|outlook\.\w+|live\.\w+|yahoo\.\w+|icloud\.com|me\.com|shopifyemail\.com)$/;

/** The sender's site, unless the mail went through a mail service or was forwarded. */
const senderDomain = (mail: Mail, url: URL): string | undefined =>
  isForwarded(mail) || MAIL_SERVICES.test(url.hostname) ? undefined : siteDomain(url.hostname);

/** Hosts that are no shop's own: shop software, payment, mail sending and tracking, social sites, carriers. */
const NOT_SHOP =
  /prestashop|woocommerce|wordpress|w\.org$|shopify|bigcartel|paypal|stripe|klaviyo|klclick|pstmrk|sendgrid|mailchimp|list-manage|mcusercontent|mjt\.lu$|mailjet|sendinblue|brevo|sendibt|hubspot|mandrillapp|mailgun|sparkpost|awstrack|omniaut|soundest|facebook|instagram|twitter|^x\.com$|youtube|tiktok|pinterest|linkedin|google|apple\.com$|trustpilot|netreviews|avis-verifies|laposte|colissimo|chronopost|mondialrelay|dpd\.|gls-|ups\.com$|dhl|fedex|tnt\.|colisprive|relaiscolis|17track|aftership/i;

/** The sites the mail links to that may be the shop's, in order (`orders`: its links to an /orders/ page only). */
const linkedDomains = (mail: Mail, orders = false): string[] =>
  linksOf(mail).flatMap(link => {
    try {
      const {protocol, hostname, pathname} = new URL(link);
      if (!/^https?:$/.test(protocol) || NOT_SHOP.test(hostname) || (orders && !/\/orders\//.test(pathname))) return [];

      return [siteDomain(hostname)];
    } catch {
      return [];
    }
  });

/** Letters and digits only, in lower case: "Ass Savers" as "asssavers". */
const compact = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();

/**
 * The shop's name: the one it signs with, when it looks like its domain ("Magnum Photos" for magnumphotos.com); else
 * the domain's ("Shapeheart" for a mail signed with a first name).
 */
const shopNameOf = (name: string, domain: string): string => {
  const label = domain.split('.')[0];
  const said = compact(name);
  if (said && (said.includes(compact(label)) || compact(label).includes(said))) return name.trim();

  return label.charAt(0).toUpperCase() + label.slice(1);
};

/** An item's name without its options: "Mug - Couleur : Bleu- Taille : L" and "Mug -" as "Mug". */
const withoutOptions = (name: string): string =>
  name
    .replace(/\s+-\s+[^-:]+:\s*.+$/, '')
    .replace(/\s*-\s*$/, '')
    .trim();

/**
 * The purchase an order mail tells: named after its items, priced at its total (euros unless it says otherwise),
 * at the stage its subject tells, with the parcel's tracking when it gives one. Nothing when it names no item or no
 * total.
 */
const orderOf = (
  mail: Mail,
  order: {domain: string; number: string; shop: string; items: Line[]; total?: string; stage?: Stage},
): Fact[] => {
  const {domain, number, shop, items, total, stage} = order;
  const titled = named(items);
  const paid = moneyOf(total);
  if (!titled.title || undefined === paid.price) return [];

  return [
    shopOrder(mail, {
      domain,
      number,
      shop,
      stage: stage ?? mailStage(mail.subject),
      ...titled,
      ...paid,
      ...trackingOf(mail),
    }),
  ];
};

/**
 * PrestaShop's reference ("Commande : ABCDEFGHI passée le", "Order: #012345 placed on", "ayant pour référence
 * JKLMNOPQR"): capitals or digits, never a word that follows "commande" ("validée").
 */
const prestaNumberOf = (lines: string[]): string | undefined => {
  for (const line of lines) {
    for (const match of line.matchAll(
      /\b(?:commande|order|r[ée]f[ée]rence|reference)\s*(?:n[°o]\.?)?\s*:?\s*#?\s*([A-Za-z0-9_]{5,})(?=$|[\s,.;:)!-])/gi,
    )) {
      if (match[1] === match[1].toUpperCase()) return match[1];
    }
  }

  return undefined;
};

/** Lines between an item's name and its price that are no name: a price, a count, a review widget's "5", "avis". */
const NOT_NAME = /^(?:\d+\s*)?(?:avis|reviews?|notes?)?$/i;

/**
 * PrestaShop's items, from its product table read as lines: each row its reference (some have none), its name, its
 * unit price (the old one first when reduced), its quantity ("1", "x1"), and its total.
 */
const prestaItems = (lines: string[]): Line[] =>
  lines.flatMap((line, index) => {
    if (!/^x?\s*\d{1,4}$/i.test(line) || !isPrice(lines[index - 1]) || !isPrice(lines[index + 1])) return [];
    let at = index - 1;
    while (0 < at && (isPrice(lines[at]) || NOT_NAME.test(lines[at]))) at--;
    const name = withoutOptions(lines[at]);

    return name ? [{name, ...moneyOf(lines[index + 1])}] : [];
  });

/**
 * PrestaShop's "[Shop] Confirmation de commande": its reference, items and total. Its other mails ("Paiement accepté",
 * "Expédié") name no item, and give nothing.
 */
const readPrestaShop = (mail: Mail, url: URL): Fact[] => {
  const lines = textLines(mail);
  const number = prestaNumberOf(lines);
  if (!number) return [];
  // "[Vis Express - Vente de visserie]": the shop, without its tagline.
  const bracketed = decodeEntities(mail.subject.match(/^\s*\[([^\]]+)\]/)?.[1] ?? '').replace(/\s+-\s+.*$/, '');
  const thanked = lines.join('\n').match(/vos achats sur (.+?)\s*!?$/im)?.[1];

  return orderOf(mail, {
    domain: linkedDomains(mail)[0] ?? siteDomain(url.hostname),
    number,
    shop: bracketed || thanked || mail.name,
    items: prestaItems(lines),
    total: priceAfter(lines, /^total\s*(?:pay[ée]|paid|ttc)(?:\s*ttc)?\s*:?/i),
  });
};

/** WooCommerce's items: its `order_item` rows (name, quantity, price), not the parts listed under a bundle. */
const wooItems = (html: string): Line[] =>
  [...html.matchAll(/<tr\b[^>]*\bclass="([^"]*\border_item\b[^"]*)"[^>]*>([\s\S]*?)<\/tr>/gi)]
    .filter(([, classes]) => !/child|component_table_item/.test(classes))
    .flatMap(([, , row]) => {
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => cell[1]);
      const first = cells[0] ?? '';
      // Its options ("Size: L"), quantity and reference are listed under its name.
      const name = textOf(
        first.replace(
          /<(ul|dl|ol)\b[\s\S]*?<\/\1>|<(\w+)\b[^>]*\bclass="[^"]*(?:quantity|meta|sku)[^"]*"[^>]*>[\s\S]*?<\/\2>/gi,
          ' ',
        ),
      );
      const photo = first.match(/<img\b[^>]*\bsrc="([^"]+)"/i)?.[1];

      return name ? [{name, ...moneyOf(textOf(cells.at(-1))), ...(photo ? {photo: decodeEntities(photo)} : {})}] : [];
    });

/** WooCommerce's total: its "Total:" row (any language), not "Subtotal:". */
const wooTotal = (html: string): string | undefined => {
  for (const match of html.matchAll(/<th\b[^>]*>((?:(?!<\/?t[hd]\b)[\s\S])*)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi)) {
    if (/^(total|totalt|totale|gesamt(summe)?|summe)\s*:?$/i.test(textOf(match[1]))) return textOf(match[2]);
  }

  return undefined;
};

/**
 * The heading over its items, "[Order #1001] (March 2, 2026)", "[Commande n°fr10002]" or "Order #1003 (2 March 2026)";
 * else "Order number: 100004", or the subject's "#1001".
 */
const wooNumberOf = (lines: string[], subject: string): string | undefined =>
  lines
    .map(
      line =>
        line.match(
          /^\[?\s*(?:order|commande|bestellung|pedido|ordine|beställning|tilaus)\s*(?:n[°o]\.?\s*)?#?\s*([\w-]*\d[\w-]*)\s*(?:\]|\(|$)/i,
        )?.[1] ?? line.match(/^(?:order number|num[ée]ro de commande)\s*:?\s*#?\s*([\w-]+)/i)?.[1],
    )
    .find(Boolean) ?? subject.match(/#\s*([\w-]*\d[\w-]*)/)?.[1];

/**
 * The shop's name as its subjects give it ("Your Bello Cyclist™ order receipt", "[OriginHobbies] order #1001",
 * "Votre commande sur Koumm a été reçue"), without a tagline after "|".
 */
const wooShopOf = (subject: string): string | undefined =>
  [/^\s*\[([^\]]+)\]/, /^\s*your (.+?) order\b/i, /commande sur (.+?) a été/i, /^\s*votre (.+?) commande\b/i]
    .map(pattern => subject.match(pattern)?.[1])
    .find(Boolean)
    ?.split(' | ')[0]
    .replace(/[™®]/g, '')
    .trim();

/**
 * The parcel a WooCommerce shop's tracking plugin shows above the items ("Tracking Information", the carrier, its
 * number), when the mail links to no carrier's page.
 */
const wooTracking = (lines: string[]): Pick<Fact, 'carrier' | 'trackingNumber'> => {
  const start = lines.findIndex(line => /^(tracking information|informations de suivi)$/i.test(line));
  if (0 > start) return {};
  const near = lines.slice(start + 1, start + 8);
  const at = near.findIndex(line => /^[A-Z0-9]{8,30}$/.test(line) && /\d/.test(line));
  if (0 > at) return {};
  const carrier = near[at - 1];

  return {
    trackingNumber: near[at],
    ...(carrier && !carrier.startsWith(PICTURE) && !/shipped|exp[ée]di/i.test(carrier) ? {carrier} : {}),
  };
};

/** WooCommerce's mails: received, on hold, complete (sent), refunded. */
const readWooCommerce = (mail: Mail, url: URL): Fact[] => {
  const html = mail.html ?? '';
  const lines = textLines(mail);
  const number = wooNumberOf(lines, mail.subject);
  const items = wooItems(html);
  if (!number || !items.length) return [];
  const domain = senderDomain(mail, url) ?? linkedDomains(mail)[0] ?? siteDomain(url.hostname);

  return orderOf(mail, {
    domain,
    number,
    shop: wooShopOf(mail.subject) || shopNameOf(mail.name, domain),
    items,
    total: wooTotal(html),
    // "Completed" is WooCommerce's word for an order the shop has sent.
    stage: /\b(is now complete|completed|termin[ée]e)\b/i.test(mail.subject) ? 'shipped' : undefined,
  }).map(fact => (fact.trackingNumber ? fact : {...fact, ...wooTracking(lines)}));
};

/** Big Cartel's mails: each item links to its page in the shop, its picture first, then its name. */
const readBigCartel = (mail: Mail, url: URL): Fact[] => {
  const lines = textLines(mail);
  const number = (mail.subject.match(/#\s*([A-Z0-9][\w-]*\d)/) ?? lines.join('\n').match(/#\s*([A-Z]{2,}-\d+)/))?.[1];
  if (!number) return [];
  const products = new Map<string, {name?: string; photo?: string}>();
  for (const [, href, inner] of (mail.html ?? '').matchAll(
    /<a\b[^>]*\bhref="([^"]*\/product\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const product = products.get(href) ?? {};
    product.name ||= textOf(inner) || undefined;
    product.photo ||= inner.match(/<img\b[^>]*\bsrc="([^"]+)"/i)?.[1];
    products.set(href, product);
  }
  let from = 0;
  const items = [...products.values()].flatMap(({name, photo}) => {
    if (!name) return [];
    const at = lines.findIndex((line, index) => index >= from && (line === name || line.startsWith(`${name} `)));
    from = Math.max(from, at + 1);
    // Its price follows, after its quantity or its option ("L") when it shows one.
    const price = 0 > at ? undefined : lines.slice(at + 1, at + 4).find(isPrice);

    return [{name, ...moneyOf(price), ...(photo ? {photo: decodeEntities(photo)} : {})}];
  });
  const [first] = [...products.keys()];
  let domain = siteDomain(url.hostname);
  try {
    domain = new URL(first).hostname.replace(/^www\./, '');
  } catch {
    // No product link: the sender's.
  }

  return orderOf(mail, {
    domain,
    number,
    shop: mail.name || mail.subject.match(/order from (.+?) has/i)?.[1] || domain,
    items,
    total: priceAfter(lines, /^total\s*:?/i),
  });
};

/** The text of the first element of a class inside some HTML: "Antenne" for `<p class="product-name">Antenne</p>`. */
const classText = (html: string, name: string): string | undefined =>
  html.match(new RegExp(`class="${name}"[^>]*>([\\s\\S]*?)</`, 'i'))?.[1];

/** The last price (`<span class="price">`) in some HTML: the price with tax when a line shows it without, then with. */
const lastPrice = (html: string | undefined): string | undefined =>
  [...(html ?? '').matchAll(/class="price"[^>]*>([^<]+)</gi)].at(-1)?.[1];

/**
 * Magento's order mail ("Votre commande #1000012345", "Your Order #000012345"): its `email-items` table, a row per
 * item (`product-name`, then `item-price`, without tax then with), and its totals, with tax (`grand_total_incl`) when
 * it shows both. Its shipment mail names no price, and gives nothing.
 */
const readMagento = (mail: Mail, url: URL): Fact[] => {
  const html = mail.html ?? '';
  const number = `${mail.subject}\n${textLines(mail).join('\n')}`.match(
    /\b(?:commande|order|bestellung)\s*(?:n[°o]\.?)?\s*#\s*(\d{5,})/i,
  )?.[1];
  if (!number) return [];
  const body = html.match(/class="email-items"[^>]*>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/i)?.[1] ?? '';
  const items = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap(([, row]) => {
    const name = textOf(classText(row, 'product-name') ?? '');
    const cell = row.match(/class="item-price"[^>]*>([\s\S]*?)<\/td>/i)?.[1];

    return name ? [{name, ...moneyOf(textOf(lastPrice(cell) ?? ''))}] : [];
  });
  const totalRow = (name: string) => html.match(new RegExp(`<tr class="${name}"[^>]*>([\\s\\S]*?)</tr>`, 'i'))?.[1];
  const total = lastPrice(totalRow('grand_total_incl') ?? totalRow('grand_total'));
  const domain = senderDomain(mail, url) ?? linkedDomains(mail)[0] ?? siteDomain(url.hostname);

  return orderOf(mail, {
    domain,
    number,
    shop: shopNameOf(mail.name, domain),
    items,
    total: total ? textOf(total) : undefined,
  });
};

/** A quantity on a line of its own: "x 1", "× 2", "Quantity: 1", "Qty: 1", "Quantité : 2". */
const QUANTITY = /^(?:[x×]\s*\d{1,3}|(?:quantity|quantité|qty|qté|menge|anzahl)\s*:?\s*\d{1,3})$/i;

/**
 * The items of a theme's mail, each shown with its picture: its name on the line after it, then its quantity within a
 * few lines ("x 1", "Quantity: 1", which tells an item from a logo or a banner), then its price. A name may carry its
 * quantity ("1x Square Print"). A table with no pictures gives each item's name, quantity and price, line by line.
 */
const themeItems = (lines: string[]): Line[] => {
  const pictured = lines.flatMap((line, index) => {
    if (!line.startsWith(PICTURE) || lines[index + 1]?.startsWith(PICTURE)) return [];
    const name = lines[index + 1];
    if (!name || isPrice(name) || QUANTITY.test(name)) return [];
    const photo = line.slice(PICTURE.length);
    // "1x Square Print by" (its artist on the next line): its name alone.
    const counted = name.match(/^\d{1,3}\s*x\s+(.+?)(?:\s+(?:by|par))?$/i);
    if (counted) return [{name: counted[1], photo}];
    const after = lines.slice(index + 2, index + 6).filter(one => !one.startsWith(PICTURE));
    const quantity = after.findIndex(one => QUANTITY.test(one));
    if (0 > quantity) return [];
    const price = after
      .slice(quantity + 1, quantity + 3)
      .map(unlabelled)
      .find(isPrice);

    return [{name, ...moneyOf(price), photo}];
  });
  if (pictured.length) return pictured;
  const words = lines.filter(line => !line.startsWith(PICTURE));

  return words.flatMap((line, index) =>
    /^\d{1,3}$/.test(line) && isPrice(words[index + 1]) && words[index - 1] && !isPrice(words[index - 1])
      ? [{name: words[index - 1], ...moneyOf(words[index + 1])}]
      : [],
  );
};

/**
 * An order's number: said in the subject or a line ("Order #10005 confirmed", "Your order number is 10006",
 * "Commande : 12345"), else a "#FR12345678" in the subject (one in the text may be anything's).
 */
const themeNumberOf = (subject: string, lines: string[]): string | undefined =>
  [subject, ...lines]
    .map(
      line =>
        line.match(
          /(?:order|commande|bestellung|pedido|ordine)\s*(?:number|no\.?|n[°o]|nr\.?)?\s*(?:is\s*)?:?\s*#?\s*([A-Z0-9][A-Z0-9-]*\d[A-Z0-9-]*|\d[A-Z0-9-]*)\b/i,
        )?.[1],
    )
    .find(Boolean) ?? subject.match(/#\s*([A-Z0-9][\w-]*\d[\w-]*)/i)?.[1];

/**
 * The mails of a Shopify or Wix shop with a theme of its own (Orderly, Klaviyo, a hand-made one): its number, its
 * items by their pictures, and the last "Total" it gives (an item's line may say "Total" too). A mail forwarded to you
 * takes the shop's name from its "From:" line.
 */
const readTheme = (mail: Mail, url: URL): Fact[] => {
  const lines = picturedLines(mail);
  const words = lines.filter(line => !line.startsWith(PICTURE));
  const number = themeNumberOf(mail.subject, words);
  if (!number) return [];
  const items = themeItems(lines);
  const total = priceAfter(
    words,
    /^(?:total|prix total|montant total|total ttc|order total|grand total|totale|gesamtsumme|gesamt)\s*:?/i,
    true,
  );
  const domain =
    linkedDomains(mail, true)[0] ?? senderDomain(mail, url) ?? linkedDomains(mail)[0] ?? siteDomain(url.hostname);
  const forwarded = isForwarded(mail)
    ? words.map(line => line.match(/^(?:from|de)\s*:\s*"?([^"<]+?)"?\s*</i)?.[1]).find(Boolean)
    : undefined;

  return orderOf(mail, {domain, number, shop: shopNameOf(forwarded ?? mail.name, domain), items, total});
};

/**
 * PayPal's receipts ("Vous avez envoyé un paiement", "Vous avez autorisé un paiement"): left out. Most pay a shop
 * whose own mails are kept too, so the purchase would show twice; the others pay for a ride, a money pot, a donation
 * or give a refund; and a receipt names no item.
 */
const PAYPAL: MailReader = {name: 'PayPal', from: /(^|\.)paypal\.[a-z.]+$/, read: () => []};

/**
 * The PrestaShop and WooCommerce shops Colisée reads as sites of their own (from their pages): their mails are their
 * own readers' to read, never an "Other shops" order that would show the purchase twice.
 */
const OWN_SITES: MailReader = {
  name: 'Shops with a site',
  from: /(^|\.)(helidigital|originhobbies)\.com$/,
  read: () => [],
};

export const LAYOUTS: MailReader[] = [
  OWN_SITES,
  PAYPAL,
  {
    name: 'PrestaShop',
    test: mail =>
      /prestashop/i.test(mail.html ?? '') ||
      /merci d['’]avoir effectu[ée] vos achats sur/i.test(textOf(mail.html ?? mail.text ?? '')),
    read: readPrestaShop,
  },
  {name: 'WooCommerce', test: mail => /woocommerce/i.test(mail.html ?? ''), read: readWooCommerce},
  {name: 'Big Cartel', from: /(^|\.)bigcartel\.(com|email)$/, read: readBigCartel},
  {
    name: 'Magento',
    test: mail => /class="email-items"/i.test(mail.html ?? '') && /class="product-name"/i.test(mail.html ?? ''),
    read: readMagento,
  },
  {name: 'Shopify themes', test: mail => /shopify/i.test(mail.html ?? ''), read: readTheme},
  {name: 'Wix', test: mail => /wixstatic\.com/i.test(mail.html ?? ''), read: readTheme},
];
