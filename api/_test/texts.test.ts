import {describe, expect, it} from 'vitest';
import {applyFact, type Order} from '../_lib/orders.js';
import {boughtFrom, mergeScans} from '../_lib/store.js';
import {isTooLate, readText} from '../_lib/texts.js';

// Made-up texts, worded as the carriers word theirs.
const read = (from: string, text: string, date = '2026-03-02T11:36:00Z') => readText({from, date, text});

describe('a carrier’s text', () => {
  it('from Mondial Relay gives the step, and a reminder with the place and the code', () => {
    const ready = read(
      'MRELAY',
      "Votre colis 10203040 est disponible au LOCKER 24/7 PLACE DU PUITS 01000 EXEMPLE. Retirez-le vite avec le code 123456. Détails sur l'app mrcolis.fr",
    );

    expect(ready.scans).toEqual([
      {
        trackingNumber: '10203040',
        stage: 'pickup',
        steps: [
          {
            at: '2026-03-02T11:36:00.000Z',
            label: 'Ready to collect',
            detail: 'Locker 24/7 Place Du Puits 01000 Exemple',
          },
        ],
      },
    ]);
    expect(ready.reminder).toEqual({
      of: '10203040',
      name: 'Collect at Locker 24/7 Place Du Puits 01000 Exemple: 123456',
      notes: ['Parcel 10203040'],
      parcel: '10203040',
    });
  });

  it('from Mondial Relay names its points without their kind, the second time too', () => {
    const shop = read(
      'MRELAY',
      "Votre colis 10203040 est arrivé au P. Relais TABAC & PRESSE.  Retirez-le vite avec le code 123456. + d'infos: mrcolis.fr",
    );
    const waits = read(
      'MRELAY',
      'Retirez vite votre colis 10203040 avec le code 123456! Il vous attend au Locker LOCKER 24/7 PLACE DU PUITS',
    );

    expect(shop.reminder?.name).toBe('Collect at Tabac & Presse: 123456');
    expect(waits.scans[0].steps[0]).toMatchObject({
      label: 'Still at the pick-up point',
      detail: 'Locker 24/7 Place Du Puits',
    });
    expect(waits.reminder?.of).toBe('10203040');
  });

  it('from a Pickup locker makes a reminder with both codes, the same one when it is sent again', () => {
    const said =
      "Vos codes 1234 puis 5678 pour retirer votre colis Colissimo disponible en Consigne Pickup Exemple. + d'infos";
    const first = read('Pickup', `${said}: http://n.pkup.fr/aBcDeFgHi`);
    const again = read('Pickup', `RAPPEL - ${said}:http://n.pkup.fr/jKlMnOpQr`);

    expect(first).toEqual({
      scans: [],
      reminder: {
        of: 'pickup:1234-5678',
        name: 'Collect at Pickup Exemple: 1234 then 5678',
        notes: ['Colissimo parcel'],
      },
    });
    expect(again).toEqual(first);
  });

  it('from a Pickup counter gives the pass, once', () => {
    const said =
      'Votre colis EXEMPLE est arrivé au relais EPICERIE DU PORT.  Présentez Pass: http://n.pkup.fr/aBcDeFgHi';

    expect(read('Pickup', said).reminder).toMatchObject({
      of: 'https://n.pkup.fr/aBcDeFgHi',
      name: 'Collect at Epicerie Du Port',
      notes: ['Exemple parcel', 'The pass to show: https://n.pkup.fr/aBcDeFgHi'],
      passAt: 'EPICERIE DU PORT',
    });
    expect(read('Pickup', `RAPPEL-${said}`).reminder).toBeUndefined();
    expect(read('Pickup', said.replace('n.pkup.fr', 'pickup.example')).reminder).toBeUndefined();
  });

  it('from Vinted Go and Decathlon makes a reminder with the code', () => {
    expect(
      read(
        'VintedGo',
        'RAPPEL : utilise le code 123456 pour récupérer ton colis avant le 05/03/2026. Retrouve ton relais',
      ).reminder,
    ).toMatchObject({name: 'Collect at Vinted Go: 123456', until: '2026-03-05'});
    expect(
      read('DECATHLON', 'Decathlon Exemple : Votre colis est disponible dans un locker. Codes ID 1234 et VALID 5678')
        .reminder?.name,
    ).toBe('Collect at Decathlon Exemple: ID 1234, VALID 5678');
  });

  it('gives the code for the driver, due the day it comes', () => {
    const today = read(
      'Colissimo',
      'Votre colis 6C01234567890 arrive ce jour entre 15:45 et 17:45. Il sera remis contre code 123456. RDV sur sms.laposte.fr/x',
    );
    const tomorrow = read(
      'Chronopost',
      'Votre colis Exemple XN123456789JB sera livré le 03/03 contre remise du CODE 123456. Absent? RDV avant minuit',
    );
    const several = read(
      'Chronopost',
      "Vos 2 colis seront livrés aujourd'hui entre 08h15-10h15 contre remise du CODE 123456. Absent ?",
    );

    expect(today.scans[0]).toMatchObject({
      trackingNumber: '6C01234567890',
      stage: 'shipped',
      steps: [{label: 'Out for delivery', detail: '15:45 to 17:45'}],
      expected: {day: '2026-03-02', from: '15:45', to: '17:45'},
    });
    expect(today.reminder).toEqual({
      of: '6C01234567890:123456',
      name: 'Code for the Colissimo driver: 123456',
      notes: ['Between 15:45 and 17:45', 'Parcel 6C01234567890'],
      until: '2026-03-02',
      parcel: '6C01234567890',
    });
    expect(tomorrow.scans[0].steps[0]).toMatchObject({label: 'Delivery planned', detail: '3 Mar'});
    expect(tomorrow).toMatchObject({sender: 'Exemple', reminder: {until: '2026-03-03'}});
    expect(several.scans).toEqual([]);
    expect(several.reminder?.notes).toEqual(['Between 08:15 and 10:15']);
  });

  it('from the other carriers gives the step', () => {
    const steps = [
      read('GLSFrance', 'Votre colis 12AB3C45 de EXEMPLE CHEZ ENTREPOT est en route. Gérez votre livraison'),
      read('GLSFrance', 'Votre colis 12AB3C45 est en cours de livraison par GLS. Géolocalisez son arrivée'),
      read(
        'DPD France',
        'Nous avons un colis EXEMPLE pour vous! Nous vous préviendrons. http://my.dpd.fr/01234567890123',
      ),
      read('DPD France', 'Votre colis EXEMPLE est en chemin! Il arrive aujourdhui. http://my.dpd.fr/01234567890123'),
      read(
        'FedEx',
        'Votre colis est en route pour être livré aujourd’hui !Livraison estimée entre 09:00 - 13:00. 123456789012',
      ),
      read('38238', 'Livraison du colis UPS : 1ZA12345G012345678 de Exemple Limited. Ne restez pas chez vous'),
    ];

    expect(steps.map(({scans: [scan], sender}) => [scan.trackingNumber, scan.steps[0].label, sender])).toEqual([
      ['12AB3C45', 'On its way', 'EXEMPLE CHEZ ENTREPOT'],
      ['12AB3C45', 'Out for delivery', undefined],
      ['01234567890123', 'On its way', 'EXEMPLE'],
      ['01234567890123', 'Out for delivery', 'EXEMPLE'],
      ['123456789012', 'Out for delivery', undefined],
      ['1ZA12345G012345678', 'Out for delivery', undefined],
    ]);
  });

  it('from GLS and DPD gives their page for the parcel, no other', () => {
    const said = 'Votre colis 12AB3C45 de EXEMPLE est en route. Gérez votre livraison : https://';

    expect(read('GLSFrance', `${said}moncolis.gls-france.com/1aBcDeF2gH`).trackingUrl).toBe(
      'https://moncolis.gls-france.com/1aBcDeF2gH',
    );
    expect(read('GLSFrance', `${said}moncolis.example/1aBcDeF2gH`).trackingUrl).toBeUndefined();
  });

  it('is left alone from anyone else, or with other words', () => {
    const said = 'Votre colis 10203040 est disponible au LOCKER 1. Retirez-le vite avec le code 123456.';

    expect(read('+33600000000', said)).toEqual({scans: []});
    expect(read('constructor', said)).toEqual({scans: []});
    expect(read('MRELAY', 'Bonne année !')).toEqual({scans: []});
    expect(readText(null)).toEqual({scans: []});
    expect(readText({from: 'MRELAY', text: said, date: 'one day'})).toEqual({scans: []});
  });
});

