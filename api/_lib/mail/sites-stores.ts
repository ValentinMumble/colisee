// Mails of shops Colisée also reads on their own sites (Decathlon, Fnac, Darty, IKEA, Materiel.net): each lands on the
// site's order, keyed as the site's reader keys it.

import type {Scans} from '../carriers.js';
import {named, type Fact} from '../orders.js';
import {moneyOf, textOf} from '../parse.js';
import {linesOf, mailStage, picturesOf, siteOrder, trackingOf, type Mail, type MailReader} from './common.js';

/** The line after the first one that fits `label`. */
const lineAfter = (lines: string[], label: RegExp): string | undefined => {
  const index = lines.findIndex(line => label.test(line));

  return index < 0 ? undefined : lines[index + 1];
};

/** A price in euros alone on its line: "14,06 €", "24.99 €". */
const PRICE_LINE = /^\d[\d\s.,]*\s?€$/;

/** The items with their pictures, in order, when the mail shows one per item; as they are otherwise. */
const withPhotos = <Line extends object>(items: Line[], photos: string[]): (Line & {photo?: string})[] =>
  items.map((item, index) => (photos.length === items.length ? {...item, photo: photos[index]} : item));

/**
 * A Decathlon order number as its site's reader keys it: the older ones, all digits, in lower case ("fr10000000001",
 * which the mails write "FR10000000001"), the newer ones in capitals ("FR1AB2CD3EF4").
 */
const decathlonNumber = (said: string): string => (/^fr\d+$/i.test(said) ? said.toLowerCase() : said.toUpperCase());

/**
 * The items of a Decathlon order mail, in its three layouts: each item over its "Ref" and quantity ("X1" then the price
 * of one, or "1 x 55 €"), or each item over its price (for all its quantity), its options and a "Qté" line.
 */
const decathlonItems = (lines: string[]): {name: string; price?: number}[] => {
  const byRef = lines.flatMap((line, index) => {
    if (!/^ref\.?\s*:?\s*\d+$/i.test(line) || index < 1) return [];
    const next = lines[index + 1] ?? '';
    const each = next.match(/^(\d+)\s*x\s*(\d.*)$/i);
    const alone = next.match(/^x\s*(\d+)$/i);
    const unit = moneyOf(each?.[2] ?? (alone ? lines[index + 2] : undefined)).price;
    const quantity = Number(each?.[1] ?? alone?.[1] ?? 1);

    return [{name: lines[index - 1], ...(undefined === unit ? {} : {price: unit * quantity})}];
  });
  if (byRef.length) return byRef;

  return lines.flatMap((line, index) => {
    if (!/\bqt[ée]\s*:\s*\d+$/i.test(line)) return [];
    for (let back = index; 0 < back && index - 4 <= back; back--) {
      if (back < index && /\bqt[ée]\s*:/i.test(lines[back])) break;
      if (PRICE_LINE.test(lines[back])) return [{name: lines[back - 1], ...moneyOf(lines[back])}];
    }

    return [];
  });
};

/** Decathlon's "Votre commande est validée" mails: the items, their pictures and the total. */
const decathlonOrder = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const said = `${mail.subject}\n${lines.join('\n')}`.match(
    /(?:commande n°|num[ée]ro de commande|votre commande)\s*:?\s*(fr[a-z0-9]{8,14})\b/i,
  )?.[1];
  const items = decathlonItems(lines);
  const totalAt = lines.findIndex(line => /^(montant )?total\s*:/i.test(line));
  const total = 0 <= totalAt ? lines[totalAt].replace(/^(montant )?total\s*:\s*/i, '') || lines[totalAt + 1] : '';
  const photos = picturesOf(mail).filter(picture => /contents\.mediadecathlon\.com\//.test(picture));
  if (!said || 0 === items.length || !PRICE_LINE.test(total ?? '')) return [];

  return [
    siteOrder(mail, 'decathlon', {
      number: decathlonNumber(said),
      stage: mailStage(mail.subject),
      ...named(withPhotos(items, photos)),
      ...moneyOf(total),
    }),
  ];
};

/**
 * A Decathlon store's e-receipt (its text part: "NAME Sans taille (x1) 7,00 €" lines), bought and taken at once. One
 * that names your loyalty card is in your Decathlon account, which numbers it in a way the receipt does not print: left
 * to the site. One with no card is not in your account: kept under the receipt's transaction ID.
 */
