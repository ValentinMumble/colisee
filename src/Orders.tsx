import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {Ad} from '../api/_lib/ads.ts';
import {trackingOf} from '../api/_lib/numbers.ts';
import type {Order, Site} from '../api/_lib/orders.ts';
import {answerOf, KEPT, KEPT_ADS, postJson, type Answer} from './api.ts';
import {Board, StageList, useWide} from './Board.tsx';
import {keep} from './cache.ts';
import {refreshTracking, setAds, setOrders, setProblem, statsOf, takeOrders, useData} from './data.ts';
import {Codes} from './Codes.tsx';
import {matches} from './items.ts';
import {InPersonForm, type InPerson} from './InPersonForm.tsx';
import {ProblemNotice, SiteNotices, staleSites, StillOnSale} from './Notices.tsx';
import type {GivenNumber, GivenReturn} from './NumberForm.tsx';
import {isUnderWay, ORDER_SORTS, rowId, sorted, type Filter} from './order.ts';
import {refreshNow} from './refresh.ts';
import type {Actions} from './Row.tsx';
import {Section} from './Section.tsx';
import {SITES} from './sites.ts';
import {useSavedSort} from './sort.ts';
import {ReadTimes, SitePicker, SortMenu} from './Toolbar.tsx';
import {useTuckedToolbar} from './tuck.ts';
import './orders.css';
import './totals.css';
import './toolbar.css';
import './board.css';
import './row.css';

type OrdersProps = {
  side: Filter;
  /** The open order, from the address. */
  selected?: string;
  onSelect: (order: string | null) => void;
  /** Goes to an order from its code, whichever tab lists it. */
  onOpen: (order: string) => void;
};

