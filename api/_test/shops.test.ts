// The shop readers against small made-up pages, shaped like the shops' own (no real orders, names or numbers). Shops
// leave orders open, so a reader settles an old one by its age: the clock is fixed for these tests.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Order, Site} from '../_lib/orders.js';
import {readPage} from '../_lib/readers.js';
import {settledToday} from '../_lib/shops.js';

// The made-up pages go through the readers' table, as api/capture.ts sends a copied page.
const readShop = (site: Site, url: string, body: unknown) => readPage({site, url, body}).facts;

const NOW = '2025-12-10T12:00:00Z';

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date']});
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('settledToday', () => {
  const order = (site: Site, stage: Order['stage'], days: number): Order =>
    ({
      key: `${site}:1`,
      site,
      side: 'purchase',
      title: 'Made-up item',
      timeline: [],
      stage,
      createdAt: new Date(Date.parse(NOW) - days * 24 * 3600 * 1000).toISOString(),
    }) as Order;

  it('closes a shop order a week after delivery, and anything else not cancelled two months on', () => {
    expect(settledToday(order('tradeinn', 'delivered', 8)).stage).toBe('done');
    expect(settledToday(order('tradeinn', 'delivered', 3)).stage).toBe('delivered');
    expect(settledToday(order('fnac', 'shipped', 61)).stage).toBe('done');
    expect(settledToday(order('fnac', 'shipped', 20)).stage).toBe('shipped');
    expect(settledToday(order('amazon', 'cancelled', 400)).stage).toBe('cancelled');
  });

  it("closes an eBay order two months after it was placed, and leaves Vinted's and Leboncoin's to their sites", () => {
    expect(settledToday(order('ebay', 'delivered', 61)).stage).toBe('done');
    expect(settledToday(order('ebay', 'delivered', 30)).stage).toBe('delivered');
    expect(settledToday(order('vinted', 'delivered', 90)).stage).toBe('delivered');
    expect(settledToday(order('leboncoin', 'shipped', 90)).stage).toBe('shipped');
  });

  it('keeps the same order when nothing changes', () => {
    const open = order('tradeinn', 'shipped', 2);
    expect(settledToday(open)).toBe(open);
  });
});

