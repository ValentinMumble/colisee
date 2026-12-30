import {describe, expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import type {Wish} from '../api/_lib/wishlist.ts';
import {guessesOf} from './bought.ts';

const wish = (rest: Partial<Wish> = {}): Wish => ({
  id: 'speaker',
  title: '🔊 Acme XLS300 subwoofer',
  addedAt: '2026-12-10T15:00:00.000Z',
  offers: [],
  ...rest,
});
const order = (rest: Partial<Order> = {}): Order => ({
  key: 'vinted:1',
  site: 'vinted',
  side: 'purchase',
  title: 'Acme XLS 300 subwoofer noir',
  price: 14000,
  currency: 'EUR',
  createdAt: '2026-12-12',
  stage: 'paid',
  timeline: [],
  ...rest,
});
const told = (wishes: Wish[], orders: Order[]) =>
  guessesOf(wishes, orders).map(guess => [guess.wish.id, guess.order.key, guess.price]);

describe('guessesOf', () => {
  it('finds the purchase of something you want, from the day you added it', () => {
    expect(told([wish()], [order()])).toEqual([['speaker', 'vinted:1', 14000]]);
    expect(told([wish()], [order({createdAt: '2026-12-10'})])).toHaveLength(1);
    expect(told([wish()], [order({createdAt: '2026-12-09'})])).toEqual([]);
  });

  it('leaves out sales, cancelled orders, other things, what you have and what you said is not it', () => {
    expect(told([wish()], [order({side: 'sale'})])).toEqual([]);
    expect(told([wish()], [order({stage: 'cancelled'})])).toEqual([]);
    expect(told([wish()], [order({title: 'Acme XLS200 subwoofer'})])).toEqual([]);
    expect(told([wish({bought: {at: '2026-12-12'}})], [order()])).toEqual([]);
    expect(told([wish({notBought: ['vinted:1']})], [order()])).toEqual([]);
  });

  it('takes the price of the one item, in an order of several', () => {
    const items = [
      {name: 'Speaker cable, 2 m', price: 900},
      {name: 'Acme XLS300 subwoofer', price: 12000},
    ];

    expect(told([wish()], [order({title: 'Acme XLS300 subwoofer + 1 more', items, price: 12900})])).toEqual([
      ['speaker', 'vinted:1', 12000],
    ]);
  });

  it('knows the very ad you linked, whatever its title', () => {
    const offers = [{id: 'a', url: 'https://www.vinted.fr/items/123-caisson', shop: 'vinted.fr'}];

    expect(told([wish({offers})], [order({title: 'Caisson de basse', itemId: '123'})])).toHaveLength(1);
  });

  it('asks once for each thing, about the latest order', () => {
    const later = order({key: 'vinted:2', createdAt: '2026-12-15'});

    expect(told([wish()], [order(), later])).toEqual([['speaker', 'vinted:2', 14000]]);
  });
});
