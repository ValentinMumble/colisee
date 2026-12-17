// The readers of shops G to Z against small made-up mails, shaped like each shop's own (no real orders, names or
// numbers), sent through the readers' table as api/capture.ts sends a mail from scripts/mail-watch.py.
import {describe, expect, it} from 'vitest';
import {readMailOf} from './mails.js';

/** One line of a mail per text. */
const paragraphs = (...lines: string[]) => lines.map(line => `<p>${line}</p>`).join('');

/** A table row per list of cells. */
const table = (...rows: string[][]) =>
  `<table>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table>`;

const AT = '2026-03-02T09:00:00.000Z';

describe('Google', () => {
  it('reads a device that ships, with its shipping in the total', () => {
    const html = paragraphs(
      'Order number: 1234.5678',
      'Ship to:',
      'Item',
      'Price',
      'Example Phone (16GB)',
      'Ships by March 9.',
      '300,00 €',
      'Shipping:',
      '5,00 €',
      'Total: 305,00 €',
    );
    const [fact] = readMailOf('googleplay-noreply@google.com', {
      name: 'Google Play',
      subject: 'Your Google Play Order Receipt',
      html,
    });

    expect(fact).toMatchObject({
      id: 'play.google.com/1234.5678',
      shop: 'Google Play',
      title: 'Example Phone (16GB)',
      price: 30500,
      currency: 'EUR',
      timeline: [{at: AT, label: 'Paid'}],
    });
  });

  it('leaves out an app: nothing ships', () => {
    const html = paragraphs('Order number: GPA.1', 'Item', 'Price', 'Example App', '1,49 €', 'Total: 1,49 €');

    expect(readMailOf('googleplay-noreply@google.com', {name: 'Google Play', subject: 'Receipt', html})).toEqual([]);
  });
});

describe('La Bécanerie', () => {
  it('reads its order mail, items in a table', () => {
    const html =
      paragraphs('Numéro de commande : 100200') +
      table(['Référence', 'Produit(s)', 'Qte', 'Prix'], ['AB1', 'Example spark plug', '1', '4,70 €']) +
      paragraphs('TOTAL PANIER TTC :', '9,80 €');
    const [fact] = readMailOf('ne-pas-repondre@la-becanerie.com', {
      subject: 'Votre commande est validée !',
      html,
    });

    expect(fact).toMatchObject({
      id: 'la-becanerie.com/100200',
      shop: 'La Bécanerie',
      title: 'Example spark plug',
      price: 980,
    });
  });
});

describe('momox shop', () => {
  it('reads each book (its state left out) with its picture, and the total', () => {
    const html =
      '<img src="https://images2.medimops.eu/product/aa/M001-small.jpg">' +
      paragraphs('Example Novel, Très bon état', 'EAN: 9780000000001', '3,20 €', '1', '3,20 €') +
      '<img src="https://images2.medimops.eu/product/bb/M002-small.jpg">' +
      paragraphs('Another Book', 'EAN: 9780000000002', '6,40 €', '1', '6,40 €', 'Total : 12,59 €');
    const [fact] = readMailOf('service@momox-shop.fr', {
      subject: 'Votre commande chez momox-shop.fr (#900800700)',
      html,
    });

    expect(fact).toMatchObject({
      id: 'momox-shop.fr/900800700',
      shop: 'momox shop',
      title: 'Another Book + 1 more',
      photo: 'https://images2.medimops.eu/product/bb/M002-small.jpg',
      items: [
        {name: 'Example Novel', price: 320},
        {name: 'Another Book', price: 640},
      ],
      price: 1259,
    });
  });

  it('reads its late 2026 mail: the state after a dash, the totals under all their labels', () => {
    const html =
      '<img src="https://images2.medimops.eu/product/aa/M001-small.jpg">' +
      paragraphs(
        'N° de commande : 900800701',
        'Example Album - Live - Très bon état - À offrir',
        'EAN : 0000000000001',
        'Quantité : 1',
        "Prix à l'unité : 3.20 €",
        '3.20 €',
      ) +
      '<img src="https://images2.medimops.eu/product/bb/M002-small.jpg">' +
      paragraphs(
        "Another Album - D'occasion - bon état",
        'EAN : 0000000000002',
        'Quantité : 2',
        "Prix à l'unité : 2.00 €",
        '4.00 €',
        'Total des articles (HT) :',
        'Code promo :',
        'Frais de livraison :',
        'Prix total (TVA incluse) :',
        '7.20 €',
        '0',
        '2.99 €',
        '10.19 €',
        'Mode de paiement :',
      );
    const [fact] = readMailOf('service@service.momox-shop.fr', {
      subject: 'Votre commande momox shop n°900800701',
      html,
    });

    expect(fact).toMatchObject({
      id: 'momox-shop.fr/900800701',
      items: [
        {name: 'Example Album - Live', price: 320},
        {name: 'Another Album', price: 400},
      ],
      price: 1019,
    });
  });

  it('moves the order on from its "sent" mail, which names the books with no price', () => {
    const [fact] = readMailOf('service@service.momox-shop.fr', {
      subject: "Confirmation d'expédition de votre commande 900800701",
      html: paragraphs('N° de commande : 900800701', 'Example Album - Live', '- 0000000000001 -', 'CD'),
      date: new Date(Date.now() - 86_400_000).toISOString(),
    });

    expect(fact).toMatchObject({id: 'momox-shop.fr/900800701', stage: 'shipped', timeline: [{label: 'Shipped'}]});
    expect(fact.title).toBeUndefined();
  });
});

