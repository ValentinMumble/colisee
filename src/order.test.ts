import {describe, expect, it} from 'vitest';
import type {Order} from '../api/_lib/orders.ts';
import {
  daysLeftOf,
  expectedDayOf,
  expectedOf,
  labelOf,
  noteOf,
  ORDER_SORTS,
  shownStage,
  sorted,
  stageLabel,
  stepsOf,
} from './order.ts';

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

  it("names a shop's plan over several days, until its last", () => {
    const plan = {day: '2026-12-22', until: '2026-12-31', estimate: true};
    for (const on of ['2026-12-16', '2026-12-31']) {
      expect(expectedOf(parcel('shipped', plan), on)).toMatch(/^Expected 22 Dec.* to 31 Dec/);
    }
    expect(expectedOf(parcel('shipped', plan), '2027-01-01')).toBeUndefined();
  });

  it('says it before a purchase is sent, not a sale', () => {
    const plan = {day: '2026-12-19', estimate: true};
    expect(expectedOf({...parcel('paid', plan), side: 'purchase'}, '2026-12-16')).toBe('Expected Sat 19 Dec');
    expect(expectedOf({...parcel('paid', plan), side: 'sale'}, '2026-12-16')).toBeUndefined();
  });

  it('says nothing once the day has passed or the parcel has come', () => {
    expect(expectedOf(parcel('shipped', {day: '2026-12-12'}), '2026-12-13')).toBeUndefined();
    expect(expectedOf(parcel('delivered', {day: '2026-12-12'}), '2026-12-11')).toBeUndefined();
  });
});

describe('noteOf', () => {
  const parcel = (stage: Order['stage'], detail: string) =>
    ({
      key: 'shop:1',
      site: 'shop',
      title: 'Made-up item',
      stage,
      timeline: [{at: '2026-12-07T10:00:00Z', label: 'Shipped', detail}],
      scans: [{at: '2026-12-15T10:40:00Z', label: 'Delivered'}],
    }) as Order;

  it("says when a parcel should come, and once it has, its day: not the shop's old plan", () => {
    for (const plan of ['Due 9 Dec', 'Expected 9 Dec to 11 Dec']) {
      expect(noteOf(parcel('shipped', plan))).toBe(plan);
      expect(noteOf(parcel('delivered', plan))).toBe('15 Dec');
    }
  });
});

describe('daysLeftOf', () => {
  const waiting: Order = {
    key: 'shop:1',
    site: 'shop',
    side: 'purchase',
    title: 'Made-up item',
    stage: 'pickup',
    timeline: [],
    scans: [
      {at: '2026-12-29T14:38:00Z', label: 'Ready to collect'},
      {at: '2026-12-29T14:41:00Z', label: 'Ready to collect', detail: 'Collect by 3 Jan'},
    ],
  };

  it('counts the days to the last one to collect it, over the new year', () => {
    expect(daysLeftOf(waiting, '2026-12-31')).toBe('3 days left, until Sun 3 Jan');
    expect(daysLeftOf(waiting, '2027-01-02')).toBe('1 day left, until Sun 3 Jan');
    expect(daysLeftOf(waiting, '2027-01-03')).toBe('Last day today');
    expect(daysLeftOf(waiting, '2027-01-04')).toBe('Last day was Sun 3 Jan');
    expect(noteOf(waiting, '2026-12-31')).toMatch(/^3 days left/);
  });

  it('says nothing with no last day, once collected, or for a sale', () => {
    expect(daysLeftOf({...waiting, scans: waiting.scans?.slice(0, 1)}, '2026-12-31')).toBeUndefined();
    expect(daysLeftOf({...waiting, stage: 'done'}, '2026-12-31')).toBeUndefined();
    expect(daysLeftOf({...waiting, side: 'sale'}, '2026-12-31')).toBeUndefined();
  });
});

describe('a purchase sent back', () => {
  const came: Order = {
    key: 'leboncoin:1',
    site: 'leboncoin',
    side: 'purchase',
    title: 'A brass bell',
    stage: 'delivered',
    timeline: [{at: '2026-03-03T10:00:00Z', label: 'Received'}],
  };
  const returned = {at: '2026-03-06T10:00:00Z', trackingNumber: '10203040'};

  it('stands where the return parcel is, not where the first one ended', () => {
    const sent: Order = {...came, returned};
    expect([shownStage(sent), stageLabel(sent), noteOf(sent)]).toEqual(['shipped', 'On its way back', '6 Mar']);

    const scans = [
      {at: '2026-03-05T10:00:00Z', label: 'Dropped off by the sender'},
      {at: '2026-03-08T10:00:00Z', label: 'Delivered'},
    ];
    const back: Order = {...came, returned: {...returned, stage: 'delivered', scans}};
    expect([shownStage(back), stageLabel(back), noteOf(back)]).toEqual(['delivered', 'Back with the seller', '8 Mar']);
    expect(stepsOf(back).map(step => step.label)).toEqual([
      'Received',
      'Sent back',
      'Dropped off by the sender',
      'Delivered',
    ]);
  });

  it('keeps its own stage with no return number, and once refunded', () => {
    const plain: Order = {...came, returned: {at: returned.at}};
    expect([shownStage(plain), stageLabel(plain)]).toEqual(['delivered', 'Sent back']);
    const refunded: Order = {...came, stage: 'cancelled', returned};
    expect([shownStage(refunded), stageLabel(refunded)]).toEqual(['cancelled', 'Refunded']);
  });
});

describe('sorted', () => {
  const made = (key: string, stage: Order['stage'], createdAt: string, rest: Partial<Order> = {}) =>
    ({key, site: 'vinted', title: key, stage, createdAt, timeline: [], ...rest}) as Order;
  const expected = (from: string, at = '2026-12-08T10:00:00Z') => ({
    timeline: [{at, label: 'On its way', detail: `Expected ${from} to 20 Dec`}],
  });
  const orders = [
    made('sent', 'paid', '2026-12-09T10:00:00Z'),
    made('later', 'shipped', '2026-12-08T10:00:00Z', expected('16 Dec')),
    made('no day', 'shipped', '2026-12-07T10:00:00Z'),
    made('planned', 'shipped', '2026-12-06T10:00:00Z', {expected: {day: '2026-12-12'}}),
    made('sooner', 'shipped', '2026-12-05T10:00:00Z', expected('14 Dec')),
    made('done', 'done', '2026-12-04T10:00:00Z'),
  ];

  it("reads a parcel's first expected day, from its carrier's plan or the site's note", () => {
    expect(expectedDayOf(orders[1])).toBe('2026-12-16');
    expect(expectedDayOf(orders[3])).toBe('2026-12-12');
    expect(
      expectedDayOf(made('late', 'shipped', '2026-12-28T10:00:00Z', expected('2 Jan', '2026-12-28T10:00:00Z'))),
    ).toBe('2027-01-02');
    expect(expectedDayOf(orders[5])).toBeUndefined();
  });

  it('puts parcels on their way soonest expected first, the others where newest puts them', () => {
    expect(sorted(orders, 'newest').map(order => order.key)).toEqual([
      'sent',
      'planned',
      'sooner',
      'later',
      'no day',
      'done',
    ]);
  });

  it('keeps orders placed at the same time in one order, however the server sends them', () => {
    const basket = ['one', 'two', 'three'].map(key => made(key, 'paid', '2026-12-10T09:00:00Z'));
    for (const {id} of ORDER_SORTS) {
      expect(sorted([...basket].reverse(), id)).toEqual(sorted(basket, id));
    }
  });
});
