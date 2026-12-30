// The sites Colisée reads: one line each, for the server, the app and the dev server. The extension is plain JavaScript
// and keeps its own list of their addresses (background.js, page-hook.js, popup.js, manifest.json):
// api/_test/sites.test.ts holds it to this one. A new site also needs its readers (readers.ts).

type SiteInfo = {
  name: string;
  /** On the disc of its colour. */
  initial: string;
  /** The word its web addresses hold, when that is not its id ("www.materiel.net": materiel). */
  word?: string;
  /**
   * Open on <site> for an order known only from its mails (a site read gives its own link): the site's page for that
   * order, from its number, or its orders page where the site keys orders by another id or has one page for all.
   */
  orderPage?: (id: string) => string;
};

const LIST = {
  // The two where you sell, eBay, then the shops you buy from.
  vinted: {name: 'Vinted', initial: 'V'},
  leboncoin: {name: 'Leboncoin', initial: 'L'},
  ebay: {
    name: 'eBay',
    initial: 'e',
    orderPage: id => `https://order.ebay.fr/ord/show?orderId=${encodeURIComponent(id)}`,
  },
  amazon: {
    name: 'Amazon',
    initial: 'a',
    orderPage: id => `https://www.amazon.fr/your-orders/order-details?orderID=${id}`,
  },
  cdiscount: {
    name: 'Cdiscount',
    initial: 'C',
    orderPage: id => `https://clients.cdiscount.com/DisplayOrderTrackingByScopusId/${id}.html`,
  },
  fnac: {name: 'Fnac', initial: 'F', orderPage: () => 'https://secure.fnac.com/account/order'},
  aliexpress: {
    name: 'AliExpress',
    initial: 'AE',
    orderPage: id => `https://www.aliexpress.com/p/order/detail.html?orderId=${id}`,
  },
  banggood: {
    name: 'Banggood',
    initial: 'B',
    orderPage: id => `https://www.banggood.com/index.php?com=account&t=ordersDetail&ordersId=${id}`,
  },
  decathlon: {name: 'Decathlon', initial: 'D', orderPage: () => 'https://www.decathlon.fr/account/myPurchase'},
  darty: {name: 'Darty', initial: 'd', orderPage: () => 'https://www.darty.com/espace_client/mes-commandes'},
  ikea: {name: 'IKEA', initial: 'I', orderPage: id => `https://www.ikea.com/fr/fr/purchases/${id}/`},
  materielnet: {name: 'Materiel.net', initial: 'M', word: 'materiel'},
  materielvelo: {name: 'Matériel Vélo', initial: 'MV', word: 'materiel-velo'},
  helidigital: {name: 'Helidigital', initial: 'H'},
  originhobbies: {name: 'Origin Hobbies', initial: 'OH'},
  alltricks: {
    name: 'Alltricks',
    initial: 'A',
    orderPage: id => `https://www.alltricks.fr/mon-compte/details-commandes/${id}`,
  },
  tradeinn: {name: 'Tradeinn', initial: 'T'},
  // Sold or bought off the sites (in person), added by hand.
  person: {name: 'In person', initial: 'P'},
  // Any other shop: an order page you saved with the extension's "Save this order" (shops.ts, readAnyShop), or its mails.
  shop: {name: 'Other shops', initial: 'S'},
} satisfies Record<string, SiteInfo>;

export type Site = keyof typeof LIST;

export const SITE_INFO: Record<Site, SiteInfo> = LIST;

export const SITES = Object.keys(LIST) as Site[];

/** The sites with pages of their own, so with an address. */
const WITH_PAGES = SITES.filter(site => 'person' !== site && 'shop' !== site);

/** The site a web address is of ("www.amazon.co.uk": amazon), when it is one of these. */
export const siteAt = (hostname: string): Site | undefined => {
  const parts = hostname.split('.');

  return WITH_PAGES.find(site => parts.includes(SITE_INFO[site].word ?? site));
};
