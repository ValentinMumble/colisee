import {useEffect, useRef} from 'react';

/** Away this long, coming back reloads with the running bar, and the purchases followed on 17TRACK too. */
const LONG = 10 * 60 * 1000;
/** Lists loaded less than this long ago are not loaded again on coming back (a click from one window to the other). */
const FRESH = 5 * 1000;

/**
 * Why the lists load again: a pull, coming back after a long while (both also read 17TRACK), or coming back from
 * another tab or app (the extension may have sent what a site showed meanwhile), quietly.
 */
export type Reason = 'pull' | 'long' | 'back';

/** What a refresh does on the tab shown (Orders, Ads): its list again from the server. */
type Refresher = (reason: Reason) => Promise<unknown>;

const refreshers = new Set<Refresher>();
/** When the tab shown last had its list from the server. */
let loadedAt = Date.now();
let running: Promise<void> | null = null;

/** A list just came from the server. */
export const markLoaded = () => {
  loadedAt = Date.now();
};

/** When the tab shown last had its list from the server. */
export const lastLoaded = () => loadedAt;

/**
 * Loads the lists shown again, once at a time. Except on a quiet return, the page carries `is-refreshing` meanwhile,
 * which runs the bar under the title.
 */
export const refreshNow = (reason: Reason = 'pull'): Promise<void> => {
  running ??= (async () => {
    const page = document.documentElement;
    if ('back' !== reason) page.classList.add('is-refreshing');
    try {
      await Promise.all([...refreshers].map(refresh => refresh(reason)));
      markLoaded();
    } finally {
      page.classList.remove('is-refreshing');
      running = null;
    }
  })();

  return running;
};

/** The tab's refresh, while it is shown. */
export function useRefresh(refresh: Refresher) {
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  });
  useEffect(() => {
    const run = (reason: Reason) => latest.current(reason);
    refreshers.add(run);

    return () => {
      refreshers.delete(run);
    };
  }, []);
}

/**
 * Coming back to Colisée (from a Vinted tab, another app, or the phone keeping the home-screen app in memory for hours):
 * the lists load again by themselves, so what the extension sent meanwhile shows.
 */
export function useRefreshWhenBack() {
  useEffect(() => {
    const check = () => {
      if ('visible' !== document.visibilityState) return;
      const since = Date.now() - loadedAt;
      if (since > LONG) void refreshNow('long');
      else if (since > FRESH) void refreshNow('back');
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);

    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
    };
  }, []);
}
