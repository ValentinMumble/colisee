import {describe, expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import {dayAfter, dueOf, flipsOf, foldRepeats, matches, sameTitle} from './items.ts';
import {reuseOrders} from './reuse.ts';

const order = (fields: Partial<Order> & Pick<Order, 'key' | 'title'>): Order => ({
  site: 'vinted',
  timeline: [],
  currency: 'EUR',
  ...fields,
});
const euros = (one: Order) => one.price;

describe('sameTitle', () => {
  it('pairs titles that share nearly all their words, accents and case aside', () => {
    expect(sameTitle('verre miroir', 'Verre Clarity miroir')).toBe(true);
    expect(sameTitle('Casque FPV DJI Goggles v2', 'Dji Goggles v2')).toBe(true);
    expect(sameTitle('Lampe bleue', 'Chaise bleue')).toBe(false);
  });

  it('asks for more shared words when told to', () => {
    expect(sameTitle('Lampe', 'Lampe', 2)).toBe(false);
  });
});

describe('flipsOf', () => {
  const bought = order({
    key: 'leboncoin:1',
    site: 'leboncoin',
    side: 'purchase',
    title: 'Dji Goggles v2',
    price: 3000,
    createdAt: '2026-11-03T10:00:00Z',
  });
  const sold = order({
    key: 'vinted:2',
    side: 'sale',
    title: 'Casque FPV DJI Goggles v2',
    price: 4500,
    createdAt: '2026-11-20T10:00:00Z',
  });

  it('pairs a sale with the purchase of the same item before it, with the gain', () => {
    const flips = flipsOf([bought, sold], euros);

    expect(flips.get('vinted:2')).toEqual({sale: sold, purchase: bought, gain: 1500});
    expect(flips.get('leboncoin:1')).toBe(flips.get('vinted:2'));
  });

  it('pairs a short resale ad with a shop’s long name for the item, but not with a description that names it later', () => {
    const shop = {...bought, key: 'materielvelo:3', site: 'materielvelo' as const};
    const trainer = {...shop, title: 'Home trainer connecté Marque Modèle compatible Pente + 2 more'};
    const resold = {...sold, title: 'Home trainer Marque Modèle'};
    expect(flipsOf([trainer, resold], euros).get(resold.key)?.purchase).toBe(trainer);

    const adapter = {...shop, title: 'Convertisseur de support plat de pédales de vélo pour Marque, plaque de pédale'};
    expect(flipsOf([adapter, {...sold, title: 'Pédales de vélo Marque'}], euros).size).toBe(0);
  });

  it('never pairs a sale with a later purchase, a cancelled order or a bundle', () => {
    expect(flipsOf([{...bought, createdAt: '2026-12-01T10:00:00Z'}, sold], euros).size).toBe(0);
    expect(flipsOf([{...bought, stage: 'cancelled'}, sold], euros).size).toBe(0);
    expect(
      flipsOf(
        [
          {...bought, title: 'Lot 2 articles'},
          {...sold, title: 'Lot 2 articles'},
        ],
        euros,
      ).size,
    ).toBe(0);
  });
});

describe('due days', () => {
  it('reads a day with no year after the step that names it', () => {
    expect(dayAfter('Send by 5 Dec', '2026-12-01T10:00:00Z')?.slice(0, 10)).toBe('2026-12-05');
    expect(dayAfter('Send by 2 Jan', '2026-12-30T10:00:00Z')?.slice(0, 10)).toBe('2027-01-02');
  });

  it('asks you to send a paid sale, by its day, and to collect a purchase at the pick-up point', () => {
    const steps = [{at: '2026-12-01T10:05:00Z', label: 'Shipping label ready', detail: 'Send by 5 Dec'}];
    const sale = order({key: 'vinted:3', title: 'Lampe', side: 'sale', stage: 'paid'});
    const purchase = order({key: 'vinted:4', title: 'Chaise', side: 'purchase', stage: 'pickup'});

    expect(dueOf(sale, steps)).toMatchObject({action: 'send', by: '2026-12-05T12:00:00.000Z'});
    expect(dueOf(purchase, steps)).toMatchObject({action: 'collect', since: '2026-12-01T10:05:00Z'});
    expect(dueOf({...sale, stage: 'shipped'}, steps)).toBeUndefined();
  });
});

describe('matches', () => {
  const lamp = order({key: 'vinted:5', title: 'Lampe de bureau', person: 'Camille', trackingNumber: 'MR 1234 5678'});

  it('finds an order by the start of its words or part of its tracking number', () => {
    expect(matches(lamp, 'lamp bur')).toBe(true);
    expect(matches(lamp, 'camille')).toBe(true);
    expect(matches(lamp, '45678')).toBe(true);
    expect(matches(lamp, 'chaise')).toBe(false);
  });
});

describe('foldRepeats', () => {
  it('tells a run of the same step at the same place once, at its latest', () => {
    const steps = [
      {at: '2099-12-09T00:03:00Z', label: 'On its way', detail: 'Depot A'},
      {at: '2099-12-09T00:04:00Z', label: 'Missed its connection', detail: 'Depot A'},
      {at: '2099-12-09T17:59:00Z', label: 'On its way', detail: 'Depot A'},
      {at: '2099-12-09T22:51:00Z', label: 'On its way', detail: 'Depot B'},
      {at: '2099-12-09T23:45:00Z', label: 'On its way', detail: 'Depot B'},
      {at: '2099-12-10T00:47:00Z', label: 'On its way', detail: 'Depot B'},
    ];

    expect(foldRepeats(steps).map(step => step.at)).toEqual([
      '2099-12-09T00:03:00Z',
      '2099-12-09T00:04:00Z',
      '2099-12-09T17:59:00Z',
      '2099-12-10T00:47:00Z',
    ]);
  });
});

describe('reuseOrders', () => {
  it('keeps the list on screen when the server says the same', () => {
    const shown = [order({key: 'vinted:1', title: 'A lamp'}), order({key: 'vinted:2', title: 'A chair'})];

    expect(
      reuseOrders(shown, [order({key: 'vinted:1', title: 'A lamp'}), order({key: 'vinted:2', title: 'A chair'})]),
    ).toBe(shown);
  });

  it('keeps each unchanged order, and takes the changed one', () => {
    const shown = [order({key: 'vinted:1', title: 'A lamp'}), order({key: 'vinted:2', title: 'A chair'})];
    const next = reuseOrders(shown, [
      order({key: 'vinted:1', title: 'A lamp'}),
      order({key: 'vinted:2', title: 'Two chairs'}),
    ]);

    expect(next).not.toBe(shown);
    expect(next[0]).toBe(shown[0]);
    expect(next[1].title).toBe('Two chairs');
  });
});
