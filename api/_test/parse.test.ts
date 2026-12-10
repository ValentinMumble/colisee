import {describe, expect, it} from 'vitest';
import {moneyOf} from '../_lib/parse.js';

describe('prices as pages print them', () => {
  it.each([
    ['1.234 EUR', 123400, 'EUR'],
    ['1,234 USD', 123400, 'USD'],
    ['1 234,56 €', 123456, 'EUR'],
    ['1.234,5 EUR', 123450, 'EUR'],
    ['US $1,234.56', 123456, 'USD'],
    ['62,76 USD', 6276, 'USD'],
    ['£16.82', 1682, 'GBP'],
    ['40,70€', 4070, 'EUR'],
    ['€16.24', 1624, 'EUR'],
    ['123 €', 12300, 'EUR'],
    ['1,5 €', 150, 'EUR'],
    ['62,76 USD (about 58,10 EUR)', 6276, 'USD'],
  ])('reads "%s" as %i cents in %s', (text, price, currency) => {
    expect(moneyOf(text)).toEqual({price, currency});
  });

  it('names a currency only when the text does, or the reader gives one', () => {
    expect(moneyOf('Total 25,00')).toEqual({price: 2500});
    expect(moneyOf('Total 25,00', 'EUR')).toEqual({price: 2500, currency: 'EUR'});
  });

  it('gives nothing for a text with no amount', () => {
    expect(moneyOf('Free')).toEqual({});
    expect(moneyOf(undefined)).toEqual({});
  });
});