/** Your orders, from the store every tab shares (kept from the last visit, then the server's, filled by the extension). */
export function Orders({side, selected, onSelect, onOpen}: OrdersProps) {
  const {orders, status, problem, tracking, ads} = useData();
  const wide = useWide();
  const [query, setQuery] = useState('');
  // An order opened from its address, or from its code, is scrolled to once the list is there.
  const linked = useRef(selected);
  useEffect(() => {
    if (!orders || !linked.current) return;
    const row = document.getElementById(rowId(linked.current));
    if (!row) return;
    linked.current = undefined;
    row.scrollIntoView({block: 'center', inline: 'center'});
  }, [orders, selected, side]);
  const openFromCode = (order: string) => {
    linked.current = order;
    onOpen(order);
  };
  // On a phone the list opens just past the sites, sort and search: a little scroll up shows them.
  const toolbar = useRef<HTMLDivElement>(null);
  useTuckedToolbar(toolbar, side, Boolean(linked.current));
  const [sort, setSort] = useSavedSort('colisee.sort', ORDER_SORTS);
  const [sites, setSites] = useState<Site[]>([]);
  const [adding, setAdding] = useState(false);
  // Each tab adds its own kind: a form left open on Sales does not stay for Purchases.
  useEffect(() => setAdding(false), [side]);

  // An order sold in person (from Ads) taken back: it leaves the list, and the ads come as the server now has them.
  const unmark = async (keys: string[]) => {
    const saved = await postJson<Ad[]>('/api/ads', {keys, sold: false});
    if ('problem' in saved) return setProblem(saved.problem);
    const left = (orders ?? []).filter(order => !order.adKeys?.some(key => keys.includes(key)));
    await keep(KEPT, {...status, orders: left});
    await keep(KEPT_ADS, saved.value);
    setOrders(left);
    setAds(saved.value);
    setProblem(null);
  };

  // What you send of your orders; the server answers with the list anew. Says whether it was saved.
  const send = async (body: object): Promise<boolean> => {
    const saved = await postJson<Order[] | Answer>('/api/orders', body);
    if ('problem' in saved) {
      setProblem(saved.problem);

      return false;
    }
    const fresh = answerOf(saved.value);
    await keep(KEPT, fresh);
    takeOrders(fresh);
    setProblem(null);

    return true;
  };

  // What you say of an order shows at once, then is saved; put back if the server could not save it.
  const say = async (key: string, shown: (order: Order) => Order, said: object) => {
    const before = orders ?? [];
    setOrders(before.map(order => (order.key === key ? shown(order) : order)));
    if (!(await send({key, ...said}))) setOrders(before);
  };

  // Made in person: added by you, so yours to remove (the others would come back with their site's next read).
  const add = (entry: InPerson) => send({add: entry});
  const remove = async (key: string) => {
    if (await send({key, remove: true})) onSelect(null);
  };

  const ignore = (key: string, ignored: boolean) => say(key, order => ({...order, ignored}), {ignore: ignored});

  // A card marked done closes, as it leaves the open orders for Finished.
  const markDone = (key: string, done: boolean) => {
    if (done) onSelect(null);

    return say(
      key,
      order =>
        done
          ? {...order, stage: 'done', markedDone: order.stage}
          : {...order, stage: order.markedDone ?? order.stage, markedDone: undefined},
      {done},
    );
  };

  // A purchase given a number is on its way.
  const giveNumber = (key: string, given: GivenNumber | null) =>
    say(
      key,
      order =>
        given
          ? {
              ...order,
              carrier: undefined,
              trackingUrl: undefined,
              ...trackingOf(given.typed, given.carrier, given.postcode),
              numberByYou: order.numberByYou ?? {},
              stage: 'purchase' === order.side && 'paid' === order.stage ? 'shipped' : order.stage,
            }
          : {...order, trackingNumber: undefined, carrier: undefined, trackingUrl: undefined, numberByYou: undefined},
      given ? {number: given.text, carrier: given.carrier, postcode: given.postcode} : {number: null},
    );

  // Sent back: open again until it is refunded, with the return parcel's Track link if you gave its number.
  const sendBack = (key: string, sent: GivenReturn | null) => {
    const given = sent?.given;

    return say(
      key,
      order =>
        sent
          ? {
              ...order,
              returned: {
                at: order.returned?.at ?? new Date().toISOString(),
                ...(given ? trackingOf(given.typed, given.carrier, given.postcode) : {}),
              },
            }
          : {...order, returned: undefined},
      sent
        ? {returned: true, ...(given ? {number: given.text, carrier: given.carrier, postcode: given.postcode} : {})}
        : {returned: false},
    );
  };

  // The rows' actions: one object for every draw (so opening a row redraws only that row and the one it closes), which
  // calls what this draw made.
  const latest = useRef({onSelect, unmark, ignore, markDone, giveNumber, sendBack, remove});
  useLayoutEffect(() => {
    latest.current = {onSelect, unmark, ignore, markDone, giveNumber, sendBack, remove};
  });
  const actions = useMemo<Actions>(
    () => ({
      onSelect: key => latest.current.onSelect(key),
      onUnmark: keys => void latest.current.unmark(keys),
      onFollow: (key, follow) => void refreshTracking({key, follow}),
      onIgnore: (key, ignored) => void latest.current.ignore(key, ignored),
      onDone: (key, done) => void latest.current.markDone(key, done),
      onNumber: (key, given) => void latest.current.giveNumber(key, given),
      onReturn: (key, sent) => void latest.current.sendBack(key, sent),
      onRemove: key => void latest.current.remove(key),
    }),
    [],
  );

  // The orders you left out stay in their list (their price in grey) but count nowhere: not in the totals, the month
  // sums, flips or the notices.
  const counted = useMemo(() => (orders ?? []).filter(order => !order.ignored), [orders]);
  // The sales paired with purchases, worked out once for each list (data.ts); the pairs Colisée is unsure of wait in
  // Stats for your answer (a tag under the totals), so the rows show only the sure ones.
  const flips = useMemo(
    () => new Map([...(orders ? statsOf(orders).pairs : [])].filter(([, flip]) => flip.sure)),
    [orders],
  );
  // The sites with orders on this tab (on Sales, only the sites you sell on), most orders first. A site ticked on
  // another tab that has nothing here does not count.
  const onTab = useMemo(() => (orders ?? []).filter(order => 'all' === side || order.side === side), [orders, side]);
  const sitesHere = useMemo(
    () =>
      (Object.keys(SITES) as Site[])
        .map(entry => ({
          site: entry,
          count: onTab.filter(order => order.site === entry).length,
          readAt: status.readAt[entry],
        }))
        .filter(entry => 0 < entry.count)
        .sort((one, other) => other.count - one.count),
    [onTab, status],
  );
  const chosen = useMemo(() => sites.filter(site => sitesHere.some(entry => entry.site === site)), [sites, sitesHere]);
  // The lists, worked out again only when the orders, the tab, the sites, the search or the sort change: not when a
  // row opens.
  const lists = useMemo(() => {
    const shown = sorted(
      onTab.filter(order => (0 === chosen.length || chosen.includes(order.site)) && matches(order, query)),
      sort,
    );

    return {
      shown,
      open: shown.filter(isUnderWay),
      unopened: shown.filter(order => !order.stage),
      finished: shown.filter(order => ('done' === order.stage || 'cancelled' === order.stage) && !isUnderWay(order)),
    };
  }, [onTab, chosen, query, sort]);

  if (null === orders) return null;
  const notice = <ProblemNotice problem={problem} what="orders" />;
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

  return (
    <>
      <div className="toolbar" ref={toolbar}>
        <div className="pickers">
          <SitePicker options={sitesHere} chosen={chosen} onChange={setSites} />
          <SortMenu sorts={ORDER_SORTS} sort={sort} onChange={setSort} />
        </div>
        <input
          className="search"
          type="search"
          placeholder="Search"
          aria-label="Search by title, person or tracking number"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        {'all' !== side && (
          <button
            type="button"
            className="add-in-person"
            aria-expanded={adding}
            onClick={() => setAdding(!adding)}
            title={'sale' === side ? 'Add a sale made in person' : 'Add a purchase made in person'}
          >
            + In person
          </button>
        )}
        {/* The lists come again by themselves (opening, coming back, a pull); this asks for them now. */}
        <button
          type="button"
          className="reload"
          onClick={() => void refreshNow()}
          disabled={tracking.busy}
          title="Refresh the orders and the tracking"
          aria-label="Refresh"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5" />
          </svg>
        </button>
        {tracking.said && 'signed-out' !== problem && <span className="refreshed">{tracking.said}</span>}
        <ReadTimes readAt={status.readAt} old={staleSites(counted, status.readAt)} />
      </div>
      <Codes onOpen={openFromCode} />
      {adding && 'all' !== side && <InPersonForm side={side} onSave={add} onClose={() => setAdding(false)} />}
      {notice}
      <SiteNotices status={status} />
      {'purchase' !== side && <StillOnSale ads={ads ?? []} />}
      {query && 0 === lists.shown.length && <p className="no-match">Nothing matches "{query}".</p>}
      {/* The open orders by stage: on a wide screen a board, one lane per stage; on a phone, one list. */}
      {wide ? (
        <Board
          side={side}
          orders={[...lists.unopened, ...lists.open]}
          selected={selected}
          flips={flips}
          actions={actions}
        />
      ) : (
        <StageList
          side={side}
          orders={[...lists.unopened, ...lists.open]}
          selected={selected}
          flips={flips}
          actions={actions}
        />
      )}
      <Section
        // Drawn afresh on each tab: a list scrolled to 500 rows on All does not draw 500 at once on Purchases.
        key={side}
        title="Finished"
        compact
        limit={20}
        months={'newest' === sort}
        orders={lists.finished}
        selected={selected}
        flips={flips}
        actions={actions}
      />
    </>
  );
}
