import {describe, expect, it} from 'vitest';
import type {Order, Step} from '../api/_lib/orders.ts';
import {daysText, deliveryOf, typical} from './delivery.ts';

const made = (timeline: Step[], rest: Partial<Order> = {}): Order => ({
  key: 'vinted:1',
  site: 'vinted',
  title: 'A made-up lamp',
  side: 'sale',
  stage: 'done',
  createdAt: '2026-11-01T09:00:00Z',
  timeline,
  ...rest,
});

describe('deliveryOf', () => {
  it('counts from payment to the pick-up point, with the time to send and the time on the road', () => {
    const delivery = deliveryOf(
      made(
        [
          {at: '2026-11-01T10:00:00Z', label: 'Paid'},
          {at: '2026-11-02T10:00:00Z', label: 'Sent'},
          {at: '2026-11-05T22:00:00Z', label: 'At the pick-up point'},
          {at: '2026-11-07T10:00:00Z', label: 'Delivered'},
        ],
        {carrier: 'Colissimo (LaPoste)'},
      ),
    );
    expect(delivery).toMatchObject({days: 4.5, sending: 1, onTheRoad: 3.5, carrier: 'Colissimo'});
  });

  it("takes the carrier's scans too, and the day the order was placed when no step says paid", () => {
    const delivery = deliveryOf(
      made([{at: '2026-11-03T09:00:00Z', label: 'Shipped'}], {
        scans: [{at: '2026-11-04T09:00:00Z', label: 'Delivered', from: 'extension'}],
      }),
    );
    expect(delivery).toMatchObject({days: 3, sending: 2, onTheRoad: 1});
    const relay = deliveryOf(
      made([{at: '2026-11-03T09:00:00Z', label: 'Delivered'}], {carrier: 'Shop2Shop by Chronopost'}),
    );
    expect(relay?.carrier).toBe('Chronopost');
  });

  it('leaves out an order not come yet, and a shop marking it delivered months later', () => {
    expect(deliveryOf(made([{at: '2026-11-02T10:00:00Z', label: 'Sent'}]))).toBeUndefined();
    expect(deliveryOf(made([{at: '2027-02-01T10:00:00Z', label: 'Delivered'}]))).toBeUndefined();
  });
});

describe('typical', () => {
  it('is the middle value, or halfway between the two in the middle', () => {
    expect(typical([9, 1, 5])).toBe(5);
    expect(typical([1, 2, 4, 30])).toBe(3);
    expect(typical([])).toBeUndefined();
  });

  it('writes days to one decimal', () => {
    expect(daysText(6.54)).toBe('6.5 days');
    expect(daysText(1.02)).toBe('1 day');
  });
});
