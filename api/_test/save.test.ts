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
