import {randomUUID} from 'node:crypto';
import {HttpError} from './http.js';
import {isObject} from './parse.js';
import {euroRate} from './rates.js';
import {redis, VERSIONS, WISHLIST, WISHLIST_ORDER} from './store.js';
import {
  adOf,
  goodreadsIn,
  linkIn,
  readShop,
  shopOf,
  wordsToFind,
  type Bought,
  type Offer,
  type PageRead,
  type Wish,
} from './wishlist.js';

/** The wishlist and its version, which moves with each change. */
export type WishesAnswer = {wishes?: Wish[]; version: string};

/** The most things on the list, and links on each: a page reads them all in one go. */
const MOST_WISHES = 200;
const MOST_OFFERS = 12;
const MOST_REFUSED = 100;

const listWishes = async (): Promise<Wish[]> =>
  Object.values((await redis().hgetall<Record<string, Wish>>(WISHLIST)) ?? {}).sort((one, other) =>
    other.addedAt.localeCompare(one.addedAt),
  );

/** In the order you gave; what you added since comes first. */
const orderedWishes = async (): Promise<Wish[]> => {
  const [wishes, order] = await Promise.all([listWishes(), redis().get<string[]>(WISHLIST_ORDER)]);
  const places = new Map(order?.map((id, place) => [id, place]));

  return wishes.sort((one, other) => (places.get(one.id) ?? -1) - (places.get(other.id) ?? -1));
};

/** The list, left out when the page holds this version already: one small number is then all that is read. */
export async function readWishes(since?: string | null): Promise<WishesAnswer> {
  const version = String((await redis().hget<number>(VERSIONS, 'wishes')) ?? 0);

  return since === version ? {version} : {version, wishes: await orderedWishes()};
}

const saved = async (wish: Wish): Promise<void> => {
  await redis()
    .multi()
    .hset(WISHLIST, {[wish.id]: wish})
    .hincrby(VERSIONS, 'wishes', 1)
    .exec();
};

const wishAt = async (id: string): Promise<Wish> => {
  const wish = await redis().hget<Wish>(WISHLIST, id);
  if (!wish) throw new HttpError(404, 'This is no longer on your wishlist');

  return wish;
};

/** The offer with what its page said; with no price there, the one it had stays, with the day it was seen. */
export async function withRead(offer: Offer, {price, currency, photo, gone}: PageRead): Promise<Offer> {
  const next: Offer = {...offer, ...(photo ? {photo} : {})};
  const now = new Date().toISOString();
  if (undefined === price) return gone ? {...next, gone: true, seenAt: now} : next;
  delete next.byYou;
  delete next.gone;
  delete next.euros;
  const rate = currency && 'EUR' !== currency ? await euroRate(currency, now.slice(0, 10)) : undefined;

  return {
    ...next,
    price,
    currency,
    seenAt: now,
    ...(undefined === rate ? {} : {euros: Math.round(price * rate)}),
    ...(gone ? {gone: true} : {}),
  };
}

const readOffer = async (url: string): Promise<{offer: Offer; title?: string}> => {
  const read = await readShop(url);

  return {offer: await withRead({id: randomUUID().slice(0, 8), url, ...shopOf(url)}, read), title: read.title};
};

/** What goes with a name when it is added: who it is a gift for, or that it is a book, and by whom. */
export type Added = Pick<Wish, 'giftFor' | 'book' | 'author'>;

/** Adds something to want, by its name or by a shop's link (its page then gives the name); a Goodreads link is a book. */
export async function addWish(text: string, {giftFor, book, author}: Added = {}): Promise<void> {
  if (MOST_WISHES <= (await redis().hlen(WISHLIST))) throw new HttpError(400, 'Your wishlist is full');
  const url = linkIn(text);
  const read = url ? await readOffer(url) : undefined;
  const words = text.replace(/https?:\/\/\S+/gi, '').trim();
  const title = (words || read?.title || read?.offer.shop || '').slice(0, 200);
  if (!title) throw new HttpError(400, 'Expected a name or a link');
  const goodreads = url && goodreadsIn(url);
  const addedAt = new Date().toISOString();
  await saved({
    id: randomUUID(),
    title,
    ...(book || goodreads ? {book: true} : {}),
    ...(author ? {author} : {}),
    ...(goodreads ? {goodreads} : {}),
    ...(giftFor ? {giftFor} : {}),
    addedAt,
    offers: read && !goodreads ? [read.offer] : [],
  });
}

