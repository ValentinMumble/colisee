// The mail readers of the shops Colisée also reads on their own sites (Amazon, Cdiscount, eBay, AliExpress, Banggood)
// against small made-up mails shaped like each shop's own (no real orders, names or numbers): each order is keyed as
// the site's own reader keys it, so the mail lands on the same order.
import {describe, expect, it} from 'vitest';
import {applyFact} from '../_lib/orders.js';
import {readMailOf} from './mails.js';

/** Yesterday: a mail this recent keeps its own stage (an older order is settled as done). */
const recent = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

/** An Amazon item as its 2025 mails show it: the full name in the picture's `alt`, the price in an `aria-label`. */
const amazonItem = (name: string, shown: string, amount: string, picture: string) => `
  <tr><td class="productImageTd"><a href="https://www.amazon.fr/gp/r.html?U=dp"><img class="productImage" width="122" src="https://m.media-amazon.com/images/I/${picture}._SS90_.jpg" alt="${name}"></a></td>
  <td><a href="https://www.amazon.fr/gp/r.html?U=dp">${shown}</a></td><td>Vendu par Example Seller</td><td>Quantité: 1</td>
  <td><span role="region" aria-label="{amount=${amount}, currencyCode={smallestAmount=0.01, code=EUR}, label=null, pricingIncrement=null}">${amount}<sup>€</sup></span></td></tr>`;

