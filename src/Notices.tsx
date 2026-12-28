import {memo} from 'react';
import type {Ad} from '../api/_lib/ads.ts';
import type {Order, ReadStatus, Site} from '../api/_lib/orders.ts';
import type {Problem} from './api.ts';
import {clock, day} from './format.ts';
import {isSoldStillUp, itemsOf} from './items.ts';
import {Away} from './marks.tsx';
import {OPEN} from './order.ts';
import {outside, SITES} from './sites.ts';

/** Why the list on screen may be old, or a change was not saved; with a link to Setup when the browser has no key. */
export const ProblemNotice = ({problem, what}: {problem: Problem | null; what: 'orders' | 'ads' | 'wishlist'}) => {
  if (!problem) return null;
  const text = {
    offline: `No connection. ${'wishlist' === what ? 'This is' : 'These are'} your ${what} from your last visit.`,
    'signed-out': 'This browser is not signed in.',
    failed: `Couldn't load your ${what}. ${'wishlist' === what ? 'This is the one' : 'These are the ones'} from your last visit.`,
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

/** A site with open orders not read for this long has its read time in orange: the Mac may be off, or none opened. */
const STALE = 12 * 3600 * 1000;

/** The sites browsed on the Mac whose open orders were last read long ago. */
export const staleSites = (orders: Order[], readAt: ReadStatus['readAt']): Site[] =>
  (['vinted', 'leboncoin'] as const).filter(site => {
    const at = readAt[site];
    const open = orders.some(order => order.site === site && order.stage && OPEN.includes(order.stage));

    return at && open && STALE <= Date.now() - Date.parse(at);
  });

/** Colisée's word on each site whose order pages it could not read (the site changed them, its reader needs an update). */
export const SiteNotices = memo(function SiteNotices({status}: {status: ReadStatus}) {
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
