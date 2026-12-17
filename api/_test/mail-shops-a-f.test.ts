// The readers of shops A to F against small made-up mails, shaped like each shop's own (no real orders, names or
// numbers), sent through the readers' table as api/capture.ts sends a mail from scripts/mail-watch.py.
import {describe, expect, it} from 'vitest';
import {readMailOf} from './mails.js';

/** Yesterday: a mail this recent keeps its own stage (an older order is settled as done). */
const recent = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

describe('adidas', () => {
  it('reads the order, then ends it as cancelled once the return is on its way', () => {
    const items = `
      <p><img src="https://assets.adidas.com/images/w_142/runner.jpg"></p>
      <p>Chaussure Test Runner</p><p>90,00 €</p><p>Couleurs: Core Black</p><p>Taille: 42</p><p>Quantité: 1</p>
      <p>Total</p><p>90,00 €</p>`;
    const [order] = readMailOf('adidas@fr-info.adidas.com', {
      subject: 'Nous avons bien reçu votre commande adidas.',
      html: `<p>Numéro De La Commande: AFR10000001</p>${items}`,
      date: recent,
    });
    expect(order).toMatchObject({
      id: 'adidas.com/AFR10000001',
      shop: 'adidas',
      title: 'Chaussure Test Runner',
      photo: 'https://assets.adidas.com/images/w_142/runner.jpg',
      price: 9000,
      currency: 'EUR',
      stage: 'paid',
    });
    const [returned] = readMailOf('adidas@fr-info.adidas.com', {
      subject: 'Ton retour est en route vers notre entrepôt',
      html: `<p>Commande N°: AFR10000001</p>${items}`,
      date: recent,
    });
    expect(returned).toMatchObject({id: 'adidas.com/AFR10000001', stage: 'cancelled'});
  });
});

describe('Bandcamp', () => {
  it('reads a record by its transaction, and leaves out music to download and the "on its way" mail', () => {
    const html = `
      <table class="buyeritems"><tr>
        <td><img src="https://f4.bcbits.com/img/0000000001_37.jpg"></td>
        <td><div><strong>Night Songs, Night Songs LP</strong>, by The Example Band</div>
          <div>Record/Vinyl + Digital Album</div><div><span>€18.00<small>EUR</small></span></div></td>
      </tr></table>
      <table id="summary"><tr><td>Subtotal:</td><td>18.00</td></tr><tr><td>Total:</td><td>€24.00</td><td>EUR</td></tr></table>
      <a href="https://bandcamp.com/help/physical_orders?payment_id=1234567&amp;sig=abc">order details</a>`;
    const [fact] = readMailOf('noreply@bandcamp.com', {
      name: 'Bandcamp / Example Records',
      subject: 'Thank you!',
      html,
      date: recent,
    });
    expect(fact).toMatchObject({
      id: 'bandcamp.com/1234567',
      shop: 'Bandcamp',
      person: 'Example Records',
      title: 'The Example Band - Night Songs',
      photo: 'https://f4.bcbits.com/img/0000000001_37.jpg',
      price: 2400,
      currency: 'EUR',
      stage: 'paid',
    });
    const shipped = readMailOf('noreply@bandcamp.com', {
      subject: 'Your order from Example Records is on its way!',
      html: '<p>Example Records shipped your order:</p><p>Night Songs: Night Songs LP, by The Example Band</p>',
    });
    expect(shipped).toEqual([]);
    const download = readMailOf('noreply@bandcamp.com', {
      name: 'Bandcamp / Example Records',
      subject: 'Thank you!',
      html: html.replace('Night Songs, Night Songs LP', 'Night Songs').replace('help/physical_orders', 'download'),
      date: recent,
    });
    expect(download).toEqual([]);
  });
});

