// Sends what the pages copied (page-hook.js, relay.js) to Colisée, and keeps a short log for the popup (popup.html).
// Colisée reads the orders out of each copy and keeps them in Redis. `npm run dev` on this Mac comes first, as it also
// keeps the copy in captures/ to write readers from (see local-api.ts); otherwise the live site, with the owner's key
// pasted in the popup.
//
// Badge: "+n" for a few seconds when copies brought n orders Colisée did not have yet, "off" while paused, "!" when
// Colisée did not answer, nothing otherwise.
const LOCAL_URL = 'http://127.0.0.1:5195/api/capture';
const LIVE_URL = 'https://colisee.vumble.dev/api/capture';
/** The badge's colours, from Colisée's: red when it did not answer, grey while paused, green for new orders. */
const TROUBLE = '#e02424';
const PAUSED = '#5c5c58';
const FRESH = '#008f4e';
/** How long "+n" stays after the last new order. */
const FRESH_FOR = 8000;
const LOG_SIZE = 40;
/** What the log and the page's notice call the price of an ad on your wishlist. */
const WISH_LABEL = 'Wishlist price';

/** What a copy holds, guessed from its address: ticks the popup's checklist. The first that matches wins. */
const CATEGORIES = [
  {id: 'parcels', label: 'Parcel tracking', pattern: /shipment|tracking|journey|parcel|suivi|suivre|\/status\//i},
  {id: 'orders', label: 'Order', pattern: /transaction|order|purchase|commande|\/sales?\b|^\/(ord|vod)\//i},
  {id: 'conversations', label: 'Conversation', pattern: /inbox|conversation|messaging/i},
  {id: 'listings', label: 'Listing', pattern: /wardrobe|dashboard|myads|my-ads|classified|\/items?\b/i},
];

/** Each site by its addresses (the same ids as Colisée's). */
const SITE_HOSTS = [
  ['vinted', /(^|\.)vinted\.fr$/],
  ['leboncoin', /(^|\.)leboncoin\.fr$/],
  ['ebay', /(^|\.)ebay\.(fr|co\.uk|com)$/],
  ['amazon', /(^|\.)amazon\.fr$/],
  ['cdiscount', /(^|\.)cdiscount\.com$/],
  ['fnac', /(^|\.)fnac\.com$/],
  ['aliexpress', /(^|\.)aliexpress\.(com|fr)$/],
  ['banggood', /(^|\.)banggood\.com$/],
  ['decathlon', /(^|\.)decathlon\.fr$/],
  ['darty', /(^|\.)darty\.com$/],
  ['ikea', /(^|\.)ikea\.com$/],
  ['materielnet', /(^|\.)materiel\.net$/],
  ['materielvelo', /(^|\.)materiel-velo\.com$/],
  ['helidigital', /(^|\.)helidigital\.com$/],
  ['originhobbies', /(^|\.)originhobbies\.com$/],
  ['alltricks', /(^|\.)alltricks\.fr$/],
  ['tradeinn', /(^|\.)tradeinn\.com$/],
  [
    'carrier',
    /(^|\.)(mondialrelay\.(com|fr)|vintedgo\.com|laposte\.fr|chronopost\.fr|chronoshop2shop\.fr|dpd\.de|relaiscolis\.com|orangeconnex\.(com|cn)|gls-france\.com)$/,
  ],
];

const siteOf = url => {
  const {hostname} = new URL(url);

  return SITE_HOSTS.find(([, pattern]) => pattern.test(hostname))?.[0] ?? null;
};

const categoryOf = url => CATEGORIES.find(category => category.pattern.test(new URL(url).pathname)) ?? null;

const labelOf = (kind, url) => {
  const label = categoryOf(url)?.label ?? 'Other data';

  return 'page' === kind ? `${label} page` : label;
};

const showBadge = async text => {
  await chrome.action.setBadgeBackgroundColor({color: '!' === text ? TROUBLE : PAUSED});
  await chrome.action.setBadgeText({text});
};

/** New orders read lately: "+n" on the badge, summed while copies keep coming, then the badge goes back to its state. */
let fresh = 0;
let freshTimer;
const showFresh = async added => {
  fresh += added;
  clearTimeout(freshTimer);
  await chrome.action.setBadgeBackgroundColor({color: FRESH});
  await chrome.action.setBadgeText({text: `+${fresh}`});
  freshTimer = setTimeout(() => {
    fresh = 0;
    void showState();
  }, FRESH_FOR);
};

const showState = async () => {
  const {recording = true} = await chrome.storage.local.get('recording');
  // "+n" stays until its time is up, unless recording was paused.
  if (recording && 0 < fresh) return;
  await showBadge(recording ? '' : 'off');
};

/** One log line for the popup: when, which site, what, and whether it was saved. */
const remember = async entry => {
  const {log = [], found = {}} = await chrome.storage.local.get(['log', 'found']);
  // Someone else's ad says nothing of the checklist's pages, which are yours.
  const isPage = WISH_LABEL !== entry.label && ('saved' === entry.state || 'unsaved' === entry.state);
  const category = isPage ? categoryOf(entry.url) : null;
  if (category) found[`${entry.site}:${category.id}`] = true;
  try {
    await chrome.storage.local.set({log: [{...entry, at: Date.now()}, ...log].slice(0, LOG_SIZE), found});
  } catch (error) {
    // Storage full: the read went through all the same.
    console.warn('Colisée could not log a read', error);
  }
};

/**
 * Pages Colisée has no reader for yet (a carrier's Track page). The live site reads nothing from
 * them and keeps no copy, so when `npm run dev` is not running they wait here, in the extension's own storage on this
 * Mac, and go to `npm run dev` the next time it answers: it keeps them in captures/ to write their readers from. Drop a
 * line once its reader is written.
 */
const WANTED = [
  [
    'carrier',
    /^(?!(www\.chronopost\.fr|www\.mondialrelay\.(com|fr)|vintedgo\.com|www\.orangeconnex\.com|www\.laposte\.fr|moncolis\.gls-france\.com)\/)/,
  ],
  // An order page from another shop, saved from the popup: kept until a reader for its shop software exists.
  ['shop', /./],
];
const HELD = 'held';
/** At most this many pages, and about this much in all (Chrome gives an extension 10 MB, Safari less). */
const HELD_COUNT = 20;
const HELD_SIZE = 3 * 1024 * 1024;

/** Tested on the address without its scheme: `www.chronopost.fr/tracking-no-cms/...`. */
const isWanted = capture => {
  const {hostname, pathname} = new URL(capture.url);

  return WANTED.some(([site, pattern]) => site === capture.site && pattern.test(hostname + pathname));
};

/** Keeps a page for `npm run dev`, the newest replacing an older copy of the same address; the oldest go first. */
const hold = async capture => {
  const {[HELD]: held = []} = await chrome.storage.local.get(HELD);
  const next = [...held.filter(entry => entry.url !== capture.url), {...capture, heldAt: Date.now()}];
  while (next.length > HELD_COUNT || (1 < next.length && JSON.stringify(next).length > HELD_SIZE)) next.shift();
  try {
    await chrome.storage.local.set({[HELD]: next});
  } catch (error) {
    // No room left (Safari's storage is small): the page is not kept.
    console.warn('Colisée could not keep a page', error);
  }
};

const post = async (url, capture, key) => {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {'content-type': 'application/json', ...(key ? {authorization: `Bearer ${key}`} : {})},
      body: JSON.stringify(capture),
    });

    if (!response.ok) return null;
    try {
      return await response.json();
    } catch {
      return {};
    }
  } catch {
    return null;
  }
};

