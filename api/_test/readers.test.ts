// The readers against small made-up pages, shaped like the sites' own (no real orders, names or numbers): a site that
// changes its pages breaks one of these first, before a push.
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {readCarrier} from '../_lib/carriers.js';
import {mergeFacts, readCapture} from '../_lib/orders.js';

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

describe('Materiel.net', () => {
  const rows = `<div class="historic"><div class="historic__head"><div class="historic-table">
    <div class="historic-cell historic-cell--ref">Nº 0000000000001X</div>
    <div class="historic-cell historic-cell--seller d-none d-xl-table-cell">Materiel.Net<span class="d-xl-none">Vendue par :</span></div>
    <div class="historic-cell historic-cell--price">1 234€ TTC<sup>90</sup></div>
    <div class="historic-cell historic-cell--date">25/11/2025</div>
    <div class="historic-cell historic-cell--track historic-cell--track-deliver">Expédiée<div class="tracking"> </div></div>
    <div class="historic-cell historic-cell--details"><a href="/Orders/PartialCompletedOrderContent?orderId=C000000001&amp;orderDate=11%2F25%2F2025%2012%3A14%3A24&amp;orderType=Web">Détails</a></div>
  </div></div><div class="historic__body collapse"></div></div>`;
  const details = `<div class="order"><div class="order__body"><div class="order-table">
    <div class="order-cell order-cell--pic"><img class="img-fluid" src="https://media.example.com/r80/products/A1.jpg"><span>Produit retourné</span></div>
    <div class="order-cell order-cell--designation"><a href="/p/1">Un écran 27 pouces - Occasion</a></div>
    <div class="order-cell order-cell--price">1 225€<sup>95</sup></div>
  </div></div><div class="order__foot"><div class="order-table order-table--total">
    <div class="order-cell">Total de la commande</div><div class="order-cell order-cell--total">1 234€<sup>90</sup></div>
  </div></div></div>`;

  it('reads a row: its number stands in for a title until the details name the item', () => {
    const [row] = readCapture({
      site: 'materielnet',
      url: 'https://secure.materiel.net/Orders/PartialCompletedOrdersHeader',
      body: rows,
    });
    expect(row).toMatchObject({
      site: 'materielnet',
      id: 'C000000001',
      untitled: 'Order 0000000000001X',
      price: 123490,
      person: 'Materiel.Net',
      createdAt: '2025-11-25T12:14:24',
    });
    const [order] = mergeFacts([row]);
    expect(order.title).toBe('Order 0000000000001X');
  });

  it('reads the details: the item, its picture at 300px, and a return that cancels it; a row read again keeps the name', () => {
    const url =
      'https://secure.materiel.net/Orders/PartialCompletedOrderContent?orderId=C000000001&orderDate=11%2F25%2F2025%2012%3A14%3A24&orderType=Web';
    const [detail] = readCapture({site: 'materielnet', url, body: details});
    expect(detail).toMatchObject({
      id: 'C000000001',
      title: 'Un écran 27 pouces - Occasion',
      photo: 'https://media.example.com/r300/products/A1.jpg',
      price: 123490,
      stage: 'cancelled',
    });
    const row = readCapture({site: 'materielnet', url: 'https://secure.materiel.net/Account', body: rows});
    const [order] = mergeFacts([...row, detail, ...row]);
    expect(order).toMatchObject({title: 'Un écran 27 pouces - Occasion', stage: 'cancelled'});
  });
});

describe('PrestaShop', () => {
  it('reads order cards: the items from their pictures, the ones not pictured, and the tracking link', () => {
    const card = (reference: string, id: number, pictures: string, extra = '') =>
      `<div class="c-history__item"><span class="u-txt-sm">Référence commande</span> <span class="u-font-weight-bold">${reference}</span>
        <span class="u-txt-sm">Date</span> <span class="u-font-weight-bold">18/04/2025</span>
        <span class="u-txt-sm">Montant total</span> <span class="u-font-weight-bold">143,70&nbsp;€</span>
        <span class="c-history__data-status u-font-weight-bold">Expédiée</span>
        ${pictures}
        <a class="u-mt-2" href="https://shop.example/index.php?controller=order-detail&amp;id_order=${id}" data-link-action="view-order-details">Détails</a>
        ${extra}</div>`;
    const picture = (name: string, more = '') =>
      `<div class="c-history__img"><a href="#"><img class="u-img-fluid" src="https://shop.example/${name}.jpg" alt="${name} (Coloris : noir)">${more}</a></div>`;
    const page = `<script>var prestashop = {};</script><div class="c-history">
      ${card('AAAAAAAAA', 1, picture('Un pneu') + picture('Une chambre', '<div class="c-history__img--watermark"> +2 </div>'), '<a class="c-btn--underline" href="https://carrier.example/traces_12345678901234">Suivre la commande</a>')}
      ${card('BBBBBBBBB', 2, picture('Un cuissard'))}
      </div><footer><img src="https://shop.example/logo.png" alt="Logo"></footer>`;
    const facts = readCapture({site: 'materielvelo', url: 'https://shop.example/historique-des-commandes', body: page});
    expect(facts.map(fact => [fact.id, fact.title, fact.price])).toEqual([
      ['1', 'Un pneu + 3 more', 14370],
      ['2', 'Un cuissard', 14370],
    ]);
    expect(facts[0]).toMatchObject({
      photo: 'https://shop.example/Un pneu.jpg',
      createdAt: '2025-04-18',
      trackingNumber: '12345678901234',
      trackingUrl: 'https://carrier.example/traces_12345678901234',
    });
  });

  it('reads the list of your orders: reference, date, total and status, linked to each order page', () => {
    const page = `<script>var prestashop = {};</script><table><thead><tr><th>Référence</th><th>Date</th></tr></thead><tbody>
      <tr><th scope="row">ABCDEFGHI</th><td>03/11/2025</td><td class="text-xs-right">49,90 €</td><td>Carte bancaire</td>
        <td><span class="label label-pill bright" style="background-color:#32CD32">Livré</span></td>
        <td class="order-actions"><a href="https://shop.example/index.php?controller=order-detail&amp;id_order=42" data-link-action="view-order-details">Détails</a></td></tr>
    </tbody></table>`;
    const [fact] = readCapture({
      site: 'materielvelo',
      url: 'https://www.materiel-velo.com/historique-des-commandes',
      body: page,
    });
    expect(fact).toMatchObject({
      site: 'materielvelo',
      id: '42',
      untitled: 'Order ABCDEFGHI',
      price: 4990,
      createdAt: '2025-11-03',
      url: 'https://shop.example/index.php?controller=order-detail&id_order=42',
    });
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
    expect(scans.page).toBe('https://www.laposte.fr/outils/suivre-vos-envois?code=6C00000000001');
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
