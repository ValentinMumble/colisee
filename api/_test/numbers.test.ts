// The tracking numbers you type or paste on an order, all made up.
import {describe, expect, it} from 'vitest';
import {readablePage} from '../_lib/carriers.js';
import {postcodeIn, readTypedNumber, trackingOf} from '../_lib/numbers.js';

describe('readTypedNumber', () => {
  it("takes the number out of a seller's link, and names La Poste for a foreign post's number", () => {
    const typed = readTypedNumber(' https://mailing.example.com/tracking/?tn=UA000000001NL ');
    expect(typed).toEqual({
      number: 'UA000000001NL',
      carrier: 'La Poste',
      link: 'https://mailing.example.com/tracking/?tn=UA000000001NL',
    });
    const {trackingUrl} = trackingOf(typed!, 'La Poste');
    expect(trackingUrl).toBe('https://www.laposte.fr/outils/suivre-vos-envois?code=UA000000001NL');
    expect(readablePage(trackingUrl, 'UA000000001NL')).toBe(trackingUrl);
  });

  it('tells the carrier from the number, spaces and small letters allowed', () => {
    const carrierOf = (text: string) => readTypedNumber(text)?.carrier;
    expect(readTypedNumber('6a 1234 5678 901')).toEqual({number: '6A12345678901', carrier: 'Colissimo'});
    expect(carrierOf('XA000000001FR')).toBe('Chronopost');
    expect(carrierOf('12345678')).toBe('Mondial Relay');
    expect(carrierOf('00AB1234')).toBe('GLS');
    expect(carrierOf('1Z00000000000000AA')).toBe('UPS');
    expect(carrierOf('87000000000000A')).toBe('La Poste');
    expect(carrierOf('87000000000000')).toBe('La Poste');
    expect(carrierOf('12345678901234')).toBe('DPD');
    expect(carrierOf('123456789012345678')).toBeUndefined();
  });

  it("finds the postcode again in Mondial Relay's link", () => {
    expect(postcodeIn(trackingOf({number: '12345678'}, 'Mondial Relay', '75001').trackingUrl)).toBe('75001');
    expect(postcodeIn(trackingOf({number: '12345678'}, 'Mondial Relay').trackingUrl)).toBeUndefined();
    expect(postcodeIn(undefined)).toBeUndefined();
  });

  it('finds no number in words, or in a link that holds none', () => {
    expect(readTypedNumber('')).toBeUndefined();
    expect(readTypedNumber('waiting for it')).toBeUndefined();
    expect(readTypedNumber('https://example.com/orders/mine')).toBeUndefined();
  });

  it("keeps a carrier's own link, and another's when the carrier has no page", () => {
    const own = 'https://www.mondialrelay.fr/suivi-de-colis?codeMarque=MR&numeroExpedition=12345678&CodePostal=75001';
    expect(trackingOf(readTypedNumber(own)!, 'Mondial Relay').trackingUrl).toBe(own);
    const other = 'https://parcels.example.com/t/123456789012345678';
    expect(trackingOf(readTypedNumber(other)!, undefined)).toEqual({
      trackingNumber: '123456789012345678',
      trackingUrl: other,
    });
    expect(trackingOf({number: '12345678'}, 'Mondial Relay', '75001').trackingUrl).toBe(
      'https://www.mondialrelay.fr/suivi-de-colis?numeroExpedition=12345678&language=FR&CodePostal=75001',
    );
  });
});
