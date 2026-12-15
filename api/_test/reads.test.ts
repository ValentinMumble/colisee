import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Fact, Order} from '../_lib/orders.js';

/** A stand-in for the shared Redis that counts the reads of all the orders, the one read that is heavy. */
const hashes: Record<string, Record<string, unknown>> = {};
const values: Record<string, unknown> = {};
let wholeReads = 0;
const copy = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value));

vi.mock('@upstash/redis', () => {
  class Redis {
    hgetall = async (key: string) => {
      if ('colisee:orders' === key) wholeReads++;

      return hashes[key] ? copy(hashes[key]) : null;
    };
    hget = async (key: string, field: string) => hashes[key]?.[field] ?? null;
    hexists = async (key: string, field: string) => (hashes[key]?.[field] ? 1 : 0);
    hmget = async (key: string, ...fields: string[]) =>
      copy(Object.fromEntries(fields.map(field => [field, hashes[key]?.[field] ?? null])));
    hset = async (key: string, entries: Record<string, unknown>) => {
      const added = Object.keys(entries).filter(field => !(field in (hashes[key] ?? {}))).length;
      hashes[key] = {...hashes[key], ...copy(entries)};

      return added;
    };
    hdel = async (key: string, ...fields: string[]) => {
      for (const field of fields) delete hashes[key]?.[field];
    };
    hincrby = async (key: string, field: string, by: number) => {
      const next = Number(hashes[key]?.[field] ?? 0) + by;
      hashes[key] = {...hashes[key], [field]: next};

      return next;
    };
    get = async (key: string) => values[key] ?? null;
    set = async (key: string, value: unknown) => {
      values[key] = value;

      return 'OK';
    };
    del = async (key: string) => {
      delete values[key];
    };
    multi = () => {
      const steps: (() => Promise<unknown>)[] = [];
      const transaction = {
        hset: (key: string, entries: Record<string, unknown>) => steps.push(() => this.hset(key, entries)),
        hdel: (key: string, ...fields: string[]) => steps.push(() => this.hdel(key, ...fields)),
        hincrby: (key: string, field: string, by: number) => steps.push(() => this.hincrby(key, field, by)),
        exec: async () => {
          const answers: unknown[] = [];
          for (const step of steps) answers.push(await step());

          return answers;
        },
      };

      return transaction;
    };
  }

  return {Redis};
});

process.env.KV_REST_API_URL = 'https://example.com';
process.env.KV_REST_API_TOKEN = 'made-up';
process.env.COLISEE_LOCAL = '1';

const {allOrders, ignoreOrder, listVersion, ORDERS, saveFacts, saveScans, VERSIONS, writeOrders} =
  await import('../_lib/store.js');
const {GET: getOrders} = await import('../orders.js');
const {GET: getAds} = await import('../ads.js');

const lamp: Order = {
  key: 'vinted:1001',
  site: 'vinted',
  side: 'sale',
  title: 'A desk lamp',
  price: 1500,
  currency: 'EUR',
  stage: 'shipped',
  trackingNumber: 'XY123456789FR',
  createdAt: '2026-03-01T09:00:00.000Z',
  timeline: [],
};
const bell: Order = {...lamp, key: 'leboncoin:2', site: 'leboncoin', title: 'A brass bell', trackingNumber: 'ZZ1'};
const page: Fact = {site: 'vinted', id: '1001', side: 'sale', stage: 'delivered'};

const ask = async (since?: string) => {
  const query = undefined === since ? '' : `?since=${encodeURIComponent(since)}`;
  const response = await getOrders(new Request(`http://localhost/api/orders${query}`));

  return (await response.json()) as {orders?: Order[]; version: string | null; readAt: Record<string, string>};
};

beforeEach(async () => {
  for (const key of Object.keys(hashes)) delete hashes[key];
  for (const key of Object.keys(values)) delete values[key];
  // With nothing counted yet a server holds no orders: each test starts from there.
  await allOrders();
  hashes[ORDERS] = {[lamp.key]: lamp, [bell.key]: bell};
  hashes[VERSIONS] = {orders: 1};
  wholeReads = 0;
});

describe('Reading all the orders', () => {
  it('happens once for many calls, and its own writes keep what the server holds right', async () => {
    await allOrders();
    await saveFacts([page]);
    await saveScans(
      [{trackingNumber: 'ZZ1', steps: [{at: '2026-03-03T09:00:00.000Z', label: 'At the depot'}]}],
      'extension',
    );
    await writeOrders([{...bell, key: 'leboncoin:3'}], [lamp.key]);

    expect(await allOrders()).toEqual(hashes[ORDERS]);
    expect(Object.keys(await allOrders())).toEqual(['leboncoin:2', 'leboncoin:3']);
    expect(wholeReads).toBe(1);
  });

  it('happens again when another server wrote, even just before this one', async () => {
    await allOrders();
    hashes[ORDERS] = {...hashes[ORDERS], [bell.key]: {...bell, title: 'Sold elsewhere'}};
    hashes[VERSIONS] = {orders: 2};
    await saveFacts([page]);

    expect((await allOrders())[bell.key]?.title).toBe('Sold elsewhere');
    expect(wholeReads).toBe(2);
  });

  it('happens each time while nothing counts the changes', async () => {
    delete hashes[VERSIONS];
    await allOrders();
    await allOrders();

    expect(wholeReads).toBe(2);
    expect(await listVersion()).toBeNull();
  });
});

describe('GET /api/orders', () => {
  it('leaves the orders out for a page that holds them already, but says when each site was read', async () => {
    const {orders, version} = await ask();
    hashes['colisee:read-at'] = {vinted: '2026-03-05T09:00:00.000Z'};
    wholeReads = 0;
    const again = await ask(version ?? '');

    expect(orders).toHaveLength(2);
    expect(again.orders).toBeUndefined();
    expect(again.readAt.vinted).toBe('2026-03-05T09:00:00.000Z');
    expect(wholeReads).toBe(0);
  });

  it('brings them when an order changed or you answered something, and not when a page said nothing new', async () => {
    await saveFacts([page]);
    const {version} = await ask();
    await saveFacts([page]);
    expect((await ask(version ?? '')).orders).toBeUndefined();

    await ignoreOrder(lamp.key, true);
    const ignored = await ask(version ?? '');
    expect(ignored.orders?.find(order => lamp.key === order.key)?.ignored).toBe(true);

    await saveFacts([{...page, stage: 'done'}]);
    expect((await ask(ignored.version ?? '')).orders?.find(order => lamp.key === order.key)?.stage).toBe('done');
  });
});

describe('GET /api/ads', () => {
  it('gives the bare list to an older page, and leaves it out for one that holds its version', async () => {
    const read = async (query: string) => (await getAds(new Request(`http://localhost/api/ads${query}`))).json();

    expect(await read('')).toEqual([]);
    const {version, ads} = await read('?since=');
    expect(ads).toEqual([]);
    expect(await read(`?since=${encodeURIComponent(version)}`)).toEqual({version});
  });
});
