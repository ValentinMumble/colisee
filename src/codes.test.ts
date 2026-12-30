import {expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import {codesToShow, isAllFolded} from './codes.ts';

const order = (key: string, more: Partial<Order>): Order => ({
  key,
  site: 'vinted',
  side: 'purchase',
  title: key,
  currency: 'EUR',
  timeline: [],
  ...more,
});

it('shows the codes of parcels waiting for you, then of sales to drop off, and no others', () => {
  const picture = 'data:image/png;base64,AAAA';
  const orders = [
    order('to send', {side: 'sale', stage: 'paid', codePicture: picture}),
    order('sent', {side: 'sale', stage: 'shipped', codePicture: picture}),
    order('waiting', {stage: 'pickup', pickupCode: '123456'}),
    order('to scan', {stage: 'pickup', codePicture: picture}),
    order('no code', {stage: 'pickup'}),
    order('marked done', {stage: 'done', pickupCode: '000000'}),
  ];

  expect(codesToShow(orders).map(({order: {key}, what}) => [key, what])).toEqual([
    ['waiting', 'collect'],
    ['to scan', 'collect'],
    ['to send', 'drop-off'],
  ]);
});

it('stay folded until a new code comes', () => {
  const first = order('first', {stage: 'pickup', pickupCode: '123456'});
  const second = order('second', {stage: 'pickup', pickupCode: '654321'});

  expect(isAllFolded(codesToShow([first]), ['first'])).toBe(true);
  expect(isAllFolded(codesToShow([first, second]), ['first'])).toBe(false);
  expect(isAllFolded(codesToShow([first]), [])).toBe(false);
});