/** Hands the held pages to `npm run dev`, oldest first, and lets go of the ones it took. */
const handOver = async () => {
  const {[HELD]: held = []} = await chrome.storage.local.get(HELD);
  if (0 === held.length) return;
  const left = [];
  for (const capture of held) if (!(await post(LOCAL_URL, capture))) left.push(capture);
  // Removing, not writing an empty list: a full storage refuses any write, and the same pages would go again after
  // every read (a Safari page sent 70 times over).
  if (0 === left.length) await chrome.storage.local.remove(HELD);
  else await chrome.storage.local.set({[HELD]: left}).catch(() => chrome.storage.local.remove(HELD));
};

/**
 * To `npm run dev` when it runs (with any page held for it), otherwise to the live site with the owner's key, holding
 * a page it has no reader for yet. Colisée's answer ({read, orders, added}), {held: true} for a page kept for later,
 * or null when nothing took it.
 */
const send = async capture => {
  const local = await post(LOCAL_URL, capture);
  if (local) {
    await handOver();
    return local;
  }
  const {ownerKey} = await chrome.storage.local.get('ownerKey');
  const live = ownerKey ? await post(LIVE_URL, capture, ownerKey) : null;
  if (isWanted(capture) && !(0 < (live?.read ?? 0))) {
    await hold(capture);
    return {...live, held: true};
  }

  return live;
};

const forward = async ({tabId, capture}) => {
  const {recording = true, saved = 0} = await chrome.storage.local.get(['recording', 'saved']);
  const label = labelOf(capture.kind, capture.url);
  let state = 'paused';
  if (recording) {
    const answer = await send(capture);
    state = answer?.held ? 'held' : answer ? 'saved' : 'unsaved';
    if (answer && !answer.held) await chrome.storage.local.set({saved: saved + 1});
    // A page that names an order Colisée knows, and gave none: the site changed it, Colisée's reader needs an update.
    if (answer?.missed)
      await remember({site: capture.site, url: capture.url, label: `${label}: not understood`, state: 'unsaved'});
    else await remember({site: capture.site, url: capture.url, label, state});
    if (!answer || answer.missed) await showBadge('!');
    else if (0 < (answer.added ?? 0)) await showFresh(answer.added);
    else await showState();
  }
  if (!tabId) return;
  try {
    await chrome.tabs.sendMessage(tabId, {type: 'read', url: capture.url, label, state}, {frameId: 0});
  } catch {
    // The tab was closed or moved on.
  }
};

