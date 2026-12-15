import {afterEach, expect, it, vi} from 'vitest';

// The page's side of `?since=`: which version it sends, and what it shows when the server leaves the list out.
const orders = [{key: 'vinted:1', site: 'vinted', side: 'sale', title: 'A desk lamp', timeline: []}];
const ads = [{key: 'vinted:9', site: 'vinted', title: 'A brass bell', open: true}];
const asked: string[] = [];
const answers: Record<string, unknown>[] = [];

vi.stubGlobal('fetch', async (url: string) => {
  asked.push(url);

  return Response.json(answers.shift());
});
vi.stubGlobal('document', {documentElement: {classList: {add: () => {}, remove: () => {}}}});

const {reloadAds, reloadOrders, setOrders, useData} = await import('./data.ts');
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));

afterEach(() => {
  asked.length = 0;
});

it('keeps the orders on screen when the server leaves them out, with the new read times', async () => {
  answers.push({orders, version: 'v1', readAt: {}}, {version: 'v1', readAt: {vinted: '2026-03-05T09:00:00.000Z'}});
  await reloadOrders();
  const shown = useData().orders;
  const loaded = await reloadOrders();

  expect(asked).toEqual(['/api/orders?since=', '/api/orders?since=v1']);
  expect(useData().orders).toBe(shown);
  expect(shown).toHaveLength(1);
  expect(useData().status.readAt.vinted).toBe('2026-03-05T09:00:00.000Z');
  expect(loaded).toMatchObject({orders: [{key: 'vinted:1'}]});
});

it('asks for them whole on a pull, or once they were changed here', async () => {
  answers.push({orders, version: 'v2'}, {orders, version: 'v3'});
  await reloadOrders(true);
  setOrders([]);
  await reloadOrders();

  expect(asked).toEqual(['/api/orders?since=', '/api/orders?since=']);
  expect(useData().orders).toHaveLength(1);
});

it('keeps the ads the same way', async () => {
  answers.push({ads, version: 'v1'}, {version: 'v1'});
  await reloadAds();
  await reloadAds();

  expect(asked).toEqual(['/api/ads?since=', '/api/ads?since=v1']);
  expect(useData().ads).toHaveLength(1);
});
