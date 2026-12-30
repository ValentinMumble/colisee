import {memo, useState} from 'react';
import {refundedOf, type Order, type PickupPoint, type ScanSource, type Stage, type Step} from '../api/_lib/orders.ts';
import {carrierMark} from './carriers.ts';
import {clock, day, moment, moneyText, rounded, unshouted} from './format.ts';
import {foldRepeats, type Flip} from './items.ts';
import {Amount, Away, CarrierBadge} from './marks.tsx';
import {NumberForm, type GivenNumber, type GivenReturn} from './NumberForm.tsx';
import {
  canGiveNumber,
  canSendBack,
  canMarkDone,
  eurosOf,
  isFollowable,
  labelOf,
  noteOf,
  rowId,
  shownStage,
  signOf,
  sourceOf,
  stageLabel,
  STEPS,
  stepsOf,
  withWhom,
} from './order.ts';
import {outside, pageOf, siteName, SITES} from './sites.ts';

/** The site, in small capitals: colour is kept for the stage. */

const SiteName = ({order}: {order: Order}) => <span className="site">{siteName(order)}</span>;

/** Four lamps, one per step, lit up to where the parcel is, in that stage's colour. */
const Progress = ({stage}: {stage: Stage}) => {
  const reached = STEPS.indexOf(stage);

  return (
    <span className="progress" aria-hidden="true">
      {STEPS.map((step, index) => (
        <i key={step} className={index <= reached ? 'reached' : undefined} />
      ))}
    </span>
  );
};

const SOURCE_NAMES: Record<ScanSource, string> = {
  extension: 'Track page',
  '17track': '17TRACK',
  mail: 'Mail',
  text: 'Text',
};

/**
 * Under a timeline with carrier scans, what each mark stands for: the site, and each source the scans came from (a
 * Track page, 17TRACK, a carrier's mail or text) with when it was last read.
 */
const Sources = ({order}: {order: Order}) => {
  const scans = [...(order.scans ?? []), ...(order.returned?.scans ?? [])];
  const sources = [...new Set(scans.map(step => sourceOf(order, step)))];
  const readAt = (from: ScanSource) =>
    order.returned?.scansRead?.[from] ??
    order.scansRead?.[from] ??
    (from === order.scansFrom ? order.scansReadAt : undefined);

  return (
    <p className="sources">
      <span className="from-site">{siteName(order)}</span>
      {sources.map(from => (
        <span key={from} className={`from-${from}`}>
          {SOURCE_NAMES[from]}
          {readAt(from) && `, read ${moment(readAt(from) ?? '')}`}
        </span>
      ))}
    </p>
  );
};

/**
 * The tracking number, which copies itself when tapped: Parcel, for one, offers to add a delivery for a number just
 * copied when it opens.
 */
const CopyNumber = ({number, what = 'tracking number'}: {number: string; what?: string}) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(number);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The browser refused the clipboard: the number stays readable on the carrier's line.
    }
  };

  return (
    <button type="button" className="number" onClick={copy} title={`Copy the ${what}`}>
      {copied ? 'Copied' : number}
      {!copied && (
        <svg className="copy" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M4 4h6v6H4zM2 8V2h6" />
        </svg>
      )}
    </button>
  );
};

/**
 * The other half of a flip, under its label: what an item you sold cost you, or what one you bought sold for, and the
 * gain.
 */
const FlipLine = ({order, flip}: {order: Order; flip: Flip}) => {
  const other = 'sale' === order.side ? flip.purchase : flip.sale;

  return (
    <p className="flip">
      <span>
        <span className="flip-label">Resale</span> {'sale' === order.side ? 'Bought for' : 'Sold for'}{' '}
        {rounded(('sale' === order.side ? flip.cost : eurosOf(other)) ?? 0)} on {siteName(other)},{' '}
        {day(other.createdAt)}
      </span>
      <b className={0 <= flip.gain ? 'gain' : 'loss'}>
        {0 <= flip.gain ? '+' : '−'}
        {moneyText(Math.abs(flip.gain))}
      </b>
    </p>
  );
};

/**
 * A pick-up point on Google Maps (its app where installed): searched by name and address, so the place itself opens
 * with its hours and photos; by its coordinates when it has no address.
 */
const mapUrl = (point: PickupPoint): string => {
  const named = point.address ? [point.name, point.address].filter(Boolean).join(', ') : '';
  const where = undefined !== point.lat && undefined !== point.lng ? `${point.lat},${point.lng}` : (point.name ?? '');
  const query = new URLSearchParams({api: '1', query: named || where});

  return `https://www.google.com/maps/search/?${query}`;
};

/** The pick-up point a purchase goes to, from when it is paid until you collect it. */
const waitsAt = (order: Order): PickupPoint | undefined =>
  'purchase' === order.side && order.stage && ['paid', 'shipped', 'pickup'].includes(order.stage)
    ? order.point
    : undefined;

