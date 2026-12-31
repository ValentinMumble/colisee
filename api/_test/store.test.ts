import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Ad} from '../_lib/ads.js';
import type {Fact, Order} from '../_lib/orders.js';

/** A stand-in for the shared Redis: each hash as a plain object, by its key, and each plain value. */
const hashes: Record<string, Record<string, unknown>> = {};
const values: Record<string, unknown> = {};
vi.mock('@upstash/redis', () => ({
  Redis: class {
    hgetall = async (key: string) => hashes[key] ?? null;
    hmget = async (key: string, ...fields: string[]) =>
      Object.fromEntries(fields.map(field => [field, hashes[key]?.[field] ?? null]));
    get = async (key: string) => values[key] ?? null;
  },
}));

const {readOrders, tieFacts, tieToStored, mergeScans, ORDERS, ADS, SOLD_IN_PERSON, PAIRS, IGNORED} =
  await import('../_lib/store.js');

describe('readOrders', () => {
  beforeEach(() => {
    process.env.KV_REST_API_URL = 'https://example.com';
    process.env.KV_REST_API_TOKEN = 'made-up';
    for (const key of Object.keys(hashes)) delete hashes[key];
    for (const key of Object.keys(values)) delete values[key];
  });

  it('gives a sale you marked sold in person your answers, as any other sale', async () => {
    const purchase: Order = {
      key: 'decathlon:1',
      site: 'decathlon',
      side: 'purchase',
      title: 'Kettlebell en fonte 16 kg',
      price: 5000,
      createdAt: '2025-01-09T10:00:00Z',
      stage: 'done',
      timeline: [],
    };
    const ad: Ad = {key: 'leboncoin:42', site: 'leboncoin', title: 'Kettlebell Marque 16 kg', price: 3000} as Ad;
    hashes[ORDERS] = {[purchase.key]: purchase};
    hashes[ADS] = {[ad.key]: ad};
    hashes[SOLD_IN_PERSON] = {[ad.key]: '2026-10-09T10:00:00Z'};
    hashes[PAIRS] = {'leboncoin:in-person-42 decathlon:1': 'same'};
    hashes[IGNORED] = {'leboncoin:in-person-42': '2026-10-10T10:00:00Z'};

    const sale = (await readOrders()).find(order => 'leboncoin:in-person-42' === order.key);

    expect(sale).toMatchObject({side: 'sale', pairs: {'decathlon:1': true}, ignored: true});
  });

  it("links an order known only from its mails to its site's page, and keeps a link a site read gave", async () => {
    const order = (key: string, url?: string): Order => ({
      key,
      site: 'amazon',
      side: 'purchase',
      title: 'Lampe de bureau',
      price: 2500,
      createdAt: '2026-03-02T10:00:00Z',
      stage: 'paid',
      timeline: [],
      ...(url ? {url} : {}),
    });
    hashes[ORDERS] = {
      'amazon:111-0000000-0000001': order('amazon:111-0000000-0000001'),
      'amazon:111-0000000-0000002': order('amazon:111-0000000-0000002', 'https://www.amazon.co.uk/your-orders/x'),
    };

    const orders = await readOrders();

    expect(orders.find(item => 'amazon:111-0000000-0000001' === item.key)?.url).toBe(
      'https://www.amazon.fr/your-orders/order-details?orderID=111-0000000-0000001',
    );
    expect(orders.find(item => 'amazon:111-0000000-0000002' === item.key)?.url).toBe(
      'https://www.amazon.co.uk/your-orders/x',
    );
  });
});

