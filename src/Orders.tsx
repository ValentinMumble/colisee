import {Fragment, useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {type Order, type Side, type Site, type Stage, type Step} from '../api/_lib/orders.ts';
import {cached, keep} from './cache.ts';
import {authHeaders} from './owner.ts';
import {markLoaded, refreshNow, useRefresh} from './refresh.ts';
import './orders.css';

type Filter = 'all' | Side;

type Sort = 'newest' | 'price' | 'status';

const SORTS: {id: Sort; label: string}[] = [
  {id: 'newest', label: 'Newest'},
  {id: 'price', label: 'Price'},
  {id: 'status', label: 'Status'},
];

/** Sorting by status: what needs you first (to send), then parcels on their way, then the rest; not opened last. */
const BY_STATUS: Stage[] = ['paid', 'ongoing', 'shipped', 'pickup', 'delivered', 'done', 'cancelled'];

const SORT_KEY = 'colisee.sort';

const savedSort = (): Sort => {
  try {
    const saved = localStorage.getItem(SORT_KEY);

    return SORTS.some(entry => entry.id === saved) ? (saved as Sort) : 'newest';
  } catch {
    return 'newest';
  }
};

/** Each site's name. */
export const SITES: Record<Site, {name: string; initial: string}> = {
  vinted: {name: 'Vinted', initial: 'V'},
  leboncoin: {name: 'Leboncoin', initial: 'L'},
  ebay: {name: 'eBay', initial: 'e'},
  amazon: {name: 'Amazon', initial: 'a'},
  cdiscount: {name: 'Cdiscount', initial: 'C'},
  fnac: {name: 'Fnac', initial: 'F'},
  aliexpress: {name: 'AliExpress', initial: 'AE'},
  banggood: {name: 'Banggood', initial: 'B'},
  decathlon: {name: 'Decathlon', initial: 'D'},
  darty: {name: 'Darty', initial: 'd'},
  ikea: {name: 'IKEA', initial: 'I'},
  shop: {name: 'Other shops', initial: 'S'},
};

/** The name an order's site goes by: its own shop's, for one from another shop. */
const siteName = (order: Order) => order.shop ?? SITES[order.site].name;

/** After a follow, how long to wait before each new read while 17TRACK has nothing yet (about 40 s in all). */
const FOLLOW_RETRIES = [3000, 6000, 10000, 20000];

/** The stages of a parcel still travelling. */
const OPEN: Stage[] = ['ongoing', 'paid', 'shipped', 'pickup', 'delivered'];
/** The steps the status bar shows. An order only known as "ongoing" has none. */
const STEPS: Stage[] = ['paid', 'shipped', 'pickup', 'delivered'];

const stageLabel = (order: Order): string => {
  switch (order.stage) {
    case 'ongoing':
      return 'In progress';
    case 'paid':
      return 'sale' === order.side ? 'To send' : 'purchase' === order.side ? 'Waiting to be sent' : 'Paid';
    case 'shipped':
      return 'On its way';
    case 'pickup':
      return 'purchase' === order.side ? 'Ready to collect' : 'At the pick-up point';
    case 'delivered':
      return 'Delivered';
    case 'done':
      return 'Done';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Not opened yet';
  }
};

const withWhom = (order: Order): string => {
  if (!order.person) return '';
  if ('sale' === order.side) return `Sold to ${order.person}`;
  if ('purchase' === order.side) return `Bought from ${order.person}`;

  return order.person;
};

/** A day as "17 Nov", with its year when it is not this one or `withYear` asks for it ("17 Nov 2025"). */
export const day = (iso: string | undefined, withYear = false): string => {
  if (!iso) return '';
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();

  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: sameYear && !withYear ? undefined : 'numeric',
  });
};

/**
 * An amount's figure and its currency sign, apart: "15" and "€", "1.79" and "US$". Whole amounts drop their cents, and
 * `whole` rounds to the unit.
 */
const figureOf = (cents: number, currency = 'EUR', whole = false): {figure: string; symbol: string} => {
  const parts = new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency,
    minimumFractionDigits: whole || 0 === cents % 100 ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).formatToParts(Math.abs(cents) / 100);

  return {
    figure: parts
      .filter(part => 'currency' !== part.type)
      .map(part => part.value)
      .join('')
      .trim(),
    symbol: parts.find(part => 'currency' === part.type)?.value ?? currency,
  };
};

