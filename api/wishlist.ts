import {handle, HttpError, json, readJson} from './_lib/http.js';
import {isOwner} from './_lib/owner.js';
import {
  addOffer,
  addWish,
  arrangeWishes,
  buyWish,
  checkPrices,
  editWish,
  notThatOrder,
  priceOffer,
  readWishes,
  removeOffer,
  removeWish,
} from './_lib/wishes.js';
import type {Bought} from './_lib/wishlist.js';

/** GET /api/wishlist: `{wishes, version}`, in your order, the newest first; with `?since=<version>`, no `wishes` when it is still that. */
export function GET(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');

    return json(await readWishes(new URL(request.url).searchParams.get('since')));
  });
}

const isText = (value: unknown, longest: number): value is string =>
  'string' === typeof value && 0 < value.trim().length && value.length <= longest;

const isPrice = (value: unknown): value is number =>
  Number.isInteger(value) && 0 < (value as number) && (value as number) < 100_000_000;

/** An order's key: never with spaces. */
const isKey = (value: unknown): value is string => 'string' === typeof value && /^\S{1,200}$/.test(value);

/** What you bought, as sent: the day, what you paid and the order, these two if known. */
const isBought = (value: unknown): value is Bought => {
  const {at, price, order} = (value ?? {}) as Partial<Bought>;

  return (
    'string' === typeof at &&
    /^\d{4}-\d{2}-\d{2}/.test(at) &&
    at.length <= 40 &&
    (undefined === price || isPrice(price)) &&
    (undefined === order || isKey(order))
  );
};

/**
 * POST /api/wishlist, one of (prices in cents); it answers the list anew:
 * - `{add, giftFor, book, author}`: something to want, by its name or a shop's link, and who it is a gift for, if
 *   anyone; `book: true` for a book, with its author if known;
 * - `{id, title, want, giftFor, photo, author}`: its name, the price you would buy it at (null: none), who it is for
 *   (null: you), a picture's address (null: a shop's, or one found by its name), a book's author (left out: as it was);
 * - `{id, link}`: a shop's page for it, or a book's on Goodreads;
 * - `{id, offer, price}`: the price you saw on one of its links; `{id, offer, remove: true}`: that link goes;
 * - `{id, check: true}`: reads its links again;
 * - `{id, bought: {at, price, order}}`: you have it, bought that day (`price` and `order`, its key, if known), or you
 *   want it again (`bought: null`); `{id, notBought: <order key>}`: that order is not it;
 * - `{id, remove: true}`: it leaves the list;
 * - `{order: [id, ...]}`: the list in your order; with `{id, giftFor, book}`, that one is now for someone else (null:
 *   you), and a book or not (left out: as it was).
 */
export function POST(request: Request) {
  return handle(async () => {
    if (!isOwner(request)) throw new HttpError(401, 'Sign in with your Colisée key');
    const {
      add,
      id,
      title,
      want,
      giftFor,
      photo,
      link,
      offer,
      price,
      remove,
      check,
      order,
      bought,
      notBought,
      book,
      author,
    } = await readJson(request);
    const person = isText(giftFor, 40) ? giftFor.trim() : null;
    const writer = isText(author, 200) ? author.trim() : null;
    if (isText(add, 2000)) {
      await addWish(add.trim(), {
        ...(person ? {giftFor: person} : {}),
        ...(true === book ? {book, ...(writer ? {author: writer} : {})} : {}),
      });
    } else if (Array.isArray(order)) {
      if (!order.every(each => isText(each, 60))) throw new HttpError(400, 'Expected the ids in order');
      await arrangeWishes(
        order,
        isText(id, 60) ? {id, giftFor: person, ...('boolean' === typeof book ? {book} : {})} : undefined,
      );
    } else if (!isText(id, 60)) {
      throw new HttpError(400, 'Expected {add} or {id, ...}');
    } else if (isText(offer, 60) && true === remove) {
      await removeOffer(id, offer);
    } else if (isText(offer, 60) && isPrice(price)) {
      await priceOffer(id, offer, price);
    } else if (undefined === offer && true === remove) {
      await removeWish(id);
    } else if (null === bought) {
      await buyWish(id, null);
    } else if (isBought(bought)) {
      const {at, price: paid, order: key} = bought;
      await buyWish(id, {at, ...(paid ? {price: paid} : {}), ...(key ? {order: key} : {})});
    } else if (isKey(notBought)) {
      await notThatOrder(id, notBought);
    } else if (isText(link, 2000)) {
      await addOffer(id, link);
    } else if (true === check) {
      await checkPrices(id);
    } else if (isText(title, 200) && (null === want || isPrice(want))) {
      const picture = isText(photo, 2000) ? photo.trim() : null;
      if (picture && !/^https:\/\/\S+$/.test(picture)) throw new HttpError(400, 'Expected the address of a picture');
      await editWish(id, {
        title: title.trim(),
        want,
        giftFor: person,
        photo: picture,
        ...(undefined === author ? {} : {author: writer}),
      });
    } else {
      throw new HttpError(400, 'Nothing to change in that');
    }

    return json(await readWishes());
  });
}
