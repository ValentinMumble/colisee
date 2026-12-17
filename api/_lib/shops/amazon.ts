// Amazon's reader.

import {fromParis, type Scans} from '../carriers.js';
import {named, type Fact, type Stage, type Step} from '../orders.js';
import {ONE_DAY, textOf} from '../parse.js';
import {dayOf, decode, priceOf, purchase} from './common.js';

/** Amazon's tracking page for one parcel, from a link to it: only what names the parcel is kept. */
export const amazonTrackPage = (link: string): {orderId: string; url: string} | undefined => {
  const url = URL.canParse(link) ? new URL(link) : undefined;
  if (!url || !/(^|\.)amazon\.[a-z.]{2,6}$/.test(url.hostname)) return undefined;
  if (!/\/progress-tracker\/package\/?$/.test(url.pathname)) return undefined;
  const orderId = url.searchParams.get('orderId');
  const shipmentId = url.searchParams.get('shipmentId');
  if (!orderId || !shipmentId) return undefined;
  const parcel = new URLSearchParams({orderId, shipmentId, packageIndex: url.searchParams.get('packageIndex') ?? '0'});

  return {orderId, url: `https://${url.hostname}/progress-tracker/package?${parcel}`};
};

/** How far the tracking page's bar has come. */
const MILESTONES: Record<string, Stage> = {
  ORDERED: 'paid',
  SHIPPED: 'shipped',
  OUT_FOR_DELIVERY: 'shipped',
  DELIVERED: 'delivered',
};

const WEEKDAYS = [
  /dimanche|sunday/i,
  /lundi|monday/i,
  /mardi|tuesday/i,
  /mercredi|wednesday/i,
  /jeudi|thursday/i,
  /vendredi|friday/i,
  /samedi|saturday/i,
];

/** The day Amazon promises, as said on `today`: "Livraison prévue demain", "Arrive le jeudi", "Arriving 18 December". */
const promisedDay = (promise: string, today: string): string | undefined => {
  const noon = Date.parse(`${today}T12:00:00Z`);
  const ahead = (days: number) => new Date(noon + days * ONE_DAY).toISOString().slice(0, 10);
  if (/aujourd.hui|today/i.test(promise)) return ahead(0);
  if (/après-demain/i.test(promise)) return ahead(2);
  if (/demain|tomorrow/i.test(promise)) return ahead(1);
  const weekday = WEEKDAYS.findIndex(name => name.test(promise));

  return (
    dayOf(promise, today) ?? (weekday < 0 ? undefined : ahead((weekday - new Date(noon).getUTCDay() + 7) % 7 || 7))
  );
};

/** The page's own day ("2026-12-17", in Paris), from its clock. */
const pageDay = (html: string): string | undefined => {
  const readAt = Number(html.match(/[&;]ts=(1\d{12})\b/)?.[1]);

  return readAt ? new Date(readAt).toLocaleDateString('sv-SE', {timeZone: 'Europe/Paris'}) : undefined;
};

