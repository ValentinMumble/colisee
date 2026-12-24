// Vinted's, Leboncoin's and the carriers' mails: a carrier's (often forwarded by Vinted) gives a parcel's step, which
// joins the order with that parcel number; Leboncoin's tell a step of the order of an ad, by the ad or its title;
// Vinted's land on their order by the conversation they link to or the transaction number. Those that tell no step and
// ask nothing of you are notices; those you still have to act on (a label to print) are left unread. A parcel to collect
// and a sale to confirm or send become reminders on the Mac.

import type {Scans} from '../carriers.js';
import {CODE_READY, type Fact, type PickupPoint, type Side, type Stage} from '../orders.js';
import {moneyOf} from '../parse.js';
import {dayOf, purchase, shortDay} from '../shops/common.js';
import {linksOf, linesOf, picturesOf, trackingOf} from './common.js';
import type {DriverCode, Mail, MailReader, Pickup, ToSend} from './common.js';

/** When the mail was sent, as UTC. */
const sentAt = (mail: Mail): string | undefined => (mail.date ? new Date(mail.date).toISOString() : undefined);

/** The code a Chronopost Pickup mail gives the shop beside its Pickup Pass (a picture), and the last day to collect. */
const pickupAtPickup = (mail: Mail): Pickup => {
  const lines = linesOf(mail);
  const code = lines.join(' ').match(/code de retrait suivant[^:]{0,40}: ?([A-Z0-9]{4,12})\b/i)?.[1];
  const at = lines.findIndex(line => /jusqu.au$/i.test(line));
  const until = at < 0 ? undefined : dayOf(lines[at + 1]);
  const barcode = picturesOf(mail).find(picture =>
    /^https:\/\/[\w.-]+\.pickup-services\.com\/api\/barcode\//.test(picture),
  );

  return {...(code ? {code} : {}), ...(barcode ? {barcode} : {}), ...(until ? {until} : {})};
};

/**
 * Chronopost Pickup's "Votre colis est arrivé en relais Pickup", and its reminder "vous attend toujours en relais" (also
 * forwarded by Vinted): the parcel's number, waiting at its pick-up point until the day it names.
 */
const readPickupArrival = (mail: Mail): Scans[] => {
  const lines = linesOf(mail);
  const at = lines.findIndex(line => /^num[ée]ro de colis$/i.test(line));
  const number = lines[at + 1]?.match(/^[A-Z0-9]{8,30}$/i)?.[0];
  const sent = sentAt(mail);
  if (at < 0 || !number || !sent) return [];
  const {until} = pickupAtPickup(mail);
  // The point's own lines: its name, its street, its town.
  const named = lines.findIndex(line => /^détails du relais pickup$/i.test(line));
  const [name, street, town] = named < 0 ? [] : lines.slice(named + 1);
  const point = name && street && /^\d{5} /.test(town ?? '') ? {name, address: `${street}, ${town}`} : undefined;

  return [
    {
      trackingNumber: number.toUpperCase(),
      stage: 'pickup',
      steps: [
        {
          at: sent,
          label: /attend toujours/i.test(mail.subject) ? 'Still at the pick-up point' : 'At the pick-up point',
          ...(until ? {detail: `Collect by ${shortDay(until)}`} : {}),
        },
      ],
      ...(point ? {point} : {}),
    },
  ];
};

/** Mondial Relay's mails about a parcel: what each says in its subject, and the step it tells. */
const MONDIAL_RELAY_STEPS: {subject: RegExp; stage: 'shipped' | 'pickup'; label: string}[] = [
  {subject: /est entre de bonnes mains/i, stage: 'shipped', label: 'Dropped off by the sender'},
  {subject: /votre colis prend la route/i, stage: 'shipped', label: 'Picked up by the carrier'},
  {subject: /^votre colis \d+ est disponible/i, stage: 'pickup', label: 'Ready to collect'},
  {subject: /votre colis vous attend/i, stage: 'pickup', label: 'Still at the pick-up point'},
];

