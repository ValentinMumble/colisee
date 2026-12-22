// Mails of shops Colisée also reads on their own sites (Amazon, Cdiscount, eBay, AliExpress, Banggood): each lands on
// the site's order, keyed as the site's own reader keys it. An order mail gives its items and the price paid; a later
// mail (sent, delivered, cancelled) gives where the order is and its tracking, so it only adds to an order Colisée has.
// A mail that tells neither clearly (a seller's note, a newsletter, a review request) gives nothing.

import {decodeEntities} from '../entities.js';
import {carrierOfNumber, pageOfNumber} from '../numbers.js';
import {named, type Expected, type Fact, type Stage} from '../orders.js';
import {cents, moneyOf, textOf} from '../parse.js';
import {amazonTrackPage} from '../shops/amazon.js';
import {linesOf, linksOf, picturesOf, siteOrder, trackingOf, type Mail, type MailReader} from './common.js';

/** An item as a mail lists it: its name, its line's price in cents, its picture. */
type Line = {name: string; price?: number; photo?: string};

/** A price alone on its line: "12,90 EUR", "205.98€", "€12.50", "US $8.00", "130,00 €". */
const PRICE_LINE = /^-?\s?(?:(?:US\s?)?[€$£]\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:€|EUR|USD|GBP))$/;

/** The first price on one of the few lines after the line that fits `label`. */
const priceAfter = (lines: string[], label: RegExp): string | undefined => {
  const index = lines.findIndex(line => label.test(line));

  return index < 0 ? undefined : lines.slice(index + 1, index + 4).find(line => PRICE_LINE.test(line));
};

/** The numbers a mail names, each once, in order. */
const unique = (numbers: (string | undefined)[]): string[] => [
  ...new Set(numbers.filter((number): number is string => Boolean(number))),
];

/** The items with their pictures, in order, when the mail shows a picture for each; as they are otherwise. */
const withPhotos = (items: Line[], photos: string[]): Line[] =>
  photos.length < items.length ? items : items.map((item, index) => ({...item, photo: photos[index]}));

/**
 * What an order mail tells of the purchase: its items and the price paid, both or neither. A mail that shows no item's
 * name, or no price, makes no order: it only adds to one Colisée has.
 */
const bought = (items: Line[], total: string | undefined) => {
  const money = moneyOf(total, 'EUR');

  return items.length && undefined !== money.price ? {...named(items), ...money} : {};
};

/**
 * A name the mail cuts short ("Example Kit 1/72 Mo..."): whole, from a picture's or link's `alt` that starts the same,
 * else ending in "…" so it reads as cut.
 */
const wholeName = (mail: Mail, shown: string): string => {
  const start = shown.match(/^(.*\S)\s*(?:\.{3}|…)$/)?.[1];
  if (!start) return shown;
  const whole = [...(mail.html ?? '').matchAll(/\balt="([^"]+)"/gi)]
    .map(match => decodeEntities(match[1]).replace(/\s+/g, ' ').trim())
    .find(alt => alt.startsWith(start) && start.length < alt.length && !/(\.{3}|…)$/.test(alt));

  return whole ?? `${start}…`;
};

/** Purchases that are no parcel: gift cards, subscriptions, ebooks and audiobooks. */
const DIGITAL =
  /carte[- ]cadeau|ch[èe]que[- ]cadeau|gift ?card|abonnement|subscription|e-?book|kindle edition|[ée]dition kindle|livre audio|audible|prime video/i;

/**
 * Amazon's subject starts with where the order is: "Commandé : ...", "Expédié", "Livré" (or "Livraison"), "Colis prêt
 * pour le retrait" and "Collectés" for a locker, "Annulé". The locker's reminders ("Rappel") tell nothing new.
 */
