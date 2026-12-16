// Carriers' texts, read on the Mac (scripts/texts/) and sent by scripts/mail-watch.py: a parcel's step, which joins the
// order with that parcel number, and the code to collect it with or to give the driver, which makes a reminder. Only
// texts sent under a carrier's name come here; anyone can write "your parcel" from a phone number. Their links are never
// opened: DPD's has the parcel's number in its address, Pickup's is the pass to show at the counter.

import type {Scans} from './carriers.js';
import type {Expected} from './orders.js';
import {isObject} from './parse.js';
import {dayFrom, parisClock} from './mail/tracking.js';
import {shortDay} from './shops/common.js';

/** One text: the name it was sent under, when (UTC), and its words. */
export type Text = {from: string; date: string; text: string};

export type TextReminder = {
  /** What it is of, one reminder each: a parcel's number (its mail's reminder is kept under it too), or its code. */
  of: string;
  name: string;
  notes: string[];
  /** The last day for it ("2026-12-23"), when the text says one. */
  until?: string;
  /** The parcel's number, for the order it is of. */
  parcel?: string;
  /** Where it waits, for a text with a pass and no code: the carrier's mail gives a code for the same parcel. */
  passAt?: string;
};

export type TextRead = {
  scans: Scans[];
  reminder?: TextReminder;
  /** Who sent the parcel, as the text names it, and its carrier: they tell the order when none has its number yet. */
  sender?: string;
  carrier?: string;
  /** The carrier's own page for the parcel, for Track: opened by you only. */
  trackingUrl?: string;
};

/** "CARREFOUR CONTACT" as "Carrefour Contact": carriers write most of their points in capitals. */
const asName = (place: string): string =>
  place === place.toUpperCase()
    ? place.toLowerCase().replace(/(^|[\s/&-])(\p{L})/gu, (_, before, letter) => `${before}${letter.toUpperCase()}`)
    : place;

/** Mondial Relay: a parcel ready to collect, then still waiting, each with its number, its place and its code. */
const readMondialRelay = (said: string, sent: string): TextRead => {
  const parcel = said.match(/\bcolis (\d{8,12})\b/i)?.[1];
  const code = said.match(/avec le code ([A-Z0-9]{4,12})\b/i)?.[1];
  const isReminder = /vous attend/i.test(said);
  const where = said.match(isReminder ? /vous attend au (.+?)\.?$/i : /est (?:disponible|arrivé) au (.+?)\. *Retirez/i);
  if (!parcel || !where) return {scans: []};
  const place = asName(where[1].replace(/^(p\.|point) relais |^locker (?=locker )/i, ''));

  return {
    scans: [
      {
        trackingNumber: parcel,
        stage: 'pickup',
        steps: [{at: sent, label: isReminder ? 'Still at the pick-up point' : 'Ready to collect', detail: place}],
      },
    ],
    ...(code
      ? {reminder: {of: parcel, name: `Collect at ${place}: ${code}`, notes: [`Parcel ${parcel}`], parcel}}
      : {}),
  };
};

/**
 * La Poste's Pickup points, for Colissimo, Chronopost and the shops they deliver: two codes to type at a locker, one after
 * the other, or a pass to show at a counter. They name no parcel number, so they tell no order's step.
 */
const readPickup = (said: string): TextRead => {
  const locker = said.match(
    /\bcodes (\d{3,8}) puis (\d{3,8}) pour retirer votre colis (.+?) disponible en (?:consigne )?(.+?)\. *\+/i,
  );
  if (locker) {
    const [, first, second, sender, place] = locker;

    return {
      scans: [],
      reminder: {
        of: `pickup:${first}-${second}`,
        name: `Collect at ${asName(place)}: ${first} then ${second}`,
        notes: [`${asName(sender)} parcel`],
      },
    };
  }
  const counter = said.match(
    /^votre colis (.+?) est arrivé au relais (.+?)\. *Présentez Pass ?: ?(?:https?:\/\/)?(n\.pkup\.fr\/\w+)/i,
  );
  if (!counter) return {scans: []};
  const [, sender, place, pass] = counter;
  const url = `https://${pass}`;

  return {
    scans: [],
    reminder: {
      of: url,
      name: `Collect at ${asName(place)}`,
      notes: [`${asName(sender)} parcel`, `The pass to show: ${url}`],
      passAt: place,
    },
  };
};

/** Vinted Go's "utilise le code 123456 pour récupérer ton colis avant le 05/09/2026": no place and no parcel number. */
const readVintedGo = (said: string): TextRead => {
  const match = said.match(/le code (\d{4,10}) pour récupérer ton colis(?: avant le (\d{2})\/(\d{2})\/(\d{4}))?/i);
  if (!match) return {scans: []};
  const [, code, day, month, year] = match;

  return {
    scans: [],
    reminder: {
      of: `vintedgo:${code}`,
      name: `Collect at Vinted Go: ${code}`,
      notes: ['Vinted parcel'],
      ...(year ? {until: `${year}-${month}-${day}`} : {}),
    },
  };
};

/** Decathlon's lockers: "Decathlon Lyon : Votre colis est disponible dans un locker. Codes ID 1234 et VALID 5678". */
const readDecathlon = (said: string): TextRead => {
  const match = said.match(/^(.+?) ?: ?votre colis est disponible.+codes? id (\d+) et valid (\d+)/i);
  if (!match) return {scans: []};
  const [, shop, id, valid] = match;

  return {
    scans: [],
    reminder: {
      of: `decathlon:${id}-${valid}`,
      name: `Collect at ${shop}: ID ${id}, VALID ${valid}`,
      notes: ['Decathlon parcel'],
    },
  };
};

