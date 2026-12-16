// The readers against small made-up pages, shaped like the sites' own (no real orders, names or numbers): a site that
// changes its pages breaks one of these first, before a push.
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {applyFact, mergeFacts, type Site} from '../_lib/orders.js';
import {readPage} from '../_lib/readers.js';
import {stageOf} from '../_lib/shops.js';

// The made-up pages go through the readers' table, as api/capture.ts sends a copied page.
const readCapture = (page: {site: Site; url: string; body: unknown}) => readPage(page).facts;
const readCarrier = (url: string, body: unknown) => readPage({site: 'carrier', url, body}).scans;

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

  it('ties a shipping label to its sale through the shipment, whichever page comes first', () => {
    const label = 'https://labels.example.com/abc.pdf?X-Amz-Date=20251202T100000Z&X-Amz-Expires=604800';
    const conversation = {
      site: 'vinted' as const,
      id: '900',
      orderId: '123',
      title: 'A desk lamp',
      side: 'sale' as const,
    };
    const [shipment] = readCapture({
      site: 'vinted',
      url: 'https://core.vinted.fr/api/v2/escrow_orders/123/shipment',
      body: {id: 4567, status: 230, sender_id: 1, carrier: {name: 'Mondial Relay'}},
    });
    const [labelFact] = readCapture({
      site: 'vinted',
      url: 'https://core.vinted.fr/api/v2/shipments/4567/label_url',
      body: {label_url: label, code: 0},
    });

    expect(shipment).toMatchObject({orderId: '123', shipmentId: '4567'});
    expect(labelFact).toEqual({site: 'vinted', shipmentId: '4567', labelUrl: label});
    for (const facts of [
      [conversation, shipment, labelFact],
      [conversation, labelFact, shipment],
    ]) {
      const [order] = mergeFacts(facts);
      expect(order).toMatchObject({key: 'vinted:900', labelUrl: label, carrier: 'Mondial Relay'});
      expect(order).not.toHaveProperty('shipmentId');
    }
    // A label whose shipment was never read stays out: it names no order.
    expect(mergeFacts([labelFact])).toEqual([]);
  });

  it('reads nothing from a conversation that is no order', () => {
    expect(
      readCapture({site: 'vinted', url: 'https://api.vinted.fr/messaging/main/conversations/x', body: {}}),
    ).toEqual([]);
  });
});