describe('eBay', () => {
  // eBay's text: `{textSpans: [{text}]}`.
  const words = (text: string) => ({_type: 'TextualDisplay', textSpans: [{_type: 'TextSpan', text}]});
  const card = (title: string, photo: string, more: object = {}) => ({
    _type: 'PurchaseActivityLineItemCard',
    title: words(title),
    image: {_type: 'Image', src: photo},
    ...more,
  });
  const order = (status: string, placed: string, total: string, number: string, cards: object[], more = {}) => ({
    _type: 'PurchaseActivityCard',
    primaryMessage: [words(status)],
    secondaryMessage: [
      words('Date de la commande :'),
      words(placed),
      words('Total de la commande :'),
      words(total),
      words('Numéro de commande :'),
      words(number),
    ],
    itemCards: cards,
    ...more,
  });
  // The purchases page keeps its orders in the JSON of a `$MC=(window.$MC||[]).concat({...})` script.
  const page = (items: object[]) =>
    `<html><body><script>$MC=(window.$MC||[]).concat(${JSON.stringify({
      o: {w: [{_type: 'PurchasesActivityContainerV2Module', items}]},
    })})</script></body></html>`;
  const url = 'https://www.ebay.fr/mye/myebay/purchase';

  it('reads the purchases page: items, total and currency, seller, tracking, and where each order stands', () => {
    const facts = readShop(
      'ebay',
      url,
      page([
        order(
          'Informations de suivi disponibles',
          '8 déc. 2025',
          '62,76 USD',
          '12-00001-00001',
          [
            card('A desk lamp', 'https://example.com/lamp.jpg', {
              __myb: {
                orderId: '12-00001-00001',
                sellerInfo: [words('Vendu par'), words('lamp_corner')],
                deliveryMessage: {
                  title: words(' Suivi disponible : livraison estimée le lun. 15 déc. - mer. 17 déc. '),
                  additionalText: [words("Retours acceptés jusqu'au 15 janv.")],
                },
                actionList: [
                  {
                    _type: 'CallToAction',
                    action: {
                      name: 'TRACK_PACKAGE',
                      params: {trackingNumber: 'TRACK0000000001'},
                      URL: 'https://example.com/track/TRACK0000000001',
                    },
                  },
                ],
              },
            }),
          ],
          {
            actions: [
              {
                _type: 'CallToAction',
                action: {name: 'VIEW_ORDER_DETAILS', URL: 'https://order.ebay.fr/ord/show?orderId=12-00001-00001'},
              },
            ],
          },
        ),
        // Two items, no order number on the card (it is read from the order's own lines), returns closed: over.
        order('Plusieurs objets', '2 nov. 2025', '15,00 EUR', '12-00002-00002', [
          card('Two bike lights', 'https://example.com/lights.jpg', {
            __myb: {
              deliveryMessage: {
                title: words(' Livré le mer. 5 nov. '),
                additionalText: [words('Le délai de retour a expiré le 5 déc..')],
              },
            },
          }),
          card('A bell', 'https://example.com/bell.jpg'),
        ]),
      ]),
    );

    expect(facts).toEqual([
      {
        site: 'ebay',
        id: '12-00001-00001',
        side: 'purchase',
        title: 'A desk lamp',
        photo: 'https://example.com/lamp.jpg',
        price: 6276,
        currency: 'USD',
        person: 'lamp_corner',
        createdAt: '2025-12-08T12:00:00.000Z',
        stage: 'shipped',
        trackingNumber: 'TRACK0000000001',
        trackingUrl: 'https://example.com/track/TRACK0000000001',
        timeline: [
          {at: '2025-12-08T12:00:00.000Z', label: 'Paid'},
          {at: '2025-12-08T12:00:00.000Z', label: 'Tracking available', detail: 'Expected 15 Dec to 17 Dec'},
        ],
        url: 'https://order.ebay.fr/ord/show?orderId=12-00001-00001',
      },
      {
        site: 'ebay',
        id: '12-00002-00002',
        side: 'purchase',
        title: 'Two bike lights + 1 more',
        items: [{name: 'Two bike lights'}, {name: 'A bell'}],
        photo: 'https://example.com/lights.jpg',
        price: 1500,
        currency: 'EUR',
        createdAt: '2025-11-02T12:00:00.000Z',
        updatedAt: '2025-11-05T12:00:00.000Z',
        stage: 'done',
        timeline: [
          {at: '2025-11-02T12:00:00.000Z', label: 'Paid'},
          {at: '2025-11-05T12:00:00.000Z', label: 'Delivered'},
        ],
        url: 'https://order.ebay.fr/ord/show?orderId=12-00002-00002',
      },
    ]);
  });

  it('counts an order long past as done, keeps a refund cancelled, and skips a card with no items', () => {
    const delivery = {
      deliveryMessage: {title: words(' Envoyé (sans suivi) : livraison estimée le lun. 7 juil. - jeu. 10 juil. ')},
    };
    const facts = readShop(
      'ebay',
      url,
      page([
        order('Remboursé', '3 juil. 2025', '4,50 EUR', '12-00003-00003', [
          card('A phone case', 'https://example.com/case.jpg', {__myb: delivery}),
        ]),
        order('Envoyé (sans suivi)', '3 juil. 2025', '8,20 EUR', '12-00004-00004', [
          card('A cable', 'https://example.com/cable.jpg', {__myb: delivery}),
        ]),
        {_type: 'PurchaseActivityCard', itemCards: []},
      ]),
    );

    expect(facts.map(fact => [fact.id, fact.stage, fact.price])).toEqual([
      ['12-00003-00003', 'cancelled', 450],
      ['12-00004-00004', 'done', 820],
    ]);
    expect(facts[0].timeline).toEqual([
      {at: '2025-07-03T12:00:00.000Z', label: 'Paid'},
      {at: '2025-07-03T12:00:00.000Z', label: 'Refunded'},
    ]);
    expect(facts[1].timeline?.[1]).toEqual({
      at: '2025-07-03T12:00:00.000Z',
      label: 'Sent, no tracking',
      detail: 'Expected 7 Jul to 10 Jul',
    });
  });
});