describe('Bike-Mailorder', () => {
  it('reads the order without its free gift, and the shipment number of the shipping mail', () => {
    const [order] = readMailOf('feedback@bike-mailorder.de', {
      subject: 'Nous avons bien reçu ta commande',
      html: `
        <p>Numéro de commande: 1000001</p><p>Aperçu des produits:</p>
        <p>Example Brand</p><p>Test Saddle - Noir</p><p>sw10000</p><p>Quantité: 1x</p><p>Prix: 80,00 €*</p>
        <p>Free Gift</p><p>GiftFree</p><p>Quantité: 1x</p><p>Prix: -5,00 €*</p>
        <p>Somme totale:</p><p>inkl. % MwSt.</p><p>84,90 € *</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      id: 'bike-mailorder.de/1000001',
      shop: 'Bike-Mailorder',
      title: 'Example Brand Test Saddle - Noir',
      price: 8490,
      stage: 'paid',
    });
    const [shipped] = readMailOf('feedback@bike-mailorder.de', {
      subject: 'Order number 1000001',
      html: '<p>It will be taken over with the shipment number</p><p>123456789 and sent to you.</p><p>https://activetracing.dhl.com/</p>',
      date: recent,
    });
    expect(shipped).toMatchObject({
      id: 'bike-mailorder.de/1000001',
      stage: 'shipped',
      carrier: 'DHL',
      trackingNumber: '123456789',
    });
  });
});

describe('Bike24', () => {
  it('reads each item above its options, quantity and price, and the total', () => {
    const [fact] = readMailOf('noreply@bike24.net', {
      subject: 'BIKE24 - Accusé de réception commande n° 200000001 du 01.03.2026',
      html: `
        <p>Numéro de commande :</p><p>200000001</p><p>Aperçu de vos articles</p>
        <img src="https://images.bike24.com/media/80/i/mb/aa/tool.jpg">
        <p>Example Multi Tool</p><p>Nombre: 1</p><p>12,00 EUR</p>
        <img src="https://images.bike24.com/media/80/i/mb/bb/gloves.jpg">
        <p>Example Gloves</p><p>Taille: L</p><p>Nombre: 1</p><p>25,00 EUR</p>
        <p>Frais de port</p><p>4,99 EUR</p><p>Total (6,00 EUR TVA comprise)</p><p>41,99 EUR</p>`,
    });
    expect(fact).toMatchObject({
      id: 'bike24.com/200000001',
      shop: 'Bike24',
      title: 'Example Gloves + 1 more',
      photo: 'https://images.bike24.com/media/80/i/mb/bb/gloves.jpg',
      price: 4199,
      items: [
        {name: 'Example Multi Tool', price: 1200},
        {name: 'Example Gloves', price: 2500},
      ],
    });
  });
});

describe('BrickLink', () => {
  const order = `Order ID: #10000001

--------------------------------------
Order Summary:
--------------------------------------
Total: EUR 2.10
Shipping: EUR 3.60
Grand Total: EUR 5.70
--------------------------------------
Items in Order:
--------------------------------------
*Batch #1 (submitted Mar 2, 2026 09:52)
[Used] Black Example Plate 2 x 4  (x4) ..... EUR 0.39 each = EUR 1.56
[New] Orange Example Pin  (x4) ..... EUR 0.134 each = EUR 0.536

--------------------------------------
Seller Information:
--------------------------------------
BrickLink Store Name: EXAMPLE BRICKS`;

  it('reads the order, its parts and its grand total, then moves it on once shipped', () => {
    const [bought] = readMailOf('blservice@bricklink.com', {
      subject: 'BrickLink Order #10000001 - Some One Has Purchased from EXAMPLE BRICKS',
      text: order,
      date: recent,
    });
    expect(bought).toMatchObject({
      site: 'shop',
      id: 'bricklink.com/10000001',
      shop: 'BrickLink',
      person: 'EXAMPLE BRICKS',
      title: 'Black Example Plate 2 x 4 + 1 more',
      items: [
        {name: 'Black Example Plate 2 x 4', price: 156},
        {name: 'Orange Example Pin', price: 54},
      ],
      price: 570,
      currency: 'EUR',
      stage: 'paid',
    });
    const [shipped] = readMailOf('noreply@bricklink.com', {
      subject: 'BrickLink Order #10000001 Has Been Shipped',
      text: 'Your parcel left today. Thank you!',
      date: recent,
    });
    expect(shipped).toMatchObject({id: 'bricklink.com/10000001', stage: 'shipped'});
    expect(shipped.title).toBeUndefined();
  });

  it('leaves out an order with no grand total yet, and messages about one', () => {
    const noTotal = order.replace(/^Grand Total.*$/m, '');
    const subject = 'BrickLink Order #10000001 - Some One Buys LEGO(R) From Example';
    expect(readMailOf('service@bricklink.com', {subject, text: noTotal, date: recent})).toEqual([]);
    for (const about of ['Re: Invoice for BrickLink Order #10000001', 'Regarding BrickLink Order #10000001'])
      expect(readMailOf('service@bricklink.com', {subject: about, text: order, date: recent})).toEqual([]);
  });
});

describe('dbrand', () => {
  it('reads its receipt and its "released" mail, and leaves a mail in Shopify layout to that reader', () => {
    const [receipt] = readMailOf('robots@dbrand.com', {
      subject: 'Receipt for Order #100001',
      html: `
        <p>Order Number //</p><p>#100001</p><p>Products //</p><p>Device</p><p>Area</p><p>Material</p><p>Price</p>
        <p>Example Phone 5</p><p>Back Skin</p><p>Matte Black</p><p>Logo Cutout: No Logo Cutout</p><p>$10.00</p><p>x 1</p>
        <p>Totals //</p><p>Order Total</p><p>$15.00</p>`,
      date: recent,
    });
    expect(receipt).toMatchObject({
      id: 'dbrand.com/100001',
      shop: 'dbrand',
      title: 'Example Phone 5 Back Skin Matte Black',
      price: 1500,
      currency: 'USD',
      stage: 'paid',
    });
    const [released] = readMailOf('admin@dbrand.com', {
      subject: 'Order #100001',
      html: '<p>Your order was released from our warehouse this morning.</p>',
      date: recent,
    });
    expect(released).toMatchObject({id: 'dbrand.com/100001', stage: 'shipped'});
    const [shopify] = readMailOf('robots@dbrand.com', {
      subject: 'Order #100002 confirmed',
      html: '<span class="order-number__text">Order #100002</span><span class="order-list__item-title">Example Grip × 1</span>',
    });
    expect(shopify).toMatchObject({title: 'Example Grip'});
  });
});

