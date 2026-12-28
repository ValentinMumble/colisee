import {useEffect, useState, type FormEvent} from 'react';
import type {Offer, Wish} from '../api/_lib/wishlist.ts';
import {Arrange} from './Arrange.tsx';
import {centsTyped, day, typedOf} from './format.ts';
import {Amount, Away} from './marks.tsx';
import {ProblemNotice} from './Notices.tsx';
import {useRefresh} from './refresh.ts';
import {outside, SITES} from './sites.ts';
import {
  bestOf,
  changeWishes,
  eurosOfOffer,
  giftsOf,
  loadWishes,
  namedOf,
  picturesOf,
  rankedOffers,
  reloadWishes,
  rowsToArrange,
  searchesFor,
  stateOfWish,
  useWishes,
  WISH_STATES,
  type WishState,
} from './wishes.ts';
import './wishlist.css';

const shopName = (offer: Offer) => (offer.site ? SITES[offer.site].name : offer.shop);

/** A shop's disc: the site's initial in its colour, or the first letter of another shop. */
const ShopBadge = ({offer}: {offer: Offer}) => (
  <span className={`badge ${offer.site ?? 'shop'}`} aria-hidden="true">
    {offer.site ? SITES[offer.site].initial : offer.shop[0].toUpperCase()}
  </span>
);

/** Its picture (yours, a shop's or one found by its name), else the name's emoji or first letter. */
export const Picture = ({wish}: {wish: Wish}) => {
  const [broken, setBroken] = useState<string[]>([]);
  const photo = picturesOf(wish).find(each => !broken.includes(each));
  const {emoji, name} = namedOf(wish.title);

  return photo ? (
    <img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken([...broken, photo])} />
  ) : (
    <span className="no-photo letter" aria-hidden="true">
      {emoji ?? name[0]?.toUpperCase()}
    </span>
  );
};

type LineFormProps = {
  /** What the field asks for, also its name for a screen reader. */
  label: string;
  save: string;
  money?: boolean;
  /** Saves what was typed: the field empties, or closes, once it did. */
  onSave: (typed: string) => Promise<boolean>;
  onClose?: () => void;
};

/** One field and its button: a name or link to add, a shop's link, a price seen. */
const LineForm = ({label, save, money = false, onSave, onClose}: LineFormProps) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = money ? undefined !== centsTyped(text) : Boolean(text.trim());
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    const saved = await onSave(text.trim());
    setBusy(false);
    if (!saved) return;
    setText('');
    onClose?.();
  };

  return (
    <form
      className="number-form wish-form"
      onSubmit={submit}
      onKeyDown={event => {
        if ('Escape' === event.key) onClose?.();
      }}
    >
      <input
        className={money ? 'money' : 'typed'}
        type="text"
        inputMode={money ? 'decimal' : undefined}
        value={text}
        onChange={event => setText(event.target.value)}
        placeholder={label}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        autoFocus={Boolean(onClose)}
      />
      <button type="submit" className="save" disabled={!ready || busy}>
        {busy ? 'Saving…' : save}
      </button>
      {onClose && (
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      )}
    </form>
  );
};

/** Its name, your price (left empty: none), who it is a gift for (left empty: you), a picture (left empty: found). */
const EditForm = ({wish, first, onClose}: {wish: Wish; first: 'name' | 'price'; onClose: () => void}) => {
  const [title, setTitle] = useState(wish.title);
  const [want, setWant] = useState(undefined === wish.want ? '' : typedOf(wish.want));
  const [giftFor, setGiftFor] = useState(wish.giftFor ?? '');
  const [photo, setPhoto] = useState(wish.photo ?? '');
  const price = centsTyped(want);
  const ready = Boolean(title.trim()) && (!want.trim() || undefined !== price);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    const change = {
      id: wish.id,
      title: title.trim(),
      want: price ?? null,
      giftFor: giftFor.trim() || null,
      photo: photo.trim() || null,
    };
    if (await changeWishes(change)) onClose();
  };

  return (
    <form
      className="number-form wish-form edit"
      onSubmit={submit}
      onKeyDown={event => {
        if ('Escape' === event.key) onClose();
      }}
    >
      <input
        className="typed"
        type="text"
        value={title}
        onChange={event => setTitle(event.target.value)}
        aria-label="Name"
        maxLength={200}
        autoComplete="off"
        autoFocus={'name' === first}
      />
      <input
        className="money"
        type="text"
        inputMode="decimal"
        value={want}
        onChange={event => setWant(event.target.value)}
        placeholder="Your price, €"
        aria-label="The price you would buy it at, in euros"
        autoComplete="off"
        autoFocus={'price' === first}
      />
      <input
        className="gift-for"
        type="text"
        value={giftFor}
        onChange={event => setGiftFor(event.target.value)}
        placeholder="Gift for…"
        aria-label="Who it is a gift for, if not for you"
        maxLength={40}
        autoComplete="off"
      />
      <input
        className="typed"
        type="text"
        value={photo}
        onChange={event => setPhoto(event.target.value)}
        placeholder="Wrong picture? Paste an image address"
        aria-label="A picture's address"
        maxLength={2000}
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" className="save" disabled={!ready}>
        Save
      </button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
    </form>
  );
};

