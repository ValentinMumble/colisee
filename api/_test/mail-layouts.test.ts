// The layouts many shops share (api/_lib/mail/layouts.ts) against small made-up mails shaped like theirs (no real
// orders, names or numbers), read as api/capture.ts reads a mail from scripts/mail-watch.py.
import {describe, expect, it} from 'vitest';
import {readMailOf} from './mails.js';

describe('PrestaShop', () => {
  const html = `
    <a href="https://www.example-surf.fr/"><img src="cid:logo@example-surf.fr"></a>
    <p>Merci d'avoir effectué vos achats sur Example Surf !</p>
    <p>Commande : QWERTYUIO passée le 02/03/2026 10:00:00</p>
    <table>
      <tr><th>Référence</th><th>Produit</th><th>Prix unitaire</th><th>Quantité</th><th>Prix total</th></tr>
      <tr>
        <td>WAX-01</td><td><strong>Wax Cool</strong></td><td>3,00 €</td><td>2</td><td>6,00 €</td>
      </tr>
      <tr>
        <td>BRD-07</td>
        <td><strong>Board Seven - Couleur : Vert- Taille : 7</strong><!-- review widget <x> --><div>4</div><div>avis</div></td>
        <td>220,00 €</td><td>200,00 €</td><td>1</td><td>200,00 €</td>
      </tr>
    </table>
    <table>
      <tr><td>Produits</td><td>206,00 €</td></tr>
      <tr><td>Livraison</td><td>9,90 €</td></tr>
      <tr><td>Total payé</td><td>215,90 €</td></tr>
    </table>
    <p>Example Surf powered by <a href="https://www.prestashop-project.org/">PrestaShop</a></p>`;

  it('reads an order confirmation: the reference, each item without its options, and the total paid', () => {
    const [fact] = readMailOf('shop@example-surf.fr', {
      name: 'Example Surf',
      subject: '[Example Surf] Confirmation de commande',
      html,
    });

    expect(fact).toMatchObject({
      site: 'shop',
      side: 'purchase',
      id: 'example-surf.fr/QWERTYUIO',
      shop: 'Example Surf',
      title: 'Board Seven + 1 more',
      price: 21590,
      currency: 'EUR',
      timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Paid'}],
    });
    expect(fact.items).toEqual([
      {name: 'Wax Cool', price: 600},
      {name: 'Board Seven', price: 20000},
    ]);
  });

  it('gives nothing for a mail that names no item ("Paiement accepté", "Expédié")', () => {
    const notice = `
      <p>Merci d'avoir effectué vos achats sur Example Surf !</p>
      <p>Le paiement pour votre commande ayant pour référence QWERTYUIO a bien été effectué.</p>
      <p>Powered by <a href="https://www.prestashop.com/">PrestaShop</a></p>`;

    expect(readMailOf('shop@example-surf.fr', {subject: '[Example Surf] Paiement accepté', html: notice})).toEqual([]);
  });
});