// One task at a time, so the count and the log stay right when a page sends several copies at once.
const waiting = [];
let working = false;
const queue = async task => {
  waiting.push(task);
  if (working) return;
  working = true;
  while (waiting.length > 0) {
    // A task that fails must not hold up the ones after it.
    try {
      await waiting.shift()();
    } catch (error) {
      console.warn('Colisée task failed', error);
    }
  }
  working = false;
};

/** A site's open orders are read again in the background (and in a tab opened for that) at most this often. */
const SWEEP_EVERY = 15 * 60 * 1000;
/**
 * And from a page you open yourself (page-hook.js's sweep) at most this often: you are looking, so it reads unless it
 * just did, whichever page of the site it is (the home page as much as an order's).
 */
const PAGE_SWEEP_EVERY = 2 * 60 * 1000;

/** The site's open orders, by their ids there, from `npm run dev` or else the live site with your key. */
const askOpen = async site => {
  const ask = async (url, key) => {
    try {
      const headers = key ? {authorization: `Bearer ${key}`} : {};
      const response = await fetch(`${url}?open=${site}`, {cache: 'no-store', headers});
      const answer = response.ok ? await response.json() : null;

      return Array.isArray(answer?.ids) ? answer : null;
    } catch {
      return null;
    }
  };
  const local = await ask(LOCAL_URL);
  if (local) return local;
  const {ownerKey} = await chrome.storage.local.get('ownerKey');

  return ownerKey ? ask(LIVE_URL, ownerKey) : null;
};

/** A site's open order ids, from Colisée, or null when it does not answer. */
const openOrders = async site => (await askOpen(site))?.ids ?? null;

/** The servers each site's pages load your orders from, and whose headers a page hands over. */
const READ_HOSTS = {vinted: ['api.vinted.fr', 'core.vinted.fr'], leboncoin: ['api.leboncoin.fr']};

/** When a site's open orders were last read again; `at` undefined gives its turn back. Writes that site's time only. */
const setSwept = async (site, at) => {
  const {sweptAt = {}} = await chrome.storage.local.get('sweptAt');
  await chrome.storage.local.set({sweptAt: {...sweptAt, [site]: at}}).catch(() => {});
};

/** The sites whose turn is being taken now: two asks at the same moment (two tabs, a tab and the alarm) read once. */
const taking = new Set();

/**
 * Whether it is too early to read a site again with no page of it open, for the time chosen on Usage (minutes, 0 for
 * never), or `usual`. 5 minutes early is on time: a read lands a few seconds after its 30-minute alarm, so the one due an
 * hour later would be just under an hour old, and skipped until the alarm after.
 */
const isTooEarly = (site, open, sweptAt, usual) => {
  const minutes = open.every?.[site] ?? usual;

  return (
    0 === minutes || Date.now() - Math.max(Date.parse(open.readAt ?? '') || 0, sweptAt ?? 0) < (minutes - 5) * 60_000
  );
};

/** How often each site is read with no page of it open, in minutes, unless another time was chosen on Usage. */
const USUAL = {vinted: 60, leboncoin: 30};

/**
 * Takes a site's turn to read its open orders again, if the last read is older than `every`: a page's sweep and the
 * background read share it, a page waiting less. The background's (`timed`) also waits for the time chosen on Usage.
 */
const takeTurn = async (site, every = SWEEP_EVERY, timed = false) => {
  if (taking.has(site)) return null;
  taking.add(site);
  try {
    const {sweptAt = {}, recording = true} = await chrome.storage.local.get(['sweptAt', 'recording']);
    if (!recording || Date.now() - (sweptAt[site] ?? 0) < every) return null;
    await setSwept(site, Date.now());
    const open = await askOpen(site);
    const ids = open && !(timed && isTooEarly(site, open, sweptAt[site], USUAL[site])) ? open.ids : null;
    if (!ids) await setSwept(site, sweptAt[site]);

    return ids;
  } finally {
    taking.delete(site);
  }
};

let headersWritten = Promise.resolve();

/**
 * A Vinted or Leboncoin page hands over the headers it sends to its servers (page-hook.js's noteHeaders), kept in the
 * extension's storage on this Mac for the background read. They can hold your sign-in to that site, so they go nowhere
 * else, and only from that site's own pages.
 */
