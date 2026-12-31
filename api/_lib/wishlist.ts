import {cents, isObject, moneyOf, textOf, type Json} from './parse.js';
import {siteAt, type Site} from './sites.js';

/** A shop's page for something you want: its price as last seen, by Colisée on the page or by you. */
export type Offer = {
  id: string;
  url: string;
  /** The site's name when Colisée knows it is one of `Site`; else `shop` alone names it ("thomann.fr"). */
  site?: Site;
  shop: string;
  price?: number;
  currency?: string;
  /** The price in euros, when it is in another currency. */
  euros?: number;
  /** When the price (or that it is gone) was seen. */
  seenAt?: string;
  /** You typed the price: the page gave none. */
  byYou?: boolean;
  /** The extension found it: an ad you opened that is this. */
  found?: boolean;
  photo?: string;
  /** Sold, out of stock, or its page is no longer there. */
  gone?: boolean;
};

/**
 * Something you want to buy. `want`: the price you would buy it at, in cents. `giftFor`: who it is for, if not you.
 * `photo`: a picture you gave, over the shops' and the one found by its name. `refused`: the ads you took off it
 * (`adOf`), which the extension does not put back. `book`: a book, in a section of its own, with its `author`
 * and its page on Goodreads when you gave it (else `goodreadsOf` finds it).
 */
export type Wish = {
  id: string;
  title: string;
  book?: true;
  author?: string;
  goodreads?: string;
  want?: number;
  giftFor?: string;
  photo?: string;
  refused?: string[];
  addedAt: string;
  /** You have it: when you bought it, what you paid in euros, and its order's key when Colisée has it. */
  bought?: Bought;
  /** The orders you said are not it, by key. */
  notBought?: string[];
  offers: Offer[];
};

export type Bought = {at: string; price?: number; order?: string};

type Named = Pick<Wish, 'title' | 'book' | 'author'>;

/** The last name of a book's first author. */
const lastNameOf = ({book, author}: Named): string | undefined => {
  const [first = ''] = (book && author ? author : '').split(/\s*(?:,|&|;|\/)\s*|\s+(?:and|et)\s+/i);

  return first.trim().split(/\s+/).at(-1) || undefined;
};

/** A book by its title and the first author's last name, as an ad writes it at least; anything else by its name. */
export const wordsToFind = (wish: Named): string => [wish.title, lastNameOf(wish)].filter(Boolean).join(' ');

/** A book's page on Goodreads: the one you gave, or an address of theirs that goes to the book by title and author. */
export const goodreadsOf = (wish: Named & Pick<Wish, 'goodreads'>): string => {
  const author = lastNameOf(wish);

  return (
    wish.goodreads ??
    `https://www.goodreads.com/book/title?${new URLSearchParams({id: wish.title, ...(author ? {author} : {})})}`
  );
};

/** A link to a book on Goodreads, without what follows its number; nothing for any other link. */
export const goodreadsIn = (url: string): string | undefined => {
  const {hostname, pathname} = new URL(url);
  const id = /(^|\.)goodreads\.com$/.test(hostname) && pathname.match(/^\/(?:[a-z]{2}\/)?book\/show\/(\d+)/)?.[1];

  return id ? `https://www.goodreads.com/book/show/${id}` : undefined;
};

/** What a shop's page says. */
export type PageRead = Pick<Offer, 'price' | 'currency' | 'photo' | 'gone'> & {title?: string};

/** The shop a link goes to: its address without "www.", and its site when Colisée knows it. */
export const shopOf = (url: string): {shop: string; site?: Site} => {
  const shop = new URL(url).hostname.replace(/^(www|m)\./, '');
  const site = siteAt(shop);

  return site ? {shop, site} : {shop};
};

/** A Vinted or Leboncoin ad by its number there, whatever the rest of its address: "vinted:123". */
export const adOf = (url: string): string | undefined => {
  const {pathname} = new URL(url);
  const {site} = shopOf(url);
  const id =
    'vinted' === site
      ? pathname.match(/^\/items\/(\d+)/)?.[1]
      : 'leboncoin' === site
        ? pathname.match(/^\/(?:ad|vi)\/(?:[^/]+\/)?(\d+)/)?.[1]
        : undefined;

  return id && `${site}:${id}`;
};

/** The link in what you pasted (a share sheet adds words around it), if it goes to a public web page. */
export const linkIn = (text: string): string | undefined => {
  const found = text.match(/https?:\/\/[^\s<>"]+/i)?.[0];
  if (!found || !URL.canParse(found)) return undefined;
  const url = new URL(found);
  // A name with a dot that ends in letters: no address by number, no machine at home.
  if (!/\.[a-z]{2,}$/i.test(url.hostname) || /\.(local|localhost|internal|lan|home|test)$/i.test(url.hostname)) {
    return undefined;
  }
  url.protocol = 'https:';
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_\w+|gclid|fbclid|msclkid|referrer|search_id)$/i.test(name)) url.searchParams.delete(name);
  }

  return url.href;
};

const blocksOf = (html: string): unknown[] =>
  [...html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)].flatMap(
    ([, text]) => {
      try {
        return [JSON.parse(text)];
      } catch {
        return [];
      }
    },
  );

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : undefined === value ? [] : [value]);

const isType = (value: Json, type: RegExp) => listOf(value['@type']).some(name => type.test(String(name)));

/** The first product a page describes in its data for search engines (schema.org), at the top or in a list of things. */
const productIn = (value: unknown, depth = 0): Json | undefined => {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const product = productIn(entry, depth);
      if (product) return product;
    }

    return undefined;
  }
  if (!isObject(value) || 3 < depth) return undefined;
  if (isType(value, /^(Product|ProductGroup|IndividualProduct|Vehicle|Car)$/)) return value;

  return productIn([value['@graph'], value.mainEntity], depth + 1);
};