describe('WooCommerce', () => {
  const html = `
    <a href="https://example-heli.co.uk/"><img src="https://example-heli.co.uk/wp-content/uploads/logo.png"></a>
    <h2>Tracking Information</h2>
    <p>Shipped</p>
    <img src="https://example-heli.co.uk/wp-content/uploads/ast-shipping-providers/gls.png">
    <p>GLS Europe</p>
    <p>903000111222</p>
    <a href="https://example-heli.co.uk/ts-shipment-tracking/?tracking=903000111222">Track Your Order</a>
    <h2>[Order #4521] (2 March 2026)</h2>
    <table class="td">
      <thead><tr><th class="td">Product</th><th class="td">Quantity</th><th class="td">Price</th></tr></thead>
      <tbody>
        <tr class="order_item">
          <td class="td"><img src="https://example-heli.co.uk/wp-content/uploads/rotor.jpg"> Rotor head
            <ul class="wc-item-meta"><li><strong class="wc-item-meta-label">Colour:</strong> <p>Red</p></li></ul></td>
          <td class="td">1</td>
          <td class="td"><span class="woocommerce-Price-amount amount"><span class="woocommerce-Price-currencySymbol">£</span>40.00</span></td>
        </tr>
        <tr class="order_item wooco-cart-item wooco-cart-parent">
          <td class="td">Starter kit</td><td class="td">1</td><td class="td">£120.00</td>
        </tr>
        <tr class="order_item wooco-cart-item wooco-cart-child">
          <td class="td">Starter kit → Battery</td><td class="td">1</td><td class="td">£30.00</td>
        </tr>
      </tbody>
      <tfoot>
        <tr><th class="td" scope="row" colspan="2">Subtotal:</th><td class="td">£160.00</td></tr>
        <tr><th class="td" scope="row" colspan="2">Shipping:</th><td class="td">£9.99 <small>via Tracked</small></td></tr>
        <tr><th class="td" scope="row" colspan="2">Total:</th><td class="td">£169.99 <small>(includes £28.33 VAT)</small></td></tr>
      </tfoot>
    </table>
    <p>Built with WooCommerce</p>`;

  it('reads the items (not a bundle part), the total in its currency, and the tracking plugin parcel', () => {
    const [fact] = readMailOf('shop@example-heli.co.uk', {
      name: 'EXAMPLE-HELI.CO.UK',
      subject: 'Your Example Heli order is now complete',
      html,
    });

    expect(fact).toMatchObject({
      id: 'example-heli.co.uk/4521',
      shop: 'Example Heli',
      title: 'Starter kit + 1 more',
      price: 16999,
      currency: 'GBP',
      carrier: 'GLS Europe',
      trackingNumber: '903000111222',
      timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Shipped'}],
    });
    expect(fact.items).toEqual([
      {name: 'Rotor head', price: 4000},
      {name: 'Starter kit', price: 12000},
    ]);
  });
});

describe('Big Cartel', () => {
  it('reads each item from its link to the shop, with its picture and price, and the total', () => {
    const row = (slug: string, name: string, price: string) => `
      <tr>
        <td><a href="https://example-zine.bigcartel.com/product/${slug}"><img src="https://assets.bigcartel.com/product_images/1/${slug}.jpg"></a></td>
        <td><a href="https://example-zine.bigcartel.com/product/${slug}">${name}</a><p>A5</p></td>
        <td>${price}</td>
      </tr>`;
    const html = `
      <a href="https://example-zine.bigcartel.com"><img src="https://assets.bigcartel.com/theme_images/1/logo.png"></a>
      <p>Order number</p><p>#ABCD-123456</p>
      <table>${row('zine-1', 'Zine #1', '4,00 €')}${row('zine-2', 'Zine #2', '6,00 €')}</table>
      <table>
        <tr><td>Subtotal</td><td>10,00 €</td></tr>
        <tr><td>Shipping</td><td>3,00 €</td></tr>
        <tr><td>Total</td><td>13,00 €</td></tr>
      </table>`;
    const [fact] = readMailOf('shop@bigcartel.email', {name: 'Example Zine', subject: 'Your order #ABCD-123456', html});

    expect(fact).toMatchObject({
      id: 'example-zine.bigcartel.com/ABCD-123456',
      shop: 'Example Zine',
      title: 'Zine #2 + 1 more',
      photo: 'https://assets.bigcartel.com/product_images/1/zine-2.jpg',
      price: 1300,
      currency: 'EUR',
    });
    expect(fact.items).toEqual([
      {name: 'Zine #1', price: 400},
      {name: 'Zine #2', price: 600},
    ]);
  });
});

