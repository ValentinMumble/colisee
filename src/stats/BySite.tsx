import type {Order, Site} from '../../api/_lib/orders.ts';
import {Amount} from '../marks.tsx';
import {SITES} from '../sites.ts';
import {euros, plural} from './parts.tsx';

/** Each site you sold or bought on, the most euros first: how many and for how much, each way. */
export const BySite = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
  const sites = [...new Set([...sales, ...purchases].map(order => order.site))]
    .map(site => {
      const sold = sales.filter(order => order.site === site);
      const bought = purchases.filter(order => order.site === site);

      return {site, sold, bought, total: euros(sold) + euros(bought)};
    })
    .sort((one, other) => other.total - one.total);
  if (0 === sites.length) return null;
  const cell = (orders: Order[], side: 'sale' | 'purchase') =>
    0 === orders.length ? (
      <td className="none">–</td>
    ) : (
      <td>
        <span className={side}>
          <Amount cents={euros(orders)} sign={'sale' === side ? '+' : '−'} whole />
        </span>
        <small>{plural(orders.length, side)}</small>
      </td>
    );

  return (
    <section className="section stats panel-sites">
      <h2>By site</h2>
      <table className="sites">
        <thead>
          <tr>
            <th>Site</th>
            <th>Sold</th>
            <th>Bought</th>
          </tr>
        </thead>
        <tbody>
          {sites.map(({site, sold, bought}) => (
            <tr key={site}>
              <th>
                <span className={`badge ${site}`} aria-hidden="true">
                  {SITES[site as Site].initial}
                </span>
                {SITES[site as Site].name}
              </th>
              {cell(sold, 'sale')}
              {cell(bought, 'purchase')}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
};
