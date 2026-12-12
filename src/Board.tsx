import {Fragment, useCallback, useEffect, useRef, useState} from 'react';
import type {Order, Stage} from '../api/_lib/orders.ts';
import {noteOf, type Filter} from './order.ts';
import type {Flip} from './items.ts';
import {Details, Row, type Actions} from './Row.tsx';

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

/** How many cards a lane's grid has side by side, kept up to date as it is resized. */
const useCardsPerRow = () => {
  const [perRow, setPerRow] = useState(1);
  const observer = useRef<ResizeObserver>(undefined);
  const grid = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!element) return;
    observer.current = new ResizeObserver(() =>
      setPerRow(Math.max(1, getComputedStyle(element).gridTemplateColumns.split(' ').length)),
    );
    observer.current.observe(element);
  }, []);

  return [grid, perRow] as const;
};

/** What the window keeps under the board for Finished: its heading and its first rows, so you see it is there. */
const FINISHED_ROOM = 250;
/** The least a lane is given on a short window, so a card or two still show whole. */
const LEAST_LANE = 340;

/**
 * How tall a lane may be: from the board's top down to where the window leaves room for the top of Finished. Measured
 * again when the window is resized or anything above the board (the To do strip, notices) changes height.
 */
const useLaneRoom = () => {
  const [room, setRoom] = useState<number>();
  const observer = useRef<ResizeObserver>(undefined);
  const columns = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!element) return;
    const measure = () => {
      const top = element.getBoundingClientRect().top + window.scrollY;
      setRoom(Math.max(LEAST_LANE, Math.round(window.innerHeight - top - FINISHED_ROOM)));
    };
    observer.current = new ResizeObserver(measure);
    observer.current.observe(document.body);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);

  return [columns, room] as const;
};

type LaneProps = {
  column: Column & {orders: Order[]};
  side: Filter;
  selected?: string;
  flips?: Map<string, Flip>;
  actions: Actions;
};

/**
 * A lane: its orders as cards side by side, in the list's order. An open card stays in its place, marked, and its
 * steps, carrier and links come in a panel across the lane under its row, the two joined into one shape, like a tab.
 */
const Lane = ({column, side, selected, flips, actions}: LaneProps) => {
  const [grid, perRow] = useCardsPerRow();
  const at = column.orders.findIndex(order => order.key === selected);
  const open = 0 <= at ? column.orders[at] : undefined;
  const rowEnd = Math.min(column.orders.length - 1, (Math.floor(at / perRow) + 1) * perRow - 1);

  return (
    <section
      className={0 < column.orders.length ? 'column' : 'column folded'}
      data-stage={column.stage}
      style={{['--cards' as string]: column.orders.length}}
    >
      <h3>
        {column.title[side]} <span className="count">{column.orders.length}</span>
      </h3>
      {column.hint && 0 < column.orders.length && <p className="hint">{column.hint}</p>}
      <div className="orders" ref={grid} style={{['--per-row' as string]: perRow}}>
        {column.orders.map((order, index) => (
          <Fragment key={order.key}>
            <Row
              order={order}
              open={order.key === selected}
              flip={flips?.get(order.key)}
              actions={actions}
              peek={PEEK[column.stage]}
              apart
            />
            {open && index === rowEnd && (
              <div
                className="order order-panel"
                data-stage={open.stage ?? 'none'}
                style={{['--at' as string]: at % perRow}}
              >
                <Details order={open} flip={flips?.get(open.key)} actions={actions} note={noteOf(open)} />
              </div>
            )}
          </Fragment>
        ))}
      </div>
    </section>
  );
};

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
 * on its way or at a pick-up point showing its latest steps, an open one's details under its row; an empty one folds
 * into a narrow strip with its name down it. A lane taller than the window scrolls on its own, so the top of
 * Finished, a list under the board, shows without scrolling the page.
 */
export const Board = ({side, orders, selected, flips, actions}: BoardProps) => {
  const [lanes, room] = useLaneRoom();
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
      <div className="columns" ref={lanes} style={room ? {['--lane-room' as string]: `${room}px`} : undefined}>
        {columns.map(column => (
          <Lane key={column.stage} column={column} side={side} selected={selected} flips={flips} actions={actions} />
        ))}
      </div>
    </section>
  );
};

/**
 * The open orders on a phone: the board's lanes one under the other, in the same order (not opened yet, in progress,
 * to send, on its way, at a pick-up point, delivered), each under its name and a rule in its stage's colour, its orders
 * as the list's rows. A stage with no orders is left out.
 */
export const StageList = ({side, orders, selected, flips, actions}: BoardProps) => {
  if (0 === orders.length) return null;
  const groups = COLUMNS.map(column => ({
    ...column,
    orders: orders.filter(order => (order.stage ?? 'none') === column.stage),
  })).filter(column => 0 < column.orders.length);

  return (
    <section className="section stages">
      <h2>
        Open <span className="count">{orders.length}</span>
      </h2>
      {groups.map(group => (
        <div key={group.stage} className="stage-group" data-stage={group.stage}>
          <h3>
            {group.title[side]} <span className="count">{group.orders.length}</span>
          </h3>
          {group.hint && <p className="hint">{group.hint}</p>}
          <div className="orders">
            {group.orders.map(order => (
              <Row
                key={order.key}
                order={order}
                open={order.key === selected}
                flip={flips?.get(order.key)}
                actions={actions}
              />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
};
