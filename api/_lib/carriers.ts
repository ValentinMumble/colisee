import {jsonAt, nextStream} from './ads.js';
import {pageOfNumber} from './numbers.js';
import type {Expected, LastMile, PickupPoint, Stage, Step} from './orders.js';
import {textOf} from './parse.js';

/**
 * What a carrier's Track page says about one parcel: its scans, and how far it got. The extension copies the Track page
 * you open from an order, or opens itself (Mondial Relay, Vinted Go, La Poste and Colissimo, Chronopost and Shop2Shop,
 * GLS, DPD, Relais Colis, Orange Connex);
 * the scans join the timeline of the order with that tracking number (store.ts, saveScans).
 */
export type Scans = {
  trackingNumber: string;
  steps: Step[];
  stage?: Extract<Stage, 'shipped' | 'pickup' | 'delivered'>;
  /** The carrier's own Track page for the number, for a person to open. */
  page?: string;
  /** The carrier's planned delivery; null when its page plans none (one planned before is over). */
  expected?: Expected | null;
  /** The carrier and number the parcel was handed to for its last stretch. */
  lastMile?: LastMile;
  /** The pick-up point it goes to, for a purchase whose site names none. */
  point?: PickupPoint;
  /** The start of the title of the sale it is the parcel of: it ties a number no order has yet (Vinted Go's mail). */
  sold?: string;
};

/** The Track page a person opens, for the carriers whose address is known from the number alone. */
export const trackPageOf = (host: string, number: string): string | undefined => {
  if (/(^|\.)chronopost\.fr$/.test(host)) return pageOfNumber('Chronopost', number);
  if (/(^|\.)vintedgo\.com$/.test(host)) return pageOfNumber('Vinted Go', number);
  if (/(^|\.)laposte\.fr$/.test(host)) return pageOfNumber('La Poste', number);

  return undefined;
};

/** The carriers whose Track pages the extension copies, by address. */
export const CARRIER_HOSTS =
  /(^|\.)(mondialrelay\.(com|fr)|vintedgo\.com|laposte\.fr|chronopost\.fr|chronoshop2shop\.fr|dpd\.de|relaiscolis\.com|orangeconnex\.(com|cn)|gls-france\.com)$/;

/** Track pages Colisée has a reader for, worth opening to read: Amazon's own parcels too, for one signed in there. */
const READ_PAGES =
  /^https:\/\/((www\.)?mondialrelay\.(com|fr)|vintedgo\.com|www\.laposte\.fr|www\.chronopost\.fr|www\.orangeconnex\.com|moncolis\.gls-france\.com|www\.amazon\.fr\/progress-tracker)\//;

/** The page to read a parcel's steps from, given its Track link: none when Colisée cannot read that carrier's. */
export const readablePage = (link: string | undefined, number: string | undefined): string | undefined => {
  if (!link) return undefined;
  const page = link.replace(/^http:/, 'https:');
  // Shop2Shop by Chronopost's own page has no reader: Chronopost's shows the same parcel.
  if (/^https:\/\/www\.chronoshop2shop\.fr\//.test(page) && number) {
    return trackPageOf('www.chronopost.fr', number.replace(/\s+/g, ''));
  }

  return READ_PAGES.test(page) ? page : undefined;
};

/** A tracking number as carriers write it in links and pages: no spaces, capitals. */
export const sameNumber = (one: string | undefined, other: string | undefined): boolean =>
  Boolean(one && other && one.replace(/\s+/g, '').toUpperCase() === other.replace(/\s+/g, '').toUpperCase());

/** Chronopost's scan names in English; one not listed stays in French. */
export const CHRONOPOST_SCANS: [RegExp, string][] = [
  [/déposé par l'expéditeur/i, 'Dropped off by the sender'],
  [/remis par le relais .* au chauffeur/i, 'Collected from the drop-off point'],
  [/pris en charge/i, 'Picked up by the carrier'],
  [/en cours d'acheminement/i, 'On its way'],
  [/entrée dans l'agence|arrivé(e)? (sur|dans) (le site|l'agence)/i, 'Arrived at a depot'],
  [/non connecté/i, 'Missed its connection'],
  [/en cours de livraison/i, 'Out for delivery'],
  [/disponible|mis à disposition|attente de retrait/i, 'Ready to collect'],
  [/livré|remis au destinataire/i, 'Delivered'],
];

const PARIS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
});