/** The day a carrier plans to deliver, and between which hours, as its text says: today, or a day to come. */
const plannedIn = (said: string, sent: string): Expected | undefined => {
  const later = dayFrom(said.match(/sera livré le (\d{2}\/\d{2})\b/i)?.[1], sent);
  const day = later ?? (/\bce jour\b|aujourd'?hui/i.test(said) ? parisClock(Date.parse(sent)).until : undefined);
  const hours = said.match(/entre (\d{1,2})[:h](\d{2}) ?(?:et|-) ?(\d{1,2})[:h](\d{2})/i);
  if (!day) return undefined;

  return {
    day,
    ...(hours
      ? {from: `${hours[1].padStart(2, '0')}:${hours[2]}`, to: `${hours[3].padStart(2, '0')}:${hours[4]}`}
      : {}),
  };
};

/** Who sent the parcel: "colis 12AB3C45 de SHOP est en route", "colis SHOP est en chemin", "colis Shop XN...JB". */
const SENDERS = [
  /\bcolis \S+ de (.+?) est en /i,
  /\bcolis (\S.*?) (?:pour vous|est en chemin)/i,
  /\bcolis (\D+?) [A-Z]{2}\d{9}[A-Z]{2}\b/i,
];

/**
 * A parcel brought to your door: on its way, planned for a day, with the driver today, or missed. La Poste's and
 * Chronopost's are handed over against a code, which makes a reminder for that day.
 */
const toYourDoor =
  (carrier: string, number: RegExp) =>
  (said: string, sent: string): TextRead => {
    const parcel = said.match(number)?.[1];
    const planned = plannedIn(said, sent);
    const code = said.match(/contre (?:remise du )?code (\d{4,10})\b/i)?.[1];
    const isToday = planned?.day === parisClock(Date.parse(sent)).until;
    const label =
      isToday || /en cours de livraison|^livraison du colis/i.test(said)
        ? 'Out for delivery'
        : planned
          ? 'Delivery planned'
          : /en votre absence/i.test(said)
            ? 'Could not be delivered'
            : /est en route|avons un colis/i.test(said)
              ? 'On its way'
              : undefined;
    const sender = SENDERS.map(one => said.match(one)?.[1]).find(Boolean);
    const link = said.match(/\b(?:moncolis\.gls-france\.com|my\.dpd\.fr)\/\w+/)?.[0];
    const hours = planned?.from ? `${planned.from} to ${planned.to}` : undefined;
    const detail = hours ?? (planned && !isToday ? shortDay(planned.day) : undefined);

    return {
      carrier,
      ...(sender ? {sender} : {}),
      ...(link ? {trackingUrl: `https://${link}`} : {}),
      scans:
        parcel && label
          ? [
              {
                trackingNumber: parcel,
                stage: 'shipped',
                steps: [{at: sent, label, ...(detail ? {detail} : {})}],
                ...(planned ? {expected: planned} : {}),
              },
            ]
          : [],
      ...(code && planned
        ? {
            reminder: {
              // The code may change between the text of the day before and the day's.
              of: `${parcel ?? carrier.toLowerCase()}:${code}`,
              name: `Code for the ${carrier} driver: ${code}`,
              notes: [
                ...(hours ? [`Between ${hours.replace(' to ', ' and ')}`] : []),
                ...(parcel ? [`Parcel ${parcel}`] : []),
              ],
              until: planned.day,
              ...(parcel ? {parcel} : {}),
            },
          }
        : {}),
    };
  };

/**
 * The readers, by the name a text is sent under. scripts/texts/main.swift has the same names: it gives no other text, so
 * a new carrier goes in both.
 */
const READERS: Record<string, (said: string, sent: string) => TextRead> = {
  MRELAY: readMondialRelay,
  Pickup: readPickup,
  VintedGo: readVintedGo,
  DECATHLON: readDecathlon,
  Colissimo: toYourDoor('Colissimo', /\b(\d[A-Z]\d{11})\b/),
  Chronopost: toYourDoor('Chronopost', /\b([A-Z]{2}\d{9}[A-Z]{2})\b/),
  GLSFrance: toYourDoor('GLS', /\bcolis ([A-Z0-9]{8})\b/),
  'DPD France': toYourDoor('DPD', /\bmy\.dpd\.fr\/(\d{14})\b/),
  FedEx: toYourDoor('FedEx', /\b(\d{12})\b/),
  // UPS writes from a number of its own.
  '38238': toYourDoor('UPS', /\b(1Z[A-Z0-9]{16})\b/),
};

const isText = (body: unknown): body is Text =>
  isObject(body) &&
  'string' === typeof body.from &&
  'string' === typeof body.text &&
  'string' === typeof body.date &&
  !Number.isNaN(Date.parse(body.date));

/** What one carrier's text tells; nothing for one no reader knows. */
export const readText = (body: unknown): TextRead => {
  if (!isText(body) || !Object.hasOwn(READERS, body.from)) return {scans: []};
  const said = body.text.replace(/’/g, "'").replace(/\s+/g, ' ').trim();

  return READERS[body.from](said, new Date(body.date).toISOString());
};

/** Days a text that names no last day is worth a reminder: later, the parcel is collected or gone back. */
const WORTH_DAYS = 4;

/** Whether a text's reminder comes too late: its day is over, or it is an old text. */
export const isTooLate = ({until}: TextReminder, sent: string, now: number): boolean =>
  until ? until < parisClock(now).until : Date.parse(sent) < now - WORTH_DAYS * 86_400_000;
