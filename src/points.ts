import type {Order, PickupPoint} from '../api/_lib/orders.ts';
import {carrierMark} from './carriers.ts';
import {deliveryOf} from './delivery.ts';

/**
 * Where your purchases waited for you: each pick-up point, how many parcels went there, which carriers brought them,
 * how long they took from payment, and when you last used it. One point comes under a few spellings ("35000, RENNES"
 * and "35000 RENNES", its name repeated in its address), so points are told apart by their name, in capitals and
 * without accents, or by their address when they have no name.
 */
export type PointUse = {
  key: string;
  /** Its name as the latest parcel gave it, in title case when it came in capitals: "LE PETIT BAR" is "Le Petit Bar". */
  name: string;
  /** Its town, from its address: "Rennes". */
  town?: string;
  parcels: number;
  /** The carriers' short names, the one with most parcels first. */
  carriers: string[];
  /** Days from payment to the point, for the parcels whose steps say. */
  days: number[];
  /** When the latest parcel for it was bought. */
  lastAt?: string;
};

const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

const keyOf = (point: PickupPoint): string | undefined => {
  const named = point.name?.trim() || point.address?.trim();

  return named ? plain(named) : undefined;
};

/** A name in capitals in title case ("BAR DU PORT" is "Bar Du Port"); one with small letters as it came. */
const tidy = (text: string): string => {
  const spaced = text.replace(/\s+/g, ' ').trim();

  return spaced !== spaced.toUpperCase()
    ? spaced
    : spaced
        .toLowerCase()
        .replace(/(^|[\s'/-])(\p{L})/gu, (_match, before: string, letter: string) => before + letter.toUpperCase());
};

/** "12 RUE DES TILLEULS, 35000, RENNES" is in Rennes: the words after the postcode. */
const townOf = (address: string | undefined): string | undefined => {
  const town = address?.match(/\b\d{5}\b[,\s]*([^,\d][^,]*)$/)?.[1]?.trim();

  return town ? tidy(town) : undefined;
};

/** A point's name, or the start of its address when it has none ("6 PLACE DES LICES, 35000 RENNES"). */
const nameOf = (point: PickupPoint): string =>
  tidy(
    point.name?.trim() ||
      point.address
        ?.split(',')[0]
        .replace(/\s+\d{5}\b.*$/, '')
        .trim() ||
      '',
  );

const newestFirst = (one: Order, other: Order) => (other.createdAt ?? '').localeCompare(one.createdAt ?? '');

/** Every pick-up point your purchases went to, most parcels first, then the one used last. */
export const pointsOf = (orders: Order[]): PointUse[] => {
  const groups = new Map<string, Order[]>();
  for (const order of orders) {
    const key = 'purchase' === order.side && order.point ? keyOf(order.point) : undefined;
    if (key) groups.set(key, [...(groups.get(key) ?? []), order]);
  }

  return [...groups]
    .map(([key, used]): PointUse => {
      const newest = [...used].sort(newestFirst);
      const named = newest.find(order => order.point?.name?.trim()) ?? newest[0];
      const carriers = new Map<string, number>();
      for (const order of used) {
        const carrier = order.carrier && carrierMark(order.carrier).name;
        if (carrier) carriers.set(carrier, (carriers.get(carrier) ?? 0) + 1);
      }
      const town = newest.map(order => townOf(order.point?.address)).find(Boolean);

      return {
        key,
        name: nameOf(named.point ?? {}),
        ...(town ? {town} : {}),
        parcels: used.length,
        carriers: [...carriers].sort((one, other) => other[1] - one[1]).map(([carrier]) => carrier),
        days: used.flatMap(order => deliveryOf(order)?.days ?? []),
        ...(newest[0].createdAt ? {lastAt: newest[0].createdAt} : {}),
      };
    })
    .sort((one, other) => other.parcels - one.parcels || (other.lastAt ?? '').localeCompare(one.lastAt ?? ''));
};