/** Where a purchase waits for you: the point's name and hours, and a map (which finds it by its address). */
const Point = ({point, ready, code}: {point?: PickupPoint; ready: boolean; code?: string}) => (
  <div className="point">
    {point && (
      <p>
        <span className="point-label">{ready ? 'Collect at' : 'Pick-up point'}</span>{' '}
        {point.name && <b>{unshouted(point.name)}</b>}
      </p>
    )}
    {point?.hours && 0 < point.hours.length && <p className="point-hours">{point.hours.join(' · ')}</p>}
    {/* Ready to collect: the code to give or type there, tap to copy. */}
    {ready && code && (
      <p className="point-code">
        <span className="point-label">Code</span> <CopyNumber number={code} what="code" />
      </p>
    )}
    {point && (
      <a href={mapUrl(point)} {...outside}>
        Map
        <Away />
      </a>
    )}
  </div>
);

/**
 * What a row can do: open (one at a time, its order then in the address, `/ebay/12-34567-89012`) and act on its order.
 * The list hands every row the same object from one draw to the next, so a row redraws only when its order changes.
 */
export type Actions = {
  onSelect: (order: string | null) => void;
  /** Takes back a sale you marked in person (its ads go back under the Ads tab's Closed). */
  onUnmark?: (keys: string[]) => void;
  /** Starts or stops following a purchase on 17TRACK. */
  onFollow?: (key: string, follow: boolean) => void;
  /** Leaves an order out (bought for someone else), or counts it again. */
  onIgnore?: (key: string, ignore: boolean) => void;
  /** Marks an order done, or leaves it to its site again. */
  onDone?: (key: string, done: boolean) => void;
  /** Gives an order a tracking number, or takes away the one you gave. */
  onNumber?: (key: string, given: GivenNumber | null) => void;
  /** Marks a purchase sent back (with the return parcel's number, if given), or takes the mark away. */
  onReturn?: (key: string, sent: GivenReturn | null) => void;
  /** Takes back an order you added by hand (made in person). */
  onRemove?: (key: string) => void;
};

type RowProps = {
  order: Order;
  open: boolean;
  flip?: Flip;
  actions: Actions;
  /** On the board: the parcel's latest steps under the title of a closed card, as many as this. */
  peek?: number;
  /** On the board: an open card stays a card, its details drawn in a panel under its row (Board.tsx). */
  apart?: boolean;
};

/**
 * The steps a row shows, newest first, a carrier's repeated scans told once. With scans, a site step that only says
 * again the note under the title ("Expected 11 Dec to 15 Dec") goes, and so does the newest step when it repeats that
 * line.
 */
const shownSteps = (order: Order, note: string) => {
  const scanned = 0 < (order.scans?.length ?? 0);
  const steps = foldRepeats(stepsOf(order))
    .filter(step => !scanned || step.scan || !step.detail || step.detail !== note)
    .reverse();
  const [newest] = steps;
  if (newest && newest.label === stageLabel(order) && (newest.detail ?? '') === (note ?? '')) steps.shift();

  return steps;
};

/** Steps newest first, where the parcel is now under the title; each step's time, its day on the first of each day. */
const Timeline = ({order, steps, className = 'timeline'}: {order: Order; steps: Step[]; className?: string}) => (
  <ol className={className}>
    {steps.map((step, index) => (
      <li
        key={`${step.at} ${step.label}`}
        className={`from-${'scan' in step && step.scan ? sourceOf(order, step) : 'site'}`}
      >
        <span className="what">
          {step.label}
          {step.detail && <span className="detail">{step.detail}</span>}
        </span>
        <time dateTime={step.at}>
          {[0 === index || day(steps[index - 1].at) !== day(step.at) ? day(step.at) : '', clock(step.at)]
            .filter(Boolean)
            .join(' ')}
        </time>
      </li>
    ))}
  </ol>
);

/**
 * Who carries a parcel: "Track on <carrier>", a button in its colour to its page for the parcel, or its disc and name
 * when it has no page.
 */
const Carrier = ({carrier, url}: {carrier?: string; url?: string}) => {
  if (url) {
    const {name, color, ink = '#fff', wordInk = ink} = carrierMark(carrier ?? '');

    return (
      <a className="track-button" href={url} title={carrier} style={{color: wordInk, background: color}} {...outside}>
        {name ? `Track on ${name}` : 'Track'}
        <Away />
      </a>
    );
  }

  return (
    carrier && (
      <span className="carrier">
        <CarrierBadge carrier={carrier} />
        {carrier}
      </span>
    )
  );
};

/**
 * What an open row shows under its title: the timeline and where the scans come from, then the flip, the pick-up
 * point, the parcel, the links and what you can do (side by side in the board's panel). Drawn only while open.
 */
