// Mails of shops Colisée also reads on their own sites (Alltricks, Tradeinn, Matériel Vélo, Helidigital, Origin
// Hobbies): each order is keyed as the site's own reader keys it, or by the reference the site gives the order (a
// PrestaShop reference), so the mail lands on the same order.

import {named, type Fact, type Site, type Stage} from '../orders.js';
import {textOf} from '../parse.js';
import {priceOf, wordPressDay} from '../shops/common.js';
import {linesOf, mailStage, picturesOf, siteOrder, trackingOf, type Mail, type MailReader} from './common.js';

/** An item as a mail shows it: its name, its line's price in cents, its picture. */
type Line = {name: string; price?: number; photo?: string};

/**
 * The order a site's mail tells. One that lists the items and the price (an order mail) gives them all; one that does
 * not but whose subject says the parcel was sent, delivered or cancelled gives that stage alone (and the parcel's
 * tracking), which only moves an order Colisée already has. Any other gives nothing.
 */
const orderOf = (
  mail: Mail,
  site: Site,
  order: Omit<Fact, 'site' | 'side' | 'id' | 'stage' | 'title' | 'items'> & {
    number: string;
    items: Line[];
    stage?: Stage;
  },
): Fact[] => {
  const {number, items, price, stage = mailStage(mail.subject), ...rest} = order;
  const titled = named(items);
  // An order mail names no parcel yet: a "tracking" word in it is never one.
  const tracking = 'paid' === stage ? {} : trackingOf(mail);
  if (titled.title && undefined !== price) {
    return [siteOrder(mail, site, {number, stage, ...titled, price, ...tracking, ...rest})];
  }

  return 'paid' === stage ? [] : [siteOrder(mail, site, {number, stage, ...tracking, ...rest})];
};

/** A price alone on its line: "12,50 €", "41.00 EUR", "- 2,00 €". */
const PRICE_LINE = /^-?\s?(?:[€$£]\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:€|EUR))$/;

/** The price on the first line after the line at `at` that is one (Alltricks writes a ":" between them). */
const priceNear = (lines: string[], at: number): number | undefined =>
  0 > at ? undefined : priceOf(lines.slice(at + 1, at + 4).find(line => PRICE_LINE.test(line))).price;

/** The price after the first line that fits `label`. */
const priceAfter = (lines: string[], label: RegExp): number | undefined =>
  priceNear(
    lines,
    lines.findIndex(line => label.test(line)),
  );

/** Starts the line of a picture in `picturedLines` (a character no mail writes): its address follows. */
const PICTURE = '\uE000';

