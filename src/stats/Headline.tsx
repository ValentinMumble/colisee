import type {Order} from '../../api/_lib/orders.ts';
import type {Flip} from '../items.ts';
import {Amount} from '../marks.tsx';
import {euros, plural, Figure} from './parts.tsx';

/** The dashboard's top: sold, bought, what is left between them, and what resales made. */
export const Headline = ({sales, purchases, flips}: {sales: Order[]; purchases: Order[]; flips: Flip[]}) => {
  const sold = euros(sales);
  const bought = euros(purchases);
  const balance = sold - bought;
  const gain = flips.reduce((sum, flip) => sum + flip.gain, 0);

  return (
    <section className="section stats panel-headline" aria-label="Balance">
      <div className="figures">
        <Figure label="Sold" note={plural(sales.length, 'sale')}>
          <span className="sale">
            <Amount cents={sold} sign="+" whole />
          </span>
        </Figure>
        <Figure label="Bought" note={plural(purchases.length, 'purchase')}>
          <span className="purchase">
            <Amount cents={bought} sign="−" whole />
          </span>
        </Figure>
        <Figure label="Balance" note="Sold minus bought">
          <Amount cents={Math.abs(balance)} sign={0 <= balance ? '+' : '−'} whole />
        </Figure>
        {0 < flips.length && (
          <Figure label="Resales" note={`${plural(flips.length, 'thing')} sold again`}>
            <span className={0 <= gain ? 'sale' : undefined}>
              <Amount cents={Math.abs(gain)} sign={0 <= gain ? '+' : '−'} whole />
            </span>
          </Figure>
        )}
      </div>
    </section>
  );
};
