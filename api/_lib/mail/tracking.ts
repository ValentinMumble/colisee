// Vinted's, Leboncoin's and the carriers' mails: a carrier's (often forwarded by Vinted) gives a parcel's step, which
// joins the order with that parcel number; Leboncoin's tell a step of the order of one of your ads; Vinted's receipt
// lands on its order by the transaction number.

import type {Scans} from '../carriers.js';
import type {Fact} from '../orders.js';
import {moneyOf} from '../parse.js';
import {dayOf, purchase, shortDay} from '../shops/common.js';
import {linksOf, linesOf, picturesOf, type Mail, type MailReader} from './common.js';

/** When the mail was sent, as UTC. */
const sentAt = (mail: Mail): string | undefined => (mail.date ? new Date(mail.date).toISOString() : undefined);

/**
 * Chronopost Pickup's "Votre colis est arrivé en relais Pickup" (also forwarded by Vinted): the parcel's number, waiting
 * at its pick-up point until the day it names.
 */
const readPickupArrival = (mail: Mail): Scans[] => {
  const lines = linesOf(mail);
  const at = lines.findIndex(line => /^num[ée]ro de colis$/i.test(line));
  const number = lines[at + 1]?.match(/^[A-Z0-9]{8,30}$/i)?.[0];
  const sent = sentAt(mail);
  if (at < 0 || !number || !sent) return [];
  const until = lines.findIndex(line => /jusqu.au$/i.test(line));
  const day = until < 0 ? undefined : dayOf(lines[until + 1]);

  return [
    {
      trackingNumber: number.toUpperCase(),
      stage: 'pickup',
      steps: [{at: sent, label: 'At the pick-up point', ...(day ? {detail: `Collect by ${shortDay(day)}`} : {})}],
    },
  ];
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

/** Leboncoin's mails: an order's summary, or the buyer of one of your ads got it. */
const readLeboncoin = (mail: Mail, url: URL): Fact[] =>
  /^r[ée]capitulatif de votre commande/i.test(mail.subject)
    ? readLeboncoinSummary(mail, url)
    : readLeboncoinReceived(mail);

/** "Votre colis ... a bien été reçu": the buyer of one of your ads got it. Tied to that ad's order when saved. */
const readLeboncoinReceived = (mail: Mail): Fact[] => {
  const ad = linksOf(mail)
    .map(link => link.match(/^https:\/\/www\.leboncoin\.fr\/[a-z_]+\/(\d+)\.htm/)?.[1])
    .find(Boolean);
  const sent = sentAt(mail);
  if (!ad || !sent || !/a bien été reçu/i.test(mail.subject)) return [];

  return [
    {
      site: 'leboncoin' as const,
      side: 'sale' as const,
      itemId: ad,
      stage: 'delivered' as const,
      timeline: [{at: sent, label: 'Delivered'}],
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

export const TRACKING: MailReader[] = [
  {
    name: 'Chronopost Pickup',
    from: /(^|\.)(relay\.vinted\.com|chronopost\.fr|pickup\.fr|pkup\.fr)$/,
    test: mail => /arriv[ée] en relais/i.test(mail.subject),
    read: () => [],
    scans: readPickupArrival,
  },
  {name: 'Leboncoin', from: /(^|\.)leboncoin\.fr$/, read: readLeboncoin},
  {name: 'Vinted', from: /(^|\.)vinted\.(fr|com)$/, read: readVintedReceipt},
];
