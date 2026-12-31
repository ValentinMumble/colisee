import {useEffect, useMemo, useState, type FormEvent, type ReactNode} from 'react';
import {goodreadsOf, type Offer, type Wish} from '../api/_lib/wishlist.ts';
import type {Order} from '../api/_lib/orders.ts';
import {Arrange} from './Arrange.tsx';
import {guessesOf, type Guess} from './bought.ts';
import {Codes} from './Codes.tsx';
import {useData} from './data.ts';
import {Chevron, useFold} from './fold.tsx';
import {centsTyped, day, typedOf} from './format.ts';
import {Amount, Away} from './marks.tsx';
import {ProblemNotice} from './Notices.tsx';
import {useRefresh} from './refresh.ts';
import {outside, siteName, SITES} from './sites.ts';
import {
  bestOf,
  booksOf,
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
  thingsOf,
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

/** To a book's page on Goodreads. */
const Goodreads = ({wish}: {wish: Wish}) =>
  wish.book && (
    <a href={goodreadsOf({...wish, title: namedOf(wish.title).name})} {...outside}>
      Goodreads
      <Away />
    </a>
  );

type LineFormProps = {
  /** What the field asks for, also its name for a screen reader. */
  label: string;
  save: string;
  money?: boolean;
  /** Can be saved empty. */
  optional?: boolean;
  /** Saves what was typed: the field empties, or closes, once it did. */
  onSave: (typed: string) => Promise<boolean>;
  onClose?: () => void;
};

/** One field and its button: a name or link to add, a shop's link, a price seen. */
const LineForm = ({label, save, money = false, optional = false, onSave, onClose}: LineFormProps) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = text.trim() ? !money || undefined !== centsTyped(text) : optional;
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
        autoFocus={Boolean(onClose) && !optional}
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

/** A book to add: its title (or a shop's link), and who wrote it, if you know. */
const BookForm = ({onClose}: {onClose: () => void}) => {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = Boolean(title.trim());
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    const saved = await changeWishes({add: title.trim(), book: true, author: author.trim() || null});
    setBusy(false);
    if (saved) onClose();
  };

  return (
    <form
      className="number-form wish-form book"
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
        placeholder="Title, or a link"
        aria-label="The book's title, or its link in a shop or on Goodreads"
        maxLength={2000}
        autoComplete="off"
        spellCheck={false}
        autoFocus
      />
      <input
        className="typed"
        type="text"
        value={author}
        onChange={event => setAuthor(event.target.value)}
        placeholder="Author"
        aria-label="Author"
        maxLength={200}
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" className="save" disabled={!ready || busy}>
        {busy ? 'Saving…' : 'Add'}
      </button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
    </form>
  );
};

