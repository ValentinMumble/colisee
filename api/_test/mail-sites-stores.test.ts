// The readers of the shops Colisée also reads on their own sites (Decathlon, Fnac, Darty, IKEA, Materiel.net) against
// small made-up mails, shaped like each shop's own (no real orders, names or numbers), sent through the readers' table
// as api/capture.ts sends a mail from scripts/mail-watch.py.
import {describe, expect, it} from 'vitest';
import {readMailOf, readMailPage} from './mails.js';

/** Yesterday: a mail this recent keeps its own stage (an older order is settled as done). */
const recent = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

describe('Decathlon', () => {
  it('reads the newest layout: each item over its price for all its quantity, keyed in capitals', () => {
    const [order] = readMailOf('noreply-fr@service.decathlon.com', {
      subject: 'Votre commande est validée !',
      html: `
        <p>Numéro de commande FR1AB2CD3EF4</p><p>Statut de la commande :</p><p>En cours</p>
        <p>Détail de votre commande</p><p>Colis 1</p><p>Livraison prévue le 05/03/2026</p>
        <img src="https://contents.mediadecathlon.com/p1000001/k$aaa/picture.jpg">
        <p>Example energy bars, x10</p><p>19,98 €</p><p>Taille: Sans taille Qté: 2</p>
        <img src="https://contents.mediadecathlon.com/p1000002/k$bbb/picture.jpg">
        <p>Example cycling gloves</p><p>24,99 €</p><p>Taille:</p><p>L</p><p>Qté: 1</p>
        <p>Sous-total (3 produit(s))</p><p>44,97 €</p><p>Frais de livraison</p><p>0,00 €</p>
        <p>Total :</p><p>44,97 €</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      site: 'decathlon',
      side: 'purchase',
      id: 'FR1AB2CD3EF4',
      title: 'Example cycling gloves + 1 more',
      photo: 'https://contents.mediadecathlon.com/p1000002/k$bbb/picture.jpg',
      price: 4497,
      currency: 'EUR',
      stage: 'paid',
      items: [
        {name: 'Example energy bars, x10', price: 1998},
        {name: 'Example cycling gloves', price: 2499},
      ],
    });
  });

  it('reads the older layouts by their refs, keying an all-digit number in lower case as its site does', () => {
    const [order] = readMailOf('noreply-fr@service.decathlon.com', {
      subject: 'Votre commande est validée !',
      html: `
        <p>Commande n° FR10000000001</p><p>Détail de la commande</p><p>Colis</p>
        <img src="https://contents.mediadecathlon.com/p1000003/k$ccc/sq/Example.jpg">
        <p>EXAMPLEBRAND</p><p>12 € - 20%</p><p>9.60 €</p><p>Example bottle cage</p><p>ref. 1000001</p>
        <p>2 x 9.60 €</p><p>Taille : Taille unique</p>
        <img src="https://contents.mediadecathlon.com/p1000004/k$ddd/sq/Example.jpg">
        <p>EXAMPLEBRAND</p><p>30 €</p><p>Example saddle bag</p><p>ref. 1000002</p><p>1 x 30 €</p>
        <p>Sous-total (3 articles)</p><p>49,20 €</p><p>Frais de livraison</p><p>2,00 €</p><p>Total : 51,20 €</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      id: 'fr10000000001',
      title: 'Example saddle bag + 1 more',
      photo: 'https://contents.mediadecathlon.com/p1000004/k$ddd/sq/Example.jpg',
      price: 5120,
      items: [
        {name: 'Example bottle cage', price: 1920},
        {name: 'Example saddle bag', price: 3000},
      ],
    });
    const [first] = readMailOf('noreply-fr@service.decathlon.com', {
      subject: 'Votre commande Decathlon est validée !',
      html: `
        <p>Merci pour votre commande fr1000000002 , nous lançons sa préparation depuis nos entrepôts.</p>
        <p>EXAMPLEBRAND</p><p>EXAMPLE GRAVEL BIKE</p><p>Ref:1000003</p><p>X1</p><p>600,00 €</p><p>600,00 €</p>
        <p>Montant de la commande :</p><p>600,00 €</p><p>Montant total :</p><p>600,00 €</p>`,
      date: recent,
    });
    expect(first).toMatchObject({id: 'fr1000000002', title: 'EXAMPLE GRAVEL BIKE', price: 60000, stage: 'paid'});
  });

  it('reads a store receipt with no loyalty card, and leaves a carded one (and one with no items) to the site', () => {
    const text = [
      'Thank you for your recent purchase at Example Store.',
      '',
      'Transaction ID: 100000000000000000000020260301120000',
      'Date: 1 mars 2026, 12:00:00',
      '',
      'EXAMPLE INNER TUBE Sans taille (x1) 4,00 €',
      'EXAMPLE BIKE LIGHT Sans taille (x1) 9,00 €',
      '',
      'Total: 13,00 €',
    ].join('\r\n');
    const [receipt] = readMailOf('noreply@eticket.decathlon.fr', {
      subject: 'Votre ticket Decathlon pour un montant de 13,00 € le 01-03-2026',
      text,
      html: '<p>Merci pour votre visite !</p><p>Créer un compte ></p>',
    });
    expect(receipt).toMatchObject({
      site: 'decathlon',
      id: '100000000000000000000020260301120000',
      title: 'EXAMPLE BIKE LIGHT + 1 more',
      price: 1300,
      person: 'a Decathlon store',
      stage: 'done',
    });
    const carded = readMailOf('noreply@eticket.decathlon.fr', {
      subject: 'Votre ticket Decathlon pour un montant de 13,00 € le 01-03-2026',
      text,
      html: '<p>Numéro de carte client : 1000000000000</p>',
    });
    expect(carded).toEqual([]);
    const total = readMailOf('noreply-dkt-cashtills@decathlon.com', {
      subject: 'Votre ticket Décathlon pour un montant de 13 €  le 01-03-2026',
      html: '<p>Votre ticket de caisse du 01-03-2026</p><p>13 €</p><p>EXAMPLE STORE</p>',
    });
    expect(total).toEqual([]);
  });
});

