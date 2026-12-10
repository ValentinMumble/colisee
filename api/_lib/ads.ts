import type {Site} from './orders.js';

/**
 * One of your own ads, as your ads page shows it. Only pages that list your own ads are read (Leboncoin's "Mes
 * annonces", your Vinted profile while you are signed in), and from your Leboncoin conversations only the ads Leboncoin
 * says are yours, so nobody else's ad is kept.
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
  /** When Colisée first read it: a new Vinted ad's day (Vinted gives none). */
  seenAt?: string;
  /** On sale, or not shown any more (paused, expired, sold). */
  open: boolean;
  sold?: boolean;
  /** Sold face to face, as you marked it in the Ads tab (no order on the site says so). */
  soldInPerson?: boolean;
  /** Taken down: Leboncoin's conversations say so, or it left a complete list of your ads. */
  deleted?: boolean;
  /** The last message about it, for an ad known only from your conversations (no listing date there). */
  messagedAt?: string;
  views?: number;
  favourites?: number;
  messages?: number;
};

/**
 * The ads one page lists, and whether it lists them all (then any other ad of that site is gone from it). A page that
 * only mentions ads (`merge`, your conversations) adds what the stored ads lack and leaves the rest as it is; one that
 * may name anybody's ad (`fill`, a conversation's page) only fills in ads already stored.
 */
export type AdsPage = {site: Site; ads: Ad[]; complete: boolean; merge?: boolean; fill?: boolean};

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  'object' === typeof value && null !== value && !Array.isArray(value);
const text = (value: unknown): string | undefined => ('string' === typeof value && value ? value : undefined);
const count = (value: unknown): number | undefined => ('number' === typeof value ? value : undefined);

/**
 * Whether a list of your Leboncoin ads holds them all: as many as Leboncoin counts, or the first page with room left
 * (`request`, what the page asked for, says how many it wanted). Leboncoin's count lags behind an ad you just took
 * down, so the list without it still counts it for a while.
 */
const wholeLeboncoinList = (body: Json, request: unknown, listed: number): boolean => {
  if (listed >= Number(body.total ?? Infinity)) return true;
  if (!isObject(request) || 'number' !== typeof request.limit) return false;
  const first = !request.offset && (undefined === request.page || 1 === request.page) && !request.pivot;

  return first && 0 < listed && listed < request.limit;
};

/** Leboncoin's "Mes annonces": api.leboncoin.fr/api/dashboard/v1/search, your account's ads with their numbers. */
const readLeboncoin = (body: Json, request: unknown): AdsPage | undefined => {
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

  return {site: 'leboncoin', ads, complete: wholeLeboncoinList(body, request, ads.length)};
};

/**
 * Your Leboncoin conversations (api.leboncoin.fr/api/messaging-items-api/v3/conversations, 50 a page): each names its
 * ad, and gives its title and photo when it is yours (`owner_id` is you). Your ads deleted since, gone from "Mes
 * annonces", are found here.
 */
const readLeboncoinConversations = (body: Json): AdsPage | undefined => {
  const me = isObject(body.metadata) ? text(body.metadata.current_user) : undefined;
  if (!me || !Array.isArray(body.conversations)) return undefined;
  const ads = new Map<string, Ad>();
  for (const conversation of body.conversations.filter(isObject)) {
    const item = isObject(conversation.item) ? conversation.item : {};
    const id = text(item.id);
    const title = text(item.subject);
    if ('ad' !== item.type || 'deleted' !== item.status || me !== item.owner_id || !id || !title) continue;
    const messagedAt = text(conversation.last_message_sent_at);
    const known = ads.get(id);
    if (known && (known.messagedAt ?? '') >= (messagedAt ?? '')) continue;
    ads.set(id, {
      key: `leboncoin:${id}`,
      site: 'leboncoin',
      title,
      photo: text(item.image),
      open: false,
      deleted: true,
      messagedAt,
    });
  }

  return {site: 'leboncoin', ads: [...ads.values()], complete: false, merge: true};
};

/**
 * One Leboncoin conversation's page (api.leboncoin.fr/api/messaging-items-api/v3/conversations/<id>): its ad with its
 * price, which the list leaves out. It does not say whose ad it is, so it only fills in a stored ad's price.
 */
const readLeboncoinConversation = (body: Json): AdsPage | undefined => {
  const item = isObject(body.item) ? body.item : {};
  const id = text(item.id);
  const price = count(item.price_cents);
  if ('ad' !== item.type || !id || undefined === price) return undefined;

  return {
    site: 'leboncoin',
    ads: [{key: `leboncoin:${id}`, site: 'leboncoin', title: text(item.subject) ?? '', price, open: true}],
    complete: false,
    fill: true,
  };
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
/** The signed-in Vinted member: inline in the page's data, or a reference to a later piece of it ("$@bb"). */
const vintedMember = (stream: string): string | undefined => {
  const inline = stream.match(/"initialUserState":\{"user":\{"id":(\d+)/)?.[1];
  if (inline) return inline;
  const reference = stream.match(/"initialUserState":\{"user":"\$@(\w+)"/)?.[1];

  return reference ? stream.match(new RegExp(`(?:^|\\n)${reference}:\\{"id":(\\d+)`))?.[1] : undefined;
};

const readVinted = (url: URL, html: string): AdsPage | undefined => {
  const member = url.pathname.match(/^\/member\/(\d+)/)?.[1];
  const stream = nextStream(html);
  const signedIn = vintedMember(stream);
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
  // All of them: as many as Vinted counts, or a first page with room left (the count lags behind an item just deleted).
  const pagination = isObject(wardrobe.pagination) ? wardrobe.pagination : {};
  const roomLeft = 1 === pagination.currentPage && 0 < items.length && items.length < Number(pagination.perPage);

  return {site: 'vinted', ads, complete: items.length >= Number(pagination.totalEntries ?? Infinity) || roomLeft};
};

/** The ads a copied page lists, if it is one of your ads pages. */
export function readAds({
  site,
  url,
  body,
  request,
}: {
  site: Site;
  url: string;
  body: unknown;
  /** What the page asked for, when the extension sent it (Leboncoin's list of your ads). */
  request?: unknown;
}): AdsPage | undefined {
  const address = new URL(url);
  const {hostname, pathname} = address;
  if ('leboncoin' === site && 'api.leboncoin.fr' === hostname && '/api/dashboard/v1/search' === pathname) {
    return isObject(body) ? readLeboncoin(body, request) : undefined;
  }
  if ('leboncoin' === site && 'api.leboncoin.fr' === hostname) {
    if ('/api/messaging-items-api/v3/conversations' === pathname && isObject(body)) {
      return readLeboncoinConversations(body);
    }
    if (/^\/api\/messaging-items-api\/v3\/conversations\/[^/]+$/.test(pathname) && isObject(body)) {
      return readLeboncoinConversation(body);
    }
  }
  if ('vinted' === site && 'www.vinted.fr' === hostname && 'string' === typeof body) return readVinted(address, body);

  return undefined;
}
