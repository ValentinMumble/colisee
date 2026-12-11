import {useEffect, useMemo, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import type {Order, Site} from '../api/_lib/orders.ts';
import {cached, keep} from './cache.ts';
import {daysNumber, daysText, deliveryOf, LONGEST_DAYS, typical, type Delivery} from './delivery.ts';
import {flipsOf, type Flip} from './items.ts';
import {answerOf, fetchOrders, KEPT, postJson, type Answer, type Problem} from './api.ts';
import {day, moneyText} from './format.ts';
import {Amount, CarrierBadge} from './marks.tsx';
import {ProblemNotice} from './Notices.tsx';
import {counts, eurosOf} from './order.ts';
import {siteName, SITES} from './sites.ts';
import {Totals} from './Totals.tsx';
import {useRefresh} from './refresh.ts';
import {reuseOrders} from './reuse.ts';
import './stats.css';

/** What counts, as in the title bar's totals: no order you ignored, none cancelled, and only those with a price in euros. */
const countedOf = (orders: Order[]): Order[] => orders.filter(counts);

const euros = (orders: Order[]): number => orders.reduce((sum, order) => sum + (eurosOf(order) ?? 0), 0);

const plural = (count: number, word: string) => `${count} ${word}${1 === count ? '' : 's'}`;

/** A figure: a small label, a big number, a line under it. */
const Figure = ({label, children, note}: {label: string; children: ReactNode; note?: string}) => (
  <div className="figure">
    <span className="figure-label">{label}</span>
    <span className="figure-value">{children}</span>
    {note && <span className="figure-note">{note}</span>}
  </div>
);

/** Sold, bought, and what is left between them. */
const Balance = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
  const sold = euros(sales);
  const bought = euros(purchases);
  const balance = sold - bought;

  return (
    <section className="section stats">
      <h2>Balance</h2>
      <div className="figures">
        <Figure label="Sold" note={plural(sales.length, 'sale')}>
          <span className="sale">
            <Amount cents={sold} sign="+" whole />
          </span>
        </Figure>
        <Figure label="Bought" note={plural(purchases.length, 'purchase')}>
          <span className="purchase">
            <Amount cents={bought} sign="−" whole />
          </span>
        </Figure>
        <Figure label="Balance" note="Sold minus bought">
          <Amount cents={Math.abs(balance)} sign={0 <= balance ? '+' : '−'} whole />
        </Figure>
      </div>
    </section>
  );
};

/** The two series' key, once, above the bars. */
const Key = () => (
  <p className="legend">
    <span>
      <i className="swatch sale" /> Sold
    </span>
    <span>
      <i className="swatch purchase" /> Bought
    </span>
  </p>
);

/**
 * Each year, newest first: what you sold and bought, as two bars on one scale (the biggest amount of any year fills
 * the width), each with its amount written after it.
 */
const ByYear = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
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
    <section className="section stats">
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

/** Each site you sold or bought on, the most euros first: how many and for how much, each way. */
const BySite = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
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
    <section className="section stats">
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

/**
 * What you bought and sold again (items.ts pairs them by title), newest sale first: what it cost, what it sold for,
 * and the difference; the total in the heading. A tap opens the sale.
 */
