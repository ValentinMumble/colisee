import type {Order} from './orders.js';

/** Rates already asked for, by currency and day: they never change. */
const known = new Map<string, number>();

/**
 * How many euros one unit of `currency` was worth on `day` (YYYY-MM-DD), from the European Central Bank's reference
 * rates through Frankfurter (free, no key; it sends only the currency and the day). A weekend or holiday gives the last
 * working day's rate. Undefined when the service does not answer: the order keeps its own currency until the next read.
 */
export async function euroRate(currency: string, day: string): Promise<number | undefined> {
  if (!/^[A-Z]{3}$/.test(currency) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const key = `${currency} ${day}`;
  if (known.has(key)) return known.get(key);
  try {
    const response = await fetch(`https://api.frankfurter.dev/v1/${day}?base=${currency}&symbols=EUR`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return undefined;
    const rate = (await response.json())?.rates?.EUR;
    if ('number' !== typeof rate) return undefined;
    known.set(key, rate);

    return rate;
  } catch {
    return undefined;
  }
}

/** The order with its price in euros (`euros`), when it is priced in another currency. */
export async function withEuros(order: Order): Promise<Order> {
  if (undefined === order.price || !order.currency || 'EUR' === order.currency) return order;
  const day = (order.createdAt ?? new Date().toISOString()).slice(0, 10);
  const rate = await euroRate(order.currency, day);

  return undefined === rate ? order : {...order, euros: Math.round(order.price * rate)};
}