export const Details = ({order, flip, actions, note}: Omit<RowProps, 'open' | 'peek' | 'apart'> & {note: string}) => {
  const {onFollow, onUnmark, onIgnore, onDone, onNumber, onReturn, onRemove} = actions;
  const [typing, setTyping] = useState(false);
  const [sendingBack, setSendingBack] = useState(false);
  const [sure, setSure] = useState(false);
  const refunded = refundedOf(order);
  const label = labelOf(order);
  const scanned = 0 < (order.scans?.length ?? 0) + (order.returned?.scans?.length ?? 0);
  const steps = shownSteps(order, note);
  const point = waitsAt(order);
  const {carrier, trackingNumber, trackingUrl, lastMile} = order;
  // The link is the last mile's own page once it has the parcel.
  const isLastMilePage = undefined !== trackingUrl && lastMile?.url === trackingUrl;

  return (
    <div className="details">
      {(0 < steps.length || scanned) && (
        <div className="steps">
          {0 < steps.length && <Timeline order={order} steps={steps} />}
          {scanned && <Sources order={order} />}
        </div>
      )}
      <div className="about">
        {flip && <FlipLine order={order} flip={flip} />}
        {(point || ('pickup' === order.stage && order.pickupCode)) && (
          <Point point={point} ready={'pickup' === order.stage} code={order.pickupCode} />
        )}
        {(carrier || trackingNumber || trackingUrl) && (
          <p className="parcel">
            <Carrier carrier={carrier} url={isLastMilePage ? undefined : trackingUrl} />
            {trackingNumber && <CopyNumber number={trackingNumber} />}
          </p>
        )}
        {lastMile && (
          <p className="parcel">
            Then
            <Carrier carrier={lastMile.carrier} url={lastMile.url} />
            <CopyNumber number={lastMile.number} />
          </p>
        )}
        {order.returned && (
          <p className="parcel">
            Sent back {day(order.returned.at)}
            <Carrier carrier={order.returned.carrier} url={order.returned.trackingUrl} />
            {order.returned.trackingNumber && <CopyNumber number={order.returned.trackingNumber} />}
          </p>
        )}
        {0 < refunded && (
          <p className="parcel">
            Refunded <Amount cents={refunded} currency={order.currency} />
          </p>
        )}
        {typing && onNumber && (
          <NumberForm order={order} onSave={given => onNumber(order.key, given)} onClose={() => setTyping(false)} />
        )}
        {sendingBack && onReturn && (
          <NumberForm
            order={order}
            forReturn
            onSave={sent => onReturn(order.key, sent)}
            onClose={() => setSendingBack(false)}
          />
        )}
        {/* The links first (the label, the site's page), then what you can do here, in grey. */}
        <p className="links">
          {label && (
            <a href={label} {...outside}>
              Label
              <Away />
            </a>
          )}
          {pageOf(order) && (
            <a href={pageOf(order)} {...outside}>
              Open on {siteName(order)}
              <Away />
            </a>
          )}
          {onNumber && !typing && canGiveNumber(order) && (
            <button type="button" onClick={() => setTyping(true)}>
              {order.numberByYou ? 'Change number' : 'Add tracking number'}
            </button>
          )}
          {onReturn && !sendingBack && (order.returned || canSendBack(order)) && (
            <button type="button" onClick={() => setSendingBack(true)}>
              {order.returned ? 'Change return' : 'Sent back'}
            </button>
          )}
          {onFollow && isFollowable(order) && (
            <button type="button" onClick={() => onFollow(order.key, !order.followed)}>
              {order.followed ? 'Stop following' : 'Follow on 17TRACK'}
            </button>
          )}
          {onDone && (order.markedDone || canMarkDone(order)) && (
            <button
              type="button"
              onClick={() => onDone(order.key, !order.markedDone)}
              title={order.markedDone ? 'Put it back where it was' : 'Over for you: move it to Finished now'}
            >
              {order.markedDone ? 'Not done' : 'Mark as done'}
            </button>
          )}
          {order.adKeys && onUnmark && (
            <button type="button" onClick={() => onUnmark(order.adKeys ?? [])}>
              Not sold
            </button>
          )}
          {onRemove && order.key.startsWith('person:') && (
            <button
              type="button"
              onBlur={() => setSure(false)}
              onClick={() => (sure ? onRemove(order.key) : setSure(true))}
            >
              {sure ? 'Remove it?' : 'Remove'}
            </button>
          )}
          {onIgnore && !order.adKeys && (
            <button
              type="button"
              onClick={() => onIgnore(order.key, !order.ignored)}
              title={
                order.ignored
                  ? 'Count it in the totals and flips again'
                  : 'Not yours (bought for someone else): leave it out of the totals and flips'
              }
            >
              {order.ignored ? 'Count it again' : 'Ignore'}
            </button>
          )}
        </p>
      </div>
    </div>
  );
};

