// What every reader needs to read a page: JSON objects, prices and text out of HTML. One copy, so the readers agree.
import {decodeEntities} from './entities.js';

export type Json = Record<string, any>;

export const ONE_DAY = 24 * 60 * 60 * 1000;

export const isObject = (value: unknown): value is Json => 'object' === typeof value && null !== value;

/** An amount in euros (or another currency's units), as a number or a numeric string: in cents. */
export const cents = (amount: unknown): number | undefined => {
  const value = 'string' === typeof amount ? Number(amount) : amount;

  return 'number' === typeof value && Number.isFinite(value) ? Math.round(value * 100) : undefined;
};

const CURRENCY_CODE = /\b(EUR|USD|GBP|CHF|CAD|AUD|JPY|CNY|SEK|DKK|NOK|PLN|CZK|HUF)\b/;

/**
 * A price as a page prints it, "40,70€", "€16.24", "US $1.79", "62,76 USD", "1 234,56 €" or "1.234 EUR": in cents, with
 * its currency (a code first, then a sign; `fallback` when it names none). The last "," or "." marks the cents only
 * when one or two digits follow it: in "1.234" and "1,234" it groups the thousands.
 */
export const moneyOf = (text: string | undefined, fallback?: string): {price?: number; currency?: string} => {
  const number = text?.replace(/[\s  ]/g, '').match(/\d[\d.,]*/)?.[0];
  if (!text || !number) return {};
  const decimals = number.match(/[.,](\d{1,2})$/);
  const whole = (decimals ? number.slice(0, -decimals[0].length) : number).replace(/\D/g, '');
  const currency =
    CURRENCY_CODE.exec(text)?.[1] ??
    (text.includes('$') ? 'USD' : text.includes('£') ? 'GBP' : text.includes('€') ? 'EUR' : fallback);

  return {
    price: Number(whole) * 100 + Number((decimals?.[1] ?? '0').padEnd(2, '0')),
    ...(currency ? {currency} : {}),
  };
};

/** Text out of a bit of HTML: tags gone, entities read, spaces collapsed. */
export const textOf = (html: string | undefined): string =>
  decodeEntities((html ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