/** A day with no year ("20/12") as "2026-12-20": the first one from the day the mail was sent. */
export const dayFrom = (text: string | undefined, sent: string): string | undefined => {
  const match = text?.match(/^(\d{2})\/(\d{2})$/);
  if (!match) return undefined;
  const year = Number(sent.slice(0, 4));
  const inYear = (one: number) => `${one}-${match[2]}-${match[1]}`;

  return inYear(year) < sent.slice(0, 10) ? inYear(year + 1) : inYear(year);
};

/** The line under a title ("RETRAIT JUSQU'AU"), where Mondial Relay's mails put what they say. */
const under = (lines: string[], title: RegExp): string | undefined =>
  lines[lines.findIndex(line => title.test(line)) + 1];

const LAST_DAY = /^retrait jusqu.au$/i;
const PLANNED_DAY = /^date de livraison estim[ée]e$/i;

/** The pick-up code a Mondial Relay mail gives, and the last day to collect. */
const pickupAtMondialRelay = (mail: Mail): Pickup | undefined => {
  const lines = linesOf(mail);
  if (!lines.some(line => /^code de retrait$/i.test(line))) return undefined;
  const code = under(lines, /^code de retrait$/i)?.match(/^[A-Z0-9]{4,12}$/i)?.[0];
  const until = dayFrom(under(lines, LAST_DAY), sentAt(mail) ?? '');

  return {...(code ? {code} : {}), ...(until ? {until} : {})};
};

/**
 * Mondial Relay's own mails: the parcel you dropped off, yours on its way (where to and when), ready to collect and
 * still waiting (where and until when). The parcel's number is in the text ("Votre colis n°10203040 a été pris en
 * charge"); the last two also hold your pick-up code.
 */
const readMondialRelayMail = (mail: Mail): Scans[] => {
  const step = MONDIAL_RELAY_STEPS.find(one => one.subject.test(mail.subject));
  const lines = linesOf(mail);
  const number = lines.join(' ').match(/\bcolis (?:[^°]{1,40} )?n° ?(\d{8,12})\b/i)?.[1];
  const sent = sentAt(mail);
  if (!step || !number || !sent) return [];
  const until = dayFrom(under(lines, LAST_DAY), sent);
  const planned = dayOf(under(lines, PLANNED_DAY));
  // The place under its kind: its name, then its address, up to the day.
  const from = lines.findIndex(line => /^(locker|points? relais ?®?|lieu de livraison)$/i.test(line));
  const to = lines.findIndex(line => LAST_DAY.test(line) || PLANNED_DAY.test(line));
  const [name, ...address] = 0 <= from && from < to && to - from <= 5 ? lines.slice(from + 1, to) : [];
  const point: PickupPoint | undefined = name && 0 < address.length ? {name, address: address.join(', ')} : undefined;

  return [
    {
      trackingNumber: number,
      stage: step.stage,
      steps: [{at: sent, label: step.label, ...(until ? {detail: `Collect by ${shortDay(until)}`} : {})}],
      ...(planned ? {expected: {day: planned}} : {}),
      ...(point ? {point} : {}),
    },
  ];
};

/**
 * Chronopost's "Votre colis XR000000000FR est en chemin": the parcel is on its way (to a Pickup point, in 2 to 3 days).
 * It holds no code: the one to collect it comes in the mail of its arrival.
 */
const readChronopostOnItsWay = (mail: Mail): Scans[] => {
  const number = mail.subject.match(/^votre colis\s+est en chemin\s+([A-Z0-9]{10,16})$/i)?.[1];
  const sent = sentAt(mail);
  if (!number || !sent) return [];

  return [{trackingNumber: number, stage: 'shipped', steps: [{at: sent, label: 'On its way'}]}];
};

/**
 * Leboncoin's "Récapitulatif de votre commande" (2020, before its pages Colisée reads): the item, its picture and the
 * total paid. It names no order number, so the mail's own Gmail id stands for one.
 */
