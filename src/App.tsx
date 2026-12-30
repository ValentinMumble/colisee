import {useEffect, useMemo, useState, type FormEvent, type ReactNode} from 'react';
import {Ads, AdsTotals} from './Ads.tsx';
import {forget} from './cache.ts';
import {clearData, loadData, refreshData, reloadAds, reloadOrders, statsOf, useData} from './data.ts';
import {Orders} from './Orders.tsx';
import {captureOwnerKey, ownerKey, setOwnerKey} from './owner.ts';
import {PullToRefresh} from './PullToRefresh.tsx';
import {useRefreshWhenChanged} from './changes.ts';
import {useRefresh, useRefreshWhenBack} from './refresh.ts';
import {pathOf, routeOf, type Route, type Tab} from './route.ts';
import {Stats} from './Stats.tsx';
import {Totals, WalletTotal} from './Totals.tsx';
import {scrollToTop} from './tuck.ts';
import {clearWishes} from './wishes.ts';
import {Wishlist, WishlistTotals} from './Wishlist.tsx';

captureOwnerKey();

const icon = (paths: ReactNode): ReactNode => (
  <svg
    viewBox="0 0 24 24"
    width="22"
    height="22"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {paths}
  </svg>
);

const TABS: {id: Tab; label: string; icon: ReactNode}[] = [
  {
    id: 'all',
    label: 'All',
    icon: icon(
      <>
        <path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z" />
        <path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" />
      </>,
    ),
  },
  {
    id: 'sales',
    label: 'Sales',
    icon: icon(
      <>
        <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
        <circle cx="7.5" cy="7.5" r="1.5" />
      </>,
    ),
  },
  {
    id: 'purchases',
    label: 'Purchases',
    icon: icon(
      <>
        <path d="M5.5 7.5h13l-1 13.5h-11z" />
        <path d="M9 7.5V6a3 3 0 0 1 6 0v1.5" />
      </>,
    ),
  },
  {
    id: 'ads',
    label: 'Ads',
    icon: icon(
      <>
        <path d="M4 9.5 5.5 4h13L20 9.5" />
        <path d="M4 9.5h16a2.7 2.7 0 0 1-5.3.6 2.7 2.7 0 0 1-5.4 0A2.7 2.7 0 0 1 4 9.5z" />
        <path d="M5.5 12.5V20h13v-7.5M10 20v-4.5h4V20" />
      </>,
    ),
  },
  {
    id: 'wishlist',
    label: 'Wishlist',
    icon: icon(<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />),
  },
];

/** The last of the dock's tabs you picked, opened again when Colisée opens at `/`. */
const TAB_KEY = 'colisee.tab';

const savedTab = (): Tab | null => {
  try {
    const value = localStorage.getItem(TAB_KEY);
    return TABS.find(entry => 'all' !== entry.id && entry.id === value)?.id ?? null;
  } catch {
    return null;
  }
};

const firstRoute = (): Route => {
  const saved = '/' === window.location.pathname ? savedTab() : null;
  if (!saved) return routeOf(window.location.pathname);
  window.history.replaceState(null, '', `/${saved}`);

  return {tab: saved};
};

/** Signs this browser in with the owner's key (OWNER_KEY in .env.local), or out. */
const OwnerKey = () => {
  const [signedIn, setSignedIn] = useState(Boolean(ownerKey()));
  const [value, setValue] = useState('');

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!value.trim()) return;
    setOwnerKey(value.trim());
    setValue('');
    setSignedIn(true);
    void reloadOrders();
    void reloadAds();
  };
  const signOut = async () => {
    setOwnerKey(null);
    await forget('orders');
    await forget('ads');
    await forget('wishlist');
    clearData();
    clearWishes();
    setSignedIn(false);
  };

  return signedIn ? (
    <p className="key">
      This browser is signed in.{' '}
      <button type="button" onClick={signOut}>
        Sign out
      </button>
    </p>
  ) : (
    <form className="key" onSubmit={save}>
      <label htmlFor="owner-key">Your Colisée key, to see your orders in this browser</label>
      <span>
        <input
          id="owner-key"
          type="password"
          autoComplete="off"
          value={value}
          onChange={event => setValue(event.target.value)}
        />
        <button type="submit">Sign in</button>
      </span>
    </form>
  );
};