describe('Vinted tracking window', () => {
  it('reads a parcel on its way to you as on its way, not delivered', () => {
    const [fact] = readCapture({
      site: 'vinted',
      url: 'https://www.vinted.fr/api/v2/transactions/1000000001/shipment/journey_summary',
      body: {
        journey_summary: {
          status: 'in_delivery',
          details: [
            {
              timestamp: '2026-12-11T05:55:13+01:00',
              message: 'Ton colis est en cours de livraison',
              status: 'in_delivery',
            },
            {
              timestamp: '2026-12-11T01:07:39+01:00',
              message: 'Ton colis vient d’arriver au centre de tri',
              status: 'in_depot',
            },
            {timestamp: '2026-12-12T09:00:00+01:00', message: 'Problème de livraison', status: 'delivery_failed'},
          ],
        },
      },
    });

    expect(fact.stage).toBe('shipped');
    expect(fact.timeline?.map(step => step.label)).not.toContain('Delivered');
    expect(fact.timeline?.[0]).toEqual({at: '2026-12-11T04:55:13.000Z', label: 'Out for delivery'});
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

  it('reads a parcel with its delivery person as on its way, not delivered', () => {
    const [fact] = readCapture({
      site: 'leboncoin',
      url: 'https://api.leboncoin.fr/api/consumergoods/proxy/v2/pages/transactions/988',
      body: {
        id: 988,
        is_seller: true,
        item: {id: 556, title: 'Lampe de bureau'},
        parcel: {
          last_event_status: 'managed_by_delivery_person',
          last_event_occurred_at: '2026-12-11T08:12:49.000000000Z',
        },
      },
    });

    expect(fact).toMatchObject({
      stage: 'shipped',
      timeline: [{at: '2026-12-11T08:12:49.000Z', label: 'Out for delivery'}],
    });
  });

  it('reads a parcel waiting to be sent as paid, with no step for its "unexpected" status', () => {
    const [fact] = readCapture({
      site: 'leboncoin',
      url: 'https://api.leboncoin.fr/api/consumergoods/proxy/v2/pages/transactions/989',
      body: {
        id: 989,
        is_seller: false,
        item: {id: 557, title: 'Enceinte'},
        step: {label: "Attente d'envoi du colis", status: 'waiting'},
        parcel: {last_event_status: 'unexpected', last_event_occurred_at: '2026-12-11T08:12:49.000000000Z'},
      },
    });

    expect(fact.stage).toBe('paid');
    expect(fact.timeline).toBeUndefined();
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
            userReference: 'XYZ9',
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
      reference: 'XYZ9',
      title: 'Un album, Un groupe + 1 more',
      price: 5498,
      carrier: 'Colissimo',
      person: 'Fnac',
      photo: 'https://example.com/a.jpg',
    });
    // Its stage depends on today's date (a shop's old order counts as done), so its steps are checked instead. Fnac's
    // times are Paris's, in spite of their "Z": one hour ahead of UTC in winter.
    expect(fact.createdAt).toBe('2026-12-01T09:00:00.000Z');
    expect(fact.timeline).toEqual([
      {at: '2026-12-01T09:00:00.000Z', label: 'Paid'},
      {at: '2026-12-02T07:00:00.000Z', label: 'Shipped'},
    ]);
  });

  it('reads when its parcels should come: one day, or from the first to the last', () => {
    const parcel = (status: string, first: string | null, last = first) => ({
      status,
      theoreticalDeliveryDateMin: first,
      theoreticalDeliveryDateMax: last,
      theoreticalDeliveryDateExpired: false,
      articles: [{label: 'Un livre'}],
    });
    const planOf = (...parcels: ReturnType<typeof parcel>[]) =>
      readCapture({
        site: 'fnac',
        url: 'https://secure.fnac.com/customercareapi/fr-fr/accounts/0000/orders?page=1',
        body: {items: [{reference: 'ABC125', orderDate: '2026-12-16T10:00:00Z', parcels}]},
      })[0].expected;

    expect(planOf(parcel('ORDERED', '2026-12-19T20:30:00Z'))).toEqual({day: '2026-12-19', estimate: true});
    const plan = {day: '2026-12-22', until: '2026-12-31', estimate: true};
    expect(planOf(parcel('TO_SEND', '2026-12-22T00:00:00Z', '2026-12-31T00:00:00Z'))).toEqual(plan);
    expect(
      planOf(
        parcel('DELIVERED', '2026-12-18T00:00:00Z'),
        parcel('SHIPPED', '2026-12-22T00:00:00Z'),
        parcel('TO_SEND', '2026-12-31T00:00:00Z'),
      ),
    ).toEqual(plan);
    expect(planOf(parcel('DELIVERED', '2026-12-18T00:00:00Z'))).toBeUndefined();
    expect(planOf(parcel('ORDERED', null))).toBeUndefined();
  });

  it("gives an estimate, which never replaces the carrier's own plan", () => {
    const order = applyFact(undefined, 'fnac:1', {site: 'fnac', id: '1', title: 'Made-up item'});
    const estimated = applyFact(order, 'fnac:1', {
      site: 'fnac',
      id: '1',
      expected: {day: '2026-12-19', estimate: true},
    });
    const moved = {day: '2026-12-21', estimate: true};

    expect(applyFact(estimated, 'fnac:1', {site: 'fnac', id: '1', expected: moved}).expected).toEqual(moved);
    const planned = {...estimated, expected: {day: '2026-12-18'}};
    expect(applyFact(planned, 'fnac:1', {site: 'fnac', id: '1', expected: moved}).expected).toEqual({
      day: '2026-12-18',
    });
  });

  it("reads its summer times as Paris's too, two hours ahead of UTC", () => {
    const [fact] = readCapture({
      site: 'fnac',
      url: 'https://secure.fnac.com/customercareapi/fr-fr/accounts/0000/orders?page=1',
      body: {
        items: [
          {
            reference: 'ABC124',
            orderDate: '2026-07-01T10:00:00Z',
            parcels: [
              {
                status: 'DELIVERED',
                effectiveShippingDate: '2026-07-02T08:00:00Z',
                deliveryDate: '2026-07-04T15:00:00Z',
                articles: [{label: 'Un livre'}],
              },
            ],
          },
        ],
      },
    });

    expect(fact.timeline?.map(step => step.at)).toEqual([
      '2026-07-01T08:00:00.000Z',
      '2026-07-02T06:00:00.000Z',
      '2026-07-04T13:00:00.000Z',
    ]);
    expect(fact.updatedAt).toBe('2026-07-04T13:00:00.000Z');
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
      createdAt: '2025-11-25T11:14:24.000Z',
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
    expect(facts.map(fact => [fact.id, fact.reference, fact.title, fact.price])).toEqual([
      ['1', 'AAAAAAAAA', 'Un pneu + 3 more', 14370],
      ['2', 'BBBBBBBBB', 'Un cuissard', 14370],
    ]);
    expect(facts[0]).toMatchObject({
      photo: 'https://shop.example/Un pneu.jpg',
      createdAt: '2025-04-18',
      trackingNumber: '12345678901234',
      trackingUrl: 'https://carrier.example/traces_12345678901234',
    });
  });

  it('reads an order page whose item rows sit straight in the table, with no tbody', () => {
    const page = (reference: string) => `<script>var prestashop = {};</script>
      <div id="order-infos"><strong>Commande n°${reference} du 12/11/2026</strong></div>
      <table id="order-products" class="table"><thead><tr><th>Produit</th><th>Quantité</th></tr></thead>
      <tr><td><strong><a href="https://shop.example/p/1">Une batterie</a></strong><br/>Référence: X</td><td>2</td></tr>
      <tfoot><tr class="line-total"><td colspan="3">Total</td><td>40,88 €</td></tr></tfoot></table>`;
    const url = 'https://shop.example/fr/index.php?controller=order-detail&id_order=7';
    const [fact] = readCapture({site: 'helidigital', url, body: page('QWERTYUIO')});
    expect(fact).toMatchObject({
      id: '7',
      reference: 'QWERTYUIO',
      title: 'Une batterie',
      price: 4088,
      createdAt: '2026-11-12',
    });
    // An older order has no reference: "Commande n° du 12/11/2026".
    const [older] = readCapture({site: 'helidigital', url, body: page('')});
    expect(older).toMatchObject({id: '7', createdAt: '2026-11-12'});
    expect(older.reference).toBeUndefined();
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
      reference: 'ABCDEFGHI',
      untitled: 'Order ABCDEFGHI',
      price: 4990,
      createdAt: '2025-11-03',
      url: 'https://shop.example/index.php?controller=order-detail&id_order=42',
    });
  });
});