const readLeboncoinSummary = (mail: Mail, url: URL): Fact[] => {
  const lines = linesOf(mail);
  const title = mail.subject.match(/commande de l.article (.+?) sur leboncoin$/i)?.[1];
  const total = lines[lines.findIndex(line => /^total payé$/i.test(line)) + 1];
  const at = mail.date ? new Date(mail.date).toISOString() : undefined;
  if (!title || !total || !at) return [];
  const photo = picturesOf(mail).find(picture => /leboncoin\.fr\/ad-thumb\//.test(picture));

  return [
    purchase('leboncoin', {
      id: `mail-${url.pathname.slice(1)}`,
      title,
      ...moneyOf(total.replace('.', ','), 'EUR'),
      ...(photo ? {photo} : {}),
      createdAt: at,
      stage: 'paid',
      timeline: [{at, label: 'Paid'}],
    }),
  ];
};

/** Leboncoin's mails about a parcel: what each says in its subject (with the order's title) and the step it tells. */
const LEBONCOIN_STEPS: {subject: RegExp; side: Side; stage: Stage; label: string}[] = [
  {
    subject: /^confirmation d.envoi de votre colis pour la commande (.+)$/i,
    side: 'purchase',
    stage: 'shipped',
    label: 'Handed to the carrier',
  },
  {
    subject: /^votre colis pour la commande (.+) a bien été envoyé$/i,
    side: 'sale',
    stage: 'shipped',
    label: 'Handed to the carrier',
  },
  {
    subject: /^votre colis pour la commande (.+) est disponible en point de retrait/i,
    side: 'purchase',
    stage: 'pickup',
    label: 'At the pick-up point',
  },
  {
    subject: /^confirmation de réception de votre colis pour la commande (.+)$/i,
    side: 'purchase',
    stage: 'delivered',
    label: 'Received',
  },
  {
    subject: /^votre colis pour (?:la commande|l.article) (.+?)(?: vendu sur leboncoin)? a bien été reçu$/i,
    side: 'sale',
    stage: 'delivered',
    label: 'Delivered',
  },
];

/** "Brass bell s'est vendu, confirmez sa disponibilité !" and, once you did, "Votre QR code de dépôt ...". */
const LEBONCOIN_SOLD = /^(.+) s.est vendu, confirmez sa disponibilité/i;
const LEBONCOIN_CODE = /^votre qr code de dépôt pour la commande (.+) est disponible$/i;
const LEBONCOIN_QR = /^https:\/\/api\.leboncoin\.fr\/api\/shippingproxy\/v\d+\/parcels\/[^/]+\/qrcode\.png$/;

/** A moment on Paris's clock: "2026-12-06" and "22:05". */
export const parisClock = (at: number): {until: string; hour: string} => {
  const [until, time] = new Date(at).toLocaleString('sv-SE', {timeZone: 'Europe/Paris'}).split(' ');

  return {until, hour: time.slice(0, 5)};
};

/** Colissimo's mails about a parcel: the title each opens with, and the step it tells. */
const COLISSIMO_STEPS: {title: RegExp; stage: 'shipped' | 'delivered'; label: string}[] = [
  {title: /^confirmation (?:de )?dépôt$/i, stage: 'shipped', label: 'Dropped off by the sender'},
  {title: /^en transit$/i, stage: 'shipped', label: 'In transit'},
  {title: /^jour de livraison$/i, stage: 'shipped', label: 'Out for delivery'},
  {title: /^incident (?:de )?livraison$/i, stage: 'shipped', label: 'Delayed'},
  {title: /^nouvelle livraison$/i, stage: 'shipped', label: 'Could not be delivered'},
  {title: /^(?:colis )?livré$/i, stage: 'delivered', label: 'Delivered'},
];

/**
 * Colissimo's mails, yours or of a parcel you sent: its step (by the title over the parcel's number: one subject serves
 * several), and the planned day with its hours ("Il sera livré", "samedi 19 décembre", "entre 10:00 et 14:00"). A delay
 * or a missed delivery ends the plan.
 */
const readColissimo = (mail: Mail): Scans[] => {
  const lines = linesOf(mail);
  const at = lines.findIndex(line => /^n° du colis\b/i.test(line));
  const number = `${lines[at] ?? ''} ${lines[at + 1] ?? ''}`.match(/colis\s*:?\s*([A-Z0-9]{11,15})\b/i)?.[1];
  const step = COLISSIMO_STEPS.find(({title}) => lines.slice(0, Math.max(at, 0)).some(line => title.test(line)));
  const sent = sentAt(mail);
  if (!number || !step || !sent) return [];
  const planned = lines.findIndex(line => /^il sera livré$/i.test(line));
  const hours = planned < 0 ? '' : (lines[planned + 2] ?? '');
  const day = colissimoDay(lines, sent);
  const [, from, to] = hours.match(/^entre (\d{2}:\d{2}) et (\d{2}:\d{2})$/i) ?? [];
  const isOff = ['Delayed', 'Could not be delivered'].includes(step.label);

  return [
    {
      trackingNumber: number.toUpperCase(),
      stage: step.stage,
      steps: [{at: sent, label: step.label}],
      ...(day ? {expected: {day, ...(from && to ? {from, to} : {})}} : isOff ? {expected: null} : {}),
    },
  ];
};

/** The day Colissimo plans to deliver: "aujourd'hui", or a day ("samedi 19 décembre"). */
const colissimoDay = (lines: string[], sent: string): string | undefined => {
  const planned = lines.findIndex(line => /^il sera livré$/i.test(line));
  const said = planned < 0 ? '' : (lines[planned + 1] ?? '');

  return /^aujourd.hui$/i.test(said) ? parisClock(Date.parse(sent)).until : dayOf(said, sent);
};

/** "Présentez au livreur ce QR code ou ce code confidentiel suivant :", then the code: for a reminder that day. */
const colissimoDriver = (mail: Mail): DriverCode | undefined => {
  const lines = linesOf(mail);
  const at = lines.findIndex(line => /code confidentiel suivant/i.test(line));
  const code = at < 0 ? undefined : lines[at + 1]?.match(/^\d{4,8}$/)?.[0];
  const sent = sentAt(mail);
  if (!code || !sent) return undefined;
  const day = colissimoDay(lines, sent);

  return {code, ...(day ? {day} : {})};
};

/** A delivery to plan again, or a code for the driver Colisée could not read: yours to act on. */
const isColissimoKept = (mail: Mail): boolean =>
  /echec de livraison/i.test(linesOf(mail).join(' ')) ||
  (/code confidentiel/i.test(linesOf(mail).join(' ')) && !colissimoDriver(mail));

/** A sale to confirm ("vous avez 48 heures pour confirmer"), then to drop off ("vous avez 3 jours pour déposer"). */
const leboncoinToSend = (mail: Mail): ToSend | undefined => {
  const subject = mail.subject.trim();
  const isSold = LEBONCOIN_SOLD.test(subject);
  if (!isSold && !LEBONCOIN_CODE.test(subject)) return undefined;
  const [, count, unit] =
    linesOf(mail)
      .join(' ')
      .match(isSold ? /vous avez (\d+) (heures?) pour confirmer/i : /vous avez (\d+) (jours?) pour déposer/i) ?? [];
  const sent = sentAt(mail);
  const hours = Number(count ?? 0) * (unit?.startsWith('h') ? 1 : 24);
  // The QR code to drop it off with: a picture Leboncoin serves to anyone with its address, which the reminder links to.
  // Without it, the mail stays until the parcel is sent.
  const qrCode = isSold ? undefined : picturesOf(mail).find(picture => LEBONCOIN_QR.test(picture));

  return {
    step: isSold ? 'confirm' : 'send',
    ...(sent && 0 < hours ? parisClock(Date.parse(sent) + hours * 3_600_000) : {}),
    ...(isSold ? {} : qrCode ? {qrCode} : {keep: true}),
  };
};

/**
 * The two mails of a sale before its parcel goes: the buyer, then that its drop-off code is there. Several ads sold as one
 * show only the first one's price, so it is left to Leboncoin's page.
 */
const readLeboncoinSale = (mail: Mail): Fact[] => {
  const subject = mail.subject.trim();
  const title = (subject.match(LEBONCOIN_SOLD) ?? subject.match(LEBONCOIN_CODE))?.[1];
  const sent = sentAt(mail);
  if (!title || !sent) return [];
  const sale: Fact = {site: 'leboncoin', side: 'sale', title, url: 'https://www.leboncoin.fr/messages'};
  if (LEBONCOIN_CODE.test(subject)) {
    const until = leboncoinToSend(mail)?.until;
    const detail = until && `Send by ${shortDay(until)}`;

    return [{...sale, stage: 'paid', timeline: [{at: sent, label: CODE_READY, ...(detail ? {detail} : {})}]}];
  }
  const person = linesOf(mail)
    .map(line => line.match(/^(.+) vous a acheté\s*:?$/i)?.[1])
    .find(Boolean);

  return [{...sale, ...(person ? {person} : {}), timeline: [{at: sent, label: 'Paid'}]}];
};

/**
 * Leboncoin's "Votre commande <title> a été annulée par le vendeur": a purchase called off, or one you sent back once
 * the seller has it, with what is paid back ("Total remboursé", fees included).
 */
const LEBONCOIN_CANCELLED = /^votre commande (.+) a été annulée(?: par .+)?$/i;
const readLeboncoinCancelled = (mail: Mail): Fact[] => {
  const title = mail.subject.trim().match(LEBONCOIN_CANCELLED)?.[1];
  const at = sentAt(mail);
  if (!title || !at) return [];
  const lines = linesOf(mail);
  const said = lines.findIndex(line => /^total remboursé/i.test(line));
  const amount = said < 0 ? undefined : lines.slice(said, said + 3).find(line => /\d\s*€$/.test(line));
  const price = amount ? moneyOf(amount.replace(/^\D+/, ''), 'EUR').price : undefined;

  return [
    {
      site: 'leboncoin',
      side: 'purchase',
      title,
      stage: 'cancelled',
      timeline: [{at, label: price ? 'Refunded' : 'Cancelled'}],
      ...(price ? {refunds: [{at, amount: price}]} : {}),
    },
  ];
};

/**
 * Leboncoin's mails: an order's summary, its refund, or a step of its parcel (the seller sent yours, the carrier has the
 * one you sent, your buyer got it). They name no order number: the ad they link to, else the title, ties them when saved.
 */
const readLeboncoin = (mail: Mail, url: URL): Fact[] => {
  if (/^r[ée]capitulatif de votre commande/i.test(mail.subject)) return readLeboncoinSummary(mail, url);
  if (leboncoinToSend(mail)) return readLeboncoinSale(mail);
  if (LEBONCOIN_CANCELLED.test(mail.subject.trim())) return readLeboncoinCancelled(mail);
  const step = LEBONCOIN_STEPS.find(one => one.subject.test(mail.subject));
  const title = step && mail.subject.match(step.subject)?.[1];
  const sent = sentAt(mail);
  if (!step || !title || !sent) return [];
  const ad = linksOf(mail)
    .map(link => link.match(/^https:\/\/www\.leboncoin\.fr\/[a-z_]+\/(\d+)\.htm/)?.[1])
    .find(Boolean);
  // A sale your buyer received names its price: it stands for the sale when Colisée never read it on Leboncoin.
  const price = 'sale' === step.side ? linesOf(mail).find(line => /^\d[\d\s.,]*\s*€$/.test(line)) : undefined;

  return [
    {
      site: 'leboncoin',
      side: step.side,
      ...(ad ? {itemId: ad} : {}),
      ...(price ? {...moneyOf(price, 'EUR'), orNew: `mail-${url.pathname.slice(1)}`} : {}),
      title,
      stage: step.stage,
      ...('purchase' === step.side ? trackingOf(mail) : {}),
      timeline: [{at: sent, label: step.label}],
    },
  ];
};

/**
 * Vinted's receipt for a purchase ("Ton reçu pour la commande « X »"): the item, the seller ("Vendeur", "Bénéficiaire"
 * in older ones), what was paid and the transaction, which is Vinted's order number, so it lands on the order Colisée
 * reads on Vinted (or stands for it, for one older than what Vinted still shows).
 */
const readVintedReceipt = (mail: Mail): Fact[] => {
  if (!/re[çc]u pour (ta|la) commande/i.test(mail.subject)) return [];
  const lines = linesOf(mail);
  const after = (label: RegExp) => lines[lines.findIndex(line => label.test(line)) + 1];
  const transaction = after(/^n° de transaction\s*:?$/i)?.match(/^\d+$/)?.[0];
  const title = after(/^commande\s*:?$/i)?.replace(/^["«]\s*|\s*["»]$/g, '');
  const paid = after(/^montant payé\s*:?$/i)?.match(/^[\d\s.,]+\s?€/)?.[0];
  const seller = after(/^(vendeur|bénéficiaire)\s*:?$/i);
  const at = mail.date ? new Date(mail.date).toISOString() : undefined;
  if (!transaction || !title || !paid || !at) return [];

  // An old receipt's order is long over: purchase() counts it done.
  return [
    purchase('vinted', {
      orderId: transaction,
      title,
      ...moneyOf(paid, 'EUR'),
      ...(seller ? {person: seller} : {}),
      createdAt: at,
      stage: 'paid',
      timeline: [{at, label: 'Paid'}],
    }),
  ];
};

/** Vinted's mail links go through its own counter, with the address they lead to written in base64. */
const vintedLinksOf = (mail: Mail): string[] =>
  linksOf(mail).map(link => {
    const wrapped = link.match(/^https:\/\/links\.vinted\.com\/(?:e\/)?t\/([\w-]+)/)?.[1];

    return wrapped ? Buffer.from(wrapped, 'base64url').toString('utf8').split('|')[0] : link;
  });

const SOLD = /^ton article s.est vendu/i;

/**
 * The last day to send what you sold. "Au cours des 5 prochains jours" counts working days from the sale to the same
 * time of day, or from the Monday at 10:00 for a weekend's sale, as Vinted's labels say ("à utiliser avant le").
 */
const vintedToSend = (mail: Mail): ToSend | undefined => {
  if (!SOLD.test(mail.subject)) return undefined;
  const days = Number(
    linesOf(mail)
      .join(' ')
      .match(/au cours des (\d{1,2}) prochains jours/i)?.[1] ?? 0,
  );
  const sent = sentAt(mail);
  if (0 === days || !sent) return {step: 'send'};
  const sold = parisClock(Date.parse(sent));
  const day = new Date(`${sold.until}T12:00:00Z`);
  const isWeekend = () => [0, 6].includes(day.getUTCDay());
  const goOn = () => {
    do day.setUTCDate(day.getUTCDate() + 1);
    while (isWeekend());
  };
  const hour = isWeekend() ? '10:00' : sold.hour;
  if (isWeekend()) goOn();
  for (let left = days; 0 < left; left--) goOn();

  return {step: 'send', until: day.toISOString().slice(0, 10), hour};
};

/** "Ton article s'est vendu !": the buyer, the item, its price, and (in its link) the conversation, the order's id. */
const readVintedSold = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const at = lines.findIndex(line => / a acheté$/.test(line));
  const price = lines[at + 2]?.match(/^[\d\s.,]+\s?€$/)?.[0];
  const conversation = vintedLinksOf(mail)
    .map(link => link.match(/\/inbox\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/)?.[1])
    .find(Boolean);
  const sent = sentAt(mail);
  if (at < 0 || !price || !conversation || !sent) return [];

  return [
    {
      site: 'vinted',
      side: 'sale',
      id: conversation,
      title: lines[at + 1],
      ...moneyOf(price, 'EUR'),
      person: lines[at].replace(/ a acheté$/, ''),
      createdAt: sent,
      stage: 'paid',
      timeline: [{at: sent, label: 'Paid'}],
      url: `https://www.vinted.fr/inbox/${conversation}`,
    },
  ];
};

