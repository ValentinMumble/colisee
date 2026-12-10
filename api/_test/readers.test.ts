// The readers against small made-up pages, shaped like the sites' own (no real orders, names or numbers): a site that
// changes its pages breaks one of these first, before a push.
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {readCarrier} from '../_lib/carriers.js';
import {readCapture} from '../_lib/orders.js';

describe('Vinted', () => {
  it('reads an order conversation: its steps in English, where it stands, the day to send by', () => {
    const [fact] = readCapture({
      site: 'vinted',
      url: 'https://api.vinted.fr/messaging/main/conversations/00000000-0000-4000-8000-000000000001',
      body: {
        id: '00000000-0000-4000-8000-000000000001',
        conversation_type: 'order',
        created_at: '2026-12-01T10:00:00+01:00',
        data: {order_id: 123},
        opposite_users: [{data: {login_name: 'buyer_one'}}],
        messages: [
          {
            created_at: '2026-12-01T10:00:00+01:00',
            data: {entity_type: 'status_message', event_group: 'sale', event_type: 'success', entity: {title: 'Vendu'}},
          },
          {
            created_at: '2026-12-01T10:05:00+01:00',
            data: {
              entity_type: 'action_message',
              event_group: 'shipment',
              event_type: 'label_success',
              entity: {title: 'Ton étiquette est prête', subtitle: 'Envoie le colis avant le 5 déc.'},
            },
          },
        ],
      },
    });

    expect(fact).toMatchObject({site: 'vinted', orderId: 123, person: 'buyer_one', stage: 'paid'});
    expect(fact.timeline?.map(step => step.label)).toEqual(['Paid', 'Shipping label ready']);
    expect(fact.timeline?.[1].detail).toBe('Send by 5 Dec');
  });

  it('reads a shipment: its carrier and the pick-up point', () => {
    const [fact] = readCapture({
      site: 'vinted',
      url: 'https://core.vinted.fr/api/v2/escrow_orders/123/shipment',
      body: {
        carrier: {name: 'Vinted Go'},
        pickup_point_name: 'Relais Fleurs',
        pickup_point_address: '3 avenue X, Lyon',
      },
    });

    expect(fact).toMatchObject({
      orderId: '123',
      carrier: 'Vinted Go',
      point: {name: 'Relais Fleurs', address: '3 avenue X, Lyon'},
    });
  });

  it('reads nothing from a conversation that is no order', () => {
    expect(
      readCapture({site: 'vinted', url: 'https://api.vinted.fr/messaging/main/conversations/x', body: {}}),
    ).toEqual([]);
  });
});

describe('Leboncoin', () => {
  const transaction = (seller: boolean) =>
    readCapture({
      site: 'leboncoin',
      url: 'https://api.leboncoin.fr/api/consumergoods/proxy/v2/pages/transactions/987',
      body: {
        id: 987,
        is_seller: seller,
        delivery_method: 'mondial_relay',
        delivery_method_label: 'Mondial Relay',
        updated_at: '2026-12-02T09:00:00Z',
        item: {id: 555, title: 'Lampe de bureau', prices: {total: 2500}},
        partner: {id: 'p1', name: 'Camille'},
        mondial_relay: {
          label_information: {
            reference: '12345678',
            tracking_url: 'https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=12345678',
            voucher_url: 'https://example.com/voucher.pdf',
          },
          pickup_name: 'Tabac du Centre',
          pickup_address: {street: '1 rue de la Paix', zipcode: '75002', city: 'Paris', country_isocode: 'FR'},
          pickup_coordinates: {latitude: 48.87, longitude: 2.33},
          pickup_opening_schedule: [
            {days: 'Mar. - Ven.', hours: '10:00 à 12:30 et 14:00 à 18:00'},
            {days: 'Sam.', hours: '09:00 à 12:00'},
          ],
        },
      },
    })[0];

  it('reads a purchase: the item, the parcel and where to collect it', () => {
    expect(transaction(false)).toMatchObject({
      id: '987',
      side: 'purchase',
      title: 'Lampe de bureau',
      price: 2500,
      person: 'Camille',
      carrier: 'Mondial Relay',
      trackingNumber: '12345678',
      point: {
        name: 'Tabac du Centre',
        address: '1 rue de la Paix, 75002 Paris',
        lat: 48.87,
        lng: 2.33,
        hours: ['Tue–Fri 10:00–12:30, 14:00–18:00', 'Sat 09:00–12:00'],
      },
    });
    expect(transaction(false).labelUrl).toBeUndefined();
  });

  it('gives a sale its shipping label', () => {
    expect(transaction(true)).toMatchObject({side: 'sale', labelUrl: 'https://example.com/voucher.pdf'});
  });
});