const decathlonReceipt = (mail: Mail): Fact[] => {
  const lines = (mail.text ?? '').split(/\r?\n/).map(line => line.trim());
  const transaction = lines.map(line => line.match(/^transaction id\s*:\s*(\d{12,})$/i)?.[1]).find(Boolean);
  if (!transaction || /num[ée]ro de carte client/i.test(mail.html ?? '')) return [];
  const items = lines.flatMap(line => {
    const match = line.match(/^(.+?)\s+\(x\d+\)\s+(\d[\d\s.,]*\s?€)$/);

    return match ? [{name: match[1].replace(/\s+sans taille$/i, ''), ...moneyOf(match[2])}] : [];
  });
  const total = lines.map(line => line.match(/^total\s*:\s*(\d.*€)$/i)?.[1]).find(Boolean);
  if (0 === items.length || !total) return [];

  return [
    siteOrder(mail, 'decathlon', {
      number: transaction,
      stage: 'done',
      person: 'a Decathlon store',
      ...named(items),
      ...moneyOf(total),
    }),
  ];
};

/** Decathlon: its order mails, and its stores' e-receipts. The other receipts name no items. */
const decathlon = (mail: Mail): Fact[] =>
  /^transaction id\s*:/im.test(mail.text ?? '') ? decathlonReceipt(mail) : decathlonOrder(mail);

/**
 * Fnac Photo's order mails (photos.fnac.com: prints, picked up at a Fnac store): each product, its first detail line
 * ("20 Tirages 10x15"), its quantity and price. Fnac's account pages never list them, so they keep their own number.
 */
const fnacPhoto = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = lines.join('\n').match(/num[ée]ro de commande\s*:\s*(\d{6,})/i)?.[1];
  const start = lines.findIndex(line => /^votre commande$/i.test(line));
  const items: {name: string; price?: number}[] = [];
  for (let index = start + 1, first = index; 0 <= start && index < lines.length - 1; index++) {
    if (!/^quantit[ée]\s*:\s*\d+$/i.test(lines[index])) continue;
    const [product, detail] = lines.slice(first, index);
    if (product) items.push({name: detail ? `${product}, ${detail}` : product, ...moneyOf(lines[index + 1])});
    first = index + 2;
  }
  const photos = picturesOf(mail).filter(picture => /photo\.fnac\.com\/media\/catalog\/product\//.test(picture));
  const total = lineAfter(lines, /^total$/i);
  if (!number || 0 === items.length || !PRICE_LINE.test(total ?? '')) return [];

  return [
    siteOrder(mail, 'fnac', {
      number,
      stage: mailStage(mail.subject),
      person: 'Fnac Photo',
      ...named(withPhotos(items, photos)),
      ...moneyOf(total),
    }),
  ];
};

/** A Fnac.com price at `index`, in cents: "14" over "€90", "589" over "€00 €", "245" over "€", or "28€" alone. */
const fnacPrice = (lines: string[], index: number): {price: number; last: number} | undefined => {
  const line = lines[index] ?? '';
  const alone = line.match(/^(\d[\d\s]*)(?:[.,](\d{2}))?\s?€$/);
  if (alone) return {price: Number(alone[1].replace(/\s/g, '')) * 100 + Number(alone[2] ?? 0), last: index};
  const cents = (lines[index + 1] ?? '').match(/^€(\d{2})?(?:\s?€)?$/);
  if (!/^\d[\d\s]*$/.test(line) || !cents) return undefined;

  return {price: Number(line.replace(/\s/g, '')) * 100 + Number(cents[1] ?? 0), last: index + 1};
};

/** Digital goods, services and gift cards, by the words under an item's name: such an order is left out. */
const FNAC_NOT_GOODS =
  /\b(e-?books?|epub|livre num[ée]rique|t[ée]l[ée]chargement|d[ée]mat[ée]rialis|cartes? cadeaux?|e-?cartes?|ch[èe]ques? cadeaux?|garantie|assurance|adh[ée]sion|abonnement)/i;

/** One order of a Fnac.com mail: its number, seller, items, delivery fee, and whether it holds anything but goods. */
type FnacBlock = {
  number?: string;
  seller?: string;
  items: {name: string; price: number}[];
  fee: number;
  goods: boolean;
};

/** What a Fnac.com order cost: its items and its delivery fee. */
const costOf = (block: FnacBlock): number => block.items.reduce((paid, item) => paid + item.price, block.fee);

