import type {Order, Site} from '../../api/_lib/orders.ts';
import {deliveryOf, LONGEST_DAYS, type Delivery} from '../delivery.ts';
import {CarrierBadge} from '../marks.tsx';
import {SITES} from '../sites.ts';
import {DaysCell, DaysFigure} from './parts.tsx';

/**
 * How long parcels take, typical (half take less, half more): how fast you send a sale, how fast sales and purchases
 * arrive, then by site and by carrier.
 */
export const Deliveries = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
  const sold = sales.flatMap(order => deliveryOf(order) ?? []);
  const bought = purchases.flatMap(order => deliveryOf(order) ?? []);
  const every = [...sold, ...bought];
  if (0 === every.length) return null;
  const grouped = (by: (delivery: Delivery) => string | undefined) => {
    const groups = new Map<string, Delivery[]>();
    for (const delivery of every) {
      const name = by(delivery);
      if (name) groups.set(name, [...(groups.get(name) ?? []), delivery]);
    }

    return [...groups].sort((one, other) => other[1].length - one[1].length);
  };
  const days = (deliveries: Delivery[]) => deliveries.map(delivery => delivery.days);
  const onTheRoad = (deliveries: Delivery[]) => deliveries.flatMap(delivery => delivery.onTheRoad ?? []);

  return (
    <section className="section stats panel-delivery">
      <h2>Delivery</h2>
      <p className="hint">
        From payment to the door or the pick-up point; half the parcels take less, half more. Over {LONGEST_DAYS} days
        is left out: a shop marking its orders delivered months later.
      </p>
      <div className="figures">
        <DaysFigure label="You send a sale in" values={sold.flatMap(delivery => delivery.sending ?? [])} note="sale" />
        <DaysFigure label="Your sales arrive in" values={days(sold)} note="sale" />
        <DaysFigure label="Your purchases arrive in" values={days(bought)} note="purchase" />
      </div>
      <div className="delivery-tables">
        <table className="sites days">
          <thead>
            <tr>
              <th>Site</th>
              <th>Sales</th>
              <th>Purchases</th>
            </tr>
          </thead>
          <tbody>
            {grouped(delivery => delivery.order.site).map(([site, deliveries]) => (
              <tr key={site}>
                <th>
                  <span className={`badge ${site}`} aria-hidden="true">
                    {SITES[site as Site].initial}
                  </span>
                  {SITES[site as Site].name}
                </th>
                <DaysCell values={days(deliveries.filter(delivery => 'sale' === delivery.order.side))} />
                <DaysCell values={days(deliveries.filter(delivery => 'purchase' === delivery.order.side))} />
              </tr>
            ))}
          </tbody>
        </table>
        <table className="sites days">
          <thead>
            <tr>
              <th>Carrier</th>
              <th>From payment</th>
              <th>On the road</th>
            </tr>
          </thead>
          <tbody>
            {grouped(delivery => delivery.carrier).map(([carrier, deliveries]) => (
              <tr key={carrier}>
                <th>
                  <CarrierBadge carrier={carrier} />
                  {carrier}
                </th>
                <DaysCell values={days(deliveries)} />
                <DaysCell values={onTheRoad(deliveries)} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
