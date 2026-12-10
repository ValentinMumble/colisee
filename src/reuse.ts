import type {Order} from '../api/_lib/orders.ts';

/** Each order's JSON, worked out once per order object. */
const TEXT = new WeakMap<Order, string>();

const textOf = (order: Order): string => {
  let text = TEXT.get(order);
  if (undefined === text) {
    text = JSON.stringify(order);
    TEXT.set(order, text);
  }

  return text;
};

/**
 * The server's new list, with every order it says the same of kept as the object already on screen, and the list on
 * screen itself when nothing changed: a refresh that brings nothing new then redraws nothing, and one that changes an
 * order redraws only that order's row (and the lists that hold it).
 */
export const reuseOrders = (previous: Order[] | null, next: Order[]): Order[] => {
  if (!previous) return next;
  const byKey = new Map(previous.map(order => [order.key, order]));
  let changed = previous.length !== next.length;
  const merged = next.map((order, index) => {
    const old = byKey.get(order.key);
    const kept = old && textOf(old) === textOf(order) ? old : order;
    if (kept !== previous[index]) changed = true;

    return kept;
  });

  return changed ? merged : previous;
};

/** The value on screen when the new one says the same (ads, read times), so nothing redraws for it. */
export const keepIfSame = <Value>(previous: Value, next: Value): Value =>
  JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
