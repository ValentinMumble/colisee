import {memo} from 'react';
import type {Order, Side} from '../api/_lib/orders.ts';
import {rounded} from './format.ts';
import {Amount} from './marks.tsx';
import {totalsOf} from './order.ts';
import {SITES} from './sites.ts';

/**
 * The totals, in the title bar: a thin bar split between what you sold and bought, in proportion, with each amount at
 * its end and how many beside it (↑118, ↓574). The balance is in the tooltip; each amount's tooltip says it in full,
 * with the count per site and any amount with no euro rate. Under them, a small yellow tag while some pairs wait for
 * you in Stats' To check (`toCheck`). Worked out again only when the orders change.
 */
export const Totals = memo(function Totals({orders, toCheck = 0}: {orders: Order[]; toCheck?: number}) {
  const sold = totalsOf(orders, 'sale');
  const bought = totalsOf(orders, 'purchase');
  const balance = sold.euros - bought.euros;
  const total = (label: string, totals: ReturnType<typeof totalsOf>, side: Side) => {
    const sites = totals.sites.map(entry => `${SITES[entry.site].name} ${entry.count}`).join(', ');
    const apart = totals.apart ? `, and ${totals.apart}` : '';

    const amount = (
      <b>
        <Amount cents={totals.euros} whole />
      </b>
    );
    // An arrow before each count (up for sold, down for bought), so "↓9 252 €" never reads as 9,252 €; the tooltip
    // says it in words.
    const count = (
      <span className="count">
        {'sale' === side ? '↑' : '↓'}
        {totals.count}
      </span>
    );

    return (
      <span className={side} title={`${label} ${totals.count} for ${rounded(totals.euros)}${apart} (${sites})`}>
        {'sale' === side ? amount : count} {'sale' === side ? count : amount}
      </span>
    );
  };

  return (
    <span className="split" title={`Balance: ${0 <= balance ? '+' : '−'}${rounded(Math.abs(balance))}`}>
      <span className="bar" aria-hidden="true">
        <i className="sale" style={{flexGrow: sold.euros}} />
        <i className="purchase" style={{flexGrow: bought.euros}} />
      </span>
      <span className="ends">
        {total('Sold', sold, 'sale')}
        {total('Bought', bought, 'purchase')}
      </span>
      {0 < toCheck && (
        <span className="to-check" title={`${toCheck} ${1 === toCheck ? 'pair' : 'pairs'} to check in Stats`}>
          {toCheck} to check
        </span>
      )}
    </span>
  );
});