const Setup = () => (
  <div className="setup">
    <h2>Set up Colisée</h2>
    <OwnerKey />
    <ol>
      <li>
        In Chrome, open <code>chrome://extensions</code>, switch on Developer mode, click "Load unpacked" and pick the{' '}
        <code>extension</code> folder of Colisée.
      </li>
      <li>
        Open your sales and purchases on Vinted, Leboncoin and eBay, your orders on Amazon and the other shops, and "Mes
        annonces" on Leboncoin for the Ads tab. In an open order, "Track on" opens the carrier's page for the parcel,
        which adds its scans to the order.
      </li>
      <li>
        The extension reads what those pages show and sends it to Colisée: to <code>npm run dev</code> when it runs,
        otherwise to colisee.vumble.dev with your key (paste it in the extension's popup). Its badge says "off" while
        paused and "!" when Colisée did not answer.
      </li>
      <li>
        Parcel tracking is the timeline each order shows on its site: open your orders now and then to bring it up to
        date.
      </li>
    </ol>
    <p className="note">
      Colisée only reads pages you open yourself. It never clicks, posts or buys anything on the sites.
    </p>
  </div>
);

export function App() {
  const [route, setRoute] = useState<Route>(firstRoute);
  const {tab} = route;
  // The orders and ads, loaded once for every tab; the title bar's totals come from them.
  const {orders, ads, status} = useData();
  useEffect(() => {
    void loadData();
  }, []);
  // Coming back, a pull, or the extension saving something: the lists again, for every tab at once.
  useRefresh(refreshData);
  const counted = useMemo(() => orders?.filter(order => !order.ignored), [orders]);
  const toCheck = useMemo(() => (orders ? statsOf(orders).paired.filter(flip => !flip.sure).length : 0), [orders]);
  const index = TABS.findIndex(entry => entry.id === tab);
  useRefreshWhenBack();
  useRefreshWhenChanged();

  // How wide the tabs are, for the title bar to keep just that room on their left (on a wide screen they sit in it).
  const [dock, setDock] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!dock) return;
    const measure = new ResizeObserver(() =>
      document.documentElement.style.setProperty('--dock-width', `${dock.offsetWidth}px`),
    );
    measure.observe(dock);

    return () => measure.disconnect();
  }, [dock]);

  useEffect(() => {
    const back = () => setRoute(routeOf(window.location.pathname));
    window.addEventListener('popstate', back);

    return () => window.removeEventListener('popstate', back);
  }, []);

  /** Shows a route and writes it in the address: a new history entry for a tab, in place for an order opened. */
  const go = (next: Route, inPlace = false) => {
    const path = pathOf(next);
    if (path !== window.location.pathname) {
      if (inPlace) window.history.replaceState(null, '', path);
      else window.history.pushState(null, '', path);
    }
    setRoute(next);
  };

  const choose = (next: Tab) => {
    if ('setup' !== next && 'stats' !== next) {
      try {
        localStorage.setItem(TAB_KEY, next);
      } catch {
        // Not kept: the next visit opens on All.
      }
    }
    if (next === tab) {
      if (route.order) go({tab}, true);
      scrollToTop();
    } else {
      go({tab: next});
      window.scrollTo({top: 0});
    }
  };

  const totals =
    'setup' === tab ? null : 'ads' === tab ? (
      0 < (ads?.length ?? 0) && <AdsTotals ads={ads ?? []} />
    ) : 'wishlist' === tab ? (
      <WishlistTotals />
    ) : (
      0 < (counted?.length ?? 0) && <Totals orders={counted ?? []} toCheck={toCheck} />
    );

  return (
    <div className="shell">
      <header className="topbar">
        <a
          className="home"
          href="/"
          onClick={event => {
            event.preventDefault();
            choose('all');
          }}
        >
          <h1>colisée</h1>
        </a>
        {/* Your wallets' money, each opening your balance on its site, then the totals (on Ads, what your ads ask for; on
            Wishlist, the best prices);
            a tap on these opens Stats, or scrolls it to the top. None on Setup. */}
        <div className="totals">
          {'setup' !== tab && <WalletTotal wallets={status.wallets} />}
          {totals && (
            <button type="button" className="to-stats" onClick={() => choose('stats')}>
              {totals}
              {/* On a phone, in place of the totals while the wallets' money takes their room (totals.css). */}
              <span className="stats-word">Stats</span>
            </button>
          )}
        </div>
      </header>
      <PullToRefresh />
      <main className="page">
        {'ads' === tab && <Ads onOpen={order => go({tab: 'all', order})} />}
        {'wishlist' === tab && <Wishlist onOpen={order => go({tab: 'all', order})} />}
        {('all' === tab || 'sales' === tab || 'purchases' === tab) && (
          <Orders
            side={'sales' === tab ? 'sale' : 'purchases' === tab ? 'purchase' : 'all'}
            selected={route.order}
            onSelect={order => go({tab, order: order ?? undefined}, true)}
            onOpen={order => go({tab: 'all', order})}
          />
        )}
        {'stats' === tab && <Stats onOpen={order => go({tab: 'all', order})} />}
        {'setup' === tab && <Setup />}
      </main>
      {/* Setup is not in the dock: it is at /setup, and the "not signed in" notice links to it. */}
      <nav
        ref={setDock}
        className={index < 0 ? 'dock no-tab' : 'dock'}
        aria-label="Views"
        style={{['--count' as string]: TABS.length, ['--index' as string]: index}}
      >
        <span className="dock-lens" aria-hidden="true" />
        {TABS.map(entry => (
          <button
            key={entry.id}
            type="button"
            className="dock-tab"
            aria-current={entry.id === tab ? 'page' : undefined}
            onClick={() => choose(entry.id)}
          >
            {entry.icon}
            <span>{entry.label}</span>
          </button>
        ))}
        {/* On a wide screen, Stats is a tab too, last; on a phone the totals open it. */}
        <button
          type="button"
          className="dock-tab wide-only"
          aria-current={'stats' === tab ? 'page' : undefined}
          onClick={() => choose('stats')}
        >
          <span>Stats</span>
        </button>
      </nav>
    </div>
  );
}
