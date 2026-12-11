import {useState} from 'react';
import type {Flip} from '../items.ts';
import {day, moneyText} from '../format.ts';
import {eurosOf} from '../order.ts';
import {siteName} from '../sites.ts';

/** Resales listed before the rest folds under "Show more". */
const RESALES_SHOWN = 20;

/**
 * What you bought and sold again (items.ts pairs them by title), newest sale first: what it cost, what it sold for,
 * and the difference; the total in the heading. The first RESALES_SHOWN show, the rest fold under a button. A tap
 * opens the sale.
 */
export const Resales = ({flips, onOpen}: {flips: Flip[]; onOpen: (key: string) => void}) => {
  const [unfolded, setUnfolded] = useState(false);
  if (0 === flips.length) return null;
  const gain = flips.reduce((sum, flip) => sum + flip.gain, 0);
  const signed = (cents: number) => (
    <b className={0 <= cents ? 'gain' : 'loss'}>
      {0 <= cents ? '+' : '−'}
      {moneyText(Math.abs(cents), 'EUR', true)}
    </b>
  );
  const newest = [...flips].sort((one, other) => (other.sale.createdAt ?? '').localeCompare(one.sale.createdAt ?? ''));
  const folded = newest.length - RESALES_SHOWN;

  return (
    <section className="section stats panel-resales">
      <h2>
        Resales <span className="count">{flips.length}</span>
        <span className="heading-total">{signed(gain)}</span>
      </h2>
      <p className="hint">Things you bought and sold again. Fees and postage are left out.</p>
      <ul className="resales">
        {(unfolded ? newest : newest.slice(0, RESALES_SHOWN)).map(flip => (
          <li key={flip.sale.key}>
            <button type="button" onClick={() => onOpen(flip.sale.key)}>
              <span className="resale-title">{flip.sale.title}</span>
              <span className="resale-how">
                Bought for {moneyText(flip.cost, 'EUR', true)} on {siteName(flip.purchase)},{' '}
                {day(flip.purchase.createdAt, true)}. Sold for {moneyText(eurosOf(flip.sale) ?? 0, 'EUR', true)} on{' '}
                {siteName(flip.sale)}, {day(flip.sale.createdAt, true)}.
              </span>
              {signed(flip.gain)}
            </button>
          </li>
        ))}
      </ul>
      {0 < folded && (
        <button type="button" className="unfold" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
          {unfolded ? 'Show fewer' : `Show ${folded} more`}
          <svg className="fold-mark" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 4.5 6 8l3.5-3.5" />
          </svg>
        </button>
      )}
    </section>
  );
};