/** A time's day ("2026-12-12") and clock ("10:00") in Paris. */
const inParis = (iso: unknown): {day: string; clock: string} | undefined => {
  const at = 'string' === typeof iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return undefined;
  const parts = Object.fromEntries(PARIS.formatToParts(at).map(part => [part.type, part.value.padStart(2, '0')]));

  return {day: `${parts.year}-${parts.month}-${parts.day}`, clock: `${parts.hour}:${parts.minute}`};
};

/**
 * The Track page of a last-mile number. An international postal number (two letters, nine digits, two letters:
 * LB000000000BE) is delivered in France by La Poste, whose page the extension reads; other numbers get none.
 */
const lastMilePageOf = (number: string): string | undefined =>
  /^[A-Z]{2}\d{9}[A-Z]{2}$/.test(number) ? trackPageOf('www.laposte.fr', number) : undefined;

/** Orange Connex (eBay SpeedPAK) names the parcel's last carrier: "LM Carrier: [Bpost] , LM tracking No.: [LB...]". */
const LAST_MILE = /LM Carrier:\s*\[([^\]]+)\][\s,]*LM tracking No\.?:\s*\[\s*([A-Z0-9]+)\s*\]/i;

/** The carrier and number a scan hands the parcel to, if it is that hand-over. */
export const lastMileOf = (scan: string | undefined): LastMile | undefined => {
  const match = scan?.match(LAST_MILE);
  if (!match) return undefined;
  const number = match[2].toUpperCase();
  const url = lastMilePageOf(number);

  return {carrier: match[1].trim(), number, ...(url ? {url} : {})};
};

/** That hand-over as a step: "Handed to Bpost", with the new number. */
export const handedTo = (lastMile: LastMile) => ({label: `Handed to ${lastMile.carrier}`, detail: lastMile.number});

/**
 * A time French carriers write in Paris time with no zone ("09/12/2026 01:04"), as UTC: Paris is one hour ahead in
 * winter, two in summer.
 */
export const fromParis = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): string => {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  // Paris's offset from UTC at an instant: one hour in winter, two in summer.
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(
      PARIS.formatToParts(new Date(instant)).map(part => [part.type, Number(part.value)]),
    );

    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, second) - instant;
  };
  // The offset at the guess can be the wrong one on the nights the clocks change (01:30 Paris on 29 March is 00:30 UTC,
  // while 01:30 UTC is already summer time): the offset at the first answer settles it.
  const first = guess - offsetAt(guess);

  return new Date(guess - offsetAt(first)).toISOString();
};

/** Where a parcel stands, from the latest scan's English name: nowhere yet while it only has a label (not handed over). */
const stageOfScan = (label: string): Scans['stage'] =>
  'Delivered' === label
    ? 'delivered'
    : 'Ready to collect' === label
      ? 'pickup'
      : 'Label created' === label
        ? undefined
        : 'shipped';

/**
 * Chronopost (and Shop2Shop by Chronopost): its Track page loads `/tracking-no-cms/suivi-colis?listeNumerosLT=<n>`,
 * whose `tab` is the table of scans: "mercredi 09/12/2026<br>01:04", "CHRONOPOST NETWORKS<br>Colis non connecté",
 * "Lieu : Mörsdorf - DE (depot 0010)".
 */
export const readChronopost = (url: URL, body: unknown): Scans[] => {
  const trackingNumber = url.searchParams.get('listeNumerosLT');
  if (!url.pathname.endsWith('/suivi-colis') || !trackingNumber) return [];
  const table = 'object' === typeof body && null !== body ? (body as {tab?: unknown}).tab : undefined;
  if ('string' !== typeof table) return [];
  const steps: Step[] = [];
  for (const [, row] of table.matchAll(/<tr class="toggleElmt">([\s\S]*?)<\/tr>/g)) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(cell => cell[1]);
    const when = textOf(cells[0] ?? '').match(/(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})/);
    const scan = textOf((cells[1] ?? '').split(/<br\s*\/?>/i).at(-1) ?? '');
    if (!when || !scan) continue;
    const place = textOf(cells[2] ?? '')
      .match(/Lieu : (.+?)(?= Commentaire :| Point de |$)/)?.[1]
      ?.replace(/\s*\((depot|agence)[^)]*\)/i, '')
      .replace(/ - ([A-Z]{2})$/, ', $1');
    steps.push({
      at: fromParis(Number(when[3]), Number(when[2]), Number(when[1]), Number(when[4]), Number(when[5])),
      label: CHRONOPOST_SCANS.find(([pattern]) => pattern.test(scan))?.[1] ?? scan,
      ...(place ? {detail: place} : {}),
    });
  }
  steps.sort((one, other) => one.at.localeCompare(other.at));
  const latest = steps.at(-1);

  return latest ? [{trackingNumber, steps, stage: stageOfScan(latest.label)}] : [];
};

