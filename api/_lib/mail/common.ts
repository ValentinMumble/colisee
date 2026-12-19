// What the mail readers share: the mail as scripts/mail-watch.py sends it, its text as lines, its pictures, and the
// purchase fact an order mail gives.

import {decodeEntities} from '../entities.js';
import type {Scans} from '../carriers.js';
import type {Fact, Site, Stage, Step} from '../orders.js';
import {purchase} from '../shops/common.js';

/** One mail, as scripts/mail-watch.py sends it (its body), at mail://<sender's domain>/<Gmail id> (its address). */
export type Mail = {
  /**
   * `label`: from your 🛒 label. The others are of the last 30 days: `recent`, one of Amazon's or Fnac's; `tracking`, one
   * from Vinted, Leboncoin or a carrier; `shop`, a parcel's mail from a shop you labelled a mail of lately.
   */
  source: 'label' | 'recent' | 'tracking' | 'shop';
  /** The sender's address and name. */
  from: string;
  name: string;
  subject: string;
  /** When it was sent, with its zone ("2026-12-12T09:14:03+01:00"). */
  date: string | null;
  text: string | null;
  html: string | null;
};

/**
 * A reader of some mails: those of one shop or carrier (`from`, its sender's domain), or of one shop software's layout
 * (`test`, on the whole mail). The first reader that fits a mail reads it, the shops' own before the layouts. A shop's
 * mail gives orders (`read`); a carrier's gives its parcel's scans (`scans`), which join the order with that number.
 */
export type MailReader = {
  name: string;
  from?: RegExp;
  test?: (mail: Mail) => boolean;
  read: (mail: Mail, url: URL) => Fact[];
  scans?: (mail: Mail, url: URL) => Scans[];
  /** A mail that tells no step and asks nothing of you (your ad is online): the watcher may move it to the Trash too. */
  notice?: (mail: Mail) => boolean;
  /**
   * What you need to collect a parcel, from a mail that says it: the watcher leaves the mail in your inbox until you
   * have the parcel, or makes a reminder of it (on the Mac) and then lets it go.
   */
  pickup?: (mail: Mail) => Pickup | undefined;
  /** The code to give the driver, from a mail that says it: it makes a reminder, then the mail goes. */
  driver?: (mail: Mail) => DriverCode | undefined;
  /** Whether a mail that tells a step also holds something you may need (a missed delivery): it stays in your inbox. */
  keep?: (mail: Mail) => boolean;
  /** That you sold something and have to confirm or send it: the same, until it is on its way. */
  toSend?: (mail: Mail) => ToSend | undefined;
};

/**
 * The code to collect a parcel with (none when the mail only draws it, to be scanned), the picture of the code to show
 * (served to anyone with its address), and the last day to.
 */
export type Pickup = {code?: string; barcode?: string; until?: string};

/** The code to give the driver who brings a parcel to your door, and the day it comes. */
export type DriverCode = {code: string; day?: string};

/**
 * What to do with what you sold, the last day for it ("2026-12-23") and until about when that day, in Paris, when the
 * mail lets it be told. `keep`: the mail holds something you need to send it (a QR code), so it stays until you did.
 */
export type ToSend = {step: 'confirm' | 'send'; until?: string; hour?: string; keep?: boolean; qrCode?: string};

/** The sender's domain, as the mail's address gives it ("t.shopifyemail.com"). */
export const senderOf = (url: URL): string => url.hostname;

/** A domain without its mail-only parts: "email.shapeheart.com" and "www.shapeheart.com" as "shapeheart.com". */
export const siteDomain = (host: string): string => {
  const parts = host.toLowerCase().split('.');
  const keep = /\.(co|com|org)\.[a-z]{2}$/.test(host) ? 3 : 2;

  return parts.slice(-keep).join('.');
};

/** The mail as text lines, as it reads: blocks and cells on lines of their own, styles and scripts gone, no empty lines. */
export const linesOf = (mail: Mail): string[] => {
  const source = mail.html
    ? decodeEntities(
        mail.html
          .replace(/<(style|script|head|title)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
          .replace(/<br\s*\/?>|<\/(p|div|tr|td|th|h\d|li|table|section)>/gi, '\n')
          .replace(/<[^>]+>/g, ' '),
      )
    : (mail.text ?? '');

  return source
    .split('\n')
    .map(line => line.replace(/[\s ​‌͏]+/g, ' ').trim())
    .filter(Boolean);
};

/** The addresses of the mail's pictures, in order. */
export const picturesOf = (mail: Mail): string[] =>
  [...(mail.html ?? '').matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi)].map(match => decodeEntities(match[1]));

/** The addresses the mail links to, in order. */
export const linksOf = (mail: Mail): string[] =>
  [...(mail.html ?? '').matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)].map(match => decodeEntities(match[1]));

