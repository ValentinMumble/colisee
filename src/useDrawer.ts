import {useCallback, useEffect, useRef} from 'react';

/** As in toolbar.css: on wider screens a menu drops down under its button, and only closes. */
const PHONE = '(max-width: 760px)';
/** Let go further than this share of its height, or faster than this in px per ms, and it closes. */
const CLOSE_SHARE = 0.3;
const CLOSE_SPEED = 0.3;
/** A quick flick still has to be one, not a tap that slipped. */
const FLICK_MIN = 24;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

export const isClosing = (moved: number, speed: number, height: number) =>
  moved > height * CLOSE_SHARE || (moved > FLICK_MIN && speed > CLOSE_SPEED);

const isPhone = () => window.matchMedia?.(PHONE).matches ?? false;

/** Whether something between the finger and the drawer is scrolled down: a swipe scrolls that back up first. */
function isScrolled(target: Element, drawer: Element) {
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (element.scrollTop > 0) return true;
    if (element === drawer) return false;
  }
  return false;
}

/**
 * A popup that is a drawer on phones: it follows the finger down and closes, like iOS's. From its `.drawer-bar` at any
 * time, from its content once that is at its top. Its `.drawer-backdrop`, if any, is the element before it. `close`
 * slides it out first, for the × and a tap outside.
 */
export function useDrawer<Drawer extends HTMLElement>(onClose: () => void) {
  const drawerRef = useRef<Drawer>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const slide = useCallback((from: number, to: number, whenDone?: () => void) => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timing = {duration: still ? 0 : 260, easing: EASE};
    const backdrop = backdropOf(drawer);
    const shown = (offset: number) => 1 - offset / drawer.offsetHeight;
    place(drawer, to);
    backdrop?.animate([{opacity: shown(from)}, {opacity: shown(to)}], timing);
    const sliding = drawer.animate([{transform: `translateY(${from}px)`}, {transform: `translateY(${to}px)`}], timing);
    if (whenDone) sliding.onfinish = whenDone;
  }, []);

  const close = useCallback(() => {
    const drawer = drawerRef.current;
    if (drawer && isPhone()) slide(0, drawer.offsetHeight, () => onCloseRef.current());
    else onCloseRef.current();
  }, [slide]);

  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    let start: {x: number; y: number} | null = null;
    let last = {y: 0, at: 0};
    let dragging = false;
    let moved = 0;
    let speed = 0;

    const onStart = (event: TouchEvent) => {
      // The page's own pull (to refresh) is not for this finger.
      event.stopPropagation();
      const target = event.target as Element;
      const free = target.closest('.drawer-bar') !== null || !isScrolled(target, drawer);
      const touch = event.touches[0];
      start = event.touches.length === 1 && free && isPhone() ? {x: touch.clientX, y: touch.clientY} : null;
      last = {y: touch.clientY, at: event.timeStamp};
      moved = 0;
      speed = 0;
    };

    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const touch = event.touches[0];
      const down = touch.clientY - start.y;
      // The first move tells: down closes, anything else is the content's own scroll.
      if (!dragging) {
        if (down <= Math.abs(touch.clientX - start.x) || !event.cancelable) {
          start = null;
          return;
        }
        dragging = true;
        // Still sliding up: the finger takes over.
        drawer.style.animation = 'none';
      }
      event.preventDefault();
      // Smoothed, as a finger slows down a little when it lifts.
      speed = (speed + (touch.clientY - last.y) / Math.max(1, event.timeStamp - last.at)) / 2;
      last = {y: touch.clientY, at: event.timeStamp};
      moved = Math.max(0, down);
      place(drawer, moved);
    };

    const onEnd = (event: TouchEvent) => {
      start = null;
      if (!dragging) return;
      dragging = false;
      const held = event.timeStamp - last.at > 100;
      const closes = event.type === 'touchend' && isClosing(moved, held ? 0 : speed, drawer.offsetHeight);
      if (closes) slide(moved, drawer.offsetHeight, () => onCloseRef.current());
      else slide(moved, 0);
    };

    drawer.addEventListener('touchstart', onStart, {passive: true});
    // Not passive: a drawer being dragged must not scroll too.
    drawer.addEventListener('touchmove', onMove, {passive: false});
    drawer.addEventListener('touchend', onEnd);
    drawer.addEventListener('touchcancel', onEnd);
    return () => {
      drawer.removeEventListener('touchstart', onStart);
      drawer.removeEventListener('touchmove', onMove);
      drawer.removeEventListener('touchend', onEnd);
      drawer.removeEventListener('touchcancel', onEnd);
    };
  }, [slide]);

  return {drawerRef, close};
}

function backdropOf(drawer: HTMLElement) {
  const before = drawer.previousElementSibling;
  return before instanceof HTMLElement && before.matches('.drawer-backdrop') ? before : null;
}

function place(drawer: HTMLElement, offset: number) {
  drawer.style.transform = offset ? `translateY(${offset}px)` : '';
  const backdrop = backdropOf(drawer);
  if (backdrop) backdrop.style.opacity = offset ? String(1 - offset / drawer.offsetHeight) : '';
}