describe('Alltricks', () => {
  it('reads a year of orders: number, day, status, tracking link and total', () => {
    const order = (number: string, status: string, parcel: string, price: string) =>
      `<tbody class="table--seller-orders__card " id="order-id-1"><tr data-reference="${number}A" data-price="${price}">
        <td><div class="hidden-xs"><a class="link" href="/mon-compte/details-commandes/${number}"><span class="label">${number}</span></a></div>
        <span class="date"> <span class="hidden-xs"> 03/03/2025 </span> </span></td>
        <td><span class="status"><span class="hidden-sm"><strong class="title">Statut</strong> <strong>${status}</strong>
        <div><span class="sage-status table--seller-orders__title_mobile">${parcel}</span></div></span></span></td>
        <td><span class="tracking"><a class="link" href="https://track.example/page?ID=X&amp;K=1"><span>Suivi colis #1</span></a></span></td>
        </tr></tbody>`;
    const page = `<table class="table--seller-orders">${order('AAA1', 'Validée', 'Votre colis a été livré le 05/03/2025', '19.28')}${order('AAA2', 'Annulée', '', '39.98')}</table>`;
    const facts = readCapture({
      site: 'alltricks',
      url: 'https://www.alltricks.fr/mon-compte/mes-commandes/2025',
      body: page,
    });
    expect(facts.map(fact => [fact.id, fact.untitled, fact.price, fact.stage])).toEqual([
      ['AAA1', 'Order AAA1', 1928, 'done'],
      ['AAA2', 'Order AAA2', 3998, 'cancelled'],
    ]);
    expect(facts[0]).toMatchObject({
      createdAt: '2025-03-03',
      updatedAt: '2025-03-05',
      trackingUrl: 'https://track.example/page?ID=X&K=1',
      url: 'https://www.alltricks.fr/mon-compte/details-commandes/AAA1',
    });
  });

  it('reads an order page: items, picture and carrier', () => {
    const item = (name: string) =>
      `<tr class="box-tunnel__tr" style="1"><td class="picture"><div><a href="/s/1"><img alt="" src="https://img.example/${name}.jpg"></a></div></td>
        <td class="designation text-left-mobile"><a class="visible-xs" href="/s/1">${name}</a><p class="hidden-xs">${name}</p></td></tr>`;
    const page = `Statut de la commande : <strong>Validée</strong> Mode de livraison : <strong> Chronopost </strong>
      <table><tbody>${item('Une chaîne')}${item('Un pneu')}</tbody></table>`;
    const [fact] = readCapture({
      site: 'alltricks',
      url: 'https://www.alltricks.fr/mon-compte/details-commandes/AAA1',
      body: page,
    });
    expect(fact).toMatchObject({
      id: 'AAA1',
      title: 'Une chaîne + 1 more',
      photo: 'https://img.example/Une chaîne.jpg',
      carrier: 'Chronopost',
      stage: 'paid',
    });
  });
});