/** Amazon's scan names in English: an unknown one keeps its own words. */
const AMAZON_SCANS: [RegExp, string][] = [
  [/en cours de livraison|out for delivery/i, 'Out for delivery'],
  [/prêt (à être|pour le) retir|ready for (pick|collect)|disponible/i, 'Ready to collect'],
  [/(n'a pas pu|non|pas) (être )?livré|tentative|could not|attempted|undeliver/i, 'Could not be delivered'],
  [/\blivré|\bdelivered/i, 'Delivered'],
  [/retard|delay/i, 'Delayed'],
  [/arrivé|arrived/i, 'Arrived at a depot'],
  [/quitté les locaux|left the (seller|shipper)|picked up/i, 'Picked up by the carrier'],
  [/quitté|\bleft|departed/i, 'Left a depot'],
];

/**
 * The scans of that same page, under "Voir les informations mises à jour": already in it, hidden until that is pressed.
 * A day over its scans, newest first, each with its time, name and place. A scan with no time is left out: it is the
 * hand-over to the carrier, which the order already shows as its "Shipped" step.
 */
export const readAmazonScans = (_: URL, html: string): Scans[] => {
  const trackingNumber = textOf(html.match(/tracking-event-trackingId-text">([\s\S]*?)<\/div>/)?.[1]).match(
    /[A-Z0-9]{8,}$/,
  )?.[0];
  const today = pageDay(html);
  if (!trackingNumber || !today) return [];
  let day: string | undefined;
  let hour: number | undefined;
  let minute = 0;
  const steps: Step[] = [];
  for (const [, part, inner] of html.matchAll(
    /<span class="tracking-event-(date|time|message|location)">([\s\S]*?)<\/span>/g,
  )) {
    const text = textOf(inner);
    if ('date' === part) {
      // Written with no year: this one's, or the one before for a day still to come.
      day = dayOf(text, `${today.slice(0, 4)}-01-01`);
      if (day && today < day) day = `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
    } else if ('time' === part) {
      const time = text.match(/^(\d{1,2}):(\d{2})\s*(am|pm)?/i);
      hour = time ? (Number(time[1]) % (time[3] ? 12 : 24)) + (/pm/i.test(time[3] ?? '') ? 12 : 0) : undefined;
      minute = Number(time?.[2] ?? 0);
    } else if ('message' === part && text && day && undefined !== hour) {
      const [year, month, date] = day.split('-').map(Number);
      const words = text.replace(/’/g, "'");
      const label = AMAZON_SCANS.find(([pattern]) => pattern.test(words))?.[1] ?? text;
      steps.push({at: fromParis(year, month, date, hour, minute), label});
    } else if ('location' === part && text && undefined !== hour && steps.length) {
      steps[steps.length - 1].detail = text;
    }
  }
  steps.sort((one, other) => one.at.localeCompare(other.at));

  return steps.length ? [{trackingNumber, steps}] : [];
};

/**
 * Amazon's tracking page for one parcel: who carries it ("Expédié avec Amazon"), its number, how far it is and the day
 * it should come. The page says that day as "demain" or "jeudi", so it counts from the page's own clock.
 */
export const readAmazonTracking = (url: URL, html: string): Fact[] => {
  const data = html.match(/<script[^>]*>(\{[^<]*"progressTracker":[^<]*\})<\/script>/)?.[1];
  const page = amazonTrackPage(url.href);
  if (!data || !page) return [];
  const {trackingId, progressTracker, promise} = JSON.parse(data);
  const stage = MILESTONES[progressTracker?.lastReachedMilestone];
  const today = pageDay(html);
  const day = today && 'shipped' === stage ? promisedDay(promise?.promiseMessage ?? '', today) : undefined;
  const carrier = textOf(html.match(/<h3[^>]*>\s*(?:Expédié avec|Shipped with)\s+([^<]+)<\/h3>/i)?.[1]);

  return [
    {
      site: 'amazon',
      side: 'purchase',
      id: page.orderId,
      stage,
      ...(carrier ? {carrier} : {}),
      ...(trackingId ? {trackingNumber: trackingId} : {}),
      ...(day ? {expected: {day}} : {}),
      trackingUrl: page.url,
    },
  ];
};

/**
 * Amazon: a year of orders, ten a page, one card each. A card has a status line per parcel ("Delivered 5 December",
 * "Cancelled", "Return complete", "Return received" for a parcel sent back and refunded); none on an order long over.
 */
export const readAmazon = (host: string, html: string): Fact[] =>
  html
    .split('class="order-card js-order-card"')
    .slice(1)
    .map(chunk => {
      const card = chunk.replace(/<script[\s\S]*?<\/script>/g, '');
      const header = (label: string) =>
        textOf(
          card.match(
            new RegExp(
              `a-text-caps">\\s*(?:${label})\\s*</span>\\s*</div>\\s*<div class="a-row">\\s*<span[^>]*>([^<]+)<`,
            ),
          )?.[1],
        );
      const id = textOf(card.match(/yohtmlc-order-id">[\s\S]*?<span[^>]*dir="ltr"[^>]*>([^<]+)</)?.[1]);
      const createdAt = dayOf(header('Order placed|Commande effectuée'));
      const statuses = [...card.matchAll(/delivery-box__primary-text[^"]*">([\s\S]*?)<\/span>/g)]
        .map(match => textOf(match[1]))
        .filter(Boolean);
      const names = [...card.matchAll(/yohtmlc-product-title">\s*<a[^>]*>([\s\S]*?)<\/a>/g)].map(match =>
        textOf(match[1]),
      );
      const tracking = card.match(/href="([^"]*(?:ship-track|progress-tracker)[^"]*)"/)?.[1];

      let stage: Stage = 'done';
      let deliveredAt: string | undefined;
      if (
        0 < statuses.length &&
        statuses.every(status =>
          /cancel|annul|return (complete|received)|retour (termin|reçu)|refund|rembours/i.test(status),
        )
      ) {
        stage = 'cancelled';
      } else if (
        statuses.some(
          status =>
            !/not yet|pas encore/i.test(status) &&
            /arriving|dispatched|shipped|on the way|out for delivery|expédi|en cours|arrivée/i.test(status),
        )
      ) {
        stage = 'shipped';
      } else if (statuses.some(status => /delivered|livré/i.test(status))) {
        stage = 'delivered';
        deliveredAt = dayOf(
          statuses.find(status => /delivered|livré/i.test(status)),
          createdAt,
        );
      } else if (statuses.some(status => /ordered|preparing|not yet|préparation|commandé/i.test(status))) {
        stage = 'paid';
      }
      const timeline: Step[] = createdAt ? [{at: createdAt, label: 'Paid'}] : [];
      if (deliveredAt) timeline.push({at: deliveredAt, label: 'Delivered'});
      else if ('cancelled' === stage && createdAt) timeline.push({at: createdAt, label: statuses[0]});

      return purchase('amazon', {
        id,
        ...named(names),
        photo: card.match(/class="product-image">[\s\S]*?<img[^>]+src="([^"]+)"/)?.[1],
        ...priceOf(header('Total')),
        createdAt,
        updatedAt: deliveredAt,
        stage,
        trackingUrl: tracking ? new URL(decode(tracking), `https://${host}`).href : undefined,
        timeline,
        url: `https://${host}/your-orders/order-details?orderID=${id}`,
      });
    })
    .filter(fact => fact.id && fact.title);