/** "La transaction est finalisée": a sale is over and paid to you, by its transaction (Vinted's order number). */
const readVintedFinished = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const title = lines.map(line => line.match(/^La vente de (.+) a été réalisée avec succès/i)?.[1]).find(Boolean);
  const transaction = lines.map(line => line.match(/^N° de transaction\s*:\s*#?(\d+)$/i)?.[1]).find(Boolean);
  const price =
    lines[lines.findIndex(line => /^montant de la commande\s*:?$/i.test(line)) + 1]?.match(/^[\d\s.,]+\s?€$/)?.[0];
  const sent = sentAt(mail);
  if (!title || !transaction || !sent) return [];

  return [
    {
      site: 'vinted',
      side: 'sale',
      orderId: transaction,
      title,
      ...(price ? moneyOf(price, 'EUR') : {}),
      createdAt: sent,
      stage: 'done',
      timeline: [{at: sent, label: 'Finished'}],
    },
  ];
};

/**
 * Vinted's label for a sale ("<title> shipping label – use by 24/12/2026 10 h 00", once "Bordereau d'envoi Vinted"): the
 * parcel's number and the last day to send it, by its transaction (Vinted's order number). The label itself is in the
 * PDF it carries, and in Vinted's app.
 */
const readVintedLabel = (mail: Mail): Fact[] => {
  const lines = linesOf(mail);
  const after = (label: RegExp) => lines[lines.findIndex(line => label.test(line)) + 1];
  const transaction = lines
    .map((line, at) =>
      /^n° de transaction\s*:?$/i.test(line) ? lines[at + 1] : line.match(/^n° de transaction\s*:\s*#?(\d+)$/i)?.[1],
    )
    .find(found => /^#?\d{6,}$/.test(found ?? ''))
    ?.replace('#', '');
  const title = after(/^article\s*:?$/i);
  const number = after(/^n° de suivi\s*:?$/i)?.match(/^[A-Z0-9]{8,}$/i)?.[0];
  const [, day, month, year] = after(/^à envoyer avant le\s*:?$/i)?.match(/^(\d{2})\/(\d{2})\/(\d{4})\b/) ?? [];
  const sent = sentAt(mail);
  if (!transaction || !sent) return [];
  const until = year ? `${year}-${month}-${day}` : undefined;

  return [
    {
      site: 'vinted',
      side: 'sale',
      orderId: transaction,
      ...(title ? {title} : {}),
      ...(number ? {trackingNumber: number} : {}),
      stage: 'paid',
      timeline: [{at: sent, label: 'Shipping label ready', ...(until ? {detail: `Send by ${shortDay(until)}`} : {})}],
    },
  ];
};

const VINTED_LABEL = /shipping label – use by|^bordereau d.envoi vinted/i;

const TO_CONFIRM = /^(.+) - confirmation requise$/i;

/**
 * "<title> - Confirmation requise": your purchase was delivered, and you have until a day to say it is right (or to
 * report a problem), which the card shows and Vinted's app notifies you of. It names the order by its title only, which
 * ties it when saved.
 */
const readVintedToConfirm = (mail: Mail): Fact[] => {
  const title = mail.subject.trim().match(TO_CONFIRM)?.[1];
  const lines = linesOf(mail);
  const sent = sentAt(mail);
  if (!title || !sent || !lines.some(line => /ta commande a été livrée/i.test(line))) return [];
  const until = dayOf(lines.map(line => line.match(/^tu as jusqu.au (.+?) pour signaler/i)?.[1]).find(Boolean), sent);

  return [
    {
      site: 'vinted',
      side: 'purchase',
      title,
      stage: 'delivered',
      timeline: [{at: sent, label: 'Delivered', ...(until ? {detail: `Confirm by ${shortDay(until)}`} : {})}],
    },
  ];
};

const readVinted = (mail: Mail): Fact[] => {
  if (SOLD.test(mail.subject)) return readVintedSold(mail);
  if (/^la transaction est finalisée/i.test(mail.subject)) return readVintedFinished(mail);
  if (VINTED_LABEL.test(mail.subject.trim())) return readVintedLabel(mail);
  if (TO_CONFIRM.test(mail.subject.trim())) return readVintedToConfirm(mail);

  return readVintedReceipt(mail);
};

/**
 * Vinted Go's "Nous allons nous occuper de ton colis !": the parcel you dropped off, by its tracking number, and what is
 * in it ("Example brass be..." over its price), which tells the sale while Vinted's pages have not given the number.
 */
const readVintedDropOff = (mail: Mail): Scans[] => {
  const number = mail.subject.match(/occuper de ton colis\s*!?\s*#([A-Z0-9]{8,30})$/i)?.[1];
  const sent = sentAt(mail);
  if (!number || !sent) return [];
  const lines = linesOf(mail);
  const at = lines.findIndex(line => /^détails de la commande$/i.test(line));
  const sold = at < 0 ? undefined : lines[at + 1]?.replace(/\s*(?:\.{3}|…)$/, '');

  return [
    {
      trackingNumber: number.toUpperCase(),
      stage: 'shipped',
      steps: [{at: sent, label: 'Handed to the carrier'}],
      ...(sold ? {sold} : {}),
    },
  ];
};

/**
 * Vinted Go's "Ton colis arrive aujourd'hui !": a parcel you bought, by its tracking number, out for delivery to its
 * pick-up point. Another mail says when it is there.
 */
const readVintedArrivesToday = (mail: Mail): Scans[] => {
  const number = mail.subject.match(/^ton colis arrive aujourd.hui\s*!?\s*#([A-Z0-9]{8,30})$/i)?.[1];
  const sent = sentAt(mail);
  if (!number || !sent) return [];

  return [
    {
      trackingNumber: number.toUpperCase(),
      stage: 'shipped',
      steps: [{at: sent, label: 'Out for delivery'}],
      expected: {day: parisClock(Date.parse(sent)).until},
    },
  ];
};

/** Leboncoin's mails with nothing to keep or do: your ad is online, changed or removed, money on its way to your bank. */
const LEBONCOIN_NOTICES = [
  /^(la modification de )?votre annonce .+ est en ligne$/i,
  /^suppression de vos annonces/i,
  /^votre virement est en route/i,
  /le vendeur a confirmé la disponibilité de votre commande$/i,
];

/** Vinted's: money on its way to your bank, and the carrier's survey once a parcel is delivered. */
const VINTED_NOTICES = [/^le transfert bancaire est en cours/i, /^suite à votre livraison/i];

const oneOf = (subjects: RegExp[]) => (mail: Mail) => subjects.some(subject => subject.test(mail.subject.trim()));

export const TRACKING: MailReader[] = [
  {
    name: 'Chronopost Pickup',
    from: /(^|\.)(relay\.vinted\.com|chronopost\.fr|pickup\.fr|pkup\.fr)$/,
    test: mail => /(arriv[ée]|attend toujours) en relais/i.test(mail.subject),
    read: () => [],
    scans: readPickupArrival,
    pickup: pickupAtPickup,
  },
  {
    name: 'Chronopost',
    from: /(^|\.)chronopost\.fr$/,
    test: mail => /^votre colis\s+est en chemin\b/i.test(mail.subject),
    read: () => [],
    scans: readChronopostOnItsWay,
  },
  {
    name: 'Mondial Relay',
    from: /(^|\.)mondialrelay\.fr$/,
    read: () => [],
    scans: readMondialRelayMail,
    // "Votre colis n'attend que vous": to everyone, about no parcel.
    notice: mail => /votre colis n.attend que vous/i.test(mail.subject),
    pickup: pickupAtMondialRelay,
  },
  {
    name: 'Colissimo',
    from: /(^|\.)notif-colissimo-laposte\.info$/,
    read: () => [],
    scans: readColissimo,
    driver: colissimoDriver,
    keep: isColissimoKept,
  },
  {
    name: 'Leboncoin',
    from: /(^|\.)leboncoin\.fr$/,
    read: readLeboncoin,
    notice: oneOf(LEBONCOIN_NOTICES),
    toSend: leboncoinToSend,
  },
  {
    name: 'Vinted',
    from: /(^|\.)vinted\.(fr|com)$/,
    read: readVinted,
    scans: mail => [...readVintedDropOff(mail), ...readVintedArrivesToday(mail)],
    notice: oneOf(VINTED_NOTICES),
    toSend: vintedToSend,
  },
];
