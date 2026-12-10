import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import type {Ad} from '../api/_lib/ads.ts';
import type {Site} from '../api/_lib/orders.ts';
import {cached, keep} from './cache.ts';
import {isOpen, isSoldStillUp, itemsOf, type Item} from './items.ts';
import {authHeaders} from './owner.ts';
import {Amount, Away, day, outside, SitePicker, SITES} from './Orders.tsx';
import {markLoaded, useRefresh} from './refresh.ts';
import {useTuckedToolbar} from './tuck.ts';

/** IndexedDB key of the last list of ads the server gave. */
const KEPT = 'ads';

type Problem = 'offline' | 'signed-out' | 'failed' | 'unsaved' | null;

type Sort = 'newest' | 'price' | 'views' | 'favourites';

/** Newest: as the server lists them (by the day each was listed). The others: the most first, ties newest first. */
const SORTS: {id: Sort; label: string}[] = [
  {id: 'newest', label: 'Newest'},
  {id: 'price', label: 'Price'},
  {id: 'views', label: 'Views'},
  {id: 'favourites', label: 'Favourites'},
];

const SORT_KEY = 'colisee.adsSort';

const savedSort = (): Sort => {
  try {
    const saved = localStorage.getItem(SORT_KEY);

    return SORTS.some(entry => entry.id === saved) ? (saved as Sort) : 'newest';
  } catch {
    return 'newest';
  }
};

const PROBLEMS: Record<Exclude<Problem, null>, string> = {
  offline: 'No connection. These are your ads from your last visit.',
  'signed-out': 'This browser is not signed in.',
  failed: "Couldn't load your ads. These are the ones from your last visit.",
  unsaved: "Couldn't save that. Try again in a moment.",
};

const counted = (count: number | undefined, word: string) =>
  undefined === count ? null : `${count} ${word}${1 === count ? '' : 's'}`;

/** Closed with no sale on a site or in person: deleted, paused or expired. A sold item shows under Sales instead. */
const isUnsold = (item: Item) => !isOpen(item) && !item.ads.some(ad => ad.sold);
/** On sale, and sold nowhere yet. */
const isOnSale = (item: Item) => isOpen(item) && !isSoldStillUp(item);

/** What it asks: the lowest price among the ads on sale (or among all, once none is). */
const priceOf = (item: Item): number | undefined => {
  const listed = item.ads.filter(ad => ad.open);
  const prices = (0 < listed.length ? listed : item.ads).flatMap(ad => (undefined === ad.price ? [] : [ad.price]));

  return 0 < prices.length ? Math.min(...prices) : undefined;
};

const sum = (item: Item, field: 'views' | 'favourites' | 'messages') => {
  const values = item.ads.flatMap(ad => (undefined === ad[field] ? [] : [ad[field]]));

  return 0 < values.length ? values.reduce((total, value) => total + value, 0) : undefined;
};

const numbersOf = (views?: number, favourites?: number, messages?: number) =>
  [counted(views, 'view'), counted(favourites, 'favourite'), counted(messages, 'message')].filter(Boolean).join(' · ');

/** Where the item stands: on sale, sold (and, in orange, still on sale on the other site: take that ad down), closed. */
const stateOf = (item: Item): {label: string; state: string} => {
  const sold = item.ads.find(ad => ad.sold);
  const open = item.ads.filter(ad => ad.open);
  if (sold && 0 < open.length) {
    return {
      label: `Sold on ${SITES[sold.site].name}, take it down on ${open.map(ad => SITES[ad.site].name).join(' and ')}`,
      state: 'sold-open',
    };
  }
  if (0 < open.length) return {label: 'On sale', state: 'open'};

  const label = sold?.soldInPerson
    ? 'Sold in person'
    : sold
      ? 'Sold'
      : item.ads.every(ad => ad.deleted)
        ? 'Deleted'
        : 'Not shown';

  return {label, state: 'closed'};
};

/**
 * One item: its photo with each site's disc, its title and price, where it is listed, and its views and favourites on
 * all sites together. It opens onto each site's ad: its price, its numbers and a link to it.
 */