const amazonStage = (subject: string): Stage | undefined => {
  const said = subject.trim();
  if (/^(command[ée]e?s?|ordered)(?!\p{L})/iu.test(said)) return 'paid';
  if (/^(annul[ée]e?s?|cancell?ed)(?!\p{L})/iu.test(said)) return 'cancelled';
  if (/^((colis )?pr[êe]te?s? (pour|[àa])|disponible|ready for pick)/iu.test(said)) return 'pickup';
  if (/^(livr[ée]e?s?|livraison\s*:|collect[ée]e?s?|delivered)(?!\p{L})/iu.test(said)) return 'delivered';
  if (/^(exp[ée]di[ée]e?s?|shipped|dispatched|en cours de livraison|out for delivery)(?!\p{L})/iu.test(said)) {
    return 'shipped';
  }

  return undefined;
};

/**
 * Amazon's items: each picture of class productImage, its full name in its `alt` (the text beside it is cut short), its
 * price in the `aria-label` that follows ("{amount=5.99, currencyCode={..., code=EUR}, ...}").
 */
const amazonItems = (html: string): Line[] =>
  html
    .split(/<img\b(?=[^>]*\bclass="productImage")/i)
    .slice(1)
    .flatMap(chunk => {
      const tag = chunk.slice(0, chunk.indexOf('>'));
      // The `alt` is the tag's last attribute, and a name may hold a bare '"' (a screen's inches).
      const name = decodeEntities(tag.match(/\balt="([^>]*)"\s*\/?$/)?.[1] ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      const end = chunk.search(/>\s*Total\s*</);
      const amount = chunk
        .slice(0, end < 0 ? undefined : end)
        .match(/aria-label="\{amount=([\d.]+), currencyCode=\{[^}]*\bcode=[A-Z]{3}\}/)?.[1];
      const photo = tag.match(/\bsrc="([^"]+)"/)?.[1];

      return name ? [{name, price: cents(amount), ...(photo ? {photo: decodeEntities(photo)} : {})}] : [];
    });

/**
 * Amazon's refund, once the item sent back reached it: "Votre remboursement pour <item>", the order number and
 * "Remboursement total" (or "Refund total") over the amount. One per item sent back: they add up on the order.
 */
const amazonRefund = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = lines.join(' ').match(/\b\d{3}-\d{7}-\d{7}\b/)?.[0];
  const said = lines.findIndex(line => /^(remboursement|refund) total\b/i.test(line));
  const amount = lines.slice(said + 1, said + 3).find(line => PRICE_LINE.test(line));
  const at = mail.date ? new Date(mail.date).toISOString() : undefined;
  if (!number || -1 === said || !amount || !at) return [];
  const {price} = moneyOf(amount, 'EUR');
  if (undefined === price) return [];
  const what = mail.subject
    .replace(/^(votre remboursement pour|your refund for)\s*/i, '')
    .replace(/[.…]+$/, '')
    .trim();

  return [
    {
      ...siteOrder(mail, 'amazon', {number, stage: 'paid'}),
      // No stage: a refund leaves it where it is, unless it pays all of it back (applyFact).
      stage: undefined,
      timeline: [{at, label: 'Refunded', detail: what}],
      refunds: [{at, amount: price, ...(what ? {what} : {})}],
    },
  ];
};

/**
 * Amazon (its 2025 layout): "Commandé" with the order number, each item and the total; "Expédié", "Livré" and the
 * others only move the order on. A mail that names several orders gives each its stage only. "Expédié" links each
 * parcel to Amazon's tracking page, through a link that counts clicks (its `U`).
 */