/**
 * Its name, the price you would buy it at (null: none), who it is for (null: you), its picture (null: found) and a book's
 * author (null: none; left out, it stays).
 */
export type Edited = {
  title: string;
  want: number | null;
  giftFor: string | null;
  photo: string | null;
  author?: string | null;
};

export async function editWish(id: string, {title, want, giftFor, photo, author}: Edited): Promise<void> {
  const {want: _, giftFor: __, photo: ___, author: before, ...wish} = await wishAt(id);
  const writer = undefined === author ? before : author;
  await saved({
    ...wish,
    title,
    ...(writer ? {author: writer} : {}),
    ...(null === want ? {} : {want}),
    ...(giftFor ? {giftFor} : {}),
    ...(photo ? {photo} : {}),
  });
}

/** One put under another heading: someone's name (null: it is for you), or your things or books (left out: as it was). */
export type Moved = {id: string; giftFor: string | null; book?: boolean};

/** Your order, by id, and the one that changed heading, if any. */
export async function arrangeWishes(order: string[], moved?: Moved): Promise<void> {
  const change = redis().multi().set(WISHLIST_ORDER, order.slice(0, MOST_WISHES)).hincrby(VERSIONS, 'wishes', 1);
  if (moved) {
    const {giftFor: _, book: before, ...wish} = await wishAt(moved.id);
    const next: Wish = {
      ...wish,
      ...((moved.book ?? before) ? {book: true} : {}),
      ...(moved.giftFor ? {giftFor: moved.giftFor} : {}),
    };
    change.hset(WISHLIST, {[wish.id]: next});
  }
  await change.exec();
}

/** You have it: it leaves what you want, kept with what you paid; or (null) you want it again. */
export async function buyWish(id: string, bought: Bought | null): Promise<void> {
  const {bought: _, ...wish} = await wishAt(id);
  await saved({...wish, ...(bought ? {bought} : {})});
}

/** That order is not it, you said: not asked again. */
export async function notThatOrder(id: string, order: string): Promise<void> {
  const wish = await wishAt(id);
  await saved({...wish, notBought: [...new Set([...(wish.notBought ?? []), order])].slice(-MOST_REFUSED)});
}

export async function removeWish(id: string): Promise<void> {
  await redis().multi().hdel(WISHLIST, id).hincrby(VERSIONS, 'wishes', 1).exec();
}

/** Adds a shop's page to something you want, or sets a book's page on Goodreads. A shop's is read first: the wish may change meanwhile. */
export async function addOffer(id: string, link: string): Promise<void> {
  const url = linkIn(link);
  if (!url) throw new HttpError(400, 'Expected a link to a web page');
  const before = await wishAt(id);
  const goodreads = goodreadsIn(url);
  if (goodreads) return saved({...before, book: true, goodreads});
  if (before.offers.some(offer => offer.url === url)) return;
  if (MOST_OFFERS <= before.offers.length) throw new HttpError(400, 'Too many links on this one');
  const {offer} = await readOffer(url);
  const wish = await wishAt(id);
  await saved({...wish, offers: [...wish.offers, offer]});
}

const changeOffer = async (id: string, offerId: string, change: (offer: Offer) => Offer) => {
  const wish = await wishAt(id);
  await saved({...wish, offers: wish.offers.map(offer => (offer.id === offerId ? change(offer) : offer))});
};

/** Without these offers; the ads among them are remembered, so the extension does not find them again. */
const without = (wish: Wish, isOut: (offer: Offer) => boolean, ads: string[] = []): Wish => {
  const refused = [...wish.offers.filter(isOut).flatMap(offer => adOf(offer.url) ?? []), ...ads];

  return {
    ...wish,
    offers: wish.offers.filter(offer => !isOut(offer)),
    ...(0 < refused.length ? {refused: [...new Set([...(wish.refused ?? []), ...refused])].slice(-MOST_REFUSED)} : {}),
  };
};

export const removeOffer = async (id: string, offerId: string) =>
  saved(without(await wishAt(id), offer => offer.id === offerId));

