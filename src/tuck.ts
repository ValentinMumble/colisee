import {useLayoutEffect, useRef, type RefObject} from 'react';

/** A phone or tablet: a finger to point, no mouse to hover. */
const isTouch = () => window.matchMedia('(hover: none) and (pointer: coarse)').matches;

/**
 * On a phone, a list opens just past its toolbar (sites, sort, search), as Mail hides its search field: a little scroll
 * up shows it. Done once each time the list is drawn for a tab (`view`), before the screen is painted; not when `keep`
 * (an order opened from its address), nor when the page was already scrolled.
 */
export function useTuckedToolbar(toolbar: RefObject<HTMLElement | null>, view: string, keep: boolean) {
  const tucked = useRef<string>(undefined);
  useLayoutEffect(() => {
    const element = toolbar.current;
    const next = element?.nextElementSibling;
    if (tucked.current === view || !element || !next) return;
    tucked.current = view;
    if (keep || !isTouch() || 0 < window.scrollY) return;
    // What follows the toolbar takes its place, as far below the title bar as the toolbar was.
    window.scrollTo({top: next.getBoundingClientRect().top - element.getBoundingClientRect().top});
  });
}
