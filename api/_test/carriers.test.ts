// The carriers' Track page readers against small made-up pages, shaped like the carriers' own (no real parcels,
// numbers, places or pick-up points): each scan in English, its Paris time in UTC, in time order, and where the parcel
// stands. La Poste's reader is in readers.test.ts.
import {describe, expect, it} from 'vitest';
import {readablePage} from '../_lib/carriers.js';
import {readPage} from '../_lib/readers.js';
import {readTrackInfo} from '../_lib/track17.js';

// The made-up pages go through the readers' table, as api/capture.ts sends a copied page.
const readCarrier = (url: string, body: unknown) => readPage({site: 'carrier', url, body}).scans;

describe('Chronopost', () => {
  // One row of the scans table its Track page loads, as drawn: day and time, carrier and scan, place and comment.
  const row = (when: string, scan: string, place: string) =>
    `<tr class="toggleElmt"><td>${when}</td><td>CHRONOPOST NETWORKS<br />${scan}</td><td colspan="2">${place}<br /></td></tr>`;
  const table = (...rows: string[]) => ({tab: `<table><tbody>${rows.join('')}</tbody></table>`});

  it('reads each scan in English with its place, winter time in UTC, by time, and a delivered parcel', () => {
    const [scans, ...others] = readCarrier(
      'https://www.chronopost.fr/tracking-no-cms/suivi-colis?&listeNumerosLT=XX000000001FR&langue=fr&_=1736900000000',
      table(
        row('jeudi 16/01/2025<br />14:05', 'Colis livré', 'Lieu : Lyon - FR (agence 0002)'),
        row('jeudi 16/01/2025<br />08:30', 'Colis en cours de livraison', 'Lieu : Lyon - FR (agence 0002)'),
        row('jeudi 16/01/2025<br />07:45', 'Instruction de livraison enregistrée', ''),
        row(
          'mercredi 15/01/2025<br />22:10',
          'Colis en cours d&#x27;acheminement',
          'Lieu : Paris Hub - FR (depot 0001)<br />Commentaire : Chargement du colis et départ du site',
        ),
        row(
          'mercredi 15/01/2025<br />10:00',
          'Colis déposé par l&#x27;expéditeur',
          'Lieu : Paris - FR<br />Point de proximité : Le Petit Relais',
        ),
      ),
    );

    expect(others).toEqual([]);
    expect(scans.trackingNumber).toBe('XX000000001FR');
    expect(scans.page).toBe('https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=XX000000001FR');
    expect(scans.stage).toBe('delivered');
    expect(scans.steps).toEqual([
      {at: '2025-01-15T09:00:00.000Z', label: 'Dropped off by the sender', detail: 'Paris, FR'},
      {at: '2025-01-15T21:10:00.000Z', label: 'On its way', detail: 'Paris Hub, FR'},
      // A scan it does not know keeps Chronopost's words; a row with no place has no detail.
      {at: '2025-01-16T06:45:00.000Z', label: 'Instruction de livraison enregistrée'},
      {at: '2025-01-16T07:30:00.000Z', label: 'Out for delivery', detail: 'Lyon, FR'},
      {at: '2025-01-16T13:05:00.000Z', label: 'Delivered', detail: 'Lyon, FR'},
    ]);
  });

  it('reads a Shop2Shop parcel from abroad, summer time in UTC, waiting at a pick-up point', () => {
    const [scans] = readCarrier(
      'https://www.chronopost.fr/tracking-no-cms/suivi-colis?&listeNumerosLT=00000000000001&langue=fr&_=1752500000000',
      table(
        row(
          'lundi 14/07/2025<br />12:00',
          'Colis disponible en relais Pickup',
          'Lieu : Lyon - FR<br />Point de proximité : Le Petit Relais',
        ),
        row('dimanche 13/07/2025<br />23:15', 'Entrée dans l&#x27;agence', 'Lieu : Lyon - FR (agence 0002)'),
        row('samedi 12/07/2025<br />01:04', 'Colis non connecté', 'Lieu : Somewhere - DE (depot 0003)'),
        row(
          'vendredi 11/07/2025<br />18:20',
          'Colis remis par le relais Pickup au chauffeur',
          'Lieu : Somewhere - DE<br />Point de proximité : Kiosk Am Markt',
        ),
        row('vendredi 11/07/2025<br />19:00', 'Colis pris en charge par le transporteur', 'Lieu : Somewhere - DE'),
      ),
    );

    expect(scans.trackingNumber).toBe('00000000000001');
    expect(scans.page).toBe('https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=00000000000001');
    expect(scans.stage).toBe('pickup');
    expect(scans.steps).toEqual([
      {at: '2025-07-11T16:20:00.000Z', label: 'Collected from the drop-off point', detail: 'Somewhere, DE'},
      {at: '2025-07-11T17:00:00.000Z', label: 'Picked up by the carrier', detail: 'Somewhere, DE'},
      // 01:04 in Paris on the 12th is still the 11th in UTC.
      {at: '2025-07-11T23:04:00.000Z', label: 'Missed its connection', detail: 'Somewhere, DE'},
      {at: '2025-07-13T21:15:00.000Z', label: 'Arrived at a depot', detail: 'Lyon, FR'},
      {at: '2025-07-14T10:00:00.000Z', label: 'Ready to collect', detail: 'Lyon, FR'},
    ]);
  });

  it('reads nothing from the other calls its Track page makes', () => {
    expect(
      readCarrier(
        'https://www.chronopost.fr/tracking-no-cms/showheader?listeNumerosLT=XX000000001FR&lang=fr',
        table(row('jeudi 16/01/2025<br />14:05', 'Colis livré', 'Lieu : Lyon - FR')),
      ),
    ).toEqual([]);
  });
});

