// Other shops: an order page saved with the extension's "Save this order", read by the software its shop runs on.

import type {Fact} from '../orders.js';
import {readPrestaShopPage} from './prestashop.js';
import {readShopifyOrder} from './shopify.js';
import {readWooCommercePage} from './woocommerce.js';

/**
 * An order page from a shop Colisée has no site for, saved with the extension's "Save this order". Read by the shop
 * software it runs on (PrestaShop, WooCommerce, Shopify's customer accounts); a page none of them reads gives nothing,
 * and stays in captures/shop/ for a reader.
 */
export const readAnyShop = (url: URL, html: string): Fact[] => {
  if (/var prestashop\s*=/.test(html)) return readPrestaShopPage(url, html, 'shop');
  if (/woocommerce/.test(html)) return readWooCommercePage(url, html, 'shop');
  if (/cdn\.shopify\.com|shopify\/serialized-data/.test(html) && /\/orders\/\d+/.test(url.pathname))
    return readShopifyOrder(url, html);

  return [];
};
