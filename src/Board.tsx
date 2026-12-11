import {useEffect, useState} from 'react';
import type {Order, Stage} from '../api/_lib/orders.ts';
import type {Filter} from './order.ts';
import type {Flip} from './items.ts';
import {Row, type Actions} from './Row.tsx';

/** From this width the open orders are a board (as the tabs move to the top bar); narrower, a list. */
const WIDE = '(min-width: 1000px)';

/** Whether the window is wide enough for the board, kept up to date as it is resized. */
export const useWide = (): boolean => {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const query = window.matchMedia(WIDE);
    const change = () => setWide(query.matches);
    query.addEventListener('change', change);

    return () => query.removeEventListener('change', change);
  }, []);

  return wide;
};

type Column = {stage: Stage | 'none'; title: Record<Filter, string>; hint?: string; always?: boolean};

/** The board's columns, left to right as a parcel goes. The first two show only when they hold orders. */
const COLUMNS: Column[] = [
  {
    stage: 'none',
    title: {all: 'Not opened yet', sale: 'Not opened yet', purchase: 'Not opened yet'},
    hint: 'Open each one on Vinted to read where it is.',
  },
  {stage: 'ongoing', title: {all: 'In progress', sale: 'In progress', purchase: 'In progress'}},
  {stage: 'paid', title: {all: 'Not sent yet', sale: 'To send', purchase: 'Waiting to be sent'}, always: true},
  {stage: 'shipped', title: {all: 'On its way', sale: 'On its way', purchase: 'On its way'}, always: true},
  {
    stage: 'pickup',
    title: {all: 'At a pick-up point', sale: 'At the pick-up point', purchase: 'Ready to collect'},
    always: true,
  },
  {stage: 'delivered', title: {all: 'Delivered', sale: 'Delivered', purchase: 'Delivered'}, always: true},
];

/** How many of a parcel's latest steps a closed card shows, where its tracking is what you watch. */
const PEEK: Partial<Record<Column['stage'], number>> = {shipped: 3, pickup: 2};

type BoardProps = {
  side: Filter;
  /** The open orders and those not opened yet, in the list's sort. */
  orders: Order[];
  selected?: string;
  flips?: Map<string, Flip>;
  actions: Actions;
};

/**
 * The open orders on a wide screen: one column per stage, as a parcel goes (to send, on its way, at a pick-up point,
 * delivered), wider the more orders it holds, its orders as cards side by side (the same rows as on a phone), a parcel
 * on its way or at a pick-up point showing its latest steps; an empty one folds into a narrow strip with its name down
 * it. Finished orders stay a list under it.
 */
export const Board = ({side, orders, selected, flips, actions}: BoardProps) => {
  if (0 === orders.length) return null;
  const columns = COLUMNS.map(column => ({
    ...column,
    orders: orders.filter(order => (order.stage ?? 'none') === column.stage),
  })).filter(column => column.always || 0 < column.orders.length);

  return (
    <section className="section board">
      <h2>
        Open <span className="count">{orders.length}</span>
      </h2>
      <div className="columns">
        {columns.map(column => (
          <section
            key={column.stage}
            className={0 < column.orders.length ? 'column' : 'column folded'}
            data-stage={column.stage}
            style={{['--cards' as string]: column.orders.length}}
          >
            <h3>
              {column.title[side]} <span className="count">{column.orders.length}</span>
            </h3>
            {column.hint && 0 < column.orders.length && <p className="hint">{column.hint}</p>}
            <div className="orders">
              {column.orders.map(order => (
                <Row
                  key={order.key}
                  order={order}
                  open={order.key === selected}
                  flip={flips?.get(order.key)}
                  actions={actions}
                  peek={PEEK[column.stage]}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
};