describe('A mail', () => {
  beforeEach(() => {
    process.env.KV_REST_API_URL = 'https://example.com';
    process.env.KV_REST_API_TOKEN = 'made-up';
    for (const key of Object.keys(hashes)) delete hashes[key];
  });

  it("naming only its ad goes to that ad's latest order on its side, and to none when no order has that ad", async () => {
    const order = (key: string, side: Order['side'], createdAt: string): Order => ({
      key,
      site: 'leboncoin',
      side,
      itemId: '42',
      title: 'Brass bell',
      createdAt,
      timeline: [],
    });
    hashes[ORDERS] = {
      'leboncoin:1': order('leboncoin:1', 'sale', '2025-01-01T10:00:00Z'),
      'leboncoin:2': order('leboncoin:2', 'sale', '2026-01-01T10:00:00Z'),
      'leboncoin:3': order('leboncoin:3', 'purchase', '2026-02-01T10:00:00Z'),
    };
    const fact = {site: 'leboncoin' as const, side: 'sale' as const, itemId: '42', stage: 'delivered' as const};

    expect(await tieToStored([fact, {...fact, itemId: '43'}])).toEqual([{...fact, id: '2'}]);
  });

  it('that names only a title goes to the latest order of that title placed in the two months before it', async () => {
    const order = {site: 'leboncoin' as const, side: 'sale' as const, title: 'Lot de 4  articles', timeline: []};
    hashes[ORDERS] = {
      'leboncoin:1': {...order, key: 'leboncoin:1', createdAt: '2026-01-02T09:00:00.000Z'},
      'leboncoin:2': {...order, key: 'leboncoin:2', createdAt: '2026-03-01T09:00:00.000Z'},
      'leboncoin:3': {...order, key: 'leboncoin:3', side: 'purchase', createdAt: '2026-03-02T09:00:00.000Z'},
      'leboncoin:4': {...order, key: 'leboncoin:4', createdAt: '2026-03-20T09:00:00.000Z'},
    };
    const sent = (at: string, title = 'Lot de 4 articles') => ({
      site: 'leboncoin' as const,
      side: 'sale' as const,
      title,
      stage: 'shipped' as const,
      timeline: [{at, label: 'Handed to the carrier'}],
    });
    const idsOf = async (at: string, title?: string) => (await tieToStored([sent(at, title)])).map(fact => fact.id);

    expect(await idsOf('2026-03-04T09:00:00.000Z')).toEqual(['2']);
    expect(await idsOf('2026-07-04T09:00:00.000Z')).toEqual([]);
    expect(await idsOf('2026-03-04T09:00:00.000Z', 'Lot de 3 articles')).toEqual([]);
  });

  it("ties a Vinted label's order number to the sale of that title, unless two sales share it or a page tied it", async () => {
    const sale = {site: 'vinted' as const, side: 'sale' as const, title: 'Brass bell', timeline: []};
    const createdAt = '2026-03-02T09:00:00.000Z';
    const label: Fact = {
      site: 'vinted',
      side: 'sale',
      orderId: '555',
      title: 'Brass bell',
      trackingNumber: '12345678',
      stage: 'paid',
      timeline: [{at: '2026-03-02T10:00:00.000Z', label: 'Shipping label ready'}],
    };
    hashes[ORDERS] = {
      'vinted:sold': {...sale, key: 'vinted:sold', stage: 'paid', createdAt},
      'vinted:over': {...sale, key: 'vinted:over', stage: 'done', createdAt},
      'vinted:order-555': {...sale, key: 'vinted:order-555', stage: 'paid', createdAt},
    };
    expect(await tieToStored([label])).toEqual([{...label, id: 'sold'}]);

    hashes['colisee:vinted-orders'] = {'555': 'other'};
    expect(await tieToStored([label])).toEqual([label]);

    delete hashes['colisee:vinted-orders'];
    hashes[ORDERS]['vinted:sold-too'] = {...sale, key: 'vinted:sold-too', stage: 'paid', createdAt};
    expect(await tieToStored([label])).toEqual([label]);
  });

  it('goes to the shop order kept under another number (same shop, price and week), and only updates a kept order when it has no title or price', async () => {
    hashes[ORDERS] = {
      'shop:example-bikes.com/900000001': {
        key: 'shop:example-bikes.com/900000001',
        site: 'shop',
        side: 'purchase',
        title: 'Saddle',
        price: 9000,
        createdAt: '2026-03-01T10:00:00Z',
        timeline: [],
      },
    };
    const order = {
      site: 'shop' as const,
      side: 'purchase' as const,
      title: 'Saddle',
      createdAt: '2026-03-01T09:00:00Z',
    };
    const shipped = {
      site: 'shop' as const,
      side: 'purchase' as const,
      id: 'example-bikes.de/1001',
      trackingNumber: 'XY1',
    };

    expect(await tieToStored([{...order, id: 'example-bikes.de/1001', price: 9000}])).toEqual([
      {...order, id: 'example-bikes.com/900000001', price: 9000},
    ]);
    expect(await tieToStored([{...order, id: 'example-bikes.de/1002', price: 5000}])).toEqual([
      {...order, id: 'example-bikes.de/1002', price: 5000},
    ]);
    expect(await tieToStored([shipped])).toEqual([]);
    expect(await tieToStored([{...shipped, id: 'example-bikes.com/900000001'}])).toEqual([
      {...shipped, id: 'example-bikes.com/900000001'},
    ]);
  });

  it('goes to the shop order kept with nearly the same total, when they share an item and are numbered two ways', () => {
    const kept: Order = {
      key: 'shop:example-bikes.com/900000001',
      site: 'shop',
      side: 'purchase',
      title: 'City Bike Two - Grey 58 cm + 1 more',
      items: [{name: 'City Bike Two - Grey 58 cm'}, {name: 'Free mudguard'}],
      price: 100500,
      createdAt: '2026-03-01T00:00:00Z',
      timeline: [],
    };
    const told = (id: string, price: number, name: string): Fact => ({
      site: 'shop',
      side: 'purchase',
      id: `example-bikes.de/${id}`,
      title: name,
      items: [{name, price}],
      price,
      createdAt: '2026-03-01T17:00:00Z',
    });
    const idOf = (fact: Fact) => tieFacts([fact], [kept])[0].id;

    expect(idOf(told('1001', 100000, 'Example City Bike Two - Grey 58 cm'))).toBe('example-bikes.com/900000001');
    // Another item, another total, or a number written the same way: another order.
    expect(idOf(told('1001', 100000, 'Example City Bike Three - Red'))).toBe('example-bikes.de/1001');
    expect(idOf(told('1001', 90000, 'Example City Bike Two - Grey 58 cm'))).toBe('example-bikes.de/1001');
    expect(idOf(told('900000002', 100000, 'Example City Bike Two - Grey 58 cm'))).toBe('example-bikes.de/900000002');
  });

  it('goes to the order whose site keys it by another id, when the mail names the number the shop prints', async () => {
    hashes[ORDERS] = {
      'fnac:0000-aaaa': {key: 'fnac:0000-aaaa', site: 'fnac', title: 'A lamp', reference: '5550001', timeline: []},
    };
    const shipped = {site: 'fnac' as const, side: 'purchase' as const, id: '5550001', stage: 'shipped' as const};

    expect(await tieToStored([shipped])).toEqual([{...shipped, id: '0000-aaaa'}]);
  });

  it("adds its step to the ones earlier mails told, and gives way to a Track page's step at the same minute", () => {
    const first = [{at: '2026-03-01T10:00:00.000Z', label: 'Shipped'}];
    const then = [{at: '2026-03-03T10:00:00.000Z', label: 'At the pick-up point'}];
    const kept = mergeScans(
      first.map(step => ({...step, from: 'mail' as const})),
      then,
      'mail',
      'mail',
    );

    expect(kept.map(step => step.label)).toEqual(['Shipped', 'At the pick-up point']);
    expect(mergeScans(kept, then, 'extension', 'mail').map(step => `${step.label} ${step.from}`)).toEqual([
      'Shipped mail',
      'At the pick-up point extension',
    ]);
  });
});