chrome.runtime.onMessage.addListener((message, sender) => {
  if ('headers' !== message?.type || !sender.tab?.url) return false;
  const hosts = READ_HOSTS[siteOf(sender.tab.url)] ?? [];
  if (!hosts.includes(message.host)) return false;
  void (async () => {
    try {
      const headers = JSON.parse(message.headers);
      if (!headers || 'object' !== typeof headers || Object.values(headers).some(value => 'string' !== typeof value))
        return;
      // One write at a time: a Vinted page calls its two servers within milliseconds, and two writes of the whole list
      // at once would keep only the last one's server.
      headersWritten = headersWritten
        .then(async () => {
          const {siteHeaders = {}} = await chrome.storage.local.get('siteHeaders');
          await chrome.storage.local.set({siteHeaders: {...siteHeaders, [message.host]: headers}});
        })
        .catch(() => {});
      await headersWritten;
    } catch {
      // Not headers, or storage full: the next page call tries again.
    }
  })();

  return false;
});

/**
 * What the background read needs to read your ads, handed over by the sites' own pages: your Vinted member number (its
 * profile lists your ads), and Leboncoin's "Mes annonces" call (address, method and body).
 */
chrome.runtime.onMessage.addListener((message, sender) => {
  if (!['member', 'ad-list'].includes(message?.type) || !sender.tab?.url) return false;
  const site = siteOf(sender.tab.url);
  void (async () => {
    try {
      if ('member' === message.type && 'vinted' === site && /^\d+$/.test(message.id)) {
        await chrome.storage.local.set({vintedMember: message.id});
      }
      if ('ad-list' === message.type && 'leboncoin' === site) {
        const call = JSON.parse(message.call);
        const address = new URL(call.url);
        if ('api.leboncoin.fr' === address.hostname && 'string' === typeof call.body) {
          await chrome.storage.local.set({leboncoinAdList: {url: address.href, method: call.method, body: call.body}});
        }
      }
    } catch {
      // Not kept: the next page hands it over again.
    }
  })();

  return false;
});

/** Your ads on a site, read with no page open: Vinted's profile page, or Leboncoin's list call made again. */
const readAdsInBackground = async (site, siteHeaders) => {
  const {vintedMember, leboncoinAdList} = await chrome.storage.local.get(['vintedMember', 'leboncoinAdList']);
  if ('vinted' === site && vintedMember) {
    const url = `https://www.vinted.fr/member/${vintedMember}`;
    const response = await fetch(url, {credentials: 'include'});
    const body = await response.text();
    if (!response.ok)
      return remember({site, url, label: `Background read refused (${response.status})`, state: 'unsaved'});
    await queue(() => forward({tabId: null, capture: {site, kind: 'page', url, status: response.status, body}}));
  }
  if ('leboncoin' === site && leboncoinAdList) {
    const {url, method, body: request} = leboncoinAdList;
    const headers = new Headers(siteHeaders['api.leboncoin.fr'] ?? {});
    headers.set('content-type', 'application/json');
    const response = await fetch(url, {method, body: request, headers, credentials: 'include'});
    const body = await response.text();
    if (!response.ok)
      return remember({site, url, label: `Background read refused (${response.status})`, state: 'unsaved'});
    await queue(() =>
      forward({tabId: null, capture: {site, kind: 'api', url, status: response.status, body, request}}),
    );
  }
};

/** Between two of the background read's calls, about the pace you would click. */
const READ_PAUSE = 1500;
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

/** The lists of your orders on a site, which bring in the ones started since. */
/** Your wallet on each site (the same calls as page-hook.js's sweep). */
const WALLETS = {
  vinted: 'https://core.vinted.fr/api/v2/wallet/invoices/current',
  leboncoin: 'https://api.leboncoin.fr/api/ewallet-account-public-api/v1/ewallet',
};

const orderLists = site =>
  'vinted' === site
    ? ['https://api.vinted.fr/messaging/main/inbox']
    : ['seller', 'buyer'].map(
        side =>
          `https://api.leboncoin.fr/api/consumergoods/proxy/v3/pages/transactions?created_at%5Blt%5D=${encodeURIComponent(
            new Date().toISOString(),
          )}&limit=25&user_kind=${side}`,
      );

/**
 * Your open orders on a site, read with no page open: the same calls page-hook.js's sweep makes from a page, sent from
 * here with your cookies for that site and the headers its pages last sent. The site may refuse them (it sees they do
 * not come from its pages, or the sign-in in those headers has expired): the read then stops at the first refusal and
 * says so in the popup's log, and the next visit to the site brings fresh headers.
 */
