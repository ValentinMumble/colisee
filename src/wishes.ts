import {useSyncExternalStore} from 'react';
import {wordsToFind, type Offer, type Wish} from '../api/_lib/wishlist.ts';
import {fetchWishes, KEPT_WISHES, postJson, type Problem, type WishesAnswer} from './api.ts';
import {cached, keep} from './cache.ts';

/** The wishlist, loaded the first time its tab opens: kept from the last visit (IndexedDB) first, then the server's. */
type Held = {wishes: Wish[] | null; version?: string; problem: Problem | null};

let held: Held = {wishes: null, problem: null};
const listeners = new Set<() => void>();

const update = (change: Partial<Held>) => {
  held = {...held, ...change};
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

export const useWishes = (): Held => useSyncExternalStore(subscribe, () => held);

/** The server's list again; it only travels when it changed. */
export const reloadWishes = async () => {
  const {wishes, version} = held;
  const loaded = await fetchWishes(wishes && version ? {wishes, version} : null);
  if ('problem' in loaded) return update({problem: loaded.problem, wishes: held.wishes ?? []});
  update({...loaded, problem: null});
};

export const loadWishes = async () => {
  if (!held.wishes) {
    const kept = await cached<WishesAnswer>(KEPT_WISHES);
    if (kept && !held.wishes) update(kept);
  }
  await reloadWishes();
};

/** Saves a change (api/wishlist.ts) and shows the list it gives back; says whether it was saved. */
export const changeWishes = async (body: Record<string, unknown>): Promise<boolean> => {
  const saved = await postJson<WishesAnswer>('/api/wishlist', body);
  if ('problem' in saved) {
    update({problem: saved.problem});

    return false;
  }
  await keep(KEPT_WISHES, saved.value);
  update({...saved.value, problem: null});

  return true;
};

/** Signed out: nothing shown until a key is given again. */
export const clearWishes = () => update({wishes: null, version: undefined, problem: null});

/**
 * The first picture Bing finds for a name, as a small square (a book's cover, upright): its thumbnail address needs no
 * key, and answers "not found" when it has none. Nothing is stored, so a new name gives a new picture.
 */
const foundPicture = ({title, book, author}: Wish): string => {
  const {name} = namedOf(title);
  const words = book ? [name, author, 'book cover'].filter(Boolean).join(' ') : name;

  return `https://tse1.mm.bing.net/th?${new URLSearchParams({q: words, w: '200', h: book ? '300' : '200', c: '7'})}`;
};

/** Its pictures, the best first: yours, the best offer's, another shop's, then the one found by its name. */
export const picturesOf = (wish: Wish): string[] =>
  [wish.photo, bestOf(wish)?.photo, ...wish.offers.map(offer => offer.photo), foundPicture(wish)].filter(
    photo => undefined !== photo,
  );

/** An offer's price in euros, when it has one Colisée can compare. */
export const eurosOfOffer = ({price, currency = 'EUR', euros}: Offer): number | undefined =>
  euros ?? ('EUR' === currency ? price : undefined);

/** Its shops, the cheapest first, then those with no price yet, then those where it is gone. */
export const rankedOffers = (wish: Wish): Offer[] => {
  const rank = (offer: Offer) => (offer.gone ? 2 : undefined === eurosOfOffer(offer) ? 1 : 0);

  return [...wish.offers].sort(
    (one, other) => rank(one) - rank(other) || (eurosOfOffer(one) ?? 0) - (eurosOfOffer(other) ?? 0),
  );
};

/** The cheapest offer you can still buy, if any has a price. */
export const bestOf = (wish: Wish): Offer | undefined => {
  const [first] = rankedOffers(wish);

  return first && !first.gone && undefined !== eurosOfOffer(first) ? first : undefined;
};

/**
 * What to do about it: buy (its best price is at or under yours), wait (too dear), say your price (a shop has one, you
 * did not give yours), or find a price first.
 */
export type WishState = 'buy' | 'wait' | 'target' | 'none';

export const stateOfWish = (wish: Wish): WishState => {
  const best = bestOf(wish);
  if (!best) return 'none';
  if (undefined === wish.want) return 'target';

  return (eurosOfOffer(best) ?? Infinity) <= wish.want ? 'buy' : 'wait';
};

/** What to do about each, the best news first. */
export const WISH_STATES: WishState[] = ['buy', 'target', 'wait', 'none'];

/** The gifts, by the person they are for (names in order), each person's in your order. */
export const giftsOf = (wishes: Wish[]): {person: string; gifts: Wish[]}[] => {
  const people = [...new Set(wishes.flatMap(wish => (wish.giftFor ? [wish.giftFor] : [])))].sort((one, other) =>
    one.localeCompare(other),
  );

  return people.map(person => ({
    person,
    gifts: wishes.filter(wish => wish.giftFor === person),
  }));
};

/** The books you want for yourself, in your order. */
export const booksOf = (wishes: Wish[]): Wish[] => wishes.filter(wish => wish.book && !wish.giftFor);

/** Everything else you want for yourself. */
export const thingsOf = (wishes: Wish[]): Wish[] => wishes.filter(wish => !wish.book && !wish.giftFor);

/** A line of the list being arranged: something you want, or the heading over your things, your books or a `person`'s. */
export type ArrangeRow = {key: string; person?: string; books?: boolean; wish?: Wish};

/** The whole list as lines to arrange, under their headings: your things, your books if any, then each person's gifts. */
export const rowsToArrange = (wishes: Wish[]): ArrangeRow[] => {
  const under = (heading: ArrangeRow, held: Wish[]): ArrangeRow[] => [
    heading,
    ...held.map(wish => ({key: wish.id, wish})),
  ];
  const books = booksOf(wishes);

  return [
    ...under({key: 'for '}, thingsOf(wishes)),
    ...(0 < books.length ? under({key: 'books', books: true}, books) : []),
    ...giftsOf(wishes).flatMap(({person, gifts}) => under({key: `for ${person}`, person}, gifts)),
  ];
};

/** The lines with one moved to a place, never over the first heading; the same lines when it is there already. */
export const moveRow = (rows: ArrangeRow[], key: string, place: number): ArrangeRow[] => {
  const from = rows.findIndex(row => row.key === key);
  const to = Math.min(Math.max(place, 1), rows.length - 1);
  if (from < 0 || from === to) return rows;
  const others = rows.filter(row => row.key !== key);

  return [...others.slice(0, to), rows[from], ...others.slice(to)];
};

/** The heading a line is under. */
export const headingAbove = (rows: ArrangeRow[], key: string): ArrangeRow | undefined =>
  rows
    .slice(
      0,
      rows.findIndex(row => row.key === key),
    )
    .filter(row => !row.wish)
    .at(-1);

const EMOJI = /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]*/u;