describe('Amazon', () => {
  const card = (
    placed: string,
    total: string,
    number: string,
    statuses: string[],
    items: {title: string; photo: string}[],
    tracking?: string,
  ) => `
<div class="order-card js-order-card">
  <div class="order-header"><ul>
    <li><div class="a-row a-size-mini"><span class="a-color-secondary a-text-caps">Order placed</span> </div>
      <div class="a-row"> <span class="a-size-base a-color-secondary aok-break-word">${placed}</span> </div></li>
    <li><div class="a-row a-size-mini"><span class="a-color-secondary a-text-caps">Total</span> </div>
      <div class="a-row"> <span class="a-size-base a-color-secondary aok-break-word">${total}</span> </div></li>
    <li><div class="yohtmlc-order-id"> <span class="a-color-secondary a-text-caps">Order #</span>
      <span class="a-color-secondary" dir="ltr">${number}</span> </div></li>
  </ul></div>
  ${statuses
    .map(
      status =>
        `<div class="delivery-box"><h3><span class="delivery-box__primary-text a-text-bold">${status}</span></h3></div>`,
    )
    .join('\n')}
  ${tracking ? `<a class="a-button-text" href="${tracking}">Track package</a>` : ''}
  ${items
    .map(
      item => `<div class="product-image"> <a class="a-link-normal" href="/dp/B000000000"> <img alt="" src="${item.photo}"></a></div>
  <div class="yohtmlc-product-title"> <a class="a-link-normal" href="/dp/B000000000">${item.title}</a></div>`,
    )
    .join('\n')}
</div>`;
  const url = 'https://www.amazon.fr/your-orders/orders?timeFilter=year-2025&page=1';
  const lamp = {title: 'A desk lamp', photo: 'https://example.com/lamp.jpg'};
  const lights = {title: 'Two bike lights', photo: 'https://example.com/lights.jpg'};

  it('reads order cards: items, total, the day, the tracking link, and where each parcel stands', () => {
    const facts = readShop(
      'amazon',
      url,
      `<html><body>${[
        card('3 December 2025', '€25.98', '000-0000000-0000001', ['Delivered 5 December'], [lamp, lights]),
        card(
          '8 December 2025',
          '€12.00',
          '000-0000000-0000002',
          ['Arriving 12 December'],
          [lights],
          '/gp/your-account/ship-track?ref=ppx_yo_dt_b_track_package&amp;orderId=000-0000000-0000002&amp;shipmentId=AbCdEfG',
        ),
        card('20 November 2025', '€9.99', '000-0000000-0000003', ['Return complete'], [lamp]),
      ].join('\n')}</body></html>`,
    );

    expect(facts[0]).toEqual({
      site: 'amazon',
      side: 'purchase',
      id: '000-0000000-0000001',
      title: 'A desk lamp + 1 more',
      items: [{name: 'A desk lamp'}, {name: 'Two bike lights'}],
      photo: 'https://example.com/lamp.jpg',
      price: 2598,
      currency: 'EUR',
      createdAt: '2025-12-03',
      updatedAt: '2025-12-05',
      stage: 'delivered',
      timeline: [
        {at: '2025-12-03', label: 'Paid'},
        {at: '2025-12-05', label: 'Delivered'},
      ],
      url: 'https://www.amazon.fr/your-orders/order-details?orderID=000-0000000-0000001',
    });
    expect(facts[1]).toMatchObject({
      id: '000-0000000-0000002',
      title: 'Two bike lights',
      price: 1200,
      stage: 'shipped',
      trackingUrl:
        'https://www.amazon.fr/gp/your-account/ship-track?ref=ppx_yo_dt_b_track_package&orderId=000-0000000-0000002&shipmentId=AbCdEfG',
      timeline: [{at: '2025-12-08', label: 'Paid'}],
    });
    expect(facts[2]).toMatchObject({
      id: '000-0000000-0000003',
      stage: 'cancelled',
      timeline: [
        {at: '2025-11-20', label: 'Paid'},
        {at: '2025-11-20', label: 'Return complete'},
      ],
    });
  });

  it('reads an order with no status line as long over, and one left open two months as done', () => {
    const facts = readShop(
      'amazon',
      url,
      [
        card('14 March 2024', '€30.00', '000-0000000-0000004', [], [lamp]),
        card('1 August 2025', '€7.50', '000-0000000-0000005', ['Preparing for dispatch'], [lights]),
        card('9 December 2025', '€7.50', '000-0000000-0000006', ['Preparing for dispatch'], [lights]),
      ].join('\n'),
    );

    expect(facts.map(fact => [fact.id, fact.createdAt, fact.stage])).toEqual([
      ['000-0000000-0000004', '2024-03-14', 'done'],
      ['000-0000000-0000005', '2025-08-01', 'done'],
      ['000-0000000-0000006', '2025-12-09', 'paid'],
    ]);
  });

  it('reads an order not yet dispatched as paid', () => {
    const [fact] = readShop(
      'amazon',
      url,
      card('9 December 2025', '€7.50', '000-0000000-0000007', ['Not yet dispatched'], [lights]),
    );

    expect(fact.stage).toBe('paid');
  });

  // The page's own clock: Wednesday 16 December 2026, 19:35 in Paris.
  const trackPage = (milestone: string, promise: string, clock = '1797446130000') => `
<script type="a-state" data-a-state="{&quot;key&quot;:&quot;page-state&quot;}">${JSON.stringify({
    orderId: '000-0000000-0000008',
    promise: {promiseMessage: promise},
    progressTracker: {lastReachedMilestone: milestone},
    trackingId: 'ORDERED' === milestone ? '' : 'FR0000000001',
  })}</script>
<h3 class="a-spacing-small">${'ORDERED' === milestone ? 'Informations sur la livraison' : 'Expédié avec Amazon'}</h3>
<a href="/pixel?old_oo=0&amp;ts=${clock}">x</a>`;
  const scansOf = (...days: [string, [string, string, string][]][]) =>
    `<div id="tracking-events-container"><div class="a-row tracking-event-trackingId-text"><h4> Numéro de suivi&nbsp;: FR0000000001 </h4></div>${days
      .map(
        ([day, scans]) =>
          `<span class="tracking-event-date">${day}</span>${scans
            .map(
              ([time, name, place]) =>
                `<span class="tracking-event-time">${time}</span><span class="vertical-line"></span><span class="tracking-event-message">${name}</span><span class="tracking-event-location">${place}</span>`,
            )
            .join('')}`,
      )
      .join('')}</div>`;
  const trackUrl =
    'https://www.amazon.fr/progress-tracker/package?orderId=000-0000000-0000008&_encoding=UTF8&shipmentId=AbCdEfG&packageIndex=0&vt=NOTIFICATIONS';

  it("reads the scans of a parcel's tracking page by time, with their place, and leaves out one with no time", () => {
    const page =
      trackPage('SHIPPED', 'Livraison prévue demain') +
      scansOf(
        [
          'mercredi 16 décembre',
          [
            ['14:06', 'Le colis a quitté le centre Amazon', 'Lyon, Auvergne-Rhône-Alpes FR'],
            ['2:31', 'Le colis est arrivé dans un centre Amazon', 'Lyon, Auvergne-Rhône-Alpes FR'],
          ],
        ],
        ['mardi 15 décembre', [['', "Le colis a quitté les locaux de l'expéditeur", '']]],
      );
    expect(readPage({site: 'amazon', url: trackUrl, body: page}).scans).toEqual([
      {
        trackingNumber: 'FR0000000001',
        steps: [
          {at: '2026-12-16T01:31:00.000Z', label: 'Arrived at a depot', detail: 'Lyon, Auvergne-Rhône-Alpes FR'},
          {at: '2026-12-16T13:06:00.000Z', label: 'Left a depot', detail: 'Lyon, Auvergne-Rhône-Alpes FR'},
        ],
      },
    ]);
    expect(readPage({site: 'amazon', url: trackUrl, body: trackPage('SHIPPED', '')}).scans).toEqual([]);
  });

  it('reads a parcel tracking page: carrier, number, stage, and the day it should come', () => {
    expect(readShop('amazon', trackUrl, trackPage('SHIPPED', 'Livraison prévue demain'))).toEqual([
      {
        site: 'amazon',
        side: 'purchase',
        id: '000-0000000-0000008',
        stage: 'shipped',
        carrier: 'Amazon',
        trackingNumber: 'FR0000000001',
        expected: {day: '2026-12-17'},
        trackingUrl:
          'https://www.amazon.fr/progress-tracker/package?orderId=000-0000000-0000008&shipmentId=AbCdEfG&packageIndex=0',
      },
    ]);
    const dayOf = (promise: string) => readShop('amazon', trackUrl, trackPage('SHIPPED', promise))[0].expected?.day;
    expect(dayOf("Arrive aujourd'hui")).toBe('2026-12-16');
    expect(dayOf('Arrive le jeudi')).toBe('2026-12-17');
    expect(dayOf('Arrive le mercredi')).toBe('2026-12-23');
    expect(dayOf('Arrive le 2 janvier')).toBe('2027-01-02');
    expect(dayOf('En retard')).toBeUndefined();
  });

  it('gives no day for a delivered parcel, or on a page with no clock', () => {
    const [delivered] = readShop('amazon', trackUrl, trackPage('DELIVERED', "Livré aujourd'hui"));
    expect(delivered).toMatchObject({stage: 'delivered'});
    expect(delivered.expected).toBeUndefined();
    expect(readShop('amazon', trackUrl, trackPage('SHIPPED', 'Arrive demain', ''))[0].expected).toBeUndefined();
  });
});

