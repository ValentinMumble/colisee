import type {Order, Site} from '../api/_lib/orders.ts';

/** Each site's name, and the initial on its disc. */
export const SITES: Record<Site, {name: string; initial: string}> = {
  vinted: {name: 'Vinted', initial: 'V'},
  leboncoin: {name: 'Leboncoin', initial: 'L'},
  ebay: {name: 'eBay', initial: 'e'},
  amazon: {name: 'Amazon', initial: 'a'},
  cdiscount: {name: 'Cdiscount', initial: 'C'},
  fnac: {name: 'Fnac', initial: 'F'},
  aliexpress: {name: 'AliExpress', initial: 'AE'},
  banggood: {name: 'Banggood', initial: 'B'},
  decathlon: {name: 'Decathlon', initial: 'D'},
  darty: {name: 'Darty', initial: 'd'},
  ikea: {name: 'IKEA', initial: 'I'},
  materielnet: {name: 'Materiel.net', initial: 'M'},
  materielvelo: {name: 'Matériel Vélo', initial: 'MV'},
  helidigital: {name: 'Helidigital', initial: 'H'},
  originhobbies: {name: 'Origin Hobbies', initial: 'OH'},
  alltricks: {name: 'Alltricks', initial: 'A'},
  tradeinn: {name: 'Tradeinn', initial: 'T'},
  person: {name: 'In person', initial: 'P'},
  shop: {name: 'Other shops', initial: 'S'},
};

/** The name an order's site goes by: its own shop's, for one from another shop. */
export const siteName = (order: Order) => order.shop ?? SITES[order.site].name;

/** The order list of a shop whose mails link to no order of their own (sign in there, it opens on your orders). */
const SHOP_ORDERS: Record<string, string> = {
  'momox-shop.fr': 'https://www.momox-shop.fr/index.php?cl=account_order',
};

/**
 * The page an order opens on its site: its conversation or its own page, else (a shop known only from its mails) the
 * shop's order list or its home page.
 */
export const pageOf = (order: Order): string | undefined => {
  const own = order.conversationUrl ?? order.url;
  if (own || 'shop' !== order.site) return own;
  const domain = order.key.match(/^shop:([a-z0-9.-]+\.[a-z]{2,})\//)?.[1];

  return domain ? (SHOP_ORDERS[domain] ?? `https://${domain}/`) : undefined;
};

/** A link to a site opens in a new tab (or the site's app, where it claims the address), so Colisée stays open. */
export const outside = {target: '_blank', rel: 'noreferrer'};

/** Your balance on each site with a wallet, to withdraw it: where its amount in the title bar goes. */
export const WALLET_PAGE: Partial<Record<Site, string>> = {
  vinted: 'https://www.vinted.fr/wallet/balance',
  leboncoin: 'https://www.leboncoin.fr/compte/porte-monnaie',
};

/**
 * The page to open so the extension reads a site you browse yourself again: any of its pages starts the read of its
 * open orders, ads and wallet; these are the ones you would look at anyway. Their ending tells the extension to close
 * the tab once read, unless you start using it (extension/relay.js).
 */
export const READ_PAGE = {
  vinted: 'https://www.vinted.fr/inbox#colisee-read',
  leboncoin: 'https://www.leboncoin.fr/compte/part/mes-transactions#colisee-read',
} as const;