/** The price you saw yourself, in euros, for a shop whose page gives Colisée none. */
export const priceOffer = (id: string, offerId: string, price: number) =>
  changeOffer(id, offerId, ({gone: _, euros: __, ...offer}) => ({
    ...offer,
    price,
    currency: 'EUR',
    byYou: true,
    seenAt: new Date().toISOString(),
  }));

/** Reads each linked page again. */
export async function checkPrices(id: string): Promise<void> {
  const {offers} = await wishAt(id);
  const reads = new Map(
    await Promise.all(offers.map(async offer => [offer.id, await readShop(offer.url)] as [string, PageRead])),
  );
  const wish = await wishAt(id);
  await saved({
    ...wish,
    offers: await Promise.all(wish.offers.map(offer => withRead(offer, reads.get(offer.id) ?? {}))),
  });
}

/** What the extension compares an ad you open with: a name, the price to expect, and the ads you said are not it. */
export type Wanted = {id: string; title: string; near?: number; refused?: string[]};

const nearOf = ({want, offers}: Wish): number | undefined => {
  const prices = offers.flatMap(({price, currency, euros}) => euros ?? ('EUR' === currency ? price : undefined) ?? []);

  return want ?? (0 < prices.length ? Math.min(...prices) : undefined);
};

/**
 * For the extension: the Vinted and Leboncoin ads on the list (these sites answer only a browser, so it reads them), and
 * what you want, for it to tell on your Mac whether another ad you open is one of these.
 */
export const wantedAds = async (): Promise<{ids: string[]; wishes: Wanted[]}> => {
  const wishes = (await listWishes()).filter(wish => !wish.bought);

  return {
    ids: [...new Set(wishes.flatMap(wish => wish.offers.flatMap(offer => adOf(offer.url) ?? [])))],
    wishes: wishes.map(wish => ({id: wish.id, title: wordsToFind(wish), near: nearOf(wish), refused: wish.refused})),
  };
};

/**
 * An ad the extension found for something you want: added with its price. A full list lets go of an ad that is gone for
 * it, and else takes no more. Says whether it is on the list.
 */
export async function addFound(id: string, url: string, value: unknown): Promise<boolean> {
  const read = adRead(value);
  const ad = adOf(url);
  if (!ad || undefined === read.price || read.gone) return false;
  const wish = await wishAt(id);
  if (wish.offers.some(offer => adOf(offer.url) === ad)) return true;
  const spare = MOST_OFFERS <= wish.offers.length ? wish.offers.find(offer => offer.gone) : undefined;
  const offers = wish.offers.filter(offer => offer !== spare);
  if (MOST_OFFERS <= offers.length) return false;
  const offer = await withRead({id: randomUUID().slice(0, 8), url, ...shopOf(url), found: true}, read);
  await saved({...wish, offers: [...offers, offer], refused: wish.refused?.filter(each => each !== ad)});

  return true;
}

/** Not it after all, you said on the ad: off the list if it was there, and not found again. */
export async function refuseAd(id: string, url: string): Promise<void> {
  const ad = adOf(url);
  if (ad) await saved(without(await wishAt(id), offer => adOf(offer.url) === ad, [ad]));
}

/** What the extension read on an ad you opened. */
const adRead = (value: unknown): PageRead => {
  const {price, photo, gone} = (isObject(value) ? value : {}) as Record<string, unknown>;

  return {
    ...(Number.isInteger(price) && 0 < (price as number) && (price as number) < 100_000_000
      ? {price: price as number, currency: 'EUR'}
      : {}),
    ...('string' === typeof photo && /^https:\/\/\S{1,1000}$/.test(photo) ? {photo} : {}),
    ...(true === gone ? {gone: true} : {}),
  };
};

/** Puts what the extension read on an ad on everything you want that links to it; says how many. */
export async function saveAdRead(url: string, value: unknown): Promise<number> {
  const ad = adOf(url);
  const read = adRead(value);
  if (!ad || (undefined === read.price && !read.gone)) return 0;
  const wishes = (await listWishes()).filter(wish => !wish.bought && wish.offers.some(offer => adOf(offer.url) === ad));
  for (const wish of wishes) {
    const offers = wish.offers.map(offer => (adOf(offer.url) === ad ? withRead(offer, read) : offer));
    await saved({...wish, offers: await Promise.all(offers)});
  }

  return wishes.length;
}
