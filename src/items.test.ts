import {describe, expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import {codesOf, dayAfter, dueOf, flipsOf, foldRepeats, matches, sameTitle} from './items.ts';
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
  const several = (priced: boolean) =>
    order({
      key: 'shop:1',
      site: 'shop',
      side: 'purchase',
      title: 'A radio transmitter MK2 + 2 more',
      price: 50000,
      createdAt: '2025-01-10T10:00:00Z',
      items: [
        {name: 'A telemetry sensor set', ...(priced ? {price: 6000} : {})},
        {name: 'A radio transmitter MK2', ...(priced ? {price: 40000} : {})},
        {name: 'A carry case', ...(priced ? {price: 4000} : {})},
      ],
    });
  const radio = order({
    key: 'leboncoin:2',
    site: 'leboncoin',
    side: 'sale',
    title: 'Radio transmitter MK2',
    price: 25000,
    createdAt: '2026-01-10T10:00:00Z',
  });

  it("pairs a sale with one item of a purchase of several, at that item's price", () => {
    expect(flipsOf([several(true), radio], euros).get('leboncoin:2')).toMatchObject({
      item: {name: 'A radio transmitter MK2', price: 40000},
      cost: 40000,
      gain: -15000,
      sure: true,
    });
  });

  it('keeps sure the item a purchase is named after, priced or not, as before it kept its items', () => {
    const named = {...several(false), title: 'A telemetry sensor set + 2 more'};
    const sensor = {...radio, title: 'Telemetry sensor set'};

    expect(flipsOf([named, sensor], euros).get('leboncoin:2')).toMatchObject({cost: 50000, sure: true});
  });

  it("pairs only unsure with an item that has no price of its own, as it would cost the whole order's", () => {
    const elsewhere = {...several(false), title: 'A telemetry sensor set + 2 more'};

    expect(flipsOf([elsewhere, radio], euros).get('leboncoin:2')).toMatchObject({
      item: {name: 'A radio transmitter MK2'},
      cost: 50000,
      sure: false,
    });
  });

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

    expect(flips.get('vinted:2')).toEqual({sale: sold, purchase: bought, cost: 3000, gain: 1500, sure: true});
    expect(flips.get('leboncoin:1')).toBe(flips.get('vinted:2'));
  });

  it('pairs a short resale ad with a shop’s long name for the item, but not surely with a description that names it later', () => {
    const shop = {...bought, key: 'materielvelo:3', site: 'materielvelo' as const};
    const trainer = {...shop, title: 'Home trainer connecté Marque Modèle compatible Pente + 2 more'};
    const resold = {...sold, title: 'Home trainer Marque Modèle'};
    expect(flipsOf([trainer, resold], euros).get(resold.key)?.purchase).toBe(trainer);

    const adapter = {...shop, title: 'Convertisseur de support plat de pédales de vélo pour Marque, plaque de pédale'};
    // Only one for you to check.
    expect(flipsOf([adapter, {...sold, title: 'Pédales de vélo Marque'}], euros).get(sold.key)?.sure).toBe(false);
  });

  it('pairs an ad in another language with the shop’s name for the same model, not with parts or accessories for it', () => {
    const shop = {...bought, key: 'banggood:3', site: 'banggood' as const};
    const plane = {...shop, title: 'Skyline XR220 2.4GHz 4CH 400mm Wingspan EPP Mini RC Airplane RTF'};
    const resold = {...sold, title: 'Avion RC Skyline Xr 220 RTF'};
    expect(flipsOf([plane, resold], euros).get(resold.key)?.purchase).toBe(plane);

    const handle = {...shop, title: 'Skyline XR220 folding handle'};
    const propeller = {...shop, title: 'Hélice pour Skyline XR220 2.4GHz'};
    expect(flipsOf([handle, resold], euros).size).toBe(0);
    expect(flipsOf([propeller, resold], euros).size).toBe(0);
  });

  it('reads model codes written together or apart, but not sizes or counts', () => {
    expect([...codesOf('Avion RC Skyline Xr 220 RTF')]).toEqual(['xr220']);
    expect([...codesOf('Radio TX16S MKII, 2.4GHz, 400mm, lot de 20')]).toEqual(['tx16s']);
  });

  it('offers a pair it is unsure of for you to check, and keeps your answer', () => {
    const saddle = {...bought, title: 'Marque Ligne Modèle R1 Adaptative'};
    const resold = {...sold, title: 'Selle Marque Modèle R1 Adaptive 140'};
    expect(flipsOf([saddle, resold], euros).get(resold.key)).toMatchObject({purchase: saddle, sure: false});

    const said = (same: boolean) => ({...resold, pairs: {[saddle.key]: same}});
    expect(flipsOf([saddle, said(true)], euros).get(resold.key)).toMatchObject({purchase: saddle, sure: true});
    expect(flipsOf([saddle, said(false)], euros).size).toBe(0);
  });

  it('offers two words that make most of a short title, or three with the same model mark in a long one', () => {
    const cap = {...bought, title: 'Casquette Marque'};
    expect(flipsOf([cap, {...sold, title: 'Gapette casquette cycling cap Marque'}], euros).get(sold.key)).toMatchObject(
      {
        purchase: cap,
        sure: false,
      },
    );
    expect(
      flipsOf(
        [
          {...bought, title: 'Maillot Marque'},
          {...sold, title: 'Maillot vélo Autre taille L'},
        ],
        euros,
      ).size,
    ).toBe(0);

    const charger = {...bought, title: 'Marque M6D 500W 15A High Power DC Dual Smart Charger for LiPo batteries'};
    const resold = {...sold, title: 'Chargeur Duo LiPo Marque M6D 500 W 15 A Dual'};
    expect(flipsOf([charger, resold], euros).get(resold.key)).toMatchObject({purchase: charger, sure: false});
    expect(flipsOf([{...charger, title: charger.title.replace('M6D', 'M8D')}, resold], euros).size).toBe(0);
  });

  it('offers plurals, the shop it came from, and a set number, but no size, as naming the item', () => {
    const tyre = {...bought, site: 'alltricks', title: 'Pneu Route Marque Modèle Road 700c Noir'} as Order;
    const tyres = {...sold, title: 'Paire de pneus Marque Modèle Road 700x28'};
    expect(flipsOf([tyre, tyres], euros).get(sold.key)).toMatchObject({purchase: tyre, sure: false});

    const kettlebell = {...bought, site: 'decathlon', title: 'Kettlebell en fonte et base caoutchouc 16 kg'} as Order;
    const resold = {...sold, title: 'Kettlebell Decathlon Marque 16 kg'};
    expect(flipsOf([kettlebell, resold], euros).get(sold.key)).toMatchObject({purchase: kettlebell, sure: false});
    expect(flipsOf([{...kettlebell, site: 'amazon'} as Order, resold], euros).size).toBe(0);

    const set = {...bought, title: 'Lego Star Wars TM - 9496 - Jeu de Construction'};
    const skiff = {...sold, title: 'LEGO Star Wars 9496 Desert Skiff (2012, Le Retour du Jedi)'};
    expect(flipsOf([set, skiff], euros).get(sold.key)).toMatchObject({purchase: set, sure: false});
    expect(flipsOf([{...set, title: set.title.replace('9496', '9495')}, skiff], euros).size).toBe(0);
  });

  it('takes the item that shares the most words when you said an order of several is the same', () => {
    const order = {
      ...several(true),
      items: [
        {name: 'Marque TX16S folding handle', price: 1200},
        {name: 'Marque TX16S Mark 2 Radio Transmitter (MK ii) - AG01 Hall', price: 40000},
      ],
    };
    const sale = {
      ...radio,
      title: 'Marque TX16S MKII 4-en-1 Gimbals AG01 Hall CNC + valise + poignée',
      pairs: {'shop:1': true},
    };
    expect(flipsOf([order, sale], euros).get(sale.key)).toMatchObject({item: {price: 40000}, sure: true});
  });

  it('is never unsure of two different models', () => {
    const pedals = {...bought, title: 'Pédales Marque SPD PD-M520'};
    expect(flipsOf([pedals, {...sold, title: 'Pédales automatiques Marque SPD Deore PD-M8100'}], euros).size).toBe(0);
    expect(flipsOf([pedals, {...sold, title: 'Pédales automatiques Marque SPD PD-M520'}], euros).size).toBe(2);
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
