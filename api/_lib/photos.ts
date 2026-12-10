import type {Order} from './orders.js';

/**
 * A Shopify shop's order page (its customer accounts, `account.<shop>/orders/<id>`) shows no pictures, and the shop's
 * search does not answer pages on another address, so the extension cannot look one up from the page. Colisée asks
 * the shop's public search (`/search/suggest.json`) itself when it saves the order: the first item's first words, and
 * the first product's picture. It sends only those words. Undefined when the shop does not answer or finds nothing.
 */
async function shopifyPhoto(shop: string, item: string): Promise<string | undefined> {
  const words = item
    .split(/\s+-\s+/)[0]
    .split(/\s+/)
    .slice(0, 4)
    .join(' ');
  if (!words) return undefined;
  const search = new URL('/search/suggest.json', `https://${shop}`);
  search.searchParams.set('q', words);
  search.searchParams.set('resources[type]', 'product');
  search.searchParams.set('resources[limit]', '1');
  try {
    const response = await fetch(search, {signal: AbortSignal.timeout(5000)});
    if (!response.ok) return undefined;
    const product = (await response.json())?.resources?.results?.products?.[0];
    const image = product?.image ?? product?.featured_image?.url;

    return 'string' === typeof image && image.startsWith('https://') ? image : undefined;
  } catch {
    return undefined;
  }
}

/** The order with its first item's picture, when it is a Shopify order with none. */
export async function withShopPhoto(order: Order): Promise<Order> {
  if ('shop' !== order.site || order.photo || !order.title || !order.url) return order;
  const shop = order.url.match(/^https:\/\/account\.([^/]+)\/orders\/\d+/)?.[1];
  if (!shop) return order;
  const photo = await shopifyPhoto(shop, order.title.replace(/\s+\+\s+\d+ more$/, ''));

  return photo ? {...order, photo} : order;
}
