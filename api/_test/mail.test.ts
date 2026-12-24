// The mail readers against small made-up mails, shaped like the shops' own (no real orders, names or numbers), sent
// through the readers' table as api/capture.ts sends a mail from scripts/mail-watch.py.
import {describe, expect, it} from 'vitest';
import {isKept, isNotice, readMailDriver, readMailPickup, readMailToSend} from '../_lib/mail.js';
import {applyFact, type Order} from '../_lib/orders.js';
import {tieFacts} from '../_lib/store.js';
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

  it("give a pick-up point's code, when the mail writes it, with the last day and the place", () => {
    const html = (code: string) => `<p>Récupérez votre colis jusqu’au</p><p>19 décembre 2026 inclus</p>${code}
      <p>Numéro de colis</p><p>XY123456789FR</p><p>Détails du relais Pickup</p><p>EXAMPLE MARKET</p>
      <p>1 rue Example</p><p>00000 EXAMPLE</p>`;
    const mail = (code: string) => ({subject: 'Votre colis VINTED est arrivé en relais Pickup', html: html(code)});
    const url = new URL('mail://relay.vinted.com/1');
    const written = '<p>communiquez le code de retrait suivant au commerçant : <b>000000</b></p>';

    expect(readMailPickup(url, mail(written))).toEqual({code: '000000', until: '2026-12-19'});
    expect(readMailPickup(url, mail(''))).toEqual({until: '2026-12-19'});
    const barcode = 'https://example.pickup-services.com/api/barcode/AztecCode?d=0000';
    expect(readMailPickup(url, mail(`<img src="${barcode}">`))).toEqual({barcode, until: '2026-12-19'});
    expect(readMailPickup(url, mail('<img src="https://example.com/logo.png">'))).toEqual({until: '2026-12-19'});
    expect(readMailPage('noreply@relay.vinted.com', mail(written)).scans?.[0].point).toEqual({
      name: 'EXAMPLE MARKET',
      address: '1 rue Example, 00000 EXAMPLE',
    });
  });

  it("reads Chronopost's mail that a parcel is on its way", () => {
    const html = '<p>Votre colis XR000000000FR est en chemin.</p>';

    expect(
      readMailPage('avisage-ne-pas-repondre@chronopost.fr', {
        subject: 'Votre colis  est en chemin XR000000000FR',
        html,
        date: '2026-12-28T10:00:00+01:00',
      }).scans,
    ).toEqual([
      {
        trackingNumber: 'XR000000000FR',
        page: 'https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=XR000000000FR',
        stage: 'shipped',
        steps: [{at: '2026-12-28T09:00:00.000Z', label: 'On its way'}],
      },
    ]);
  });

  describe("from Mondial Relay read as the parcel's step", () => {
    const read = (subject: string, html: string) =>
      readMailPage('noreply@mondialrelay.fr', {subject, html, date: '2026-12-28T10:00:00+01:00'}).scans;
    const at = '2026-12-28T09:00:00.000Z';
    const point = {name: 'LOCKER 24/7 EXAMPLE', address: '1 rue Example, 00000 Example'};
    const place = '<td>LOCKER 24/7 EXAMPLE</td><td>1 rue Example</td><td>00000 Example</td>';

    it('when you dropped it off', () => {
      const html = '<p>Votre colis n°<b>10203040</b> déposé a été pris en charge.</p>';

      expect(read('Votre colis est entre de bonnes mains 📦', html)).toEqual([
        {trackingNumber: '10203040', stage: 'shipped', steps: [{at, label: 'Dropped off by the sender'}]},
      ]);
    });

    it('when yours is on its way, with its pick-up point and planned day', () => {
      const html = `<p>Votre colis n°10203040 a été pris en charge.</p><p>LIEU DE LIVRAISON</p>${place}
        <p>DATE DE LIVRAISON ESTIMÉE</p><p>lundi 04 janvier 2027</p>`;

      expect(read('Bonne nouvelle : votre colis prend la route 🚚', html)).toEqual([
        {
          trackingNumber: '10203040',
          stage: 'shipped',
          steps: [{at, label: 'Picked up by the carrier'}],
          expected: {day: '2027-01-04'},
          point,
        },
      ]);
    });

    it('when it waits for you, until a day that may be next year, a shop named or not', () => {
      const html = (said: string) =>
        `<p>${said}</p><p>CODE DE RETRAIT</p><p>000000</p><p>LOCKER</p>${place}<p>RETRAIT JUSQU’AU</p><p>02/01</p>`;
      const waits = (label: string) => [
        {trackingNumber: '10203040', stage: 'pickup', steps: [{at, label, detail: 'Collect by 2 Jan'}], point},
      ];

      expect(
        read('Votre colis 10203040 est disponible 📦', html('Votre colis Example n°10203040 est disponible !')),
      ).toEqual(waits('Ready to collect'));
      expect(
        read(
          'Le temps file : votre colis vous attend avec impatience ⏳',
          html("N'oubliez pas de venir chercher votre colis n°10203040 !"),
        ),
      ).toEqual(waits('Still at the pick-up point'));
    });

    it('and nothing from its news, which name no parcel', () => {
      expect(read("Votre colis n'attend que vous, récupérez-le rapidement 😀", '<p>Retirez vos colis</p>')).toEqual([]);
    });
  });

  it("read Vinted's mail asking to confirm a delivery as that step of the purchase with that title", () => {
    const html = `<p>Il a été indiqué que ta commande a été livrée.</p>
      <p>Tu as jusqu’au 4 mars 13:23 pour signaler un problème.</p>`;
    const subject = 'Desk lamp - blue - Confirmation requise';

    expect(readMailOf('no-reply@vinted.fr', {subject, html})).toEqual([
      {
        site: 'vinted',
        side: 'purchase',
        title: 'Desk lamp - blue',
        stage: 'delivered',
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Delivered', detail: 'Confirm by 4 Mar'}],
      },
    ]);
    expect(readMailOf('no-reply@vinted.fr', {subject, html: '<p>Autre chose</p>'})).toEqual([]);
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
      title: 'Brass bell',
      stage: 'delivered',
      timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Delivered'}],
    });
  });

  it("read Leboncoin's refund once the seller has back what you sent, which ends the order", () => {
    const at = '2026-03-02T09:00:00.000Z';
    const subject = 'Votre commande Brass bell a été annulée par le vendeur';
    const html = `<p>Le vendeur a annulé votre commande</p><p>Nous procédons au remboursement intégral*.</p>
      <table><tr><td>Brass bell</td><td>40&nbsp;€</td></tr><tr><td>Frais de livraison</td><td>5,99 €</td></tr>
      <tr><td>Total remboursé</td><td> 45,99 € </td></tr></table>`;
    const facts = readMailOf('no.reply@leboncoin.fr', {subject, html});
    expect(facts).toEqual([
      {
        site: 'leboncoin',
        side: 'purchase',
        title: 'Brass bell',
        stage: 'cancelled',
        timeline: [{at, label: 'Refunded'}],
        refunds: [{at, amount: 4599}],
      },
    ]);
    const came: Order = {
      key: 'leboncoin:900',
      site: 'leboncoin',
      side: 'purchase',
      title: 'Brass bell',
      price: 4599,
      stage: 'done',
      createdAt: '2026-02-20T09:00:00.000Z',
      timeline: [],
      returned: {at: '2026-02-26T09:00:00.000Z', stage: 'delivered'},
    };
    const [tied] = tieFacts(facts, [came]);
    expect(tied.id).toBe('900');
    expect(applyFact(came, came.key, tied)).toMatchObject({stage: 'cancelled', refunds: [{amount: 4599}]});

    // Called off with no amount named: cancelled, nothing said to be paid back.
    const [cancelled] = readMailOf('no.reply@leboncoin.fr', {subject, html: '<p>Votre commande est annulée</p>'});
    expect(cancelled).toMatchObject({stage: 'cancelled', timeline: [{label: 'Cancelled'}]});
    expect(cancelled.refunds).toBeUndefined();
  });

  it('read the price your buyer paid, so the mail stands for a sale Colisée never read on Leboncoin', () => {
    const html = '<p>Votre colis a bien été reçu !</p><p>40 €</p><p>Brass bell</p>';
    const facts = readMailOf('no.reply@leboncoin.fr', {
      subject: "Votre colis pour l'article Brass bell vendu sur leboncoin a bien été reçu",
      html,
    });

    expect(facts).toMatchObject([{side: 'sale', title: 'Brass bell', price: 4000, orNew: 'mail-1000000000000000001'}]);
    expect(tieFacts(facts, [])).toMatchObject([
      {id: 'mail-1000000000000000001', price: 4000, createdAt: '2026-03-02T09:00:00.000Z'},
    ]);
    expect(tieFacts(facts, [])[0]).not.toHaveProperty('orNew');
    const stored = {
      key: 'leboncoin:900',
      site: 'leboncoin',
      side: 'sale',
      title: 'Brass bell',
      createdAt: '2026-02-20',
    };
    expect(tieFacts(facts, [stored as Order])).toMatchObject([{id: '900'}]);
  });

  it('read the mail that the seller sent your Leboncoin order, with its parcel number', () => {
    const link =
      'https://www.mondialrelay.com/public/permanent/tracking.aspx?ens=EXAMPLE&amp;exp=10203040&amp;language=FR';
    const html = `<a href="${link}">Suivre le colis</a>
      <a href="https://www.leboncoin.fr/instruments_de_musique/123456.htm">Voir l'annonce</a>`;

    expect(
      readMailOf('noreply@leboncoin.fr', {
        subject: "Confirmation d'envoi de votre colis pour la commande Brass bell",
        html,
      }),
    ).toEqual([
      {
        site: 'leboncoin',
        side: 'purchase',
        itemId: '123456',
        title: 'Brass bell',
        stage: 'shipped',
        carrier: 'Mondial Relay',
        trackingNumber: '10203040',
        trackingUrl: link.replaceAll('&amp;', '&'),
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Handed to the carrier'}],
      },
    ]);
  });

  it('read the mail that the carrier has the parcel you sent, which names the order by its title only', () => {
    expect(
      readMailOf('noreply@leboncoin.fr', {
        subject: 'Votre colis pour la commande Lot de 4 articles a bien été envoyé',
        html: '<p>Votre colis a été expédié !</p>',
      }),
    ).toEqual([
      {
        site: 'leboncoin',
        side: 'sale',
        title: 'Lot de 4 articles',
        stage: 'shipped',
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Handed to the carrier'}],
      },
    ]);
  });

  it('read the mail that what you bought waits at the pick-up point', () => {
    expect(
      readMailOf('no.reply@leboncoin.fr', {
        subject: 'Votre colis pour la commande Brass bell est disponible en point de retrait !',
        html: '<p>Votre colis est disponible en point de retrait.</p>',
      }),
    ).toEqual([
      {
        site: 'leboncoin',
        side: 'purchase',
        title: 'Brass bell',
        stage: 'pickup',
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'At the pick-up point'}],
      },
    ]);
    expect(
      readMailOf('no.reply@leboncoin.fr', {
        subject: 'Confirmation de réception de votre colis pour la commande Brass bell',
        html: "<p>Merci d'avoir confirmé la bonne réception de votre colis !</p>",
      }),
    ).toEqual([
      {
        site: 'leboncoin',
        side: 'purchase',
        title: 'Brass bell',
        stage: 'delivered',
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Received'}],
      },
    ]);
  });

  it("read Vinted's mail of a sale, by the conversation its link leads to", () => {
    const conversation = '00000000-1111-7222-8333-444444444444';
    const wrapped = Buffer.from(`https://www.vinted.fr/inbox/${conversation}?source=email|abc|def`).toString(
      'base64url',
    );
    const html = `<p>Bonjour example,</p><p>example_buyer a acheté</p><p>Brass bell</p><p>1 145,00 €</p>
      <a href="https://links.vinted.com/t/${wrapped}">Voir</a>`;

    expect(readMailOf('no-reply@vinted.fr', {subject: "Ton article s'est vendu !", html})).toEqual([
      {
        site: 'vinted',
        side: 'sale',
        id: conversation,
        title: 'Brass bell',
        price: 114500,
        currency: 'EUR',
        person: 'example_buyer',
        createdAt: '2026-03-02T09:00:00.000Z',
        stage: 'paid',
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Paid'}],
        url: `https://www.vinted.fr/inbox/${conversation}`,
      },
    ]);
  });

  it('tell the last day to send a Vinted sale, as its label does: working days, to the same time', () => {
    const toSend = (date: string, text = 'Expédie cette commande au cours des 5 prochains jours.') =>
      readMailToSend(new URL('mail://vinted.fr/1'), {subject: "Ton article s'est vendu !", date, text, html: null});

    expect(toSend('2026-03-04T10:34:48+01:00')).toEqual({step: 'send', until: '2026-03-11', hour: '10:34'});
    expect(toSend('2026-03-06T19:02:00+01:00')).toEqual({step: 'send', until: '2026-03-13', hour: '19:02'});
    // A weekend's sale counts from the Monday at 10:00.
    expect(toSend('2026-03-07T11:22:00+01:00')).toEqual({step: 'send', until: '2026-03-16', hour: '10:00'});
    expect(toSend('2026-03-08T22:15:00+01:00')).toEqual({step: 'send', until: '2026-03-16', hour: '10:00'});
    // Still Sunday in UTC, already Monday in Paris.
    expect(toSend('2026-03-08T23:30:00Z')).toEqual({step: 'send', until: '2026-03-16', hour: '00:30'});
    expect(toSend('2026-03-04T10:34:48+01:00', 'Autre chose')).toEqual({step: 'send'});
    expect(
      readMailToSend(new URL('mail://vinted.fr/1'), {subject: 'Ton reçu pour la commande', text: '', html: null}),
    ).toBeUndefined();
  });

  it("read Leboncoin's two mails of a sale: to confirm within 48 hours, then to drop off within 3 days", () => {
    const at = '2026-03-02T09:00:00.000Z';
    const url = 'https://www.leboncoin.fr/messages';
    const ask = (subject: string, html: string, date?: string) =>
      readMailToSend(new URL('mail://leboncoin.fr/1'), {subject, html, ...(date ? {date} : {date: at})});

    const soldSubject = "Brass bell s'est vendu, confirmez sa disponibilité !";
    const sold = `<p>example_buyer vous a acheté :</p><p>Brass bell</p><p>40 €</p>
      <p>À présent, vous avez 48 heures pour confirmer la disponibilité de sa<br>commande.</p>`;
    expect(readMailOf('noreply@leboncoin.fr', {subject: soldSubject, html: sold})).toEqual([
      {
        site: 'leboncoin',
        side: 'sale',
        title: 'Brass bell',
        url,
        person: 'example_buyer',
        timeline: [{at, label: 'Paid'}],
      },
    ]);
    expect(ask(soldSubject, sold)).toEqual({step: 'confirm', until: '2026-03-04', hour: '10:00'});

    const codeSubject = 'Votre QR code de dépôt pour la commande Brass bell est disponible';
    const qrCode =
      'https://api.leboncoin.fr/api/shippingproxy/v1/parcels/00000000-0000-0000-0000-000000000000/qrcode.png';
    const code = `<p>Vous avez 3 jours pour déposer votre colis en Locker ou en Point Relais®.</p><img src="${qrCode}">`;
    expect(readMailOf('noreply@leboncoin.fr', {subject: codeSubject, html: code})).toEqual([
      {
        site: 'leboncoin',
        side: 'sale',
        title: 'Brass bell',
        url,
        stage: 'paid',
        timeline: [{at, label: 'Shipping label ready', detail: 'Send by 5 Mar'}],
      },
    ]);
    expect(ask(codeSubject, code)).toEqual({step: 'send', until: '2026-03-05', hour: '10:00', qrCode});
    // The clocks go forward in between: 3 times 24 hours, an hour later on the clock.
    expect(ask(codeSubject, code, '2026-03-27T20:00:00+01:00')).toMatchObject({until: '2026-03-30', hour: '21:00'});
    expect(ask(codeSubject, '<p>Autre chose</p>')).toEqual({step: 'send', keep: true});
    expect(ask('Votre colis pour la commande Brass bell a bien été envoyé', code)).toBeUndefined();
  });

  it("read Vinted's mail that a sale is over, by its transaction number", () => {
    const html = `<p>La vente de Brass bell a été réalisée avec succès.</p><p>N° de Transaction : #1234567890</p>
      <p>Montant de la commande :</p><p>12,00 €</p>`;

    expect(readMailOf('no-reply@vinted.fr', {subject: 'La transaction est finalisée', html})).toEqual([
      {
        site: 'vinted',
        side: 'sale',
        orderId: '1234567890',
        title: 'Brass bell',
        price: 1200,
        currency: 'EUR',
        createdAt: '2026-03-02T09:00:00.000Z',
        stage: 'done',
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Finished'}],
      },
    ]);
  });

  it("read Vinted's shipping label mail as a step of the sale, by its transaction number", () => {
    const html = `<p>Retrouve ton bordereau d'envoi en pièce jointe de cet e-mail.</p><p>Article :</p><p>Brass bell</p>
      <p>N° de suivi :</p><p>1234567890123456</p><p>À envoyer avant le :</p><p>09/03/2026 10 h 00</p>
      <p>N° de transaction :</p><p>1234567890</p>`;
    const subject = 'Brass bell shipping label – use by 09/03/2026 10 h 00';

    expect(readMailOf('no-reply@vinted.fr', {subject, html})).toEqual([
      {
        site: 'vinted',
        side: 'sale',
        orderId: '1234567890',
        title: 'Brass bell',
        trackingNumber: '1234567890123456',
        stage: 'paid',
        timeline: [{at: '2026-03-02T09:00:00.000Z', label: 'Shipping label ready', detail: 'Send by 9 Mar'}],
      },
    ]);
    expect(
      readMailOf('no-reply@vinted.fr', {subject: "Bordereau d'envoi Vinted - à utiliser avant le 09/03/2026", html}),
    ).toHaveLength(1);
    expect(readMailOf('no-reply@vinted.fr', {subject, html: '<p>Article :</p><p>Brass bell</p>'})).toEqual([]);
  });

  it("read Colissimo's mails by their title, with the planned day, and keep those with a code or a missed delivery", () => {
    const lines = (...said: string[]) => ({
      subject: 'Votre colis arrive !',
      date: '2026-03-02T10:00:00+01:00',
      html: said.map(line => `<p>${line}</p>`).join(''),
    });
    const scan = (...said: string[]) => readMailPage('noreply@notif-colissimo-laposte.info', lines(...said)).scans?.[0];
    const isLeft = (...said: string[]) => isKept(new URL('mail://notif-colissimo-laposte.info/1'), lines(...said));
    const parcel = ['N° du colis', '6A00000000001', 'Votre colis', 'EXAMPLE'];
    const transit = ['En transit', ...parcel, 'est en transit.', 'Il sera livré', 'mercredi 4 mars'];
    const today = ['Jour de livraison', ...parcel, 'Il sera livré', "aujourd'hui", 'code confidentiel suivant :'];
    const driver = (...said: string[]) =>
      readMailDriver(new URL('mail://notif-colissimo-laposte.info/1'), lines(...said));

    expect(scan(...transit)).toEqual({
      trackingNumber: '6A00000000001',
      stage: 'shipped',
      steps: [{at: '2026-03-02T09:00:00.000Z', label: 'In transit'}],
      expected: {day: '2026-03-04'},
    });
    expect(scan(...transit, 'entre 10:00 et 14:00')?.expected).toEqual({day: '2026-03-04', from: '10:00', to: '14:00'});
    expect(scan(...today)).toMatchObject({steps: [{label: 'Out for delivery'}], expected: {day: '2026-03-02'}});
    expect(scan('Nouvelle livraison', ...parcel, 'Echec de livraison')).toMatchObject({
      steps: [{label: 'Could not be delivered'}],
      expected: null,
    });
    expect(scan('Colis livré', ...parcel, 'a été livré')?.stage).toBe('delivered');
    expect(scan('Offre du jour', ...parcel)).toBeUndefined();
    expect(isLeft(...transit)).toBe(false);
    // A code it reads makes a reminder, so the mail can go; one it can't stays.
    expect(driver(...today, '000000')).toEqual({code: '000000', day: '2026-03-02'});
    expect(driver(...transit)).toBeUndefined();
    expect(isLeft(...today, '000000')).toBe(false);
    expect(isLeft(...today)).toBe(true);
    expect(isLeft('Nouvelle livraison', ...parcel, 'Echec de livraison')).toBe(true);
  });

  it("read Vinted Go's mail that it has the parcel you dropped off as a step of that parcel", () => {
    const read = readMailPage('no-reply@vinted.com', {
      subject: 'Nous allons nous occuper de ton colis ! #1234567890123456',
      html:
        '<p>Numéro de suivi :</p><p>1234567890123456</p><p>Détails de la commande</p><p>An example brass be...</p>' +
        '<p>25.00 €</p>',
    });

    expect(read.facts).toEqual([]);
    expect(read.scans).toEqual([
      {
        trackingNumber: '1234567890123456',
        stage: 'shipped',
        steps: [{at: '2026-03-02T09:00:00.000Z', label: 'Handed to the carrier'}],
        sold: 'An example brass be',
      },
    ]);
  });

  it("read Vinted Go's mail that a parcel arrives today as out for delivery, expected that day", () => {
    const read = readMailPage('no-reply@vinted.com', {
      subject: "Ton colis arrive aujourd'hui ! #1234567890123456",
      html:
        '<p>Date de livraison estimée</p><p>02/03/2026</p><p>Numéro de suivi :</p><p>1234567890123456</p>' +
        '<p>Détails de la commande</p><p>An example brass bell</p><p>25.00 €</p>',
    });

    expect(read.facts).toEqual([]);
    expect(read.scans).toEqual([
      {
        trackingNumber: '1234567890123456',
        stage: 'shipped',
        steps: [{at: '2026-03-02T09:00:00.000Z', label: 'Out for delivery'}],
        expected: {day: '2026-03-02'},
      },
    ]);
  });

  it('tell the notices, done with as they are, from the mails you still have to act on', () => {
    const notice = (sender: string, subject: string) =>
      isNotice(new URL(`mail://${sender}/1`), {source: 'tracking', subject, html: '<p>Bonjour</p>'});
    for (const subject of [
      'Votre annonce "Brass bell" est en ligne',
      'La modification de votre annonce "Brass bell" est en ligne',
      'Suppression de vos annonces sur leboncoin.fr',
      'Votre virement est en route !',
      'Bonne nouvelle, le vendeur a confirmé la disponibilité de votre commande',
    ])
      expect(notice('leboncoin.fr', subject), subject).toBe(true);
    expect(notice('vinted.fr', 'Le transfert bancaire est en cours')).toBe(true);
    expect(notice('relay.vinted.com', 'Suite à votre livraison shop2shop')).toBe(true);

    for (const [sender, subject] of [
      ['leboncoin.fr', "gardez l'accès à votre porte-monnaie !"],
      ['vinted.fr', "Bordereau d'envoi Vinted - à utiliser avant le 9/12/2026 17 h 30 pour Brass bell"],
      ['vinted.fr', 'Brass bell - Confirmation requise'],
      ['example.org', 'Suite à votre livraison'],
    ]) {
      expect(notice(sender, subject), subject).toBe(false);
      const read = readMailPage(`no-reply@${sender}`, {subject, html: '<p>Bonjour</p>'});
      expect([...read.facts, ...read.scans], subject).toEqual([]);
    }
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