describe('Cdiscount', () => {
  it('reads a year of orders: items, price, the steps and where each order stands', () => {
    const facts = readShop('cdiscount', 'https://clients.cdiscount.com/order/history/filter/2025-01-01/2025-12-31', {
      SaleFolders: [
        {
          OrderNumber: '2512040000AAAA',
          CreationDate: '2025-12-04T10:15:00.5',
          Status: 'DLV',
          OrderStatusDisplay: 'delivered',
          ProductName: 'A desk lamp',
          OtherProductsCount: 1,
          ProductAmount: 25.98,
          ProductImageUrl: 'https://example.com/lamp.jpg',
          ShippingDate: '2025-12-05',
          DeliveryDateBegin: '2025-12-06',
          DeliveryDateEnd: '2025-12-08',
          LastDeliveryDate: '2025-12-07',
        },
        {
          OrderNumber: '2512080000BBBB',
          CreationDate: '2025-12-08T20:00:00.25',
          Status: 'SHI',
          OrderStatusDisplay: 'shipped',
          ProductName: 'Two bike lights',
          ProductAmount: 12,
          ShippingDate: '2025-12-09',
          DeliveryDateBegin: '2025-12-11',
          DeliveryDateEnd: '2025-12-12',
        },
        {
          OrderNumber: '2511200000CCCC',
          CreationDate: '2025-07-20T09:00:00.1',
          Status: 'CAN',
          OrderStatusDisplay: 'cancelled',
          ProductName: 'A bell',
          ProductAmount: 4.5,
        },
      ],
    });

    // Its times are Paris's, with no zone: one hour ahead of UTC in winter, two in summer.
    expect(facts[0]).toEqual({
      site: 'cdiscount',
      side: 'purchase',
      currency: 'EUR',
      id: '2512040000AAAA',
      title: 'A desk lamp + 1 more',
      photo: 'https://example.com/lamp.jpg',
      price: 2598,
      createdAt: '2025-12-04T09:15:00.000Z',
      updatedAt: '2025-12-07',
      stage: 'delivered',
      timeline: [
        {at: '2025-12-04T09:15:00.000Z', label: 'Paid'},
        {at: '2025-12-05', label: 'Shipped'},
        {at: '2025-12-07', label: 'Delivered'},
      ],
      url: 'https://clients.cdiscount.com/DisplayOrderTrackingByScopusId/2512040000AAAA.html',
    });
    expect(facts[1]).toMatchObject({
      title: 'Two bike lights',
      price: 1200,
      stage: 'shipped',
      timeline: [
        {at: '2025-12-08T19:00:00.000Z', label: 'Paid'},
        {at: '2025-12-09', label: 'Shipped', detail: 'Expected 11 Dec to 12 Dec'},
      ],
    });
    expect(facts[2]).toMatchObject({
      stage: 'cancelled',
      price: 450,
      timeline: [{at: '2025-07-20T07:00:00.000Z', label: 'Paid'}],
    });
  });
});

