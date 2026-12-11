import type {Flip} from '../items.ts';
import {day, moneyText} from '../format.ts';
import {eurosOf} from '../order.ts';
import {siteName} from '../sites.ts';

/**
 * Sales that may resell a purchase, Colisée being unsure (`mayResell` in items.ts), newest sale first: the sale, the
 * purchase it may be, and your answer. "Same item" counts it in Resales; "Not the same" never pairs those two again.
 */
export const ToCheck = ({flips, onAnswer}: {flips: Flip[]; onAnswer: (flip: Flip, same: boolean) => void}) => {
  if (0 === flips.length) return null;
  const newest = [...flips].sort((one, other) => (other.sale.createdAt ?? '').localeCompare(one.sale.createdAt ?? ''));

  return (
    <section className="section stats panel-check">
      <h2>
        To check <span className="count">{flips.length}</span>
      </h2>
      <p className="hint">Sales that may be things you bought before. Each counts in Resales once you say so.</p>
      <ul className="checks">
        {newest.map(flip => (
          <li key={flip.sale.key}>
            <span className="resale-title">{flip.sale.title}</span>
            <span className="resale-how">
              Sold for {moneyText(eurosOf(flip.sale) ?? 0, 'EUR', true)} on {siteName(flip.sale)},{' '}
              {day(flip.sale.createdAt, true)}.
            </span>
            <span className="check-purchase">{flip.item?.name ?? flip.purchase.title}</span>
            <span className="resale-how">
              Bought for {moneyText(flip.cost, 'EUR', true)} on {siteName(flip.purchase)},{' '}
              {day(flip.purchase.createdAt, true)}
              {flip.item && flip.purchase.items
                ? `, one of ${flip.purchase.items.length} items in that order${undefined === flip.item.price ? ' (the price is the whole order’s)' : ''}`
                : ''}
              .
            </span>
            <span className="check-answers">
              <button type="button" className="same" onClick={() => onAnswer(flip, true)}>
                Same item
              </button>
              <button type="button" onClick={() => onAnswer(flip, false)}>
                Not the same
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
};