/**
 * A Fnac.com order mail ("Votre commande Fnac.com du ..."): one order, or several when one basket went out as several
 * orders, each under its "Numéro de commande:" line. Each gives its seller, items ("1 x", the name, its maker for a
 * record or a book, its kind, the price) and delivery fee; their sum must make the mail's "Montant total TTC", or the
 * mail is left out. Orders are keyed by the number the mail names, the one Fnac shows you.
 */
const fnacOrders = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const end = lines.findIndex(line => /^paiement$/i.test(line));
  const total = fnacPrice(lines, lines.findIndex(line => /^montant total ttc$/i.test(line)) + 1)?.price;
  if (end < 0 || undefined === total) return [];
  const blocks: FnacBlock[] = [];
  let unsure = false;
  for (let index = 0; index < end; index++) {
    const line = lines[index];
    const numbered = line.match(/^num[ée]ro de commande\s*:\s*([A-Z0-9]{10,16})$/i);
    const seller = line.match(/^vendu par\s+(.+)$/i)?.[1];
    const block = blocks.at(-1);
    if (numbered) blocks.push({number: numbered[1], items: [], fee: 0, goods: true});
    else if (seller && block && !block.seller) block.seller = seller;
    else if (seller) blocks.push({seller, items: [], fee: 0, goods: true});
    else if (/^\d+\s*x$/i.test(line)) {
      // The price comes after the name and its details, at most five lines.
      const offset = [2, 3, 4, 5, 6].find(step => (fnacPrice(lines, index + step)?.last ?? end) < end);
      const priced = undefined === offset ? undefined : fnacPrice(lines, index + offset);
      const details = lines.slice(index + 1, index + (offset ?? 1));
      if (!block || !priced || 0 === details.length) {
        unsure = true;
        break;
      }
      // A record or a book shows its title, its makers and its kind: "An album, A band", as Fnac's site names it.
      block.items.push({name: 3 <= details.length ? `${details[0]}, ${details[1]}` : details[0], price: priced.price});
      if (details.some(detail => FNAC_NOT_GOODS.test(detail))) block.goods = false;
      index = priced.last;
    } else if (/^frais d'exp[ée]dition$/i.test(line)) {
      const fee = /^gratuit$/i.test(lines[index + 1] ?? '') ? 0 : fnacPrice(lines, index + 1)?.price;
      if (!block || undefined === fee) {
        unsure = true;
        break;
      }
      block.fee += fee;
    }
  }
  const top = lineAfter(lines, /^n[°º] de commande\s*:?$/i);
  if (1 === blocks.length && !blocks[0].number && /^[A-Z0-9]{10,16}$/.test(top ?? '')) blocks[0].number = top;
  const photos = picturesOf(mail).filter(picture => /fnac-static\.com\/multimedia\/(?:PE\/)?Images\//.test(picture));

  return unsure ? [] : fnacFacts(mail, blocks, total, photos);
};

/**
 * A Fnac.com order mail as it is since December 2026 ("Votre commande fnac.com est confirmée !"): each order under its
 * "N° de commande :" line, with its seller (none named when it is Fnac, shown as a logo), its delivery fee, then its
 * items: the name, its maker for some, its kind, "Quantité : 1", the price and the delivery days.
 */
