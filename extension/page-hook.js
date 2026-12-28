// Runs inside Vinted's, Leboncoin's, eBay's, the shops' and the carriers' Track pages (Chrome's "MAIN" world), before their scripts, in
// every frame. It copies the data those pages already receive while you browse (your orders, parcels, listings) and hands
// the copy to relay.js. It changes nothing the page does, and makes requests of its own in three places only: when a
// Vinted order's parcel has been sent, the tracking that the order's "informations de suivi" link would load, once per
// order and tab; on an Amazon orders page, the other years and pages of your order history (see loadAmazonHistory);
// after you post, edit or take down an ad on Leboncoin or Vinted, your list of ads, as its page would load it (see
// readAds, also run 5 s after any of their pages opens, at most every 5 minutes); and on any Vinted or Leboncoin page,
// unless they were read in the last 2 minutes, your open orders there, each as its own page would load it, so you need
// not open them one by one (see sweep). It also hands background.js the headers the page sends to
// those sites' servers, which its own reads every 30 minutes send too (see noteHeaders).
//
// It also notes every data call the page makes (from the browser's own timing list), so relay.js can tell when a call
// went past the copy: the notice then says "couldn't read".
(() => {
  // Safari ignores the manifest's "world": "MAIN" and runs this copy in the extension's own world, beside relay.js, where
  // it would see none of the page's calls: it stops there (that world knows the extension's id), and background.js
  // registers it again in the page's world. Once per world, should a browser run both.
  try {
    if (globalThis.chrome?.runtime?.id || globalThis.browser?.runtime?.id) return;
  } catch {
    // No extension API in the page's world.
  }
  const HOOKED = Symbol.for('colisee.page-hook');
  if (window[HOOKED]) return;
  Object.defineProperty(window, HOOKED, {value: true});

  const SOURCE = 'colisee-capture';
  const MAX_LENGTH = 5 * 1024 * 1024;
  // window.origin, not location.origin: a blank frame the page makes inherits the page's origin.
  const ORIGIN = window.origin;

  /** The sites' own API servers. Vinted's pages call api.vinted.fr and core.vinted.fr, Leboncoin's api.leboncoin.fr. */
  const DATA_HOSTS = ['api.vinted.fr', 'core.vinted.fr', 'api.leboncoin.fr'];
  /** Their calls that hold nothing of yours: usage tracking, metrics, ad slots, safety tips, settings. */
  const NOISE =
    /tracking-events|\/metrics|\/slots\/|content-detection|\/j3r4zw\/|\/discovery\/|reco-integrator|autopromo/;

  /** eBay builds its purchase pages on its servers, and fetches the rest from its own site, under no /api/ path. */
  const EBAY = /(^|\.)ebay\.(fr|co\.uk|com)$/.test(location.hostname);
  /**
   * eBay's pages that hold your orders: your purchases, each order's details, and your sales (My eBay's sold list and
   * Seller Hub's orders, saved to write their reader from).
   */
  const EBAY_ORDER_PAGES = /^\/(mye\/myebay\/(v2\/)?(purchase|sold)|mys\/sold|sh\/ord|ord\/|vod\/)/;

  /**
   * The shops you buy from: their order pages (path and query), and the servers that answer those pages with your
   * orders. On an order page Colisée copies the page once it has drawn (some shops build it in the browser) and every
   * JSON answer from those servers (`calls`: only those paths); AliExpress answers through script tags (JSONP), copied
   * as they arrive, and Materiel.net in HTML (`html`). On a PrestaShop shop (`photo`) an order's page is copied with its
   * first item's picture, looked up on the shop (shop-photo.js), as the page shows none.
   */
  const SHOPS = [
    {
      host: /(^|\.)amazon\.fr$/,
      pages:
        /^\/(-\/[a-z]{2}\/)?(gp\/css\/order-history|gp\/your-account\/(order-details|ship-track|order-history)|your-orders\/|progress-tracker\/)/,
      data: /(^|\.)amazon\.fr$/,
    },
    {host: /^clients\.cdiscount\.com$/, pages: /^\/(order\/|displayordertracking)/i, data: /^clients\.cdiscount\.com$/},
    {host: /^secure\.fnac\.com$/, pages: /^\/account\/order/i, data: /^secure\.fnac\.com$/},
    {
      host: /(^|\.)aliexpress\.(com|fr)$/,
      pages: /^\/p\/(order|tracking)\//,
      data: /^acs\.aliexpress\.(com|fr)$/,
      calls: /order|logistic|tracking/i,
      jsonp: true,
    },
    {host: /^www\.banggood\.com$/, pages: /com=account.*t=order/i, data: /^www\.banggood\.com$/},
    {
      host: /^www\.decathlon\.fr$/,
      pages: /^\/account\/(mypurchase|ordertracking|order)/i,
      data: /(^|\.)decathlon\.fr$/,
    },
    {host: /^www\.darty\.com$/, pages: /^\/espace_client\/(mes-commandes|commande|suivi)/i, data: /(^|\.)darty\.com$/},
    {
      host: /^www\.ikea\.com$/,
      pages: /^\/[a-z]{2}\/[a-z]{2}\/(purchases|profile\/(purchases|orders))/,
      data: /(^|\.)ikea\.com$/,
    },
    // Its order rows for a year, and each order's details, load in HTML when you pick the year and open "Détails".
    {
      host: /^secure\.materiel\.net$/,
      pages: /^\/Account/i,
      data: /^secure\.materiel\.net$/,
      calls: /^\/Orders\/Partial/i,
      html: true,
    },
    // PrestaShop: your orders' list and each order's page are the pages themselves, and it makes no calls worth copying.
    {
      host: /^www\.materiel-velo\.com$/,
      pages: /^\/(historique-des-commandes|index\.php\?controller=(history|order-detail))/i,
      data: /^www\.materiel-velo\.com$/,
      calls: /(?!)/,
      photo: true,
    },
    {
      host: /^(www\.)?helidigital\.com$/,
      pages:
        /^\/([a-z]{2}\/)?(historique-commandes|order-history|details-commande|order-detail|index\.php\?controller=(history|order-detail))/i,
      data: /^(www\.)?helidigital\.com$/,
      calls: /(?!)/,
      photo: true,
    },
    // Alltricks: a month of orders a page (pick the year and month), and each order's page, both drawn by the server.
    {
      host: /^www\.alltricks\.fr$/,
      pages: /^\/mon-compte\/(mes-commandes|details-commandes\/)/i,
      data: /^www\.alltricks\.fr$/,
      calls: /(?!)/,
    },
    // Tradeinn (Bikeinn, Trekkinn...): "Mon compte" draws your last 5 orders, "Voir plus" loads 20 more in HTML (a POST
    // to /<shop>).
    {
      host: /^www\.tradeinn\.com$/,
      pages: /^\/\w+\/[a-z]{2}\/myaccount\/?$/i,
      data: /^www\.tradeinn\.com$/,
      calls: /^\/\w+$/,
      html: true,
    },
    // WooCommerce: the same, your orders' list (my-account/orders) and each order's page (my-account/view-order/<n>).
    {
      host: /^(www\.)?originhobbies\.com$/,
      pages: /^\/(my-account|mon-compte)\/(orders|commandes|view-order|voir-commande)/i,
      data: /^(www\.)?originhobbies\.com$/,
      calls: /(?!)/,
      photo: true,
    },
  ];
  /**
   * The carriers' Track pages, opened from an order's "Track" link or by background.js (its openTrackPages): copied the same way, so their scans join the order's
   * timeline in Colisée.
   */
  const CARRIERS = [
    {
      host: /^www\.mondialrelay\.(com|fr)$/,
      pages: /^\/(public\/permanent\/tracking\.aspx|suivi-de-colis)/i,
      data: /(^|\.)mondialrelay\.(com|fr)$/,
    },
    {host: /^vintedgo\.com$/, pages: /^\/[a-z]{2}\/tracking\//, data: /(^|\.)vintedgo\.com$/},
    {host: /^www\.laposte\.fr$/, pages: /^\/outils\/suivre-vos-envois/, data: /(^|\.)laposte\.fr$/},
    {
      host: /^www\.chronopost\.fr$/,
      pages: /^\/(tracking-no-cms|fr\/chrono_suivi)/,
      data: /^(?!chatbot\.)([\w-]+\.)*chronopost\.fr$/,
    },
    {host: /^www\.chronoshop2shop\.fr$/, pages: /^\/tracking/, data: /(^|\.)chronoshop2shop\.fr$/},
    {host: /^tracking\.dpd\.de$/, pages: /^\/status\//, data: /(^|\.)dpd\.de$/},
    {host: /^service\.relaiscolis\.com$/, pages: /^\/wssuivicoliscritere\//i, data: /(^|\.)relaiscolis\.com$/},
    {host: /^www\.orangeconnex\.com$/, pages: /^\/tracking/, data: /(^|\.)orangeconnex\.(com|cn)$/},
    // GLS: only the page as drawn, which its texts' short links lead to.
    {host: /^moncolis\.gls-france\.com$/, pages: /^\/[a-z]{2}\/\w/, data: /(^|\.)gls-france\.com$/, calls: /(?!)/},
  ];
  const SHOP = [...SHOPS, ...CARRIERS].find(shop => shop.host.test(location.hostname));
  const onShopPage = () => Boolean(SHOP?.pages.test(location.pathname + location.search));
  /** A shop's answer worth copying: from its servers, on one of its order pages. */
  const isShopData = address =>
    onShopPage() &&
    SHOP.data.test(address.hostname) &&
    !NOISE.test(address.pathname) &&
    (!SHOP.calls || SHOP.calls.test(address.pathname));

  const addressOf = url => new URL(url, document.baseURI);

  /** One of the sites' data calls: their API servers, their own /api/, Next.js page data, or anything eBay's own. */
  const isData = url => {
    const address = addressOf(url);
    if (SHOP) return isShopData(address);
    if (NOISE.test(address.pathname)) return false;
    if (DATA_HOSTS.includes(address.hostname)) return true;
    if (address.origin !== ORIGIN) return false;

    return EBAY || /^\/(api|_next\/data)\//.test(address.pathname);
  };

  /** "api" for data calls, "page" for a page's data, null for what is not worth copying (not JSON). */
  const kindOf = (url, contentType) => {
    const address = addressOf(url);
    if (address.origin === ORIGIN && contentType.includes('text/x-component')) return 'page';
    const copied = contentType.includes('json') || (Boolean(SHOP?.html) && contentType.includes('text/html'));
    if (!isData(url) || !copied) return null;

    return address.pathname.startsWith('/_next/data/') ? 'page' : 'api';
  };

  const post = message => window.postMessage({source: SOURCE, ...message}, ORIGIN);

  /**
   * Whether copies would be kept now (copying on, and `npm run dev` answering or your key in the popup), asked of
   * background.js through relay.js before this page loads anything by itself: a read with nowhere to go then costs the
   * site no calls and marks no Amazon year read. One answer serves the page for a minute; no answer in 5 s is a no.
   */
  let saving = null;
  const canSave = () => {
    if (!saving) {
      saving = new Promise(resolve => {
        const onAnswer = event => {
          if (event.source !== window || 'colisee-relay' !== event.data?.source || 'can-save' !== event.data.kind)
            return;
          window.removeEventListener('message', onAnswer);
          clearTimeout(timer);
          resolve(true === event.data.ok);
        };
        const timer = setTimeout(() => {
          window.removeEventListener('message', onAnswer);
          resolve(false);
        }, 5000);
        window.addEventListener('message', onAnswer);
        post({kind: 'can-save-ask', url: location.href});
      });
      setTimeout(() => {
        saving = null;
      }, 60000);
    }

    return saving;
  };

  /** `request`: what the call asked for, sent along for Leboncoin's list of your ads (which page of it, how many). */
  const send = (kind, url, status, body, request) => {
    const href = addressOf(url).href;
    if ('string' !== typeof body || body.length > MAX_LENGTH) return post({kind: 'skip', url: href});
    if (VINTED_CURRENT_USER.test(href)) noteVintedMember(body);
    post({kind, url: href, status, body, ...('string' === typeof request ? {request} : {})});
  };

  /** A data call answered with nothing to copy (no content, not JSON): told, so it is not taken for a missed one. */
  const skip = url => {
    if (isData(url)) post({kind: 'skip', url: addressOf(url).href});
  };

  const nativeFetch = window.fetch;

  /** Vinted's shipment of an order, which the page loads when you open the order's conversation. */
  const VINTED_SHIPMENT = /^\/api\/v2\/escrow_orders\/(\d+)\/shipment$/;
  /** Shipment statuses of a parcel that was sent: 300 shipped, 310 at the pick-up point, 400 done (230 is paid, 500 cancelled). */
  const wasSent = status => 300 <= status && status < 500;
  /** A sale of yours still to send (230, paid), whose shipping label Vinted keeps under the shipment's number. */
  const toSend = (shipment, member) =>
    230 === Number(shipment?.status) &&
    Boolean(member) &&
    String(shipment.sender_id) === String(member) &&
    /^\d+$/.test(String(shipment.id));
  const JOURNEYS = 'colisee.journeys';

  /**
   * A Vinted parcel that was sent: its tracking (number, carrier link, scans), loaded as the "informations de suivi" link
   * does, with the shipment call's own headers. Once per order and tab.
   */
  const loadJourney = async (url, body, headers) => {
    try {
      const address = addressOf(url);
      const order = 'core.vinted.fr' === address.hostname && address.pathname.match(VINTED_SHIPMENT)?.[1];
      if (!order || !wasSent(JSON.parse(body)?.status)) return;
      const journeys = () => JSON.parse(sessionStorage.getItem(JOURNEYS) ?? '[]');
      if (journeys().includes(order) || !(await canSave()) || journeys().includes(order)) return;
      sessionStorage.setItem(JOURNEYS, JSON.stringify([...journeys(), order]));
      const journey = `${address.origin}/api/v2/transactions/${order}/shipment/journey_summary`;
      const response = await nativeFetch(journey, {credentials: 'include', headers});
      if ((response.headers.get('content-type') ?? '').includes('json'))
        send('api', journey, response.status, await response.text());
    } catch {
      // No tracking this time: the link on the page still loads it.
    }
  };

  /** The Tradeinn orders whose tracking this tab already loaded. */
  const TRADEINN_TRACKED = 'colisee.tradeinnTracking';

  /**
   * Tradeinn's account page names each sent parcel in its tracking button (view_tracking('<number>', '<carrier>',
   * '<language>', '<order>')) but shows its steps only when the button is pressed. This loads them as the button does
   * (a GET to /calls.php), for the orders whose button names a parcel, once per order and tab, 1.5 s apart.
   */
  const loadTradeinnTracking = async () => {
    if (!/(^|\.)tradeinn\.com$/.test(location.hostname) || !onShopPage() || !(await canSave())) return;
    const orders = [
      ...document.documentElement.outerHTML.matchAll(/view_tracking\('([^']+)',\s*'[^']*',\s*'[^']*',\s*'(\d+)'\)/g),
    ].map(match => match[2]);
    for (const order of [...new Set(orders)]) {
      const loaded = JSON.parse(sessionStorage.getItem(TRADEINN_TRACKED) ?? '[]');
      if (loaded.includes(order)) continue;
      sessionStorage.setItem(TRADEINN_TRACKED, JSON.stringify([...loaded, order]));
      try {
        const url = `${location.origin}/calls.php?action=shipping_info&idioma=fr&id_comanda=${order}`;
        const response = await nativeFetch(url, {credentials: 'include'});
        if (response.ok) send('page', url, response.status, await response.text());
      } catch {
        // No tracking this time: the button on the page still shows it.
      }
      await pause(1500);
    }
  };

  /** Amazon's list of orders: a year at a time, ten a page (`/-/en/` in front when you pick English). */
  const AMAZON_ORDERS = /^\/(-\/[a-z]{2}\/)?(your-orders\/orders|gp\/css\/order-history)/;
  /** The years read, each with the day it was read: { "2019": "2026-12-09" }. (The first key, colisee.amazonYears, marked
   *  years whose pages came encrypted, so it is left behind.) */
  const AMAZON_READ = 'colisee.amazonYearsRead';
  /** When the reading tab last moved on, so two Amazon tabs do not read at once (a mark 15 s old is from one that left). */
  const AMAZON_LOCK = 'colisee.amazonReading';
  const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  /**
   * Amazon only shows a year of orders at a time, ten a page. On an orders page, this reads the rest of your history as
   * its year menu and "Next" links would show it, newest year first, one page every 2 s, and hands each page to
   * relay.js like one you opened. Each year is read once; the current and last year again on a later day (returns and
   * deliveries change them). It stops at a sign-in page or a robot check, and when you leave the page; the next orders
   * page you open goes on from the first year not read. The page's notice says where it is.
   */
  const loadAmazonHistory = async () => {
    if (!/(^|\.)amazon\.fr$/.test(location.hostname) || !AMAZON_ORDERS.test(location.pathname)) return;
    if (Date.now() - Number(localStorage.getItem(AMAZON_LOCK) ?? 0) < 15000) return;
    if (!(await canSave())) return;
    const stamp = () => localStorage.setItem(AMAZON_LOCK, String(Date.now()));
    const release = () => localStorage.removeItem(AMAZON_LOCK);
    const progress = (text, ongoing) => post({kind: 'progress', url: location.href, text, ongoing});
    stamp();
    window.addEventListener('pagehide', release, {once: true});
    let pages = 0;
    try {
      const today = new Date().toISOString().slice(0, 10);
      const thisYear = new Date().getFullYear();
      const offered = [...document.querySelectorAll('#time-filter option')]
        .map(option => Number(option.value.match(/^year-(\d{4})$/)?.[1]))
        .filter(Boolean);
      const years =
        0 < offered.length ? offered : Array.from({length: thisYear - 2009}, (_, index) => thisYear - index);
      const read = JSON.parse(localStorage.getItem(AMAZON_READ) ?? '{}');
      for (const year of years.sort((one, other) => other - one)) {
        if (read[year] && (year < thisYear - 1 || read[year] === today)) continue;
        for (let page = 0; page < 40; page++) {
          progress(`Reading your Amazon orders: ${year}${page ? `, page ${page + 1}` : ''}. Keep this tab open.`, true);
          stamp();
          await pause(2000);
          stamp();
          const url = `${location.origin}/your-orders/orders?timeFilter=year-${year}&page=${page}`;
          // Fetched as is, a page's orders come encrypted for the page's own script to show; disableCsd=no-js is the
          // plain page Amazon sends browsers without JavaScript (its own <noscript> points there).
          const response = await nativeFetch(`${url}&disableCsd=no-js`, {credentials: 'include'});
          const html = await response.text();
          if (!response.ok || /\/ap\//.test(new URL(response.url).pathname))
            return progress('Amazon wants you to sign in again: sign in, then open your orders.', false);
          if (/\/errors\//.test(new URL(response.url).pathname) || /captcha/i.test(html))
            return progress(
              'Amazon asked to check you are not a robot: answer it, then open your orders again.',
              false,
            );
          if (!html.includes('order-card')) break;
          if (!html.includes('yohtmlc-order-id'))
            return progress(
              `Amazon hid the orders of ${year} from this read: pick each year in the menu on this page to save it.`,
              false,
            );
          send('page', url, response.status, html);
          pages++;
          if (!/<li class="a-last">\s*<a href/.test(html)) break;
        }
        read[year] = today;
        localStorage.setItem(AMAZON_READ, JSON.stringify(read));
      }
      if (0 < pages) progress(`Read all your Amazon orders (${pages} pages).`, false);
    } catch {
      // Stopped (no connection): the next orders page you open goes on from the first year not read.
      if (0 < pages) progress('Stopped reading your Amazon orders: open your orders again to go on.', false);
    } finally {
      release();
      window.removeEventListener('pagehide', release);
    }
  };

  const headersOf = (input, init) => new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));

  /**
   * The last headers the page sent to each of the sites' servers with a GET, which Colisée's own calls send too: here,
   * and (handed to background.js through relay.js when they change) in the extension's reads with no page open.
   */
  const sentHeaders = new Map();
  const handedHeaders = new Map();
  const noteHeaders = (url, method, headers) => {
    const {hostname} = addressOf(url);
    if ('GET' !== method || !DATA_HOSTS.includes(hostname)) return;
    sentHeaders.set(hostname, headers);
    const kept = JSON.stringify(Object.fromEntries(headers));
    if (handedHeaders.get(hostname) === kept) return;
    handedHeaders.set(hostname, kept);
    post({kind: 'headers', url: location.href, host: hostname, headers: kept});
  };

  /** Leboncoin's "Mes annonces" list, api.leboncoin.fr/api/dashboard/v1/search (a POST saying which ads it wants). */
  const isAdList = url => {
    const address = addressOf(url);

    return 'api.leboncoin.fr' === address.hostname && '/api/dashboard/v1/search' === address.pathname;
  };
  /** The page's last call for that list, to make again once you take an ad down. */
  let lastAdList = null;
  /** The list call itself (address, method, body; no headers), kept in Leboncoin's own storage for its other pages. */
  const AD_LIST_KEY = 'colisee.adList';
  const noteAdList = (url, method, body, headers, credentials) => {
    if (!isAdList(url) || 'string' !== typeof body) return;
    lastAdList = {url: addressOf(url).href, method, body, headers, credentials};
    const kept = JSON.stringify({url: lastAdList.url, method, body});
    // Handed to background.js too, for its reads with no page open.
    post({kind: 'ad-list', url: location.href, call: kept});
    try {
      localStorage.setItem(AD_LIST_KEY, kept);
    } catch {
      // Not kept: this page can still read it again.
    }
  };

  /** Leboncoin's list call for any of its pages: this page's own, else the one kept, with the headers pages send. */
  const adListCall = () => {
    if (lastAdList) return lastAdList;
    try {
      const kept = JSON.parse(localStorage.getItem(AD_LIST_KEY) ?? 'null');
      if (!kept || !isAdList(kept.url) || 'string' !== typeof kept.body) return null;
      const headers = new Headers(sentHeaders.get('api.leboncoin.fr') ?? {});
      headers.set('content-type', 'application/json');

      return {...kept, headers, credentials: 'include'};
    } catch {
      return null;
    }
  };

  /** A call that takes an ad down (or hides it), or posts or edits one. Any such call on the sites' servers counts:
   *  reading the list once too often costs one request, missing one leaves Colisée's Ads tab behind. */
  const REMOVAL = /delete|deactivat|remove|destroy|close|hide|item_upload\/items|deposit|adsubmit|publish/i;
  const isAdChange = (method, url, status) => {
    if (!['DELETE', 'POST', 'PUT', 'PATCH'].includes(method) || status < 200 || 300 <= status) return false;
    const address = addressOf(url);

    const ours =
      DATA_HOSTS.includes(address.hostname) || (address.origin === ORIGIN && /^\/api\//.test(address.pathname));

    return ours && !NOISE.test(address.pathname) && ('DELETE' === method || REMOVAL.test(address.pathname));
  };

  /** The signed-in Vinted member, kept in Vinted's own storage for pages that do not name you (the home page). */
  const VINTED_MEMBER_KEY = 'colisee.vintedMember';
  /** Vinted's call for who is signed in, which its pages make as they load: it names your member number. */
  const VINTED_CURRENT_USER = /^https:\/\/core\.vinted\.fr\/api\/v2\/users\/current(\?|$)/;
  /** Keeps your member number from that call's answer, here and in the extension (for its reads with no page open). */
  const noteVintedMember = body => {
    try {
      const id = String(JSON.parse(body)?.user?.id ?? '');
      if (!/^\d+$/.test(id)) return;
      localStorage.setItem(VINTED_MEMBER_KEY, id);
      post({kind: 'member', url: location.href, id});
    } catch {
      // Not JSON: the member number comes from another page.
    }
  };
  /** The signed-in Vinted member, from the page's own data: inline, or a reference to a later piece of it ("$@bb"). */
  const vintedMember = () => {
    const stream = (Array.isArray(window.__next_f) ? window.__next_f : [])
      .map(chunk => chunk?.[1])
      .filter(part => 'string' === typeof part)
      .join('');
    const inline = stream.match(/"initialUserState":\{"user":\{"id":(\d+)/)?.[1];
    if (inline) return inline;
    const reference = stream.match(/"initialUserState":\{"user":"\$@(\w+)"/)?.[1];

    return reference ? stream.match(new RegExp(`(?:^|\\n)${reference}:\\{"id":(\\d+)`))?.[1] : undefined;
  };

  /**
   * Your list of ads, read now: on Leboncoin the "Mes annonces" call made again (this page's, or the one kept from that
   * page), on Vinted your profile (the page Colisée reads your Vinted ads from). Run by the sweep from any page, and
   * after you post, edit or take down an ad.
   */
  const readAds = async () => {
    try {
      const call = /(^|\.)leboncoin\.fr$/.test(location.hostname) ? adListCall() : null;
      if (call) {
        const {url, method, body, headers, credentials} = call;
        const response = await nativeFetch(url, {method, body, headers, credentials});
        if (response.ok) send('api', url, response.status, await response.text(), body);
        return;
      }
      if (!/(^|\.)vinted\.fr$/.test(location.hostname)) return;
      if (!vintedMember() && !localStorage.getItem(VINTED_MEMBER_KEY)) {
        // Not known yet: asked as Vinted's pages ask it, with the headers they send.
        const who = await nativeFetch('https://core.vinted.fr/api/v2/users/current', {
          credentials: 'include',
          headers: sentHeaders.get('core.vinted.fr') ?? {},
        });
        if (who.ok) noteVintedMember(await who.text());
      }
      const member = vintedMember() ?? localStorage.getItem(VINTED_MEMBER_KEY);
      if (!member) return;
      const profile = `${location.origin}/member/${member}`;
      const response = await nativeFetch(profile, {credentials: 'include'});
      if (response.ok) send('page', profile, response.status, await response.text());
    } catch {
      // Not read this time: the next sweep, or a visit to your ads page, reads it.
    }
  };

  /** Your ads, read once a page has loaded: at most every 5 minutes per site (the time kept in the site's storage). */
  const ADS_READ_KEY = 'colisee.adsReadAt';
  const ADS_EVERY = 5 * 60 * 1000;
  const readAdsIfDue = () => {
    try {
      if (Date.now() - Number(localStorage.getItem(ADS_READ_KEY) ?? 0) < ADS_EVERY) return;
      localStorage.setItem(ADS_READ_KEY, String(Date.now()));
    } catch {
      return;
    }
    void readAds();
  };

  /** After an ad changes: two seconds later (the site takes a moment), once for several calls in a row. */
  let rereading = 0;
  const readAdsAgain = () => {
    clearTimeout(rereading);
    rereading = setTimeout(readAds, 2000);
  };

  const copyResponse = async (url, response, headers, request) => {
    try {
      const kind = kindOf(url, response.headers.get('content-type') ?? '');
      if (!kind) return skip(url);
      const body = await response.clone().text();
      send(kind, url, response.status, body, isAdList(url) ? request : undefined);
      void loadJourney(url, body, headers);
    } catch {
      skip(url);
    }
  };
  window.fetch = async function (...args) {
    const [input, init] = args;
    let call = null;
    try {
      const url = input instanceof Request ? input.url : String(input);
      const method = String(init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const headers = headersOf(input, init);
      const request = 'string' === typeof init?.body ? init.body : undefined;
      const credentials = init?.credentials ?? (input instanceof Request ? input.credentials : 'same-origin');
      noteAdList(url, method, request, headers, credentials);
      noteHeaders(url, method, headers);
      call = {url, method, headers, request};
    } catch {
      // A call the copy cannot follow: it goes out all the same.
    }
    const response = await nativeFetch.apply(this, args);
    if (call) {
      void copyResponse(call.url, response, call.headers, call.request);
      if (isAdChange(call.method, call.url, response.status)) readAdsAgain();
    }

    return response;
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  const nativeSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const addresses = new WeakMap();
  const methods = new WeakMap();
  const requestHeaders = new WeakMap();
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (!requestHeaders.has(this)) requestHeaders.set(this, new Headers());
    try {
      requestHeaders.get(this).append(name, value);
    } catch {
      // A header the browser sets itself: the call still goes out with it.
    }

    return nativeSetHeader.call(this, name, value);
  };
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    requestHeaders.delete(this);
    addresses.set(this, String(url));
    methods.set(this, String(method).toUpperCase());

    return nativeOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    const url = addresses.get(this);
    if (url) {
      const method = methods.get(this) ?? 'GET';
      const request = 'string' === typeof args[0] ? args[0] : undefined;
      try {
        const credentials = this.withCredentials ? 'include' : 'same-origin';
        noteAdList(url, method, request, requestHeaders.get(this) ?? new Headers(), credentials);
        noteHeaders(url, method, requestHeaders.get(this) ?? new Headers());
      } catch {
        // A call the copy cannot follow: it goes out all the same.
      }
      this.addEventListener(
        'loadend',
        () => {
          try {
            if (isAdChange(method, url, this.status)) readAdsAgain();
            const kind = kindOf(url, this.getResponseHeader('content-type') ?? '');
            if (!kind) return skip(url);
            const body =
              '' === this.responseType || 'text' === this.responseType
                ? this.responseText
                : 'json' === this.responseType
                  ? JSON.stringify(this.response)
                  : null;
            if (null === body) return skip(url);
            send(kind, url, this.status, body, isAdList(url) ? request : undefined);
            void loadJourney(url, body, requestHeaders.get(this) ?? new Headers());
          } catch {
            skip(url);
          }
        },
        {once: true},
      );
    }

    return nativeSend.apply(this, args);
  };

  // Every data call the page made, copied or not.
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (!['fetch', 'xmlhttprequest'].includes(entry.initiatorType) || !isData(entry.name)) continue;
        post({kind: 'seen', url: addressOf(entry.name).href});
      }
    }).observe({type: 'resource', buffered: true});
  } catch {
    // No timing list in this frame: nothing to compare with.
  }

  // AliExpress loads orders as scripts that call a function the page names (?callback=): wrap that function as each such
  // script goes in, to copy what it is given.
  const wrapJsonp = node => {
    try {
      if (!(node instanceof HTMLScriptElement) || !node.src) return;
      const address = new URL(node.src);
      const name = address.searchParams.get('callback');
      const original = name && window[name];
      if (!isShopData(address) || 'function' !== typeof original) return;
      window[name] = function (...results) {
        try {
          send('api', node.src, 200, JSON.stringify(results[0]));
        } catch {
          // Not copyable: the page still gets it.
        }

        return original.apply(this, results);
      };
    } catch {
      // Left as it was.
    }
  };
  if (SHOP?.jsonp) {
    for (const method of ['appendChild', 'insertBefore']) {
      const native = Node.prototype[method];
      Node.prototype[method] = function (node, ...rest) {
        wrapJsonp(node);

        return native.call(this, node, ...rest);
      };
    }
  }

  /** Vinted's profile pages (yours lists your ads): the ads are written into the page itself, not fetched. */
  const VINTED_MEMBER = /^\/member\/\d+/;

  /**
   * A page as drawn: copied 4 s after it opens, and again whenever the page moves to another address that passes the
   * test (a shop's order pages, Vinted's profile pages).
   */
  const copyDrawnPages = isWanted => {
    let copied = '';
    const check = () => {
      if (location.href === copied || !isWanted()) return;
      copied = location.href;
      const href = location.href;
      setTimeout(async () => {
        if (location.href !== href) return;
        let page = document.documentElement.outerHTML;
        if (SHOP?.photo && /[?&]id_order=\d/.test(location.search) && window.coliseeShopPhoto) {
          const photo = await window.coliseeShopPhoto().catch(() => null);
          if ('string' === typeof photo && /^https?:\/\//.test(photo)) page = window.coliseeWithPhoto(page, photo);
        }
        send('page', href, 200, page);
      }, 4000);
    };
    check();
    setInterval(check, 2000);
  };

  /** Between two of Colisée's own calls in a sweep, so it reads at about the pace you would click. */
  const SWEEP_PAUSE = 1500;

  /** Your wallet on the site: the money you can withdraw, read last in each sweep (Colisée reminds you of it). */
  const WALLETS = {
    vinted: 'https://core.vinted.fr/api/v2/wallet/invoices/current',
    leboncoin: 'https://api.leboncoin.fr/api/ewallet-account-public-api/v1/ewallet',
  };

  /** The lists of your orders, which bring in the ones started since (a sale made, a purchase paid). */
  const sweepLists = site =>
    'vinted' === site
      ? ['https://api.vinted.fr/messaging/main/inbox']
      : ['seller', 'buyer'].map(
          side =>
            `https://api.leboncoin.fr/api/consumergoods/proxy/v3/pages/transactions?created_at%5Blt%5D=${encodeURIComponent(
              new Date().toISOString(),
            )}&limit=25&user_kind=${side}`,
        );

  /**
   * Your open orders on this site, brought up to date without opening each one: their ids come from Colisée (through
   * relay.js and background.js, which let a page read them unless they were read in the last 2 minutes), and each is
   * read with the calls its own page makes, with the page's own headers, one at a time. On Vinted: the conversation (its
   * steps), the shipment, and once the parcel is sent its tracking. On Leboncoin: the transaction (carrier, tracking,
   * parcel step). The notice on the page says how far it got.
   */
  const sweep = async (site, ids) => {
    const progress = (text, ongoing) => post({kind: 'progress', url: location.href, text, ongoing});
    let refused = 0;
    let finished = false;
    const read = async url => {
      const response = await nativeFetch(url, {
        credentials: 'include',
        headers: sentHeaders.get(addressOf(url).hostname) ?? {},
      });
      const body = await response.text();
      if (response.ok && (response.headers.get('content-type') ?? '').includes('json')) {
        send('api', url, response.status, body);
      } else {
        refused += 1;
        skip(url);
        // Signed out, or asked to slow down: the next calls would be refused too.
        if ([401, 403, 429].includes(response.status)) throw new Error(`refused ${response.status}`);
      }
      await pause(SWEEP_PAUSE);

      return response.ok ? body : null;
    };
    const json = text => {
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    };
    try {
      for (const list of sweepLists(site)) await read(list);
      for (const [index, id] of ids.entries()) {
        progress(`Bringing your open orders up to date: ${index + 1} of ${ids.length}`, true);
        if ('leboncoin' === site) {
          await read(`https://api.leboncoin.fr/api/consumergoods/proxy/v2/pages/transactions/${id}`);
          continue;
        }
        const conversation = json(await read(`https://api.vinted.fr/messaging/main/conversations/${id}`));
        const order = conversation?.data?.order_id ?? conversation?.data?.escrow_order_id;
        if (!/^\d+$/.test(String(order ?? ''))) continue;
        const shipment = json(await read(`https://core.vinted.fr/api/v2/escrow_orders/${order}/shipment`));
        const journeys = JSON.parse(sessionStorage.getItem(JOURNEYS) ?? '[]');
        if (wasSent(shipment?.status) && !journeys.includes(order)) {
          sessionStorage.setItem(JOURNEYS, JSON.stringify([...journeys, order]));
          await read(`https://core.vinted.fr/api/v2/transactions/${order}/shipment/journey_summary`);
        }
        // Its shipping label (a link that works for 7 days), as the sale's own page loads it.
        if (toSend(shipment, vintedMember() ?? localStorage.getItem(VINTED_MEMBER_KEY))) {
          await read(`https://core.vinted.fr/api/v2/shipments/${shipment.id}/label_url`);
        }
      }
      await read(WALLETS[site]);
      finished = true;
      const count = `${ids.length} open ${1 === ids.length ? 'order' : 'orders'}`;
      const done = 0 < ids.length ? `${count} brought up to date` : 'New orders read: none open';
      progress(
        0 < refused ? `${done}, but the site refused ${refused} ${1 === refused ? 'call' : 'calls'}` : done,
        false,
      );
    } catch {
      progress(
        0 < refused
          ? 'The site refused: stopped bringing your open orders up to date'
          : 'Stopped bringing your open orders up to date',
        false,
      );
    }
    // Lets a tab opened only for this read close (relay.js).
    post({kind: 'sweep-done', url: location.href, finished});
  };

  /** Asks Colisée (through relay.js) for this site's open orders a few seconds in, once the page's own calls went out. */
  const startSweep = () => {
    const site = /(^|\.)vinted\.fr$/.test(location.hostname)
      ? 'vinted'
      : /(^|\.)leboncoin\.fr$/.test(location.hostname)
        ? 'leboncoin'
        : null;
    if (!site) return;
    const onAnswer = event => {
      if (event.source !== window || 'colisee-relay' !== event.data?.source || 'sweep-ids' !== event.data.kind) return;
      window.removeEventListener('message', onAnswer);
      const ids = Array.isArray(event.data.ids) ? event.data.ids.filter(id => /^[\w-]+$/.test(String(id))) : [];
      void sweep(site, ids);
    };
    window.addEventListener('message', onAnswer);
    setTimeout(() => post({kind: 'sweep-ask', url: location.href}), 4000);
  };

  // The data a page arrives with: Next.js puts it in __NEXT_DATA__, or streams it in self.__next_f (app router). eBay's
  // order pages are the page itself, and so are the shops'.
  const copyPage = () => {
    if (window !== window.top) return;
    if (SHOP) {
      loadAmazonHistory();
      setTimeout(loadTradeinnTracking, 5000);
      return copyDrawnPages(onShopPage);
    }
    startSweep();
    if (/(^|\.)(vinted|leboncoin)\.fr$/.test(location.hostname)) setTimeout(readAdsIfDue, 5000);
    if (/(^|\.)vinted\.fr$/.test(location.hostname)) {
      copyDrawnPages(() => VINTED_MEMBER.test(location.pathname));
      const member = vintedMember();
      if (member) localStorage.setItem(VINTED_MEMBER_KEY, member);
      const known = member ?? localStorage.getItem(VINTED_MEMBER_KEY);
      if (known) post({kind: 'member', url: location.href, id: known});
    }
    if (EBAY) {
      if (EBAY_ORDER_PAGES.test(location.pathname))
        send('page', location.href, 200, document.documentElement.outerHTML);
      return;
    }
    const nextData = document.getElementById('__NEXT_DATA__');
    if (nextData?.textContent) return send('page', location.href, 200, nextData.textContent);
    const chunks = window.__next_f;
    if (Array.isArray(chunks) && chunks.length > 0) {
      const parts = chunks.map(chunk => chunk?.[1]).filter(part => 'string' === typeof part);
      send('page', location.href, 200, JSON.stringify(parts));
    }
  };
  if ('complete' === document.readyState) copyPage();
  else window.addEventListener('load', copyPage, {once: true});
})();
