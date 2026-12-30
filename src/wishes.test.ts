import {describe, expect, it} from 'vitest';
import type {Offer, Wish} from '../api/_lib/wishlist.ts';
import {centsTyped, typedOf} from './format.ts';
import {
  bestOf,
  giftsOf,
  headingAbove,
  moveRow,
  namedOf,
  picturesOf,
  rankedOffers,
  rowsToArrange,
  searchesFor,
  stateOfWish,
} from './wishes.ts';

const offer = (id: string, rest: Partial<Offer> = {}): Offer => ({
  id,
  url: `https://example.com/${id}`,
  shop: id,
  ...rest,
});
const wish = (rest: Partial<Wish> = {}): Wish => ({id: '1', title: 'Lamp', addedAt: '', offers: [], ...rest});

describe('picturesOf', () => {
  it('falls back on the picture found by its name, without the emoji', () => {
    const [found, ...others] = picturesOf(wish({title: '💡 Lava lamp'}));

    expect(new URL(found).searchParams.get('q')).toBe('Lava lamp');
    expect(others).toEqual([]);
  });

  it('puts the one you gave first', () => {
    expect(picturesOf(wish({photo: 'https://example.com/lamp.jpg'}))[0]).toBe('https://example.com/lamp.jpg');
  });
});

describe('stateOfWish', () => {
  const offers = [
    offer('dear', {price: 6000}),
    offer('cheap', {price: 4000}),
    offer('sold', {price: 1000, gone: true}),
  ];

  it('compares the cheapest offer still to be had with your price', () => {
    expect(bestOf(wish({offers}))?.id).toBe('cheap');
    expect(stateOfWish(wish({offers, want: 4000}))).toBe('buy');
    expect(stateOfWish(wish({offers, want: 3900}))).toBe('wait');
    expect(stateOfWish(wish({offers}))).toBe('target');
  });

  it('has no price with no offer, or only one gone', () => {
    expect(stateOfWish(wish({want: 4000}))).toBe('none');
    expect(stateOfWish(wish({offers: [offers[2]], want: 4000}))).toBe('none');
  });

  it('compares in euros, and lists the shops cheapest first, then those with no price, then those gone', () => {
    const mixed = [...offers, offer('unread'), offer('pounds', {price: 3000, currency: 'GBP', euros: 3500})];

    expect(rankedOffers(wish({offers: mixed})).map(entry => entry.id)).toEqual([
      'pounds',
      'cheap',
      'dear',
      'unread',
      'sold',
    ]);
  });
});

it('puts the gifts under each person, in your order', () => {
  const list = [
    wish({id: 'mine'}),
    wish({id: 'later', giftFor: 'Sam'}),
    wish({id: 'now', giftFor: 'Sam', want: 5000, offers: [offer('shop', {price: 4000})]}),
    wish({id: 'hers', giftFor: 'Alex'}),
  ];

  expect(giftsOf(list).map(({person, gifts}) => [person, gifts.map(gift => gift.id)])).toEqual([
    ['Alex', ['hers']],
    ['Sam', ['later', 'now']],
  ]);
});

it('moves a line, under a name to make it a gift, never over the first heading', () => {
  const rows = rowsToArrange([wish({id: 'lamp'}), wish({id: 'chair'}), wish({id: 'puzzle', giftFor: 'Sam'})]);
  const keys = (list: typeof rows) => list.map(row => row.key);
  expect(keys(rows)).toEqual(['for ', 'lamp', 'chair', 'for Sam', 'puzzle']);

  const given = moveRow(rows, 'lamp', 3);
  expect(keys(given)).toEqual(['for ', 'chair', 'for Sam', 'lamp', 'puzzle']);
  expect(headingAbove(given, 'lamp')?.person).toBe('Sam');
  expect(headingAbove(given, 'chair')?.key).toBe('for ');
  expect(keys(moveRow(rows, 'chair', 0))).toEqual(['for ', 'chair', 'lamp', 'for Sam', 'puzzle']);
  expect(moveRow(rows, 'lamp', 1)).toBe(rows);
});

it('arranges your books under their own heading, and a book for someone under their name', () => {
  const book = {title: 'The Glass Harbour', book: true as const, author: 'Ada Marlow'};
  const rows = rowsToArrange([
    wish({id: 'lamp'}),
    wish({...book, id: 'mine'}),
    wish({...book, id: 'gift', giftFor: 'Sam'}),
  ]);

  expect(rows.map(row => row.key)).toEqual(['for ', 'lamp', 'books', 'mine', 'for Sam', 'gift']);
  expect(headingAbove(moveRow(rows, 'lamp', 2), 'lamp')?.books).toBe(true);
});

it("looks for a book's cover with its author, and for its ads with their last name", () => {
  const book = wish({title: 'The Glass Harbour', book: true, author: 'Ada Marlow'});

  expect(new URL(picturesOf(book)[0]).searchParams.get('q')).toBe('The Glass Harbour Ada Marlow book cover');
  expect(searchesFor(book)[0].url).toContain('text=The+Glass+Harbour+Marlow');
});

it("takes a name's leading emoji apart", () => {
  expect(namedOf('☕️ Coffee grinder')).toEqual({emoji: '☕️', name: 'Coffee grinder'});
  expect(namedOf('Lamp 2')).toEqual({name: 'Lamp 2'});
  expect(namedOf('💡')).toEqual({name: '💡'});
});

it('searches the name alone, up to your price', () => {
  const [leboncoin, vinted] = searchesFor(wish({title: '🛞 Wheels 42|49', want: 12050}));

  expect(leboncoin.url).toBe('https://www.leboncoin.fr/recherche?text=Wheels+42+49&price=min-121');
  expect(vinted.url).toContain('search_text=Wheels+42+49');
  expect(vinted.url).toContain('price_to=121');
});

it('reads an amount typed with a comma or a dot', () => {
  expect(centsTyped('12,50')).toBe(1250);
  expect(centsTyped('1 200 €')).toBe(120000);
  expect(centsTyped('12.')).toBe(1200);
  for (const text of ['', '0', 'abc', '1,234', '-3']) expect(centsTyped(text)).toBeUndefined();
  expect(typedOf(1250)).toBe('12.50');
});