const Resales = ({flips, onOpen}: {flips: Flip[]; onOpen: (key: string) => void}) => {
  if (0 === flips.length) return null;
  const gain = flips.reduce((sum, flip) => sum + flip.gain, 0);
  const signed = (cents: number) => (
    <b className={0 <= cents ? 'gain' : 'loss'}>
      {0 <= cents ? '+' : '−'}
      {moneyText(Math.abs(cents), 'EUR', true)}
    </b>
  );
  const newest = [...flips].sort((one, other) => (other.sale.createdAt ?? '').localeCompare(one.sale.createdAt ?? ''));

  return (
    <section className="section stats">
      <h2>
        Resales <span className="count">{flips.length}</span>
        <span className="heading-total">{signed(gain)}</span>
      </h2>
      <p className="hint">Things you bought and sold again. Fees and postage are left out.</p>
      <ul className="resales">
        {newest.map(flip => (
          <li key={flip.sale.key}>
            <button type="button" onClick={() => onOpen(flip.sale.key)}>
              <span className="resale-title">{flip.sale.title}</span>
              <span className="resale-how">
                Bought for {moneyText(flip.cost, 'EUR', true)} on {siteName(flip.purchase)},{' '}
                {day(flip.purchase.createdAt, true)}. Sold for {moneyText(eurosOf(flip.sale) ?? 0, 'EUR', true)} on{' '}
                {siteName(flip.sale)}, {day(flip.sale.createdAt, true)}.
              </span>
              {signed(flip.gain)}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

/**
 * Sales that may resell a purchase, Colisée being unsure (`mayResell` in items.ts), newest sale first: the sale, the
 * purchase it may be, and your answer. "Same item" counts it in Resales; "Not the same" never pairs those two again.
 */
const ToCheck = ({flips, onAnswer}: {flips: Flip[]; onAnswer: (flip: Flip, same: boolean) => void}) => {
  if (0 === flips.length) return null;
  const newest = [...flips].sort((one, other) => (other.sale.createdAt ?? '').localeCompare(one.sale.createdAt ?? ''));

  return (
    <section className="section stats">
      <h2>
        To check <span className="count">{flips.length}</span>
      </h2>
      <p className="hint">Sales that may be things you bought before. Each counts in Resales once you say so.</p>
      <ul className="checks">
        {newest.map(flip => (
          <li key={flip.sale.key}>
            <span className="resale-title">{flip.sale.title}</span>
            <span className="resale-how">
              Sold for {moneyText(eurosOf(flip.sale) ?? 0, 'EUR', true)} on {siteName(flip.sale)},{' '}
              {day(flip.sale.createdAt, true)}.
            </span>
            <span className="check-purchase">{flip.item?.name ?? flip.purchase.title}</span>
            <span className="resale-how">
              Bought for {moneyText(flip.cost, 'EUR', true)} on {siteName(flip.purchase)},{' '}
              {day(flip.purchase.createdAt, true)}
              {flip.item && flip.purchase.items
                ? `, one of ${flip.purchase.items.length} items in that order${undefined === flip.item.price ? ' (the price is the whole order’s)' : ''}`
                : ''}
              .
            </span>
            <span className="check-answers">
              <button type="button" className="same" onClick={() => onAnswer(flip, true)}>
                Same item
              </button>
              <button type="button" onClick={() => onAnswer(flip, false)}>
                Not the same
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
};

/** A table cell with the typical days and how many parcels it comes from, or a dash for none. */
const DaysCell = ({values}: {values: number[]}) => {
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
const DaysFigure = ({label, values, note}: {label: string; values: number[]; note: string}) => {
  const value = typical(values);
  if (undefined === value) return null;

  return (
    <Figure label={label} note={`${plural(values.length, note)}`}>
      {daysNumber(value)}
      <small className="unit">{'1' === daysNumber(value) ? 'day' : 'days'}</small>
    </Figure>
  );
};

/**
 * How long parcels take, typical (half take less, half more): how fast you send a sale, how fast sales and purchases
 * arrive, then by site and by carrier.
 */
const Deliveries = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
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
    <section className="section stats">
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
    </section>
  );
};

/** A few numbers: the average sale and purchase, and the biggest of each. */
const InNumbers = ({sales, purchases}: {sales: Order[]; purchases: Order[]}) => {
  const average = (orders: Order[]) => (0 < orders.length ? Math.round(euros(orders) / orders.length) : 0);
  const biggest = (orders: Order[]) =>
    orders.reduce<Order | undefined>(
      (most, order) => ((eurosOf(order) ?? 0) > (most ? (eurosOf(most) ?? 0) : -1) ? order : most),
      undefined,
    );
  const topSale = biggest(sales);
  const topPurchase = biggest(purchases);

  return (
    <section className="section stats">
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

/**
 * Your numbers, reached from the totals in the title bar: the balance, each year, each site, what you resold, and a few
 * averages. Orders you ignored and cancelled ones count nowhere, as in the title bar.
 */
export function Stats({totals, onOpen}: {totals: HTMLElement | null; onOpen: (key: string) => void}) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  useRefresh(async () => {
    const loaded = await fetchOrders();
    if ('orders' in loaded) setOrders(previous => reuseOrders(previous, loaded.orders));
  });

  useEffect(() => {
    let current = true;
    const load = async () => {
      const kept = await cached<Order[] | Answer>(KEPT);
      if (current && kept) setOrders(answerOf(kept).orders);
      const loaded = await fetchOrders();
      if (!current) return;
      if ('orders' in loaded) setOrders(previous => reuseOrders(previous, loaded.orders));
      else if (!kept) setOrders([]);
    };
    void load();

    return () => {
      current = false;
    };
  }, []);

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
    setOrders(previous => reuseOrders(previous, fresh.orders));
    setProblem(null);
  };

  // Pairing reads every sale against every item bought: worked out once for each list, not on each draw.
  const counted = useMemo(() => countedOf(orders ?? []), [orders]);
  const paired = useMemo(() => [...new Set(flipsOf(counted, eurosOf).values())], [counted]);

  if (null === orders) return null;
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

  return (
    <>
      {totals &&
        createPortal(<Totals orders={orders.filter(order => !order.ignored)} toCheck={unsure.length} />, totals)}
      {/* First while it has pairs: the tag under the totals brings you here. */}
      <ProblemNotice problem={problem} what="orders" />
      <ToCheck flips={unsure} onAnswer={answer} />
      <Balance sales={sales} purchases={purchases} />
      <ByYear sales={sales} purchases={purchases} />
      <BySite sales={sales} purchases={purchases} />
      <Resales flips={flips} onOpen={onOpen} />
      <InNumbers sales={sales} purchases={purchases} />
      <Deliveries sales={sales} purchases={purchases} />
    </>
  );
}
