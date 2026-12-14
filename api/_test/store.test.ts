import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Ad} from '../_lib/ads.js';
import type {Order} from '../_lib/orders.js';

/** A stand-in for the shared Redis: each hash as a plain object, by its key, and each plain value. */
const hashes: Record<string, Record<string, unknown>> = {};
const values: Record<string, unknown> = {};
vi.mock('@upstash/redis', () => ({
  Redis: class {
    hgetall = async (key: string) => hashes[key] ?? null;
    get = async (key: string) => values[key] ?? null;
  },
}));

const {readOrders, ORDERS, ADS, SOLD_IN_PERSON, PAIRS, IGNORED, TILLROLL_PAYMENTS} = await import('../_lib/store.js');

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

  it('gives the orders Tillroll matched a payment to the day of that payment, and only those', async () => {
    const order = (key: string): Order => ({
      key,
      site: 'decathlon',
      side: 'purchase',
      title: 'Gourde 750 ml',
      price: 800,
      createdAt: '2026-03-02T10:00:00Z',
      stage: 'done',
      timeline: [],
    });
    hashes[ORDERS] = {'decathlon:1': order('decathlon:1'), 'decathlon:2': order('decathlon:2')};
    values[TILLROLL_PAYMENTS] = {'decathlon:1': '2026-03-03'};

    const orders = await readOrders();

    expect(orders.find(item => 'decathlon:1' === item.key)?.paidOn).toBe('2026-03-03');
    expect(orders.find(item => 'decathlon:2' === item.key)).not.toHaveProperty('paidOn');
  });
});