describe('AliExpress', () => {
  it('reads a load of orders: items, total, store, day; an order before 2019 adds up its lines in dollars', () => {
    const facts = readShop(
      'aliexpress',
      'https://acs.aliexpress.com/h5/mtop.aliexpress.trade.buyer.order.list/1.0/?jsv=2.5.1&appKey=00000000',
      {
        data: {
          data: {
            pc_om_list_header: {fields: {title: 'Orders'}},
            pc_om_list_order_1000000000000001: {
              fields: {
                orderId: '1000000000000001',
                orderDateText: '2 déc. 2025',
                statusText: 'Terminées',
                formatPriceInfo: '12,40€|12|40',
                currencyCode: 'EUR',
                storeName: 'Bright Lamps Store',
                orderLineSize: 2,
                orderDetailUrl: 'https://www.aliexpress.com/p/order/detail.html?orderId=1000000000000001',
                orderLines: [
                  {itemTitle: 'A desk lamp', itemImgUrl: 'https://example.com/lamp.jpg', quantity: 1},
                  {itemTitle: 'A lamp bulb', itemImgUrl: 'https://example.com/bulb.jpg', quantity: 2},
                ],
              },
            },
            pc_om_list_order_1000000000000002: {
              fields: {
                orderId: '1000000000000002',
                orderDateText: '24 nov. 2025',
                statusText: 'Annulée',
                formatPriceInfo: '3,99€|3|99',
                currencyCode: 'EUR',
                orderLines: [{itemTitle: 'A bell', quantity: 1}],
              },
            },
            pc_om_list_order_1000000000000003: {
              fields: {
                orderId: '1000000000000003',
                orderDateText: '20 févr. 2015',
                statusText: 'Terminées',
                orderLines: [
                  {itemTitle: 'Two bike lights', formatPriceInfo: 'US $1.79|1|79', currencyCode: 'USD', quantity: 2},
                ],
              },
            },
          },
        },
      },
    );

    expect(facts[0]).toEqual({
      site: 'aliexpress',
      side: 'purchase',
      id: '1000000000000001',
      title: 'A desk lamp + 1 more',
      items: [{name: 'A desk lamp'}, {name: 'A lamp bulb'}],
      photo: 'https://example.com/lamp.jpg',
      price: 1240,
      currency: 'EUR',
      person: 'Bright Lamps Store',
      createdAt: '2025-12-02',
      stage: 'done',
      timeline: [{at: '2025-12-02', label: 'Paid'}],
      url: 'https://www.aliexpress.com/p/order/detail.html?orderId=1000000000000001',
    });
    expect(facts[1]).toMatchObject({id: '1000000000000002', stage: 'cancelled', price: 399, createdAt: '2025-11-24'});
    expect(facts[2]).toMatchObject({
      id: '1000000000000003',
      title: 'Two bike lights',
      price: 358,
      currency: 'USD',
      createdAt: '2015-02-20',
      stage: 'done',
    });
    expect(facts).toHaveLength(3);
  });
});

