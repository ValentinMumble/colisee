import {useLayoutEffect, useRef, type RefObject} from 'react';

/** A phone or tablet: a finger to point, no mouse to hover. */
const isTouch = () => window.matchMedia('(hover: none) and (pointer: coarse)').matches;

/**
 * How far down the page to scroll for a toolbar to be just out of sight: what follows it then takes its place, as far
 * below the title bar as the toolbar was. Nothing follows it: none.
 */
const tuckedAt = (toolbar: Element): number | undefined => {
  const next = toolbar.nextElementSibling;

  return next ? next.getBoundingClientRect().top - toolbar.getBoundingClientRect().top : undefined;
};

/**
 * On a phone, a list opens just past its toolbar (sites, sort, search), as Mail hides its search field: a little scroll
 * up shows it. Done once each time the list is drawn for a tab (`view`), before the screen is painted; not when `keep`
 * (an order opened from its address), nor when the page was already scrolled.
 */
export function useTuckedToolbar(toolbar: RefObject<HTMLElement | null>, view: string, keep: boolean) {
  const tucked = useRef<string>(undefined);
  useLayoutEffect(() => {
    const element = toolbar.current;
    const top = element && tuckedAt(element);
    if (tucked.current === view || undefined === top || null === top) return;
    tucked.current = view;
    if (keep || !isTouch() || 0 < window.scrollY) return;
    window.scrollTo({top});
  });
}

/** Back to the top of the list (a tap on the tab you are on, or on the title): on a phone, its toolbar tucked away. */
export function scrollToTop() {
  const toolbar = isTouch() ? document.querySelector('.page > .toolbar') : null;
  window.scrollTo({top: (toolbar && tuckedAt(toolbar)) || 0, behavior: 'smooth'});
}
