// Sends what the pages copied (page-hook.js, relay.js) to Colisée, and keeps a short log for the popup (popup.html).
// Colisée reads the orders out of each copy and keeps them in Redis. `npm run dev` on this Mac comes first, as it also
// keeps the copy in captures/ to write readers from (see local-api.ts); otherwise the live site, with the owner's key
// pasted in the popup.
//
// Badge: "+n" for a few seconds when copies brought n orders Colisée did not have yet, "off" while paused, "!" when
// Colisée did not answer, nothing otherwise.
const LOCAL_URL = 'http://127.0.0.1:5195/api/capture';
const LIVE_URL = 'https://colisee.vumble.dev/api/capture';
const ACCENT = '#24387a';
/** The badge's colour for new orders, and how long "+n" stays after the last one. */
const FRESH = '#2f7d55';
const FRESH_FOR = 8000;
const LOG_SIZE = 40;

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
  [
    'carrier',
    /(^|\.)(mondialrelay\.(com|fr)|vintedgo\.com|laposte\.fr|chronopost\.fr|chronoshop2shop\.fr|dpd\.de|relaiscolis\.com|orangeconnex\.(com|cn))$/,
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
  await chrome.action.setBadgeBackgroundColor({color: ACCENT});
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
  const category = 'saved' === entry.state || 'unsaved' === entry.state ? categoryOf(entry.url) : null;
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
  ['carrier', /^(?!(www\.chronopost\.fr|www\.mondialrelay\.(com|fr)|vintedgo\.com|www\.orangeconnex\.com)\/)/],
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
    await remember({site: capture.site, url: capture.url, label, state});
    if (!answer) await showBadge('!');
    else if (0 < (answer.added ?? 0)) await showFresh(answer.added);
    else await showState();
  }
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

/** A site's open orders are read again from its pages (page-hook.js's sweep) at most this often. */
const SWEEP_EVERY = 15 * 60 * 1000;

/** The site's open orders, by their ids there, from `npm run dev` or else the live site with your key. */
const openOrders = async site => {
  const ask = async (url, key) => {
    try {
      const headers = key ? {authorization: `Bearer ${key}`} : {};
      const response = await fetch(`${url}?open=${site}`, {cache: 'no-store', headers});
      const answer = response.ok ? await response.json() : null;

      return Array.isArray(answer?.ids) ? answer.ids : null;
    } catch {
      return null;
    }
  };
  const local = await ask(LOCAL_URL);
  if (local) return local;
  const {ownerKey} = await chrome.storage.local.get('ownerKey');

  return ownerKey ? ask(LIVE_URL, ownerKey) : null;
};

/** A Vinted or Leboncoin page asks whether to read your open orders there again: yes, with their ids, when it is time. */
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if ('sweep' !== message?.type || !sender.tab?.url) return false;
  const site = siteOf(sender.tab.url);
  if ('vinted' !== site && 'leboncoin' !== site) return false;
  void (async () => {
    const {sweptAt = {}, recording = true} = await chrome.storage.local.get(['sweptAt', 'recording']);
    if (!recording || Date.now() - (sweptAt[site] ?? 0) < SWEEP_EVERY) return reply({ids: null});
    // Taken at once, so two tabs opening together do not both read.
    await chrome.storage.local.set({sweptAt: {...sweptAt, [site]: Date.now()}}).catch(() => {});
    const ids = await openOrders(site);
    if (!ids) await chrome.storage.local.set({sweptAt}).catch(() => {});
    reply({ids});
  })();

  return true;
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

    return {ad: (await chrome.storage.session.get(key))[key] ?? null};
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