/** The mail as text lines (linesOf), each picture on a line of its own: PICTURE, then its address. */
const picturedLines = (mail: Mail): string[] =>
  linesOf({
    ...mail,
    html: mail.html?.replace(/<img\b[^>]*?\bsrc=(["'])([^"']+)\1[^>]*>/gi, `\n${PICTURE}$2\n`) ?? null,
  });

/** A PrestaShop order reference, nine capitals ("QWERTYUIO"), as the site's reader gives it. */
const REFERENCE = /^[A-Z]{9}$/;

/** A part of an Alltricks order sent by mail (its membership, "Alltricks Premium"): nothing ships. */
const DIGITAL = /mail|t[ée]l[ée]charg|num[ée]rique|digital/i;

/**
 * Alltricks' order mail ("Votre commande est confirmée !"): its number ("Commande n° 260301T012345678", as the site
 * keys it), then one part per seller ("Articles expédiés par"), each with its items (picture, name, "Prix :",
 * "Quantité :", "Total :") and its way of delivery. A part sent by mail (the Premium membership) is left out, as the
 * site leaves it out of the price. The site's price is the order's before any store credit ("Avoir(s)", "Cagnotte
 * premium") it was paid with.
 */
const alltricks = (mail: Mail): Fact[] => {
  const lines = picturedLines(mail);
  const words = lines.filter(line => !line.startsWith(PICTURE));
  const number = words.join('\n').match(/commande n°\s*:?\s*(\d{6}[A-Z]\d{9})\b/i)?.[1];
  if (!number) return [];
  const parts = lines
    .join('\n')
    .split(/^articles exp[ée]di[ée]s par$/im)
    .slice(1)
    .map(part => {
      const rows = part.split('\n');
      const way = rows[rows.findIndex(row => /^mode de livraison$/i.test(row)) + 1] ?? '';
      const items: Line[] = [];
      let photo: string | undefined;
      for (const [index, row] of rows.entries()) {
        // An item's own picture (the brand's logo follows it).
        if (row.startsWith(PICTURE) && /\/medium\//.test(row)) photo = row.slice(PICTURE.length);
        const name = rows[index - 1];
        if (!/^prix\s*:$/i.test(row) || !name || name.startsWith(PICTURE)) continue;
        const total = rows.slice(index + 1, index + 8).findIndex(next => /^total\s*:$/i.test(next));
        items.push({name, ...priceOf(0 > total ? undefined : rows[index + total + 2]), ...(photo ? {photo} : {})});
        photo = undefined;
      }

      return {way, items, digital: DIGITAL.test(way)};
    });
  const shipped = parts.filter(part => !part.digital);
  const total = priceAfter(words, /^total de la commande$/i);
  const credit = words
    .flatMap((line, index) => (/^(avoirs?(\(s\))?|cagnotte\b.*)$/i.test(line) ? [priceNear(words, index) ?? 0] : []))
    .reduce((sum, price) => sum + price, 0);
  const digital = parts
    .filter(part => part.digital)
    .flatMap(part => part.items)
    .reduce((sum, item) => sum + (item.price ?? 0), 0);

  return orderOf(mail, 'alltricks', {
    number,
    items: shipped.flatMap(part => part.items),
    price: undefined === total ? undefined : total + credit - digital,
    ...(shipped[0]?.way ? {carrier: shipped[0].way} : {}),
  });
};

/** "MONDIAL RELAY" as "Mondial Relay"; a short name ("DPD", "GLS") stays in capitals, as the site writes them. */
const capitalized = (text: string): string =>
  text.replace(/\p{L}+/gu, word =>
    3 < word.length ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toUpperCase(),
  );

/** A line of the amounts under Tradeinn's totals: "56.10 EUR", "-0.40 EUR", or an empty one ("EUR"). */
const TRADEINN_AMOUNT = /^(?:-?\s*\d[\d.,]*\s*|\{[^}]*\}\s*)?EUR$/;

/**
 * Tradeinn's order mail, whichever of its shops sold it (Bikeinn, Trekkinn: one account, numbered alike): "Numéro de
 * commande: 12345678" or "Order number:", each item over its "Ref:" and "Quantité:" lines with its line's price, and the
 * total price. Older mails put the totals' labels in a row, then their amounts, the total last; newer ones each label
 * over its amount. A newer item's name carries its size after a "/" ("Gravel tyre 700C x 40/ 700C x 40").
 */
const tradeinn = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const number = lines.join('\n').match(/(?:num[ée]ro de commande|order number)\s*:\s*(\d{8})\b/i)?.[1];
  if (!number) return [];
  const at = lines.findIndex(line => /^(prix total|total price)$/i.test(line));
  const amounts: string[] = [];
  for (const line of 0 > at ? [] : lines.slice(at + 1)) {
    if (!TRADEINN_AMOUNT.test(line)) break;
    amounts.push(line);
  }
  // A newer mail gives only the total under its label.
  const newer = 1 === amounts.length;
  const items = lines.flatMap((line, index) =>
    /^ref\s*:/i.test(line) && 0 < index && /^(quantit[ée]|quantity)\s*:/i.test(lines[index + 1] ?? '')
      ? [
          {
            name: newer ? lines[index - 1].replace(/\s*\/\s*(?=[^/]*$)/, ' ') : lines[index - 1],
            ...priceOf(lines[index + 2]),
          },
        ]
      : [],
  );
  const photos = picturesOf(mail).filter(picture => /\/products_image\//.test(picture));
  const carrier = lines
    .map(line => line.match(/^(?:mode de livraison|shipment method|shipping method)\s*:\s*(.+)$/i)?.[1])
    .find(Boolean);

  return orderOf(mail, 'tradeinn', {
    number,
    items: items.map((item, index) => (photos.length === items.length ? {...item, photo: photos[index]} : item)),
    price: priceOf(amounts.filter(amount => /\d/.test(amount)).at(-1)).price,
    ...(carrier ? {carrier: capitalized(carrier)} : {}),
  });
};

/**
 * Matériel Vélo's order mail ("Votre commande QWERTYUIO est validée"): the order's PrestaShop reference (the site keys
 * the order by its id, and gives the reference with it), then each item as its picture, its name with its options in
 * brackets, "Référence : <code>", its quantity ("x1") and its line's price (the old one first when it was discounted),
 * then "Montant total de votre commande", on its line or the next.
 */
const materielVelo = (mail: Mail): Fact[] => {
  const lines = picturedLines(mail);
  const words = lines.filter(line => !line.startsWith(PICTURE));
  const number = (mail.subject.match(/\bcommande\s+([A-Z]+)\b/) ??
    words.join('\n').match(/pour r[ée]f[ée]rence\s+([A-Z]+)\b/))?.[1];
  if (!number || !REFERENCE.test(number)) return [];
  const items = lines.flatMap((line, index): Line[] => {
    if (!/^r[ée]f[ée]rence\s*:/i.test(line) || !/^x\d+$/.test(lines[index + 1] ?? '')) return [];
    // "Pneu vélo (Coloris : noir - Dimension : 700x30)": the item, without its options.
    const name = (lines[index - 1] ?? '').replace(/\s*\([^()]*:[^()]*\)\s*$/, '');
    let end = index + 2;
    while (PRICE_LINE.test(lines[end] ?? '')) end++;
    const picture = lines[index - 2] ?? '';
    // The shop's own picture; an item with none shows a stand-in from another site.
    const photo =
      picture.startsWith(PICTURE) && /-cart_default\//.test(picture) ? picture.slice(PICTURE.length) : undefined;

    return name && !name.startsWith(PICTURE) && end > index + 2
      ? [{name, ...priceOf(lines[end - 1]), ...(photo ? {photo} : {})}]
      : [];
  });
  const at = words.findIndex(line => /^montant total de votre commande\b/i.test(line));
  const same = words[at]?.match(/:\s*(.+)$/)?.[1];

  return orderOf(mail, 'materielvelo', {
    number,
    items,
    price: same ? priceOf(same).price : priceNear(words, at),
  });
};

/** "Example battery 3S -" and "Mug - Couleur : Bleu" as "Example battery 3S" and "Mug": the item, without its options. */
const withoutOptions = (name: string): string =>
  name
    .replace(/\s+-\s+[^-:]+:\s*.+$/, '')
    .replace(/\s*-\s*$/, '')
    .trim();

/**
 * Helidigital's mails (PrestaShop). Its newer ones name the order's reference ("Commande : QWERTYUIO passée le"),
 * which the site gives with the order; its older ones ("Order: #012345 placed on", "Commande: #012346 passée le") the
 * order's id, padded with zeros, as the site keys it. Each item is its reference, name, unit price, quantity and
 * total, then "Total payé", "Total paid" or "Total TTC".
 */
const helidigital = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const text = lines.join('\n');
  const reference = text.match(/\b(?:[Cc]ommande|[Oo]rder)[^\S\n]*:?[^\S\n]*([A-Z]{9})\b/)?.[1];
  const said = text.match(/\b(?:commande|order)\s*:?\s*#\s*(\d{5,})\b/i)?.[1];
  const number = reference ?? (said && String(Number(said)));
  if (!number) return [];
  const items = lines.flatMap((line, index) => {
    if (
      !/^\d{1,4}$/.test(line) ||
      !PRICE_LINE.test(lines[index - 1] ?? '') ||
      !PRICE_LINE.test(lines[index + 1] ?? '')
    ) {
      return [];
    }
    let at = index - 1;
    while (0 < at && PRICE_LINE.test(lines[at])) at--;
    const name = withoutOptions(lines[at]);

    return name ? [{name, ...priceOf(lines[index + 1])}] : [];
  });

  return orderOf(mail, 'helidigital', {
    number,
    items,
    price: priceAfter(lines, /^total\s*(pay[ée]|paid|ttc)\s*:?$/i),
  });
};

/**
 * WooCommerce's total: its "Total:" row (not "Subtotal:"), in the language the shop wrote that mail in ("Totalt:"),
 * "327.00 € (includes 54.50 € VAT)".
 */
const wooTotal = (html: string): string | undefined => {
  for (const match of html.matchAll(/<th\b[^>]*>((?:(?!<\/?t[hd]\b)[\s\S])*)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi)) {
    if (/^(total|totalt|totale|yhteensä|gesamt(summe)?|summe)\s*:?$/i.test(textOf(match[1]))) return textOf(match[2]);
  }

  return undefined;
};

/**
 * Origin Hobbies' mails (WooCommerce): received, complete (sent, with the parcel's carrier and number from its tracking
 * plugin), refunded, all with the order's items (`order_item` rows: name, quantity, price; a combo's parts are named
 * "The combo → The part", kept by the part's own name as the site keeps them) and its total. "[Order #1234] (March 2,
 * 2026)" gives the number, as the site keys it, and the day it was placed: a mail sent on another day is the order mail
 * sent again (after a change), and adds no step. A mail from a person at the shop has no such rows, and gives nothing;
 * so does a note added to the order or a partial refund.
 */
const originHobbies = (mail: Mail): Fact[] => {
  const html = mail.html ?? '';
  const items = [...html.matchAll(/<tr\b[^>]*\bclass="[^"]*\border_item\b[^"]*"[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap(
    ([, row]) => {
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => cell[1]);
      // Its options ("Color: White") are listed under its name.
      const name = textOf((cells[0] ?? '').replace(/<(ul|dl|ol)\b[\s\S]*?<\/\1>/gi, ' '))
        .split(/\s*(?:&rarr;|→)\s*/)
        .at(-1);

      return name ? [{name, ...priceOf(textOf(cells.at(-1)))}] : [];
    },
  );
  const heading = linesOf(mail)
    .map(line =>
      line.match(/^\[(?:order|commande|tilaus|beställning|bestellung)\s*(?:n°\s*)?#\s*(\d+)\]\s*\(([^)]+)\)/i),
    )
    .find(Boolean);
  const number = heading?.[1] ?? mail.subject.match(/#\s*(\d+)/)?.[1];
  if (!number || !items.length || /note added|note ajout[ée]e|partial/i.test(mail.subject)) return [];
  // "Completed" is WooCommerce's word for an order the shop has sent.
  const stage = /\b(is now complete|completed|termin[ée]e)\b/i.test(mail.subject) ? 'shipped' : mailStage(mail.subject);
  const placed = heading && wordPressDay(heading[2].trim());
  const resent = 'paid' === stage && placed && mail.date && placed !== mail.date.slice(0, 10);
  const provider = textOf(html.match(/<span\b[^>]*\bclass="tracking_provider"[^>]*>([\s\S]*?)<\/span>/i)?.[1]);
  const parcel = html.match(/<a\b[^>]*\bclass="tracking_number"[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
  const trackingNumber = textOf(parcel?.[2]);

  return orderOf(mail, 'originhobbies', {
    number,
    items,
    price: priceOf(wooTotal(html)).price,
    stage,
    ...(resent ? {timeline: []} : {}),
    ...(provider ? {carrier: provider} : {}),
    ...(trackingNumber ? {trackingNumber, trackingUrl: textOf(parcel?.[1])} : {}),
  });
};

export const SITES_BIKES: MailReader[] = [
  {name: 'Alltricks', from: /(^|\.)alltricks\.[a-z.]+$/, read: alltricks},
  {name: 'Tradeinn', from: /(^|\.)tradeinn\.com$/, read: tradeinn},
  {name: 'Matériel Vélo', from: /(^|\.)materiel-velo\.com$/, read: materielVelo},
  {name: 'Helidigital', from: /(^|\.)helidigital\.com$/, read: helidigital},
  {name: 'Origin Hobbies', from: /(^|\.)originhobbies\.com$/, read: originHobbies},
];