describe('Tradeinn', () => {
  it('reads order cards: the step reached, the carrier, the items', () => {
    const card = (number: number, steps: string, cancelled: string) =>
      `<div class="cuenta-pedido-wrapper " id="caja_box_${number}"><div class="cuenta-pedido__mobile"><div>
        <p class="txt-base">Nº commande <span class="txt-base txt__bold">${number}</span></p><div>${steps}</div></div></div>
        <div class="cuenta-pedido"><p class="txt-base">Commande réalisée le <span class="txt-base txt__bold">26-11-2099</span></p>
        <p class="txt-base">Prix Total <span class="txt-base txt__bold">14.98 EUR</span></p>
        <div class="cesta-passos-container__txt"><div class="txt-base"><span>Envoyé par<img src="https://logo.example/mr.svg" alt="MONDIAL RELAY"></span> <span class="txt-base together">04-12-2099</span></div></div>
        <p class="msn msn--warning ${cancelled}" id="js-ms_cancelado_${number}">Votre commande a été annulée.</p>
        <div class="cesta-producto-wrapper cesta-producto-info" id="js-info_producto_1"><div class="cesta-producto-wrapper__img">
        <img loading="lazy" class="pedido-info__foto pointer " src="/h/1/2/un-couteau.webp" alt="Un couteau"><div class="pointer">
        <p class="txt-base">MARQUE Un couteau 7.5 cm</p><p class="txt-base txt-pedido-infobase">Quantité: 1</p></div></div></div>
        <button onclick="view_tracking('${11 === number ? '12345678' : ''}', 'mondial', 'fr', '${number}')">Suivre</button></div></div>`;
    const delivered = `<p class="txt-base txt__bold -novisibility">En cours de préparation</p><p class="txt-base txt__bold ">Livrée</p>`;
    const preparing = `<p class="txt-base txt__bold ">En cours de préparation</p><p class="txt-base txt__bold -novisibility">Livrée</p>`;
    const page = card(11, delivered, '-novisibility') + card(12, preparing, '-novisibility') + card(13, preparing, '');
    const facts = readCapture({site: 'tradeinn', url: 'https://www.tradeinn.com/bikeinn/fr/myaccount', body: page});
    expect(facts.map(fact => [fact.id, fact.stage, fact.updatedAt])).toEqual([
      ['11', 'delivered', '2099-12-04'],
      ['12', 'paid', undefined],
      ['13', 'cancelled', '2099-12-04'],
    ]);
    expect(facts[0]).toMatchObject({
      title: 'MARQUE Un couteau 7.5 cm',
      photo: 'https://www.tradeinn.com/h/1/2/un-couteau.webp',
      price: 1498,
      createdAt: '2099-11-26',
      carrier: 'Mondial Relay',
      trackingNumber: '12345678',
      trackingUrl: 'https://www.mondialrelay.fr/suivi-de-colis?codeMarque=ES&numeroExpedition=12345678&language=FR',
      url: 'https://www.tradeinn.com/bikeinn/fr/myaccount',
    });
    expect(facts[1].trackingNumber).toBeUndefined();
  });

  it('reads the tracking its button shows: the carrier steps, in Spanish, newest first', () => {
    const step = (time: string, label: string) =>
      `<div class="seguimiento-txt-wrapper_div"><div class="txt-base txt__grey40">${time}</div>
        <div class="txt-base txt__bold">${label}</div><div class="txt-xs">Tu paquete...</div></div>`;
    const answer = `<div class="layer-wrapper"><strong class="txt-base txt__ok txt__bold">Entregado.</strong>
      <div class="seguimiento-txt-wrapper">${step('2099-12-07 18:30:00', 'Entregado')}${step('2099-12-07 13:50:00', 'Listo para recoger')}
      ${step('2099-12-07 09:27:00', 'En reparto')}${step('2099-12-04 21:31:00', 'En tránsito')}</div>
      <a href="https://www.mondialrelay.fr/suivi-de-colis?codeMarque=ES&amp;numeroExpedition=12345678&amp;language=FR" target="_blank">Ver detalles</a></div>`;
    const [fact] = readCapture({
      site: 'tradeinn',
      url: 'https://www.tradeinn.com/calls.php?action=shipping_info&idioma=fr&id_comanda=11',
      body: answer,
    });
    expect(fact).toMatchObject({
      id: '11',
      stage: 'delivered',
      updatedAt: '2099-12-07T17:30:00.000Z',
      trackingNumber: '12345678',
      trackingUrl: 'https://www.mondialrelay.fr/suivi-de-colis?codeMarque=ES&numeroExpedition=12345678&language=FR',
    });
    expect(fact.timeline?.map(step => step.label)).toEqual([
      'In transit',
      'Out for delivery',
      'Ready for pick-up',
      'Delivered',
    ]);
    expect(fact.timeline?.[0].at).toBe('2099-12-04T20:31:00.000Z');
  });
});

