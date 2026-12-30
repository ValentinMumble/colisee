import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Fact, Order} from '../_lib/orders.js';

/** A stand-in for the shared Redis that counts the reads of all the orders, the one read that is heavy. */
const hashes: Record<string, Record<string, unknown>> = {};
const values: Record<string, unknown> = {};
const lists: Record<string, unknown[]> = {};
let wholeReads = 0;
/** The keys read whole, and the orders read by their keys. */
let keysRead: string[] = [];
let ordersRead: string[] = [];
const copy = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value));

vi.mock('@upstash/redis', () => {
  class Redis {
    hgetall = async (key: string) => {
      if ('colisee:orders' === key) wholeReads++;
      keysRead.push(key);

      return hashes[key] ? copy(hashes[key]) : null;
    };
    hget = async (key: string, field: string) => hashes[key]?.[field] ?? null;
    hkeys = async (key: string) => Object.keys(hashes[key] ?? {});
    hexists = async (key: string, field: string) => (hashes[key]?.[field] ? 1 : 0);
    hmget = async (key: string, ...fields: string[]) => {
      if ('colisee:orders' === key) ordersRead.push(...fields);

      return copy(Object.fromEntries(fields.map(field => [field, hashes[key]?.[field] ?? null])));
    };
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
    rpush = async (key: string, value: unknown) => (lists[key] = [...(lists[key] ?? []), copy(value)]).length;
    ltrim = async (key: string, start: number) => {
      lists[key] = (lists[key] ?? []).slice(start);
    };
    lrange = async (key: string, start: number) => copy((lists[key] ?? []).slice(start));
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
      const queue = (step: () => Promise<unknown>) => {
        steps.push(step);

        return transaction;
      };
      const transaction = {
        hgetall: (key: string) => queue(() => this.hgetall(key)),
        hset: (key: string, entries: Record<string, unknown>) => queue(() => this.hset(key, entries)),
        hdel: (key: string, ...fields: string[]) => queue(() => this.hdel(key, ...fields)),
        expire: () => queue(async () => 1),
        hincrby: (key: string, field: string, by: number) => queue(() => this.hincrby(key, field, by)),
        rpush: (key: string, value: unknown) => queue(() => this.rpush(key, value)),
        ltrim: (key: string, start: number) => queue(() => this.ltrim(key, start)),
        set: (key: string, value: unknown) => queue(() => this.set(key, copy(value))),
        lrange: (key: string, start: number) => queue(() => this.lrange(key, start)),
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

/** A stand-in for Vercel's cache, which only answers on Vercel. */
const near = new Map<string, string>();
vi.mock('@vercel/functions', () => ({
  getCache: () => ({
    get: async (name: string) => (near.has(name) ? JSON.parse(near.get(name)!) : null),
    set: async (name: string, value: unknown) => void near.set(name, JSON.stringify(value)),
  }),
}));

process.env.KV_REST_API_URL = 'https://example.com';
process.env.KV_REST_API_TOKEN = 'made-up';
process.env.COLISEE_LOCAL = '1';

const {
  allOrders,
  CHANGES,
  ignoreOrder,
  listVersion,
  markDone,
  ORDERS,
  readAdList,
  readOrders,
  trackPagesToRead,
  saveFacts,
  saveScans,
  VERSIONS,
  writeOrders,
} = await import('../_lib/store.js');
const {GET: getOrders, POST: postOrders} = await import('../orders.js');
const {GET: getAds} = await import('../ads.js');
const {GET: asks, POST: capture} = await import('../capture.js');
const {refreshTracking} = await import('../_lib/track17.js');
const {POST: readTracking} = await import('../tracking.js');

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
  for (const key of Object.keys(lists)) delete lists[key];
  // With nothing counted yet a server holds no orders: each test starts from there.
  await allOrders();
  await readAdList();
  hashes[ORDERS] = {[lamp.key]: lamp, [bell.key]: bell};
  hashes[VERSIONS] = {orders: 1, others: 1};
  wholeReads = 0;
  keysRead = [];
  ordersRead = [];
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

  /** Another server's change to the orders, as `writeOrders` saves it. */
  const elsewhere = async (changed: Order[], removed: string[] = []) => {
    hashes[ORDERS] = {...hashes[ORDERS], ...Object.fromEntries(changed.map(order => [order.key, copy(order)]))};
    for (const key of removed) delete hashes[ORDERS][key];
    const {orders, logged} = hashes[VERSIONS];
    hashes[VERSIONS] = {...hashes[VERSIONS], orders: Number(orders) + 1, logged: Number(logged ?? 0) + 1};
    lists[CHANGES] = [...(lists[CHANGES] ?? []), [...changed.map(({key}) => key), ...removed]].slice(-200);
  };

  it('brings only the orders another server changed, added or removed', async () => {
    await allOrders();
    await elsewhere([{...bell, title: 'Sold elsewhere'}]);
    await elsewhere([{...bell, key: 'leboncoin:3'}], [lamp.key]);

    expect(await allOrders()).toEqual(hashes[ORDERS]);
    expect(ordersRead.sort()).toEqual(['leboncoin:2', 'leboncoin:3', 'vinted:1001']);
    expect(wholeReads).toBe(1);
  });

  it('brings the change another server made just before this one wrote', async () => {
    await allOrders();
    await elsewhere([{...bell, title: 'Sold elsewhere'}]);
    await saveFacts([page]);

    expect(await allOrders()).toEqual(hashes[ORDERS]);
    expect((await allOrders())[bell.key]?.title).toBe('Sold elsewhere');
    expect((await allOrders())[lamp.key]?.stage).toBe('delivered');
    expect(wholeReads).toBe(1);
  });

  it('happens again when the changes are too many, or one to many orders', async () => {
    await allOrders();
    for (let count = 0; count < 201; count++) await elsewhere([{...bell, price: count}]);
    expect((await allOrders())[bell.key]?.price).toBe(200);
    expect(wholeReads).toBe(2);

    await writeOrders(Array.from({length: 201}, (_, count) => ({...bell, key: `leboncoin:${count + 10}`})));
    expect(lists[CHANGES].at(-1)).toBe('many');
    expect(await allOrders()).toEqual(hashes[ORDERS]);
    expect(wholeReads).toBe(2);
  });

  it('reads the ads and your answers once, and again when one of them changed', async () => {
    const others = () => keysRead.filter(key => 'colisee:ads' === key || 'colisee:ignored' === key);
    await readOrders();
    await readAdList();
    await saveFacts([page]);
    await readOrders();
    expect(others()).toEqual(['colisee:ads', 'colisee:ignored']);

    await ignoreOrder(lamp.key, true);
    expect((await readOrders()).find(order => lamp.key === order.key)?.ignored).toBe(true);
    expect(others()).toHaveLength(4);
  });

  it('happens again when a server that names no change wrote, even just before this one', async () => {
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

describe('A server that starts', () => {
  /** The same code with nothing in memory, as on a new server. */
  const start = async () => {
    vi.resetModules();

    return await import('../_lib/store.js');
  };

  it('reads the compressed orders and those changed since, not all of them', async () => {
    await allOrders();
    await saveFacts([page]);
    await writeOrders([{...bell, key: 'leboncoin:3'}], [bell.key]);
    ordersRead = [];

    expect(await (await start()).allOrders()).toEqual(hashes[ORDERS]);
    expect(ordersRead.sort()).toEqual(['leboncoin:2', 'leboncoin:3', 'vinted:1001']);
    expect(wholeReads).toBe(1);
  });

  it('compresses them again once many changed, so the next one has little to catch up on', async () => {
    await allOrders();
    await writeOrders(Array.from({length: 61}, (_, count) => ({...bell, key: `leboncoin:${count + 10}`})));
    await (await start()).allOrders();
    ordersRead = [];

    expect(await (await start()).allOrders()).toEqual(hashes[ORDERS]);
    expect(ordersRead).toEqual([]);
    expect(wholeReads).toBe(1);
  });

  it('reads them all when the copy is over a day old, too far behind, or a change was not named', async () => {
    const whole = async () => {
      wholeReads = 0;
      expect(await (await start()).allOrders()).toEqual(hashes[ORDERS]);

      return wholeReads;
    };
    await allOrders();
    expect(await whole()).toBe(0);

    hashes[VERSIONS].packedAt = Date.now() - 25 * 60 * 60 * 1000;
    expect(await whole()).toBe(1);

    for (let count = 0; count < 201; count++) await writeOrders([{...bell, price: count}]);
    expect(await whole()).toBe(1);

    hashes[ORDERS] = {...hashes[ORDERS], [bell.key]: {...bell, title: 'Written by older code'}};
    hashes[VERSIONS].orders = Number(hashes[VERSIONS].orders) + 1;
    expect(await whole()).toBe(1);
  });
});

describe("A server that starts on Vercel, with Vercel's cache", () => {
  const start = async () => {
    vi.resetModules();
    keysRead = [];
    ordersRead = [];
    wholeReads = 0;

    return await import('../_lib/store.js');
  };
  const PACKED = 'colisee:orders-packed';

  beforeEach(() => {
    near.clear();
    vi.stubEnv('VERCEL', '1');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reads from Redis only the orders changed since the last one started', async () => {
    await (await start()).allOrders();
    delete values[PACKED];
    await writeOrders([{...bell, title: 'Changed'}]);

    expect(await (await start()).allOrders()).toEqual(hashes[ORDERS]);
    expect([ordersRead, wholeReads]).toEqual([[bell.key], 0]);
    expect(await (await start()).allOrders()).toEqual(hashes[ORDERS]);
    expect([ordersRead, wholeReads]).toEqual([[], 0]);
  });

  it('reads the copy in Redis when the cache forgot its own, or holds that of another day', async () => {
    await (await start()).allOrders();
    near.clear();
    expect(await (await start()).allOrders()).toEqual(hashes[ORDERS]);
    expect(wholeReads).toBe(0);
    expect(near.has('orders')).toBe(true);

    near.set('orders', JSON.stringify({...JSON.parse(near.get('orders')!), packedAt: 1, orders: 'not to be read'}));
    expect(await (await start()).allOrders()).toEqual(hashes[ORDERS]);
    expect(wholeReads).toBe(0);
  });

  it('keeps the copy in Redis near too, as Tillroll reads it', async () => {
    await (await start()).allOrders();
    for (let count = 0; count < 61; count++) {
      await writeOrders([{...bell, price: count}]);
      if (59 === count) await (await start()).allOrders();
      if (59 === count) expect(hashes[VERSIONS].packed).toBe(1);
    }
    await (await start()).allOrders();

    expect(hashes[VERSIONS].packed).toBe(hashes[VERSIONS].orders);
    expect(values[PACKED]).toMatchObject({version: hashes[VERSIONS].orders});
  });

  it('reads them all once a day', async () => {
    await (await start()).allOrders();
    hashes[VERSIONS].packedAt = Date.now() - 25 * 60 * 60 * 1000;

    expect(await (await start()).allOrders()).toEqual(hashes[ORDERS]);
    expect(wholeReads).toBe(1);
  });

  it('reads the ads and your answers again only once one of them changed', async () => {
    await (await start()).readOrders();
    await (await start()).readOrders();
    expect(keysRead).not.toContain('colisee:ignored');

    await ignoreOrder(lamp.key, true);
    const orders = await (await start()).readOrders();
    expect(orders.find(order => lamp.key === order.key)?.ignored).toBe(true);
    expect(keysRead).toContain('colisee:ignored');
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

describe('Marking an order done', () => {
  const mark = async (done: boolean) => {
    const body = JSON.stringify({key: lamp.key, done});
    const response = await postOrders(new Request('http://localhost/api/orders', {method: 'POST', body}));
    const {orders} = (await response.json()) as {orders: Order[]};

    return orders.find(order => lamp.key === order.key);
  };

  it('closes it whatever its site says next, until you take the mark back', async () => {
    const {version} = await ask();
    expect(await mark(true)).toMatchObject({stage: 'done', markedDone: 'shipped'});
    expect((await ask(version ?? '')).orders).toHaveLength(2);

    await saveFacts([page]);
    expect((await ask()).orders?.find(order => lamp.key === order.key)).toMatchObject({
      stage: 'done',
      markedDone: 'delivered',
    });

    const taken = await mark(false);
    expect(taken?.stage).toBe('delivered');
    expect(taken?.markedDone).toBeUndefined();
  });

  it('still shows an order as cancelled once its site says so', async () => {
    await mark(true);
    await saveFacts([{...page, stage: 'cancelled'}]);
    const order = (await ask()).orders?.find(one => lamp.key === one.key);

    expect(order?.stage).toBe('cancelled');
    expect(order?.markedDone).toBeUndefined();
  });
});

describe('A mail that leaves you something to do', () => {
  const send = async (subject: string, text: string, sender = 'mondialrelay.fr', html: string | null = null) => {
    const response = await capture(
      new Request('http://localhost/api/capture', {
        method: 'POST',
        body: JSON.stringify({
          site: 'mail',
          url: `mail://${sender}/1`,
          body: {source: 'tracking', from: '', name: '', subject, date: '2026-03-04T10:00:00+01:00', html, text},
        }),
      }),
    );

    return (await response.json()) as {
      read: number;
      waiting?: boolean;
      notice?: boolean;
      collect?: object;
      send?: object;
    };
  };
  const ready = () =>
    send(
      'Votre colis 10203040 est disponible 📦',
      "Votre colis n°10203040 est\nCODE DE RETRAIT\n000000\nLOCKER\nLOCKER EXAMPLE\n1 rue Example\nRETRAIT JUSQU'AU\n09/03",
    );
  const parcel: Order = {...lamp, side: 'purchase', trackingNumber: '10203040'};

  it('gives the sale you dropped off its number by the start of its title, unless two could be', async () => {
    const {trackingNumber: _, ...open} = {...lamp, title: 'An example brass bell', stage: 'paid' as const};
    const droppedOff = () =>
      send(
        'Nous allons nous occuper de ton colis ! #1234567890123456',
        'Détails de la commande\nAn example brass be...\n25.00 €',
        'vinted.com',
      );
    hashes[ORDERS] = {[open.key]: open, 'vinted:2': {...open, key: 'vinted:2'}};
    hashes[VERSIONS] = {orders: 2, others: 1};
    expect(await droppedOff()).toMatchObject({read: 0, waiting: true});

    hashes[ORDERS] = {[open.key]: open, 'vinted:2': {...open, key: 'vinted:2', title: 'A desk lamp'}};
    hashes[VERSIONS] = {orders: 3, others: 1};
    expect(await droppedOff()).toMatchObject({read: 1, waiting: false});
    expect((await allOrders())[open.key]).toMatchObject({
      stage: 'shipped',
      carrier: 'Vinted Go',
      trackingNumber: '1234567890123456',
      trackingUrl: 'https://vintedgo.com/fr/tracking/1234567890123456',
    });
    expect((await allOrders())['vinted:2'].trackingNumber).toBeUndefined();
  });

  beforeEach(() => {
    hashes[ORDERS] = {[parcel.key]: parcel};
  });

  it('stays in the inbox until you have the parcel, its step written once', async () => {
    expect(await ready()).toMatchObject({
      read: 1,
      waiting: true,
      collect: {code: '000000', until: '2026-03-09', number: '10203040', title: parcel.title, place: 'LOCKER EXAMPLE'},
    });
    const saved = (await allOrders())[parcel.key];
    // The code is on the order, to show it.
    expect(saved?.pickupCode).toBe('000000');
    expect(saved?.stage).toBe('pickup');
    expect(saved?.scans).toHaveLength(1);

    const version = await listVersion();
    expect(await ready()).toMatchObject({read: 1, waiting: true});
    expect(await listVersion()).toBe(version);

    await saveFacts([{...page, side: 'purchase', stage: 'delivered'}]);
    const collected = await ready();
    expect(collected).toMatchObject({read: 1, waiting: false});
    expect(collected.collect).toBeUndefined();
  });

  it("moves a parcel on by Vinted Go's mail that it arrives today, which may then go", async () => {
    const arrives = (number: string) =>
      send(`Ton colis arrive aujourd'hui ! #${number}`, 'Date de livraison estimée\n04/03/2026', 'vinted.com');

    const answer = await arrives('10203040');
    expect(answer).toMatchObject({read: 1, waiting: false});
    expect(answer).not.toHaveProperty('keep');
    expect((await allOrders())[parcel.key]).toMatchObject({stage: 'shipped', expected: {day: '2026-03-04'}});
    expect(await arrives('99999999')).toMatchObject({read: 0, waiting: true});
  });

  it('gives the code of a parcel of no order it knows too', async () => {
    hashes[ORDERS] = {};

    expect(await ready()).toMatchObject({read: 0, waiting: true, collect: {code: '000000', number: '10203040'}});
  });

  it('may go once you marked the order done', async () => {
    await ready();
    await markDone(parcel.key, true);

    expect(await ready()).toMatchObject({read: 1, waiting: false});
  });

  it('asking to confirm a delivery may go once read, but stays while its order is unknown', async () => {
    const confirm = (title?: string) =>
      send(`${title} - Confirmation requise`, 'Il a été indiqué que ta commande a été livrée.', 'vinted.fr');

    expect(await confirm(parcel.title)).toMatchObject({read: 1, waiting: false});
    expect((await allOrders())[parcel.key]?.stage).toBe('delivered');
    expect((await allOrders())[parcel.key]?.timeline).toHaveLength(1);
    expect(await confirm('Something else')).toMatchObject({read: 0, waiting: true});
  });

  it('of a Vinted sale stays in the inbox until you sent it, its sale written once', async () => {
    const conversation = '00000000-1111-7222-8333-444444444444';
    const link = Buffer.from(`https://www.vinted.fr/inbox/${conversation}?source=email|a|b`).toString('base64url');
    const html = `<p>example_buyer a acheté</p><p>Brass bell</p><p>9,00 €</p>
      <p>Expédie cette commande au cours des 5 prochains jours.</p><a href="https://links.vinted.com/t/${link}">Voir</a>`;
    const sold = () => send("Ton article s'est vendu !", '', 'vinted.fr', html);
    const key = `vinted:${conversation}`;
    const reminder = {key, title: 'Brass bell', person: 'example_buyer', until: '2026-03-11', hour: '10:00'};

    expect(await sold()).toMatchObject({read: 1, waiting: true, send: reminder});
    const version = await listVersion();
    expect(await sold()).toMatchObject({read: 1, waiting: true, send: reminder});
    expect(await listVersion()).toBe(version);

    await saveFacts([{site: 'vinted', side: 'sale', id: conversation, stage: 'shipped', timeline: []}]);
    const sent = await sold();
    expect(sent).toMatchObject({read: 1, waiting: false});
    expect(sent.send).toBeUndefined();
    expect((await allOrders())[key]?.stage).toBe('shipped');
  });

  describe('of a Leboncoin sale', () => {
    const title = 'Brass bell';
    const sale: Order = {...lamp, key: 'leboncoin:1', site: 'leboncoin', title, stage: 'ongoing', timeline: []};
    const of = '2026-03-04T09:00:00.000Z';
    const sold = () =>
      send(`${title} s'est vendu, confirmez sa disponibilité !`, 'Vous avez 48 heures pour confirmer', 'leboncoin.fr');
    const code = () =>
      send(
        `Votre QR code de dépôt pour la commande ${title} est disponible`,
        'Vous avez 3 jours pour déposer',
        'leboncoin.fr',
      );
    const confirm = {step: 'confirm', key: `leboncoin:confirm:${title}:1`, title, until: '2026-03-06', hour: '10:00'};
    const post = {step: 'send', key: 'mail://leboncoin.fr/1', title, until: '2026-03-07', hour: '10:00', keep: true};

    beforeEach(() => {
      vi.useFakeTimers({toFake: ['Date'], now: new Date('2026-03-04T12:00:00Z')});
      hashes[ORDERS] = {[sale.key]: {...sale, createdAt: of}};
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('is to confirm, then to send once its code is there, then done with', async () => {
      expect(await sold()).toMatchObject({read: 1, waiting: true, send: confirm});
      expect((await allOrders())[sale.key]?.stage).toBe('ongoing');

      expect(await code()).toMatchObject({
        read: 1,
        waiting: true,
        send: {...post, settles: `leboncoin:confirm:${title}:`},
      });
      expect((await allOrders())[sale.key]).toMatchObject({stage: 'paid', timeline: [{}, {detail: 'Send by 7 Mar'}]});
      const version = await listVersion();
      expect(await code()).toMatchObject({waiting: true, send: post});
      expect(await listVersion()).toBe(version);

      // Confirmed: nothing left to do with the first mail.
      const late = await sold();
      expect(late).toMatchObject({read: 1, waiting: false});
      expect(late.send).toBeUndefined();

      await saveFacts([{site: 'leboncoin', side: 'sale', id: '1', stage: 'shipped', timeline: []}]);
      const sent = await code();
      expect(sent).toMatchObject({read: 1, waiting: false});
      expect(sent.send).toBeUndefined();
    });

    it('is to confirm or send before Colisée knows it too, while there is time', async () => {
      hashes[ORDERS] = {};
      expect(await sold()).toMatchObject({read: 0, waiting: true, send: confirm});
      expect(await code()).toMatchObject({read: 0, waiting: true, send: post});

      vi.setSystemTime(new Date('2026-03-08T12:00:00Z'));
      for (const answer of [await sold(), await code()]) {
        expect(answer).toMatchObject({read: 0, waiting: true});
        expect(answer.send).toBeUndefined();
      }
    });

    it('is no longer to confirm after its 48 hours', async () => {
      vi.setSystemTime(new Date('2026-03-06T12:00:00Z'));
      const answer = await sold();

      expect(answer).toMatchObject({read: 1, waiting: false});
      expect(answer.send).toBeUndefined();
    });
  });

  it('is told from one without a code, and from news about no parcel, which may go at once', async () => {
    const dropped = await send('Votre colis est entre de bonnes mains 📦', 'Votre colis n°10203040 déposé');
    expect(dropped).toMatchObject({read: 1, waiting: false});
    expect(await send("Votre colis n'attend que vous", 'Retirez vos colis')).toMatchObject({read: 1, notice: true});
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

describe('The hourly 17TRACK read', () => {
  const parcel: Order = {...lamp, key: 'ebay:5', site: 'ebay', side: 'purchase', trackingNumber: 'AB1234567'};
  let depot = '2026-03-03T09:00:00Z';

  beforeEach(() => {
    process.env.TRACK17_KEY = 'made-up';
    depot = '2026-03-03T09:00:00Z';
    hashes[ORDERS] = {...hashes[ORDERS], [parcel.key]: parcel};
    hashes['colisee:track17'] = {AB1234567: '2026-03-02T09:00:00.000Z'};
    const events = () => [{time_utc: depot, description: 'In transit', sub_status: 'InTransit_Arrival'}];
    vi.stubGlobal('fetch', async () =>
      Response.json({
        data: {accepted: [{number: 'AB1234567', track_info: {tracking: {providers: [{events: events()}]}}}]},
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads all the orders once to find the parcel, then only its own', async () => {
    expect(await refreshTracking()).toEqual({parcels: 1, updated: 1});
    expect(wholeReads).toBe(1);

    depot = '2026-03-04T09:00:00Z';
    expect(await refreshTracking()).toEqual({parcels: 1, updated: 1});
    expect(wholeReads).toBe(1);
    expect((hashes[ORDERS][parcel.key] as Order).scans?.map(step => step.at)).toEqual(['2026-03-04T09:00:00.000Z']);
  });

  it('changes nothing when 17TRACK has nothing new, but says twice a day that it was read', async () => {
    await refreshTracking();
    const before = copy([hashes[ORDERS], hashes[VERSIONS]]);
    expect(await refreshTracking()).toEqual({parcels: 1, updated: 0});
    expect([hashes[ORDERS], hashes[VERSIONS]]).toEqual(before);

    const order = hashes[ORDERS][parcel.key] as Order;
    hashes[ORDERS][parcel.key] = {...order, scansRead: {'17track': '2026-03-03T10:00:00.000Z'}};
    expect((await refreshTracking()).updated).toBe(1);
  });

  it('finds the order again when it moved to another key', async () => {
    await refreshTracking();
    await writeOrders([{...parcel, key: 'ebay:6'}], [parcel.key]);
    await refreshTracking();

    expect((hashes[ORDERS]['ebay:6'] as Order).scans).toHaveLength(1);
  });
});

it('keeps the reminders the Pi leaves until the Mac made them', async () => {
  const post = async (body: object) =>
    (await capture(new Request('http://localhost/api/capture', {method: 'POST', body: JSON.stringify(body)}))).status;
  const left = async () => {
    const response = await asks(new Request('http://localhost/api/capture?open=reminders'));

    return ((await response.json()) as {reminders: {of: string; name: string}[]}).reminders;
  };
  const reminder = {of: '10203040', name: 'Collect at Locker Example: 123456', notes: ['A lamp'], until: '2026-03-09'};

  expect(await post({site: 'mail', remind: reminder})).toBe(200);
  expect(await post({site: 'mail', remind: {...reminder, settles: 'mail://leboncoin.fr/1'}})).toBe(200);
  expect(await left()).toMatchObject([{...reminder, settles: 'mail://leboncoin.fr/1'}]);
  expect(await post({site: 'mail', remind: {of: '1'}})).toBe(400);

  expect(await post({site: 'mail', reminded: ['10203040']})).toBe(200);
  expect(await left()).toEqual([]);
});

it('tells the mail watcher the version of the orders, which changes with them', async () => {
  const version = async () => {
    const response = await asks(new Request('http://localhost/api/capture?open=mail'));

    return ((await response.json()) as {version: string}).version;
  };
  const first = await version();
  expect(await version()).toBe(first);
  await saveFacts([page]);
  expect(await version()).not.toBe(first);
  expect(wholeReads).toBeLessThanOrEqual(1);
});

it('gives the extension the Track pages of the parcels on their way, not read lately', async () => {
  const on = (key: string, more: Partial<Order>): Order => ({
    key,
    site: 'ebay',
    side: 'purchase',
    title: 'Desk lamp',
    price: 2000,
    createdAt: daysAgo(3),
    stage: 'shipped',
    timeline: [],
    ...more,
  });
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const page = (number: number) => `https://vintedgo.com/fr/tracking/${number}`;
  hashes[ORDERS] = {};
  hashes[VERSIONS] = {orders: 100, others: 1};
  await writeOrders([
    on('ebay:21', {trackingUrl: page(21), scansRead: {extension: daysAgo(1)}}),
    on('ebay:22', {trackingUrl: page(22)}),
    on('ebay:23', {trackingUrl: page(23), scansRead: {extension: new Date().toISOString()}}),
    on('ebay:24', {trackingUrl: page(24), stage: 'done'}),
    on('ebay:25', {trackingUrl: 'https://example.com/25'}),
    on('ebay:26', {trackingUrl: page(26)}),
  ]);
  await markDone('ebay:26', true);
  const response = await asks(new Request('http://localhost/api/capture?open=carrier'));

  expect(((await response.json()) as {ids: string[]}).ids).toEqual([page(22), page(21)]);
  // With a longer time chosen on Usage, the one read a day ago waits.
  const given = async (minutes: number) => {
    hashes['colisee:watch-every'] = {pages: minutes};
    const later = await asks(new Request('http://localhost/api/capture?open=carrier'));

    return ((await later.json()) as {ids: string[]}).ids;
  };
  expect(await given(2 * 24 * 60)).toEqual([page(22)]);
  expect(await given(0)).toEqual([]);
});

describe('how often the watchers check', () => {
  const asked = async () => {
    const response = await asks(new Request('http://localhost/api/capture?open=mail'));

    return ((await response.json()) as {every: object}).every;
  };
  const track = async (agent: string) => {
    const headers = {'user-agent': agent};
    const response = await readTracking(
      new Request('http://localhost/api/tracking', {method: 'POST', headers, body: '{}'}),
    );

    return (await response.json()) as {skipped?: boolean};
  };
  afterEach(() => vi.useRealTimers());

  it('is the usual unless chosen otherwise', async () => {
    expect(await asked()).toEqual({pi: 30, mac: 30, tracking: 60, vinted: 60, leboncoin: 30, pages: 180});
    hashes['colisee:watch-every'] = {pi: 120, mac: 0};
    expect(await asked()).toMatchObject({pi: 120, mac: 0, tracking: 60});
  });

  it("skips the Pi's 17TRACK hours in between, never a read you ask for", async () => {
    vi.useFakeTimers({toFake: ['Date'], now: new Date('2026-12-17T13:02:00Z')});
    expect((await track('curl/7.64.0')).skipped).toBeUndefined();
    hashes['colisee:watch-every'] = {tracking: 120};
    expect((await track('curl/7.64.0')).skipped).toBe(true);
    expect((await track('Mozilla/5.0')).skipped).toBeUndefined();
    vi.setSystemTime(new Date('2026-12-17T14:02:00Z'));
    expect((await track('curl/7.64.0')).skipped).toBeUndefined();
    hashes['colisee:watch-every'] = {tracking: 0};
    expect((await track('curl/7.64.0')).skipped).toBe(true);
  });
});

describe('an order sent in several parcels', () => {
  it("stays on its way when the first one has come, and takes the next one's number", async () => {
    const {saveFacts, saveScans} = await import('../_lib/store.js');
    const key = 'fnac:PARTS';
    const mail = (trackingNumber: string, at: string, more: Partial<Fact> = {}): Fact => ({
      site: 'fnac',
      id: 'PARTS',
      stage: 'shipped',
      carrier: 'Colissimo',
      trackingNumber,
      timeline: [{at, label: 'Shipped'}],
      fill: true,
      ...more,
    });
    const come = (trackingNumber: string, at: string) =>
      saveScans([{trackingNumber, stage: 'delivered', steps: [{at, label: 'Delivered'}]}], 'extension');
    const kept = () => hashes['colisee:orders'][key] as Order;

    await saveFacts([{site: 'fnac', id: 'PARTS', title: 'Two things', stage: 'paid', price: 1000}]);
    await saveFacts([mail('6A00000000001', '2026-03-01T10:00:00.000Z', {partSent: true})]);
    await come('6A00000000001', '2026-03-03T10:00:00.000Z');
    expect(kept()).toMatchObject({stage: 'shipped', partSent: true, trackingNumber: '6A00000000001'});

    await saveFacts([mail('6A00000000002', '2026-03-04T10:00:00.000Z')]);
    expect(kept()).toMatchObject({stage: 'shipped', trackingNumber: '6A00000000002'});
    expect(kept().partSent).toBeUndefined();
    // The first mail sent again changes nothing.
    await saveFacts([mail('6A00000000001', '2026-03-01T10:00:00.000Z', {partSent: true})]);
    expect(kept().trackingNumber).toBe('6A00000000002');
    expect(kept().partSent).toBeUndefined();
    expect(kept().earlierParcels).toEqual(['6A00000000001']);
    // The first parcel's late news is known, and changes nothing.
    expect((await come('6A00000000001', '2026-03-05T10:00:00.000Z')).orders).toBe(1);
    expect(kept()).toMatchObject({stage: 'shipped', trackingNumber: '6A00000000002'});

    await come('6A00000000002', '2026-03-06T10:00:00.000Z');
    expect(kept().stage).toBe('delivered');
  });
});

describe('the code to collect a parcel with', () => {
  it('is kept on its order while it waits, and dropped once collected', async () => {
    const {savePickupCode, saveScans} = await import('../_lib/store.js');
    const key = 'vinted:CODE';
    hashes['colisee:orders'] = {
      [key]: {key, site: 'vinted', side: 'purchase', title: 'A lamp', stage: 'pickup', trackingNumber: '10203040'},
    };
    const kept = () => hashes['colisee:orders'][key] as Order;

    await savePickupCode('10203040', {code: '123456'});
    expect(kept().pickupCode).toBe('123456');

    await saveScans(
      [{trackingNumber: '10203040', stage: 'delivered', steps: [{at: '2026-03-06T10:00:00.000Z', label: 'Collected'}]}],
      'mail',
    );
    expect(kept().stage).toBe('delivered');
    expect(kept().pickupCode).toBeUndefined();
    // A late mail with the code does not bring it back.
    await savePickupCode('10203040', {code: '123456'});
    expect(kept().pickupCode).toBeUndefined();
  });

  it('keeps the picture to have scanned too, asked for once, or its address when its server does not give it', async () => {
    const {savePickupCode} = await import('../_lib/store.js');
    const key = 'vinted:CODE';
    const parcel = {
      key,
      site: 'vinted',
      side: 'purchase',
      title: 'A lamp',
      stage: 'pickup',
      trackingNumber: '10203040',
    };
    const kept = () => hashes['colisee:orders'][key] as Order;
    const barcode = 'https://example.pickup-services.com/api/barcode/AztecCode?d=0000';
    const picture = vi.fn(async () => new Response('png', {headers: {'content-type': 'image/png'}}));
    vi.stubGlobal('fetch', picture);

    const other = {...parcel, key: 'vinted:OTHER', trackingNumber: '50607080'};
    hashes['colisee:orders'] = {[key]: parcel, [other.key]: other};
    await savePickupCode('10203040', {barcode});
    await savePickupCode('10203040', {barcode});
    expect(kept().codePicture).toBe('data:image/png;base64,cG5n');
    expect(picture).toHaveBeenCalledTimes(1);

    vi.stubGlobal('fetch', async () => new Response('gone', {status: 404}));
    await savePickupCode('50607080', {barcode});
    expect((hashes['colisee:orders'][other.key] as Order).codePicture).toBe(barcode);
    vi.unstubAllGlobals();
  });

  it("keeps a sale's drop-off QR code until the parcel is sent", async () => {
    const {saveDropOffCode, saveScans} = await import('../_lib/store.js');
    const key = 'leboncoin:1';
    const kept = () => hashes['colisee:orders'][key] as Order;
    hashes['colisee:orders'] = {
      [key]: {
        key,
        site: 'leboncoin',
        side: 'sale',
        title: 'A bell',
        stage: 'paid',
        timeline: [],
        trackingNumber: '1020',
      },
    };
    vi.stubGlobal('fetch', async () => new Response('png', {headers: {'content-type': 'image/png'}}));

    await saveDropOffCode(key, 'https://api.leboncoin.fr/api/shippingproxy/v1/parcels/0/qrcode.png');
    expect(kept().codePicture).toMatch(/^data:image/);

    await saveScans(
      [{trackingNumber: '1020', stage: 'shipped', steps: [{at: '2026-03-06T10:00:00.000Z', label: 'Dropped off'}]}],
      'mail',
    );
    expect(kept().stage).toBe('shipped');
    expect(kept().codePicture).toBeUndefined();
    vi.unstubAllGlobals();
  });
});

describe('a tracking number you give', () => {
  const key = 'shop:example.com/31';
  const number = 'UA000000001NL';
  const bought: Order = {
    key,
    site: 'shop',
    side: 'purchase',
    title: 'A record',
    createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    stage: 'paid',
    timeline: [],
  };
  const says = (said: object) =>
    postOrders(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({key, ...said}),
      }),
    );
  const stored = () => hashes[ORDERS][key] as Order;

  beforeEach(async () => {
    await writeOrders([bought]);
  });

  it('puts a purchase on its way, its scans then join it, and all of it goes when you take it away', async () => {
    expect((await says({number: `https://mailing.example.com/?tn=${number}`, carrier: 'La Poste'})).status).toBe(200);
    expect(stored()).toMatchObject({stage: 'shipped', carrier: 'La Poste', trackingNumber: number});
    const step = {at: '2026-12-16T10:00:00.000Z', label: 'On its way'};
    expect((await saveScans([{trackingNumber: number, steps: [step]}], 'extension')).orders).toBe(1);
    // The same number again keeps its scans.
    await says({number, carrier: 'La Poste'});
    expect(stored().scans).toHaveLength(1);
    await says({number: null});
    expect(stored()).toEqual({...bought, updatedAt: step.at});
  });

  it("is kept through a site's reads, until the site gives its own", async () => {
    await says({number, carrier: 'La Poste'});
    const read: Fact = {site: 'shop', id: 'example.com/31', side: 'purchase', timeline: []};
    await saveFacts([{...read, carrier: 'Standard delivery', stage: 'shipped'}]);
    expect(stored()).toMatchObject({carrier: 'La Poste', trackingNumber: number});
    await saveFacts([{...read, carrier: 'Colissimo', trackingNumber: '6A00000000001'}]);
    expect(stored()).toMatchObject({carrier: 'Colissimo', trackingNumber: '6A00000000001'});
    expect(stored().trackingUrl).toBeUndefined();
    expect(stored().numberByYou).toBeUndefined();
  });

  it('refuses a text with no number, and an order it does not know', async () => {
    expect((await says({number: 'soon'})).status).toBe(422);
    expect((await says({key: 'shop:nowhere/1', number})).status).toBe(404);
  });
});

describe('a tracking number that came with no carrier', () => {
  it('gets the carrier its shape tells, whose page is then read', async () => {
    const number = '87000000000000A';
    const page = `https://www.laposte.fr/outils/suivre-vos-envois?code=${number}`;
    const letter: Order = {
      key: 'shop:example.com/1',
      site: 'shop',
      side: 'purchase',
      title: 'A brass record',
      stage: 'shipped',
      trackingNumber: number,
      timeline: [],
    };
    const strange: Order = {...letter, key: 'shop:example.com/2', trackingNumber: '123456789012345678'};
    await writeOrders([letter, strange]);

    const orders = await readOrders();
    expect(orders.find(order => letter.key === order.key)).toMatchObject({carrier: 'La Poste', trackingUrl: page});
    expect(orders.find(order => strange.key === order.key)?.carrier).toBeUndefined();
    expect(await trackPagesToRead()).toContain(page);
  });
});

describe('the parcel of a purchase you sent back', () => {
  const key = 'leboncoin:77';
  const number = '10203040';
  const came: Order = {
    key,
    site: 'leboncoin',
    side: 'purchase',
    title: 'A brass bell',
    stage: 'delivered',
    trackingNumber: '50607080',
    timeline: [],
  };
  const sendBack = (sentWith: string) =>
    postOrders(
      new Request('http://localhost/api/orders', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({key, returned: true, number: sentWith, carrier: 'Mondial Relay', postcode: '75001'}),
      }),
    );
  const stored = () => hashes[ORDERS][key] as Order;
  const isAsked = async () => (await trackPagesToRead()).some(page => page.includes(number));

  it('has its page read and its scans kept on the return, until the seller has it', async () => {
    await writeOrders([came]);
    expect((await sendBack(number)).status).toBe(200);
    expect(await isAsked()).toBe(true);

    const left = {at: '2026-03-06T10:00:00.000Z', label: 'Left a depot'};
    expect((await saveScans([{trackingNumber: number, stage: 'shipped', steps: [left]}], 'extension')).orders).toBe(1);
    expect(stored()).toMatchObject({stage: 'delivered', returned: {stage: 'shipped', scans: [left]}});
    expect(stored().scans).toBeUndefined();
    // Just read: not asked again yet.
    expect(await isAsked()).toBe(false);

    // The same number again keeps its scans; another one starts afresh.
    await sendBack(number);
    expect(stored().returned).toMatchObject({stage: 'shipped', scans: [left]});
    await sendBack('90807060');
    expect(stored().returned?.stage).toBeUndefined();
    expect(stored().returned?.scans).toBeUndefined();
  });

  it('is not read again once the seller has it', async () => {
    const at = '2026-03-08T10:00:00.000Z';
    await writeOrders([came]);
    await sendBack(number);
    await saveScans([{trackingNumber: number, stage: 'delivered', steps: [{at, label: 'Delivered'}]}], 'mail');
    expect(stored().returned?.stage).toBe('delivered');
    expect(stored().returned?.scansRead?.extension).toBeUndefined();
    expect(await isAsked()).toBe(false);
  });
});

describe('a page from a shop no reader knows', () => {
  afterEach(() => {
    process.env.COLISEE_LOCAL = '1';
    delete process.env.OWNER_KEY;
  });

  it('is kept by the live site until scripts/unread-pages.mjs takes it', async () => {
    delete process.env.COLISEE_LOCAL;
    process.env.OWNER_KEY = 'made-up-key';
    const headers = {authorization: 'Bearer made-up-key', 'content-type': 'application/json'};
    const send = async (body: unknown) =>
      (
        await capture(
          new Request('https://colisee.example/api/capture', {method: 'POST', headers, body: JSON.stringify(body)}),
        )
      ).json();
    const waiting = async () =>
      (await asks(new Request('https://colisee.example/api/capture?open=unread', {headers}))).json();
    const thanks = {
      site: 'shop',
      kind: 'page',
      url: 'https://boutique.example/merci',
      status: 200,
      body: '<p>Merci</p>',
    };

    expect(await send(thanks)).toMatchObject({read: 0, kept: true});
    const {page: kept} = await waiting();
    expect(kept).toMatchObject({site: 'shop', url: thanks.url, body: thanks.body});
    await send({unreadTaken: [kept.id]});
    expect(await waiting()).toEqual({page: null});
  });
});
