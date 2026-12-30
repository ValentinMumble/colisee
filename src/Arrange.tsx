import {useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent} from 'react';
import {Picture} from './Wishlist.tsx';
import {changeWishes, headingAbove, moveRow, namedOf, type ArrangeRow} from './wishes.ts';

/** This close to the top or bottom bar, a drag scrolls the page, by this much each frame. */
const EDGE = 60;
const SCROLL_STEP = 8;

const Handle = () => (
  <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
    <path d="M2 6h16M2 10h16M2 14h16" stroke="currentColor" strokeWidth="2" />
  </svg>
);

type ArrangeProps = {rows: ArrangeRow[]; onDone: () => void};

/**
 * The whole list in your order, to drag into another by each row's handle: under someone's name, it becomes a gift for
 * them, and under Books, a book. Each move is saved as it is made.
 */
export const Arrange = ({rows: first, onDone}: ArrangeProps) => {
  /** `rows` is the page's order; while one is dragged, `moved` (CSS order) keeps the row's own element in place. */
  const [rows, setRows] = useState(first);
  const [moved, setMoved] = useState<ArrangeRow[] | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);
  const bar = useRef<HTMLParagraphElement>(null);
  // It stays right under the title bar, whose height changes with the screen.
  useLayoutEffect(() => {
    const place = () =>
      bar.current?.style.setProperty('top', `${document.querySelector<HTMLElement>('.topbar')?.offsetHeight ?? 0}px`);
    place();
    window.addEventListener('resize', place);

    return () => window.removeEventListener('resize', place);
  }, []);

  /** One save at a time, so the last order wins. */
  const place = (next: ArrangeRow[], id: string) => {
    if (next.every((row, index) => row.key === rows[index].key)) return;
    setRows(next);
    const heading = headingAbove(next, id);
    // Under someone's name, a book is still a book.
    const under = heading?.person ? {giftFor: heading.person} : {giftFor: null, book: true === heading?.books};
    const change = {
      order: next.flatMap(row => (row.wish ? [row.wish.id] : [])),
      ...(heading?.key === headingAbove(rows, id)?.key ? {} : {id, ...under}),
    };
    saving.current = saving.current.then(() => changeWishes(change));
  };

  const drag = (event: PointerEvent, id: string) => {
    if (0 !== event.button || dragged) return;
    event.preventDefault();
    let latest = rows;
    let pointer = event.clientY;
    let frame = 0;
    const {pointerId} = event;
    const follow = () => {
      const others = [...(list.current?.children ?? [])].filter(element => id !== (element as HTMLElement).dataset.key);
      const above = others.filter(element => {
        const {top, height} = element.getBoundingClientRect();

        return top + height / 2 < pointer;
      }).length;
      const next = moveRow(latest, id, above);
      if (next === latest) return;
      latest = next;
      setMoved(next);
    };
    const scroll = () => {
      const top = bar.current?.getBoundingClientRect().bottom ?? 0;
      const dock = document.querySelector('.dock')?.getBoundingClientRect().top ?? window.innerHeight;
      // On a wide screen the tabs are in the top bar.
      const bottom = top < dock ? dock : window.innerHeight;
      const step = pointer < top + EDGE ? -SCROLL_STEP : bottom - EDGE < pointer ? SCROLL_STEP : 0;
      if (step) {
        window.scrollBy(0, step);
        follow();
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (moving: globalThis.PointerEvent) => {
      if (moving.pointerId !== pointerId) return;
      pointer = moving.clientY;
      follow();
    };
    const end = (ending?: globalThis.PointerEvent) => {
      if (ending && ending.pointerId !== pointerId) return;
      stop.current = undefined;
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setMoved(null);
      setDragged(null);
      if (ending) place(latest, id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    stop.current = () => end();
    frame = requestAnimationFrame(scroll);
    setDragged(id);
  };

  const step = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const by = {ArrowUp: -1, ArrowDown: 1}[event.key];
    if (!by || dragged) return;
    event.preventDefault();
    const handle = event.currentTarget;
    place(moveRow(rows, id, rows.findIndex(row => row.key === id) + by), id);
    // Its row moved in the page, which takes the focus away.
    requestAnimationFrame(() => handle.focus());
  };

  const done = async () => {
    await saving.current;
    onDone();
  };

  return (
    <div className="arrange">
      <p ref={bar} className="arrange-bar">
        <span>Drag to reorder, or under a name to make it a gift.</span>
        <button type="button" onClick={() => void done()}>
          Done
        </button>
      </p>
      <ol ref={list}>
        {rows.map(row => {
          const style = moved ? {order: moved.indexOf(row)} : undefined;
          if (!row.wish) {
            return (
              <li key={row.key} className="arrange-heading" style={style}>
                {row.person ? `For ${row.person}` : row.books ? 'Books' : 'For you'}
              </li>
            );
          }
          const {name} = namedOf(row.wish.title);

          return (
            <li
              key={row.key}
              data-key={row.key}
              className={dragged === row.key ? 'order arrange-row dragged' : 'order arrange-row'}
              style={style}
            >
              <Picture wish={row.wish} />
              <span className="title">{name}</span>
              <button
                type="button"
                className="handle"
                aria-label={`Move ${name}: drag, or press the up and down arrows`}
                onPointerDown={event => drag(event, row.key)}
                // A drag down from here does not pull the page to refresh it.
                onTouchStart={event => event.stopPropagation()}
                onKeyDown={event => step(event, row.key)}
              >
                <Handle />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
