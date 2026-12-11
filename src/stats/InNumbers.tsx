import type {Order} from '../../api/_lib/orders.ts';
import {Amount} from '../marks.tsx';
import {eurosOf} from '../order.ts';
import {euros, Figure} from './parts.tsx';

/** A few numbers: the average sale and purchase, and the biggest of each. */
export const InNumbers = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
  const average = (orders: Order[]) => (0 < orders.length ? Math.round(euros(orders) / orders.length) : 0);
  const biggest = (orders: Order[]) =>
    orders.reduce<Order | undefined>(
      (most, order) => ((eurosOf(order) ?? 0) > (most ? (eurosOf(most) ?? 0) : -1) ? order : most),
      undefined,
    );
  const topSale = biggest(sales);
  const topPurchase = biggest(purchases);

  return (
    <section className="section stats panel-numbers">
      <h2>In numbers</h2>
      <div className="figures">
        <Figure label="Average sale">
          <span className="sale">
            <Amount cents={average(sales)} whole />
          </span>
        </Figure>
        <Figure label="Average purchase">
          <Amount cents={average(purchases)} whole />
        </Figure>
        {topSale && (
          <Figure label="Biggest sale" note={topSale.title}>
            <span className="sale">
              <Amount cents={eurosOf(topSale) ?? 0} whole />
            </span>
          </Figure>
        )}
        {topPurchase && (
          <Figure label="Biggest purchase" note={topPurchase.title}>
            <Amount cents={eurosOf(topPurchase) ?? 0} whole />
          </Figure>
        )}
      </div>
    </section>
  );
};