describe('Decathlon', () => {
  it('reads a page of purchases: online orders and store receipts, a returned item with no name, the stage', () => {
    const facts = readShop('decathlon', 'https://www.decathlon.fr/web-engage/ajax/myPurchase?size=9', {
      items: [
        {
          orderNumber: 'DC0000000001',
          orderDate: '2025-12-04T18:22:25+0100',
          orderStatus: 'Shipped',
          orderTotalPrice: 34.99,
          orderCurrencyCode: 'EUR',
          isStoreOrder: false,
          orderProducts: [{productName: 'A water bottle', productMedia: 'https://example.com/bottle.jpg'}],
        },
        {
          orderNumber: 'DC0000000002',
          orderDate: '2025-10-21T12:25:17+0200',
          orderStatus: 'Finished',
          orderTotalPrice: 59.98,
          orderCurrencyCode: 'EUR',
          isStoreOrder: true,
          orderProducts: [{productName: 'A rain jacket', productMedia: 'https://example.com/jacket.jpg'}, {}],
        },
        {
          orderNumber: 'DC0000000003',
          orderDate: '2025-12-01T09:00:00+0100',
          orderStatus: 'Canceled',
          orderTotalPrice: 12,
          orderCurrencyCode: 'EUR',
          isStoreOrder: false,
          orderProducts: [{productName: 'A bike pump'}],
        },
      ],
    });

    expect(facts[0]).toEqual({
      site: 'decathlon',
      side: 'purchase',
      id: 'DC0000000001',
      title: 'A water bottle',
      photo: 'https://example.com/bottle.jpg',
      price: 3499,
      currency: 'EUR',
      createdAt: '2025-12-04T18:22:25+01:00',
      stage: 'shipped',
      timeline: [{at: '2025-12-04T18:22:25+01:00', label: 'Paid'}],
      url: 'https://www.decathlon.fr/account/myPurchase',
    });
    expect(facts[1]).toMatchObject({
      title: 'A rain jacket + 1 more',
      price: 5998,
      person: 'a Decathlon store',
      createdAt: '2025-10-21T12:25:17+02:00',
      stage: 'done',
    });
    expect(facts[2]).toMatchObject({id: 'DC0000000003', price: 1200, stage: 'cancelled'});
  });
});