describe('Probikeshop', () => {
  it('reads its order mail, each name cut at its reference', () => {
    const html =
      paragraphs('Commande n° 7001234') +
      table(['Produit(s)', 'Qté', 'Prix'], ['Example tyre 700x25c(123456) Couleur : Noir', '2', '39,98 €']) +
      paragraphs('Total : 44,97 €');
    const [fact] = readMailOf('noreply@probikeshop.fr', {subject: 'Traitement de la commande', html});

    expect(fact).toMatchObject({id: 'probikeshop.fr/7001234', title: 'Example tyre 700x25c', price: 4497});
  });
});

describe('Rue du Commerce', () => {
  it('reads its marketplace order mail with the seller', () => {
    const html =
      paragraphs('Vos articles EXAMPLE STORE') +
      table(['Détails articles', 'Quantité', 'Prix'], ['Example fitted sheet', '1', '12.30']) +
      paragraphs('Montant total : 17,30 €');
    const [fact] = readMailOf('noreply@rueducommerce.com', {subject: 'Merci pour votre commande n°5000000001', html});

    expect(fact).toMatchObject({
      id: 'rueducommerce.fr/5000000001',
      shop: 'Rue du Commerce',
      title: 'Example fitted sheet',
      price: 1730,
      person: 'EXAMPLE STORE',
    });
  });

  it('leaves out a cancellation: it names no item', () => {
    const html = paragraphs('Votre commande n°5000000001 a été annulée.');

    expect(readMailOf('noreply@rueducommerce.com', {subject: 'Annulation de votre commande', html})).toEqual([]);
  });
});

describe('Cdiscount (servicenotification.net)', () => {
  it('leaves its mails to the Cdiscount site reader', () => {
    const html = '<p>Référence commande : 1234 - 2501011200ABCDE</p><p>1x Example lamp</p><p>Prix : 20,00 €</p>';

    expect(readMailOf('noreply@servicenotification.net', {name: 'Cdiscount', subject: 'Votre commande', html})).toEqual(
      [],
    );
  });
});

describe('VSX France', () => {
  it('reads each item as its quantity times its unit price', () => {
    const html =
      paragraphs('Référence : 300400') +
      table(
        ['Qté', 'Désignation', 'Prix unitaire'],
        ['2', 'Example fork boot (EX01)', '7,50 €'],
        ['1', 'Example fuel filter (EX02)', '2,30 €'],
      ) +
      paragraphs('Montant total TTC : 22,30 €');
    const [fact] = readMailOf('shop@solex-motobecane.com', {subject: 'Confirmation de commande 300400', html});

    expect(fact).toMatchObject({
      id: 'solex-motobecane.com/300400',
      shop: 'VSX France',
      title: 'Example fork boot + 1 more',
      items: [
        {name: 'Example fork boot', price: 1500},
        {name: 'Example fuel filter', price: 230},
      ],
      price: 2230,
    });
  });
});

describe('Ulule', () => {
  const picture = 'https://img.ulule.com/display/abc/thumbnail/230x126/presales/1/2/3/12321/logo.png';

  it('reads a pledge for a reward that ships, named by its project', () => {
    const html =
      `<img src="${picture}">` +
      paragraphs('Vous avez contribué pour un montant de', '25.00 €', 'Adresse de livraison', '1 example street');
    const [fact] = readMailOf('postman@ulule.com', {
      subject: 'Votre paiement au projet Example Notebooks est bien enregistré',
      html,
    });

    expect(fact).toMatchObject({
      id: 'ulule.com/12321',
      shop: 'Ulule',
      title: 'Example Notebooks',
      photo: picture,
      price: 2500,
    });
  });

  it('leaves out a pledge with nothing to send', () => {
    const html =
      `<img src="${picture}">` +
      paragraphs(
        'Vous avez contribué pour un montant de',
        '2.00 €',
        'Adresse de livraison',
        "Pas d'adresse de livraison",
      );

    expect(
      readMailOf('postman@ulule.com', {subject: 'Votre paiement au projet Example Film est bien enregistré', html}),
    ).toEqual([]);
  });
});

describe('Gmail senders', () => {
  it('reads a small shop order mail sent from a Gmail address, the shop named by its site', () => {
    const html =
      paragraphs('Votre commande N° 123456 sur example-scooters.com') +
      table(
        ['Description', 'Prix', 'Qté', 'Total'],
        ['Example clutch nut', '€ 2.00', '1', '€ 2.00'],
        ['Total:', '€ 7.00'],
      ) +
      paragraphs('Total : 7,00 €');
    const [fact] = readMailOf('example.scooters@gmail.com', {
      name: 'Example Scooters',
      subject: 'Votre commande',
      html,
    });

    expect(fact).toMatchObject({
      id: 'example-scooters.com/123456',
      shop: 'Example Scooters',
      title: 'Example clutch nut',
      price: 700,
    });
  });

  it('leaves out a reply', () => {
    const html = paragraphs('Votre commande N° 123456', 'Total : 7,00 €');

    expect(readMailOf('someone@gmail.com', {subject: 'Re: Votre commande', html})).toEqual([]);
  });
});

describe('LDLC and Zoomalia', () => {
  it('leave their mails out: they name the order, not its items', () => {
    expect(
      readMailOf('noreply@ldlc.com', {subject: 'Votre facture pour la commande 12345678', html: '<p>-</p>'}),
    ).toEqual([]);
    expect(
      readMailOf('contact@sndr.zoomalia.com', {subject: 'Votre commande Zoomalia est validée', html: '<p>-</p>'}),
    ).toEqual([]);
  });
});
