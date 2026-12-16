import {
  CHRONOPOST_SCANS,
  handedTo,
  lastMileOf,
  MONDIAL_RELAY_SCANS,
  ORANGE_CONNEX_SCANS,
  type Scans,
} from './carriers.js';
import {HttpError} from './http.js';
import type {LastMile, Order, Step} from './orders.js';
import {
  allOrders,
  countChange,
  FOLLOWED,
  FOLLOWED_ORDERS,
  isOfParcel,
  ORDERS,
  ordersAt,
  redis,
  saveScans,
} from './store.js';

/**
 * 17TRACK (api.17track.net, v2.4): one place that follows parcels at most carriers, so tracking refreshes without the
 * extension, on the phone too. Only the purchases you choose: following one registers its number (one of the account's
 * tracking numbers: 200 free, once), then 17TRACK asks the carrier by itself every 6 to 12 hours, and a refresh reads
 * what it has.
 */
const API = 'https://api.17track.net/track/v2.4';
/** 17TRACK takes at most 40 numbers a call. */
const BATCH = 40;

/** 17TRACK's carrier codes (its apicarrier.all.csv), by the carrier's name on the order or its Track link. */
const CARRIERS: [RegExp, number][] = [
  // Shop2Shop parcels from Germany travel with DPD there first (Vinted links them to tracking.dpd.de); Chronopost's
  // own feed gives 17TRACK nothing for them.
  [/tracking\.dpd\.de/i, 100007],
  [/mondial ?relay/i, 100304],
  [/vinted ?go/i, 101020],
  [/chrono/i, 100273],
  [/dpd/i, 100072],
  [/orange ?connex|speedpak/i, 190205],
  [/colissimo|la ?poste/i, 6051],
];

/** Error codes 17TRACK gives back: already registered, no tracking numbers left, a postcode or phone needed. */
const ALREADY_REGISTERED = -18019901;
const OUT_OF_NUMBERS = -18019908;

/** A parcel you bought, still on its way: it has a tracking number and is neither delivered nor over. */
export const isTracked = (order: Order): order is Order & {trackingNumber: string} =>
  Boolean(
    'purchase' === order.side &&
    order.trackingNumber &&
    order.stage &&
    !['delivered', 'done', 'cancelled'].includes(order.stage),
  );

export const numberOf = (order: {trackingNumber: string}) => order.trackingNumber.replace(/\s+/g, '').toUpperCase();

/** eBay's SpeedPAK numbers (Orange Connex), which eBay names no carrier for: "ES1003322508260UB0104013000N". */
const SPEEDPAK = /^[A-Z]{2}\d{10,}[A-Z]{2}\d{6,}N$/;

const carrierOf = (order: Order & {trackingNumber: string}): number | undefined =>
  CARRIERS.find(([pattern]) => pattern.test(`${order.carrier ?? ''} ${order.trackingUrl ?? ''}`))?.[1] ??
  (SPEEDPAK.test(numberOf(order)) ? 190205 : undefined);

/** Mondial Relay's parcels need the postcode they go to: Leboncoin's Track links carry it (`CodePostal=91750`). */
const postcodeOf = (order: Order): string | undefined => {
  if (!order.trackingUrl) return undefined;
  const address = new URL(order.trackingUrl);

  return address.searchParams.get('CodePostal') ?? address.searchParams.get('postcode') ?? undefined;
};

type Rejected = {number: string; error?: {code?: number; message?: string}};
type Answer<Accepted> = {code?: number; data?: {accepted?: Accepted[]; rejected?: Rejected[]}};

const call = async <Accepted>(path: string, body: unknown[]): Promise<Answer<Accepted>> => {
  const key = process.env.TRACK17_KEY;
  if (!key) throw new HttpError(503, 'No 17TRACK key on the server yet');
  // A 17TRACK that does not answer gives up after 10 s, rather than hold the refresh (and the orders' lock) open.
  const response = await fetch(`${API}/${path}`, {
    method: 'POST',
    headers: {'17token': key, 'content-type': 'application/json'},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new HttpError(504, '17TRACK did not answer');
  });
  if (401 === response.status) throw new HttpError(503, '17TRACK refused the key');
  if (!response.ok) throw new HttpError(502, `17TRACK answered ${response.status}`);

  return response.json() as Promise<Answer<Accepted>>;
};