describe('Fnac', () => {
  it('reads a Fnac Photo order under its own number', () => {
    const [prints] = readMailOf('commande@photos.fnac.com', {
      subject: 'Votre commande a bien été enregistrée !',
      html: `
        <p>Numéro de commande : 1000000001</p><p>Date de commande : 01/03/2026</p><p>Votre commande</p>
        <img src="https://photo.fnac.com/media/catalog/product/cache/aaa/a/g/example.jpg">
        <p>Agrandissement photo</p><p>20 Tirages 10x15</p><p>Finition mat</p><p>Quantité : 20</p><p>6,00 €</p>
        <p>Paiement</p><p>Sous-total</p><p>6,00 €</p><p>Frais de traitement</p><p>2,90 €</p><p>Total</p><p>8,90 €</p>`,
      date: recent,
    });
    expect(prints).toMatchObject({
      site: 'fnac',
      id: '1000000001',
      title: 'Agrandissement photo, 20 Tirages 10x15',
      photo: 'https://photo.fnac.com/media/catalog/product/cache/aaa/a/g/example.jpg',
      price: 890,
      person: 'Fnac Photo',
      stage: 'paid',
    });
  });

  it('reads a Fnac.com order under the number its mail names, with its seller, record maker and delivery fee', () => {
    const [order, ...more] = readMailOf('service-clientele@fnac.com', {
      subject: 'Votre commande Fnac.com du dimanche 1 mars 2026',
      html: `
        <p>N° de commande :</p><p>AB1CD2EF3GH4J</p><p>Votre commande a été enregistrée.</p>
        <p>Vendu par EXAMPLE RECORDS</p><p>1 x</p><p>Example Album</p><p>Example Band</p><p>Vinyle album</p>
        <p>30</p><p>€50</p><p>Sous 2 à 4 semaines</p><p>Frais d'expédition</p><p>3</p><p>€49</p>
        <p>PAIEMENT</p><p>Montant total TTC</p><p>33</p><p>€99</p><p>Carte de paiement</p><p>33</p><p>€99</p>
        <img src="https://static.fnac-static.com/multimedia/Images/FR/NR/00/00/00/1/1535-1/example.jpg">`,
      date: recent,
    });
    expect(more).toEqual([]);
    expect(order).toMatchObject({
      site: 'fnac',
      side: 'purchase',
      id: 'AB1CD2EF3GH4J',
      title: 'Example Album, Example Band',
      photo: 'https://static.fnac-static.com/multimedia/Images/FR/NR/00/00/00/1/1535-1/example.jpg',
      price: 3399,
      currency: 'EUR',
      person: 'EXAMPLE RECORDS',
      stage: 'paid',
    });
  });

  it('reads a basket sent as several orders, each under its own number, and leaves out an e-book', () => {
    const block = (number: string, name: string, kind: string, price: string) =>
      `<p>Numéro de commande: ${number}</p><p>Vendu par Fnac.com</p><p>1 x</p><p>${name}</p><p>${kind}</p>${price}
       <p>Aujourd'hui</p><p>Frais d'expédition</p><p>Gratuit</p>`;
    const mail = (total: string) =>
      readMailOf('service-clientele@fnac.com', {
        subject: 'Votre commande Fnac.com du dimanche 1 mars 2026',
        html: `
          <p>N° de commande :</p><p>AB1CD2EF3GH4J</p><p>Votre commande a été enregistrée.</p>
          ${block('AB1CD2EF3GH4J', 'Example Book', 'broché', '<p>28€</p>')}
          ${block('KL5MN6PQ7RS8T', 'Example Mouse', 'Souris', '<p>7</p><p>€20</p>')}
          ${block('UV9WX0YZ1AB2C', 'Example Novel', 'ebook (ePub)', '<p>9</p><p>€99</p>')}
          <p>PAIEMENT</p><p>Montant total TTC</p>${total}`,
        date: recent,
      });

    expect(mail('<p>45</p><p>€19</p>')).toMatchObject([
      {id: 'AB1CD2EF3GH4J', title: 'Example Book', price: 2800, person: 'Fnac'},
      {id: 'KL5MN6PQ7RS8T', title: 'Example Mouse', price: 720, person: 'Fnac'},
    ]);
    // Orders that do not add up to the mail's total are not sure: none is kept.
    expect(mail('<p>40</p><p>€00</p>')).toEqual([]);
  });

  it('reads the order mails as Fnac.com writes them since December 2026', () => {
    const picture = (letter: string) => `im/1000000/${letter.repeat(64)}.jpg`;
    const item = (name: string, details: string[], price: string, letter: string) =>
      `<img src="https://r.notify1-fc.fnac.com/${picture(letter)}?e=token"><p>${name}</p>
       ${details.map(detail => `<p>${detail}</p>`).join('')}<p>Quantité : 1</p><p>${price}</p>
       <p>Livraison : du 5 au 6 mars</p>`;
    const mail = (total: string, orders: string) =>
      readMailOf('service-clientele@fnac.com', {
        subject: 'Votre commande fnac.com est confirmée !',
        html: `
          <p>Votre commande est confirmée, on s'en occupe !</p><p>Détail de ma commande</p>${orders}
          <p>Livraison à domicile</p><p>Adresse de livraison</p><p>1 rue Example</p>
          <p>Paiement</p><p>Mode de règlement</p><p>Chèque cadeau</p><p>Montant total TTC</p><p>${total}</p>
          <img src="https://r.notify1-fc.fnac.com/${picture('f')}?e=token">`,
        date: recent,
      });
    const own = `<p>N° de commande : AB1CD2EF3GH4J</p><p>Vendu par</p><p>Frais de livraison : Gratuits</p>
      ${item('Example Bricks', ['Example Toys'], '27,50 €', 'a')}${item('Example Album', ['CD album'], '7,00 €', 'b')}`;
    const sellers = `
      <p>N° de commande : KL5MN6PQ7RS8T</p><p>Vendu et livré par EXAMPLE RECORDS</p>
      <p>Frais de livraison : 2,80 €</p>${item('Example Vinyl', ['Example Band', 'Vinyle album'], '16,20 €', 'c')}
      <p>N° de commande : UV9WX0YZ1AB2C</p><p>Vendu et livré par EXAMPLE MUSIC</p>
      <p>Frais de livraison : 4,90 €</p>${item('Example Stand', ['Accessoire'], '19,90 €', 'd')}`;

    expect(mail('34,50 €', own)).toMatchObject([
      {
        site: 'fnac',
        id: 'AB1CD2EF3GH4J',
        title: 'Example Bricks + 1 more',
        items: [
          {name: 'Example Bricks', price: 2750},
          {name: 'Example Album', price: 700},
        ],
        photo: `https://img-cache.net/${picture('a')}`,
        price: 3450,
        currency: 'EUR',
        person: 'Fnac',
        stage: 'paid',
      },
    ]);
    expect(mail('43,80 €', sellers)).toMatchObject([
      {
        id: 'KL5MN6PQ7RS8T',
        title: 'Example Vinyl, Example Band',
        photo: `https://img-cache.net/${picture('c')}`,
        price: 1900,
        person: 'EXAMPLE RECORDS',
      },
      {
        id: 'UV9WX0YZ1AB2C',
        title: 'Example Stand',
        photo: `https://img-cache.net/${picture('d')}`,
        price: 2480,
        person: 'EXAMPLE MUSIC',
      },
    ]);
    expect(mail('40,00 €', sellers)).toEqual([]);
  });

  it('moves an order on from its parcel mail, and leaves customer service mails out', () => {
    const [shipped] = readMailOf('service-clientele@fnac.com', {
      subject: 'Votre colis est en route',
      html: `<p>N° de commande : AB1CD2EF3GH4J</p><p>Votre colis est en route.</p><p>1 x Example Album</p>`,
      date: recent,
    });
    expect(shipped).toMatchObject({site: 'fnac', id: 'AB1CD2EF3GH4J', stage: 'shipped'});
    expect(shipped.title).toBeUndefined();
    expect(shipped.price).toBeUndefined();
    const [bySeller] = readMailOf('service-clientele@fnac.com', {
      subject: 'La commande Fnac.com n°AB1CD2EF3GH4J vient de vous être envoyée',
      html: `<p>N° de</p><p>commande :</p><p>AB1CD2EF3GH4J</p><p>1</p><p>x Example Album</p><p>6€</p><p>64</p>`,
      date: recent,
    });
    expect(bySeller).toMatchObject({site: 'fnac', id: 'AB1CD2EF3GH4J', stage: 'shipped'});
    expect(bySeller.price).toBeUndefined();
    const [delivered] = readMailOf('service-clientele@fnac.com', {
      subject: 'Votre colis Fnac.com a été livré',
      html: `<p>N° de</p><p>commande :</p><p>AB1CD2EF3GH4J</p><p>Votre commande a été livrée !</p>`,
      date: recent,
    });
    expect(delivered).toMatchObject({site: 'fnac', id: 'AB1CD2EF3GH4J', stage: 'delivered'});
    expect(delivered.timeline).toEqual([{at: new Date(recent).toISOString(), label: 'Delivered'}]);
    const [part] = readMailOf('service-clientele@fnac.com', {
      subject: "Votre colis est en route, d'autres le suivront",
      html: `<p>Commande N° : AB1CD2EF3GH4J</p><p>Colis N° : 6A00000000001</p>
        <a href="https://www.laposte.fr/outils/suivre-vos-envois?code=6A00000000001">Suivre mon colis</a>
        <p>Contenu de votre colis</p><p>Example Album</p><p>Le reste arrivera bientôt</p><p>Example Bricks</p>`,
      date: recent,
    });
    expect(part).toMatchObject({
      id: 'AB1CD2EF3GH4J',
      stage: 'shipped',
      partSent: true,
      carrier: 'Colissimo',
      trackingNumber: '6A00000000001',
      timeline: [{label: 'Shipped', detail: 'Part of the order, the rest comes later'}],
    });
    expect(part.title).toBeUndefined();
    expect(shipped.partSent).toBeUndefined();
    const [last] = readMailOf('service-clientele@fnac.com', {
      subject: 'Votre dernier colis est en route',
      html: `<p>Commande N° : AB1CD2EF3GH4J</p><p>Colis N° : 8A00000000002</p>
        <a href="https://www.laposte.fr/outils/suivre-vos-envois?code=8A00000000002">Suivre mon colis</a>
        <p>Contenu de votre colis</p><p>Example Bricks</p><p>27€99</p>`,
      date: recent,
    });
    expect(last).toMatchObject({id: 'AB1CD2EF3GH4J', stage: 'shipped', trackingNumber: '8A00000000002'});
    expect(last.partSent).toBeUndefined();
    const accepted = readMailOf('service-clientele@fnac.com', {
      subject: 'Acceptation de votre commande Fnac.com n°AB1CD2EF3GH4J',
      html: `<p>N° de commande : AB1CD2EF3GH4J</p>`,
      date: recent,
    });
    expect(accepted).toEqual([]);
    const help = readMailOf('service-clientele@fnac.com', {
      subject: 'Message important - Votre commande N° AB1CD2EF3GH4J',
      html: `<p>N° de commande : AB1CD2EF3GH4J</p><p>Nous revenons vers vous au sujet de votre commande.</p>`,
      date: recent,
    });
    expect(help).toEqual([]);
  });
});