describe('Mondial Relay', () => {
  const page = 'https://www.mondialrelay.fr/api/tracking?shipment=20000002&brand=MR&codePays=fr';

  it('reads each scan in English with its depot, Paris time in UTC, by time, and a delivered parcel', () => {
    const [scans, ...others] = readCarrier(page, {
      status: 'OK',
      Expedition: {
        Numero: 20000002,
        Evenements: [
          {Date: '2025-02-06T11:20:00.000', Libelle: 'Colis livré au destinataire'},
          {Date: '2025-02-03T09:12:30.123', Libelle: "Colis en préparation chez l'expéditeur"},
          {Date: '2025-02-03T17:40:05.456', Libelle: 'Colis pris en charge en Locker'},
          {Date: '2025-02-03T19:02:00.000', Libelle: 'Colis expédié depuis le site logistique'},
          {
            Date: '2025-02-04T02:15:00.000',
            Libelle: 'Prise en charge de votre colis sur notre site logistique de HUB PARIS-NORD.',
          },
          {Date: '2025-02-04T02:15:20.000', Libelle: 'Colis en cours de traitement sur le site HUB PARIS-NORD'},
          {
            Date: '2025-02-04T03:30:00.000',
            Libelle: 'Prise en charge de votre colis sur notre site logistique de HUB PARIS-NORD.',
          },
          {Date: '2025-02-04T05:00:00.000', Libelle: 'Colis expédié depuis le site HUB PARIS-NORD'},
          {
            Date: '2025-02-05T06:45:00.000',
            Libelle: 'Prise en charge de votre colis sur notre site logistique de LYON.',
          },
        ],
      },
    });

    expect(others).toEqual([]);
    // Mondial Relay gives its number as a number.
    expect(scans.trackingNumber).toBe('20000002');
    // Its Track page needs more than the number, so no link is made.
    expect(scans.page).toBeUndefined();
    expect(scans.stage).toBe('delivered');
    // "En cours de traitement" seconds after an arrival, and a second scan in at the same depot, add nothing.
    expect(scans.steps).toEqual([
      {at: '2025-02-03T08:12:30.000Z', label: 'Label created'},
      {at: '2025-02-03T16:40:05.000Z', label: 'Dropped off by the sender'},
      {at: '2025-02-03T18:02:00.000Z', label: 'Collected from the drop-off point'},
      {at: '2025-02-04T01:15:00.000Z', label: 'Arrived at a depot', detail: 'Hub Paris-Nord'},
      {at: '2025-02-04T04:00:00.000Z', label: 'Left a depot', detail: 'Hub Paris-Nord'},
      {at: '2025-02-05T05:45:00.000Z', label: 'Arrived at a depot', detail: 'Lyon'},
      {at: '2025-02-06T10:20:00.000Z', label: 'Delivered'},
    ]);
  });

  it('reads summer time in UTC', () => {
    const [scans] = readCarrier(page, {
      Expedition: {
        Numero: 20000002,
        Evenements: [{Date: '2025-07-14T12:00:00.000', Libelle: 'Colis pris en charge en Locker'}],
      },
    });

    expect(scans.steps).toEqual([{at: '2025-07-14T10:00:00.000Z', label: 'Dropped off by the sender'}]);
    expect(scans.stage).toBe('shipped');
  });

  it('reads nothing from its Track page as drawn, only from the call it loads', () => {
    expect(
      readCarrier('https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=20000002&language=FR', {
        Expedition: {Numero: 20000002, Evenements: [{Date: '2025-02-06T11:20:00.000', Libelle: 'Colis livré'}]},
      }),
    ).toEqual([]);
  });

  it('puts a parcel on its way to a locker, then waiting in it, at the pick-up point', () => {
    const [scans] = readCarrier(page, {
      Expedition: {
        Numero: 20000002,
        Evenements: [
          {Date: '2025-02-05T06:45:00.000', Libelle: 'Colis en route vers le point de livraison'},
          {Date: '2025-02-05T15:10:00.000', Libelle: '5 jours restants pour retirer le colis en Locker'},
        ],
      },
    });

    expect(scans.steps).toEqual([
      {at: '2025-02-05T05:45:00.000Z', label: 'On its way'},
      {at: '2025-02-05T14:10:00.000Z', label: 'Ready to collect'},
    ]);
    expect(scans.stage).toBe('pickup');
  });
});