const inBatches = <Item>(items: Item[]): Item[][] =>
  Array.from({length: Math.ceil(items.length / BATCH)}, (_, index) => items.slice(index * BATCH, (index + 1) * BATCH));

/** A 17TRACK scan: its sub-status in Colisée's words, for the scans that come with no French name Colisée knows. */
const SUB_STATUSES: Record<string, string> = {
  InfoReceived: 'Label created',
  InTransit_PickedUp: 'Picked up by the carrier',
  InTransit_Departure: 'Left a depot',
  InTransit_Arrival: 'Arrived at a depot',
  InTransit_CustomsProcessing: 'At customs',
  InTransit_CustomsReleased: 'Cleared customs',
  AvailableForPickup_Other: 'Ready to collect',
  OutForDelivery_Other: 'Out for delivery',
  Delivered_Other: 'Delivered',
  Exception_Returning: 'Sent back',
  Exception_Returned: 'Sent back',
  Exception_Lost: 'Lost',
  Exception_Delayed: 'Delayed',
};

type Event = {time_iso?: string; time_utc?: string; description?: string; location?: string; sub_status?: string};
type TrackInfo = {
  latest_status?: {status?: string};
  tracking?: {providers?: {events?: Event[]}[]};
};

const labelOf = (event: Event): string | undefined => {
  const description = event.description?.trim().replace(/\.$/, '') ?? '';
  const named = [...CHRONOPOST_SCANS, ...MONDIAL_RELAY_SCANS, ...ORANGE_CONNEX_SCANS].find(([pattern]) =>
    pattern.test(description),
  )?.[1];
  if (named) return named;
  if (event.sub_status?.startsWith('DeliveryFailure')) return 'Delivery failed';

  return SUB_STATUSES[event.sub_status ?? ''] ?? (description || undefined);
};

/** The place a scan names, in title case ("HUB LEMANS" as "Hub Lemans"). */
const placeOf = (event: Event): string | undefined => {
  // Mondial Relay names its depot in the scan, not as its place: "Expédié depuis le site HUB LEMANS".
  const place =
    event.location?.trim() ||
    event.description?.match(/(?:sur|depuis) (?:notre site logistique de|le site) (?!logistique\.?$)(.+?)\.?$/i)?.[1];

  // A country code after a comma stays in capitals ("ShenZhen, CN" as "Shenzhen, CN").
  return place
    ? place
        .toLowerCase()
        .replace(/(^|[\s-])\p{L}/gu, letter => letter.toUpperCase())
        .replace(/, (\p{L}{2})$/u, (_, code: string) => `, ${code.toUpperCase()}`)
    : undefined;
};

const STAGES: Record<string, Scans['stage']> = {
  InTransit: 'shipped',
  OutForDelivery: 'shipped',
  DeliveryFailure: 'shipped',
  AvailableForPickup: 'pickup',
  Delivered: 'delivered',
};

/** One parcel as 17TRACK has it: its scans, oldest first (several carriers' scans, for a parcel handed on). */
export function readTrackInfo(trackingNumber: string, info: TrackInfo | undefined): Scans {
  const events = (info?.tracking?.providers ?? []).flatMap(provider => provider.events ?? []);
  let lastMile: LastMile | undefined;
  const steps = events.flatMap((event): Step[] => {
    // Mondial Relay's "Colis en cours de traitement sur le site X" comes seconds after its arrival there: it tells it.
    if (/en cours de traitement/i.test(event.description ?? '')) return [];
    const time = Date.parse(event.time_utc ?? event.time_iso ?? '');
    // The hand-over to the last carrier: its new number (events come newest first, so the first one found is the last).
    const handed = lastMileOf(event.description);
    if (handed) {
      lastMile ??= handed;

      return Number.isNaN(time) ? [] : [{at: new Date(time).toISOString(), ...handedTo(handed)}];
    }
    const label = labelOf(event);
    const place = placeOf(event);

    return Number.isNaN(time) || !label
      ? []
      : [{at: new Date(time).toISOString(), label, ...(place ? {detail: place} : {})}];
  });
  steps.sort((one, other) => one.at.localeCompare(other.at));
  const told = steps.filter(
    (step, index) => !steps.slice(0, index).some(one => one.at === step.at && one.label === step.label),
  );

  return {
    trackingNumber,
    steps: told,
    stage: STAGES[info?.latest_status?.status ?? ''],
    ...(lastMile ? {lastMile} : {}),
  };
}

