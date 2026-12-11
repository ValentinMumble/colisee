import {describe, expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import {expectedOf, labelOf} from './order.ts';

const sale = (labelUrl: string, stage: Order['stage'] = 'paid'): Order => ({
  key: 'vinted:900',
  site: 'vinted',
  title: 'A desk lamp',
  side: 'sale',
  stage,
  timeline: [],
  labelUrl,
});

describe("a sale's shipping label", () => {
  const signed = 'https://labels.example.com/abc.pdf?X-Amz-Date=20251202T100000Z&X-Amz-Expires=604800';

  it('shows a signed link for its 7 days, then no more', () => {
    expect(labelOf(sale(signed), Date.parse('2025-12-09T09:59:00Z'))).toBe(signed);
    expect(labelOf(sale(signed), Date.parse('2025-12-09T10:01:00Z'))).toBeUndefined();
  });

  it("shows a link with no end (Leboncoin's) while the sale waits to be sent, and no label once it is", () => {
    const voucher = 'https://www.example.com/voucher/42.pdf';

    expect(labelOf(sale(voucher), Date.parse('2030-01-01T00:00:00Z'))).toBe(voucher);
    expect(labelOf(sale(voucher, 'shipped'))).toBeUndefined();
  });
});

describe('expectedOf', () => {
  const parcel = (stage: Order['stage'], expected: Order['expected']) =>
    ({key: 'shop:1', site: 'shop', title: 'Made-up item', timeline: [], stage, expected}) as Order;

  it("names the carrier's planned day and window while the parcel is on its way", () => {
    const planned = {day: '2026-12-12', from: '10:00', to: '14:00'};
    expect(expectedOf(parcel('shipped', planned), '2026-12-11')).toBe('Expected Sat 12 Dec, 10:00 to 14:00');
    expect(expectedOf(parcel('shipped', {day: '2026-12-12'}), '2026-12-12')).toBe('Expected Sat 12 Dec');
  });

  it('says nothing once the day has passed or the parcel has come', () => {
    expect(expectedOf(parcel('shipped', {day: '2026-12-12'}), '2026-12-13')).toBeUndefined();
    expect(expectedOf(parcel('delivered', {day: '2026-12-12'}), '2026-12-11')).toBeUndefined();
  });
});