/** An amount as text, its sign after the figure: "15 €". */
const moneyText = (cents: number, currency = 'EUR', whole = false): string => {
  const {figure, symbol} = figureOf(cents, currency, whole);

  return `${figure}\u202f${symbol}`;
};

/** An amount, the currency sign after the figure, at its size: "+15 €". `whole` rounds to the euro (the totals). */
export const Amount = ({cents, currency = 'EUR', sign = '', whole = false}: AmountProps) => {
  const {figure, symbol} = figureOf(cents, currency, whole);

  return (
    <span className="amount">
      {sign}
      {figure}
      <span className="currency">{symbol}</span>
    </span>
  );
};

type AmountProps = {cents: number; currency?: string; sign?: string; whole?: boolean};

/** Money in for a sale, out for a purchase, like a bank statement. */
const signOf = (order: Order): string =>
  !order.price ? '' : 'sale' === order.side ? '+' : 'purchase' === order.side ? '−' : '';

/** Chronopost gives its scans to the minute: a site step this close to the first or last scan is in their span. */
const SAME_MOMENT = 60 * 1000;

/**
 * An order's timeline: the site's own steps and the carrier's scans (from its Track page) by time. While the carrier's
 * scans run, a plain site step ("In depot") only relays them in fewer words, so the carrier's, with its place, are kept;
 * a site step with a note of its own ("Expected 11 Dec to 16 Dec"), or before or after the scans (paid, done), stays.
 */
const stepsOf = (order: Order): (Step & {scan?: boolean})[] => {
  const scans = (order.scans ?? []).map(step => ({...step, scan: true}));
  if (0 === scans.length) return order.timeline;
  const first = Date.parse(scans[0].at) - SAME_MOMENT;
  const last = Date.parse(scans[scans.length - 1].at) + SAME_MOMENT;
  const own = order.timeline.filter(step => {
    const time = Date.parse(step.at);

    return step.detail || time < first || last < time;
  });

  return [...own, ...scans].sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
};

/**
 * What to say next to the stage: while the parcel travels, the site's latest note (send by, expected; a carrier's depot
 * stays in the timeline); after, the day.
 */
const noteOf = (order: Order): string => {
  const latest = stepsOf(order).at(-1);
  if (order.stage && OPEN.includes(order.stage)) {
    const note = [...order.timeline].reverse().find(step => step.detail)?.detail;
    if (note) return note;
  }

  return day(latest?.at ?? order.updatedAt ?? order.createdAt);
};

/** The site, in small capitals: colour is kept for the stage. */
const SiteName = ({order}: {order: Order}) => <span className="site">{siteName(order)}</span>;

/** Four lamps, one per step, lit up to where the parcel is, in that stage's colour. */
const Progress = ({stage}: {stage: Stage}) => {
  const reached = STEPS.indexOf(stage);

  return (
    <span className="progress" aria-hidden="true">
      {STEPS.map((step, index) => (
        <i key={step} className={index <= reached ? 'reached' : undefined} />
      ))}
    </span>
  );
};

/** A link to a site opens in a new tab (or the site's app, where it claims the address), so Colisée stays open. */
export const outside = {target: '_blank', rel: 'noreferrer'};

/** The arrow that ends a link to another site, which opens in a new tab: drawn, as heavy as the bold label. */
export const Away = () => (
  <svg className="away" viewBox="0 0 12 12" role="img" aria-label="(opens another site)">
    <path d="M2.5 9.5 9 3M3.5 3H9v5.5" />
  </svg>
);

/** A read time, to the minute: "9 Dec, 17:42". */
const moment = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});

/** Under a timeline with carrier scans, what each mark stands for: the site, and where the scans came from and when. */
const Sources = ({order}: {order: Order}) => {
  const from = order.scansFrom ?? 'extension';

  return (
    <p className="sources">
      <span className="from-site">{siteName(order)}</span>
      <span className={`from-${from}`}>
        {'17track' === from ? '17TRACK' : 'Track page'}
        {order.scansReadAt && `, read ${moment(order.scansReadAt)}`}
      </span>
    </p>
  );
};

