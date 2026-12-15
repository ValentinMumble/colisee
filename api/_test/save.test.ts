import {describe, expect, it} from 'vitest';
import {layFacts, planFacts, tiesOf, type Fact, type Order} from '../_lib/orders.js';

// The merge saveFacts runs once it has read the stored orders a page touches (made-up orders throughout).
const save = (stored: Order[], facts: Fact[], known: Record<string, string> = {}) => {
  const orders = new Map(stored.map(order => [order.key, order]));
  const plan = planFacts(facts, new Map([...Object.entries(known), ...tiesOf(facts)]));

  return {orders, plan, ...layFacts(orders, plan)};
};

const lamp: Order = {
  key: 'vinted:1001',
  site: 'vinted',
  title: 'A desk lamp',
  photo: 'https://example.com/lamp.jpg',
  side: 'sale',
  stage: 'shipped',
  createdAt: '2025-03-01T09:00:00.000Z',
  timeline: [{at: '2025-03-02T10:00:00.000Z', label: 'Shipped'}],
};

describe('saving a page over the stored orders', () => {
  it('keeps what the store knew, adds what the page says, and never moves the stage back', () => {
    const {orders, changed, added} = save(
      [lamp],
      [
        {
          site: 'vinted',
          id: '1001',
          stage: 'paid',
          trackingNumber: '1234567890',
          timeline: [{at: '2025-03-04T08:30:00+01:00', label: 'Delivered to the pick-up point'}],
        },
      ],
    );
    const order = orders.get('vinted:1001');

    expect(order).toMatchObject({
      title: 'A desk lamp',
      photo: lamp.photo,
      stage: 'shipped',
      trackingNumber: '1234567890',
    });
    expect(order?.timeline.map(step => step.at)).toEqual(['2025-03-02T10:00:00.000Z', '2025-03-04T07:30:00.000Z']);
    expect([...changed]).toEqual(['vinted:1001']);
    expect(added).toEqual([]);
  });

  it('lets a mail only fill in what the order lacks, while its steps add up and its stage moves on', () => {
    const mail: Fact = {
      site: 'vinted',
      id: '1001',
      fill: true,
      title: 'Lamp',
      photo: 'https://example.com/other.jpg',
      trackingNumber: 'XY123456789FR',
      stage: 'delivered',
      // Shipped: the site gave it already, an hour earlier.
      timeline: [
        {at: '2025-03-02T11:00:00.000Z', label: 'Shipped'},
        {at: '2025-03-04T10:00:00.000Z', label: 'Delivered'},
      ],
    };
    const {orders} = save([lamp], [mail]);

    expect(orders.get('vinted:1001')).toMatchObject({
      title: 'A desk lamp',
      photo: 'https://example.com/lamp.jpg',
      trackingNumber: 'XY123456789FR',
      stage: 'delivered',
      timeline: [
        {at: '2025-03-02T10:00:00.000Z', label: 'Shipped'},
        {at: '2025-03-04T10:00:00.000Z', label: 'Delivered'},
      ],
    });
    expect(orders.get('vinted:1001')).not.toHaveProperty('fill');
  });

  it("moves an order a mail saved under the shop's printed number into its order, once the site's page names it", () => {
    const early: Order = {
      key: 'fnac:5550001',
      site: 'fnac',
      title: 'Lamp',
      price: 2500,
      stage: 'paid',
      timeline: [{at: '2025-03-01T09:00:00.000Z', label: 'Paid'}],
    };
    const page: Fact = {site: 'fnac', id: '0000-aaaa', reference: '5550001', title: 'A desk lamp', stage: 'shipped'};
    const {orders, moved} = save([early], [page]);

    expect(moved).toEqual(['fnac:5550001']);
    expect(orders.has('fnac:5550001')).toBe(false);
    expect(orders.get('fnac:0000-aaaa')).toMatchObject({
      title: 'A desk lamp',
      price: 2500,
      reference: '5550001',
      stage: 'shipped',
      timeline: [{at: '2025-03-01T09:00:00.000Z', label: 'Paid'}],
    });
  });

  it('tells a step once when one page gives only its day, but keeps two depots reached within hours', () => {
    const order: Order = {
      key: 'amazon:1',
      site: 'amazon',
      title: 'A desk lamp',
      timeline: [
        {at: '2025-03-01T00:00:00.000Z', label: 'Paid'},
        {at: '2025-03-02T08:00:00.000Z', label: 'In depot'},
      ],
    };
    const {orders} = save(
      [order],
      [
        {site: 'amazon', id: '1', fill: true, timeline: [{at: '2025-03-01T14:00:00.000Z', label: 'Paid'}]},
        {site: 'amazon', id: '1', timeline: [{at: '2025-03-02T11:00:00.000Z', label: 'In depot'}]},
        // The site's page says seconds apart what a mail told first.
        {site: 'amazon', id: '1', timeline: [{at: '2025-03-02T10:59:57.000Z', label: 'In depot'}]},
      ],
    );

    expect(orders.get('amazon:1')?.timeline.map(step => `${step.at} ${step.label}`)).toEqual([
      '2025-03-01T00:00:00.000Z Paid',
      '2025-03-02T08:00:00.000Z In depot',
      '2025-03-02T11:00:00.000Z In depot',
    ]);
  });

  it('counts an order the store did not have as added', () => {
    const {orders, added} = save([lamp], [{site: 'leboncoin', id: 'abc-42', title: 'A bike pump', side: 'purchase'}]);

    expect(orders.get('leboncoin:abc-42')?.title).toBe('A bike pump');
    expect(added).toEqual(['leboncoin:abc-42']);
  });

  it('moves an order saved under its Vinted number to its conversation once a page ties the two', () => {
    const early: Order = {
      key: 'vinted:order-555',
      site: 'vinted',
      title: '',
      trackingNumber: 'XX0001FR',
      timeline: [{at: '2025-05-02T12:00:00.000Z', label: 'Shipped'}],
    };
    const {orders, plan, changed, added, moved} = save(
      [early],
      [
        {
          site: 'vinted',
          id: '777',
          orderId: '555',
          title: 'A wool scarf',
          timeline: [{at: '2025-05-01T18:00:00.000Z', label: 'Paid'}],
        },
      ],
    );

    expect(plan.keys).toEqual(['vinted:777', 'vinted:order-555']);
    expect(orders.has('vinted:order-555')).toBe(false);
    expect(orders.get('vinted:777')).toMatchObject({
      key: 'vinted:777',
      title: 'A wool scarf',
      trackingNumber: 'XX0001FR',
    });
    expect(orders.get('vinted:777')?.timeline.map(step => step.label)).toEqual(['Paid', 'Shipped']);
    expect(moved).toEqual(['vinted:order-555']);
    expect([...changed]).toEqual(['vinted:777']);
    expect(added).toEqual([]);
  });

  it('files a shipment under its conversation when an earlier page tied them, and under its number until then', () => {
    const shipment: Fact = {site: 'vinted', orderId: '888', trackingNumber: 'YY0002FR'};

    expect(save([], [shipment], {888: '999'}).added).toEqual(['vinted:999']);
    expect(save([], [shipment]).added).toEqual(['vinted:order-888']);
  });

  it('reads nothing from a page whose facts name no order', () => {
    const {plan, changed} = save([lamp], [{site: 'vinted', title: 'No order here'}]);

    expect(plan.keys).toEqual([]);
    expect(changed.size).toBe(0);
  });
});