describe('Darty', () => {
  const url = 'https://www.darty.com/care/api/orders/v1/orders';

  it('reads its orders: items by brand and reference, price with delivery, sellers, the steps, a cancelled one', () => {
    const facts = readShop('darty', url, {
      orders: [
        {
          orderNumber: 'DA000001',
          date: '02/12/2025',
          cancelled: false,
          marketPlace: false,
          totalProductsPrice: 49.99,
          totalShippingCosts: 5,
          orderLinesGrouped: [
            {
              groupState: {label: 'Livrée par Darty', additionalLabel: 'le 05/12/2025'},
              orderLines: [
                {
                  shippedDate: '03/12/2025',
                  product: {
                    brand: 'ACME',
                    productRef: 'DESK LAMP 100',
                    pictures: [
                      {imagePath: 'https://example.com/lamp-small.jpg'},
                      {imagePath: 'https://example.com/lamp.jpg'},
                    ],
                  },
                },
              ],
            },
          ],
        },
        {
          orderNumber: 'DA000002',
          date: '20/11/2025',
          cancelled: true,
          marketPlace: true,
          totalProductsPrice: 30,
          totalShippingCosts: 0,
          orderLinesGrouped: [
            {sellerName: 'Shop One', orderLines: [{product: {brand: 'ACME', productRef: 'KETTLE 2'}}]},
            {sellerName: 'Shop Two', orderLines: [{product: {brand: 'ACME', productRef: 'TOASTER 3'}}]},
          ],
        },
      ],
    });

    expect(facts[0]).toEqual({
      site: 'darty',
      side: 'purchase',
      currency: 'EUR',
      id: 'DA000001',
      title: 'ACME DESK LAMP 100',
      photo: 'https://example.com/lamp.jpg',
      price: 5499,
      person: 'Darty',
      createdAt: '2025-12-02',
      updatedAt: '2025-12-05',
      stage: 'delivered',
      timeline: [
        {at: '2025-12-02', label: 'Paid'},
        {at: '2025-12-03', label: 'Shipped'},
        {at: '2025-12-05', label: 'Delivered'},
      ],
      url: 'https://www.darty.com/espace_client/mes-commandes',
    });
    expect(facts[1]).toMatchObject({
      id: 'DA000002',
      title: 'ACME KETTLE 2 + 1 more',
      price: 3000,
      person: 'Shop One, Shop Two',
      stage: 'cancelled',
    });
    expect(facts[1].photo).toBeUndefined();
  });

  it('reads a marketplace order marked "Reçue" as delivered, on its day', () => {
    const [fact] = readShop('darty', url, {
      orders: [
        {
          orderNumber: 'DA000003',
          date: '01/12/2025',
          cancelled: false,
          marketPlace: true,
          totalProductsPrice: 12,
          totalShippingCosts: 0,
          orderLinesGrouped: [
            {
              sellerName: 'Shop One',
              groupState: {label: 'Reçue', additionalLabel: 'le 08/12/2025'},
              orderLines: [{product: {brand: 'ACME', productRef: 'MUG 4'}}],
            },
          ],
        },
      ],
    });

    expect(fact).toMatchObject({stage: 'delivered', updatedAt: '2025-12-08'});
    expect(fact.timeline?.at(-1)).toEqual({at: '2025-12-08', label: 'Delivered'});
  });
});