/** Mondial Relay's scan names in English; the depot's name, when it gives one, goes under it. */
export const MONDIAL_RELAY_SCANS: [RegExp, string][] = [
  [/en préparation chez l'expéditeur/i, 'Label created'],
  [/pris en charge en (locker|point relais|relais)|déposé/i, 'Dropped off by the sender'],
  [/expédié depuis le site logistique$/i, 'Collected from the drop-off point'],
  [/prise en charge .* site logistique/i, 'Arrived at a depot'],
  [/expédié depuis le site/i, 'Left a depot'],
  [/en cours de livraison|en cours d'acheminement|en route vers/i, 'On its way'],
  [/disponible|mis à disposition|restants? pour retirer/i, 'Ready to collect'],
  [/livré|récupéré|remis au destinataire/i, 'Delivered'],
  [/retour/i, 'Sent back'],
];

type MondialRelayEvent = {Date?: unknown; Libelle?: unknown};

/**
 * Mondial Relay: its Track page loads `/api/tracking?shipment=<n>`, whose `Expedition.Evenements` are the scans
 * ("Colis en cours de traitement sur le site HUB LEMANS"), timed in Paris time with no zone.
 */
export const readMondialRelay = (url: URL, body: unknown): Scans[] => {
  const shipment = (body as {Expedition?: {Numero?: unknown; Evenements?: unknown}} | null)?.Expedition;
  const trackingNumber = String(shipment?.Numero ?? url.searchParams.get('shipment') ?? '');
  if (!url.pathname.endsWith('/api/tracking') || !trackingNumber || !Array.isArray(shipment?.Evenements)) return [];
  const steps = (shipment.Evenements as MondialRelayEvent[]).flatMap((event): Step[] => {
    const when =
      'string' === typeof event.Date ? event.Date.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/) : null;
    const scan = 'string' === typeof event.Libelle ? event.Libelle.trim().replace(/\.$/, '') : '';
    // "Colis en cours de traitement sur le site X" comes seconds after its arrival there: the arrival tells it.
    if (!when || !scan || /en cours de traitement/i.test(scan)) return [];
    const [year, month, day, hour, minute, second] = when.slice(1).map(Number);
    const place = scan.match(/(?:sur|depuis) (?:notre site logistique de|le site) (?!logistique$)(.+)$/i)?.[1];

    return [
      {
        at: fromParis(year, month, day, hour, minute, second),
        label: MONDIAL_RELAY_SCANS.find(([pattern]) => pattern.test(scan))?.[1] ?? scan,
        ...(place ? {detail: place.toLowerCase().replace(/(^|[\s-])\p{L}/gu, letter => letter.toUpperCase())} : {}),
      },
    ];
  });
  steps.sort((one, other) => one.at.localeCompare(other.at));
  // A depot scans a parcel in more than once ("Prise en charge ... CARHAIX" twice): the first tells it.
  const told = steps.filter(
    (step, index) =>
      !steps.slice(0, index).some(earlier => earlier.label === step.label && earlier.detail === step.detail),
  );
  const latest = told.at(-1);

  return latest ? [{trackingNumber, steps: told, stage: stageOfScan(latest.label)}] : [];
};

/** Vinted Go's scan groups in English (its page writes them "in_transit", read as "inTransit"). */
const VINTED_GO_SCANS: Record<string, string> = {
  created: 'Label created',
  trackingCodeCreated: 'Label created',
  shipped: 'Dropped off by the sender',
  handOver: 'Picked up by the carrier',
  inTransit: 'On its way',
  inDepot: 'Arrived at a depot',
  leftDepot: 'Left a depot',
  inDelivery: 'Out for delivery',
  readyForPickup: 'Ready to collect',
  availableForPickup: 'Ready to collect',
  readyForCollectionAtMerchant: 'Ready to collect',
  delivered: 'Delivered',
  concluded: 'Delivered',
  pickupFailed: 'Pick-up failed',
  lost: 'Lost',
  disposed: "Couldn't be delivered",
  return: 'Sent back',
  returnInTransit: 'Sent back',
  returnToSender: 'Sent back',
};

type VintedGoEvent = {message?: unknown; timestamp?: unknown; group?: unknown};

/**
 * Vinted Go: its Track page (`/<lang>/tracking/<n>`) streams its scans as `"trackingEvents":[{message, timestamp:
 * "$D2026-12-08T17:35:03.116Z", group: "shipped"}]` in the Next.js data. A scan on the way names its place in its
 * message ("Colis arrivé au centre de tri: Lesquin, FR", "Le colis est en chemin vers Lyon, FR"), kept under it.
 */
export const readVintedGo = (url: URL, body: unknown): Scans[] => {
  const trackingNumber = url.pathname.match(/\/tracking\/([^/]+)$/)?.[1];
  if (!trackingNumber || 'string' !== typeof body) return [];
  const stream = nextStream(body);
  const start = stream.indexOf('"trackingEvents":[');
  if (start < 0) return [];
  const events = jsonAt(stream, start + '"trackingEvents":'.length);
  if (!Array.isArray(events)) return [];
  const steps = (events as VintedGoEvent[]).flatMap((event): Step[] => {
    const at = 'string' === typeof event.timestamp ? event.timestamp.replace(/^\$D/, '') : '';
    const group =
      'string' === typeof event.group ? event.group.replace(/_(\w)/g, (_, letter) => letter.toUpperCase()) : '';
    const message = 'string' === typeof event.message ? event.message : '';
    const depot = message.match(/centre de tri\s*:\s*(.+)$/i)?.[1];
    const towards = message.match(/en chemin vers (?!le\/la |la |le )(.+)$/i)?.[1];
    const label = depot ? 'Arrived at a depot' : (VINTED_GO_SCANS[group] ?? message);
    const detail = depot ?? towards;

    return Number.isNaN(Date.parse(at)) || !label ? [] : [{at, label, ...(detail ? {detail} : {})}];
  });
  steps.sort((one, other) => one.at.localeCompare(other.at));
  const latest = steps.at(-1);

  return latest ? [{trackingNumber, steps, stage: stageOfScan(latest.label)}] : [];
};

/** Orange Connex writes its scans in English, in title case ("Package Received"): Colisée's names, or sentence case. */
export const ORANGE_CONNEX_SCANS: [RegExp, string][] = [
  [/shipment data received/i, 'Label created'],
  [/package received/i, 'Picked up by the carrier'],
  [/out for delivery/i, 'Out for delivery'],
  [/(available|ready) for (pick.?up|collection)/i, 'Ready to collect'],
  [/^delivered\b/i, 'Delivered'],
];

/**
 * Orange Connex (eBay SpeedPAK): its Track page (`/tracking?trackingnumber=<n>`, up to 20 numbers) is copied as drawn;
 * each number's block lists its scans as "2026/12/09 11:35", "Package Received", "ShenZhen, CN". The page gives no time
 * zone: the times are read as Paris time, the zone the page is drawn in.
 */
export const readOrangeConnex = (url: URL, body: unknown): Scans[] => {
  if (!url.pathname.startsWith('/tracking') || 'string' !== typeof body) return [];

  return body
    .split(/class="[^"]*\btrackingNumber"[^>]*>/)
    .slice(1)
    .flatMap((block): Scans[] => {
      const trackingNumber = textOf(block.slice(0, block.indexOf('<')));
      let lastMile: LastMile | undefined;
      const rows = block.matchAll(
        /<p[^>]*class="col-md-3">\s*(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})\s*<\/p>\s*<p[^>]*class="col-md-6">([\s\S]*?)<\/p>\s*<p[^>]*class="col-md-3">([\s\S]*?)<\/p>/g,
      );
      const steps = [...rows].flatMap(([, year, month, day, hour, minute, activity, location]): Step[] => {
        const scan = textOf(activity);
        const place = textOf(location.replace(/<!---->/g, '')).replace(/^,\s*|,\s*$/g, '');
        const handed = lastMileOf(scan);
        if (handed) {
          lastMile = handed;

          return [
            {
              at: fromParis(Number(year), Number(month), Number(day), Number(hour), Number(minute)),
              ...handedTo(handed),
            },
          ];
        }

        return scan
          ? [
              {
                at: fromParis(Number(year), Number(month), Number(day), Number(hour), Number(minute)),
                label:
                  ORANGE_CONNEX_SCANS.find(([pattern]) => pattern.test(scan))?.[1] ??
                  scan.charAt(0) + scan.slice(1).toLowerCase(),
                ...(place ? {detail: place} : {}),
              },
            ]
          : [];
      });
      steps.sort((one, other) => one.at.localeCompare(other.at));
      const latest = steps.at(-1);

      return trackingNumber && latest
        ? [{trackingNumber, steps, stage: stageOfScan(latest.label), ...(lastMile ? {lastMile} : {})}]
        : [];
    });
};