const amazon = (mail: Mail): Fact[] => {
  if (/^(votre remboursement|your refund)\b/i.test(mail.subject.trim())) return amazonRefund(mail);
  const stage = amazonStage(mail.subject);
  if (!stage) return [];
  const lines = linesOf(mail);
  const numbers = unique(lines.flatMap(line => line.match(/\b\d{3}-\d{7}-\d{7}\b/g) ?? []));
  if ('paid' !== stage || 1 !== numbers.length) {
    const pages = linksOf(mail).flatMap(link => {
      const target = URL.canParse(link) ? (new URL(link).searchParams.get('U') ?? link) : '';

      return amazonTrackPage(target) ?? [];
    });

    return numbers.map(number => {
      const trackingUrl = pages.find(page => page.orderId === number)?.url;

      return siteOrder(mail, 'amazon', {number, stage, ...trackingOf(mail), ...(trackingUrl ? {trackingUrl} : {})});
    });
  }
  const items = amazonItems(mail.html ?? '');
  const total = lines[lines.findIndex(line => /^total$/i.test(line)) + 1];
  // An order of gift cards or ebooks only is no parcel; one that also holds some has a total that is not the parcel's.
  const digital = items.filter(item => DIGITAL.test(item.name)).length;
  if (digital && digital === items.length) return [];
  if (digital) return [siteOrder(mail, 'amazon', {number: numbers[0], stage})];

  return [
    siteOrder(mail, 'amazon', {
      number: numbers[0],
      stage,
      ...bought(items, total && PRICE_LINE.test(total) ? total : undefined),
    }),
  ];
};

/** Cdiscount's subject says where the order is: "Votre commande est confirmée", "... expédiée", "... livrée". */
const cdiscountStage = (subject: string): Stage | undefined => {
  if (/annul/i.test(subject)) return 'cancelled';
  if (/disponible|[àa] retirer|retrait|r[ée]cup[ée]rer/i.test(subject)) return 'pickup';
  if (/en cours de livraison/i.test(subject)) return 'shipped';
  if (/livr[ée]e?s?(?!\p{L})/iu.test(subject)) return 'delivered';
  if (/exp[ée]di|envoy|en route|en chemin|achemin/i.test(subject)) return 'shipped';
  if (/confirm/i.test(subject)) return 'paid';

  return undefined;
};