describe('Darty', () => {
  it('reads its own order and a marketplace seller part, both by their transaction number', () => {
    const [own] = readMailOf('no-reply@darty.com', {
      subject: 'Confirmation de votre commande sur Darty.com',
      html: `
        <p>RAPPEL DE VOTRE COMMANDE</p><p>N° de transaction : 10000001</p><p>Mode de paiement :</p><p>Carte</p>
        <p>Lave linge hublot</p><p>Disponibilité des pièces détachées :</p><p>7 ans</p>
        <p>EXAMPLE WASHER 1000</p><p>1</p><p>300,00 €</p>
        <p>Frais de livraison</p><p>Offerts</p><p>Total de votre commande [TTC]</p><p>300,00</p><p>€</p>`,
      date: recent,
    });
    expect(own).toMatchObject({
      site: 'darty',
      id: '10000001',
      title: 'EXAMPLE WASHER 1000',
      price: 30000,
      currency: 'EUR',
      person: 'Darty',
      stage: 'paid',
    });
    const [part] = readMailOf('ne-pas-repondre@darty.com', {
      subject: 'Merci de votre achat sur darty.com',
      html: `
        <p>N° transaction 1000000002</p><p>Votre commande est enregistrée !</p>
        <p>Produit(s)</p><p>Prix (TTC)</p><p>Vendu par EXAMPLESELLER</p><p>Example Film Camera</p><p>40,00 €</p>
        <p>Frais de livraison</p><p>5,00 €</p><p>Total de votre commande</p><p>45,00 €</p>`,
      date: recent,
    });
    expect(part).toMatchObject({
      id: '1000000002',
      title: 'Example Film Camera',
      price: 4500,
      person: 'EXAMPLESELLER',
    });
    const reminder = readMailOf('service@darty.com', {
      subject: 'Votre livraison Darty',
      html: '<p>RAPPEL DE VOTRE COMMANDE</p><p>Numéro de commande : 1000000000003</p><p>Quantité livrée : 1</p>',
    });
    expect(reminder).toEqual([]);
  });
});