describe('Fnac', () => {
  it('reads an order: its articles, total, carrier, and where its least advanced parcel stands', () => {
    const parcel = (status: string, label: string) => ({
      status,
      shippingMethod: 'COLISSIMO_FRANCE',
      effectiveShippingDate: '2026-12-02T08:00:00Z',
      deliveryDate: 'DELIVERED' === status ? '2026-12-04T15:00:00Z' : null,
      articles: [{label, largePictureUrl: 'https://example.com/a.jpg'}],
    });
    const [fact] = readCapture({
      site: 'fnac',
      url: 'https://secure.fnac.com/customercareapi/fr-fr/accounts/0000/orders?page=1',
      body: {
        items: [
          {
            reference: 'ABC123',
            orderDate: '2026-12-01T10:00:00Z',
            status: 'SHIPPED',
            amounts: {orderTotal: 54.98},
            parcels: [parcel('DELIVERED', 'Un album --  Un groupe'), parcel('SHIPPED', 'Une souris -- ')],
          },
        ],
      },
    });

    expect(fact).toMatchObject({
      site: 'fnac',
      side: 'purchase',
      id: 'ABC123',
      title: 'Un album, Un groupe + 1 more',
      price: 5498,
      carrier: 'Colissimo',
      person: 'Fnac',
      photo: 'https://example.com/a.jpg',
    });
    // Its stage depends on today's date (a shop's old order counts as done), so its steps are checked instead.
    expect(fact.timeline?.map(step => step.label)).toEqual(['Paid', 'Shipped']);
  });
});

describe('Carriers', () => {
  it('reads La Poste: each scan in English, by time, and where the parcel stands', () => {
    const [scans] = readCarrier('https://www.laposte.fr/ssu/sun/back/suivi-unifie/6C00000000001?lang=fr', [
      {
        shipment: {
          idShip: '6C00000000001',
          event: [
            {code: 'DI1', label: 'Votre colis est livré', date: '2026-12-09T12:00:00+01:00'},
            {code: 'PC1', label: 'Votre colis est pris en charge', date: '2026-12-07T10:00:00+01:00'},
            {code: 'XX9', label: 'Un événement inconnu', date: '2026-12-08T10:00:00+01:00'},
          ],
        },
      },
    ]);

    expect(scans.trackingNumber).toBe('6C00000000001');
    expect(scans.stage).toBe('delivered');
    expect(scans.steps).toEqual([
      {at: '2026-12-07T09:00:00.000Z', label: 'Picked up by La Poste'},
      {at: '2026-12-08T09:00:00.000Z', label: 'Un événement inconnu'},
      {at: '2026-12-09T11:00:00.000Z', label: 'Delivered'},
    ]);
  });
});

describe('Vercel', () => {
  it('keeps to the Hobby plan: 12 functions at most (each .ts under api/, outside folders starting with _)', () => {
    const root = join(import.meta.dirname, '..');
    const count = (folder: string): number =>
      readdirSync(folder, {withFileTypes: true}).reduce(
        (sum, entry) =>
          sum +
          (entry.isDirectory()
            ? entry.name.startsWith('_')
              ? 0
              : count(join(folder, entry.name))
            : entry.name.endsWith('.ts')
              ? 1
              : 0),
        0,
      );

    expect(count(root)).toBeLessThanOrEqual(12);
  });
});