const readInBackground = async site => {
  const ids = await takeTurn(site, SWEEP_EVERY, true);
  if (!ids) return;
  const {siteHeaders = {}, vintedMember} = await chrome.storage.local.get(['siteHeaders', 'vintedMember']);
  const read = async url => {
    const response = await fetch(url, {credentials: 'include', headers: siteHeaders[new URL(url).hostname] ?? {}});
    const body = await response.text();
    await pause(READ_PAUSE);
    if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) {
      await remember({site, url, label: `Background read refused (${response.status})`, state: 'unsaved'});
      throw Object.assign(new Error(`${site} refused ${response.status}`), {status: response.status});
    }
    await queue(() => forward({tabId: null, capture: {site, kind: 'api', url, status: response.status, body}}));

    return body;
  };
  const json = text => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  try {
    for (const list of orderLists(site)) await read(list);
    await readAdsInBackground(site, siteHeaders);
    await pause(READ_PAUSE);
    for (const id of ids) {
      if ('leboncoin' === site) {
        await read(`https://api.leboncoin.fr/api/consumergoods/proxy/v2/pages/transactions/${id}`);
        continue;
      }
      const conversation = json(await read(`https://api.vinted.fr/messaging/main/conversations/${id}`));
      const order = conversation?.data?.order_id ?? conversation?.data?.escrow_order_id;
      if (!/^\d+$/.test(String(order ?? ''))) continue;
      const shipment = json(await read(`https://core.vinted.fr/api/v2/escrow_orders/${order}/shipment`));
      const status = Number(shipment?.status);
      if (300 <= status && status < 500) {
        await read(`https://core.vinted.fr/api/v2/transactions/${order}/shipment/journey_summary`);
      }
      // A sale of yours still to send (230, paid): its shipping label, a link that works for 7 days.
      if (
        230 === status &&
        vintedMember &&
        String(shipment.sender_id) === vintedMember &&
        /^\d+$/.test(String(shipment.id))
      ) {
        await read(`https://core.vinted.fr/api/v2/shipments/${shipment.id}/label_url`);
      }
    }
    // Last, your wallet on the site: the money you can withdraw, which Colisée reminds you of.
    await read(WALLETS[site]);
  } catch (error) {
    // Refused (the headers kept have expired) or cut off: the turn goes back, so the next page you open on the site
    // reads them with fresh headers rather than wait 15 minutes. Not when the site asked to slow down.
    if (429 !== error?.status) await setSwept(site, undefined);
    console.warn('Colisée background read stopped', error);
    // Leboncoin refused: one of its pages reads them instead, in a tab of its own (below).
    if ('leboncoin' === site && undefined !== error?.status && 429 !== error.status) await openReadTab('leboncoin');
  }
};

/**
 * A page of each site opened in a background tab to read it, as any of its pages does (page-hook.js's sweep): the tab
 * closes when that is done, or after 3 minutes at most. Vinted refuses calls that do not come from its own pages, so
 * it is always read that way; Leboncoin only when it refused the background read (its kept sign-in expired).
 */
const READ_MARK = '#colisee-read';
const READ_PAGES = {
  vinted: `https://www.vinted.fr/inbox${READ_MARK}`,
  leboncoin: `https://www.leboncoin.fr/compte/part/mes-transactions${READ_MARK}`,
};
/** The carriers' Track pages are opened the same way, one after the other (openTrackPages). */
const TRACK = 'carrier';
/** The tab opened for a site (its id, in this browser's session), and the alarm that closes it if its read never ends. */
const openedKey = site => `opened-${site}-tab`;
const closeAlarm = site => `close-${site}-tab`;

/** The tab opened for a site is gone, or yours now: nothing closes it any more. */
const forgetOpenedTab = async site => {
  await chrome.storage.session.remove(openedKey(site));
  await chrome.alarms.clear(closeAlarm(site));
};

const closeOpenedTab = async site => {
  const key = openedKey(site);
  const {[key]: opened, [TRACK_URL]: url} = await chrome.storage.session.get([key, TRACK_URL]);
  if (undefined === opened) return;
  await forgetOpenedTab(site);
  await chrome.tabs.remove(opened).catch(() => {});
  if (TRACK === site) {
    await closeByAddress(url);
    await openNextTrackPage();
  }
};

/**
 * Closes a Track page by its address, when its tab got another id (Safari, after a redirect): a tab behind yours whose
 * address starts with the one opened. One you look at stays.
 */
const closeByAddress = async url => {
  if (!url) return;
  const tabs = await chrome.tabs.query({active: false}).catch(() => []);
  const strays = tabs.filter(tab => tab.url?.startsWith(url.split('#')[0]) && undefined !== tab.id);
  if (strays.length) await chrome.tabs.remove(strays.map(tab => tab.id)).catch(() => {});
};

/**
 * The site a tab was opened to read, if it was one of those: by its id, or for a Track page by its address too, as
 * Safari can give the tab another id when the page redirects (Vinted Go).
 */
const openedFor = async (tabId, tabUrl) => {
  if (undefined === tabId) return undefined;
  const sites = [...Object.keys(READ_PAGES), TRACK];
  const opened = await chrome.storage.session.get([...sites.map(openedKey), TRACK_URL]);
  const byId = sites.find(site => opened[openedKey(site)] === tabId);
  if (byId) return byId;
  const url = opened[TRACK_URL];
  const isTrackTab = undefined !== opened[openedKey(TRACK)] && url && tabUrl?.startsWith(url.split('#')[0]);

  return isTrackTab ? TRACK : undefined;
};

