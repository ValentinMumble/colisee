import {describe, expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import {pointsOf} from './points.ts';

let made = 0;
const bought = (rest: Partial<Order>): Order => ({
  key: `vinted:${++made}`,
  site: 'vinted',
  title: 'A made-up teapot',
  side: 'purchase',
  stage: 'done',
  createdAt: '2026-11-01T09:00:00Z',
  timeline: [],
  ...rest,
});

describe('pointsOf', () => {
  it('counts one point under its spellings, with its carriers, days and latest use', () => {
    const points = pointsOf([
      bought({
        point: {name: 'LOCKER 24/7 RUE DES TILLEULS', address: '12 RUE DES TILLEULS, 35000, RENNES'},
        carrier: 'Mondial Relay',
        createdAt: '2026-10-01T09:00:00Z',
        timeline: [
          {at: '2026-10-01T09:00:00Z', label: 'Paid'},
          {at: '2026-10-04T09:00:00Z', label: 'Delivered'},
        ],
      }),
      bought({
        site: 'leboncoin',
        point: {name: 'Locker 24/7  rue des tilleuls', address: '12 RUE DES TILLEULS, 35000 RENNES'},
        carrier: 'Mondial Relay',
        createdAt: '2026-11-20T09:00:00Z',
      }),
      bought({point: {name: 'LE PETIT BAR', address: '3 PLACE DU MARCHÉ, 35000, RENNES'}, carrier: 'Vinted Go'}),
    ]);
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({
      name: 'Locker 24/7 rue des tilleuls',
      town: 'Rennes',
      parcels: 2,
      carriers: ['Mondial Relay'],
      days: [3],
      lastAt: '2026-11-20T09:00:00Z',
    });
    expect(points[1]).toMatchObject({name: 'Le Petit Bar', parcels: 1, carriers: ['Vinted Go']});
  });

  it('names a point with no name by its street, and leaves out sales and orders with no point', () => {
    const points = pointsOf([
      bought({point: {address: '6 PLACE DES LICES, 35000 RENNES'}, carrier: 'Shop2Shop by Chronopost'}),
      bought({side: 'sale', point: {name: 'A BUYERS POINT', address: '1 RUE HAUTE, 35000 RENNES'}}),
      bought({}),
    ]);
    expect(points).toEqual([
      expect.objectContaining({name: '6 Place Des Lices', town: 'Rennes', parcels: 1, carriers: ['Chronopost']}),
    ]);
  });

  it('puts the point with most parcels first, then the one used last', () => {
    const names = pointsOf([
      bought({point: {name: 'OLD SHOP'}, createdAt: '2026-01-01T09:00:00Z'}),
      bought({point: {name: 'NEW SHOP'}, createdAt: '2026-06-01T09:00:00Z'}),
      bought({point: {name: 'BUSY SHOP'}}),
      bought({point: {name: 'BUSY SHOP'}}),
    ]).map(point => point.name);
    expect(names).toEqual(['Busy Shop', 'New Shop', 'Old Shop']);
  });
});
