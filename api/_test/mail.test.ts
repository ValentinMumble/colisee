// The mail readers against small made-up mails, shaped like the shops' own (no real orders, names or numbers), sent
// through the readers' table as api/capture.ts sends a mail from scripts/mail-watch.py.
import {describe, expect, it} from 'vitest';
import {readMailOf, readMailPage} from './mails.js';

describe('Shopify', () => {
  it('reads its own layout: the shop, the order number, each item with its price and picture, and the total', () => {
    const html = `
      <a href="https://shop.example-bikes.com/123/orders/abc/authenticate?key=1">View your order</a>
      <span class="shop-name__text">Example Bikes</span>
      <span class="order-number__text">Order #1042</span>
      <table>
        <tr class="order-list__item">
          <td><img src="https://cdn.shopify.com/s/files/1/products/bell.jpg" class="order-list__product-image"></td>
          <td><span class="order-list__item-title">Brass bell&nbsp;×&nbsp;1</span></td>
          <td><p class="order-list__item-price">€12,00</p></td>
        </tr>
        <tr class="order-list__item">
          <td><img src="https://cdn.shopify.com/s/files/1/products/lamp.jpg" class="order-list__product-image"></td>
          <td><span class="order-list__item-title">Front lamp&nbsp;×&nbsp;1</span></td>
          <td><p class="order-list__item-price">€30,00</p></td>
        </tr>
      </table>
      <table>
        <tr><td><p class="subtotal-line__title">Shipping</p></td><td><p class="subtotal-line__value">€5,00</p></td></tr>
        <tr><td><p class="subtotal-line__title">Total</p></td><td><p class="subtotal-line__value">€47,00 EUR</p></td></tr>
      </table>`;
    const [fact] = readMailOf('shop@t.shopifyemail.com', {
      name: 'Example Bikes',
      subject: 'Order #1042 confirmed',
      html,
    });

    expect(fact).toMatchObject({
      site: 'shop',
      side: 'purchase',
      id: 'example-bikes.com/1042',
      shop: 'Example Bikes',
      title: 'Front lamp + 1 more',
      photo: 'https://cdn.shopify.com/s/files/1/products/lamp.jpg',
      price: 4700,
      currency: 'EUR',
      createdAt: '2026-03-02T09:00:00.000Z',
      timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Paid'}],
    });
    expect(fact.items).toEqual([
      {name: 'Brass bell', price: 1200},
      {name: 'Front lamp', price: 3000},
    ]);
  });
});

describe('Mails', () => {
  it('leave bills out, and give nothing for a mail no reader knows', () => {
    expect(readMailOf('bill@sosh.fr', {subject: 'Votre facture', html: '<p>Total 20,99 €</p>'})).toEqual([]);
    expect(readMailOf('news@example.org', {subject: 'Our news', html: '<p>Hello</p>'})).toEqual([]);
    const shopify = (shop: string) => `
      <span class="shop-name__text">${shop}</span><span class="order-number__text">Order #1001</span>
      <span class="order-list__item-title">Cap × 1</span><span class="order-list__item-price">€20.00</span>
      <a href="https://${shop}/orders/abc">View your order</a>`;
    expect(
      readMailOf('shop@t.shopifyemail.com', {subject: 'Order #1001', html: shopify('example-caps.com')}),
    ).not.toEqual([]);
    expect(readMailOf('shop@t.shopifyemail.com', {subject: 'Order #1001', html: shopify('cyclepunks.cc')})).toEqual([]);
  });
});

describe('Tracking mails', () => {
  it("read a pick-up point's arrival mail (as Vinted forwards Chronopost Pickup's) as a step of that parcel", () => {
    const html = `<p>Récupérez votre colis jusqu’au</p><p>19 décembre 2026 inclus</p>
      <p>Numéro de colis</p><p>XY123456789FR</p><p>Statut</p><p>Disponible en relais</p>`;
    const read = readMailPage('noreply@relay.vinted.com', {
      subject: 'Votre colis VINTED est arrivé en relais Pickup',
      html,
    });

    expect(read.facts).toEqual([]);
    expect(read.scans).toEqual([
      {
        trackingNumber: 'XY123456789FR',
        stage: 'pickup',
        steps: [{at: '2026-03-02T09:00:00.000Z', label: 'At the pick-up point', detail: 'Collect by 19 Dec'}],
      },
    ]);
  });

  it("read Leboncoin's mail that your buyer got the parcel as a step of that ad's sale", () => {
    const html = `<p>Votre colis a bien été reçu !</p><a href="https://www.leboncoin.fr/jeux_jouets/123456.htm">Voir l'annonce</a>`;
    const [fact] = readMailOf('noreply@leboncoin.fr', {
      subject: 'Votre colis pour la commande Brass bell a bien été reçu',
      html,
    });

    expect(fact).toEqual({
      site: 'leboncoin',
      side: 'sale',
      itemId: '123456',
      stage: 'delivered',
      timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Delivered'}],
    });
  });

  it("read Leboncoin's 2020 order summary as a purchase, keyed by the mail", () => {
    const html = `<img src="https://img4.leboncoin.fr/ad-thumb/abc.jpg"><p>Brass bell</p><p>20 €</p>
      <p>Total payé</p><p>24.97 €</p>`;
    const [fact] = readMailOf('noreply@leboncoin.fr', {
      subject: 'Récapitulatif de votre commande de l’article Brass bell sur leboncoin',
      html,
    });

    expect(fact).toMatchObject({
      site: 'leboncoin',
      side: 'purchase',
      id: 'mail-1000000000000000001',
      title: 'Brass bell',
      price: 2497,
      photo: 'https://img4.leboncoin.fr/ad-thumb/abc.jpg',
      stage: 'done',
    });
  });

  it("read Vinted's receipt as a purchase, tied to its order by the transaction number", () => {
    const html = `<p>Vendeur</p><p>example_seller</p><p>Commande</p><p>Brass bell</p><p>Montant payé</p><p>12,65 €</p>
      <p>Article</p><p>10,00 €</p><p>N° de transaction</p><p>1234567890</p>`;

    expect(readMailOf('no-reply@vinted.fr', {subject: 'Ton reçu pour la commande « Brass bell »', html})).toEqual([
      {
        site: 'vinted',
        side: 'purchase',
        orderId: '1234567890',
        title: 'Brass bell',
        price: 1265,
        currency: 'EUR',
        person: 'example_seller',
        createdAt: '2026-03-02T09:00:00.000Z',
        // Months old: long over.
        stage: 'done',
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Paid'}],
      },
    ]);
  });
});