/**
 * Opens a site's page in a background tab to read it, unless one is open already, or it is not time: the last read of
 * its orders (in this browser or another: Colisée says when) is younger than the time chosen on Usage.
 */
const openReadTab = async site => {
  const {sweptAt = {}, recording = true} = await chrome.storage.local.get(['sweptAt', 'recording']);
  if (!recording || Date.now() - (sweptAt[site] ?? 0) < SWEEP_EVERY) return;
  if (undefined !== (await chrome.storage.session.get(openedKey(site)))[openedKey(site)]) return;
  const open = await askOpen(site);
  if (!open?.ids.length) return;
  // Not this browser's last turn: a Leboncoin read just refused gave it back.
  if (isTooEarly(site, open, open.readAt ? 0 : sweptAt[site], USUAL[site])) return;
  try {
    const tab = await chrome.tabs.create({url: READ_PAGES[site], active: false});
    await chrome.storage.session.set({[openedKey(site)]: tab.id});
    await chrome.alarms.create(closeAlarm(site), {delayInMinutes: 3});
  } catch (error) {
    // No browser window open: the next alarm tries again.
    console.warn(`Colisée could not open a ${site} tab`, error);
  }
};

/**
 * The Track pages are asked for about every 3 hours: a little under, as their turn comes on the 30-minute alarm. With a
 * longer time chosen on Usage, Colisée answers with none until then.
 */
const TRACK_EVERY = 175 * 60 * 1000;
/** The ones still to open this time, in this browser's session. */
const TRACK_QUEUE = 'track-pages';
/** The address of the Track page open now: Safari can give its tab another id when the page redirects (Vinted Go). */
const TRACK_URL = 'track-page-url';

/** A page of a carrier, or of an Amazon parcel: nothing else is opened, whatever Colisée answers. */
const isTrackPage = url => {
  try {
    const {protocol, pathname} = new URL(url);

    return (
      'https:' === protocol &&
      (TRACK === siteOf(url) || ('amazon' === siteOf(url) && pathname.startsWith('/progress-tracker/')))
    );
  } catch {
    return false;
  }
};

/**
 * Opens the next Track page in a background tab. page-hook.js copies it as one you open yourself, then relay.js says it
 * is read and the tab closes, which opens the one after. A carrier that asks to prove you are no robot gets no answer:
 * its tab closes like the others, and that parcel waits until you open its page.
 */
const openNextTrackPage = async () => {
  const {[TRACK_QUEUE]: pages = []} = await chrome.storage.session.get(TRACK_QUEUE);
  const [next, ...left] = pages;
  if (undefined === next) return;
  await chrome.storage.session.set({[TRACK_QUEUE]: left});
  try {
    // Marked like the read pages, so the page knows it was opened to be read even when this forgot its tab (relay.js).
    const tab = await chrome.tabs.create({url: next.split('#')[0] + READ_MARK, active: false});
    await chrome.storage.session.set({[openedKey(TRACK)]: tab.id, [TRACK_URL]: next});
    await chrome.alarms.create(closeAlarm(TRACK), {delayInMinutes: 2});
  } catch (error) {
    // No browser window open: the next alarm asks again.
    await chrome.storage.session.remove(TRACK_QUEUE);
    await setSwept(TRACK, undefined);
    console.warn('Colisée could not open a Track page', error);
  }
};

/** The parcels on their way: each one's Track page, opened and read in turn, unless it was read lately (Colisée knows). */
const openTrackPages = async () => {
  const {sweptAt = {}, recording = true} = await chrome.storage.local.get(['sweptAt', 'recording']);
  if (!recording || Date.now() - (sweptAt[TRACK] ?? 0) < TRACK_EVERY) return;
  if (undefined !== (await chrome.storage.session.get(openedKey(TRACK)))[openedKey(TRACK)]) return;
  const pages = await openOrders(TRACK);
  if (!pages) return;
  await setSwept(TRACK, Date.now());
  await chrome.storage.session.set({[TRACK_QUEUE]: pages.filter(isTrackPage)});
  await openNextTrackPage();
};

/** A Track page asks whether it was opened to be read: it then says when it is (relay.js). */
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ('is-opened' !== message?.type) return false;
  void (async () => reply({opened: TRACK === (await openedFor(sender.tab?.id, sender.tab?.url))}))();

  return true;
});

chrome.alarms?.onAlarm.addListener(alarm => {
  const site = [...Object.keys(READ_PAGES), TRACK].find(each => closeAlarm(each) === alarm.name);
  if (site) void closeOpenedTab(site);
});
chrome.tabs.onRemoved.addListener(async tabId => {
  const site = await openedFor(tabId);
  if (!site) return;
  await forgetOpenedTab(site);
  if (TRACK === site) await openNextTrackPage();
});

