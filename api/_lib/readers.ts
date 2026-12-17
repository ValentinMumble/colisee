// Which reader reads which page: one table for every site the extension copies (orders, your ads, carriers' Track
// pages). api/capture.ts sends each copied page here; the tests read their made-up pages the same way.
import {
  readLeboncoin as readLeboncoinAds,
  readLeboncoinConversation as readLeboncoinConversationAd,
  readLeboncoinConversations as readLeboncoinConversationAds,
  readVinted as readVintedAds,
  type AdsPage,
} from './ads.js';
import {
  readChronopost,
  readGls,
  readLaPoste,
  readMondialRelay,
  readOrangeConnex,
  readVintedGo,
  trackPageOf,
  type Scans,
} from './carriers.js';
import {
  readEbayPurchases,
  readLeboncoinConversations,
  readLeboncoinTransaction,
  readLeboncoinTransactions,
  readVintedConversation,
  readVintedInbox,
  readVintedJourney,
  readVintedLabel,
  readVintedOrder,
  readVintedShipment,
  type Fact,
  type Site,
} from './orders.js';
import {readMail, readMailScans} from './mail.js';
import {isObject} from './parse.js';
import {readLeboncoinWallet, readVintedInvoice, readVintedWallet, type WalletRead} from './wallets.js';
import {
  readAliexpress,
  readAlltricksList,
  readAlltricksOrder,
  readAmazon,
  readAmazonScans,
  readAmazonTracking,
  readBanggood,
  readCdiscount,
  readDarty,
  readDecathlon,
  readFnac,
  readIkea,
  readMaterielNetOrder,
  readMaterielNetRows,
  readPrestaShopPage,
  readTradeinn,
  readTradeinnTracking,
  readAnyShop,
  readWooCommercePage,
} from './shops.js';

/**
 * A copied page: the site it came from (or `carrier`, or `mail` for a mail scripts/mail-watch.py sent, at
 * mail://<sender's domain>/<Gmail id>), its address, and its body (JSON parsed, or the page's text).
 */
export type Page = {site: Site | 'carrier' | 'mail'; url: string; body: unknown; request?: unknown};

/** What a page gives: orders (facts), a parcel's scans, your ads, your wallet, and the order it always speaks of. */
export type Read = {facts: Fact[]; scans: Scans[]; ads?: AdsPage; wallet?: WalletRead; order?: string};

type Reader = {
  site: Page['site'];
  /** Which of the site's pages: matched on host and path ("api.vinted.fr/api/v2/..."), or a test of the whole address. */
  page: RegExp | ((url: URL) => boolean);
  /** The body it reads: JSON, the page's text, or (left out) either. */
  body?: 'json' | 'text';
  /**
   * The order this page always speaks of (a Vinted conversation, a Leboncoin transaction): a page that gives no facts
   * for such an order Colisée knows means its reader needs an update.
   */
  order?: (url: URL) => string | undefined;
} & (
  | {facts: (url: URL, body: any) => Fact[]}
  | {ads: (url: URL, body: any, request: unknown) => AdsPage | undefined}
  | {scans: (url: URL, body: any) => Scans[]}
  | {wallet: (body: any) => WalletRead | undefined}
);

const ANY = /(?:)/;

/**
 * The readers, by site. A page gets at most one of each kind (orders, ads, scans): the first of its site whose `page`
 * matches. A Leboncoin conversation list gives both orders and ads.
 */