/**
 * The tracking number, which copies itself when tapped: Parcel, for one, offers to add a delivery for a number just
 * copied when it opens.
 */
const CopyNumber = ({number}: {number: string}) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(number);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The browser refused the clipboard: the number stays readable on the carrier's line.
    }
  };

  return (
    <button type="button" className="number" onClick={copy} title="Copy the tracking number">
      {copied ? 'Copied' : number}
      {!copied && (
        <svg className="copy" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M4 4h6v6H4zM2 8V2h6" />
        </svg>
      )}
    </button>
  );
};

/** Opening a row puts its order in the address (`/ebay/12-34567-89012`); one row is open at a time. */
type Selection = {
  selected?: string;
  onSelect: (order: string | null) => void;
  /** Takes back a sale you marked in person (its ads go back under the Ads tab's Closed). */
  onUnmark?: (keys: string[]) => void;
  /** Starts or stops following a purchase on 17TRACK. */
  onFollow?: (key: string, follow: boolean) => void;
};

/** Where the totals go: the title bar's slot, which App gives (null until it is drawn). */
type OrdersProps = Selection & {totals: HTMLElement | null; side: Filter};

const rowId = (key: string) => `order-${key}`;

/** An order: its photo, title, who and where it stands, the price on the right; it opens onto its timeline. */
const Row = ({order, selected, onSelect, onUnmark, onFollow}: {order: Order} & Selection) => {
  const isSelected = order.key === selected;
  const note = noteOf(order);
  // The timeline, newest first, less its newest step when that only says again what the line under the title says.
  const steps = [...stepsOf(order)].reverse();
  const [newest] = steps;
  if (newest && newest.label === stageLabel(order) && (newest.detail ?? '') === (note ?? '')) steps.shift();

  return (
    <details
      id={rowId(order.key)}
      className={`order ${order.side ?? 'unknown'}`}
      data-stage={order.stage ?? 'none'}
      open={isSelected}
      onToggle={event => {
        const nowOpen = event.currentTarget.open;
        if (nowOpen !== isSelected) onSelect(nowOpen ? order.key : null);
      }}
    >
      <summary>
        <span className="thumb">
          {order.photo ? (
            <img src={order.photo} alt="" loading="lazy" referrerPolicy="no-referrer" />
          ) : (
            <span className="no-photo" />
          )}
          <span className={`badge ${order.site}`} aria-hidden="true">
            {order.shop ? order.shop.charAt(0).toUpperCase() : SITES[order.site].initial}
          </span>
        </span>
        <span className="body">
          <span className="head">
            <span className="title">{order.title}</span>
            {undefined !== order.price && (
              <span className={order.side ? `price ${order.side}` : 'price'}>
                <Amount cents={order.price} currency={order.currency} sign={signOf(order)} />
                {undefined !== order.euros && order.currency && 'EUR' !== order.currency && (
                  <small>≈ {rounded(order.euros)}</small>
                )}
              </span>
            )}
          </span>
          {/* The disc on the photo names Vinted, Leboncoin, eBay and Amazon; a shop's initial is not enough. */}
          <span className="who">
            {order.shop && <SiteName order={order} />}
            {withWhom(order)}
          </span>
          <span className="state">
            <span className="stage">{stageLabel(order)}</span>
            {note && <span className="note">{note}</span>}
          </span>
          {order.stage && STEPS.includes(order.stage) && <Progress stage={order.stage} />}
        </span>
      </summary>
      {0 < steps.length && (
        <ol className="timeline">
          {/* Newest first, where the parcel is now under the title; the day once, on the first step of each day. */}
          {steps.map((step, index) => (
            <li
              key={`${step.at} ${step.label}`}
              className={`from-${step.scan ? (order.scansFrom ?? 'extension') : 'site'}`}
            >
              <span className="what">
                {step.label}
                {step.detail && <span className="detail">{step.detail}</span>}
              </span>
              {(0 === index || day(steps[index - 1].at) !== day(step.at)) && (
                <time dateTime={step.at}>{day(step.at)}</time>
              )}
            </li>
          ))}
        </ol>
      )}
      {0 < (order.scans?.length ?? 0) && <Sources order={order} />}
      {(order.carrier || order.trackingNumber) && (
        <p className="parcel">
          {order.carrier && <span>{order.carrier}</span>}
          {order.trackingNumber && <CopyNumber number={order.trackingNumber} />}
        </p>
      )}
      {/* The links first (the carrier's, the site's), then what you can do here, in grey. */}
      <p className="links">
        {order.trackingUrl && (
          <a href={order.trackingUrl} title={order.trackingNumber} {...outside}>
            Track
            <Away />
          </a>
        )}
        {(order.conversationUrl ?? order.url) && (
          <a href={order.conversationUrl ?? order.url} {...outside}>
            Open on {siteName(order)}
            <Away />
          </a>
        )}
        {onFollow && isFollowable(order) && (
          <button type="button" onClick={() => onFollow(order.key, !order.followed)}>
            {order.followed ? 'Stop following' : 'Follow on 17TRACK'}
          </button>
        )}
        {order.adKeys && onUnmark && (
          <button type="button" onClick={() => onUnmark(order.adKeys ?? [])}>
            Not sold
          </button>
        )}
      </p>
    </details>
  );
};

