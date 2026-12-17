import {describe, expect, it} from 'vitest';
import type {Mail} from '../_lib/mail/common.js';
import {plainStage, readUnknownMail} from '../_lib/mail/unknown.js';
import type {Order} from '../_lib/orders.js';

// Made-up orders, and mails worded in ways no reader knows.
const made = (key: string, rest: Partial<Order> = {}): Order =>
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
const mail = (subject: string, text = '', source: Mail['source'] = 'shop'): Mail => ({
  source,
  from: '',
  name: '',
  subject,
  date: '2026-03-03T10:00:00+01:00',
  text,
  html: null,
});
const order = made('shop:example-records.fr/900800700', {shop: 'Example Records'});
const at = '2026-03-03T09:00:00.000Z';

describe('A mail no reader knows', () => {
  it('moves on the order of that shop whose number it names, with the parcel’s number', () => {
    const sent = mail(
      'Bonne nouvelle : commande 900800700 remise au transporteur',
      'Suivez-la : https://www.laposte.fr/outils/suivre-vos-envois?code=6A00000000001',
    );

    expect(readUnknownMail(sent, 'news.example-records.fr', [order, made('fnac:1')])).toMatchObject({
      keep: false,
      facts: [
        {
          site: 'shop',
          id: 'example-records.fr/900800700',
          stage: 'shipped',
          timeline: [{at, label: 'Shipped'}],
          carrier: 'Colissimo',
          trackingNumber: '6A00000000001',
        },
      ],
    });
    const known = made('fnac:AB-1', {reference: 'ABCDEFGHIJKLM'});
    expect(readUnknownMail(mail('Colis livré', 'Commande ABCDEFGHIJKLM'), 'fnac.com', [known])?.facts).toMatchObject([
      {id: 'AB-1', stage: 'delivered'},
    ]);
  });

  it('adds a step to the parcel whose number it names, and stays in the inbox when a carrier sent it', () => {
    const parcel = made('vinted:1', {side: 'sale', trackingNumber: '6A00000000001'});

    expect(readUnknownMail(mail('Le colis 6A00000000001 est livré', '', 'tracking'), 'example.com', [parcel])).toEqual({
      facts: [],
      scans: [{trackingNumber: '6A00000000001', stage: 'delivered', steps: [{at, label: 'Delivered'}]}],
      keep: true,
    });
  });

  it('stays in the inbox when it may hold a code', () => {
    const coded = mail('Commande 900800700 livrée', 'Votre code : 123456');

    expect(readUnknownMail(coded, 'example-records.fr', [order])?.keep).toBe(true);
  });

  it('gives nothing when unsure: another shop, an order that is over or older, two orders, no number', () => {
    const sent = mail('Commande 900800700 expédiée');
    const twin = made('shop:example-records.com/900800700', {shop: 'Example Records'});
    expect(readUnknownMail(sent, 'other.fr', [order])).toBeUndefined();
    expect(readUnknownMail(sent, 'example-records.fr', [{...order, stage: 'done'}])).toBeUndefined();
    expect(
      readUnknownMail(sent, 'example-records.fr', [{...order, createdAt: '2025-03-01T10:00:00Z'}]),
    ).toBeUndefined();
    expect(readUnknownMail(sent, 'example-records.fr', [order, twin])).toBeUndefined();
    expect(readUnknownMail(mail('Commande expédiée'), 'example-records.fr', [order])).toBeUndefined();
  });

  it('takes a step only from a plain subject', () => {
    for (const subject of ['Votre commande a été expédiée', 'Your order has shipped', 'En cours de livraison'])
      expect(plainStage(subject), subject).toBe('shipped');
    for (const subject of ['Votre colis a été livré', 'Vos articles sont livrés', 'Your parcel was delivered'])
      expect(plainStage(subject), subject).toBe('delivered');
    for (const subject of [
      'Votre commande sera livrée demain',
      'Votre colis sera bientôt expédié',
      "Votre colis n'a pas été livré",
      'Votre retour a été expédié',
      'Livraison prévue jeudi',
      'Merci pour votre commande',
      'Votre remboursement a été envoyé',
    ])
      expect(plainStage(subject), subject).toBeUndefined();
  });
});
