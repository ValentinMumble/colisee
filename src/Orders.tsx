import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import type {Ad} from '../api/_lib/ads.ts';
import type {Order, ReadStatus, Site} from '../api/_lib/orders.ts';
import {
  answerOf,
  fetchAds,
  fetchOrders,
  KEPT,
  KEPT_ADS,
  postJson,
  refreshTracking,
  type Answer,
  type Problem,
} from './api.ts';
import {Board, useWide} from './Board.tsx';
import {cached, keep, remembered} from './cache.ts';
import {duesOf, flipsOf, matches} from './items.ts';
import {ProblemNotice, SiteNotices, StillOnSale, ToDo} from './Notices.tsx';
import {eurosOf, isFollowable, OPEN, ORDER_SORTS, rowId, sorted, stepsOf, type Filter} from './order.ts';
import {refreshNow, useRefresh} from './refresh.ts';
import {keepIfSame, reuseOrders} from './reuse.ts';
import type {Actions} from './Row.tsx';
import {Section} from './Section.tsx';
import {SITES} from './sites.ts';
import {useSavedSort} from './sort.ts';
import {ReadTimes, SitePicker, SortMenu} from './Toolbar.tsx';
import {Totals} from './Totals.tsx';
import {useTuckedToolbar} from './tuck.ts';
import './orders.css';

/** After a follow, how long to wait before each new read while 17TRACK has nothing yet (about 40 s in all). */
const FOLLOW_RETRIES = [3000, 6000, 10000, 20000];

/** The tracking refreshes once when the app opens, not on every tab it shows. */
let refreshedOnLoad = false;

type OrdersProps = {
  /** Where the totals go: the title bar's slot, which App gives (null until it is drawn). */
  totals: HTMLElement | null;
  side: Filter;
  /** The open order, from the address. */
  selected?: string;
  onSelect: (order: string | null) => void;
};

