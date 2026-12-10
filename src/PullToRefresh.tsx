import {useEffect} from 'react';
import {refreshNow} from './refresh.ts';

/** How far to pull (half the finger's drag) before letting go refreshes. */
const THRESHOLD = 64;

/** Opened from the home screen: no browser around the page, so no pull to refresh of its own. */
const isHomeScreenApp = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  true === (navigator as Navigator & {standalone?: boolean}).standalone;

/**
 * Pull to refresh, in the home-screen app only (a browser tab has its own, which loads the page again): at the top of
 * the page, a drag down fills the rule under the title from the left (--pull on the page, from 0 to 1); let go once it
 * is full and the lists load again while a stretch of it runs across.
 */
export function PullToRefresh() {
  useEffect(() => {
    if (!isHomeScreenApp()) return;
    const page = document.documentElement;
    let startY: number | null = null;
    let startX = 0;
    let distance = 0;

    const show = (pull: number) => {
      if (0 < pull) page.style.setProperty('--pull', String(Math.min(pull / THRESHOLD, 1)));
      else page.style.removeProperty('--pull');
      page.classList.toggle('is-pulling', 0 < pull);
    };
    const onStart = (event: TouchEvent) => {
      if (0 < window.scrollY || 1 !== event.touches.length || page.classList.contains('is-refreshing')) return;
      startY = event.touches[0].clientY;
      startX = event.touches[0].clientX;
      distance = 0;
    };
    const onMove = (event: TouchEvent) => {
      if (null === startY) return;
      const drag = event.touches[0].clientY - startY;
      const across = Math.abs(event.touches[0].clientX - startX);
      // A drag up, a swipe sideways, or the page scrolling after all: no pull.
      distance = drag > across && 0 >= window.scrollY ? Math.min(drag / 2, THRESHOLD * 1.4) : 0;
      show(distance);
    };
    const onEnd = () => {
      if (null === startY) return;
      startY = null;
      show(0);
      if (distance >= THRESHOLD) void refreshNow();
      distance = 0;
    };
    window.addEventListener('touchstart', onStart, {passive: true});
    window.addEventListener('touchmove', onMove, {passive: true});
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);

    return () => {
      show(0);
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  return null;
}
