import {useEffect} from 'react';
import {fetchChangedAt} from './api.ts';
import {lastLoaded, refreshNow} from './refresh.ts';

/** How often an open page asks whether the extension saved something new. */
const EVERY = 15 * 1000;

/**
 * While the page is on screen, it asks every 15 seconds when the extension last saved something (a small answer), and
 * loads its lists again, quietly, when that changed: an order the extension reads in another tab (or the hourly Vinted
 * tab) moves on the board without a reload.
 */
export function useRefreshWhenChanged() {
  useEffect(() => {
    let seen: string | null | undefined;
    const check = async () => {
      if ('visible' !== document.visibilityState || !navigator.onLine) return;
      const changedAt = await fetchChangedAt();
      if (undefined === changedAt) return;
      const before = seen;
      seen = changedAt;
      if (!changedAt) return;
      const newer = undefined === before ? lastLoaded() < Date.parse(changedAt) : before !== changedAt;
      if (newer) await refreshNow('back');
    };
    const timer = setInterval(() => void check(), EVERY);

    return () => clearInterval(timer);
  }, []);
}