/** Every 30 minutes while the browser runs: Vinted (in a tab of its own, see above), the Track pages, then Leboncoin. */
const READ_ALARM = 'read-open-orders';
const keepReading = async () => {
  if (!chrome.alarms) return;
  // Made again only when missing: making it again on every wake would push it back each time.
  if (!(await chrome.alarms.get(READ_ALARM))) await chrome.alarms.create(READ_ALARM, {periodInMinutes: 30});
};
chrome.alarms?.onAlarm.addListener(async alarm => {
  if (READ_ALARM !== alarm.name) return;
  await openReadTab('vinted');
  await openTrackPages();
  await readInBackground('leboncoin');
});
void keepReading();

/**
 * A page asks before loading anything by itself (Amazon's other years, a Vinted parcel's tracking, Tradeinn's) whether
 * the copies would be kept: copying is on, and Colisée answers (`npm run dev`, or the live site with your key).
 */
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ('can-save' !== message?.type) return false;
  void (async () => {
    const {recording = true, ownerKey} = await chrome.storage.local.get(['recording', 'ownerKey']);
    if (!recording) return reply({ok: false});
    if (ownerKey) return reply({ok: true});
    try {
      reply({ok: (await fetch(LOCAL_URL, {cache: 'no-store'})).ok});
    } catch {
      reply({ok: false});
    }
  })();

  return true;
});

/** A Vinted or Leboncoin page asks whether to read your open orders there again: yes, with their ids, when it is time. */
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ('sweep' !== message?.type || !sender.tab?.url) return false;
  const site = siteOf(sender.tab.url);
  if ('vinted' !== site && 'leboncoin' !== site) return false;
  void (async () => {
    const opened = await openedFor(sender.tab.id);
    // Opened from Colisée's link to be read now (relay.js): however recent the last read.
    reply({ids: await takeTurn(site, opened ? SWEEP_EVERY : message.asked ? 0 : PAGE_SWEEP_EVERY)});
  })();

  return true;
});

/** A page's sweep ended: the tab opened for it, here or from Colisée's link (`close`), closes. */
chrome.runtime.onMessage.addListener((message, sender) => {
  if ('sweep-done' !== message?.type || undefined === sender.tab?.id) return false;
  void (async () => {
    const opened = await openedFor(sender.tab.id, sender.tab.url);
    if (opened) await closeOpenedTab(opened);
    // A Track tab under another id than the one noted closes too (after, so its going opens no second page).
    if (TRACK === opened) await chrome.tabs.remove(sender.tab.id).catch(() => {});
    else if (!opened && true === message.close) await chrome.tabs.remove(sender.tab.id).catch(() => {});
  })();

  return false;
});

/** You started using a tab opened to be read: it stays. */
chrome.runtime.onMessage.addListener((message, sender) => {
  if ('keep-tab' !== message?.type) return false;
  void (async () => {
    const opened = await openedFor(sender.tab?.id, sender.tab?.url);
    if (opened) await forgetOpenedTab(opened);
    if (TRACK === opened) await openNextTrackPage();
  })();

  return false;
});

chrome.runtime.onMessage.addListener((message, sender) => {
  // The popup saw `npm run dev` answer.
  if ('hand-over' === message?.type) return void queue(handOver);
  const site = sender.tab?.url ? siteOf(sender.tab.url) : null;
  if (!site || undefined === sender.tab.id) return;
  if ('capture' === message?.type) {
    const {kind, url, status, body, request} = message;
    const asked = 'string' === typeof request ? {request} : {};
    void queue(() => forward({tabId: sender.tab.id, capture: {site, kind, url, status, body, ...asked}}));
  } else if ('missed' === message?.type) {
    void queue(() => remember({site, url: message.url, label: labelOf('api', message.url), state: 'missed'}));
  }
});

// Copying an ad to the other site (copy.js): the ad is kept for the new ad form's tab, in session storage (it outlives
// this worker going to sleep, not the browser), and its photos are downloaded here, where the sites' image servers
// can be read, and handed over as JPEG.
const COPY_KEY = tabId => `copy:${tabId}`;

const jpegOf = async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Status ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({type: 'image/jpeg', quality: 0.92})).arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }

  return `data:image/jpeg;base64,${btoa(binary)}`;
};

const copyTask = async (message, sender) => {
  if ('copy-ad' === message.type) {
    const tab = await chrome.tabs.create({url: message.form, index: (sender.tab?.index ?? 0) + 1});
    await chrome.storage.session.set({[COPY_KEY(tab.id)]: message.ad});

    return {ok: true};
  }
  if ('copy-take' === message.type) {
    const key = COPY_KEY(sender.tab?.id);
    const ad = (await chrome.storage.session.get(key))[key] ?? null;
    // Given once: reloading the form, or starting another ad in this tab after publishing, starts empty.
    await chrome.storage.session.remove(key);

    return {ad};
  }
  if ('copy-photos' === message.type) {
    const photos = [];
    for (const url of message.urls ?? []) {
      try {
        photos.push(await jpegOf(url));
      } catch {
        // A photo that would not load is left out.
      }
    }

    return {photos};
  }

  return null;
};