describe('WooCommerce', () => {
  it('reads the list of your orders: number, date, status and total', () => {
    const row = (number: number, status: string, said: string, total: string) =>
      `<tr class="woocommerce-orders-table__row woocommerce-orders-table__row--status-${status} order">
        <th class="woocommerce-orders-table__cell woocommerce-orders-table__cell-order-number" data-title="Order"><a href="https://shop.example/my-account/view-order/${number}/">#${number}</a></th>
        <td class="woocommerce-orders-table__cell woocommerce-orders-table__cell-order-date" data-title="Date"><time datetime="2024-12-01T10:00:00+00:00">1 December 2024</time></td>
        <td class="woocommerce-orders-table__cell woocommerce-orders-table__cell-order-status" data-title="Status">${said}</td>
        <td class="woocommerce-orders-table__cell woocommerce-orders-table__cell-order-total" data-title="Total">${total}</td>
        <td class="woocommerce-orders-table__cell woocommerce-orders-table__cell-order-actions"><a href="https://shop.example/my-account/view-order/${number}/" class="button view">View</a></td></tr>`;
    const price = (amount: string) =>
      `<span class="woocommerce-Price-amount amount"><bdi><span class="woocommerce-Price-currencySymbol">&pound;</span>${amount}</bdi></span> for 2 items`;
    const page = `<table class="woocommerce-orders-table"><tbody>
      ${row(1201, 'completed', 'Completed', price('1,025.50'))}
      ${row(1202, 'processing', 'Processing', price('<del>30.00</del> 25.00'))}
      ${row(1203, 'cancelled', 'Cancelled', price('9.99'))}
      </tbody></table>`;
    const facts = readCapture({site: 'originhobbies', url: 'https://shop.example/my-account/orders/', body: page});
    expect(facts.map(fact => [fact.id, fact.untitled, fact.price, fact.currency, fact.stage])).toEqual([
      ['1201', 'Order #1201', 102550, 'GBP', 'done'],
      ['1202', 'Order #1202', 2500, 'GBP', 'done'],
      ['1203', 'Order #1203', 999, 'GBP', 'cancelled'],
    ]);
    expect(facts[0]).toMatchObject({
      createdAt: '2024-12-01T10:00:00+00:00',
      url: 'https://shop.example/my-account/view-order/1201/',
    });
  });

  it('reads an order page: items with their prices (a combo part by its own name), named after the dearest', () => {
    const page = `<meta property="og:site_name" content="Some Shop">
      <p>Order #<mark class="order-number">1201</mark> was placed on <mark class="order-date">December 3, 2024</mark> and is currently <mark class="order-status">Completed</mark>.</p>
      <table class="woocommerce-table woocommerce-table--order-details shop_table order_details"><tbody>
        <tr class="woocommerce-table__line-item order_item"><td class="woocommerce-table__product-name product-name"><a href="https://shop.example/product/b">A rotor head combo &rarr; A tail belt</a></td><td class="product-total">£5.00</td></tr>
        <tr class="woocommerce-table__line-item order_item"><td class="woocommerce-table__product-name product-name"><a href="https://shop.example/product/a">A rotor blade set</a> <strong class="product-quantity">&times;&nbsp;2</strong><ul class="wc-item-meta"><li>Colour: red</li></ul></td><td class="product-total">£20.00</td></tr>
      </tbody><tfoot>
        <tr><th scope="row">Subtotal:</th><td>£25.00</td></tr>
        <tr><th scope="row">Total:</th><td><span class="woocommerce-Price-amount amount">£28.90</span></td></tr>
      </tfoot></table>`;
    const [fact] = readCapture({
      site: 'originhobbies',
      url: 'https://shop.example/my-account/view-order/1201/',
      body: page,
    });
    expect(fact).toMatchObject({
      id: '1201',
      title: 'A rotor blade set + 1 more',
      items: [
        {name: 'A tail belt', price: 500},
        {name: 'A rotor blade set', price: 2000},
      ],
      price: 2890,
      createdAt: '2024-12-03',
    });
    const [other] = readCapture({
      site: 'shop',
      url: 'https://www.shop.example/my-account/view-order/1201/',
      body: page,
    });
    expect(other).toMatchObject({id: 'shop.example/1201', shop: 'Some Shop'});
  });

  it('keeps the name a page with prices chose when a list names the same items without them', () => {
    const priced = [
      {name: 'A strap', price: 900},
      {name: 'A radio', price: 30000},
    ];
    const [merged] = mergeFacts([
      {site: 'shop', id: '7', title: 'A radio + 1 more', items: priced},
      {site: 'shop', id: '7', title: 'A strap + 1 more', items: [{name: 'A strap'}, {name: 'A radio'}]},
    ]);

    expect(merged).toMatchObject({title: 'A radio + 1 more', items: priced});
  });
});