describe('IKEA', () => {
  const row = (id: string, label: string, status: string, price: string, photo: string) => `
<li id="purchase-${id}" data-testid="historyitem-${id}"><div data-testid="historyitem-content">
  <a href="https://www.ikea.com/fr/fr/purchases/${id}/" data-testid="historyitem-details" aria-label="${label}">
    <div aria-hidden="true"><h3 data-testid="historyitem-title" class="text">…</h3>
      <div><p data-testid="historyitem-description-0" class="text">${status}</p><p data-testid="historyitem-description-1" class="text">${price}</p></div>
      <div class="badge"><span class="typography-label-s badge__label">Cliquez &amp; emportez</span></div>
    </div>
    <span data-testid="product-list"><img class="image" alt="" loading="lazy" src="${photo}"></span>
  </a>
</div></li>`;

  it("reads each purchase from its row's label: items, price, day, and where it stands", () => {
    const facts = readShop(
      'ikea',
      'https://www.ikea.com/fr/fr/purchases/',
      `<ul>${[
        row(
          '1357924680',
          'Date d’achat- 05/12/2025 vendredi, Commande récupérée, 94,93 €, Cliquez &amp; emportez, LAMPINO, lampe de bureau. TASSINO, tasse en grès',
          'Commande récupérée',
          '94,93 €',
          'https://example.com/lampino.jpg',
        ),
        row(
          '1000000002',
          'Date d’achat- 08/12/2025 lundi, Prête à être récupérée, 12,00 €, Cliquez &amp; emportez, TASSINO, tasse en grès',
          'Prête à être récupérée',
          '12,00 €',
          'https://example.com/tassino.jpg',
        ),
        row(
          '1000000003',
          'Date d’achat- 18/06/2025 mercredi, Commande annulée, 30,00 €, Cliquez &amp; emportez, LAMPINO, lampe de bureau',
          'Commande annulée',
          '30,00 €',
          'https://example.com/lampino.jpg',
        ),
      ].join('\n')}</ul>`,
    );

    expect(facts[0]).toEqual({
      site: 'ikea',
      side: 'purchase',
      currency: 'EUR',
      id: '1357924680',
      title: 'LAMPINO, lampe de bureau + 1 more',
      items: [{name: 'LAMPINO, lampe de bureau'}, {name: 'TASSINO, tasse en grès'}],
      photo: 'https://example.com/lampino.jpg',
      price: 9493,
      createdAt: '2025-12-05',
      stage: 'delivered',
      timeline: [{at: '2025-12-05', label: 'Paid'}],
      url: 'https://www.ikea.com/fr/fr/purchases/1357924680/',
    });
    expect(facts.slice(1).map(fact => [fact.id, fact.title, fact.price, fact.stage])).toEqual([
      ['1000000002', 'TASSINO, tasse en grès', 1200, 'pickup'],
      ['1000000003', 'LAMPINO, lampe de bureau', 3000, 'cancelled'],
    ]);
  });
});

describe('Banggood', () => {
  const order = (id: string, placed: string, items: string[], amount: string, status: string, note = '') => `
<li id="order-list${id}"><div class="order-list-hd clearfix">
  <span class="order-details-num not-checkbox"><em>Order No:</em> <a href="#">${id}</a></span>
  <span class="date">Order Time<!--Date-->: <em>${placed}</em></span>
</div><div class="order-list-bd"><ul class="order-list-bd-ul clearfix">
  ${items
    .map(
      title => `<li class="order-details "><span class="img"><a href="https://www.banggood.com/p-0000000.html" title="${title}">
    <img class="lazy" src="https://example.com/blank.gif" data-src="https://example.com/${title.toLowerCase().replaceAll(' ', '-')}.jpg" alt="${title}"></a></span>
    <span class="title"><a href="#">${title}</a></span></li>`,
    )
    .join('\n')}
</ul>${note}<ul class="order-total"><li class="amount">${amount}</li></ul>
<span class="payment-text "> <em>${status}</em></span></div></li>`;

  it('reads its orders page: items, total and currency, day, status, and skips an order split in two', () => {
    const facts = readShop(
      'banggood',
      'https://www.banggood.com/index.php?com=account&t=ordersList',
      `<ul>${[
        order('100000001', '2025-12-02 10:20:30', ['Two bike lights', 'A bell'], '24,90€', 'Shipped'),
        order('100000002', '2025-11-15 08:00:00', ['A phone case'], 'US$9.99', 'Refunded'),
        order(
          '100000003',
          '2025-11-01 09:00:00',
          ['A cable'],
          '5,00€',
          'Order Completed',
          '<p class="split-tip">This order has been split into 2 parcels</p>',
        ),
      ].join('\n')}</ul>`,
    );

    expect(facts).toEqual([
      {
        site: 'banggood',
        side: 'purchase',
        currency: 'EUR',
        id: '100000001',
        title: 'Two bike lights + 1 more',
        items: [{name: 'Two bike lights'}, {name: 'A bell'}],
        photo: 'https://example.com/two-bike-lights.jpg',
        price: 2490,
        createdAt: '2025-12-02',
        stage: 'shipped',
        timeline: [{at: '2025-12-02', label: 'Paid'}],
        url: 'https://www.banggood.com/index.php?com=account&t=ordersDetail&ordersId=100000001',
      },
      {
        site: 'banggood',
        side: 'purchase',
        currency: 'USD',
        id: '100000002',
        title: 'A phone case',
        photo: 'https://example.com/a-phone-case.jpg',
        price: 999,
        createdAt: '2025-11-15',
        stage: 'cancelled',
        timeline: [{at: '2025-11-15', label: 'Paid'}],
        url: 'https://www.banggood.com/index.php?com=account&t=ordersDetail&ordersId=100000002',
      },
    ]);
  });
});
