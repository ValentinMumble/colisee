import {beforeEach, describe, expect, it, vi} from 'vitest';
import {keepUnread, oldestUnread, UNREAD, unreadTaken, wantsReader} from '../_lib/unread.js';

const {hashes} = vi.hoisted(() => ({hashes: {} as Record<string, Record<string, unknown>>}));

vi.mock('@upstash/redis', () => {
  class Redis {
    hkeys = async (name: string) => Object.keys(hashes[name] ?? {});
    hget = async (name: string, id: string) => hashes[name]?.[id] ?? null;
    hdel = async (name: string, ...ids: string[]) => ids.forEach(id => delete hashes[name]?.[id]);
    hset = async (name: string, values: Record<string, unknown>) => (hashes[name] = {...hashes[name], ...values});
    multi = () => {
      const chain = {
        hset: (name: string, values: Record<string, unknown>) => (void this.hset(name, values), chain),
        hdel: (name: string, ...ids: string[]) => (void this.hdel(name, ...ids), chain),
        expire: () => chain,
        exec: async () => [],
      };

      return chain;
    };
  }

  return {Redis};
});

// Pages Colisée has no reader for (made-up ones throughout).
describe('pages with no reader yet', () => {
  beforeEach(() => {
    process.env.KV_REST_API_URL = 'https://example.com';
    process.env.KV_REST_API_TOKEN = 'made-up';
    vi.useFakeTimers({now: new Date('2026-03-02T10:00:00Z')});
    // Set by local-api.ts, whose captures/ keeps these pages instead.
    delete process.env.COLISEE_LOCAL;
    delete hashes[UNREAD];
  });

  const page = (url: string, body: unknown = '<html>Merci</html>') => ({site: 'shop', url, kind: 'page', body});

  it("keeps an unknown shop's or carrier's, not those of a carrier it reads", () => {
    expect(wantsReader('shop', 'https://boutique.example/orders/1')).toBe(true);
    expect(wantsReader('carrier', 'https://tracking.dpd.de/parcel/1')).toBe(true);
    expect(wantsReader('carrier', 'https://www.laposte.fr/outils/x')).toBe(false);
    expect(wantsReader('vinted', 'https://www.vinted.fr/inbox/1')).toBe(false);
  });

  it('gives a page back as it was, then lets go of it', async () => {
    expect(await keepUnread(page('https://boutique.example/orders/1', {total: 12}))).toBe(true);
    const kept = await oldestUnread();

    expect(kept).toMatchObject({site: 'shop', url: 'https://boutique.example/orders/1', body: '{"total":12}'});
    await unreadTaken([kept?.id]);
    expect(await oldestUnread()).toBeNull();
  });

  it('keeps the newest copy of an address, and 20 pages at most', async () => {
    for (let count = 0; count < 25; count++) {
      vi.advanceTimersByTime(60_000);
      await keepUnread(page(`https://boutique.example/orders/${count}`));
    }
    vi.advanceTimersByTime(60_000);
    await keepUnread(page('https://boutique.example/orders/24', 'Later'));

    expect(Object.keys(hashes[UNREAD] ?? {})).toHaveLength(20);
    expect((await oldestUnread())?.url).toBe('https://boutique.example/orders/5');
  });

  it('leaves out a page too big to keep', async () => {
    const noise = Array.from({length: 90_000}, () => Math.random().toString(36).slice(2, 8)).join('');

    expect(await keepUnread(page('https://boutique.example/orders/1', noise))).toBe(false);
  });
});