describe('Shopify', () => {
  it('reads an order page of its customer accounts, by its roles and words', () => {
    const row = (name: string, price: string) =>
      `<div role="row" class="x"><div aria-hidden="true"></div><div role="cell"><span><svg></svg></span><div><span class="a">Quantité</span>1</div></div>
        <div role="cell"><span class="b">${name}</span><small></small></div><div role="cell"><p><span>${price}</span></p></div></div>`;
    const page = `<html><head><title>Commande 1234 – Some Shop – Compte</title><script src="https://cdn.shopify.com/x.js"></script></head>
      <body><h1>Commande 1234</h1><p>Confirmée le 27 oct. 2023</p><p>Statut du traitement de la commande&nbsp;: Confirmé</p>
      <p>Confirmé</p><p>27 oct. 2023 à 21:43</p><h3>Articles de la commande</h3>
      <div role="table"><div role="rowgroup"><div role="row"><div role="columnheader">Image de produit</div></div></div>
      <div role="rowgroup">${row('Un vélo - Gris 58 cm', '1 931,43&nbsp;€')}${row('Un garde-boue', '4,80&nbsp;€')}</div></div>
      <p>Totaux de la commande</p><p>Sous-total · 2 articles 1 936,23&nbsp;€</p><p>Total EUR 1 965,23&nbsp;€</p><p>Taxes de&nbsp;327,54&nbsp;€ incluses</p></body></html>`;
    const [fact] = readCapture({
      site: 'shop',
      url: 'https://account.shop.example/orders/98765?region_country=FR',
      body: page,
    });
    expect(fact).toMatchObject({
      id: 'shop.example/98765',
      shop: 'Some Shop',
      title: 'Un vélo - Gris 58 cm + 1 more',
      price: 196523,
      createdAt: '2023-10-27',
      stage: 'done',
      url: 'https://account.shop.example/orders/98765',
    });
  });
});