const ItemRow = ({item, onMark}: {item: Item; onMark: Mark}) => {
  const [first] = item.ads;
  const title = (item.ads.find(ad => ad.open) ?? first).title;
  const photo = item.ads.find(ad => ad.photo)?.photo;
  const price = priceOf(item);
  const prices = new Set(item.ads.filter(ad => ad.open).map(ad => ad.price));
  const listed = item.ads.flatMap(ad => (ad.listedAt ? [ad.listedAt] : [])).sort()[0];
  const messaged = item.ads
    .flatMap(ad => (ad.messagedAt ? [ad.messagedAt] : []))
    .sort()
    .at(-1);
  const {label, state} = stateOf(item);
  // A closed item that no sale accounts for: you can say you sold it face to face (it then moves to Sales).
  const markable = isUnsold(item);
  const numbers = numbersOf(sum(item, 'views'), sum(item, 'favourites'), sum(item, 'messages'));

  return (
    <details className="order ad" data-state={state}>
      <summary>
        <span className="thumb">
          {photo ? (
            <img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" />
          ) : (
            <span className="no-photo" />
          )}
          {item.ads.map((ad, index) => (
            <span
              key={ad.site}
              className={`badge ${ad.site}${index < item.ads.length - 1 ? ' second' : ''}`}
              aria-hidden="true"
            >
              {SITES[ad.site].initial}
            </span>
          ))}
        </span>
        <span className="body">
          <span className="head">
            <span className="title">{title}</span>
            {undefined !== price && (
              <span className="price">
                <Amount cents={price} />
                {1 < prices.size && <small>not the same on each site</small>}
              </span>
            )}
          </span>
          <span className="who">
            {item.ads.map(ad => (
              <span key={ad.site} className="site">
                {SITES[ad.site].name}
              </span>
            ))}
            {listed ? `Listed ${day(listed, true)}` : messaged && `Last message ${day(messaged, true)}`}
          </span>
          <span className="state">
            <span className="stage">{label}</span>
            {numbers && <span className="note">{numbers}</span>}
          </span>
        </span>
      </summary>
      <ol className="timeline">
        {item.ads.map(ad => (
          <li key={ad.key}>
            <span>
              {SITES[ad.site].name}
              {undefined !== ad.price && (
                <>
                  , <Amount cents={ad.price} />
                </>
              )}
              {ad.open
                ? ''
                : ad.soldInPerson
                  ? ', sold in person'
                  : ad.sold
                    ? ', sold'
                    : ad.deleted
                      ? ', deleted'
                      : ', not shown'}
            </span>
            {numbersOf(ad.views, ad.favourites, ad.messages) && (
              <span className="detail">{numbersOf(ad.views, ad.favourites, ad.messages)}</span>
            )}
          </li>
        ))}
      </ol>
      {(item.ads.some(ad => ad.url) || markable) && (
        <p className="links">
          {markable && (
            <button
              type="button"
              onClick={() =>
                onMark(
                  item.ads.map(ad => ad.key),
                  true,
                )
              }
            >
              Sold in person
            </button>
          )}
          {item.ads.flatMap(ad =>
            ad.url
              ? [
                  <a key={ad.key} href={ad.url} {...outside}>
                    Open on {SITES[ad.site].name}
                    <Away />
                  </a>,
                ]
              : [],
          )}
        </p>
      )}
    </details>
  );
};

/** Marks an item's ads sold in person, or takes the mark back. */
type Mark = (keys: string[], sold: boolean) => void;

const Section = ({title, items, onMark}: {title: string; items: Item[]; onMark: Mark}) =>
  0 === items.length ? null : (
    <section className="section">
      <h2>
        {title} <span className="count">{items.length}</span>
      </h2>
      <div className="orders">
        {items.map(item => (
          <ItemRow key={item.key} item={item} onMark={onMark} />
        ))}
      </div>
    </section>
  );

/** In the title bar: what your items on sale ask for in all (an item on both sites counts once), and how many. */
const Totals = ({items}: {items: Item[]}) => {
  const open = items.filter(isOnSale);
  const asked = open.reduce((total, item) => total + (priceOf(item) ?? 0), 0);
  const ads = open.reduce((total, item) => total + item.ads.filter(ad => ad.open).length, 0);

  // Laid out like the orders' totals (orders.css), with no bar: the amount in bold, how many beside it in grey.
  return (
    <span className="split" title={`What your items on sale ask for in all, on ${ads} ads`}>
      <span className="ends asking">
        <span>
          <b>
            <Amount cents={asked} whole />
          </b>{' '}
          <span className="count">
            {open.length} {1 === open.length ? 'item' : 'items'} on sale
          </span>
        </span>
      </span>
    </span>
  );
};