/** A name's leading emoji (it stands for the photo until a shop gives one), and the name without it. */
export const namedOf = (title: string): {emoji?: string; name: string} => {
  const emoji = title.match(EMOJI)?.[0];
  const name = title.slice(emoji?.length ?? 0).trim();

  return emoji && name ? {emoji, name} : {name: title};
};

/** Where to look for it: used on Leboncoin and Vinted (up to your price), then the shops through Google. */
export const searchesFor = (wish: Wish): {name: string; url: string}[] => {
  const words = namedOf(wordsToFind(wish))
    .name.replace(/[|+/]+/g, ' ')
    .replace(/\s+/g, ' ');
  const most = undefined === wish.want ? undefined : String(Math.ceil(wish.want / 100));
  const link = (address: string, query: Record<string, string>) => `${address}?${new URLSearchParams(query)}`;

  return [
    {
      name: 'Leboncoin',
      url: link('https://www.leboncoin.fr/recherche', {text: words, ...(most ? {price: `min-${most}`} : {})}),
    },
    {
      name: 'Vinted',
      url: link('https://www.vinted.fr/catalog', {
        search_text: words,
        order: 'newest_first',
        ...(most ? {price_to: most, currency: 'EUR'} : {}),
      }),
    },
    {name: 'Shops', url: link('https://www.google.com/search', {udm: '28', q: words})},
  ];
};