describe('Vinted Go', () => {
  // Its Track page streams its data in pieces (`self.__next_f.push`), which may cut the scans list anywhere.
  const pageOf = (events: unknown[]) => {
    const stream = `1:["$","main",null,${JSON.stringify({parcel: {code: 'XX'}, trackingEvents: events})}]\n`;
    const cut = stream.indexOf('"group"') + 3;
    const push = (piece: string) => `<script>self.__next_f.push([1,${JSON.stringify(piece)}])</script>`;

    return `<!DOCTYPE html><html><body>${push(stream.slice(0, cut))}${push(stream.slice(cut))}</body></html>`;
  };
  const url = 'https://vintedgo.com/fr/tracking/1000000000000001?country=fr&region=europe';
  const events = [
    {id: 6, message: 'Colis livré', timestamp: '$D2025-07-15T16:02:00.000Z', group: 'delivered'},
    {
      id: 5,
      message: 'Le colis est prêt à être retiré en consigne',
      timestamp: '$D2025-07-14T10:30:00.000Z',
      group: 'ready_for_pickup',
    },
    {id: 4, message: 'Un message nouveau', timestamp: '$D2025-07-13T20:00:00.000Z', group: 'something_new'},
    {
      id: 3,
      message: 'Le colis est en chemin vers le/la consigne',
      timestamp: '$D2025-07-13T12:00:00.000Z',
      group: 'in_transit',
    },
    {
      id: 7,
      message: 'Colis arrivé au centre de tri: Lille, FR',
      timestamp: '$D2025-07-13T09:00:00.000Z',
      group: 'in_transit',
    },
    {
      id: 8,
      message: 'Le colis est en chemin vers Lille, FR',
      timestamp: '$D2025-07-13T08:00:00.000Z',
      group: 'in_transit',
    },
    {id: 2, message: 'Le colis a été déposé', timestamp: '$D2025-07-12T17:35:03.116Z', group: 'shipped'},
    {id: 1, message: 'Étiquette créée', timestamp: '$D2025-07-12T10:00:00.000Z', group: 'created'},
  ];

  it('reads each scan in English (its groups written "in_transit"), its UTC time as given, by time, and a delivered parcel', () => {
    const [scans, ...others] = readCarrier(url, pageOf(events));

    expect(others).toEqual([]);
    expect(scans.trackingNumber).toBe('1000000000000001');
    expect(scans.page).toBe('https://vintedgo.com/fr/tracking/1000000000000001');
    expect(scans.stage).toBe('delivered');
    expect(scans.steps).toEqual([
      {at: '2025-07-12T10:00:00.000Z', label: 'Label created'},
      {at: '2025-07-12T17:35:03.116Z', label: 'Dropped off by the sender'},
      {at: '2025-07-13T08:00:00.000Z', label: 'On its way', detail: 'Lille, FR'},
      {at: '2025-07-13T09:00:00.000Z', label: 'Arrived at a depot', detail: 'Lille, FR'},
      {at: '2025-07-13T12:00:00.000Z', label: 'On its way'},
      // A group it does not know keeps Vinted Go's words.
      {at: '2025-07-13T20:00:00.000Z', label: 'Un message nouveau'},
      {at: '2025-07-14T10:30:00.000Z', label: 'Ready to collect'},
      {at: '2025-07-15T16:02:00.000Z', label: 'Delivered'},
    ]);
  });

  it('puts a parcel that waits at its pick-up point or locker there', () => {
    const [scans] = readCarrier(url, pageOf(events.slice(1)));

    expect(scans.stage).toBe('pickup');
    expect(scans.steps.at(-1)).toEqual({at: '2025-07-14T10:30:00.000Z', label: 'Ready to collect'});
  });

  it('leaves a parcel with only its label where it was: not handed over yet', () => {
    const [scans] = readCarrier(url, pageOf(events.slice(-1)));

    expect(scans.steps).toEqual([{at: '2025-07-12T10:00:00.000Z', label: 'Label created'}]);
    expect(scans.stage).toBeUndefined();
  });

  it('reads nothing from the pages it loads ahead, which hold no scans', () => {
    expect(readCarrier('https://vintedgo.com/tracking?_rsc=abc123', '1:["$","main",null,{}]\n')).toEqual([]);
  });
});