/**
 * La Poste's event codes (its tracking API's, the same on its Track page) in English, with where each puts the parcel.
 * An unknown code keeps La Poste's French words.
 */
export const LA_POSTE_EVENTS: Record<string, {label: string; stage?: Scans['stage']}> = {
  DR1: {label: 'Label created'},
  PC1: {label: 'Picked up by La Poste', stage: 'shipped'},
  PC2: {label: 'Picked up by La Poste', stage: 'shipped'},
  ET1: {label: 'On its way', stage: 'shipped'},
  ET2: {label: 'On its way', stage: 'shipped'},
  ET3: {label: 'On its way', stage: 'shipped'},
  ET4: {label: 'On its way', stage: 'shipped'},
  EP1: {label: 'Waiting to be delivered', stage: 'shipped'},
  DO1: {label: 'In customs', stage: 'shipped'},
  DO2: {label: 'Out of customs', stage: 'shipped'},
  DO3: {label: 'Held in customs', stage: 'shipped'},
  PB1: {label: 'Delayed', stage: 'shipped'},
  PB2: {label: 'Back on its way', stage: 'shipped'},
  MD2: {label: 'Out for delivery', stage: 'shipped'},
  ND1: {label: 'Could not be delivered', stage: 'shipped'},
  AG1: {label: 'Ready to collect', stage: 'pickup'},
  RE1: {label: 'Sent back to the sender'},
  DI1: {label: 'Delivered', stage: 'delivered'},
  DI2: {label: 'Delivered back to the sender'},
};