describe('Amazon', () => {
  it('reads the order mail by its number, with each item whole from its picture, and the total', () => {
    const [order] = readMailOf('auto-confirm@amazon.fr', {
      subject: 'Commandés : « Example 27" Screen... » et 1 article supplémentaire',
      html: `
        <p>Commandé</p><p>Expédié</p><p>Livré</p>
        <p><span>N° de commande</span> <span>‫402-1234567-1234567</span></p>
        <table>
          ${amazonItem('Example 27" Screen 4K - Test Model, HDMI 2.1', 'Example 27" Screen 4...', '199.99', 'screen')}
          ${amazonItem('Example Cable USB-C 2 m', 'Example Cable USB-C...', '5.99', 'cable')}
          <tr><td>Total</td><td>205.98€</td></tr>
        </table>
        <h2>Offres basées sur les achats récents</h2>
        <img src="https://m.media-amazon.com/images/I/other._SR276,276_.jpg" alt="Example Other Thing"><span>9.99€</span>`,
      date: recent,
    });
    expect(order).toMatchObject({
      site: 'amazon',
      id: '402-1234567-1234567',
      title: 'Example 27" Screen 4K - Test Model, HDMI 2.1 + 1 more',
      items: [
        {name: 'Example 27" Screen 4K - Test Model, HDMI 2.1', price: 19999},
        {name: 'Example Cable USB-C 2 m', price: 599},
      ],
      photo: 'https://m.media-amazon.com/images/I/screen._SS90_.jpg',
      price: 20598,
      currency: 'EUR',
      stage: 'paid',
    });
  });

  it('reads a refund: the amount back on the order, which ends cancelled once all of it is back', () => {
    const refund = (item: string, amount: string, date: string) =>
      readMailOf('retour@amazon.fr', {
        subject: `Votre remboursement pour ${item}....`,
        html: `<p>Bonjour Example,</p><p>Votre remboursement a été émis.</p><p>Récapitulatif des retours</p>
          <p>Commande nº402-1234567-1234567</p><p>Sous-total du remboursement</p><p>${amount}</p>
          <p>Remboursement total*</p><p>${amount}</p><p>Article à retourner : 1</p><p>${item}</p>`,
        date,
      });
    const [cable] = refund('Example Cable USB-C', '5,99 €', recent);
    expect(cable).toMatchObject({
      site: 'amazon',
      id: '402-1234567-1234567',
      refunds: [{at: recent, amount: 599, what: 'Example Cable USB-C'}],
      timeline: [{at: recent, label: 'Refunded', detail: 'Example Cable USB-C'}],
    });
    expect(cable.stage).toBeUndefined();
    expect(cable.price).toBeUndefined();
    // An old refund gives no stage either: it is not the order's news.
    expect(refund('Example Cable USB-C', '5,99 €', '2024-03-01T10:00:00.000Z')[0].stage).toBeUndefined();

    const bought = applyFact(undefined, 'amazon:402-1234567-1234567', {
      site: 'amazon',
      id: '402-1234567-1234567',
      title: 'Example Screen + 1 more',
      price: 20598,
      currency: 'EUR',
      stage: 'done',
    });
    const once = applyFact(bought, bought.key, {...cable, fill: true});
    expect(once.refunds).toEqual([{at: recent, amount: 599, what: 'Example Cable USB-C'}]);
    expect(once.stage).toBe('done');
    // The same mail again counts once; the other item's refund adds up, and all of it back cancels the order.
    const again = applyFact(once, bought.key, {...cable, fill: true});
    expect(again.refunds).toHaveLength(1);
    const [screen] = refund('Example Screen', '199,99 €', recent);
    const both = applyFact(again, bought.key, {...screen, fill: true});
    expect(both.refunds?.map(one => one.amount)).toEqual([599, 19999]);
    expect(both.stage).toBe('cancelled');
  });

  it('moves the order on from its later mails, and gives a mail of several orders their stage only', () => {
    const [shipped] = readMailOf('shipment-tracking@amazon.fr', {
      subject: 'Expédié : « Example Cable USB-C... »',
      html: '<p>N° de commande 402-1234567-1234567</p><p>Example Cable USB-C...</p><p>Total</p><p>5.99€</p>',
      date: recent,
    });
    expect(shipped).toMatchObject({site: 'amazon', id: '402-1234567-1234567', stage: 'shipped'});
    expect(shipped.title).toBeUndefined();
    expect(shipped.price).toBeUndefined();
    const page = (order: string) =>
      `https://www.amazon.fr/progress-tracker/package?_encoding=UTF8&orderId=${order}&packageIndex=0&shipmentId=AbCdEfG&vt=EMAIL`;
    const [linked] = readMailOf('shipment-tracking@amazon.fr', {
      subject: 'Expédié : « Example Cable USB-C... »',
      html: `<p>N° de commande 402-1234567-1234567</p>
        <a href="https://www.amazon.fr/gp/r.html?C=A&amp;U=${encodeURIComponent(page('402-9999999-9999999'))}">Another order</a>
        <a href="https://www.amazon.fr/gp/r.html?C=A&amp;U=${encodeURIComponent(page('402-1234567-1234567'))}">Suivre votre colis</a>`,
      date: recent,
    });
    expect(linked.trackingUrl).toBe(
      'https://www.amazon.fr/progress-tracker/package?orderId=402-1234567-1234567&shipmentId=AbCdEfG&packageIndex=0',
    );
    const stageOf = (subject: string) =>
      readMailOf('shipment-tracking@amazon.fr', {
        subject,
        html: '<p>N° de commande 402-1234567-1234567</p>',
        date: recent,
      })[0]?.stage;
    expect(stageOf('En cours de livraison : « Example Cable USB-C... »')).toBe('shipped');
    expect(stageOf('Colis prêt pour le retrait : retrait à Amazon Locker - Example')).toBe('pickup');
    expect(stageOf('Rappel : Colis en attente de retrait : retrait à Amazon Locker - Example')).toBeUndefined();
    expect(stageOf('Collectés : 2 articles')).toBe('delivered');
    expect(stageOf('Livraison : « Example Cable USB-C... » et 1 article en plus')).toBe('delivered');
    const both = readMailOf('auto-confirm@amazon.fr', {
      subject: 'Commandés : « Example Lamp... » et 1 article supplémentaire',
      html: `
        <p>N° de commande 402-1111111-1111111</p>${amazonItem('Example Lamp', 'Example Lamp', '20', 'lamp')}
        <p>N° de commande 402-2222222-2222222</p>${amazonItem('Example Mug', 'Example Mug', '8', 'mug')}
        <p>Total</p><p>28.00€</p>`,
      date: recent,
    });
    expect(both.map(fact => [fact.id, fact.stage, fact.title, fact.price])).toEqual([
      ['402-1111111-1111111', 'paid', undefined, undefined],
      ['402-2222222-2222222', 'paid', undefined, undefined],
    ]);
  });

  it('leaves out gift cards, and gives an order that also holds one its stage only', () => {
    const giftCard = amazonItem('Carte cadeau Amazon.fr - E-mail', 'Carte cadeau Amazon.fr...', '25', 'gift');
    const lamp = amazonItem('Example Lamp', 'Example Lamp', '20', 'lamp');
    const mail = (items: string) => ({
      subject: 'Commandé : « Example... »',
      html: `<p>N° de commande 402-1234567-1234567</p>${items}<p>Total</p><p>45.00€</p>`,
      date: recent,
    });
    expect(readMailOf('auto-confirm@amazon.fr', mail(giftCard))).toEqual([]);
    const [mixed] = readMailOf('auto-confirm@amazon.fr', mail(`${lamp}${giftCard}`));
    expect(mixed).toMatchObject({site: 'amazon', id: '402-1234567-1234567', stage: 'paid'});
    expect(mixed.price).toBeUndefined();
  });

  it('leaves out its other mails', () => {
    expect(
      readMailOf('store-news@amazon.fr', {
        subject: 'Recommandé pour vous',
        html: '<p>N° de commande 402-1234567-1234567</p>',
      }),
    ).toEqual([]);
  });
});

