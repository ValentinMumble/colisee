import {useEffect, useState} from 'react';
import {refreshNow} from './refresh.ts';

/** How far to pull (half the finger's drag) before letting go refreshes. */
const THRESHOLD = 64;
/** The band says "Refreshing" at least this long, so a quick refresh is seen too. */
const SEEN = 700;

const SAYS = {pull: '↓ Pull to refresh', ready: '↑ Let go to refresh', refreshing: 'Refreshing'};

/** Opened from the home screen: no browser around the page, so no pull to refresh of its own. */
const isHomeScreenApp = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  true === (navigator as Navigator & {standalone?: boolean}).standalone;

/**
 * Pull to refresh, in the home-screen app only (a browser tab has its own, which loads the page again): once the page is
 * at its top, dragging on opens a band under the title (--pull on the page, from 0 to 1) that fills in yellow and says
 * when to let go; then it stays, a yellow stretch running across it, until the lists have loaded again.
 */
export function PullToRefresh() {
  const [phase, setPhase] = useState<keyof typeof SAYS>('pull');

  useEffect(() => {
    if (!isHomeScreenApp()) return;
    const page = document.documentElement;
    // Where the finger was when the page reached its top: the pull counts from there.
    let start: {x: number; y: number} | null = null;
    let distance = 0;
    let busy = false;

    const show = (pull: number) => {
      if (0 < pull) page.style.setProperty('--pull', String(Math.min(pull / THRESHOLD, 1)));
      else page.style.removeProperty('--pull');
      page.classList.toggle('is-pulling', 0 < pull);
    };
    const refresh = async () => {
      busy = true;
      setPhase('refreshing');
      page.classList.remove('is-pulling');
      page.classList.add('is-pulled');
      try {
        await Promise.all([refreshNow(), new Promise(resolve => setTimeout(resolve, SEEN))]);
      } finally {
        page.classList.remove('is-pulled');
        show(0);
        busy = false;
      }
    };
    const onStart = (event: TouchEvent) => {
      const [touch] = event.touches;
      start =
        busy || 1 !== event.touches.length || page.classList.contains('is-refreshing')
          ? null
          : {x: touch.clientX, y: touch.clientY};
      distance = 0;
    };
    const onMove = (event: TouchEvent) => {
      if (null === start) return;
      const [touch] = event.touches;
      // Still scrolling up to the top (a list opens just past its toolbar, see tuck.ts): the pull starts there.
      if (0 < window.scrollY) start = {x: touch.clientX, y: touch.clientY};
      const drag = touch.clientY - start.y;
      // A drag up or a swipe sideways: no pull.
      distance = drag > Math.abs(touch.clientX - start.x) ? Math.min(drag / 2, THRESHOLD) : 0;
      if (0 < distance) setPhase(distance >= THRESHOLD ? 'ready' : 'pull');
      show(distance);
    };
    const onEnd = () => {
      if (null === start) return;
      start = null;
      if (distance >= THRESHOLD) void refresh();
      else show(0);
      distance = 0;
    };
    page.classList.add('has-pull');
    window.addEventListener('touchstart', onStart, {passive: true});
    window.addEventListener('touchmove', onMove, {passive: true});
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);

    return () => {
      show(0);
      page.classList.remove('has-pull');
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  // The words twice: white on black, and over them black on yellow, shown as far as the band has filled.
  return (
    <div className="pull" aria-hidden="true">
      <span>{SAYS[phase]}</span>
      <span className="pull-fill">{SAYS[phase]}</span>
    </div>
  );
}
