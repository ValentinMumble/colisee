// The mail readers of shops Colisée also reads on their sites (Alltricks, Tradeinn, Matériel Vélo, Helidigital, Origin
// Hobbies) against small made-up mails shaped like each shop's own (no real orders, names or numbers), sent through the
// readers' table as api/capture.ts sends a mail from scripts/mail-watch.py.
import {describe, expect, it} from 'vitest';
import {readMailOf} from './mails.js';

/** Yesterday: a mail this recent keeps its own stage (an older order is settled as done). */
const recent = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

/** A day as WooCommerce writes it in its order heading ("March 2, 2026"), in UTC like `recent`'s own day. */
const wooDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', {month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'});

/** Lines as Alltricks lays them out: one block each. */
const paragraphs = (...lines: string[]) => lines.map(line => `<p>${line}</p>`).join('');

describe('Alltricks', () => {
  /** One seller's part of the order: its number, its items (with or without a picture), its way of delivery. */
  const part = (number: string, items: [string, string, string, string?][], way: string) =>
    paragraphs('Articles expédiés par', 'Alltricks', 'Numéro de la commande', ':', number) +
    items
      .map(
        ([name, unit, total, photo]) =>
          (photo ? `<img src="${photo}"><img src="https://media.alltricks.com/brand/normal/logo.jpg">` : '') +
          paragraphs(name, 'Prix :', unit, '|', 'Quantité :', '1', '|', 'Total :', total),
      )
      .join('') +
    paragraphs(
      'Date de livraison estimée',
      'Dès demain',
      'Mode de livraison',
      way,
      'Adresse de livraison',
      '1 rue Exemple',
    );

  it('reads the order as the site keys it, priced before store credit, its membership part left out', () => {
    const html =
      paragraphs('Commande n°', '260301T012345678', 'Merci pour votre commande !', "QU'Y-A-T-IL DANS MA COMMANDE ?") +
      part(
        '260301T012345678A',
        [
          ['Pneu Route Exemple 700x28', '40,00 €', '40,00 €', 'https://media.alltricks.com/medium/tyre.jpg'],
          ['Fond de jante Exemple', '5,50 €', '5,50 €', 'https://media.alltricks.com/medium/tape.jpg'],
        ],
        'Mondial Relay',
      ) +
      part('260301T012345678B', [['ALLTRICKS PREMIUM – 1 AN', '7,77 €', '7,77 €']], 'Envoi par mail') +
      paragraphs(
        'Total du panier',
        ':',
        '53,27 €',
        'Cagnotte premium',
        ':',
        '- 2,00 €',
        'Frais de livraison:',
        'Offert',
        'Total de la commande',
        ':',
        '51,27 €',
      );
    const [order] = readMailOf('service-client@alltricks.com', {
      subject: 'Votre commande est confirmée !',
      html,
      date: recent,
    });

    expect(order).toMatchObject({
      site: 'alltricks',
      side: 'purchase',
      id: '260301T012345678',
      title: 'Pneu Route Exemple 700x28 + 1 more',
      photo: 'https://media.alltricks.com/medium/tyre.jpg',
      price: 4550,
      currency: 'EUR',
      carrier: 'Mondial Relay',
      stage: 'paid',
    });
    expect(order.items).toEqual([
      {name: 'Pneu Route Exemple 700x28', price: 4000},
      {name: 'Fond de jante Exemple', price: 550},
    ]);
  });

  it('gives nothing for the membership bought alone', () => {
    const html =
      paragraphs('Commande n°', '260301T012345679') +
      part('260301T012345679A', [['ALLTRICKS PREMIUM – 1 AN', '7,77 €', '7,77 €']], 'Envoi par mail') +
      paragraphs('Total de la commande', ':', '7,77 €');

    expect(readMailOf('service-client@alltricks.fr', {subject: 'Votre commande est confirmée !', html})).toEqual([]);
  });
});