describe('Orange Connex', () => {
  // Each number's block on its Track page, as drawn: the number, then a header row and its scans, newest first.
  const block = (number: string, scans: [string, string, string][]) =>
    `<div class="part1 col-md-12"><p data-v-0a63700d="" class="col-md-5 trackingNumber">${number}</p></div>` +
    '<div class="track-detail-list"><div class="detail-title"><p data-v-0a63700d="" class="col-md-3">Time</p> ' +
    '<p data-v-0a63700d="" class="col-md-6">Activity</p> <p data-v-0a63700d="" class="col-md-3">Location</p></div>' +
    scans
      .map(
        ([when, activity, location]) =>
          `<div class=""><p data-v-0a63700d="" class="col-md-3">${when}</p> <p data-v-0a63700d="" class="col-md-6">` +
          `${activity}</p> <p data-v-0a63700d="" class="col-md-3">${location}</p></div>`,
      )
      .join('') +
    '</div>';
  const place = (city: string, country: string) =>
    `<span data-v-0a63700d="">${city},</span>\n                              ${country}\n                              <!---->`;

  it('reads every number on the page, its times as Paris time, each scan in English, by time', () => {
    const read = readCarrier(
      'https://www.orangeconnex.com/tracking?language=en&trackingnumber=OC0000000000000001,OC0000000000000002',
      `<html><body>${block('OC0000000000000001', [
        ['2025/01/20 14:10', 'Delivered', place('Paris', 'FR')],
        ['2025/01/18 09:00', 'Arrived At Destination Country', place('Paris', 'FR')],
        ['2025/01/10 11:35', 'Package Received', place('Shenzhen', 'CN')],
        ['2025/01/09 20:05', 'Shipment Data Received ', '<!---->\n\n<!---->'],
      ])}${block('OC0000000000000002', [
        ['2025/07/15 16:45', 'Available For Pickup', place('Lyon', 'FR')],
        ['2025/07/14 12:00', 'Out For Delivery', place('Lyon', 'FR')],
        ['2025/07/10 08:30', 'Package Received', place('Shenzhen', 'CN')],
      ])}</body></html>`,
    );

    expect(read).toEqual([
      {
        trackingNumber: 'OC0000000000000001',
        stage: 'delivered',
        steps: [
          // A scan with no place has no detail.
          {at: '2025-01-09T19:05:00.000Z', label: 'Label created'},
          {at: '2025-01-10T10:35:00.000Z', label: 'Picked up by the carrier', detail: 'Shenzhen, CN'},
          // A scan it does not know keeps Orange Connex's words, in sentence case.
          {at: '2025-01-18T08:00:00.000Z', label: 'Arrived at destination country', detail: 'Paris, FR'},
          {at: '2025-01-20T13:10:00.000Z', label: 'Delivered', detail: 'Paris, FR'},
        ],
      },
      {
        trackingNumber: 'OC0000000000000002',
        stage: 'pickup',
        steps: [
          {at: '2025-07-10T06:30:00.000Z', label: 'Picked up by the carrier', detail: 'Shenzhen, CN'},
          {at: '2025-07-14T10:00:00.000Z', label: 'Out for delivery', detail: 'Lyon, FR'},
          {at: '2025-07-15T14:45:00.000Z', label: 'Ready to collect', detail: 'Lyon, FR'},
        ],
      },
    ]);
  });

  it('reads the hand-over to the last carrier: its name, the new number and its Track page', () => {
    const [read] = readCarrier(
      'https://www.orangeconnex.com/tracking?language=en&trackingnumber=OC0000000000000003',
      `<html><body>${block('OC0000000000000003', [
        ['2025/03/02 06:14', 'LM Carrier: [Bpost] , LM tracking No.: [LB000000001BE]', place('Shenzhen', 'CN')],
        ['2025/03/01 10:00', 'Package Received', place('Shenzhen', 'CN')],
      ])}</body></html>`,
    );

    expect(read.lastMile).toEqual({
      carrier: 'Bpost',
      number: 'LB000000001BE',
      url: 'https://www.laposte.fr/outils/suivre-vos-envois?code=LB000000001BE',
    });
    expect(read.steps.at(-1)).toEqual({
      at: '2025-03-02T05:14:00.000Z',
      label: 'Handed to Bpost',
      detail: 'LB000000001BE',
    });
  });
});