describe('Carriers', () => {
  it('reads La Poste: each scan in English, by time, and where the parcel stands', () => {
    const [scans] = readCarrier('https://www.laposte.fr/ssu/sun/back/suivi-unifie/6C00000000001?lang=fr', [
      {
        shipment: {
          idShip: '6C00000000001',
          // The planned day, and its window dated the day before, as La Poste writes them.
          estimDate: '2026-12-12T01:00:00+01:00',
          estimHourMin: '2026-12-11T10:00:00+01:00',
          estimHourMax: '2026-12-11T14:00:00+01:00',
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
    expect(scans.expected).toEqual({day: '2026-12-12', from: '10:00', to: '14:00'});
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

  it('runs files that import each other by their .js name: a .ts import works in dev, and crashes every function there', () => {
    const root = join(import.meta.dirname, '..');
    const files = (readdirSync(root, {recursive: true}) as string[]).filter(file => file.endsWith('.ts'));
    const wrong = files.flatMap(file =>
      [...readFileSync(join(root, file), 'utf8').matchAll(/(?:from|import)\s*\(?\s*'(\.[^']*)'/g)]
        .map(([, target]) => target)
        .filter(target => !target.endsWith('.js'))
        .map(target => `${file}: ${target}`),
    );

    expect(0 < files.length).toBe(true);
    expect(wrong).toEqual([]);
  });
});

describe('shop status words', () => {
  it.each([
    ['Commande reçue', 'paid'],
    ['Paiement reçu', 'paid'],
    ['Payment received', 'paid'],
    ['En cours de préparation', 'paid'],
    ['Expédiée', 'shipped'],
    ['En cours de livraison', 'shipped'],
    ['Livraison en cours', 'shipped'],
    ['Out for delivery', 'shipped'],
    ['Prête à être récupérée', 'pickup'],
    ['À récupérer en magasin', 'pickup'],
    ['Disponible en magasin', 'pickup'],
    ['Ready for pickup', 'pickup'],
    ['Article indisponible', 'paid'],
    ['Récupérée', 'delivered'],
    ['Livrée', 'delivered'],
    ['Delivered', 'delivered'],
    ['Colis reçu', 'delivered'],
    ['Reçue', 'delivered'],
    ['Terminée', 'done'],
    ['Annulée', 'cancelled'],
    ['Remboursée', 'cancelled'],
  ])('reads "%s" as %s', (status, stage) => {
    expect(stageOf(status)).toBe(stage);
  });
});

describe('Wallets', () => {
  it('reads what Vinted holds: to withdraw, and paid for parcels not yet received', () => {
    const {wallet, facts} = readPage({
      site: 'vinted',
      url: 'https://api.vinted.fr/ledger/wallet/balance',
      body: {main: {amount: '12.5', currency_code: 'EUR'}, escrow: {amount: '40.0', currency_code: 'EUR'}},
    });
    expect(wallet).toEqual({available: 1250, coming: 4000});
    expect(facts).toEqual([]);
  });

  it("reads what Vinted's wallet page shows: the balance, and what is pending", () => {
    const {wallet} = readPage({
      site: 'vinted',
      url: 'https://core.vinted.fr/api/v2/wallet/invoices/current',
      body: {
        balance: {amount: '20.75', currency_code: 'EUR'},
        pending_balance: {amount: '8.0', currency_code: 'EUR'},
        invoice_lines: [],
      },
    });
    expect(wallet).toEqual({available: 2075, coming: 800});
  });

  it('reads what Leboncoin holds, already in cents', () => {
    const {wallet} = readPage({
      site: 'leboncoin',
      url: 'https://api.leboncoin.fr/api/ewallet-account-public-api/v1/ewallet',
      body: {available: 2500, incoming: 0},
    });
    expect(wallet).toEqual({available: 2500, coming: 0});
  });

  it('reads nothing from a wallet in another currency or with no amount', () => {
    const read = (body: unknown) =>
      readPage({site: 'vinted', url: 'https://api.vinted.fr/ledger/wallet/balance', body}).wallet;
    expect(read({main: {amount: '3.0', currency_code: 'GBP'}})).toBeUndefined();
    expect(read({})).toBeUndefined();
  });
});