const fnacConfirmed = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const end = lines.findIndex(line => /^paiement$/i.test(line));
  const total = fnacPrice(lines, lines.findIndex(line => /^montant total ttc$/i.test(line)) + 1)?.price;
  if (end < 0 || undefined === total) return [];
  const blocks: FnacBlock[] = [];
  // Where the next item's lines start.
  let first = 0;
  for (let index = 0; index < end; index++) {
    const line = lines[index];
    const number = line.match(/^n[°º] de commande\s*:\s*([A-Z0-9]{10,16})$/i)?.[1];
    const seller = line.match(/^vendu(?: et livr[ée])? par\b\s*(.*)$/i)?.[1];
    const fee = line.match(/^frais de livraison\s*:\s*(.+)$/i)?.[1];
    const block = blocks.at(-1);
    if (number) blocks.push({number, items: [], fee: 0, goods: true});
    else if (!block) continue;
    else if (undefined !== seller) block.seller = seller;
    else if (fee) {
      const paid = /^gratuits?$/i.test(fee) ? 0 : fnacPrice([fee], 0)?.price;
      if (undefined === paid) return [];
      block.fee += paid;
    } else if (/^quantit[ée]\s*:\s*\d+$/i.test(line)) {
      const details = lines.slice(first, index);
      const priced = fnacPrice(lines, index + 1);
      if (!priced || 0 === details.length) return [];
      block.items.push({name: 3 <= details.length ? `${details[0]}, ${details[1]}` : details[0], price: priced.price});
      if (details.some(detail => FNAC_NOT_GOODS.test(detail))) block.goods = false;
      index = priced.last;
    } else if (!/^livraison\s*:/i.test(line)) continue;
    first = index + 1;
  }
  // The items' pictures stand above the payment. They come through the mail's tracker, which sends on to this address.
  const [above] = (mail.html ?? '').split(/>\s*Paiement\s*</i);
  const photos = picturesOf({...mail, html: above}).flatMap(picture => {
    const name = picture.match(/\/im\/(\d+\/[0-9a-f]{64}\.jpe?g)\b/i)?.[1];

    return name ? [`https://img-cache.net/im/${name}`] : [];
  });

  return fnacFacts(mail, blocks, total, photos);
};

/** The orders of a Fnac.com mail, or none when they do not add up to its total. */
const fnacFacts = (mail: Mail, blocks: FnacBlock[], total: number, photos: string[]): Fact[] => {
  const sum = blocks.reduce((all, block) => all + costOf(block), 0);
  if (0 === blocks.length || sum !== total) return [];
  if (blocks.some(block => !block.number || 0 === block.items.length)) return [];
  const pictured = withPhotos(
    blocks.flatMap(block => block.items),
    photos,
  );

  return blocks.flatMap((block, place) => {
    const before = blocks.slice(0, place).reduce((count, earlier) => count + earlier.items.length, 0);
    if (!block.goods || !block.number) return [];

    return [
      siteOrder(mail, 'fnac', {
        number: block.number,
        stage: 'paid',
        person: !block.seller || /^fnac(\.com)?$/i.test(block.seller) ? 'Fnac' : block.seller,
        ...named(pictured.slice(before, before + block.items.length)),
        price: costOf(block),
        currency: 'EUR',
      }),
    ];
  });
};

/**
 * A Fnac.com parcel on its way ("Votre colis est en route"), or one of its sellers' ("La commande Fnac.com n°... vient
 * de vous être envoyée"), or delivered ("Votre colis Fnac.com a été livré"): only moves its order on, named by the
 * number.
 */