describe('GLS', () => {
  const url = 'https://moncolis.gls-france.com/fr/madeUpCode1';
  const line = (text: string) => `<div><span>${text}</span></div>`;
  const page = (...lines: string[]) =>
    `<html><head><title>Parcel Tracking</title></head><body><main>${lines.map(line).join('')}</main></body></html>`;

  it('reads each scan by time, its Paris time in UTC, and the planned day', () => {
    const [scans] = readCarrier(
      url,
      page(
        'Votre colis est en route',
        'Livraison prévue le',
        '16/01/2025',
        'Colis',
        '00AB1C23',
        'Expéditeur',
        'EXAMPLE SHOP',
        'Mes options de livraison',
        'Retirer en Relais GLS',
        'Historique',
        '15/01/2025',
        '01:19',
        "Colis en cours d'acheminement",
        '14/01/2025',
        '17:18',
        'Colis expédié',
        '14/01/2025',
        '11:14',
        'Colis bientôt disponible sur notre réseau',
        'GLS France',
      ),
    );
    expect(scans).toEqual({
      trackingNumber: '00AB1C23',
      steps: [
        {at: '2025-01-14T10:14:00.000Z', label: 'Label created'},
        {at: '2025-01-14T16:18:00.000Z', label: 'Picked up by the carrier'},
        {at: '2025-01-15T00:19:00.000Z', label: 'On its way'},
      ],
      stage: 'shipped',
      expected: {day: '2025-01-16'},
    });
  });

  it('reads a delivered parcel, and gives nothing for a page still loading', () => {
    const [scans] = readCarrier(url, page('Colis', '00AB1C23', 'Historique', '16/01/2025 10:02', 'Colis livré'));
    expect(scans).toMatchObject({stage: 'delivered', expected: null});
    expect(readCarrier(url, '<html><body><div id="app"></div></body></html>')).toEqual([]);
  });
});

describe('The Track pages worth opening', () => {
  it("keeps the carriers Colisée reads and Amazon's parcels, and opens Shop2Shop's on Chronopost's page", () => {
    const vinted = 'https://vintedgo.com/fr/tracking/1234';
    expect(readablePage(vinted, '1234')).toBe(vinted);
    expect(readablePage('https://www.amazon.fr/progress-tracker/package?itemId=1', undefined)).toBeTruthy();
    expect(readablePage('https://www.chronoshop2shop.fr/tracking?n=1', 'XX 1')).toContain('listeNumerosLT=XX1');
    expect(readablePage('https://www.amazon.fr/your-orders/orders', undefined)).toBeUndefined();
    expect(readablePage('https://example.com/vintedgo.com/', '1')).toBeUndefined();
    expect(readablePage(undefined, '1')).toBeUndefined();
  });
});

describe('17TRACK', () => {
  it('reads the hand-over to the last carrier from a scan, and gives no Track page to a number of unknown shape', () => {
    const read = readTrackInfo('OC0000000000000004', {
      tracking: {
        providers: [
          {
            events: [
              {
                time_utc: '2025-03-02T04:14:46Z',
                description: 'LM Carrier: [Some Post] , LM tracking No.: [ab1234567890]',
              },
              {
                time_utc: '2025-03-01T19:05:52Z',
                description: 'Arrived at Regional Distribution Center',
                location: 'Shenzhen, CN',
              },
            ],
          },
        ],
      },
    });

    expect(read.lastMile).toEqual({carrier: 'Some Post', number: 'AB1234567890'});
    expect(read.steps.at(-1)).toEqual({
      at: '2025-03-02T04:14:46.000Z',
      label: 'Handed to Some Post',
      detail: 'AB1234567890',
    });
  });
});