/** An order's price in euro cents: its own, or the converted one for another currency (undefined if no rate yet). */
const eurosOf = (order: Order): number | undefined =>
  !order.currency || 'EUR' === order.currency ? order.price : order.euros;

const rounded = (cents: number, currency = 'EUR'): string => moneyText(cents, currency, true);

/** What you sold or bought, cancelled orders left out: how many, for how much in euros, and on which site. */
const totalsOf = (orders: Order[], side: Side) => {
  const counted = orders.filter(order => order.side === side && 'cancelled' !== order.stage);
  const sites = (Object.keys(SITES) as Site[])
    .map(site => ({site, count: counted.filter(order => order.site === site).length}))
    .filter(entry => 0 < entry.count);
  // Prices in another currency with no rate yet (the rate service did not answer): shown apart, never guessed.
  const apart = counted.filter(order => undefined !== order.price && undefined === eurosOf(order));

  return {
    count: counted.length,
    euros: counted.reduce((sum, order) => sum + (eurosOf(order) ?? 0), 0),
    apart: apart.map(order => rounded(order.price ?? 0, order.currency)).join(' · '),
    sites,
  };
};

/**
 * The totals, in the title bar: a thin bar split between what you sold and bought, in proportion, with each amount at
 * its end and how many beside it (↑118, ↓574). The balance is in the tooltip; each amount's tooltip says it in full,
 * with the count per site and any amount with no euro rate.
 */
const Totals = ({orders}: {orders: Order[]}) => {
  const sold = totalsOf(orders, 'sale');
  const bought = totalsOf(orders, 'purchase');
  const balance = sold.euros - bought.euros;
  const total = (label: string, totals: ReturnType<typeof totalsOf>, side: Side) => {
    const sites = totals.sites.map(entry => `${SITES[entry.site].name} ${entry.count}`).join(', ');
    const apart = totals.apart ? `, and ${totals.apart}` : '';

    const amount = (
      <b>
        <Amount cents={totals.euros} whole />
      </b>
    );
    // An arrow before each count (up for sold, down for bought), so "↓9 252 €" never reads as 9,252 €; the tooltip
    // says it in words.
    const count = (
      <span className="count">
        {'sale' === side ? '↑' : '↓'}
        {totals.count}
      </span>
    );

    return (
      <span className={side} title={`${label} ${totals.count} for ${rounded(totals.euros)}${apart} (${sites})`}>
        {'sale' === side ? amount : count} {'sale' === side ? count : amount}
      </span>
    );
  };

  return (
    <span className="split" title={`Balance: ${0 <= balance ? '+' : '−'}${rounded(Math.abs(balance))}`}>
      <span className="bar" aria-hidden="true">
        <i className="sale" style={{flexGrow: sold.euros}} />
        <i className="purchase" style={{flexGrow: bought.euros}} />
      </span>
      <span className="ends">
        {total('Sold', sold, 'sale')}
        {total('Bought', bought, 'purchase')}
      </span>
    </span>
  );
};

/**
 * The list in the chosen order, within each section: newest first (by the day it was placed; with no day, last), by
 * price in euros, or by status (newest first within one status).
 */