describe('Cdiscount', () => {
  it('reads the order by the second half of its reference, at the price paid after discount', () => {
    const [order] = readMailOf('noreply@servicenotification.net', {
      name: "L'équipe Cdiscount",
      subject: 'Votre commande est confirmée 👌',
      html: `
        <p>Votre commande est confirmée</p>
        <p class="mb-0">Référence commande : <span class="rb-emphasis">400000001</span> - 2601011234TESTX </p>
        <p><span class="rb-light">Vendu par </span><span>Example Shop SAS</span></p>
        <table>
          <tr><td><img src="https://i2.cdscdn.com/transport/images/big/carrierREL.png"></td><td><p>Livraison au plus tard le 10/01/2026</p></td></tr>
          <tr class="rb-order-product-wrapper"><td class="rb-order-product-picture"><img src="https://i2.cdscdn.com/pdt2/0/0/0/1/115x115/TEST1.jpg"></td>
          <td class="rb-order-product-info"><p class="rb-order-product-info-title"><span class="rb-emphasis">1x</span> Example Wireless Keyboard</p> Prix : 50,00 € </td></tr>
        </table>
        Récapitulatif de votre paiement
        <p>Total produits</p><p>Frais de livraison</p><p>Remise / Carte Cadeau</p><p class="rb-payment-total">Total TTC</p>
        <p>50,00 €</p><p>0,00 €</p><p> - 5,00 €</p><p class="rb-payment-total">45,00 €</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      site: 'cdiscount',
      id: '2601011234TESTX',
      title: 'Example Wireless Keyboard',
      photo: 'https://i2.cdscdn.com/pdt2/0/0/0/1/115x115/TEST1.jpg',
      price: 4500,
      currency: 'EUR',
      person: 'Example Shop SAS',
      stage: 'paid',
      expected: {day: '2026-01-10', estimate: true},
    });
  });

  const onItsWay = (parcel: string) =>
    readMailOf('no-reply.cdiscount@servicenotification.net', {
      name: "L'équipe Cdiscount",
      subject: 'Votre colis est en route ! 📦',
      html: `
        <p>Votre colis est en route</p>
        <p>Votre colis n° <b>${parcel}</b> vient d'être expédié par le vendeur <b>EXAMPLE SHOP</b> à l'adresse suivante :</p>
        <p>Livraison d'ici le 10/01/2026</p>
        <p><a href="https://clients.cdiscount.com/order/ParcelInformations-${parcel}/2601011234TESTX.html">Mon suivi de commande</a></p>
        <p>Contenu du colis</p><p>1x Example Wireless Keyboard</p><p>Commande n° - 2601011234TESTX</p>`,
      date: recent,
    });

  it('reads the parcel on its way, with its carrier by the shape of its number', () => {
    expect(onItsWay('00TESTX1')).toMatchObject([
      {
        site: 'cdiscount',
        id: '2601011234TESTX',
        stage: 'shipped',
        carrier: 'GLS',
        trackingNumber: '00TESTX1',
        trackingUrl: 'https://moncolis.gls-france.com/fr/00TESTX1',
        expected: {day: '2026-01-10', estimate: true},
      },
    ]);
  });

  it("tracks a parcel of a carrier it can't tell on Cdiscount's own page", () => {
    const [order] = onItsWay('TEST000000001');
    expect(order).toMatchObject({
      trackingNumber: 'TEST000000001',
      trackingUrl: 'https://clients.cdiscount.com/order/ParcelInformations-TEST000000001/2601011234TESTX.html',
    });
    expect(order.carrier).toBeUndefined();
  });

  it("leaves out a seller's own note and another sender's mail through the same service", () => {
    expect(
      readMailOf('seller@cdiscount.com', {
        name: 'Example Seller (Place de marché Cdiscount)',
        subject: 'Votre commande Cdiscount 2601011234TESTX - Example Seller',
        text: 'Merci pour votre achat. Vous trouverez vos codes et votre facture en pièces jointes.',
      }),
    ).toEqual([]);
    const other = readMailOf('noreply@servicenotification.net', {
      name: 'Example Bank',
      subject: 'Votre commande est confirmée',
      html: '<p>Référence commande : 400000001 - 2601011234TESTX</p>',
    });
    expect(other.filter(fact => 'cdiscount' === fact.site)).toEqual([]);
  });
});

describe('eBay', () => {
  it('reads an order by its number, with its seller, its picture and the total charged', () => {
    const [order] = readMailOf('ebay@ebay.com', {
      subject: 'Commande confirmée : Example Radio Module...',
      html: `
        <p>Merci pour votre achat ! Votre commande est confirmée.</p>
        <p>Nous vous préviendrons lorsque votre commande aura été envoyée.</p>
        <p><a href="https://www.ebay.fr/itm/100000000001?mkevt=1">Example Radio Module 4-in-1</a></p>
        <p><a href="https://www.ebay.fr/itm/100000000001"><img src="https://svcs.ebay.com/imageser/v1/image/render?placement-type=render&amp;imageUrl=https%3A%2F%2Fi.ebayimg.com%2F00%2Fs%2Ftest%2Fz%2Fitem%2F%24_57.JPG&amp;background=transparent" alt=""></a></p>
        <p>Prix :</p><p>40,00 USD</p><p>40,00 USD</p>
        <p>N° de l'objet :</p><p>100000000001</p>
        <p>N° de commande :</p><p>12-34567-89012</p><p>12-34567-89012</p>
        <p>Vendeur :</p><p><a href="https://www.ebay.fr/ulk/usr/example-seller?mkevt=1">example-sel…</a></p>
        <p><img src="https://i.ebayimg.com/00/s/badge/$_0.PNG" alt="Garantie client eBay"> Garantie client eBay</p>
        <p>Total de la commande :</p><p>Sous-total</p><p>40,00 USD</p><p>Livraison</p><p>10,00 USD</p>
        <p>Montant total prélevé sur</p><p><img src="https://secureir.ebaystatic.com/pay.png"></p><p>50,00 USD</p>
        <p>Cet e-mail a été envoyé par eBay GmbH.</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      site: 'ebay',
      id: '12-34567-89012',
      title: 'Example Radio Module 4-in-1',
      photo: 'https://i.ebayimg.com/00/s/test/z/item/$_57.JPG',
      price: 5000,
      currency: 'USD',
      person: 'example-seller',
      stage: 'paid',
    });
  });

  it('keys an older order by its item and transaction, and makes a cut name whole from its picture', () => {
    const [order] = readMailOf('ebay@ebay.fr', {
      subject: '✅ COMMANDE CONFIRMÉE : Example Kit 1/72...',
      html: `
        <h1>Merci pour votre achat ! Votre commande est confirmée.</h1>
        <a href="https://rover.ebay.com/rover/0/e11400.m43.l5920/7?euid=abc&amp;loc=https%3A%2F%2Fwww.ebay.fr%2Fulk%2Fvod%3Fitemid%3D200000000001%26transid%3D3000000000001&amp;sojTags=bu=bu">Example Kit 1/72 Model Plane...</a>
        <a href="https://rover.ebay.com/rover/0/e11400.m43.l5920/7?loc=https%3A%2F%2Fwww.ebay.fr%2Fulk%2Fvod%3Fitemid%3D200000000001%26transid%3D3000000000001"><img src="https://i.ebayimg.com/images/g/test1/s-l140.jpg" alt="Example Kit 1/72 Model Plane With Decals"></a>
        <p><b>Total</b> : 18,40 EUR</p><p><b>Numéro de l'objet</b> : 200000000001</p>
        <h2>Pour compléter votre achat</h2>
        <img src="https://i.ebayimg.com/images/g/test2/s-l140.jpg" alt="Example Other Kit..."><p>Example Other Kit...</p><p>12,00 EUR</p>
        <p>Vendeur : <a href="https://rover.ebay.com/rover/0/x/7?loc=https%3A%2F%2Fwww.ebay.fr%2Fulk%2Fusr%2Fexample_maker">example_maker</a> (12)</p>
        <p>Montant total prélevé sur :</p><p>Montant total prélevé sur :</p><p>18,40 EUR</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      site: 'ebay',
      id: '200000000001-3000000000001',
      title: 'Example Kit 1/72 Model Plane With Decals',
      photo: 'https://i.ebayimg.com/images/g/test1/s-l140.jpg',
      price: 1840,
      person: 'example_maker',
      stage: 'paid',
    });
  });

  it('moves the order on when it is sent, and leaves out the messages of sellers and of what you sold', () => {
    const [shipped] = readMailOf('ebay@ebay.fr', {
      subject: '🚚 Mise à jour des informations de la commande : Example Saddle...',
      html: `
        <p>Bonjour, votre commande a été envoyée !</p><p>Example Saddle</p><p>Total : 12,00 EUR</p>
        <p>Numéro de commande : 12-34567-89012</p><p>Cet e-mail a été envoyé par eBay GmbH.</p>`,
      date: recent,
    });
    expect(shipped).toMatchObject({site: 'ebay', id: '12-34567-89012', stage: 'shipped'});
    expect(shipped.title).toBeUndefined();
    expect(shipped.price).toBeUndefined();
    const seller = readMailOf('member@ebay.fr', {
      name: 'Membre eBay: example_shop',
      subject: 'Informations de paiement pour 200000000002 Example Cable',
      html: `
        <p>Possibilités de paiement : virement.</p>
        <a href="http://rover.ebay.com/rover/0/x/7?loc=http%3A%2F%2Fpayments.ebay.fr%2Fws%2FeBayISAPI.dll%3FCheckoutProcessor%26item%3D200000000002%26transactionid%3D400000000001">Payer</a>
        <p>Cet e-mail a été envoyé par eBay Europe.</p>`,
    });
    expect(seller).toEqual([]);
    const [titled] = readMailOf('ebay@ebay.com', {
      subject: 'Commande confirmée : Example Saddle livrée avec visserie',
      html: '<p>Votre commande est confirmée.</p><p>N° de commande :</p><p>12-34567-89012</p>',
      date: recent,
    });
    expect(titled).toMatchObject({site: 'ebay', id: '12-34567-89012', stage: 'paid'});
    const sold = readMailOf('ebay@ebay.fr', {
      subject: 'Votre objet a été vendu : envoyez-le',
      html: '<p>Numéro de commande : 12-34567-89013</p><p>Prix : 10,00 EUR</p>',
    });
    expect(sold).toEqual([]);
  });
});

describe('AliExpress', () => {
  it('reads its one item, cut short, and the total, and gives a mail of unnamed items its stage only', () => {
    const block = (items: string) => `
      <p>Votre commande 3000000000000001 a été confirmée.</p>
      <div data-module-type="gmod-edm-order-details-v2" data-module-id="1">
        ${items}
        <a href="https://www.aliexpress.com/p/order/detail.html?orderId=3000000000000001"><div>Total de la commande</div><div>49,90€</div></a>
      </div>
      <div data-module-type="gmod-edm-categories" data-module-id="2"><span>Maison</span></div>`;
    const [order] = readMailOf('transaction@notice.aliexpress.com', {
      subject: 'Commande 3000000000000001 : commande confirmée',
      html: block(`
        <a href="https://www.aliexpress.com/p/order/detail.html?orderId=3000000000000001"><img src="https://ae-pic-a1.aliexpress-media.com/kf/Stest.jpg"></a>
        <a href="https://www.aliexpress.com/p/order/detail.html?orderId=3000000000000001"><div><span>Example RC Helicopter Upgrade ...</span></div> BNF x1</a>`),
      date: recent,
    });
    expect(order).toMatchObject({
      site: 'aliexpress',
      id: '3000000000000001',
      title: 'Example RC Helicopter Upgrade…',
      photo: 'https://ae-pic-a1.aliexpress-media.com/kf/Stest.jpg',
      price: 4990,
      currency: 'EUR',
      stage: 'paid',
    });
    const [unnamed] = readMailOf('transaction@notice.aliexpress.com', {
      subject: 'Commande 3000000000000001 : commande confirmée',
      html: block('<a href="#"><div class="hide"> . </div><div class="hide"> . </div> ... </a>'),
      date: recent,
    });
    expect(unnamed).toMatchObject({site: 'aliexpress', id: '3000000000000001', stage: 'paid'});
    expect(unnamed.title).toBeUndefined();
    expect(unnamed.price).toBeUndefined();
    const [shipped] = readMailOf('transaction@notice.aliexpress.com', {
      subject: 'Commande 3000000000000001 : commande expédiée',
      html: '<p>Votre commande 3000000000000001 a été expédiée.</p>',
      date: recent,
    });
    expect(shipped).toMatchObject({site: 'aliexpress', id: '3000000000000001', stage: 'shipped'});
  });
});

describe('Banggood', () => {
  it('reads each item from its picture and the total, and leaves out its newsletters', () => {
    const [order] = readMailOf('service@deals.banggood.com', {
      subject: 'Thank you for your order 100000001 with Banggood',
      html: `
        <p>Your Order has been Generated!</p>
        <table><tr><td><a href="https://news.banggood.com/u/nrd.php">Order No.100000001</a></td><td>Total: 32,50€</td></tr>
        <tr><td><a href="#"><img src="https://imgaz2.staticbg.com/thumb/list_grid/oaupload/banggood/images/test.jpg" alt="Example 4 IN 1 TX Module"></a></td>
        <td><a href="#">Example 4 IN 1 TX Module</a></td><td>X1</td></tr></table>
        <p>You May Also Like</p><img src="https://imgaz2.staticbg.com/thumb/view/oaupload/banggood/images/other.jpg"><p>US$29.99</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      site: 'banggood',
      id: '100000001',
      title: 'Example 4 IN 1 TX Module',
      photo: 'https://imgaz2.staticbg.com/thumb/list_grid/oaupload/banggood/images/test.jpg',
      price: 3250,
      currency: 'EUR',
      stage: 'paid',
    });
    expect(
      readMailOf('news@deals.banggood.com', {
        subject: 'Free shipping on every order this week',
        html: '<p>Total: 5,00€</p><img src="https://imgaz2.staticbg.com/thumb/list_grid/deal.jpg" alt="Example Deal">',
      }),
    ).toEqual([]);
  });
});