type LaPosteEvent = {code?: unknown; label?: unknown; date?: unknown};
type LaPosteShipment = {
  idShip?: unknown;
  event?: unknown;
  estimDate?: unknown;
  estimHourMin?: unknown;
  estimHourMax?: unknown;
};

/**
 * La Poste and Colissimo: its Track page loads `/ssu/sun/back/suivi-unifie/<n>`, a list of shipments whose `event`s are
 * the scans, each with a code (DR1, PC1, DI1...), French words and a time with its zone.
 */
export const readLaPoste = (url: URL, body: unknown): Scans[] => {
  if (!url.pathname.includes('/suivi-unifie/') || !Array.isArray(body)) return [];

  return body.flatMap((entry): Scans[] => {
    const shipment = (entry as {shipment?: LaPosteShipment} | null)?.shipment;
    const trackingNumber = 'string' === typeof shipment?.idShip ? shipment.idShip : '';
    if (!trackingNumber || !Array.isArray(shipment?.event)) return [];
    let stage: Scans['stage'];
    const steps = (shipment.event as LaPosteEvent[])
      .flatMap((event): (Step & {stage?: Scans['stage']})[] => {
        const at = 'string' === typeof event.date ? new Date(event.date) : null;
        if (!at || Number.isNaN(at.getTime())) return [];
        const known = 'string' === typeof event.code ? LA_POSTE_EVENTS[event.code] : undefined;
        const label = known?.label ?? ('string' === typeof event.label ? textOf(event.label) : '');

        return label ? [{at: at.toISOString(), label, stage: known?.stage}] : [];
      })
      .sort((one, other) => one.at.localeCompare(other.at))
      .map(({stage: reached, ...step}) => {
        if (reached) stage = reached;

        return step;
      });

    // The planned delivery: its day, and its window as times of day (La Poste dates the window's ends wrongly).
    const planned = inParis(shipment.estimDate);
    const from = inParis(shipment.estimHourMin)?.clock;
    const to = inParis(shipment.estimHourMax)?.clock;
    const expected = planned ? {day: planned.day, ...(from && to ? {from, to} : {})} : null;

    return 0 < steps.length ? [{trackingNumber, steps, ...(stage ? {stage} : {}), expected}] : [];
  });
};