/** Its name, a book's author, your price (left empty: none), who it is a gift for (left empty: you), a picture (left empty: found). */
const EditForm = ({wish, first, onClose}: {wish: Wish; first: 'name' | 'price'; onClose: () => void}) => {
  const [title, setTitle] = useState(wish.title);
  const [author, setAuthor] = useState(wish.author ?? '');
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
      ...(wish.book ? {author: author.trim() || null} : {}),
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
      {wish.book && (
        <input
          className="typed"
          type="text"
          value={author}
          onChange={event => setAuthor(event.target.value)}
          placeholder="Author"
          aria-label="Author"
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
        />
      )}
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
  const [form, setForm] = useState<'link' | 'name' | 'price' | 'bought' | null>(null);
  const [checking, setChecking] = useState(false);
  const [sure, setSure] = useState(false);
  const best = bestOf(wish);
  const euros = best && eurosOfOffer(best);
  const {name} = namedOf(wish.title);
  const linked = 0 < wish.offers.length;
  const byline = wish.book && wish.author;
  const check = async () => {
    setChecking(true);
    await changeWishes({id: wish.id, check: true});
    setChecking(false);
  };

  return (
    <details className="order wish" data-state={stateOfWish(wish)} data-book={wish.book} open={open}>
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
          {(byline || best) && (
            <span className="who">
              {byline}
              {byline && best && ' · '}
              {best && (
                <>
                  {shopName(best)}
                  {best.seenAt && `, seen ${day(best.seenAt)}`}
                  {1 < wish.offers.length && ` · ${wish.offers.length} links`}
                </>
              )}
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
            <Goodreads wish={wish} />
          </p>
          {('link' === form || (!linked && null === form)) && (
            <LineForm
              label={wish.book ? "A shop's or Goodreads link" : "Paste a shop's link"}
              save="Add"
              onSave={typed => changeWishes({id: wish.id, link: typed})}
              onClose={linked ? () => setForm(null) : undefined}
            />
          )}
          {('name' === form || 'price' === form) && (
            <EditForm key={form} wish={wish} first={form} onClose={() => setForm(null)} />
          )}
          {'bought' === form && (
            <LineForm
              label="Paid, € (optional)"
              save="Bought it"
              money
              optional
              onSave={typed =>
                changeWishes({id: wish.id, bought: {at: new Date().toISOString(), price: centsTyped(typed)}})
              }
              onClose={() => setForm(null)}
            />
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
            <button type="button" onClick={() => setForm('bought' === form ? null : 'bought')}>
              Bought it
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

/** A purchase that looks like something you want: you say whether it is. */
const BoughtNotice = ({
  guess: {wish, order, title, price},
  onOpen,
}: {
  guess: Guess;
  onOpen: (order: string) => void;
}) => {
  const [busy, setBusy] = useState(false);
  const say = async (said: object) => {
    setBusy(true);
    await changeWishes({id: wish.id, ...said});
    setBusy(false);
  };

  return (
    <div className="notice bought">
      <p>
        Did you buy <b>{namedOf(wish.title).name}</b>?{' '}
        <button type="button" className="to-order" onClick={() => onOpen(order.key)}>
          {title}
        </button>
        , {siteName(order)}, {day(order.createdAt)}
        {undefined !== price && (
          <>
            , <Amount cents={price} />
          </>
        )}
      </p>
      <p className="says">
        <button
          type="button"
          className="save"
          disabled={busy}
          onClick={() => void say({bought: {at: order.createdAt, price: price || undefined, order: order.key}})}
        >
          Bought it
        </button>
        <button type="button" disabled={busy} onClick={() => void say({notBought: order.key})}>
          Not this one
        </button>
      </p>
    </div>
  );
};

type BoughtRowProps = {wish: Wish; order?: Order; open: boolean; onToggle: () => void; onOpen: (order: string) => void};

/** Something you wanted and have now: what you paid, against the price you had in mind. */
const BoughtRow = ({wish, order, open, onToggle, onOpen}: BoughtRowProps) => {
  const [sure, setSure] = useState(false);
  const {at, price} = wish.bought ?? {};

  return (
    <details className="order wish" data-state="bought" data-book={wish.book} open={open}>
      <summary
        onClick={event => {
          event.preventDefault();
          onToggle();
        }}
      >
        <span className="thumb">
          <Picture wish={wish} />
        </span>
        <span className="body">
          <span className="head">
            <span className="title">{namedOf(wish.title).name}</span>
            <span className="price">
              {undefined !== price && <Amount cents={price} />}
              {undefined !== wish.want && (
                <small>
                  wanted <Amount cents={wish.want} />
                </small>
              )}
            </span>
          </span>
          <span className="who">
            {wish.book && wish.author && `${wish.author} · `}
            {order && `${siteName(order)}, `}
            {day(at)}
            {wish.giftFor && ` · for ${wish.giftFor}`}
          </span>
        </span>
      </summary>
      {open && (
        <p className="links">
          <Goodreads wish={wish} />
          {order && (
            <button type="button" onClick={() => onOpen(order.key)}>
              See the order
            </button>
          )}
          <button type="button" onClick={() => void changeWishes({id: wish.id, bought: null})}>
            Not bought
          </button>
          <button
            type="button"
            onBlur={() => setSure(false)}
            onClick={() => (sure ? void changeWishes({id: wish.id, remove: true}) : setSure(true))}
          >
            {sure ? 'Remove it?' : 'Remove'}
          </button>
        </p>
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

type FoldingProps = {
  title: string;
  count: number;
  compact?: boolean;
  /** At the end of the heading. */
  action?: ReactNode;
  /** Under the heading, there even when folded. */
  form?: ReactNode;
  children: ReactNode;
};

/** A section whose heading folds its rows away, until you tap it again. */
const FoldingSection = ({title, count, compact, action, form, children}: FoldingProps) => {
  const [isFolded, toggle] = useFold(title);

  return (
    <section className={compact ? 'section compact' : 'section'}>
      <h2>
        <button type="button" className="fold" aria-expanded={!isFolded} onClick={toggle}>
          {title} {0 < count && <span className="count">{count}</span>}
          <Chevron />
        </button>
        {action}
      </h2>
      {form}
      <div className="orders">{!isFolded && children}</div>
    </section>
  );
};

type SectionProps = {
  title: string;
  wishes: Wish[];
  compact?: boolean;
  /** Who the section's gifts are for: one can be added to it. */
  person?: string;
  /** Your books: there even when empty, with a form to add one. */
  books?: boolean;
  opened: string | null;
  onOpen: (id: string | null) => void;
};

const Section = ({title, wishes, compact, person, books, opened, onOpen}: SectionProps) => {
  const [adding, setAdding] = useState(false);
  if (0 === wishes.length && !books) return null;

  return (
    <FoldingSection
      title={title}
      count={wishes.length}
      compact={compact}
      action={
        (person || books) && (
          <button type="button" className="add-gift" onClick={() => setAdding(!adding)}>
            {books ? '+ Add book' : '+ Add'}
          </button>
        )
      }
      form={
        adding &&
        (person ? (
          <LineForm
            label={`A gift for ${person}, or its link`}
            save="Add"
            onSave={typed => changeWishes({add: typed, giftFor: person})}
            onClose={() => setAdding(false)}
          />
        ) : (
          <BookForm onClose={() => setAdding(false)} />
        ))
      }
    >
      {wishes.map(wish => (
        <WishRow
          key={wish.id}
          wish={wish}
          open={opened === wish.id}
          onToggle={() => onOpen(opened === wish.id ? null : wish.id)}
        />
      ))}
    </FoldingSection>
  );
};

/** In the title bar: how many things you want, and what those with a price cost at their best. */
export const WishlistTotals = () => {
  const wishes = useWishes().wishes?.filter(wish => !wish.bought);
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

/**
 * What you want to buy, by what to do about it, then your books, then the gifts, a section for each person, then what you bought.
 * `onOpen` shows an order.
 */
export function Wishlist({onOpen}: {onOpen: (order: string) => void}) {
  const {wishes: all, problem} = useWishes();
  const {orders} = useData();
  const [opened, setOpened] = useState<string | null>(null);
  const [arranging, setArranging] = useState(false);
  useEffect(() => {
    void loadWishes();
  }, []);
  useRefresh(reloadWishes);
  const guesses = useMemo(() => guessesOf(all ?? [], orders ?? []), [all, orders]);
  if (null === all) return null;
  const wishes = all.filter(wish => !wish.bought);
  const bought = all
    .filter(wish => wish.bought)
    .sort((one, other) => String(other.bought?.at).localeCompare(String(one.bought?.at)));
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
      <Codes onOpen={onOpen} />
      <ProblemNotice problem={problem} what="wishlist" />
      <LineForm label="What you want, or its link" save="Add" onSave={typed => changeWishes({add: typed})} />
      {1 < wishes.length && (
        <button type="button" className="to-arrange" onClick={() => setArranging(true)}>
          Arrange
        </button>
      )}
      {guesses.map(guess => (
        <BoughtNotice key={`${guess.wish.id} ${guess.order.key}`} guess={guess} onOpen={onOpen} />
      ))}
      {WISH_STATES.map(state => (
        <Section
          key={state}
          title={TITLES[state]}
          wishes={thingsOf(wishes).filter(wish => stateOfWish(wish) === state)}
          compact={'none' === state}
          opened={opened}
          onOpen={setOpened}
        />
      ))}
      <Section title="Books" wishes={booksOf(wishes)} compact books opened={opened} onOpen={setOpened} />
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
      {0 < bought.length && (
        <FoldingSection title="Bought" count={bought.length} compact>
          {bought.map(wish => (
            <BoughtRow
              key={wish.id}
              wish={wish}
              order={orders?.find(order => order.key === wish.bought?.order)}
              open={opened === wish.id}
              onToggle={() => setOpened(opened === wish.id ? null : wish.id)}
              onOpen={onOpen}
            />
          ))}
        </FoldingSection>
      )}
    </div>
  );
}
