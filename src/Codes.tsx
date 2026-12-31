import {useMemo, useState} from 'react';
import {codesToShow, isAllFolded, type ToShow} from './codes.ts';
import {CopyNumber} from './CopyNumber.tsx';
import {useData} from './data.ts';
import {Chevron, keepFolded, readFolded} from './fold.tsx';
import {unshouted} from './format.ts';
import {daysLeftOf, noteOf} from './order.ts';
import {useToday} from './today.ts';
import './codes.css';

/** The picture to have scanned, on white; a tap makes it as wide as the page, and small again. */
export const CodePicture = ({url}: {url: string}) => {
  const [large, setLarge] = useState(false);

  return (
    <button
      type="button"
      className={large ? 'code-picture large' : 'code-picture'}
      onClick={() => setLarge(!large)}
      aria-label={large ? 'Make the code smaller' : 'Make the code larger'}
    >
      <img src={url} alt="Code to have scanned" />
    </button>
  );
};

const Code = ({order, what, onOpen}: ToShow & {onOpen: (order: string) => void}) => {
  const place = order.point?.name ?? order.point?.address;
  const on = useToday();
  const note = noteOf(order, on);
  const left = 'collect' === what && daysLeftOf(order, on);

  return (
    <li data-what={what}>
      {order.codePicture && <CodePicture url={order.codePicture} />}
      <div className="code-words">
        {order.pickupCode && <CopyNumber number={order.pickupCode} what="code" />}
        <button type="button" className="code-order" onClick={() => onOpen(order.key)}>
          <b>{'collect' === what ? (place ? unshouted(place) : 'Ready to collect') : 'To drop off'}</b>
          <span>{order.title}</span>
          {left && <span className="days-left">{left}</span>}
          {'drop-off' === what && /^Send by /.test(note) && <span>{note}</span>}
        </button>
      </div>
    </li>
  );
};

/** The orders whose codes you folded away, on this device. */
const FOLDED_KEY = 'colisee.foldedCodes';

/**
 * On a phone, first on every list: the codes to show at a pick-up or drop-off point, while there are any. Its heading
 * folds them away, until another order's code comes.
 */
export const Codes = ({onOpen}: {onOpen: (order: string) => void}) => {
  const {orders} = useData();
  const codes = useMemo(() => codesToShow(orders ?? []), [orders]);
  const [folded, setFolded] = useState(() => readFolded(FOLDED_KEY));
  if (0 === codes.length) return null;
  const isFolded = isAllFolded(codes, folded);

  const toggle = () => {
    const next = isFolded ? [] : codes.map(({order}) => order.key);
    setFolded(next);
    keepFolded(FOLDED_KEY, next);
  };

  return (
    <section className="codes">
      <button type="button" className="codes-head" aria-expanded={!isFolded} onClick={toggle}>
        {1 === codes.length ? 'Code to show' : 'Codes to show'} <span>{codes.length}</span>
        <Chevron />
      </button>
      {!isFolded && (
        <ul>
          {codes.map(code => (
            <Code key={code.order.key} {...code} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </section>
  );
};
