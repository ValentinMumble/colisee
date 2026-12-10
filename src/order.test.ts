import {describe, expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import {labelOf} from './order.ts';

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
