import {useEffect, useRef, useState, type ReactNode} from 'react';
import type {Site} from '../api/_lib/orders.ts';
import {ago, clock, moment} from './format.ts';
import {outside, READ_PAGE, SITES} from './sites.ts';
import {useDrawer} from './useDrawer.ts';

type SitePickerProps = {
  options: {site: Site; count: number; readAt?: string}[];
  chosen: Site[];
  onChange: (sites: Site[]) => void;
};

/** The sites menu, a drawer on phones: tick one or more sites, or none for all of them. */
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
        <PickerMenu onClose={() => setOpen(false)}>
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
        </PickerMenu>
      )}
    </div>
  );
};

/** Its own component, so each opening gets a fresh drawer. */
const PickerMenu = ({onClose, children}: {onClose: () => void; children: ReactNode}) => {
  const {drawerRef, close} = useDrawer<HTMLDivElement>(onClose);

  return (
    <>
      <div className="drawer-backdrop" onClick={close} />
      <div ref={drawerRef} className="picker-menu" role="group" aria-label="Sites">
        <div className="drawer-bar" />
        {children}
      </div>
    </>
  );
};

/** The sites you browse yourself, whose orders are only as fresh as their last read. */
const BROWSED = ['vinted', 'leboncoin'] as const;

/**
 * When Vinted and Leboncoin were last read (as you browse them, or the extension's background read), then when the Pi,
 * or the Mac in its place, last checked your mails: the time today, else the day and time, the full moment on hover. Each site opens in a new
 * tab, which the extension reads again.
 */
export const ReadTimes = ({readAt, old = []}: {readAt: Partial<Record<Site | 'mail', string>>; old?: Site[]}) => {
  const today = new Date().toDateString();
  const when = (at: string) => (today === new Date(at).toDateString() ? clock(at) : moment(at));
  const shown = BROWSED.flatMap(site => {
    const at = readAt[site];

    return at ? [{site, at}] : [];
  });
  const mail = readAt.mail;
  if (0 === shown.length && !mail) return null;

  return (
    <p className="read-times">
      {shown.map(({site, at}) => (
        <a
          key={site}
          href={READ_PAGE[site]}
          {...outside}
          className={old.includes(site) ? 'old' : undefined}
          title={`${SITES[site].name} last read ${moment(at)}: open it on your Mac to read it again (the tab then closes by itself)`}
        >
          {SITES[site].name} <time dateTime={at}>{old.includes(site) ? ago(at) : when(at)}</time>
        </a>
      ))}
      {mail && (
        <span title={`Your mails were last checked ${moment(mail)} (every 30 minutes by day, less often at night)`}>
          Mails <time dateTime={mail}>{when(mail)}</time>
        </span>
      )}
    </p>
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
