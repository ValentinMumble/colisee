import {Fragment, useEffect, useRef, useState} from 'react';
import type {Order} from '../api/_lib/orders.ts';
import {monthLabel} from './format.ts';
import {Amount} from './marks.tsx';
import {monthOf, totalsOf} from './order.ts';
import {Row, type Selection} from './Row.tsx';

/** How many more rows a long section shows each time you ask. */
const MORE = 50;

/**
 * A month's heading: its name, and on the right what the section's orders of that month sold (green) and bought
 * (red) in euros, cancelled ones left out, as the title bar counts them. All of the month's orders count, drawn or not.
 */
const MonthHeading = ({month, orders}: {month: string; orders: Order[]}) => {
  const ofMonth = orders.filter(order => monthOf(order) === month && !order.ignored);
  const sold = totalsOf(ofMonth, 'sale').euros;
  const bought = totalsOf(ofMonth, 'purchase').euros;

  return (
    <h3 className="month">
      <span>{monthLabel(month)}</span>
      {(0 < sold || 0 < bought) && (
        <span className="month-total">
          {0 < sold && (
            <span className="sale">
              <Amount cents={sold} sign="+" whole />
            </span>
          )}
          {0 < bought && (
            <span className="purchase">
              <Amount cents={bought} sign="−" whole />
            </span>
          )}
        </span>
      )}
    </h3>
  );
};

type SectionProps = {
  title: string;
  hint?: string;
  compact?: boolean;
  limit?: number;
  /** A label where the month changes: when the list runs newest first. */
  months?: boolean;
  orders: Order[];
} & Selection;

/**
 * A section of orders; a compact one (finished orders) has smaller rows with grey photos. With a `limit`, only its first
 * rows are drawn, plus any order opened from its address, and the next ones as you scroll near its end.
 */
export const Section = ({title, hint, compact, limit, months, orders, ...selection}: SectionProps) => {
  const [count, setCount] = useState(limit ?? Infinity);
  const opened = orders.findIndex(order => order.key === selection.selected);
  const drawn = orders.slice(0, Math.max(count, opened + 1));
  const left = orders.length - drawn.length;
  const end = useRef<HTMLDivElement>(null);
  // Watched again after each batch: a watcher only speaks when the end comes into reach, and it may still be there.
  useEffect(() => {
    const target = end.current;
    if (!target) return;
    const watcher = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) setCount(drawn.length + MORE);
      },
      {rootMargin: '0px 0px 800px 0px'},
    );
    watcher.observe(target);

    return () => watcher.disconnect();
  }, [drawn.length, left]);
  if (0 === orders.length) return null;

  return (
    <section className={compact ? 'section compact' : 'section'}>
      <h2>
        {title} <span className="count">{orders.length}</span>
      </h2>
      {hint && <p className="hint">{hint}</p>}
      <div className="orders">
        {drawn.map((order, index) => (
          <Fragment key={order.key}>
            {months && (0 === index || monthOf(order) !== monthOf(drawn[index - 1])) && (
              <MonthHeading month={monthOf(order)} orders={orders} />
            )}
            <Row order={order} {...selection} />
          </Fragment>
        ))}
      </div>
      {0 < left && <div ref={end} className="end" aria-hidden="true" />}
    </section>
  );
};