describe('IKEA', () => {
  it('reads each item by its name and kind, with its line total and picture', () => {
    const item = (name: string, kind: string, price: string, total: string, quantity: number, picture: string) => `
      <tr><td><img class="thumbnail-mobile" src="https://www.ikea.com/fr/fr/images/products/${picture}.jpg" alt="${name}"></td>
      <td class="item-info-container"><p><b>${name}</b><br/>${kind}<br/><b>${price}<br/></b>blanc<br/>Article numéro: 000.000.00</p>
      <table><tr><td><p class="p-itemprice"><b>x ${quantity}</b></p></td><td><p class="p-itemprice"><b>${total}</b></p></td></tr></table></td></tr>`;
    const [order] = readMailOf('do-not-reply@ikea.com', {
      subject: 'Merci pour votre commande',
      html: `
        <p>Numéro de la commande</p><p>1000000001</p><p>Date de commande</p><p>01.03.2026 12:00</p>
        <table>${item('EXEMPEL', 'boîte de rangement', '5,00 €', '10,00 €', 2, 'exempel-box')}
        ${item('PROVA', 'étagère murale', '30,00 €', '30,00 €', 1, 'prova-shelf')}</table>
        <p>TOTAL (TTC)</p><p>40,00 €</p>`,
      date: recent,
    });
    expect(order).toMatchObject({
      site: 'ikea',
      id: '1000000001',
      title: 'PROVA, étagère murale + 1 more',
      photo: 'https://www.ikea.com/fr/fr/images/products/prova-shelf.jpg',
      price: 4000,
      stage: 'paid',
      items: [
        {name: 'EXEMPEL, boîte de rangement', price: 1000},
        {name: 'PROVA, étagère murale', price: 3000},
      ],
    });
  });
});

describe('Materiel.net and Relais Colis', () => {
  it('leaves the Materiel.net mails to its site, and reads a Relais Colis arrival as its parcel at the pick-up point', () => {
    const shipped = readMailOf('info@materiel.net', {
      subject: 'Votre commande 10000001 a été expédiée',
      html: "<p>Votre commande n°10000001 a été expédiée aujourd'hui.</p><p>1</p><p>Example Keyboard</p>",
    });
    expect(shipped).toEqual([]);
    const {facts, scans} = readMailPage('noreply@relaiscolis.com', {
      subject: 'Votre colis EXAMPLESHOP est arrivé dans votre Relais Colis',
      html: '<p>Votre colis EXAMPLESHOP 1000000001 est disponible dans votre Relais Colis.</p>',
      date: '2026-03-02T10:00:00+01:00',
    });
    expect(facts).toEqual([]);
    expect(scans).toEqual([
      {
        trackingNumber: '1000000001',
        stage: 'pickup',
        steps: [{at: '2026-03-02T09:00:00.000Z', label: 'At the pick-up point'}],
      },
    ]);
  });
});