const sorted = (orders: Order[], sort: Sort): Order[] => {
  const newest = [...orders].sort((one, other) => (other.createdAt ?? '').localeCompare(one.createdAt ?? ''));
  if ('newest' === sort) return newest;
  if ('status' === sort) {
    const rank = (order: Order) => (order.stage ? BY_STATUS.indexOf(order.stage) : BY_STATUS.length);

    return newest.sort((one, other) => rank(one) - rank(other));
  }
  const value = (order: Order) => eurosOf(order) ?? order.price ?? 0;

  return [...orders].sort((one, other) => value(other) - value(one));
};

/** How many more rows a long section shows each time you ask. */
const MORE = 50;

/**
 * A section of orders; a compact one (finished orders) has smaller rows with grey photos. With a `limit`, only its first
 * rows are drawn, plus any order opened from its address, and the next ones as you scroll near its end.
 */
/** "2025-12" as "December 2025", or just "December" this year. */
const monthLabel = (month: string): string => {
  if (!month) return 'No date';
  const day = new Date(`${month}-01T12:00:00`);
  const thisYear = day.getFullYear() === new Date().getFullYear();

  return day.toLocaleDateString('en-GB', {month: 'long', ...(thisYear ? {} : {year: 'numeric'})});
};

const monthOf = (order: Order): string => order.createdAt?.slice(0, 7) ?? '';

/**
 * A month's heading: its name, and on the right what the section's orders of that month sold (green) and bought
 * (red) in euros, cancelled ones left out, as the title bar counts them. All of the month's orders count, drawn or not.
 */