/** One shop's price, when it was seen, and its page; with none, a field to type the one you saw. */
const OfferLine = ({wish, offer, best}: {wish: Wish; offer: Offer; best: boolean}) => {
  const [typing, setTyping] = useState(false);
  const euros = eurosOfOffer(offer);
  // These two answer only a browser: the extension reads the ad when you open it on the Mac.
  const unread = 'vinted' === offer.site || 'leboncoin' === offer.site ? 'open it on your Mac' : 'no price on its page';
  const seen =
    offer.seenAt &&
    `${offer.gone ? 'gone' : offer.byYou ? 'you saw it' : offer.found ? 'found' : 'seen'} ${day(offer.seenAt)}`;

  return (
    <li className={best ? 'offer best' : offer.gone ? 'offer gone' : 'offer'}>
      <a href={offer.url} {...outside}>
        <ShopBadge offer={offer} />
        <span className="offer-shop">
          {shopName(offer)}
          <Away />
        </span>
      </a>
      <span className="offer-seen">{seen ?? unread}</span>
      <button type="button" className="offer-price" onClick={() => setTyping(!typing)} title="Type the price you saw">
        {undefined !== offer.price ? (
          <>
            <Amount cents={offer.price} currency={offer.currency} />
            {undefined !== offer.euros && undefined !== euros && (
              <small>
                <Amount cents={euros} />
              </small>
            )}
          </>
        ) : (
          '+ price'
        )}
      </button>
      <button
        type="button"
        className="offer-remove"
        aria-label={`Remove the ${shopName(offer)} link`}
        onClick={() => void changeWishes({id: wish.id, offer: offer.id, remove: true})}
      >
        ×
      </button>
      {typing && (
        <LineForm
          label="Price seen, €"
          save="Save"
          money
          onSave={typed => changeWishes({id: wish.id, offer: offer.id, price: centsTyped(typed)})}
          onClose={() => setTyping(false)}
        />
      )}
    </li>
  );
};

type RowProps = {wish: Wish; open: boolean; onToggle: () => void};

/** Something you want: its best price and where, against yours. It opens onto every shop's price, cheapest first. */
const WishRow = ({wish, open, onToggle}: RowProps) => {
  const [form, setForm] = useState<'link' | 'name' | 'price' | null>(null);
  const [checking, setChecking] = useState(false);
  const [sure, setSure] = useState(false);
  const best = bestOf(wish);
  const euros = best && eurosOfOffer(best);
  const {name} = namedOf(wish.title);
  const linked = 0 < wish.offers.length;
  const check = async () => {
    setChecking(true);
    await changeWishes({id: wish.id, check: true});
    setChecking(false);
  };

  return (
    <details className="order wish" data-state={stateOfWish(wish)} open={open}>
      <summary
        onClick={event => {
          event.preventDefault();
          onToggle();
        }}
      >
        <span className="thumb">
          <Picture wish={wish} />
          {best && <ShopBadge offer={best} />}
        </span>
        <span className="body">
          <span className="head">
            {/* Open, its name is what you tap to change it. */}
            {open ? (
              <button
                type="button"
                className="title rename"
                title="Change its name"
                onClick={event => {
                  event.preventDefault();
                  event.stopPropagation();
                  setForm('name' === form ? null : 'name');
                }}
              >
                {name}
              </button>
            ) : (
              <span className="title">{name}</span>
            )}
            <span className="price">
              {undefined !== euros ? (
                <Amount cents={euros} />
              ) : (
                <span className="to-find">{linked ? 'no price' : '+ link'}</span>
              )}
              {undefined !== wish.want && (
                <small>
                  want <Amount cents={wish.want} />
                </small>
              )}
            </span>
          </span>
          {best && (
            <span className="who">
              {shopName(best)}
              {best.seenAt && `, seen ${day(best.seenAt)}`}
              {1 < wish.offers.length && ` · ${wish.offers.length} links`}
            </span>
          )}
        </span>
      </summary>
      {open && (
        <>
          {linked && (
            <ol className="offers">
              {rankedOffers(wish).map(offer => (
                <OfferLine key={offer.id} wish={wish} offer={offer} best={offer === best} />
              ))}
            </ol>
          )}
          <p className="links">
            <span className="search-word">Search</span>
            {searchesFor(wish).map(search => (
              <a key={search.name} href={search.url} {...outside}>
                {search.name}
                <Away />
              </a>
            ))}
          </p>
          {('link' === form || (!linked && null === form)) && (
            <LineForm
              label="Paste a shop's link"
              save="Add"
              onSave={typed => changeWishes({id: wish.id, link: typed})}
              onClose={linked ? () => setForm(null) : undefined}
            />
          )}
          {('name' === form || 'price' === form) && (
            <EditForm key={form} wish={wish} first={form} onClose={() => setForm(null)} />
          )}
          <p className="links">
            {linked && (
              <button type="button" onClick={() => setForm('link' === form ? null : 'link')}>
                + Link
              </button>
            )}
            {linked && (
              <button type="button" disabled={checking} onClick={check}>
                {checking ? 'Checking…' : 'Check prices'}
              </button>
            )}
            {undefined === wish.want && (
              <button type="button" onClick={() => setForm('price' === form ? null : 'price')}>
                Set my price
              </button>
            )}
            <button type="button" onClick={() => setForm('name' === form ? null : 'name')}>
              Edit
            </button>
            <button
              type="button"
              onBlur={() => setSure(false)}
              onClick={() => (sure ? void changeWishes({id: wish.id, remove: true}) : setSure(true))}
            >
              {sure ? 'Remove it?' : 'Remove'}
            </button>
          </p>
        </>
      )}
    </details>
  );
};