export type Refresh = {parcels: number; updated: number};

/** What 17TRACK needs to follow a purchase: its number, its carrier when known, Mondial Relay's postcode. */
const registration = (order: Order & {trackingNumber: string}) => {
  const carrier = carrierOf(order);
  const postcode = 100304 === carrier ? postcodeOf(order) : undefined;

  return {
    number: numberOf(order),
    ...(carrier ? {carrier} : {}),
    ...(postcode ? {destination_postal_code: postcode} : {}),
    tag: order.key.slice(0, 100),
  };
};

/**
 * The orders with the numbers you follow. Which ones they are is kept, so only they are read: all the orders are read
 * once for a number just followed, or when an order kept has moved to another key.
 */
async function followedOrders(): Promise<Order[]> {
  const store = redis();
  const numbers = Object.keys((await store.hgetall<Record<string, string>>(FOLLOWED)) ?? {});
  if (0 === numbers.length) return [];
  const kept = (await store.hmget<Record<string, string[] | null>>(FOLLOWED_ORDERS, ...numbers)) ?? {};
  const keys = [...new Set(numbers.flatMap(number => kept[number] ?? []))];
  const orders = await ordersAt(keys);
  if (numbers.every(number => kept[number]) && orders.length === keys.length) return orders;

  const all = Object.values(await allOrders());
  const found = numbers.map(number => [number, all.filter(order => isOfParcel(order, number))] as const);
  const index = Object.fromEntries(found.map(([number, list]) => [number, list.map(({key}) => key)]));
  await store.hset(FOLLOWED_ORDERS, index);

  return [...new Set(found.flatMap(([, list]) => list))];
}

/**
 * Brings the scans of the purchases you follow, still on their way, up to date from 17TRACK. A number just followed
 * has no scans for a few minutes, until 17TRACK has asked its carrier.
 */
export async function refreshTracking(): Promise<Refresh> {
  const orders = await followedOrders();
  const followed = await redis().hgetall<Record<string, string>>(FOLLOWED);
  const parcels = [
    ...new Map(
      orders
        .filter(isTracked)
        .filter(order => followed?.[numberOf(order)])
        .map(order => [numberOf(order), order]),
    ).values(),
  ];
  const scans: Scans[] = [];
  for (const batch of inBatches(parcels)) {
    const answer = await call<{number: string; track_info?: TrackInfo}>(
      'gettrackinfo',
      batch.map(order => ({number: numberOf(order)})),
    );
    for (const one of answer.data?.accepted ?? []) scans.push(readTrackInfo(one.number, one.track_info));
  }
  const keys = orders.map(({key}) => key);
  const {changed: updated} = await saveScans(scans, '17track', keys);

  return {parcels: parcels.length, updated};
}

/**
 * Starts following a purchase on its way on 17TRACK, which registers its number (one of the account's, unless 17TRACK
 * has it already), or stops reading it. Then refreshes the purchases followed.
 */
export async function followParcel(key: string, follow: boolean): Promise<Refresh> {
  const store = redis();
  const order = await store.hget<Order>(ORDERS, key);
  if (!order || !isTracked(order)) throw new HttpError(404, 'No purchase on its way with that key');
  if (!follow) {
    await store.hdel(FOLLOWED, numberOf(order));
    await store.hdel(FOLLOWED_ORDERS, numberOf(order));
    await countChange();

    return refreshTracking();
  }
  const answer = await call<{number: string}>('register', [registration(order)]);
  const refused = answer.data?.rejected?.find(one => ALREADY_REGISTERED !== one.error?.code);
  if (OUT_OF_NUMBERS === refused?.error?.code) throw new HttpError(402, '17TRACK has no tracking numbers left');
  if (refused) throw new HttpError(422, `17TRACK refused it: ${refused.error?.message ?? 'no reason given'}`);
  await store.hset(FOLLOWED, {[numberOf(order)]: new Date().toISOString()});
  await countChange();

  return refreshTracking();
}
