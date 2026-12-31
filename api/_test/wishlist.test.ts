import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  adOf,
  goodreadsIn,
  goodreadsOf,
  linkIn,
  readShopPage,
  shopOf,
  wordsToFind,
  type Wish,
} from '../_lib/wishlist.js';

/** A stand-in for the shared Redis: hashes, as plain objects; a plain value is kept as `value`. */
const hashes: Record<string, Record<string, unknown>> = {};
vi.mock('@upstash/redis', () => ({
  Redis: class {
    get = async (key: string) => hashes[key]?.value ?? null;
    hget = async (key: string, field: string) => hashes[key]?.[field] ?? null;
    hgetall = async (key: string) => hashes[key] ?? null;
    hlen = async (key: string) => Object.keys(hashes[key] ?? {}).length;
    multi = () => {
      const work: (() => void)[] = [];
      const chain = {
        set: (key: string, value: unknown) => (work.push(() => (hashes[key] = {value})), chain),
        hset: (key: string, values: object) => (work.push(() => Object.assign((hashes[key] ??= {}), values)), chain),
        hdel: (key: string, field: string) => (work.push(() => delete hashes[key]?.[field]), chain),
        hincrby: (key: string, field: string, by: number) => (
          work.push(() => ((hashes[key] ??= {})[field] = Number(hashes[key][field] ?? 0) + by)),
          chain
        ),
        exec: async () => work.forEach(run => run()),
      };

      return chain;
    };
  },
}));

const {
  addFound,
  addOffer,
  addWish,
  arrangeWishes,
  buyWish,
  checkPrices,
  editWish,
  notThatOrder,
  priceOffer,
  readWishes,
  refuseAd,
  removeOffer,
  removeWish,
  saveAdRead,
  wantedAds,
} = await import('../_lib/wishes.js');

const {POST: change} = await import('../wishlist.js');

const page = (product: object, head = '') =>
  `<html><head>${head}<script type="application/ld+json">${JSON.stringify(product)}</script></head></html>`;

const LAMP = {
  '@type': 'Product',
  name: 'Desk lamp',
  image: ['/lamp.jpg'],
  offers: {'@type': 'Offer', price: '49.90', priceCurrency: 'EUR', availability: 'https://schema.org/InStock'},
};

describe('readShopPage', () => {
  const url = 'https://www.example.com/lamp';

  it("reads a product's price, picture and name from its data", () => {
    expect(readShopPage(page(LAMP), url)).toEqual({
      price: 4990,
      currency: 'EUR',
      photo: 'https://www.example.com/lamp.jpg',
      title: 'Desk lamp',
    });
  });

  it('finds the product among other things, and takes its cheapest offer still to be had', () => {
    const offer = (price: number, stock: string) => ({
      price,
      priceCurrency: 'GBP',
      availability: `schema.org/${stock}`,
    });
    const graph = {
      '@graph': [
        {'@type': 'WebPage'},
        {...LAMP, offers: [offer(30, 'OutOfStock'), offer(45, 'InStock'), offer(60, 'InStock')]},
      ],
    };

    expect(readShopPage(page(graph), url)).toMatchObject({price: 4500, currency: 'GBP'});
  });

  it('says a product is gone when nothing is in stock', () => {
    const sold = {...LAMP, offers: {...LAMP.offers, availability: 'https://schema.org/SoldOut'}};

    expect(readShopPage(page(sold), url)).toMatchObject({price: 4990, gone: true});
  });

  it("falls back on the tags for shared links, and drops the shop's name from the title", () => {
    const html =
      '<meta property="og:title" content="Desk lamp | Example"><meta content="12,50" property="product:price:amount">';

    expect(readShopPage(html, url)).toEqual({price: 1250, currency: 'EUR', title: 'Desk lamp'});
  });

  it('gives nothing for a page that says nothing', () => {
    expect(readShopPage('<html><title>Are you a robot?</title></html>', url)).toEqual({});
  });
});

