export type Tab = 'all' | 'sales' | 'purchases' | 'ads' | 'stats' | 'setup';

const TABS: Tab[] = ['sales', 'purchases', 'ads', 'stats', 'setup'];

/**
 * Where Colisée is, as its address says: `/` for all orders, `/sales`, `/purchases`, `/ads` (your own ads), `/stats`,
 * `/setup`, and
 * `/<site>/<order id>` for the orders with that one open (`/ebay/12-34567-89012`). Vercel and the service worker serve
 * the app at every address.
 */
export type Route = {tab: Tab; order?: string};

const SITES = [
  'vinted',
  'leboncoin',
  'ebay',
  'amazon',
  'cdiscount',
  'fnac',
  'aliexpress',
  'banggood',
  'decathlon',
  'darty',
  'ikea',
  'materielnet',
  'materielvelo',
  'helidigital',
  'originhobbies',
  'alltricks',
  'tradeinn',
  'person',
  'shop',
];

export function routeOf(pathname: string): Route {
  let parts: string[];
  try {
    parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return {tab: 'all'};
  }
  const [first, ...rest] = parts;
  if (TABS.includes(first as Tab) && 0 === rest.length) return {tab: first as Tab};
  if (SITES.includes(first) && 0 < rest.length) return {tab: 'all', order: `${first}:${rest.join('/')}`};

  return {tab: 'all'};
}

export function pathOf(route: Route): string {
  if (!route.order) return 'all' === route.tab ? '/' : `/${route.tab}`;
  const colon = route.order.indexOf(':');

  return `/${route.order.slice(0, colon)}/${encodeURIComponent(route.order.slice(colon + 1))}`;
}
