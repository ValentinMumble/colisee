/** How Colisée writes days, times and amounts: British English, the currency sign after the figure. */

/** A day as "17 Nov", with its year when it is not this one or `withYear` asks for it ("17 Nov 2025"). */
export const day = (iso: string | undefined, withYear = false): string => {
  if (!iso) return '';
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();

  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: sameYear && !withYear ? undefined : 'numeric',
  });
};

/** A day to send by: "Thu 11 Dec". */
export const weekday = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {weekday: 'short', day: 'numeric', month: 'short'});

/** A step's time of day, "17:42", or nothing for a step only known by its day (kept as midnight UTC). */
export const clock = (iso: string) =>
  /^\d{4}-\d{2}-\d{2}(T00:00(:00(\.0+)?)?Z)?$/.test(iso)
    ? ''
    : new Date(iso).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});

/** A read time, to the minute: "9 Dec, 17:42". */
export const moment = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});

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

  return first.toLocaleDateString('en-GB', {month: 'long', ...(thisYear ? {} : {year: 'numeric'})});
};

/**
 * An amount's figure and its currency sign, apart: "15" and "€", "1.79" and "US$". Whole amounts drop their cents, and
 * `whole` rounds to the unit.
 */
export const figureOf = (cents: number, currency = 'EUR', whole = false): {figure: string; symbol: string} => {
  const parts = new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency,
    minimumFractionDigits: whole || 0 === cents % 100 ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).formatToParts(Math.abs(cents) / 100);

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

/** An amount rounded to the unit, as text: "1 234 €". */
export const rounded = (cents: number, currency = 'EUR'): string => moneyText(cents, currency, true);