/** Your own list's sections, by what to do. */
const TITLES: Record<WishState, string> = {
  buy: 'Buy now',
  target: 'Set your price',
  wait: 'Too dear',
  none: 'No price yet',
};

type SectionProps = {
  title: string;
  wishes: Wish[];
  compact?: boolean;
  /** Who the section's gifts are for: one can be added to it. */
  person?: string;
  opened: string | null;
  onOpen: (id: string | null) => void;
};

const Section = ({title, wishes, compact, person, opened, onOpen}: SectionProps) => {
  const [adding, setAdding] = useState(false);
  if (0 === wishes.length) return null;

  return (
    <section className={compact ? 'section compact' : 'section'}>
      <h2>
        {title} <span className="count">{wishes.length}</span>
        {person && (
          <button type="button" className="add-gift" onClick={() => setAdding(!adding)}>
            + Add
          </button>
        )}
      </h2>
      {adding && (
        <LineForm
          label={`A gift for ${person}, or its link`}
          save="Add"
          onSave={typed => changeWishes({add: typed, giftFor: person})}
          onClose={() => setAdding(false)}
        />
      )}
      <div className="orders">
        {wishes.map(wish => (
          <WishRow
            key={wish.id}
            wish={wish}
            open={opened === wish.id}
            onToggle={() => onOpen(opened === wish.id ? null : wish.id)}
          />
        ))}
      </div>
    </section>
  );
};

/** In the title bar: how many things you want, and what those with a price cost at their best. */
export const WishlistTotals = () => {
  const {wishes} = useWishes();
  if (!wishes?.length) return null;
  const prices = wishes.flatMap(wish => {
    const best = bestOf(wish);

    return best ? [eurosOfOffer(best) ?? 0] : [];
  });

  return (
    <span className="split" title={`The best prices of the ${prices.length} with one, added up`}>
      <span className="ends asking">
        <span>
          {0 < prices.length && (
            <b>
              <Amount cents={prices.reduce((total, price) => total + price, 0)} whole />{' '}
            </b>
          )}
          <span className="count">{wishes.length} wanted</span>
        </span>
      </span>
    </span>
  );
};

/** What you want to buy, by what to do about it, then the gifts, a section for each person. */
export function Wishlist() {
  const {wishes, problem} = useWishes();
  const [opened, setOpened] = useState<string | null>(null);
  const [arranging, setArranging] = useState(false);
  useEffect(() => {
    void loadWishes();
  }, []);
  useRefresh(reloadWishes);
  if (null === wishes) return null;
  if (arranging) {
    return (
      <div className="wishlist">
        <ProblemNotice problem={problem} what="wishlist" />
        <Arrange rows={rowsToArrange(wishes)} onDone={() => setArranging(false)} />
      </div>
    );
  }

  return (
    <div className="wishlist">
      <ProblemNotice problem={problem} what="wishlist" />
      <LineForm label="What you want, or its link" save="Add" onSave={typed => changeWishes({add: typed})} />
      {1 < wishes.length && (
        <button type="button" className="to-arrange" onClick={() => setArranging(true)}>
          Arrange
        </button>
      )}
      {WISH_STATES.map(state => (
        <Section
          key={state}
          title={TITLES[state]}
          wishes={wishes.filter(wish => !wish.giftFor && stateOfWish(wish) === state)}
          compact={'none' === state}
          opened={opened}
          onOpen={setOpened}
        />
      ))}
      {giftsOf(wishes).map(({person, gifts}) => (
        <Section
          key={`for ${person}`}
          title={`For ${person}`}
          wishes={gifts}
          person={person}
          opened={opened}
          onOpen={setOpened}
        />
      ))}
    </div>
  );
}