describe('Discogs', () => {
  it('reads the order, its seller and its total, without the label in the title', () => {
    const [fact] = readMailOf('ordermessages@discogs.com', {
      subject: 'Invoice Sent - Order #100-1 - Example Album',
      html: `
        <p>Your Discogs Marketplace Order #100-1 from ExampleSeller has been updated to include shipping.</p>
        <p>Item</p><p>Price</p><p>Example Artist - Example Album (LP, Album) (Example Label - EX 001)</p>
        <p>Item ID: 1000</p><p>Condition: Mint (M)</p><p>€10.00</p>
        <p>Subtotal of Items:</p><p>€10.00</p><p>Shipping:</p><p>€4.00</p><p>Total for this Order:</p><p>€14.00</p>`,
      date: recent,
    });
    expect(fact).toMatchObject({
      id: 'discogs.com/100-1',
      shop: 'Discogs',
      person: 'ExampleSeller',
      title: 'Example Artist - Example Album (LP, Album)',
      price: 1400,
      stage: 'paid',
    });
  });
});

describe('Dr. Martens', () => {
  it('reads a web order and a store e-receipt', () => {
    const [order] = readMailOf('hello@e.drmartens.com', {
      subject: 'Dr. Martens Confirmation de la commande 10000001',
      html: `
        <p>Quantité</p><p>Prix unitaire</p><p>Total</p><p>Chaussures Example en Cuir</p><p>Code Produit:</p>
        <p>10000001</p><img src="https://i1.adis.ws/i/drmartens/10000001.80.jpg"><p>Total:</p><p>150,00 €</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      id: 'drmartens.com/10000001',
      title: 'Chaussures Example en Cuir',
      photo: 'https://i1.adis.ws/i/drmartens/10000001.80.jpg',
      price: 15000,
      stage: 'paid',
    });
    const [receipt] = readMailOf('e-receipt@drmartens.com', {
      subject: 'Your Dr Martens E-Receipt',
      html: `
        <p>Receipt No: 001-002-00000001</p><p>ITEM NAME SIZE QTY PRICE TOTAL</p>
        <p>EXAMPLE BOOT 080 1 €150.00 €135.00</p><p>Total €135.00</p>`,
    });
    expect(receipt).toMatchObject({
      id: 'drmartens.com/001-002-00000001',
      shop: 'Dr. Martens',
      title: 'Example Boot',
      price: 13500,
      stage: 'done',
    });
  });
});