describe('Tradeinn', () => {
  it('reads an older order mail, its totals labelled in a row and the total last', () => {
    const html = `
      <p>Numéro de commande: 12345678</p>
      <p>Mode de livraison: MONDIAL RELAY</p>
      <img src="https://storage.googleapis.com/tradeinn-images/images/mail_resp/logos/bikeinn-vf.jpg">
      <img src="https://storage.googleapis.com/tradeinn-images/images/products_image/10000/mini/100000001.jpg">
      <p>EXAMPLE Chain lube 250ml Red / Blue One Size</p><p>Ref: 1000001</p><p>Quantité: 1</p>
      <p>41.00 EUR</p><p>(41.00 EUR /u)</p>
      <img src="https://storage.googleapis.com/tradeinn-images/images/products_image/10000/mini/100000002.jpg">
      <p>EXAMPLE Chain link 11s One Size</p><p>Ref: 1000002</p><p>Quantité: 1</p>
      <p>12.00 EUR</p><p>(12.00 EUR /u)</p>
      <p>Prix produit(s)</p><p>Frais de port</p><p>Remise</p><p>Assurance Expédition</p><p>PRIX TOTAL</p>
      <p>53.00 EUR</p><p>3.10 EUR</p><p>EUR</p><p>{seguro_route} EUR</p><p>56.10 EUR</p>
      <p>La date de livraison estimée n'est qu'une référence.</p>`;
    const [order] = readMailOf('noreply@tradeinn.com', {
      subject: 'Votre commande Bikeinn numero 12345678 est confirmée',
      html,
      date: recent,
    });

    expect(order).toMatchObject({
      site: 'tradeinn',
      id: '12345678',
      title: 'EXAMPLE Chain lube 250ml Red / Blue One Size + 1 more',
      photo: 'https://storage.googleapis.com/tradeinn-images/images/products_image/10000/mini/100000001.jpg',
      price: 5610,
      carrier: 'Mondial Relay',
      stage: 'paid',
    });
  });

  it('reads a newer one, each total over its amount and each size after a "/"', () => {
    const html = `
      <p>Order number: 87654321</p><p>Shipping method: SEUR</p>
      <p>EXAMPLE Gravel tyre Tubeless 700C x 40/ 700C x 40</p><p>Ref: 2000001</p><p>Quantity: 2</p>
      <p>66.00 EUR</p><p>(33.00 EUR /u)</p>
      <p>Product price (s)</p><p>66.00 EUR</p><p>Shipping costs</p><p>3.10 EUR</p><p>Discount</p><p>-0.40 EUR</p>
      <p>TOTAL PRICE</p><p>68.70 EUR</p><p>View my order</p>`;
    const [order] = readMailOf('noreply@mkt.tradeinn.com', {
      subject: 'Your order 87654321 Bikeinn has been confirmed',
      html,
      date: recent,
    });

    expect(order).toMatchObject({
      site: 'tradeinn',
      id: '87654321',
      title: 'EXAMPLE Gravel tyre Tubeless 700C x 40 700C x 40',
      price: 6870,
      carrier: 'Seur',
    });
  });

  it('reads a "sent" mail as the stage and parcel alone, for the order it already has', () => {
    const [order] = readMailOf('noreply@tradeinn.com', {
      subject: 'Votre commande 12345678 a été expédiée',
      html: `<p>Numéro de commande: 12345678</p>
        <a href="https://www.mondialrelay.fr/suivi-de-colis?codeMarque=ES&amp;numeroExpedition=87650001">Suivre</a>`,
      date: recent,
    });

    expect(order).toMatchObject({
      site: 'tradeinn',
      id: '12345678',
      stage: 'shipped',
      carrier: 'Mondial Relay',
      trackingNumber: '87650001',
    });
    expect(order.title).toBeUndefined();
    expect(order.price).toBeUndefined();
  });

  it('gives nothing for a newsletter', () => {
    expect(
      readMailOf('news@mkt.tradeinn.com', {subject: 'Les meilleures offres de la semaine', html: '<p>-20 %</p>'}),
    ).toEqual([]);
  });
});

