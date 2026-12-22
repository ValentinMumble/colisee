import {memo} from 'react';
import type {Order, ReadStatus, Side, Site} from '../api/_lib/orders.ts';
import {day, rounded} from './format.ts';
import {Amount} from './marks.tsx';
import {totalsOf} from './order.ts';
import {outside, SITES, WALLET_PAGE} from './sites.ts';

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

/**
 * In the title bar, before the totals: the money you can withdraw from your Vinted and Leboncoin wallets, each after
 * its site's disc, in green, so it is not forgotten there; each opens your balance on its site. Its tooltip also says what is still on its way, and when each
 * was read. Nothing while the wallets hold nothing to withdraw; on a phone, while they do, it shows in place of the
 * totals (totals.css).
 */
export const WalletTotal = memo(function WalletTotal({wallets}: {wallets: ReadStatus['wallets']}) {
  // In the sites' own order (Vinted, then Leboncoin): Redis gives them back in any order, and they should not swap.
  const order = Object.keys(SITES);
  const held = Object.entries(wallets ?? {})
    .filter(([, wallet]) => 0 < wallet.available)
    .sort(([one], [other]) => order.indexOf(one) - order.indexOf(other));
  if (0 === held.length) return null;
  const lines = held.map(([site, wallet]) => {
    const coming = 0 < wallet.coming ? `, ${rounded(wallet.coming)} on its way` : '';

    return `${SITES[site as Site]?.name ?? site}: ${rounded(wallet.available)} to withdraw${coming} (read ${day(wallet.at)})`;
  });

  const isAlone = 1 === held.length;
  const words = <span className="count">to withdraw</span>;

  return (
    <span className="wallet" title={lines.join('\n')}>
      <span className="held">
        {held.map(([site, wallet]) => (
          <a key={site} className="site" href={WALLET_PAGE[site as Site]} {...outside}>
            <span className={`badge ${site}`} role="img" aria-label={SITES[site as Site]?.name ?? site}>
              {SITES[site as Site]?.initial ?? site.charAt(0).toUpperCase()}
            </span>
            <b>
              <Amount cents={wallet.available} />
            </b>
            {isAlone && words}
          </a>
        ))}
      </span>
      {!isAlone && words}
    </span>
  );
});