/** Your orders: the ones kept from the last visit first, then the server's (Redis, filled by the extension). */
export function Orders({totals, side, selected, onSelect}: OrdersProps) {
  // The list in memory from another tab first, so switching here draws at once.
  const [orders, setOrders] = useState<Order[] | null>(() => {
    const kept = remembered<Order[] | Answer>(KEPT);

    return kept ? answerOf(kept).orders : null;
  });
  const wide = useWide();
  const [status, setStatus] = useState<ReadStatus>(() => {
    const kept = remembered<Order[] | Answer>(KEPT);
    const answer = kept ? answerOf(kept) : undefined;

    return {readAt: answer?.readAt ?? {}, missed: answer?.missed ?? {}};
  });
  // What the server says again (coming back, a pull) keeps the objects on screen: nothing it did not change redraws.
  const take = (answer: Answer) => {
    setOrders(previous => reuseOrders(previous, answer.orders));
    setStatus(previous => keepIfSame(previous, {readAt: answer.readAt ?? {}, missed: answer.missed ?? {}}));
  };
  const [ads, setAds] = useState<Ad[]>(() => remembered<Ad[]>(KEPT_ADS) ?? []);
  const takeAds = (next: Ad[]) => setAds(previous => keepIfSame(previous, next));
  const [query, setQuery] = useState('');
  // An order opened from its address is scrolled to once the list is there.
  const linked = useRef(selected);
  useEffect(() => {
    if (!orders || !linked.current) return;
    const row = document.getElementById(rowId(linked.current));
    if (!row) return;
    linked.current = undefined;
    row.scrollIntoView({block: 'center', inline: 'center'});
  }, [orders]);
  // On a phone the list opens just past the sites, sort and search: a little scroll up shows them.
  const toolbar = useRef<HTMLDivElement>(null);
  useTuckedToolbar(toolbar, side, Boolean(linked.current));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshed, setRefreshed] = useState<string>();
  const refresh = async (follow?: {key: string; follow: boolean}) => {
    setRefreshing(true);
    let said = await refreshTracking(follow);
    let loaded = await fetchOrders();
    if ('orders' in loaded) take(loaded);
    // 17TRACK takes a few seconds to fetch a number it was just given: a parcel just followed, with no scans yet, is
    // read again a few times (reads cost nothing) until they come.
    for (const wait of follow?.follow ? FOLLOW_RETRIES : []) {
      const followed = 'orders' in loaded ? loaded.orders.find(order => order.key === follow?.key) : undefined;
      if (!followed?.followed || 0 < (followed.scans?.length ?? 0)) break;
      setRefreshed('Waiting for 17TRACK…');
      await new Promise(resolve => setTimeout(resolve, wait));
      said = await refreshTracking();
      loaded = await fetchOrders();
      if ('orders' in loaded) take(loaded);
    }
    setRefreshed(said);
    setRefreshing(false);
  };
  const [sort, setSort] = useSavedSort('colisee.sort', ORDER_SORTS);
  const [sites, setSites] = useState<Site[]>([]);

  // Coming back: the orders again. A pull, or coming back after a long while: the purchases followed on 17TRACK too.
  useRefresh(async reason => {
    const tracked = 'back' !== reason && orders?.some(order => order.followed && isFollowable(order));
    if (tracked) {
      setRefreshing(true);
      setRefreshed(await refreshTracking());
    }
    const loaded = await fetchOrders();
    if (tracked) setRefreshing(false);
    if ('problem' in loaded) return setProblem(loaded.problem);
    take(loaded);
    setProblem(null);
    const loadedAds = await fetchAds();
    if ('ads' in loadedAds) takeAds(loadedAds.ads);
  });

  useEffect(() => {
    let current = true;
    const load = async () => {
      const kept = await cached<Order[] | Answer>(KEPT);
      if (current && kept) take(answerOf(kept));
      const keptAds = await cached<Ad[]>(KEPT_ADS);
      if (current && keptAds) takeAds(keptAds);
      const loaded = await fetchOrders();
      if (!current) return;
      if ('problem' in loaded) {
        setProblem(loaded.problem);
        take(kept ? answerOf(kept) : {orders: []});
        return;
      }
      take(loaded);
      setProblem(null);
      const freshAds = await fetchAds();
      if (current && 'ads' in freshAds) takeAds(freshAds.ads);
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
    const saved = await postJson<Ad[]>('/api/ads', {keys, sold: false});
    if ('problem' in saved) return setProblem(saved.problem);
    const left = (orders ?? []).filter(order => !order.adKeys?.some(key => keys.includes(key)));
    await keep(KEPT, {...status, orders: left});
    setOrders(left);
    setProblem(null);
  };

  // Left out at once, then saved; put back if the server could not save it.
  const ignore = async (key: string, ignored: boolean) => {
    const before = orders ?? [];
    setOrders(before.map(order => (order.key === key ? {...order, ignored} : order)));
    const saved = await postJson<Order[] | Answer>('/api/orders', {key, ignore: ignored});
    if ('problem' in saved) {
      setOrders(before);
      return setProblem(saved.problem);
    }
    const fresh = answerOf(saved.value);
    await keep(KEPT, fresh);
    take(fresh);
    setProblem(null);
  };

  // The rows' actions: one object for every draw (so opening a row redraws only that row and the one it closes), which
  // calls what this draw made.
  const latest = useRef({onSelect, unmark, refresh, ignore});
  useLayoutEffect(() => {
    latest.current = {onSelect, unmark, refresh, ignore};
  });
  const actions = useMemo<Actions>(
    () => ({
      onSelect: key => latest.current.onSelect(key),
      onUnmark: keys => void latest.current.unmark(keys),
      onFollow: (key, follow) => void latest.current.refresh({key, follow}),
      onIgnore: (key, ignored) => void latest.current.ignore(key, ignored),
    }),
    [],
  );
  const openOrder = useMemo(
    () => (key: string) => {
      latest.current.onSelect(key);
      setTimeout(() => document.getElementById(rowId(key))?.scrollIntoView({block: 'center', behavior: 'smooth'}), 50);
    },
    [],
  );

  // The orders you left out stay in their list (their price in grey) but count nowhere: not in the totals, the month
  // sums, flips, To do or the notices.
  const counted = useMemo(() => (orders ?? []).filter(order => !order.ignored), [orders]);
  // Pairing sales with purchases reads every title against hundreds of others: done again only when the orders change,
  // not each time a row opens. The pairs Colisée is unsure of wait in Stats for your answer (a tag under the totals).
  const paired = useMemo(() => flipsOf(counted, eurosOf), [counted]);
  const flips = useMemo(() => new Map([...paired].filter(([, flip]) => flip.sure)), [paired]);
  const toCheck = useMemo(() => new Set([...paired.values()].filter(flip => !flip.sure)).size, [paired]);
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
      dues: duesOf(
        shown.filter(order => !order.ignored),
        stepsOf,
      ),
      open: shown.filter(order => order.stage && OPEN.includes(order.stage)),
      unopened: shown.filter(order => !order.stage),
      finished: shown.filter(order => 'done' === order.stage || 'cancelled' === order.stage),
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
      {totals && createPortal(<Totals orders={counted} toCheck={toCheck} />, totals)}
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
        <ReadTimes readAt={status.readAt} />
      </div>
      {notice}
      <SiteNotices orders={counted} status={status} />
      {'purchase' !== side && <StillOnSale ads={ads} />}
      <ToDo dues={lists.dues} onOpen={openOrder} />
      {query && 0 === lists.shown.length && <p className="no-match">Nothing matches "{query}".</p>}
      {/* On a wide screen the open orders are a board, one column per stage; on a phone, lists. */}
      {wide ? (
        <Board
          side={side}
          orders={[...lists.unopened, ...lists.open]}
          selected={selected}
          flips={flips}
          actions={actions}
        />
      ) : (
        <>
          <Section
            title="Open"
            months={'newest' === sort}
            orders={lists.open}
            selected={selected}
            flips={flips}
            actions={actions}
          />
          <Section
            title="Not opened yet"
            hint="Vinted only lists these in your inbox. Open each one on Vinted to read where it is."
            months={'newest' === sort}
            orders={lists.unopened}
            selected={selected}
            flips={flips}
            actions={actions}
          />
        </>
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