describe('Matériel Vélo', () => {
  it('reads an order mail by its reference, each item without its options and at the price paid', () => {
    const html = `
      <p>Retrouvez ci-dessous les détails de votre nouvelle commande ayant pour référence QWERTYUIO en date du 02/03/2026 :</p>
      <p>Détails des articles :</p>
      <img src="https://via.placeholder.com/80x80">
      <p>Chaîne vélo Exemple 11v (Coloris : argent - Compatibilité vitesses : 11v)</p><p>Référence : 1000001</p>
      <p>x1</p><p>36,00€</p><p>VOIR</p>
      <img src='https://www.materiel-velo.com/1000-cart_default/cassette.jpg'>
      <p>Cassette vélo Exemple 11-32</p><p>Référence :1000002</p><p>x1</p><p>80,00€</p><p>64,00€</p><p>VOIR</p>
      <p>Frais de livraison</p><p>0,99 €</p><p>Bon de réduction</p><p>0,00 €</p>
      <p>Montant total de votre commande</p><p>100,99 €</p>`;
    const [order] = readMailOf('contact@shop.materiel-velo.com', {
      subject: 'Votre commande QWERTYUIO est validée',
      html,
      date: recent,
    });

    expect(order).toMatchObject({
      site: 'materielvelo',
      id: 'QWERTYUIO',
      title: 'Cassette vélo Exemple 11-32 + 1 more',
      photo: 'https://www.materiel-velo.com/1000-cart_default/cassette.jpg',
      price: 10099,
      stage: 'paid',
    });
    expect(order.items).toEqual([
      {name: 'Chaîne vélo Exemple 11v', price: 3600},
      {name: 'Cassette vélo Exemple 11-32', price: 6400},
    ]);
  });

  it('reads the newer layout, its total on the same line', () => {
    const html = `
      <p>Retrouvez ci-dessous les détails de votre nouvelle commande ayant pour référence ASDFGHJKL en date du 02/03/2026</p>
      <p>Ruban de cintre Exemple (Coloris : noir)</p><p>Référence :1000003</p><p>x1</p><p>19,90 €</p><p>VOIR</p>
      <p>Frais de livraison : 0,00 €</p><p>Montant total de votre commande : 19,90 €</p>`;
    const [order] = readMailOf('contact@materiel-velo.com', {subject: 'Votre commande ASDFGHJKL est validée', html});

    expect(order).toMatchObject({site: 'materielvelo', id: 'ASDFGHJKL', title: 'Ruban de cintre Exemple', price: 1990});
  });

  it('gives nothing for a newsletter', () => {
    expect(
      readMailOf('news@materiel-velo.com', {subject: 'Les soldes commencent', html: "<p>Jusqu'à -50 %</p>"}),
    ).toEqual([]);
  });
});

describe('Helidigital', () => {
  it('reads an older order mail by its id, without the zeros it is padded with', () => {
    const html = `
      <p>Commande: #012345 passée le 02-03-2026 10:00:00</p>
      <table>
        <tr><td>Référence</td><td>Produit</td><td>Prix unitaire</td><td>Quantité</td><td>Prix total TTC</td></tr>
        <tr><td>EX100</td><td>EX100 Example rotor set</td><td>5,50 €</td><td>2</td><td>11,00 €</td></tr>
        <tr><td>EX200</td><td>EX200 Example screw kit</td><td>3,00 €</td><td>1</td><td>3,00 €</td></tr>
      </table>
      <table><tr><td>Frais d'expédition</td><td>4,10 €</td></tr><tr><td>Total TTC</td><td>18,10 €</td></tr></table>
      <p>Helidigital réalisé avec PrestaShop™</p>`;
    const [order] = readMailOf('contact@helidigital.com', {
      subject: '[Helidigital] Confirmation de commande',
      html,
      date: recent,
    });

    expect(order).toMatchObject({
      site: 'helidigital',
      id: '12345',
      title: 'EX100 Example rotor set + 1 more',
      price: 1810,
      stage: 'paid',
    });
    expect(order.items).toEqual([
      {name: 'EX100 Example rotor set', price: 1100},
      {name: 'EX200 Example screw kit', price: 300},
    ]);
  });

  it('reads a newer one by the reference it names, as the site gives it with the order', () => {
    const html = `
      <p>Détails de la commande</p>
      <p>Commande : QWERTYUIO passée le 02/03/2026 10:00:00</p>
      <table><tr><td>EX300</td><td>EX300 Example battery -</td><td>14,20 €</td><td>1</td><td>14,20 €</td></tr></table>
      <table><tr><td>Total payé</td><td>21,30 €</td></tr></table>`;
    const [order] = readMailOf('support@helidigital.com', {
      subject: '[HELIDIGITAL] Confirmation de commande',
      html,
      date: recent,
    });

    expect(order).toMatchObject({
      site: 'helidigital',
      id: 'QWERTYUIO',
      title: 'EX300 Example battery',
      price: 2130,
      stage: 'paid',
    });
  });
});

