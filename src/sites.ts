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

/** A link to a site opens in a new tab (or the site's app, where it claims the address), so Colisée stays open. */
export const outside = {target: '_blank', rel: 'noreferrer'};

/**
 * The page to open so the extension reads a site you browse yourself again: any of its pages starts the read of its
 * open orders, ads and wallet; these are the ones you would look at anyway. Their ending tells the extension to close
 * the tab once read, unless you start using it (extension/relay.js).
 */
export const READ_PAGE = {
  vinted: 'https://www.vinted.fr/inbox#colisee-read',
  leboncoin: 'https://www.leboncoin.fr/compte/part/mes-transactions#colisee-read',
} as const;
