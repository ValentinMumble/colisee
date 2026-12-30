import '../extension/wish-match.js';
import type {Order} from '../api/_lib/orders.ts';
import {adOf, type Wish} from '../api/_lib/wishlist.ts';
import {eurosOf} from './order.ts';
import {bestOf, eurosOfOffer} from './wishes.ts';

/** What the extension tells ads apart with (extension/wish-match.js), here for the orders. */
type Named = {id: string; title: string; near?: number};
type Match = (wishes: Named[], ad: {title: string; price?: number}) => {wish: Named; sure: boolean} | null;
const matching = globalThis as unknown as {coliseeWishMatch: Match};

/** A purchase that looks like something you want: the thing's name in it, and what it cost in euros, when known. */
export type Guess = {wish: Wish; order: Order; title: string; price?: number};

const dayOf = (at: string | undefined): string => (at ?? '').slice(0, 10);

/** What an order holds, each with its price in euros: its items, or the order as a whole. */
const thingsIn = (order: Order): {title: string; price?: number}[] =>
  order.items?.length
    ? order.items.map(({name, price}) => ({
        title: name,
        price: 'EUR' === (order.currency ?? 'EUR') ? price : undefined,
      }))
    : [{title: order.title, price: eurosOf(order)}];

/**
 * The purchases that may be something on your wishlist, one for each wish at most (the latest), for you to say. Placed
 * since the wish was added, never one you said is not it. The very ad you linked settles it; else the names do.
 */
export const guessesOf = (wishes: Wish[], orders: Order[]): Guess[] => {
  const wanted = wishes.filter(wish => !wish.bought);
  const guesses = new Map<string, Guess>();
  const latest = orders
    .filter(order => 'purchase' === order.side && 'cancelled' !== order.stage && order.createdAt)
    .sort((one, other) => String(other.createdAt).localeCompare(String(one.createdAt)));
  for (const order of latest) {
    const since = wanted.filter(
      wish =>
        !guesses.has(wish.id) && dayOf(wish.addedAt) <= dayOf(order.createdAt) && !wish.notBought?.includes(order.key),
    );
    if (0 === since.length) continue;
    const ad = order.itemId && `${order.site}:${order.itemId}`;
    const linked = ad ? since.find(wish => wish.offers.some(offer => adOf(offer.url) === ad)) : undefined;
    if (linked) {
      guesses.set(linked.id, {wish: linked, order, title: order.title, price: eurosOf(order)});
      continue;
    }
    for (const thing of thingsIn(order)) {
      const named = since
        .filter(wish => !guesses.has(wish.id))
        .map(wish => {
          const best = bestOf(wish);

          return {id: wish.id, title: wish.title, near: wish.want ?? (best && eurosOfOffer(best))};
        });
      const found = matching.coliseeWishMatch(named, thing);
      const wish = found && since.find(({id}) => id === found.wish.id);
      if (wish) guesses.set(wish.id, {wish, order, ...thing});
    }
  }

  return [...guesses.values()];
};