const fnacParcel = (mail: Mail, stage: 'shipped' | 'delivered'): Fact[] => {
  const said = linesOf(mail).join('\n');
  const number = `${mail.subject}\n${said}`.match(
    /(?:commande fnac\.com n[°º]\s*|n[°º] de\s+commande\s*:\s*|^commande\s+n[°º]\s*:\s*)([A-Z0-9]{10,16})\b/im,
  )?.[1];
  if (!number) return [];
  const order = siteOrder(mail, 'fnac', {number, stage, ...trackingOf(mail)});
  if (!/d[’']autres? (?:le|les) suivr|^le reste arrivera/im.test(`${mail.subject}\n${said}`)) return [order];
  const detail = 'Part of the order, the rest comes later';

  return [{...order, partSent: true, timeline: order.timeline?.map(step => ({...step, detail}))}];
};

/**
 * Fnac: Fnac Photo's orders, and Fnac.com's order and parcel mails. Fnac.com's mails name an order by the number Fnac
 * shows you, which its site's orders carry as their `reference`, so a mail's order joins the site's. Customer service
 * mails and store invoices are left out.
 */
const fnac = (mail: Mail, url: URL): Fact[] => {
  if (/^photos?\./.test(url.hostname)) return fnacPhoto(mail);
  if (/^votre commande fnac\.com du\b/i.test(mail.subject)) return fnacOrders(mail);
  if (/^votre commande fnac\.com est confirm[ée]e/i.test(mail.subject)) return fnacConfirmed(mail);
  if (
    /^votre (?:dernier )?colis est en route\b|^la commande fnac\.com\b.*\b(?:envoy|exp[ée]di)[ée]e/i.test(mail.subject)
  ) {
    return fnacParcel(mail, 'shipped');
  }
  if (/^votre colis fnac\.com a été livré/i.test(mail.subject)) return fnacParcel(mail, 'delivered');

  return [];
};

/**
 * Darty's order mails, numbered by their transaction (as Darty's account pages number its orders): each item over its
 * price (Darty's own, with its quantity between), the seller (one mail for each seller of the marketplace, whose total
 * is that seller's part), and the total.
 */
const darty = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = lines.join('\n').match(/n°\s*(?:de\s+)?transaction\s*:?\s*(\d{6,})/i)?.[1];
  const start = lines.findIndex(line => /^(rappel de votre commande|prix \(ttc\))$/i.test(line));
  const end = lines.findIndex(line => /^frais de livraison$/i.test(line));
  if (!number || start < 0 || end < start) return [];
  const block = lines.slice(start + 1, end);
  const items = block.flatMap((line, index) => {
    if (!PRICE_LINE.test(line)) return [];
    const name = /^\d+$/.test(block[index - 1] ?? '') ? block[index - 2] : block[index - 1];

    return name && !PRICE_LINE.test(name) ? [{name, ...moneyOf(line)}] : [];
  });
  const total = lineAfter(lines, /^total de votre commande\b/i);
  const seller = block.map(line => line.match(/^vendu par\s+(.+)$/i)?.[1]).find(Boolean);
  if (0 === items.length || !/^\d[\d\s.,]*\s?€?$/.test(total ?? '')) return [];

  return [
    siteOrder(mail, 'darty', {
      number,
      stage: 'paid',
      person: seller ?? 'Darty',
      ...named(items),
      ...moneyOf(total, 'EUR'),
    }),
  ];
};

/** IKEA's order mails: each item's name and kind ("HELMER, caisson à tiroirs sur roulettes") over its line's total. */
const ikea = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = lineAfter(lines, /^num[ée]ro de la commande$/i)?.match(/^\d{8,12}$/)?.[0];
  const items = (mail.html ?? '')
    .split('item-info-container')
    .slice(1)
    .flatMap(chunk => {
      const name = textOf(chunk.match(/<b>([\s\S]*?)<\/b>/)?.[1]);
      const kind = textOf(chunk.match(/<\/b>\s*<br\s*\/?>([^<]+)<br/)?.[1]);
      const price = [...chunk.matchAll(/class="p-itemprice"[^>]*>([\s\S]*?)<\/p>/g)]
        .map(match => textOf(match[1]))
        .find(text => PRICE_LINE.test(text));

      return name ? [{name: kind ? `${name}, ${kind}` : name, ...moneyOf(price)}] : [];
    });
  const photos = picturesOf(mail).filter(picture => /ikea\.com\/.*\/images\/products\//.test(picture));
  const total = lineAfter(lines, /^total \(ttc\)$/i);
  if (!number || 0 === items.length || !PRICE_LINE.test(total ?? '')) return [];

  return [
    siteOrder(mail, 'ikea', {
      number,
      stage: mailStage(mail.subject),
      ...named(withPhotos(items, photos)),
      ...moneyOf(total),
    }),
  ];
};

/**
 * Relais Colis's "Votre colis <shop> <number> est disponible dans votre Relais Colis": the parcel waits at its pick-up
 * point. Joins the order with that parcel number.
 */
const relaisColisArrival = (mail: Mail): Scans[] => {
  const number = linesOf(mail)
    .join('\n')
    .match(/votre colis\s+(?:.+?\s+)?([A-Z0-9]{8,30})\s+est disponible/i)?.[1];
  const at = mail.date ? new Date(mail.date).toISOString() : undefined;
  if (!number || !at) return [];

  return [{trackingNumber: number.toUpperCase(), stage: 'pickup', steps: [{at, label: 'At the pick-up point'}]}];
};

export const SITES_STORES: MailReader[] = [
  {name: 'Decathlon', from: /(^|\.)decathlon\.(com|fr)$/, read: decathlon},
  {name: 'Fnac', from: /(^|\.)fnac\.com$/, read: fnac},
  {name: 'Darty', from: /(^|\.)darty\.com$/, read: darty},
  {name: 'IKEA', from: /(^|\.)ikea\.com$/, read: ikea},
  // Materiel.net's mails name its order number, while Colisée keys its orders by the inner id its pages load: left
  // alone, so none is doubled.
  {name: 'Materiel.net', from: /(^|\.)materiel\.net$/, read: () => []},
  {name: 'Relais Colis', from: /(^|\.)relaiscolis\.com$/, read: () => [], scans: relaisColisArrival},
];
