import type {Order} from '../api/_lib/orders.ts';
import {answerOf, KEPT, postJson, type Answer} from './api.ts';
import {keep} from './cache.ts';
import {setOrders, setProblem, statsOf, takeOrders, useData} from './data.ts';
import type {Flip} from './items.ts';
import {ProblemNotice} from './Notices.tsx';
import {ByYear} from './stats/ByYear.tsx';
import {BySite} from './stats/BySite.tsx';
import {Deliveries} from './stats/Deliveries.tsx';
import {Headline} from './stats/Headline.tsx';
import {InNumbers} from './stats/InNumbers.tsx';
import {PickupPoints} from './stats/PickupPoints.tsx';
import {Resales} from './stats/Resales.tsx';
import {ToCheck} from './stats/ToCheck.tsx';
import './stats.css';

/**
 * Your numbers, reached from the totals in the title bar: the balance, each year, each site, what you resold, and a few
 * averages. Orders you ignored and cancelled ones count nowhere, as in the title bar.
 */
export function Stats({onOpen}: {onOpen: (key: string) => void}) {
  const {orders, problem} = useData();

  // Kept at once, then saved; put back if the server could not save it.
  const answer = async (flip: Flip, same: boolean) => {
    const before = orders ?? [];
    setOrders(
      before.map(order =>
        order.key === flip.sale.key ? {...order, pairs: {...order.pairs, [flip.purchase.key]: same}} : order,
      ),
    );
    const saved = await postJson<Order[] | Answer>('/api/orders', {key: flip.sale.key, pair: flip.purchase.key, same});
    if ('problem' in saved) {
      setOrders(before);
      return setProblem(saved.problem);
    }
    const fresh = answerOf(saved.value);
    await keep(KEPT, fresh);
    takeOrders(fresh);
    setProblem(null);
  };

  if (null === orders) return null;
  // What counts and the sales paired with purchases, worked out once for each list (data.ts).
  const {counted, paired} = statsOf(orders);
  const sales = counted.filter(order => 'sale' === order.side);
  const purchases = counted.filter(order => 'purchase' === order.side);
  if (0 === counted.length) {
    return (
      <div className="empty">
        <h2>No numbers yet</h2>
        <p>Your stats show here once Colisée has read some orders.</p>
      </div>
    );
  }
  const flips = paired.filter(flip => flip.sure);
  const unsure = paired.filter(flip => !flip.sure);

  // A dashboard: the headline figures across the top, then money on the wide left (years, resales, delivery) and the
  // lists beside it (sites, averages, pick-up points). On a phone, one column in the order of stats.css.
  return (
    <div className="dashboard">
      <ProblemNotice problem={problem} what="orders" />
      {/* First while it has pairs: the tag under the totals brings you here. */}
      <ToCheck flips={unsure} onAnswer={answer} />
      <Headline sales={sales} purchases={purchases} flips={flips} />
      <div className="dashboard-column">
        <ByYear sales={sales} purchases={purchases} />
        <Resales flips={flips} onOpen={onOpen} />
        <Deliveries sales={sales} purchases={purchases} />
      </div>
      <div className="dashboard-column">
        <BySite sales={sales} purchases={purchases} />
        <InNumbers sales={sales} purchases={purchases} />
        <PickupPoints purchases={purchases} />
      </div>
    </div>
  );
}