/** GLS's scan names in English ("bientôt disponible sur notre réseau": the sender only made the label). */
export const GLS_SCANS: [RegExp, string][] = [
  [/bientôt disponible sur notre réseau|en préparation/i, 'Label created'],
  [/en cours de livraison|en livraison/i, 'Out for delivery'],
  [/en cours d'acheminement|en transit|en route/i, 'On its way'],
  [/arrivé/i, 'Arrived at a depot'],
  [/retour/i, 'Sent back'],
  [/(n'a pas pu|non|pas) (être )?livré|absent/i, 'Could not be delivered'],
  [/livré|retiré|remis au destinataire/i, 'Delivered'],
  [/disponible|à retirer|déposé en relais/i, 'Ready to collect'],
  [/expédié|pris en charge/i, 'Picked up by the carrier'],
];

/**
 * GLS: the page its texts link to (`moncolis.gls-france.com/fr/<code>`), copied as drawn and read by its words, one per
 * line: "Colis" over the number, "Livraison prévue le" over the day, then under "Historique" each scan's time over its
 * name. Nothing on the page is pressed: it also holds the buttons that change the delivery.
 */
export const readGls = (_: URL, body: unknown): Scans[] => {
  if ('string' !== typeof body) return [];
  const lines = body
    .replace(/<(script|style|head|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .split(/<[^>]+>/)
    .map(textOf)
    .filter(Boolean)
    // A scan's day and time are drawn apart ("17/12/2026", then "01:19"): one line again.
    .flatMap((line, index, all) => {
      const isTime = (text = '') => /^\d{2}:\d{2}$/.test(text);
      const isDay = (text = '') => /^\d{2}\/\d{2}\/\d{4}$/.test(text);
      if (isDay(line) && isTime(all[index + 1])) return [`${line} ${all[index + 1]}`];

      return isTime(line) && isDay(all[index - 1]) ? [] : [line];
    });
  const after = (label: RegExp) => lines[lines.findIndex(line => label.test(line)) + 1] ?? '';
  const trackingNumber = after(/^colis$/i).match(/^[A-Z0-9]{8,14}$/)?.[0];
  const history = lines.findIndex(line => /^historique$/i.test(line));
  if (!trackingNumber || history < 0) return [];
  const steps = lines.slice(history + 1).flatMap((line, index, past): Step[] => {
    const when = line.match(/^(\d{2})\/(\d{2})\/(\d{4})\D+(\d{2}):(\d{2})$/);
    const scan = past[index + 1];
    if (!when || !scan || /^\d{2}\/\d{2}\/\d{4}/.test(scan)) return [];
    const [day, month, year, hour, minute] = when.slice(1).map(Number);
    const words = scan.replace(/’/g, "'");

    return [
      {
        at: fromParis(year, month, day, hour, minute),
        label: GLS_SCANS.find(([pattern]) => pattern.test(words))?.[1] ?? scan,
      },
    ];
  });
  steps.sort((one, other) => one.at.localeCompare(other.at));
  const latest = steps.at(-1);
  if (!latest) return [];
  const planned = lines
    .join(' ')
    .match(/livraison prévue (?:le )?(\d{2})\/(\d{2})\/(\d{4})/i)
    ?.slice(1);
  const expected = planned ? {day: `${planned[2]}-${planned[1]}-${planned[0]}`} : null;

  return [{trackingNumber, steps, stage: stageOfScan(latest.label), expected}];
};