/** The ads on your wishlist, asked again after this long: one you just added counts almost at once. */
const WISHED_FOR = 20 * 1000;
const AD_PAGES = {
  vinted: id => `https://www.vinted.fr/items/${id}`,
  leboncoin: id => `https://www.leboncoin.fr/ad/ad/${id}`,
};
let wished = {at: 0, ids: [], wishes: []};

// An ad you opened on Vinted or Leboncoin (copy.js): whether it is on your wishlist, or else what you want, for the page
// to compare it with; then its price for Colisée.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ('wish-ask' !== message?.type) return false;
  void (async () => {
    const {recording = true} = await chrome.storage.local.get('recording');
    if (!recording) return reply({wanted: false});
    if (WISHED_FOR < Date.now() - wished.at) {
      const {ids = [], wishes = []} = (await askOpen('wishlist')) ?? {};
      wished = {at: Date.now(), ids, wishes};
    }
    const wanted = wished.ids.includes(message.ad);
    reply(wanted ? {wanted} : {wanted, wishes: wished.wishes});
  })();

  return true;
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if ('wish-seen' !== message?.type || !sender.tab?.url) return false;
  const site = siteOf(sender.tab.url);
  if (!AD_PAGES[site] || !/^\d+$/.test(message.id)) return false;
  const url = AD_PAGES[site](message.id);
  void queue(async () => {
    const answer = await send({site, url, wish: message.wish});
    const state = answer ? 'saved' : 'unsaved';
    await remember({site, url, label: WISH_LABEL, state});
    await chrome.tabs
      .sendMessage(sender.tab.id, {type: 'read', url, label: WISH_LABEL, state}, {frameId: 0})
      .catch(() => {});
  });

  return false;
});

// The page found that an ad is something you want (`found`), or you said it is not (`not`): Colisée's list changes.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ('wish-found' !== message?.type || !sender.tab?.url) return false;
  const site = siteOf(sender.tab.url);
  // The ad's own address, for the link on your list.
  const {url} = message;
  if (!AD_PAGES[site] || !URL.canParse(url) || siteOf(url) !== site) return false;
  void queue(async () => {
    const answer = await send({site, url, wish: message.wish}).catch(() => null);
    wished.at = 0;
    reply({ok: 0 < (answer?.read ?? 0)});
    await remember({site, url, label: WISH_LABEL, state: answer ? 'saved' : 'unsaved'});
  });

  return true;
});

// "Save this order" in the popup: an order page from a shop Colisée has no site for, sent like any copied page.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ('save-shop-page' !== message?.type || sender.tab) return false;
  const capture = {site: 'shop', kind: 'page', url: message.url, status: 200, body: message.body};
  void queue(async () => {
    const answer = await send(capture).catch(() => null);
    const state = answer?.held ? 'held' : answer ? 'saved' : 'unsaved';
    const outcome = {url: capture.url, state, read: answer?.read ?? 0, at: Date.now()};
    reply(outcome);
    // Also in storage, where the popup looks too: Safari may not hand a late reply back to it.
    await chrome.storage.local.set({shopSaved: outcome}).catch(() => {});
    await remember({site: 'shop', url: capture.url, label: 'Order page', state});
  });

  return true;
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!String(message?.type ?? '').startsWith('copy-')) return false;
  copyTask(message, sender).then(reply, () => reply(null));

  return true;
});

chrome.tabs.onRemoved.addListener(tabId => void chrome.storage.session.remove(COPY_KEY(tabId)));

chrome.storage.onChanged.addListener(changes => {
  if (changes.recording) void showState();
});

// Safari ignores the manifest's "world": "MAIN", so page-hook.js is registered here once more, in the page's own world
// (Safari takes that from scripting.registerContentScripts). Chrome keeps the manifest's.
const PAGE_HOOK = 'page-hook';
const hookPagesInSafari = async () => {
  if (!chrome.runtime.getURL('').startsWith('safari-web-extension:')) return;
  const [{js, matches}] = chrome.runtime.getManifest().content_scripts;
  const script = {id: PAGE_HOOK, js, matches, runAt: 'document_start', allFrames: true, world: 'MAIN'};
  try {
    const registered = await chrome.scripting.getRegisteredContentScripts({ids: [PAGE_HOOK]});
    if (0 < registered.length) await chrome.scripting.updateContentScripts([script]);
    else await chrome.scripting.registerContentScripts([script]);
  } catch (error) {
    console.warn('Colisée could not hook the pages', error);
  }
};
void hookPagesInSafari();

chrome.runtime.onInstalled.addListener(showState);
chrome.runtime.onStartup.addListener(showState);
chrome.runtime.onStartup.addListener(hookPagesInSafari);