const MonthHeading = ({month, orders}: {month: string; orders: Order[]}) => {
  const ofMonth = orders.filter(order => monthOf(order) === month);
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

const Section = ({title, hint, compact, limit, months, orders, ...selection}: SectionProps) => {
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

type SectionProps = {
  title: string;
  hint?: string;
  compact?: boolean;
  limit?: number;
  /** A label where the month changes: when the list runs newest first. */
  months?: boolean;
  orders: Order[];
} & Selection;

/** The sites menu: tick one or more sites, or none for all of them. */
const SitePicker = ({options, chosen, onChange}: SitePickerProps) => {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const outside =
        event instanceof KeyboardEvent ? 'Escape' === event.key : !box.current?.contains(event.target as Node);
      if (outside) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);

    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const label =
    0 === chosen.length ? 'All sites' : 1 === chosen.length ? SITES[chosen[0]].name : `${chosen.length} sites`;
  const toggle = (site: Site) =>
    onChange(chosen.includes(site) ? chosen.filter(entry => entry !== site) : [...chosen, site]);

  return (
    <div className="picker" ref={box}>
      <span className="sort-label">Sites</span>
      <button type="button" className="picker-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className="picker-menu" role="group" aria-label="Sites">
          <label className="picker-option">
            <input type="checkbox" checked={0 === chosen.length} onChange={() => onChange([])} />
            <span className="picker-name">All sites</span>
          </label>
          {options.map(entry => (
            <label key={entry.site} className="picker-option">
              <input type="checkbox" checked={chosen.includes(entry.site)} onChange={() => toggle(entry.site)} />
              <span className={`badge ${entry.site}`} aria-hidden="true">
                {SITES[entry.site].initial}
              </span>
              <span className="picker-name">{SITES[entry.site].name}</span>
              <span className="picker-count">{entry.count}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
};

type SitePickerProps = {options: {site: Site; count: number}[]; chosen: Site[]; onChange: (sites: Site[]) => void};

/** Why the list may be old: no connection, no key (or a wrong one), or the server failed. */
type Problem = 'offline' | 'signed-out' | 'failed' | 'unsaved' | null;

const PROBLEMS: Record<Exclude<Problem, null>, string> = {
  offline: 'No connection. These are your orders from your last visit.',
  'signed-out': 'This browser is not signed in.',
  failed: "Couldn't load your orders. These are the ones from your last visit.",
  unsaved: "Couldn't save that. Try again in a moment.",
};

type Loaded = {orders: Order[]} | {problem: Exclude<Problem, null>};

/** The server's orders (kept for the next visit), or why it could not give them. */
const fetchOrders = async (): Promise<Loaded> => {
  try {
    const response = await fetch('/api/orders', {cache: 'no-store', headers: authHeaders()});
    if (401 === response.status) return {problem: 'signed-out'};
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const fresh: Order[] = await response.json();
    await keep(KEPT, fresh);
    markLoaded();

    return {orders: fresh};
  } catch {
    return {problem: navigator.onLine ? 'failed' : 'offline'};
  }
};

/** A purchase still on its way, with a tracking number: one you can follow on 17TRACK. */
const isFollowable = (order: Order) =>
  'purchase' === order.side &&
  Boolean(order.trackingNumber) &&
  Boolean(order.stage) &&
  !['delivered', 'done', 'cancelled'].includes(order.stage ?? '');

/**
 * Has the server read the purchases you follow from 17TRACK, after starting or stopping to follow one if asked; says
 * what went wrong, in a few words, or nothing when it went fine.
 */
const refreshTracking = async (follow?: {key: string; follow: boolean}): Promise<string | undefined> => {
  try {
    const headers = new Headers(authHeaders());
    headers.set('content-type', 'application/json');
    const response = await fetch('/api/tracking', {method: 'POST', headers, body: JSON.stringify(follow ?? {})});
    const answer: {parcels?: number; updated?: number; error?: string} = await response.json();
    if (!response.ok) return answer.error ?? `Couldn't refresh the tracking (${response.status})`;

    return undefined;
  } catch {
    return navigator.onLine ? "Couldn't refresh the tracking" : 'No connection';
  }
};

/** The tracking refreshes once when the app opens, not on every tab it shows. */
let refreshedOnLoad = false;

/** IndexedDB key of the last list the server gave. */
const KEPT = 'orders';

/** Your orders: the ones kept from the last visit first, then the server's (Redis, filled by the extension). */
export function Orders({totals, side, ...selection}: OrdersProps) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  // An order opened from its address is scrolled to once the list is there.
  const linked = useRef(selection.selected);
  useEffect(() => {
    if (!orders || !linked.current) return;
    const row = document.getElementById(rowId(linked.current));
    if (!row) return;
    linked.current = undefined;
    row.scrollIntoView({block: 'center', inline: 'center'});
  }, [orders]);
  const [problem, setProblem] = useState<Problem>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshed, setRefreshed] = useState<string>();
  const refresh = async (follow?: {key: string; follow: boolean}) => {
    setRefreshing(true);
    let said = await refreshTracking(follow);
    let loaded = await fetchOrders();
    if ('orders' in loaded) setOrders(loaded.orders);
    // 17TRACK takes a few seconds to fetch a number it was just given: a parcel just followed, with no scans yet, is
    // read again a few times (reads cost nothing) until they come.
    for (const wait of follow?.follow ? FOLLOW_RETRIES : []) {
      const followed = 'orders' in loaded ? loaded.orders.find(order => order.key === follow?.key) : undefined;
      if (!followed?.followed || 0 < (followed.scans?.length ?? 0)) break;
      setRefreshed('Waiting for 17TRACK…');
      await new Promise(resolve => setTimeout(resolve, wait));
      said = await refreshTracking();
      loaded = await fetchOrders();
      if ('orders' in loaded) setOrders(loaded.orders);
    }
    setRefreshed(said);
    setRefreshing(false);
  };
  const [sort, setSort] = useState<Sort>(savedSort);
  const [sites, setSites] = useState<Site[]>([]);

  // Coming back: the orders again. A pull, or coming back after a long while: the purchases followed on 17TRACK too.
  useRefresh(async reason => {
    if ('back' !== reason && orders?.some(order => order.followed && isFollowable(order))) return refresh();
    const loaded = await fetchOrders();
    if ('problem' in loaded) return setProblem(loaded.problem);
    setOrders(loaded.orders);
    setProblem(null);
  });

  useEffect(() => {
    let current = true;
    const load = async () => {
      const kept = await cached<Order[]>(KEPT);
      if (current && kept) setOrders(kept);
      const loaded = await fetchOrders();
      if (!current) return;
      if ('problem' in loaded) {
        setProblem(loaded.problem);
        setOrders(kept ?? []);
        return;
      }
      setOrders(loaded.orders);
      setProblem(null);
      if (!refreshedOnLoad && loaded.orders.some(order => order.followed && isFollowable(order))) {
        refreshedOnLoad = true;
        void refresh();
      }
    };
    void load();

    return () => {
      current = false;
    };
  }, []);

  const unmark = async (keys: string[]) => {
    try {
      const headers = new Headers(authHeaders());
      headers.set('content-type', 'application/json');
      const response = await fetch('/api/ads', {method: 'POST', headers, body: JSON.stringify({keys, sold: false})});
      if (401 === response.status) return setProblem('signed-out');
      if (!response.ok) throw new Error(`Status ${response.status}`);
      const left = (orders ?? []).filter(order => !order.adKeys?.some(key => keys.includes(key)));
      await keep(KEPT, left);
      setOrders(left);
      setProblem(null);
    } catch {
      setProblem(navigator.onLine ? 'unsaved' : 'offline');
    }
  };

  if (null === orders) return null;
  const notice = problem && (
    <p className={`notice ${problem}`}>
      {PROBLEMS[problem]}
      {'signed-out' === problem && (
        <>
          {' '}
          <a href="/setup">Paste your Colisée key in Setup</a>
        </>
      )}
    </p>
  );
  if (0 === orders.length) {
    return (
      <>
        {notice}
        <div className="empty">
          <h2>No orders yet</h2>
          <p>
            Your Vinted, Leboncoin and eBay sales and purchases show here, with where each parcel is. Open your orders
            on the sites with the Colisée extension on.
          </p>
        </div>
      </>
    );
  }

  // The sites with orders on this tab (on Sales, only the sites you sell on), most orders first. A site ticked on
  // another tab that has nothing here does not count.
  const onTab = orders.filter(order => 'all' === side || order.side === side);
  const sitesHere = (Object.keys(SITES) as Site[])
    .map(entry => ({site: entry, count: onTab.filter(order => order.site === entry).length}))
    .filter(entry => 0 < entry.count)
    .sort((one, other) => other.count - one.count);
  const chosen = sites.filter(site => sitesHere.some(entry => entry.site === site));
  const shown = sorted(
    onTab.filter(order => 0 === chosen.length || chosen.includes(order.site)),
    sort,
  );

  return (
    <>
      {notice}
      {totals && createPortal(<Totals orders={orders} />, totals)}
      <div className="toolbar">
        <div className="pickers">
          <SitePicker options={sitesHere} chosen={chosen} onChange={setSites} />
          <label className="sort">
            <span className="sort-label">Sort</span>
            <select
              value={sort}
              onChange={event => {
                const next = event.target.value as Sort;
                setSort(next);
                try {
                  localStorage.setItem(SORT_KEY, next);
                } catch {
                  // Not kept: the next visit sorts by newest.
                }
              }}
            >
              {SORTS.map(entry => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {/* The lists come again by themselves (opening, coming back, a pull); this asks for them now. */}
        <button
          type="button"
          className="reload"
          onClick={() => void refreshNow()}
          disabled={refreshing}
          title="Refresh the orders and the tracking"
          aria-label="Refresh"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5" />
          </svg>
        </button>
        {refreshed && 'signed-out' !== problem && <span className="refreshed">{refreshed}</span>}
      </div>
      <Section
        title="Open"
        months={'newest' === sort}
        orders={shown.filter(order => order.stage && OPEN.includes(order.stage))}
        {...selection}
        onUnmark={unmark}
        onFollow={(key, follow) => void refresh({key, follow})}
      />
      <Section
        title="Not opened yet"
        hint="Vinted only lists these in your inbox. Open each one on Vinted to read where it is."
        months={'newest' === sort}
        orders={shown.filter(order => !order.stage)}
        {...selection}
        onUnmark={unmark}
        onFollow={(key, follow) => void refresh({key, follow})}
      />
      <Section
        title="Finished"
        compact
        limit={20}
        months={'newest' === sort}
        orders={shown.filter(order => 'done' === order.stage || 'cancelled' === order.stage)}
        {...selection}
        onUnmark={unmark}
        onFollow={(key, follow) => void refresh({key, follow})}
      />
    </>
  );
}