/** The last day Cdiscount gives for the delivery: "Livraison d'ici le 10/01/2026", "Livraison au plus tard le ...". */
const cdiscountPlan = (lines: string[]): {expected?: Expected} => {
  const [, day, month, year] =
    lines.join('\n').match(/livraison (?:d['’]ici|au plus tard) le (\d{2})\/(\d{2})\/(\d{4})/i) ?? [];

  return year ? {expected: {day: `${year}-${month}-${day}`, estimate: true}} : {};
};

/**
 * The parcel of Cdiscount's "en route" mail: "Votre colis n° 00ABCDE1 vient d'être expédié". It names no carrier, which
 * the number's shape tells; Track goes to that carrier's page, else to Cdiscount's own for the parcel.
 */
const cdiscountParcel = (mail: Mail, lines: string[]): Pick<Fact, 'carrier' | 'trackingNumber' | 'trackingUrl'> => {
  const number = lines
    .join('\n')
    .match(/\bcolis n° ?([0-9A-Z]{6,35})\b/i)?.[1]
    .toUpperCase();
  if (!number) return trackingOf(mail);
  const carrier = carrierOfNumber(number);
  const page =
    (carrier && pageOfNumber(carrier, number)) ??
    linksOf(mail).find(link => /^https:\/\/clients\.cdiscount\.com\/order\/ParcelInformations-/i.test(link));

  return {trackingNumber: number, ...(carrier ? {carrier} : {}), ...(page ? {trackingUrl: page} : {})};
};

/**
 * Cdiscount's own mails (sent through servicenotification.net): "Référence commande : 400000001 - 2601011234ABCDE",
 * whose second half is the order number its site gives, then each item as "1x Name" over "Prix : 50,00 €", then the
 * payment summary, whose total (after any discount) is the price paid. The one that says the parcel is on its way calls
 * the order "Commande n° - 2601011234ABCDE". Its sellers' own notes (Place de marché) name no reference: left out.
 */
const cdiscount = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const numbers = unique(
    [
      ...lines
        .join('\n')
        .matchAll(/(?:r[ée]f[ée]rence commande\s*:\s*\d+|\bcommande n°\s*\d*)\s*-\s*([0-9A-Z]{8,})\b/gi),
    ].map(match => match[1]),
  );
  const stage = cdiscountStage(mail.subject);
  if (!stage || !numbers.length) return [];
  if ('paid' !== stage || 1 < numbers.length) {
    const isComing = 'paid' === stage || 'shipped' === stage;

    return numbers.map(number =>
      siteOrder(mail, 'cdiscount', {
        number,
        stage,
        ...cdiscountParcel(mail, lines),
        ...(isComing ? cdiscountPlan(lines) : {}),
      }),
    );
  }
  const items = lines.flatMap((line, index) => {
    const name = line.match(/^\d+\s*x\s+(.+)$/i)?.[1];
    const price = lines[index + 1]?.match(/^prix\s*:\s*(.+)$/i)?.[1];

    return name && price ? [{name, price: moneyOf(price).price}] : [];
  });
  const photos = picturesOf(mail).filter(picture => /cdscdn\.com\/pdt2\//.test(picture));
  const total = [...(mail.html ?? '').matchAll(/class="[^"]*\brb-payment-total\b[^"]*"[^>]*>([\s\S]*?)<\//g)]
    .map(match => textOf(match[1]))
    .filter(text => PRICE_LINE.test(text))
    .pop();
  const seller = lines.map(line => line.match(/^vendu par\s+(.+)$/i)?.[1]).find(Boolean);

  return [
    siteOrder(mail, 'cdiscount', {
      number: numbers[0],
      stage,
      ...bought(withPhotos(items, photos), total),
      ...cdiscountPlan(lines),
      ...(seller && !/^c\s?discount$/i.test(seller) ? {person: seller} : {}),
    }),
  ];
};

/** A link as it reads once decoded (eBay's older mails wrap theirs in a redirect, the page in its `loc`). */
const decodedLink = (link: string): string => {
  try {
    return decodeURIComponent(link);
  } catch {
    return link;
  }
};

/**
 * Where an eBay order stands, from its subject (before the item's title, which follows its colon) or its heading:
 * confirmed, sent ("votre commande a été envoyée"), delivered, cancelled. Mails about something you sold, and any
 * other, say nothing of a purchase.
 */
const ebayStage = (subject: string, text: string): Stage | undefined => {
  const said = subject.split(/\s*:\s/)[0];
  if (/vendu|sold|acheteur|buyer/i.test(said)) return undefined;
  if (/confirm/i.test(said)) return 'paid';
  if (/annul|cancel|rembours|refund/i.test(said)) return 'cancelled';
  if (/livr[ée]e?s?(?!\p{L})|delivered/iu.test(said)) return 'delivered';
  if (
    /envoy|exp[ée]di|shipped|dispatched|on (its|the) way|en route/i.test(said) ||
    /votre (commande|objet|colis|achat) a [ée]t[ée] (envoy|exp[ée]di)|your (order|item|package) (has been|was) (shipped|sent|dispatched)/i.test(
      text,
    )
  ) {
    return 'shipped';
  }

  return undefined;
};

/** The labels an eBay order mail puts before an item's price: "Prix :", "Prix de l'objet : 20,00 EUR", "Total : ...". */
const EBAY_PRICE = /^(?:prix(?: de l'objet)?|total|price|item price)\s*:\s*(.*)$/i;

/** Lines that sit between an item's name and its price in some layouts. */
const EBAY_FILLER = /^(garantie client ebay|ebay money back guarantee|afficher|voir|view)\b/i;

/**
 * eBay's order mails: "N° de commande : 12-34567-89012", the number its purchase history keys the order by. A mail
 * from before eBay numbered its orders so (2019) names only the item and its transaction, in its "order details" link
 * (`vod?itemid=...&transid=...`): the history keys those as `<item>-<transaction>`. Each item's name sits above its
 * price ("Prix :"), and the price paid is the "Montant total prélevé" line.
 */
const ebay = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const text = lines.join('\n');
  const stage = ebayStage(mail.subject, text);
  if (!stage) return [];
  const links = linksOf(mail).map(decodedLink);
  const legacy = links
    .map(link =>
      link.match(/\/(?:vod|FetchOrderDetails)\b[^?]*\?(?:[^#]*?&)?itemid=(\d+)&trans(?:action)?id=([1-9]\d*)/i),
    )
    .find(Boolean);
  const numbers = unique([
    ...[...text.matchAll(/(?:commande|order(?: number| no\.?)?)\s*:?\s*(\d{2}-\d{5}-\d{5})(?!\d)/gi)].map(
      match => match[1],
    ),
  ]);
  if (!numbers.length && legacy) numbers.push(`${legacy[1]}-${legacy[2]}`);
  if (!numbers.length) return [];
  if ('paid' !== stage || 1 < numbers.length) {
    return numbers.map(number => siteOrder(mail, 'ebay', {number, stage, ...trackingOf(mail)}));
  }
  const items: Line[] = [];
  lines.forEach((line, index) => {
    const label = line.match(EBAY_PRICE);
    const price = label && (label[1] || lines[index + 1]);
    if (!price || !PRICE_LINE.test(price)) return;
    let back = index - 1;
    while (0 < back && EBAY_FILLER.test(lines[back])) back--;
    const shown = lines[back];
    if (!shown || PRICE_LINE.test(shown) || /:$/.test(shown)) return;
    const item = {name: wholeName(mail, shown), price: moneyOf(price).price};
    if (!items.some(one => one.name === item.name && one.price === item.price)) items.push(item);
  });
  // The items' pictures, in order: the newer mails show them through eBay's image service (the picture in its
  // `imageUrl`), the older ones straight from i.ebayimg.com; badges and logos are elsewhere.
  const photos = unique(
    picturesOf(mail).map(picture => {
      if (/svcs\.ebay\.com\/imageser\//.test(picture)) {
        try {
          return new URL(picture).searchParams.get('imageUrl') ?? picture;
        } catch {
          return undefined;
        }
      }

      return /i\.ebayimg\.com\/images\/g\//.test(picture) ? picture : undefined;
    }),
  );
  const seller = links.map(link => link.match(/ebay\.[a-z.]+\/(?:ulk\/)?usr\/([^/?&#]+)/i)?.[1]).find(Boolean);

  return [
    siteOrder(mail, 'ebay', {
      number: numbers[0],
      stage,
      ...bought(withPhotos(items, photos), priceAfter(lines, /^(montant total prélevé|total charged|amount charged)/i)),
      ...(seller ? {person: seller} : {}),
    }),
  ];
};

/** AliExpress's subject: "Commande 3000000000000001 : commande confirmée", "... : commande expédiée", "... : colis livré". */
const aliexpressStage = (subject: string): Stage | undefined => {
  const said = subject.replace(/^[^:]*:\s*/, '');
  if (/confirm|paiement (r[ée]ussi|effectu[ée])|payment (successful|confirmed|received)/i.test(said)) return 'paid';
  if (/annul|cancel/i.test(said)) return 'cancelled';
  if (/retrait|pick.?up|collect|[àa] r[ée]cup[ée]rer/i.test(said)) return 'pickup';
  if (/livr[ée]e?s?(?!\p{L})|delivered/iu.test(said)) return 'delivered';
  if (/exp[ée]di|shipped|transit|en cours de livraison|out for delivery|en route/i.test(said)) return 'shipped';

  return undefined;
};

/**
 * AliExpress: the order number in the subject; the "order details" block shows each item's name (cut short) and
 * picture, then the order's total. A mail of several items shows their pictures only: it names no item, so it makes
 * no order.
 */
const aliexpress = (mail: Mail): Fact[] => {
  const number = `${mail.subject}\n${linesOf(mail).join('\n')}`.match(
    /(?:commande|order)\s*(?:n[°o]\.?\s*|#\s*)?:?\s*(\d{15,17})(?!\d)/i,
  )?.[1];
  const stage = aliexpressStage(mail.subject);
  if (!number || !stage) return [];
  if ('paid' !== stage) return [siteOrder(mail, 'aliexpress', {number, stage, ...trackingOf(mail)})];
  const html = mail.html ?? '';
  const start = html.indexOf('gmod-edm-order-details');
  const end = start < 0 ? -1 : html.indexOf('data-module-type=', start);
  const block = start < 0 ? '' : html.slice(start, end < 0 ? undefined : end);
  const items = [...block.matchAll(/<span\b[^>]*>([^<]+)<\/span>/g)]
    .map(match => textOf(match[1]))
    .filter(name => /\p{L}{2}/u.test(name))
    .map(name => ({name: wholeName(mail, name)}));
  const photos = [...block.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map(match => decodeEntities(match[1]));

  return [
    siteOrder(mail, 'aliexpress', {
      number,
      stage,
      ...bought(withPhotos(items, photos), priceAfter(linesOf(mail), /^(total de la commande|order total)$/i)),
    }),
  ];
};

/** Banggood's subject: "Thank you for your order 100000001 with Banggood", "Merci pour votre commande ...". */
const banggoodStage = (subject: string): Stage | undefined => {
  if (
    /thank you for your order|merci pour votre commande|order has been (generated|placed)|commande a [ée]t[ée] g[ée]n[ée]r[ée]e/i.test(
      subject,
    )
  ) {
    return 'paid';
  }
  if (/cancel|annul/i.test(subject)) return 'cancelled';
  if (/delivered|livr[ée]e?s?(?!\p{L})/iu.test(subject)) return 'delivered';
  if (/\bshipped\b|has been sent|exp[ée]di[ée]|envoy[ée]/i.test(subject)) return 'shipped';

  return undefined;
};

/**
 * Banggood: "Order No.100000001" (or "N. commande"), then each item as a picture whose `alt` is its name, then
 * "Total: 25,00€". Its newsletters name no order: left out.
 */
const banggood = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = `${mail.subject}\n${lines.join('\n')}`.match(
    /(?:order|commande)\s*(?:no\.?|n[°o]\.?)?\s*:?\s*#?\s*(\d{7,10})(?!\d)/i,
  )?.[1];
  const stage = banggoodStage(mail.subject);
  if (!number || !stage) return [];
  if ('paid' !== stage) return [siteOrder(mail, 'banggood', {number, stage, ...trackingOf(mail)})];
  const items = [...(mail.html ?? '').matchAll(/<img\b[^>]*>/gi)]
    .map(match => match[0])
    .filter(tag => /staticbg\.com\/thumb\/list_grid\//.test(tag))
    .flatMap(tag => {
      const name = decodeEntities(tag.match(/\balt="([^"]+)"/)?.[1] ?? '').trim();
      const photo = tag.match(/\bsrc="([^"]+)"/)?.[1];

      return name ? [{name, ...(photo ? {photo: decodeEntities(photo)} : {})}] : [];
    });
  const total = lines.map(line => line.match(/^total\s*:\s*(.+)$/i)?.[1]).find(Boolean);

  return [siteOrder(mail, 'banggood', {number, stage, ...bought(items, total)})];
};

export const SITES_MARKETPLACES: MailReader[] = [
  {name: 'Amazon', from: /(^|\.)amazon\.(fr|com|de|co\.uk|es|it|nl|be)$/, read: amazon},
  {name: 'Cdiscount', from: /(^|\.)cdiscount\.com$/, read: cdiscount},
  {
    name: 'Cdiscount',
    from: /(^|\.)servicenotification\.net$/,
    test: mail => /cdiscount/i.test(mail.name),
    read: cdiscount,
  },
  {name: 'eBay', from: /(^|\.)ebay\.(com|fr|de|co\.uk|es|it|nl|be)$/, read: ebay},
  {name: 'AliExpress', from: /(^|\.)aliexpress\.(com|fr|us|ru)$/, read: aliexpress},
  {name: 'Banggood', from: /(^|\.)banggood\.com$/, read: banggood},
];