/** The server's ads (kept for the next visit), or why it could not give them. */
const fetchAds = async (): Promise<{ads: Ad[]} | {problem: Exclude<Problem, null>}> => {
  try {
    const response = await fetch('/api/ads', {cache: 'no-store', headers: authHeaders()});
    if (401 === response.status) return {problem: 'signed-out'};
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const fresh: Ad[] = await response.json();
    await keep(KEPT, fresh);
    markLoaded();

    return {ads: fresh};
  } catch {
    return {problem: navigator.onLine ? 'failed' : 'offline'};
  }
};

/** Your own ads (Leboncoin's "Mes annonces", your Vinted profile), as the extension last read them: on sale first. */
export function Ads({totals}: {totals: HTMLElement | null}) {
  const [ads, setAds] = useState<Ad[] | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [sort, setSort] = useState<Sort>(savedSort);
  const [sites, setSites] = useState<Site[]>([]);
  // On a phone the list opens just past the sort menu: a little scroll up shows it.
  const toolbar = useRef<HTMLDivElement>(null);
  useTuckedToolbar(toolbar, 'ads', false);

  useEffect(() => {
    let current = true;
    const load = async () => {
      const kept = await cached<Ad[]>(KEPT);
      if (current && kept) setAds(kept);
      const loaded = await fetchAds();
      if (!current) return;
      if ('problem' in loaded) {
        setProblem(loaded.problem);
        setAds(kept ?? []);
        return;
      }
      setAds(loaded.ads);
      setProblem(null);
    };
    void load();

    return () => {
      current = false;
    };
  }, []);

  // A pull, or coming back to Colisée: the ads again.
  useRefresh(async () => {
    const loaded = await fetchAds();
    if ('problem' in loaded) return setProblem(loaded.problem);
    setAds(loaded.ads);
    setProblem(null);
  });

  const mark: Mark = async (keys, sold) => {
    try {
      const headers = new Headers(authHeaders());
      headers.set('content-type', 'application/json');
      const response = await fetch('/api/ads', {method: 'POST', headers, body: JSON.stringify({keys, sold})});
      if (401 === response.status) return setProblem('signed-out');
      if (!response.ok) throw new Error(`Status ${response.status}`);
      const fresh: Ad[] = await response.json();
      await keep(KEPT, fresh);
      setAds(fresh);
      setProblem(null);
    } catch {
      setProblem(navigator.onLine ? 'unsaved' : 'offline');
    }
  };

  if (null === ads) return null;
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
  if (0 === ads.length) {
    return (
      <>
        {notice}
        <div className="empty">
          <h2>No ads yet</h2>
          <p>
            Your ads show here: open "Mes annonces" on Leboncoin and your profile on Vinted with the Colisée extension
            on.
          </p>
        </div>
      </>
    );
  }

  const items = itemsOf(ads);
  const value = (item: Item): number =>
    ('price' === sort ? priceOf(item) : 'newest' === sort ? 0 : sum(item, sort)) ?? -1;
  // The sites you have ads on, most items first; ticked ones keep the items with an ad there (none ticked: all).
  const sitesHere = (Object.keys(SITES) as Site[])
    .map(site => ({site, count: items.filter(item => item.ads.some(ad => ad.site === site)).length}))
    .filter(entry => 0 < entry.count)
    .sort((one, other) => other.count - one.count);
  const chosen = sites.filter(site => sitesHere.some(entry => entry.site === site));
  const onSites = 0 === chosen.length ? items : items.filter(item => item.ads.some(ad => chosen.includes(ad.site)));
  const shown = 'newest' === sort ? onSites : [...onSites].sort((one, other) => value(other) - value(one));

  return (
    <>
      {totals && createPortal(<Totals items={items} />, totals)}
      <div className="toolbar" ref={toolbar}>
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
      </div>
      {notice}
      <Section title="Sold, still on sale elsewhere" items={shown.filter(isSoldStillUp)} onMark={mark} />
      <Section title="On sale" items={shown.filter(isOnSale)} onMark={mark} />
      <Section title="Closed, not sold" items={shown.filter(isUnsold)} onMark={mark} />
    </>
  );
}
