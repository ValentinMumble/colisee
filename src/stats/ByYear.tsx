import type {Order} from '../../api/_lib/orders.ts';
import {moneyText} from '../format.ts';
import {Amount} from '../marks.tsx';
import {euros, Key} from './parts.tsx';

/**
 * Each year, newest first: what you sold and bought, as two bars on one scale (the biggest amount of any year fills
 * the width), each with its amount written after it.
 */
export const ByYear = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
  const yearOf = (order: Order) => order.createdAt?.slice(0, 4) ?? '';
  const years = [...new Set([...sales, ...purchases].map(yearOf).filter(Boolean))].sort().reverse();
  const rows = years.map(year => {
    const sold = sales.filter(order => yearOf(order) === year);
    const bought = purchases.filter(order => yearOf(order) === year);

    return {year, sold, bought, soldEuros: euros(sold), boughtEuros: euros(bought)};
  });
  const most = Math.max(1, ...rows.flatMap(row => [row.soldEuros, row.boughtEuros]));
  if (0 === rows.length) return null;

  return (
    <section className="section stats panel-years">
      <h2>By year</h2>
      <Key />
      <ol className="years">
        {rows.map(row => (
          <li
            key={row.year}
            title={`${row.year}: sold ${row.sold.length} for ${moneyText(row.soldEuros, 'EUR', true)}, bought ${
              row.bought.length
            } for ${moneyText(row.boughtEuros, 'EUR', true)}`}
          >
            <span className="year">{row.year}</span>
            <span className="bars">
              <span className="bar-line">
                <span className="track">
                  <i className="year-bar sale" style={{width: `${(row.soldEuros / most) * 100}%`}} />
                </span>
                <span className="sale">
                  <Amount cents={row.soldEuros} sign="+" whole />
                </span>
              </span>
              <span className="bar-line">
                <span className="track">
                  <i className="year-bar purchase" style={{width: `${(row.boughtEuros / most) * 100}%`}} />
                </span>
                <span className="purchase">
                  <Amount cents={row.boughtEuros} sign="−" whole />
                </span>
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
};