describe('a text’s reminder', () => {
  const now = Date.parse('2026-03-06T12:00:00Z');
  const reminder = {of: 'x', name: 'Collect', notes: []};

  it('comes too late once its day is over, or four days after a text with none', () => {
    expect(isTooLate({...reminder, until: '2026-03-06'}, '2026-03-01T08:00:00Z', now)).toBe(false);
    expect(isTooLate({...reminder, until: '2026-03-05'}, '2026-03-05T08:00:00Z', now)).toBe(true);
    expect(isTooLate(reminder, '2026-03-03T08:00:00Z', now)).toBe(false);
    expect(isTooLate(reminder, '2026-03-01T08:00:00Z', now)).toBe(true);
  });
});

describe('the order of a parcel whose number none has', () => {
  const made = (key: string, rest: Partial<Order> = {}) =>
    ({
      key,
      site: key.split(':')[0],
      side: 'purchase',
      title: 'Made-up item',
      timeline: [],
      stage: 'paid',
      createdAt: '2026-03-01T10:00:00Z',
      ...rest,
    }) as Order;
  const sent = '2026-03-02T11:36:00Z';

  it('is the only open one from a shop with the sender’s name', () => {
    const order = made('fnac:1', {person: 'EXEMPLE MUSIC'});

    expect(boughtFrom([order, made('fnac:2', {person: 'Other'})], 'EXEMPLE CHEZ ENTREPOT', sent)).toBe(order);
    expect(boughtFrom([made('shop:exemple.fr/12')], 'Exemple', sent)?.key).toBe('shop:exemple.fr/12');
  });

  it('is none when two could be, or when it is over, followed already, older or a person’s', () => {
    const others: Partial<Order>[] = [
      {stage: 'done'},
      {trackingNumber: '12AB3C45'},
      {createdAt: '2026-01-01T10:00:00Z'},
      {side: 'sale'},
    ];

    expect(
      boughtFrom([made('fnac:1', {person: 'Exemple'}), made('fnac:2', {person: 'Exemple'})], 'Exemple', sent),
    ).toBeUndefined();
    for (const other of others)
      expect(boughtFrom([made('fnac:1', {person: 'Exemple', ...other})], 'Exemple', sent)).toBeUndefined();
    expect(boughtFrom([made('vinted:1', {person: 'exemple'})], 'VINTED', sent)).toBeUndefined();
  });
});