describe('Magento', () => {
  const html = `
    <p>Votre commande #1000054321</p>
    <table class="email-items">
      <thead><tr><th class="item-info">Articles</th><th class="item-qty">Qté</th><th class="item-price">Prix</th></tr></thead>
      <tbody>
        <tr>
          <td class="item-info"><p class="product-name">Hélice 5 pouces</p><p class="sku">SKU: HEL-5</p></td>
          <td class="item-qty">4</td>
          <td class="item-price"><span class="label">HT:</span> <span class="price">8,00 €</span>
            <br><span class="label">TTC:</span> <span class="price">9,60 €</span></td>
        </tr>
        <tr>
          <td class="item-info"><p class="product-name">Batterie 4S</p><p class="sku">SKU: BAT-4S</p></td>
          <td class="item-qty">1</td>
          <td class="item-price"><span class="price">25,00 €</span></td>
        </tr>
      </tbody>
      <tfoot class="order-totals">
        <tr class="subtotal"><th>Sous-total</th><td><span class="price">34,60 €</span></td></tr>
        <tr class="grand_total"><th><strong>Total (HT)</strong></th><td><strong><span class="price">33,00 €</span></strong></td></tr>
        <tr class="grand_total_incl"><th><strong>Total (TTC)</strong></th><td><strong><span class="price">39,60 €</span></strong></td></tr>
      </tfoot>
    </table>`;

  it('reads an order: its number, each item at its price with tax, and the total with tax', () => {
    const [fact] = readMailOf('boutique@example-drones.fr', {
      name: 'Example Drones',
      subject: 'Confirmation de votre commande Example Drones',
      html,
    });

    expect(fact).toMatchObject({
      site: 'shop',
      side: 'purchase',
      id: 'example-drones.fr/1000054321',
      shop: 'Example Drones',
      title: 'Batterie 4S + 1 more',
      price: 3960,
    });
  });
});

describe('Shopify themes', () => {
  it("reads a parcel's mail: its carrier from the plain text's link, and no item, as it gives no price", () => {
    const [fact] = readMailOf('orders@example-vases.com', {
      name: 'Example Vases',
      subject: 'Une commande #1042 est en transit',
      date: new Date().toISOString(),
      html: `<a href="https://www.example-vases.com/_t/c/v3/abc">Voir votre commande</a>
        <p>Chronopost numéro de suivi: <a href="https://www.example-vases.com/_t/c/v3/def">XA000000001TS</a></p>
        <span class="order-list__item-title">Blue vase × 1</span>`,
      text: `Voir votre commande : https://www.example-vases.com/1/orders/abc
        Chronopost numéro de suivi: XA000000001TS
        https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=XA000000001TS`,
    });
    expect(fact).toMatchObject({
      id: 'example-vases.com/1042',
      stage: 'shipped',
      carrier: 'Chronopost',
      trackingNumber: 'XA000000001TS',
      trackingUrl: 'https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=XA000000001TS',
    });
    expect(fact.title).toBeUndefined();
  });

  it('read an item by its picture and quantity, and take the shop from its order page link', () => {
    const html = `
      <img src="https://cdn.example-mail.com/logo.png">
      <p>Order Confirmation</p>
      <p>Order No. #2041</p>
      <a href="https://example-mudguards.com/123/orders/abc/authenticate?key=1">View Order Status</a>
      <table><tr>
        <td><a href="https://example-mudguards.com/products/guard"><img src="https://cdn.shopify.com/s/files/1/products/guard.jpg"></a></td>
        <td><p>Rear Guard</p><p>Black</p><p>x 1</p></td>
        <td><p>25.00</p></td>
      </tr></table>
      <p>Subtotal</p><p>25.00</p><p>Shipping</p><p>3.50</p><p>Total excl. tax</p><p>23.00</p><p>Total</p><p>28.50</p>
      <img src="https://cdn.example-mail.com/mastercard.png"><p>Mastercard</p><p>28.50</p>`;
    const [fact] = readMailOf('shop@t.shopifyemail.com', {
      name: 'Example Mudguards',
      subject: 'Order #2041 confirmed',
      html,
    });

    expect(fact).toMatchObject({
      id: 'example-mudguards.com/2041',
      shop: 'Example Mudguards',
      title: 'Rear Guard',
      photo: 'https://cdn.shopify.com/s/files/1/products/guard.jpg',
      price: 2850,
      currency: 'EUR',
    });
  });

  it('take the last "Total" (items say it too), and a forwarded mail its shop from the "From:" line', () => {
    const html = `
      <p>---------- Forwarded message ---------<br>From: Example Lights &lt;<a href="mailto:hello@example-lights.se">hello@example-lights.se</a>&gt;<br>Subject: Order #3307 confirmed</p>
      <a href="https://example-lights.se/">Example Lights</a>
      <p>Your order number is 3307.</p>
      <img src="https://cdn.shopify.com/s/files/1/files/lamp.png"><p>Front Lamp - Black</p><p>Quantity: 1</p><p>Total: €29.00</p>
      <img src="https://cdn.shopify.com/s/files/1/files/belt.png"><p>Reflective Belt</p><p>Quantity: 2</p><p>Total: €44.00</p>
      <p>Subtotal: €73.00</p><p>Shipping: €0.00</p><p>Total: €73.00</p>`;
    const [fact] = readMailOf('me@example.org', {name: 'Me', subject: 'Fwd: Order #3307 confirmed', html});

    expect(fact).toMatchObject({
      id: 'example-lights.se/3307',
      shop: 'Example Lights',
      title: 'Reflective Belt + 1 more',
      photo: 'https://cdn.shopify.com/s/files/1/files/belt.png',
      price: 7300,
    });
    expect(fact.items).toEqual([
      {name: 'Front Lamp - Black', price: 2900},
      {name: 'Reflective Belt', price: 4400},
    ]);
  });

  it('read a table with no pictures, line by line', () => {
    const html = `
      <img src="https://cdn.shopify.com/s/files/1/files/logo.png">
      <p>Merci pour votre commande Example Cases !</p>
      <table>
        <tr><td>Produit</td><td>Quantité</td><td>Prix Unitaire</td></tr>
        <tr><td>Clear case - Grey</td><td>1</td><td>30.00 € TTC</td></tr>
        <tr><td>Button - Black</td><td>1</td><td>1.00 € TTC</td></tr>
        <tr><td>Livraison</td><td>5.00 EUR TTC</td></tr>
        <tr><td>Total</td><td>36.00 EUR TTC</td></tr>
      </table>`;
    const [fact] = readMailOf('shop@example-cases.fr', {
      name: 'Example Cases France',
      subject: 'Numéro de commande Example Cases : #FR1234567',
      html,
    });

    expect(fact).toMatchObject({id: 'example-cases.fr/FR1234567', title: 'Clear case - Grey + 1 more', price: 3600});
  });

  it('give nothing for a mail with no price ("Your order is on the way!")', () => {
    const html = `
      <img src="https://cdn.shopify.com/s/files/1/files/logo.png">
      <p>We are glad to report that all of the items from order EX12345 have now been shipped:</p>
      <img src="https://cdn.shopify.com/s/files/1/products/print.jpg"> 1x Square Print
      <p>The tracking number for these items is 1234567890.
      <a href="https://www.dhl.com/en/express/tracking.html?AWB=1234567890">Track</a></p>`;

    expect(
      readMailOf('shop@example-prints.com', {
        subject: 'Your order is on the way! Shipping confirmation for order EX12345',
        html,
      }),
    ).toEqual([]);
  });
});

