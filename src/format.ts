/**
 * How Colisée writes days, times and amounts: British English, the currency sign after the figure. Each format is made
 * once and kept: a list of hundreds of rows asks for thousands of dates and prices, and making a format is the slow part.
 */

const DAY = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short'});
const DAY_YEAR = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short', year: 'numeric'});
const WEEKDAY = new Intl.DateTimeFormat('en-GB', {weekday: 'short', day: 'numeric', month: 'short'});
const CLOCK = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit'});
const MOMENT = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});
const MONTH = new Intl.DateTimeFormat('en-GB', {month: 'long'});
const MONTH_YEAR = new Intl.DateTimeFormat('en-GB', {month: 'long', year: 'numeric'});

/** A day as "17 Nov", with its year when it is not this one or `withYear` asks for it ("17 Nov 2025"). */
export const day = (iso: string | undefined, withYear = false): string => {
  if (!iso) return '';
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();

  return (sameYear && !withYear ? DAY : DAY_YEAR).format(date);
};

/** A day to send by: "Thu 11 Dec". */
export const weekday = (iso: string) => WEEKDAY.format(new Date(iso));

/** A step's time of day, "17:42", or nothing for a step only known by its day (kept as midnight UTC). */
export const clock = (iso: string) =>
  /^\d{4}-\d{2}-\d{2}(T00:00(:00(\.0+)?)?Z)?$/.test(iso) ? '' : CLOCK.format(new Date(iso));

/** A read time, to the minute: "9 Dec, 17:42". */
export const moment = (iso: string) => MOMENT.format(new Date(iso));

/** How long ago, in a few words: "just now", "12 min ago", "3 h ago", "2 days ago". */
export const ago = (iso: string): string => {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);

  return `${days} day${1 === days ? '' : 's'} ago`;
};

/** "2025-12" as "December 2025", or just "December" this year. */
export const monthLabel = (month: string): string => {
  if (!month) return 'No date';
  const first = new Date(`${month}-01T12:00:00`);
  const thisYear = first.getFullYear() === new Date().getFullYear();

  return (thisYear ? MONTH : MONTH_YEAR).format(first);
};

/**
 * An amount's figure and its currency sign, apart: "15" and "€", "1.79" and "US$". Whole amounts drop their cents, and
 * `whole` rounds to the unit.
 */
const MONEY = new Map<string, Intl.NumberFormat>();

/** The format for one currency: with cents (1.79), or without (whole amounts, and `whole`). */
const moneyFormat = (currency: string, cents: boolean): Intl.NumberFormat => {
  const key = `${currency} ${cents}`;
  let format = MONEY.get(key);
  if (!format) {
    format = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      minimumFractionDigits: cents ? 2 : 0,
      maximumFractionDigits: cents ? 2 : 0,
    });
    MONEY.set(key, format);
  }

  return format;
};

export const figureOf = (cents: number, currency = 'EUR', whole = false): {figure: string; symbol: string} => {
  const parts = moneyFormat(currency, !whole && 0 !== cents % 100).formatToParts(Math.abs(cents) / 100);

  return {
    figure: parts
      .filter(part => 'currency' !== part.type)
      .map(part => part.value)
      .join('')
      .trim(),
    symbol: parts.find(part => 'currency' === part.type)?.value ?? currency,
  };
};

/** An amount as text, its sign after the figure: "15 €". */
export const moneyText = (cents: number, currency = 'EUR', whole = false): string => {
  const {figure, symbol} = figureOf(cents, currency, whole);

  return `${figure} ${symbol}`;
};

/** An amount typed in euros, "12,50", "12.5" or "1 200 €", in cents; undefined for anything else. */
export const centsTyped = (text: string): number | undefined => {
  const typed = text.replace(/[\s€]/g, '').replace(',', '.');
  if (!/^\d{1,6}(\.\d{0,2})?$/.test(typed)) return undefined;
  const cents = Math.round(Number(typed) * 100);

  return 0 < cents ? cents : undefined;
};

/** Cents as you would type them back in a field: "12.50", or "12". */
export const typedOf = (cents: number): string => (0 === cents % 100 ? String(cents / 100) : (cents / 100).toFixed(2));

/** An amount rounded to the unit, as text: "1 234 €". */
export const rounded = (cents: number, currency = 'EUR'): string => moneyText(cents, currency, true);

/** Short words left in lower case inside a name (French and English), as a person would write them. */
const SMALL = new Set([
  'de',
  'du',
  'des',
  'la',
  'le',
  'les',
  'et',
  'au',
  'aux',
  'en',
  'sur',
  'sous',
  'à',
  'of',
  'the',
  'and',
]);

/**
 * A name written all in capitals, as Vinted gives pick-up points ("SUPERETTE DU MARCHE"), in normal case:
 * "Superette du Marche", "Tabac de la Gare", "Saint-Malo", "L'Arche". A name with any small letter is kept.
 */
export const unshouted = (text: string): string => {
  if (text !== text.toUpperCase() || text === text.toLowerCase()) return text;

  return text
    .toLowerCase()
    .split(' ')
    .map((word, index) =>
      0 < index && SMALL.has(word)
        ? word
        : word.replace(/(^|[-'’])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase()),
    )
    .join(' ');
};
