import type {Site} from './orders.js';

/**
 * One of your own ads, as your ads page shows it. Only pages that list your own ads are read (Leboncoin's "Mes
 * annonces", your Vinted profile while you are signed in), so nobody else's ad is kept.
 */
export type Ad = {
  /** `leboncoin:<ad id>`. */
  key: string;
  site: Site;
  title: string;
  photo?: string;
  /** In cents. */
  price?: number;
  url?: string;
  listedAt?: string;
  /** On sale, or not shown any more (paused, expired, sold). */
  open: boolean;
  sold?: boolean;
  views?: number;
  favourites?: number;
  messages?: number;
};

/** The ads one page lists, and whether it lists them all (then any other ad of that site is gone from it). */
export type AdsPage = {site: Site; ads: Ad[]; complete: boolean};

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  'object' === typeof value && null !== value && !Array.isArray(value);
const text = (value: unknown): string | undefined => ('string' === typeof value && value ? value : undefined);
const count = (value: unknown): number | undefined => ('number' === typeof value ? value : undefined);

/** Leboncoin's "Mes annonces": api.leboncoin.fr/api/dashboard/v1/search, your account's ads with their numbers. */
const readLeboncoin = (body: Json): AdsPage | undefined => {
  if (!Array.isArray(body.ads)) return undefined;
  const ads = body.ads.filter(isObject).flatMap((ad): Ad[] => {
    const id = ad.list_id;
    const title = text(ad.subject);
    if (!id || !title) return [];
    const images = isObject(ad.images) ? ad.images : {};
    const thumbs = Array.isArray(images.urls_thumb) ? images.urls_thumb : [];
    const stats = isObject(ad.stats) ? ad.stats : {};

    return [
      {
        key: `leboncoin:${id}`,
        site: 'leboncoin',
        title,
        photo: text(thumbs[0]) ?? text(images.thumb_url) ?? text(images.small_url),
        price: count(ad.price_cents),
        url: text(ad.url) ?? `https://www.leboncoin.fr/ad/${id}`,
        listedAt: text(ad.first_publication_date)?.replace(' ', 'T'),
        open: 'active' === ad.status,
        views: count(stats.Views),
        favourites: count(stats.Favorites),
        messages: count(stats.Messages),
      },
    ];
  });

  return {site: 'leboncoin', ads, complete: ads.length >= Number(body.total ?? Infinity)};
};

/** The JSON value that starts at `start` in `text`, read up to its closing brace or bracket. */
export const jsonAt = (text: string, start: number): unknown => {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const character = text[index];
    if (inString) {
      if ('\\' === character) index++;
      else if ('"' === character) inString = false;
    } else if ('"' === character) inString = true;
    else if ('{' === character || '[' === character) depth++;
    else if ('}' === character || ']' === character) {
      depth--;
      if (0 === depth) return JSON.parse(text.slice(start, index + 1));
    }
  }

  return undefined;
};

/** The data a Next.js page streams into its HTML (`self.__next_f.push([1, "..."])`), joined into one text. */
export const nextStream = (html: string): string =>
  [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)]
    .map(match => {
      try {
        return JSON.parse(match[1]) as string;
      } catch {
        return '';
      }
    })
    .join('');

const numberIn = (line: unknown): number | undefined => {
  const found = 'string' === typeof line ? line.match(/\d[\d\s\u202f]*/) : null;

  return found ? Number(found[0].replace(/\D/g, '')) : undefined;
};

/**
 * Your Vinted profile (`/member/<id>`), as drawn while you are signed in: its wardrobe, with each item's views and
 * favourites. Read only when the signed-in user owns the profile and every item.
 */
const readVinted = (url: URL, html: string): AdsPage | undefined => {
  const member = url.pathname.match(/^\/member\/(\d+)/)?.[1];
  const stream = nextStream(html);
  const signedIn = stream.match(/"initialUserState":\{"user":\{"id":(\d+)/)?.[1];
  const marker = '"initialWardrobeItems":';
  const at = stream.indexOf(marker);
  if (!member || member !== signedIn || -1 === at) return undefined;
  let wardrobe: unknown;
  try {
    wardrobe = jsonAt(stream, at + marker.length);
  } catch {
    return undefined;
  }
  if (!isObject(wardrobe) || !Array.isArray(wardrobe.items)) return undefined;
  const items = wardrobe.items.filter(isObject);
  if (items.some(item => !isObject(item.user) || String(item.user.id) !== member)) return undefined;
  const ads = items.flatMap((item): Ad[] => {
    const title = text(item.title);
    if (!item.id || !title || item.isDraft) return [];
    const price = isObject(item.price) ? Number(item.price.amount) : NaN;
    const box = isObject(item.itemBox) ? item.itemBox : {};

    return [
      {
        key: `vinted:${item.id}`,
        site: 'vinted',
        title,
        photo: text(item.thumbnailUrl),
        price: Number.isFinite(price) ? Math.round(price * 100) : undefined,
        url: text(item.url) ?? `https://www.vinted.fr/items/${item.id}`,
        open: !item.isClosed && !item.isHidden && !item.isReserved,
        sold: 'sold' === item.itemClosingAction || undefined,
        views: numberIn(box.firstLine),
        favourites: count(item.favouriteCount) ?? numberIn(box.secondLine),
      },
    ];
  });
  const pagination = isObject(wardrobe.pagination) ? wardrobe.pagination : {};

  return {site: 'vinted', ads, complete: items.length >= Number(pagination.totalEntries ?? Infinity)};
};

/** The ads a copied page lists, if it is one of your ads pages. */
export function readAds({site, url, body}: {site: Site; url: string; body: unknown}): AdsPage | undefined {
  const address = new URL(url);
  const {hostname, pathname} = address;
  if ('leboncoin' === site && 'api.leboncoin.fr' === hostname && '/api/dashboard/v1/search' === pathname) {
    return isObject(body) ? readLeboncoin(body) : undefined;
  }
  if ('vinted' === site && 'www.vinted.fr' === hostname && 'string' === typeof body) return readVinted(address, body);

  return undefined;
}
