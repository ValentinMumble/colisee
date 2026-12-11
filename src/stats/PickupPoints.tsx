import type {Order} from '../../api/_lib/orders.ts';
import {daysText, typical} from '../delivery.ts';
import {pointsOf} from '../points.ts';
import {day, unshouted} from '../format.ts';
import {CarrierBadge} from '../marks.tsx';
import {plural} from './parts.tsx';

/**
 * Where your purchases waited for you: each pick-up point with its carrier, how many parcels went there and when last,
 * and how long they took from payment.
 */
export const PickupPoints = ({purchases}: {purchases: Order[]}) => {
  const points = pointsOf(purchases);
  if (0 === points.length) return null;
  const parcels = points.reduce((sum, point) => sum + point.parcels, 0);

  return (
    <section className="section stats panel-points">
      <h2>Pick-up points</h2>
      <p className="hint">
        {plural(parcels, 'purchase')} collected at {plural(points.length, 'point')}; the days are from payment to the
        point, half the parcels taking less, half more.
      </p>
      <table className="sites days places">
        <thead>
          <tr>
            <th>Point</th>
            <th>Parcels</th>
            <th>Arrive in</th>
          </tr>
        </thead>
        <tbody>
          {points.map(point => {
            const days = typical(point.days);

            return (
              <tr key={point.key}>
                <th>
                  <span className="place">
                    {point.carriers[0] && <CarrierBadge carrier={point.carriers[0]} />}
                    <span>
                      {unshouted(point.name)}
                      <small>
                        {[point.town && unshouted(point.town), ...point.carriers].filter(Boolean).join(' · ')}
                      </small>
                    </span>
                  </span>
                </th>
                <td>
                  {point.parcels}
                  {point.lastAt && <small>last {day(point.lastAt, true)}</small>}
                </td>
                {undefined === days ? <td className="none">–</td> : <td>{daysText(days)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
};