export const READERS: Reader[] = [
  {site: 'vinted', page: /\/messaging\/main\/inbox$/, body: 'json', facts: (_, body) => readVintedInbox(body)},
  {
    site: 'vinted',
    page: /\/messaging\/main\/conversations\/[^/]+$/,
    body: 'json',
    facts: (_, body) => readVintedConversation(body),
    order: url => url.pathname.match(/^\/messaging\/main\/conversations\/([0-9a-f-]{36})$/)?.[1],
  },
  {
    site: 'vinted',
    page: /\/escrow-orders\/api\/v2\/escrow-orders\/\d+$/,
    body: 'json',
    facts: (_, body) => readVintedOrder(body),
  },
  {site: 'vinted', page: /\/escrow_orders\/\d+\/shipment$/, body: 'json', facts: readVintedShipment},
  {site: 'vinted', page: /\/transactions\/\d+\/shipment\/journey_summary$/, body: 'json', facts: readVintedJourney},
  {site: 'vinted', page: /\/shipments\/\d+\/label_url$/, body: 'json', facts: readVintedLabel},
  {site: 'vinted', page: /^www\.vinted\.fr\//, body: 'text', ads: readVintedAds},
  {site: 'vinted', page: /^api\.vinted\.fr\/ledger\/wallet\/balance$/, body: 'json', wallet: readVintedWallet},
  {
    site: 'vinted',
    page: /^core\.vinted\.fr\/api\/v2\/wallet\/invoices\/current$/,
    body: 'json',
    wallet: readVintedInvoice,
  },

  {site: 'leboncoin', page: /\/pages\/transactions$/, body: 'json', facts: readLeboncoinTransactions},
  {
    site: 'leboncoin',
    page: /\/pages\/transactions\/\d+$/,
    body: 'json',
    facts: (_, body) => readLeboncoinTransaction(body),
    order: url => url.pathname.match(/\/pages\/transactions\/(\d+)$/)?.[1],
  },
  {
    site: 'leboncoin',
    page: /\/messaging-items-api\/v3\/conversations(\/[^/]+)?$/,
    body: 'json',
    facts: (_, body) => readLeboncoinConversations(body),
  },
  {
    site: 'leboncoin',
    page: /^api\.leboncoin\.fr\/api\/dashboard\/v1\/search$/,
    body: 'json',
    ads: (_, body, request) => readLeboncoinAds(body, request),
  },
  {
    site: 'leboncoin',
    page: /^api\.leboncoin\.fr\/api\/messaging-items-api\/v3\/conversations$/,
    body: 'json',
    ads: (_, body) => readLeboncoinConversationAds(body),
  },
  {
    site: 'leboncoin',
    page: /^api\.leboncoin\.fr\/api\/messaging-items-api\/v3\/conversations\/[^/]+$/,
    body: 'json',
    ads: (_, body) => readLeboncoinConversationAd(body),
  },

  {
    site: 'leboncoin',
    page: /^api\.leboncoin\.fr\/api\/ewallet-account-public-api\/v1\/ewallet$/,
    body: 'json',
    wallet: readLeboncoinWallet,
  },
  {site: 'ebay', page: ANY, facts: readEbayPurchases},

  {site: 'cdiscount', page: /^[^/]+\/order\/history\/filter\//, body: 'json', facts: (_, body) => readCdiscount(body)},
  {
    site: 'aliexpress',
    page: /mtop\.aliexpress\.trade\.buyer\.order\.list/,
    body: 'json',
    facts: (_, body) => readAliexpress(body),
  },
  {site: 'decathlon', page: /\/web-engage\/ajax\/myPurchase$/, body: 'json', facts: (_, body) => readDecathlon(body)},
  {site: 'darty', page: /\/care\/api\/orders\/v1\/orders$/, body: 'json', facts: (_, body) => readDarty(body)},
  {site: 'ikea', page: /\/purchases\/?$/, body: 'text', facts: (_, body) => readIkea(body)},
  {
    site: 'banggood',
    page: url => 'ordersList' === url.searchParams.get('t'),
    body: 'text',
    facts: (_, body) => readBanggood(body),
  },
  {
    site: 'amazon',
    page: /your-orders\/orders|order-history/,
    body: 'text',
    facts: (url, body) => readAmazon(url.hostname, body),
  },
  {site: 'amazon', page: /\/progress-tracker\/package\/?$/, body: 'text', facts: readAmazonTracking},
  {site: 'amazon', page: /\/progress-tracker\/package\/?$/, body: 'text', scans: readAmazonScans},
  {
    site: 'fnac',
    page: /\/customercareapi\/[^/]+\/accounts\/[^/]+\/orders$/,
    body: 'json',
    facts: (_, body) => readFnac(body),
  },
  {site: 'materielnet', page: /\/PartialCompletedOrderContent$/, body: 'text', facts: readMaterielNetOrder},
  {site: 'materielnet', page: ANY, body: 'text', facts: (_, body) => readMaterielNetRows(body)},
  {site: 'materielvelo', page: ANY, body: 'text', facts: (url, body) => readPrestaShopPage(url, body, 'materielvelo')},
  {site: 'helidigital', page: ANY, body: 'text', facts: (url, body) => readPrestaShopPage(url, body, 'helidigital')},
  {
    site: 'originhobbies',
    page: ANY,
    body: 'text',
    facts: (url, body) => readWooCommercePage(url, body, 'originhobbies'),
  },
  {site: 'tradeinn', page: /^[^/]+\/calls\.php$/, body: 'text', facts: readTradeinnTracking},
  {site: 'tradeinn', page: ANY, body: 'text', facts: readTradeinn},
  {site: 'alltricks', page: /\/details-commandes\//, body: 'text', facts: readAlltricksOrder},
  {site: 'alltricks', page: ANY, body: 'text', facts: readAlltricksList},
  {site: 'shop', page: ANY, body: 'text', facts: readAnyShop},
  // Order mails, at mail://<sender's domain>/<Gmail id> (scripts/mail-watch.py): mail.ts picks the reader.
  {site: 'mail', page: ANY, body: 'json', facts: readMail},
  {site: 'mail', page: ANY, body: 'json', scans: readMailScans},

  {site: 'carrier', page: /^([^/]+\.)?chronopost\.fr\//, scans: readChronopost},
  {site: 'carrier', page: /^([^/]+\.)?mondialrelay\.(com|fr)\//, scans: readMondialRelay},
  {site: 'carrier', page: /^([^/]+\.)?vintedgo\.com\//, scans: readVintedGo},
  {site: 'carrier', page: /^([^/]+\.)?orangeconnex\.com\//, scans: readOrangeConnex},
  {site: 'carrier', page: /^([^/]+\.)?laposte\.fr\//, scans: readLaPoste},
  {site: 'carrier', page: /^moncolis\.gls-france\.com\//, scans: readGls},
];

const KINDS = ['facts', 'ads', 'scans', 'wallet'] as const;

const fits = (reader: Reader, url: URL): boolean =>
  'function' === typeof reader.page ? reader.page(url) : reader.page.test(`${url.hostname}${url.pathname}`);

const bodyFits = (reader: Reader, body: unknown): boolean =>
  'json' === reader.body ? isObject(body) : 'text' === reader.body ? 'string' === typeof body : undefined !== body;

/** What one copied page gives. Pages no reader knows give nothing. */
export function readPage({site, url, body, request}: Page): Read {
  const address = new URL(url);
  const read: Read = {facts: [], scans: []};
  for (const kind of KINDS) {
    const reader = READERS.find(one => one.site === site && kind in one && fits(one, address));
    if (!reader) continue;
    const order = reader.order?.(address);
    if (order) read.order = `${site}:${order}`;
    if (!bodyFits(reader, body)) continue;
    if ('facts' in reader) read.facts = reader.facts(address, body);
    if ('ads' in reader) read.ads = reader.ads(address, body, request);
    if ('wallet' in reader) read.wallet = reader.wallet(body);
    // A carrier's Track page also gives the link to open it at that parcel.
    if ('scans' in reader)
      read.scans = reader.scans(address, body).map(scans => {
        const page = trackPageOf(address.hostname, scans.trackingNumber);

        return page ? {...scans, page} : scans;
      });
  }

  return read;
}
