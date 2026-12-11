import type {ReactNode} from 'react';
import type {Order} from '../../api/_lib/orders.ts';
import {daysNumber, daysText, typical} from '../delivery.ts';
import {eurosOf} from '../order.ts';

/** Pieces the Stats panels share: sums, a figure, the bars' key, the typical days. */
export const euros = (orders: Order[]): number => orders.reduce((sum, order) => sum + (eurosOf(order) ?? 0), 0);

export const plural = (count: number, word: string) => `${count} ${word}${1 === count ? '' : 's'}`;

/** A figure: a small label, a big number, a line under it. */
export const Figure = ({label, children, note}: {label: string; children: ReactNode; note?: string}) => (
  <div className="figure">
    <span className="figure-label">{label}</span>
    <span className="figure-value">{children}</span>
    {note && <span className="figure-note">{note}</span>}
  </div>
);

/** The two series' key, once, above the bars. */
export const Key = () => (
  <p className="legend">
    <span>
      <i className="swatch sale" /> Sold
    </span>
    <span>
      <i className="swatch purchase" /> Bought
    </span>
  </p>
);

/** A table cell with the typical days and how many parcels it comes from, or a dash for none. */
export const DaysCell = ({values}: {values: number[]}) => {
  const value = typical(values);

  return undefined === value ? (
    <td className="none">–</td>
  ) : (
    <td>
      {daysText(value)}
      <small>{plural(values.length, 'parcel')}</small>
    </td>
  );
};

/** The typical days as a big figure, or nothing when no parcel says. */
export const DaysFigure = ({label, values, note}: {label: string; values: number[]; note: string}) => {
  const value = typical(values);
  if (undefined === value) return null;

  return (
    <Figure label={label} note={`${plural(values.length, note)}`}>
      {daysNumber(value)}
      <small className="unit">{'1' === daysNumber(value) ? 'day' : 'days'}</small>
    </Figure>
  );
};