describe('a carrier a text named', () => {
  it('stays when Fnac only says the parcel is tracked', () => {
    const order = applyFact(undefined, 'fnac:1', {
      site: 'fnac',
      id: '1',
      title: 'Made-up item',
      carrier: 'Tracked post',
    });
    const named = applyFact(order, 'fnac:1', {site: 'fnac', id: '1', carrier: 'GLS'});

    expect(order.carrier).toBe('Tracked post');
    expect(applyFact(named, 'fnac:1', {site: 'fnac', id: '1', carrier: 'Tracked post'}).carrier).toBe('GLS');
  });
});

describe('mergeScans with a text', () => {
  it('leaves out the step a mail told the same day, whichever came first, and keeps the others', () => {
    const mail = [{at: '2026-03-02T11:40:00.000Z', label: 'Ready to collect', detail: 'Collect by 6 Mar'}];
    const text = [{at: '2026-03-02T11:36:00.000Z', label: 'Ready to collect', detail: 'Locker'}];
    const later = [{at: '2026-03-04T11:36:00.000Z', label: 'Still at the pick-up point'}];
    const mailFirst = mergeScans(mergeScans([], mail, 'mail', 'mail'), text, 'text', 'mail');
    const textFirst = mergeScans(mergeScans([], text, 'text', 'text'), mail, 'mail', 'text');

    expect(mailFirst).toEqual([{...mail[0], from: 'mail'}]);
    expect(textFirst).toEqual(mailFirst);
    expect(mergeScans(mailFirst, later, 'text', 'mail')).toHaveLength(2);
  });
});
