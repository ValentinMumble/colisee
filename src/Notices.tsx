import {memo} from 'react';
import type {Ad} from '../api/_lib/ads.ts';
import type {Order, ReadStatus, Site} from '../api/_lib/orders.ts';
import type {Problem} from './api.ts';
import {ago, clock, day, weekday} from './format.ts';
import {isSoldStillUp, itemsOf, type Due} from './items.ts';
import {Away} from './marks.tsx';
import {OPEN} from './order.ts';
import {outside, READ_PAGE, SITES} from './sites.ts';

/** Why the list on screen may be old, or a change was not saved; with a link to Setup when the browser has no key. */
export const ProblemNotice = ({problem, what}: {problem: Problem | null; what: 'orders' | 'ads'}) => {
  if (!problem) return null;
  const text = {
    offline: `No connection. These are your ${what} from your last visit.`,
    'signed-out': 'This browser is not signed in.',
    failed: `Couldn't load your ${what}. These are the ones from your last visit.`,
    unsaved: "Couldn't save that. Try again in a moment.",
  }[problem];

  return (
    <p className={`notice ${problem}`}>
      {text}
      {'signed-out' === problem && (
        <>
          {' '}
          <a href="/setup">Paste your Colisée key in Setup</a>
        </>
      )}
    </p>
  );
};

/** A site with open orders not read for this long gets a word: the Mac may be off, or none of its pages opened. */
const STALE = 12 * 3600 * 1000;

/**
 * Colisée's word on each site: one whose order pages it could not read (the site changed them, its reader needs an
 * update), or one with open orders last read long ago.
 */
export const SiteNotices = memo(function SiteNotices({orders, status}: {orders: Order[]; status: ReadStatus}) {
  return (
    <>
      {Object.entries(status.missed).map(([site, missed]) => {
        const name = SITES[site as Site]?.name ?? site;
        const time = clock(missed.at);

        return (
          <p key={`missed-${site}`} className="notice alert">
            Colisée could not read a {name} order on {day(missed.at)} at {time}: {name} may have changed its pages, and
            Colisée needs an update to read them.
          </p>
        );
      })}
      {(['vinted', 'leboncoin'] as const).map(site => {
        const at = status.readAt[site];
        const open = orders.some(order => order.site === site && order.stage && OPEN.includes(order.stage));
        if (!at || !open || Date.now() - Date.parse(at) < STALE) return null;

        return (
          <p key={`stale-${site}`} className="notice">
            {SITES[site].name} was last read {ago(at)}.{' '}
            <a href={READ_PAGE[site]} {...outside}>
              Open {SITES[site].name}
            </a>{' '}
            in Chrome or Safari on your Mac to bring its orders up to date.
          </p>
        );
      })}
    </>
  );
});

/** Items sold on one site and still on sale on the other: take that ad down before someone else buys it. */
export const StillOnSale = memo(function StillOnSale({ads}: {ads: Ad[]}) {
  return (
    <>
      {itemsOf(ads)
        .filter(isSoldStillUp)
        .map(item => {
          const sold = item.ads.find(ad => ad.sold) ?? item.ads[0];
          const open = item.ads.filter(ad => ad.open);

          return (
            <p key={item.key} className="notice alert">
              <b>{sold.title}</b> sold on {SITES[sold.site].name}, still on sale on{' '}
              {open.map(ad => SITES[ad.site].name).join(' and ')}.{' '}
              {open.map(ad =>
                ad.url ? (
                  <a key={ad.key} href={ad.url} {...outside}>
                    Take it down
                    <Away />
                  </a>
                ) : null,
              )}
            </p>
          );
        })}
    </>
  );
});

/** Two days or less to send, or waiting at the pick-up point for five days or more. */
const isPressing = (due: Due) =>
  due.by
    ? Date.parse(due.by) - Date.now() < 2 * 24 * 3600 * 1000
    : Boolean(due.since && Date.now() - Date.parse(due.since) > 5 * 24 * 3600 * 1000);

/** What needs you: sales to send (by the day the site gives) and purchases to collect, the most pressing first. */
export const ToDo = memo(function ToDo({dues, onOpen}: {dues: Due[]; onOpen: (key: string) => void}) {
  return 0 === dues.length ? null : (
    <section className="section to-do">
      <h2>
        To do <span className="count">{dues.length}</span>
      </h2>
      <ul>
        {dues.map(due => (
          <li key={due.order.key} data-stage={due.order.stage}>
            <button type="button" onClick={() => onOpen(due.order.key)}>
              <span className="due-what">{'send' === due.action ? 'Send' : 'Collect'}</span>
              <span className="due-title">{due.order.title}</span>
              <span className={isPressing(due) ? 'due-when pressing' : 'due-when'}>
                {due.by ? `by ${weekday(due.by)}` : due.since ? `since ${day(due.since)}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
});