describe('linkIn and shopOf', () => {
  it('takes the link out of shared words, without its trackers', () => {
    expect(linkIn('Look: http://www.vinted.fr/items/1-lamp?utm_source=x&size=2 !')).toBe(
      'https://www.vinted.fr/items/1-lamp?size=2',
    );
  });

  it('refuses an address that is not a public page', () => {
    for (const text of [
      'a lamp',
      'http://127.0.0.1/x',
      'http://[::1]/',
      'http://localhost:3000',
      'https://pi.local/x',
    ]) {
      expect(linkIn(text)).toBeUndefined();
    }
  });

  it('tells an ad by its number', () => {
    expect(adOf('https://www.leboncoin.fr/ad/lamps/42')).toBe('leboncoin:42');
    expect(adOf('https://www.leboncoin.fr/vi/42.htm')).toBe('leboncoin:42');
    expect(adOf('https://www.vinted.fr/catalog?search_text=lamp')).toBeUndefined();
    expect(adOf('https://www.example.com/items/42')).toBeUndefined();
  });

  it('names the shop', () => {
    expect(shopOf('https://www.amazon.co.uk/dp/1')).toEqual({shop: 'amazon.co.uk', site: 'amazon'});
    expect(shopOf('https://shop.example.com/1')).toEqual({shop: 'shop.example.com'});
  });
});