const pictureOf = (value: unknown): string | undefined => {
  const [first] = listOf(value);
  const url = isObject(first) ? (first.contentUrl ?? first.url) : first;

  return 'string' === typeof url ? url : undefined;
};

const GONE = /(OutOfStock|SoldOut|Discontinued)$/i;

/** An amount in the page's data: a number, or its text ("159.00", "1 234,56"). */
const amountOf = (value: unknown): number | undefined => {
  const price = cents(value) ?? ('string' === typeof value ? moneyOf(value).price : undefined);

  return price && 0 < price ? price : undefined;
};

/** The cheapest of a product's offers still to be had (else the cheapest of all, gone). */
const offerOf = (product: Json): Pick<PageRead, 'price' | 'currency' | 'gone'> => {
  const variants = listOf(product.hasVariant).filter(isObject);
  const offers = [product, ...variants]
    .flatMap(entry => listOf(entry.offers))
    .filter(isObject)
    .flatMap(offer => {
      // A shop may list the offers inside, with no price of their own above.
      const inside = listOf(offer.offers).filter(isObject);

      return undefined === offer.price && undefined === offer.lowPrice && 0 < inside.length ? inside : [offer];
    })
    .map(offer => {
      const [detail] = listOf(offer.priceSpecification).filter(isObject);

      return {
        price: amountOf(offer.lowPrice ?? offer.price ?? detail?.price),
        currency: offer.priceCurrency ?? detail?.priceCurrency,
        gone: GONE.test(String(offer.availability ?? '')),
      };
    });
  const here = offers.filter(offer => !offer.gone);
  const [best] = (0 < here.length ? here : offers)
    .filter(offer => undefined !== offer.price)
    .sort((one, other) => (one.price ?? 0) - (other.price ?? 0));

  return {
    ...(best ? {price: best.price} : {}),
    ...('string' === typeof best?.currency ? {currency: best.currency} : {}),
    ...(0 < offers.length && 0 === here.length ? {gone: true} : {}),
  };
};

/** The content of a page's `<meta>` tags, by name (og:title, product:price:amount). */
const metaOf = (html: string): Map<string, string> => {
  const found = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const name = tag.match(/\b(?:property|name|itemprop)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const content = tag.match(/\bcontent=(?:"([^"]*)"|'([^']*)')/i);
    const text = textOf(content?.[1] ?? content?.[2]);
    if (name && text && !found.has(name)) found.set(name, text);
  }

  return found;
};

const secure = (picture: string | undefined, page: string): string | undefined => {
  if (!picture || !URL.canParse(picture, page)) return undefined;
  const url = new URL(picture, page);
  if ('http:' === url.protocol) url.protocol = 'https:';

  return 'https:' === url.protocol ? url.href : undefined;
};

/** A product's name without the shop's after it: "Desk lamp | Vinted", "Desk lamp - Lamps & Co". */
const nameOf = (title: string | undefined, page: string): string | undefined => {
  const word = shopOf(page).shop.split('.').at(-2) ?? '';
  const parts = (title ?? '').split(/\s+[|–—-]\s+/);
  const last =
    parts
      .at(-1)
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, '') ?? '';
  const named = 1 < parts.length && '' !== last && last.includes(word.replace(/[^a-z0-9]/g, ''));
  const name = (named ? title?.slice(0, title.lastIndexOf(parts.at(-1) ?? '')).replace(/\s+[|–—-]\s+$/, '') : title)
    ?.trim()
    .slice(0, 200);

  return name || undefined;
};

/**
 * What a shop's page says of its product: the data it carries for search engines first (schema.org), then its tags for
 * shared links. Most shops, and a Vinted ad, have one or the other.
 */
export const readShopPage = (html: string, page: string): PageRead => {
  const product = productIn(blocksOf(html));
  const meta = metaOf(html);
  const offer = product ? offerOf(product) : {};
  const tagged = amountOf(meta.get('product:price:amount') ?? meta.get('og:price:amount') ?? meta.get('price'));
  const price = offer.price ?? tagged;
  const currency =
    (undefined === offer.price ? undefined : offer.currency) ??
    meta.get('product:price:currency') ??
    meta.get('og:price:currency') ??
    meta.get('pricecurrency') ??
    'EUR';
  const photo = secure(pictureOf(product?.image) ?? meta.get('og:image'), page);
  const title = nameOf(('string' === typeof product?.name && textOf(product.name)) || meta.get('og:title'), page);

  return {
    ...(undefined === price ? {} : {price, currency: /^[A-Z]{3}$/.test(currency) ? currency : 'EUR'}),
    ...(offer.gone ? {gone: true} : {}),
    ...(photo ? {photo} : {}),
    ...(title ? {title} : {}),
  };
};

/** Largest page read: a shop's page is 0.1 to 2 MB. */
const MAX_BYTES = 6 * 1024 * 1024;

/**
 * Reads a shop's page once, as anyone opening the link. A shop that refuses it (Leboncoin, a robot check) gives nothing,
 * and you type the price; a page no longer there says so.
 */
export async function readShop(url: string): Promise<PageRead> {
  try {
    const response = await fetch(url, {
      headers: {
        accept: 'text/html',
        'accept-language': 'fr-FR,fr;q=0.9,en;q=0.8',
        'user-agent': 'Mozilla/5.0 (compatible; Colisee/1.0)',
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (404 === response.status || 410 === response.status) return {gone: true};
    if (!response.ok || !response.body) return {};
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (MAX_BYTES < size) break;
      chunks.push(chunk);
    }

    return readShopPage(Buffer.concat(chunks).toString('utf8'), response.url || url);
  } catch {
    return {};
  }
}