/** The addresses the mail's plain text gives: the real ones, where the links of its page go through the shop's counter. */
const textLinksOf = (mail: Mail): string[] => (mail.text ?? '').match(/https?:\/\/[^\s<>"()[\]]+/g) ?? [];

/** Carriers by the host of their tracking links, and the name Colisée gives them. */
const CARRIERS: [RegExp, string][] = [
  [/(^|\.)(laposte\.fr|colissimo\.(fr|com))$/, 'Colissimo'],
  [/(^|\.)chronopost\.fr$/, 'Chronopost'],
  [/(^|\.)mondialrelay\.(fr|com)$/, 'Mondial Relay'],
  [/(^|\.)dpd\.(fr|de|com|co\.uk)$/, 'DPD'],
  [/(^|\.)gls-(group|france)\.(eu|com|fr)$/, 'GLS'],
  [/(^|\.)ups\.com$/, 'UPS'],
  [/(^|\.)dhl\.(com|de|fr)$|(^|\.)dhl-usa\.com$/, 'DHL'],
  [/(^|\.)fedex\.com$/, 'FedEx'],
  [/(^|\.)tnt\.(com|fr)$/, 'TNT'],
  [/(^|\.)colisprive\.(com|fr)$/, 'Colis Privé'],
  [/(^|\.)relaiscolis\.com$/, 'Relais Colis'],
  [/(^|\.)postnl\.(nl|com)$/, 'PostNL'],
  [/(^|\.)royalmail\.com$/, 'Royal Mail'],
  [/(^|\.)bpost\.be$/, 'Bpost'],
  [/(^|\.)correos\.es$/, 'Correos'],
];

/** Link parameters that name a parcel's number. */
const PARCEL_PARAM = /^(exp|numero|num|number|tracknum|tracking_?(number|code)?|shipment|parcel|code|idc|colis)$/i;

/**
 * The parcel's tracking, where a mail gives it: a link to a carrier's tracking page (its number taken from the link,
 * else from the text), or a "tracking number" or "numéro de suivi" line. Nothing when the mail names no number.
 */
export const trackingOf = (mail: Mail): Pick<Fact, 'carrier' | 'trackingNumber' | 'trackingUrl'> => {
  const lines = linesOf(mail);
  const said = lines
    .join('\n')
    .match(
      /(?:tracking(?: number| code| id)?|num[ée]ro de (?:suivi|colis)|n° de suivi|sendungsnummer)[^\n\dA-Z]{0,40}\b([A-Z0-9]*\d[A-Z0-9]*)\b/i,
    )?.[1];
  for (const link of [...linksOf(mail), ...textLinksOf(mail)]) {
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      continue;
    }
    const carrier = CARRIERS.find(([host]) => host.test(url.hostname))?.[1];
    if (!carrier) continue;
    // The parameters that name the parcel come first: a Mondial Relay link also carries the shop's account (`ens`).
    const params = [...url.searchParams].sort(
      ([one], [other]) => Number(!PARCEL_PARAM.test(one)) - Number(!PARCEL_PARAM.test(other)),
    );
    const number =
      [...params.map(([, value]) => value), ...url.pathname.split('/')].find(
        part => /^[A-Z0-9]{8,30}$/i.test(part) && /\d/.test(part),
      ) ?? said;
    if (number) return {carrier, trackingNumber: number.toUpperCase(), trackingUrl: link};
  }

  return said && 8 <= said.length && said.length <= 30 ? {trackingNumber: said.toUpperCase()} : {};
};

/** The stage an order mail tells from its subject: sent, delivered, cancelled, or else placed and paid. */
export const mailStage = (subject: string): Stage => {
  if (/annul|cancel|storn|rembours|refund/i.test(subject)) return 'cancelled';
  if (/livr[ée]e?s?\b|delivered|zugestellt|entregado/i.test(subject)) return 'delivered';
  if (
    /exp[ée]di|envoy[ée]|shipped|on (its|the) way|dispatched|en route|(?:en|in) transit|versandt|unterwegs|enviado|tracking|suivi/i.test(
      subject,
    )
  )
    return 'shipped';

  return 'paid';
};

/** The step an order mail tells, by its stage: placed and paid, sent, delivered. */
const STEP: Partial<Record<Stage, string>> = {
  paid: 'Paid',
  shipped: 'Shipped',
  pickup: 'At the pick-up point',
  delivered: 'Delivered',
};

/**
 * A purchase from a shop Colisée has no site for, as one of its mails tells it: kept under "Other shops" as
 * `<shop's domain>/<order number>`, so the shop's later mails (sent, delivered) land on the same order. Dated by the
 * mail, with the step it tells in the order's timeline.
 */
export const shopOrder = (
  mail: Mail,
  order: Omit<Fact, 'site' | 'side' | 'id' | 'stage'> & {
    /** The shop's own domain ("bike24.net"): the order's key starts with it. */
    domain: string;
    /** Its order number as the shop writes it, or another number that names this one order (a receipt's). */
    number: string;
    /** The shop's name as people say it ("Bike24"). */
    shop: string;
    stage: Stage;
  },
): Fact => {
  const {domain, number, stage, ...rest} = order;
  const at = mail.date ? new Date(mail.date).toISOString() : undefined;
  const label = STEP[stage];
  const timeline: Step[] = at && label ? [{at, label}] : [];

  return purchase('shop', {
    id: `${domain}/${number.replace(/^#\s*/, '')}`,
    ...(at ? {createdAt: at, updatedAt: at} : {}),
    timeline,
    ...rest,
    stage,
  });
};

/**
 * An order of a shop Colisée also reads on its own site (Amazon, Cdiscount, Decathlon...): keyed as that site's reader
 * keys it (`amazon:<order number>`), so the mail lands on the same order. Saved from a mail, it only fills in what the
 * site's pages did not give, adds its step, and moves the stage forward. A mail with no title or price (a "shipped"
 * mail) only adds to an order Colisée already has.
 */
export const siteOrder = (
  mail: Mail,
  site: Site,
  order: Omit<Fact, 'site' | 'side' | 'id' | 'stage'> & {
    /**
     * The order number exactly as the site's own reader keys it, or as its `reference` where the site keys orders by
     * another id (Fnac, PrestaShop shops): saved, the order then joins the one with that reference.
     */
    number: string;
    stage: Stage;
  },
): Fact => {
  const {number, stage, ...rest} = order;
  const at = mail.date ? new Date(mail.date).toISOString() : undefined;
  const label = STEP[stage];

  return purchase(site, {
    id: number,
    ...(at ? {createdAt: at, updatedAt: at} : {}),
    timeline: at && label ? [{at, label}] : [],
    ...rest,
    stage,
  });
};