describe('the wishlist', () => {
  const answers: Record<string, () => Response> = {};
  const only = async (): Promise<Wish> => ((await readWishes()).wishes ?? [])[0];

  beforeEach(() => {
    process.env.KV_REST_API_URL = 'https://example.com';
    process.env.KV_REST_API_TOKEN = 'made-up';
    for (const key of Object.keys(hashes)) delete hashes[key];
    for (const key of Object.keys(answers)) delete answers[key];
    vi.stubGlobal('fetch', async (url: string) => answers[url]?.() ?? new Response('', {status: 403}));
  });

  it('adds something by its name, then a link with its price', async () => {
    answers['https://www.example.com/lamp'] = () => new Response(page(LAMP));
    await addWish('💡 Lamp');
    const {id} = await only();
    await addOffer(id, 'https://www.example.com/lamp');
    await editWish(id, {title: '💡 Lamp', want: 4000, giftFor: null, photo: null});

    expect(await only()).toMatchObject({title: '💡 Lamp', want: 4000, offers: [{shop: 'example.com', price: 4990}]});
  });

  it('keeps who a gift is for, until you say it is yours', async () => {
    await addWish('Puzzle', {giftFor: 'Sam'});
    const {id} = await only();
    expect(await only()).toMatchObject({title: 'Puzzle', giftFor: 'Sam'});
    await editWish(id, {title: 'Puzzle', want: null, giftFor: null, photo: 'https://example.com/puzzle.jpg'});
    expect((await only()).photo).toBe('https://example.com/puzzle.jpg');
    await editWish(id, {title: 'Puzzle', want: null, giftFor: null, photo: null});

    expect((await only()).giftFor).toBeUndefined();
  });

  it("names something added by its link after the shop's page", async () => {
    answers['https://www.example.com/lamp'] = () => new Response(page(LAMP));
    await addWish('https://www.example.com/lamp');

    expect(await only()).toMatchObject({title: 'Desk lamp', offers: [{price: 4990}]});
  });

  it('keeps the price you typed when the shop refuses to be read', async () => {
    await addWish('https://www.leboncoin.fr/ad/lamps/1');
    const {id, offers} = await only();
    expect(offers[0]).toMatchObject({site: 'leboncoin'});
    expect(offers[0].price).toBeUndefined();
    await priceOffer(id, offers[0].id, 2500);
    await checkPrices(id);

    expect((await only()).offers[0]).toMatchObject({price: 2500, byYou: true});
  });

  it('takes the price of an ad you opened, from any address of that ad', async () => {
    await addWish('https://www.vinted.fr/items/123-lamp?size=2');
    expect((await wantedAds()).ids).toEqual(['vinted:123']);
    const photo = 'https://images1.vinted.net/lamp.jpg';

    expect(await saveAdRead('https://www.vinted.fr/items/123', {price: 1500, photo})).toBe(1);
    expect((await only()).offers[0]).toMatchObject({price: 1500, currency: 'EUR', photo});
    expect(await saveAdRead('https://www.vinted.fr/items/123', {price: 1500, gone: true})).toBe(1);
    expect((await only()).offers[0]).toMatchObject({price: 1500, gone: true});
  });

  it('adds an ad the extension found, once, and not again after you take it off', async () => {
    await addWish('Lava lamp');
    const {id} = await only();
    const url = 'https://www.vinted.fr/items/123';
    expect(await addFound(id, url, {price: 4500})).toBe(true);
    expect(await addFound(id, `${url}-lava-lamp`, {price: 4500})).toBe(true);
    const {offers} = await only();
    expect(offers).toMatchObject([{url, price: 4500, found: true}]);
    expect((await wantedAds()).wishes).toMatchObject([{id, title: 'Lava lamp', near: 4500}]);
    await removeOffer(id, offers[0].id);

    expect((await wantedAds()).wishes[0].refused).toEqual(['vinted:123']);
  });

  it('does not add a sold ad, and remembers one you said is not it', async () => {
    await addWish('Lava lamp');
    const {id} = await only();
    const url = 'https://www.leboncoin.fr/ad/lamps/42';
    expect(await addFound(id, url, {price: 4500, gone: true})).toBe(false);
    await addFound(id, url, {price: 4500});
    await refuseAd(id, url);

    expect(await only()).toMatchObject({offers: [], refused: ['leboncoin:42']});
  });

  it('leaves alone an ad that is not on the list, or read with nothing in it', async () => {
    await addWish('https://www.leboncoin.fr/ad/lamps/1');

    expect(await saveAdRead('https://www.leboncoin.fr/ad/lamps/2', {price: 1500})).toBe(0);
    expect(await saveAdRead('https://www.leboncoin.fr/ad/lamps/1', {price: '15'})).toBe(0);
    expect((await only()).offers[0].price).toBeUndefined();
  });

  it('marks an offer gone when its page is no longer there', async () => {
    const link = 'https://www.example.com/lamp';
    answers[link] = () => new Response(page(LAMP));
    await addWish(link);
    answers[link] = () => new Response('', {status: 404});
    await checkPrices((await only()).id);

    expect((await only()).offers[0]).toMatchObject({price: 4990, gone: true});
  });

  it('moves its version with each change, and leaves the list out for a page that has it', async () => {
    await addWish('Lamp');
    const {version} = await readWishes();
    expect(await readWishes(version)).toEqual({version});
    await removeWish((await only()).id);

    expect(await readWishes(version)).toEqual({version: String(Number(version) + 1), wishes: []});
  });

  it('keeps your order, what you add next first, and moves one to someone', async () => {
    const list = async () => (await readWishes()).wishes ?? [];
    for (const title of ['Lamp', 'Chair', 'Puzzle']) await addWish(title);
    const idOf = async (title: string) => (await list()).find(wish => wish.title === title)?.id ?? '';
    const [lamp, chair, puzzle] = [await idOf('Lamp'), await idOf('Chair'), await idOf('Puzzle')];
    await arrangeWishes([chair, lamp, puzzle], {id: puzzle, giftFor: 'Sam'});
    await addWish('Bike');

    expect((await list()).map(({title, giftFor}) => [title, giftFor])).toEqual([
      ['Bike', undefined],
      ['Chair', undefined],
      ['Lamp', undefined],
      ['Puzzle', 'Sam'],
    ]);
  });

  it('keeps a book with its author, also when an older page saves it without', async () => {
    await addWish('The Glass Harbour', {book: true, author: 'Ada Marlow and Sam Reed'});
    const {id} = await only();
    expect(await only()).toMatchObject({title: 'The Glass Harbour', book: true, author: 'Ada Marlow and Sam Reed'});
    expect((await wantedAds()).wishes[0].title).toBe('The Glass Harbour Marlow');
    await editWish(id, {title: 'The Glass Harbor', want: 800, giftFor: null, photo: null});
    expect(await only()).toMatchObject({book: true, author: 'Ada Marlow and Sam Reed', want: 800});
    await editWish(id, {title: 'The Glass Harbor', want: 800, giftFor: null, photo: null, author: null});

    expect(await only()).not.toHaveProperty('author');
  });

  it('moves a book among your things and back, and to someone as a book', async () => {
    await addWish('The Glass Harbour', {book: true, author: 'Ada Marlow'});
    const {id} = await only();
    await arrangeWishes([id], {id, giftFor: 'Sam'});
    expect(await only()).toMatchObject({giftFor: 'Sam', book: true});
    await arrangeWishes([id], {id, giftFor: null, book: false});
    expect(await only()).not.toHaveProperty('book');
    await arrangeWishes([id], {id, giftFor: null, book: true});

    expect(await only()).toMatchObject({book: true, author: 'Ada Marlow'});
  });

  it('looks for a book by its title and one last name', () => {
    expect(wordsToFind({title: 'Tide', book: true, author: 'A. Marlow, S. Reed'})).toBe('Tide Marlow');
    expect(wordsToFind({title: 'Tide', book: true})).toBe('Tide');
    expect(wordsToFind({title: 'Lamp', author: 'Ada Marlow'})).toBe('Lamp');
  });

  it("takes a Goodreads link as the book's page there, never as a shop", async () => {
    const page = 'https://www.goodreads.com/book/show/42';
    await addWish(`${page}.The_Glass_Harbour?from_search=true`, {author: 'Ada Marlow'});
    const {id} = await only();
    expect(await only()).toMatchObject({book: true, author: 'Ada Marlow', goodreads: page, offers: []});
    await addOffer(id, 'https://www.goodreads.com/en/book/show/43-the-glass-harbour');

    expect(await only()).toMatchObject({goodreads: 'https://www.goodreads.com/book/show/43', offers: []});
    expect(goodreadsIn('https://www.goodreads.com/list/show/42')).toBeUndefined();
    expect(goodreadsIn('https://notgoodreads.com/book/show/42')).toBeUndefined();
  });

  it('goes to a book on Goodreads by its title and one last name, until you give its page', () => {
    const book = {title: 'Tide & Salt', book: true as const, author: 'Ada Marlow and Sam Reed'};

    expect(goodreadsOf(book)).toBe('https://www.goodreads.com/book/title?id=Tide+%26+Salt&author=Marlow');
    expect(goodreadsOf({...book, goodreads: 'https://www.goodreads.com/book/show/42'})).toContain('/show/42');
  });

  it('takes a link away', async () => {
    await addWish('https://www.example.com/lamp');
    const {id, offers} = await only();
    await removeOffer(id, offers[0].id);

    expect((await only()).offers).toEqual([]);
  });
});