describe('Wix', () => {
  it('reads its theme like a Shopify shop: the picture (shown twice), the item, its price after its quantity', () => {
    const html = `
      <p>Your order #2207 has been confirmed.</p>
      <p>Order # 2207</p>
      <img src="https://static.wixstatic.com/media/book.png"><img src="https://static.wixstatic.com/media/book.png">
      <p>A Book of Poems</p><p>SKU: 0001</p><p>Price: £12.00</p><p>Qty: 1</p><p>£12.00</p>
      <p>Subtotal</p><p>£12.00</p><p>Shipping</p><p>£4.00</p><p>Total</p><p>£16.00</p>`;
    const [fact] = readMailOf('shop@example-press.net', {
      name: 'Example Press',
      subject: 'Your order is confirmed (#2207)',
      html,
    });

    expect(fact).toMatchObject({
      id: 'example-press.net/2207',
      shop: 'Example Press',
      title: 'A Book of Poems',
      photo: 'https://static.wixstatic.com/media/book.png',
      price: 1600,
      currency: 'GBP',
    });
  });
});

describe('PayPal', () => {
  it('gives nothing for a receipt: the shop it paid sends its own mails', () => {
    const html = `<p>Vous avez envoyé un paiement d'un montant de €7,00 EUR à Example Shop</p>`;

    expect(
      readMailOf('service@paypal.fr', {
        subject: 'Avis de réception pour votre paiement en faveur de Example Shop',
        html,
      }),
    ).toEqual([]);
  });
});
