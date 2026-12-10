import {useEffect, useRef, useState} from 'react';
import type {Site} from '../api/_lib/orders.ts';
import {ago} from './format.ts';
import {SITES} from './sites.ts';

type SitePickerProps = {
  options: {site: Site; count: number; readAt?: string}[];
  chosen: Site[];
  onChange: (sites: Site[]) => void;
};

/** The sites menu: tick one or more sites, or none for all of them. */
export const SitePicker = ({options, chosen, onChange}: SitePickerProps) => {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const outside =
        event instanceof KeyboardEvent ? 'Escape' === event.key : !box.current?.contains(event.target as Node);
      if (outside) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);

    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const label =
    0 === chosen.length ? 'All sites' : 1 === chosen.length ? SITES[chosen[0]].name : `${chosen.length} sites`;
  const toggle = (site: Site) =>
    onChange(chosen.includes(site) ? chosen.filter(entry => entry !== site) : [...chosen, site]);

  return (
    <div className="picker" ref={box}>
      <span className="sort-label">Sites</span>
      <button type="button" className="picker-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className="picker-menu" role="group" aria-label="Sites">
          <label className="picker-option">
            <input type="checkbox" checked={0 === chosen.length} onChange={() => onChange([])} />
            <span className="picker-name">All sites</span>
          </label>
          {options.map(entry => (
            <label key={entry.site} className="picker-option">
              <input type="checkbox" checked={chosen.includes(entry.site)} onChange={() => toggle(entry.site)} />
              <span className={`badge ${entry.site}`} aria-hidden="true">
                {SITES[entry.site].initial}
              </span>
              <span className="picker-name">
                {SITES[entry.site].name}
                {entry.readAt && <small>read {ago(entry.readAt)}</small>}
              </span>
              <span className="picker-count">{entry.count}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
};

type SortMenuProps<Sort extends string> = {
  sorts: readonly {id: Sort; label: string}[];
  sort: Sort;
  onChange: (sort: Sort) => void;
};

/** The sort menu, beside the sites. */
export const SortMenu = <Sort extends string>({sorts, sort, onChange}: SortMenuProps<Sort>) => (
  <label className="sort">
    <span className="sort-label">Sort</span>
    <select value={sort} onChange={event => onChange(event.target.value as Sort)}>
      {sorts.map(entry => (
        <option key={entry.id} value={entry.id}>
          {entry.label}
        </option>
      ))}
    </select>
  </label>
);