describe('what you bought', () => {
  beforeEach(() => {
    for (const key of Object.keys(hashes)) delete hashes[key];
  });
  const only = async () => (await readWishes()).wishes![0];

  it('stays with what you paid, and the extension looks for it no more', async () => {
    await addWish('Desk lamp');
    const {id} = await only();
    await notThatOrder(id, 'vinted:1');
    await buyWish(id, {at: '2026-12-12', price: 4500, order: 'vinted:2'});

    expect(await only()).toMatchObject({
      bought: {at: '2026-12-12', price: 4500, order: 'vinted:2'},
      notBought: ['vinted:1'],
    });
    expect((await wantedAds()).wishes).toEqual([]);

    await buyWish(id, null);
    expect(await only()).not.toHaveProperty('bought');
    expect((await wantedAds()).wishes).toHaveLength(1);
  });

  it('is taken only with a day, and a price and an order that can be', async () => {
    await addWish('Desk lamp');
    const {id} = await only();
    process.env.COLISEE_LOCAL = '1';
    const send = async (body: object) =>
      (
        await change(
          new Request('http://127.0.0.1/api/wishlist', {method: 'POST', body: JSON.stringify({id, ...body})}),
        )
      ).status;

    expect(await send({bought: {at: '2026-12-12', price: -5}})).toBe(400);
    expect(await send({bought: {price: 500}})).toBe(400);
    expect(await send({bought: {at: '2026-12-12', order: 'two words'}})).toBe(400);
    expect(await only()).not.toHaveProperty('bought');
    expect(await send({bought: {at: '2026-12-12'}})).toBe(200);
    expect((await only()).bought).toEqual({at: '2026-12-12'});
  });
});