describe('Origin Hobbies', () => {
  /** A WooCommerce row: the item's name (with its options under it), quantity and price. */
  const row = (name: string, price: string, classes = 'order_item') =>
    `<tr class="${classes}"><td class="td">${name}</td><td class="td">1</td>` +
    `<td class="td"><span class="woocommerce-Price-amount amount">${price}&nbsp;<span>€</span></span></td></tr>`;
  const table = (heading: string) => `
    <h2>${heading}</h2>
    <table class="td">
      <thead><tr><th class="td">Product</th><th class="td">Quantity</th><th class="td">Price</th></tr></thead>
      <tbody>
        ${row('Example tail motor', '21.00')}
        ${row(
          'Example Combo Kit<span> - </span>Yellow<ul class="wc-item-meta"><li><strong>Color:</strong> <p>Yellow</p></li></ul>',
          '300.00',
          'order_item wooco-cart-item wooco-cart-parent',
        )}
        ${row('Example Combo Kit &rarr; Example ESC', '70.00', 'order_item wooco-cart-item wooco-cart-child')}
      </tbody>
      <tfoot>
        <tr><th class="td">Subtotal:</th><td class="td">321.00 €</td></tr>
        <tr><th class="td">Shipping:</th><td class="td">6.00 € via Letter Post</td></tr>
        <tr><th class="td">Total:</th><td class="td">327.00 € (includes 54.50 € VAT)</td></tr>
      </tfoot>
    </table>
    <p>Powered by WooCommerce</p>`;

  it('reads a received order, each part of a combo by its own name', () => {
    const [order] = readMailOf('info@originhobbies.com', {
      subject: 'Your OriginHobbies order has been received!',
      html: table(`[Order #1234] (${wooDay(recent)})`),
      date: recent,
    });

    expect(order).toMatchObject({
      site: 'originhobbies',
      id: '1234',
      title: 'Example Combo Kit - Yellow + 2 more',
      price: 32700,
      stage: 'paid',
      timeline: [{at: recent, label: 'Paid'}],
    });
    expect(order.items).toEqual([
      {name: 'Example tail motor', price: 2100},
      {name: 'Example Combo Kit - Yellow', price: 30000},
      {name: 'Example ESC', price: 7000},
    ]);
  });

  it('reads a complete order as sent, with its parcel from the tracking plugin', () => {
    const tracking = `
      <h2>Tracking Information</h2>
      <span class="tracking_provider">GLS Europe</span>
      <a class="tracking_number" href="https://originhobbies.com/ts-shipment-tracking/?tracking=900000000001">900000000001</a>`;
    const [order] = readMailOf('info@originhobbies.com', {
      subject: 'Your OriginHobbies order is now complete',
      html: tracking + table('[Order #1234] (March 1, 2026)'),
      date: recent,
    });

    expect(order).toMatchObject({
      id: '1234',
      stage: 'shipped',
      carrier: 'GLS Europe',
      trackingNumber: '900000000001',
      trackingUrl: 'https://originhobbies.com/ts-shipment-tracking/?tracking=900000000001',
      timeline: [{at: recent, label: 'Shipped'}],
    });
  });

  it('adds no step for the order mail sent again on a later day', () => {
    const [order] = readMailOf('info@originhobbies.com', {
      subject: 'Your OriginHobbies order has been received!',
      html: table('[Order #1234] (March 1, 2026)'),
      date: recent,
    });

    expect(order).toMatchObject({id: '1234', price: 32700, timeline: []});
  });

  it('gives nothing for a mail from a person at the shop', () => {
    expect(
      readMailOf('someone@originhobbies.com', {
        subject: '[OriginHobbies] : commande #1234',
        text: 'Bonjour,\nNous vous proposons une autre expédition.\n> Total : 41.00 €',
      }),
    ).toEqual([]);
  });
});