/**
 * An order: its photo, title, who and where it stands, the price on the right; it opens onto its timeline. It redraws
 * only when its order, its flip or whether it is open changes: opening a row redraws that row and the one it closes.
 */
export const Row = memo(function Row({order, open, flip, actions, peek, apart}: RowProps) {
  const note = noteOf(order);
  const refunded = refundedOf(order);
  const stage = shownStage(order);
  // The parcel the status is about: the one going back once it has a number.
  const carrier = order.returned?.trackingNumber ? order.returned.carrier : order.carrier;
  const peeked = peek && (!open || apart) ? shownSteps(order, note).slice(0, peek) : [];
  // Its pick-up point on the closed row too; open, its details say it, with the hours and a map.
  const point = !open || apart ? waitsAt(order) : undefined;
  const pointName = point?.name ?? point?.address;
  const pointLine = pointName && (
    <span className="where" title={point?.address && unshouted(point.address)}>
      {'pickup' === order.stage ? 'Collect at' : 'To'} <b>{unshouted(pointName)}</b>
      {'pickup' === order.stage && order.pickupCode && (
        <>
          {' · '}
          <code className="where-code">{order.pickupCode}</code>
        </>
      )}
    </span>
  );

  return (
    <details
      id={rowId(order.key)}
      className={`order ${order.side ?? 'unknown'}`}
      data-stage={stage ?? 'none'}
      data-ignored={order.ignored || undefined}
      // One row open at a time, closed by the browser itself the moment another opens; the one it closes then leaves
      // the choice to the one that opened.
      name="order"
      open={open}
      onToggle={event => {
        const nowOpen = event.currentTarget.open;
        if (!nowOpen && document.querySelector('details.order[open]')) return;
        if (nowOpen !== open) actions.onSelect(nowOpen ? order.key : null);
      }}
      // A board card is as tall as the tallest in its row: a click under its summary, on the card itself, opens or closes
      // it too.
      onClick={event => {
        if (event.target === event.currentTarget) actions.onSelect(open ? null : order.key);
      }}
    >
      <summary>
        <span className="thumb">
          {order.photo ? (
            <img src={order.photo} alt="" loading="lazy" referrerPolicy="no-referrer" />
          ) : (
            <span className="no-photo" />
          )}
          {/* Which way the money went, as the title bar counts them: up for a sale, down for a purchase. */}
          {order.side && (
            <span
              className={`side-mark ${order.side}`}
              role="img"
              aria-label={'sale' === order.side ? 'Sale' : 'Purchase'}
            >
              {'sale' === order.side ? '↑' : '↓'}
            </span>
          )}
          <span className={`badge ${order.site}`} aria-hidden="true">
            {order.shop ? order.shop.charAt(0).toUpperCase() : SITES[order.site].initial}
          </span>
        </span>
        <span className="body">
          <span className="head">
            <span className="title">{order.title}</span>
            {undefined !== order.price && (
              <span
                className={order.side ? `price ${order.side}` : 'price'}
                title={
                  order.ignored
                    ? 'Ignored: not counted in the totals'
                    : refunded
                      ? `Paid ${rounded(order.price, order.currency)}, ${rounded(refunded, order.currency)} refunded`
                      : undefined
                }
              >
                {/* What it cost once refunded, the price paid struck beside it. */}
                <Amount cents={Math.max(0, order.price - refunded)} currency={order.currency} sign={signOf(order)} />
                {0 < refunded && (
                  <small>
                    <s>{rounded(order.price, order.currency)}</s>
                  </small>
                )}
                {undefined !== order.euros && order.currency && 'EUR' !== order.currency && (
                  <small>≈ {rounded(eurosOf(order) ?? order.euros)}</small>
                )}
              </span>
            )}
          </span>
          {/* The disc on the photo names Vinted, Leboncoin, eBay and Amazon; a shop's initial is not enough. */}
          <span className="who">
            {order.shop && <SiteName order={order} />}
            {withWhom(order)}
          </span>
          <span className="state">
            <span className="stage">{stageLabel(order)}</span>
            {note && <span className="note">{note}</span>}
            {order.ignored && <span className="ignored">Ignored</span>}
          </span>
          {pointLine}
          {/* The carrier's disc once there is one, then the four dashes. */}
          {stage && STEPS.includes(stage) && (
            <span className="progress-line">
              {carrier && <CarrierBadge carrier={carrier} alone />}
              <Progress stage={stage} />
            </span>
          )}
        </span>
        {0 < peeked.length && <Timeline order={order} steps={peeked} className="timeline peek" />}
      </summary>
      {open && !apart && <Details order={order} flip={flip} actions={actions} note={note} />}
    </details>
  );
});
