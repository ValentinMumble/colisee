// The toolbar popup: whether Colisée is reading and saving, which kinds of pages were opened so far on each site, and
// the last reads (background.js keeps the log).
const LOCAL_URL = 'http://127.0.0.1:5195/api/capture';
const LIVE_URL = 'https://colisee.vumble.dev/api/capture';

const SITES = [
  {
    id: 'vinted',
    name: 'Vinted',
    steps: [
      {id: 'conversations', label: 'Inbox'},
      {id: 'orders', label: 'An order'},
      {id: 'parcels', label: "A parcel's tracking"},
      {id: 'listings', label: 'Your wardrobe'},
    ],
  },
  {
    id: 'leboncoin',
    name: 'Leboncoin',
    steps: [
      {id: 'conversations', label: 'Messages'},
      {id: 'orders', label: 'Your transactions'},
      {id: 'parcels', label: "A parcel's tracking"},
      {id: 'listings', label: 'Your ads'},
    ],
  },
  {
    id: 'ebay',
    name: 'eBay',
    steps: [
      {id: 'orders', label: 'Your purchases'},
      {id: 'parcels', label: "A parcel's tracking"},
    ],
  },
  {
    id: 'shops',
    name: 'Shops',
    steps: [
      {site: 'amazon', id: 'orders', label: 'Amazon'},
      {site: 'cdiscount', id: 'orders', label: 'Cdiscount'},
      {site: 'fnac', id: 'orders', label: 'Fnac'},
      {site: 'aliexpress', id: 'orders', label: 'AliExpress'},
      {site: 'banggood', id: 'orders', label: 'Banggood'},
      {site: 'decathlon', id: 'orders', label: 'Decathlon'},
      {site: 'darty', id: 'orders', label: 'Darty'},
      {site: 'ikea', id: 'orders', label: 'IKEA'},
      {site: 'shop', id: 'orders', label: 'Other shops (Save this order)'},
    ],
  },
  {
    id: 'carrier',
    name: 'Carriers',
    steps: [{id: 'parcels', label: 'A Track page, from an order'}],
  },
];

/** A site's name, shops included. */
const nameOf = id =>
  SITES.find(site => site.id === id)?.name ??
  SITES.flatMap(site => site.steps).find(step => step.site === id)?.label ??
  id;

const STATES = {
  saved: 'Saved',
  unsaved: 'Not saved',
  missed: "Couldn't read",
  paused: 'Paused',
  held: 'Kept for npm run dev',
};

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (undefined !== text) node.textContent = text;

  return node;
};

const timeOf = at => new Date(at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'});

const render = async () => {
  const {recording = true, log = [], found = {}} = await chrome.storage.local.get(['recording', 'log', 'found']);

  const toggle = document.getElementById('toggle');
  toggle.textContent = recording ? 'Pause' : 'Resume';
  toggle.className = recording ? '' : 'resume';

  document.getElementById('checklist').replaceChildren(
    ...SITES.map(site => {
      const column = element('div', 'site');
      column.append(element('h3', '', site.name));
      for (const step of site.steps) {
        const done = Boolean(found[`${step.site ?? site.id}:${step.id}`]);
        column.append(element('div', done ? 'step done' : 'step', `${done ? '✓' : '○'} ${step.label}`));
      }

      return column;
    }),
  );

  const list = document.getElementById('log');
  if (0 === log.length) {
    list.replaceChildren(
      element('li', 'empty', 'Nothing read yet. Open your orders on Vinted, Leboncoin, eBay or a shop.'),
    );
    return;
  }
  list.replaceChildren(
    ...log.map(entry => {
      const item = element('li', `entry ${entry.state}`);
      const {pathname} = new URL(entry.url);
      item.append(
        element('span', 'time', timeOf(entry.at)),
        element('span', 'what', `${nameOf(entry.site)} · ${entry.label}`),
        element('span', 'state', STATES[entry.state] ?? entry.state),
        element('span', 'path', pathname),
      );

      return item;
    }),
  );
};

const answers = async url => {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
};

/** Where the copies go: `npm run dev` first, else the live site when the key is saved. */
const checkServer = async () => {
  const server = document.getElementById('server');
  const {ownerKey} = await chrome.storage.local.get('ownerKey');
  document.getElementById('key').hidden = Boolean(ownerKey);
  document.getElementById('key-saved').hidden = !ownerKey;
  const {held = []} = await chrome.storage.local.get('held');
  const waiting = document.getElementById('held');
  waiting.hidden = 0 === held.length;
  waiting.textContent = `${held.length} ${1 === held.length ? 'page waits' : 'pages wait'} for npm run dev (no reader yet).`;
  if (await answers(LOCAL_URL)) {
    server.textContent = 'Saving to Colisée on this Mac (npm run dev).';
    server.className = 'server ok';
    if (0 < held.length) {
      chrome.runtime.sendMessage({type: 'hand-over'}).catch(() => {});
      waiting.textContent = `Handing ${held.length} kept ${1 === held.length ? 'page' : 'pages'} to npm run dev.`;
    }
  } else if (ownerKey && (await answers(LIVE_URL))) {
    server.textContent = 'Saving to colisee.vumble.dev.';
    server.className = 'server ok';
  } else {
    server.textContent = ownerKey
      ? "colisee.vumble.dev doesn't answer: check your connection."
      : 'Nowhere to save: paste your Colisée key below, or start npm run dev.';
    server.className = 'server bad';
  }
};

// "Save this order": copies the page open in this tab (the popup's click lends the extension that tab, activeTab) and
// sends it as an order page from another shop.
const SAVED_NOTES = {
  read: 'Saved: Colisée read this order.',
  kept: "Saved, but Colisée can't read this shop's pages yet: the page is kept so a reader can be written.",
  held: "Kept until npm run dev runs: Colisée can't read this shop's pages yet.",
  unsaved: "Colisée didn't answer. Is the key saved?",
};

/**
 * Runs in the order's page: the first item's picture, looked up on the shop, as order pages often show none. The
 * shop's search, asked from its own page (PrestaShop's answers in JSON, each product with its cover picture), and the
 * first result's picture; null when there is no item or no answer.
 */
const lookUpPhoto = async () => {
  const cells = [...(document.querySelector('#order-products tbody tr')?.querySelectorAll('td') ?? [])];
  const cell =
    cells.find(one => /^(produit|product)$/i.test(one.dataset.label ?? '')) ??
    cells.find(one => one.querySelector('strong'));
  const name = (cell?.querySelector('strong') ?? cell)?.textContent
    ?.replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+-\s+[^-:]+:\s*.+$/, '');
  if (!name) return null;
  const search = new URL('/index.php', location.origin);
  const query = {controller: 'search', s: name, ajax: '1', 'from-xhr': '1', resultsPerPage: '1'};
  for (const [key, value] of Object.entries(query)) search.searchParams.set(key, value);
  try {
    const response = await fetch(search, {
      headers: {accept: 'application/json', 'x-requested-with': 'XMLHttpRequest'},
      signal: AbortSignal.timeout(8000),
    });
    const text = await response.text();
    try {
      const cover = JSON.parse(text).products?.[0]?.cover;
      const url = cover?.bySize?.home_default?.url ?? cover?.medium?.url ?? cover?.large?.url ?? cover?.small?.url;
      if (url) return url;
    } catch {
      // A search page in HTML: its first product picture.
    }

    return text.match(/https?:[^"'\s]+-(home|medium|large)_default\/[^"'\s]+\.(jpe?g|png|webp)/)?.[0] ?? null;
  } catch {
    return null;
  }
};

/** The copied page with the picture found for it, in a meta tag the reader looks for. */
const withPhoto = (html, photo) => {
  const meta = `<meta name="colisee:photo" content="${photo.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;

  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, head => head + meta) : meta + html;
};

document.getElementById('save-shop').addEventListener('click', async () => {
  const note = document.getElementById('save-shop-note');
  note.hidden = false;
  note.className = 'server';
  note.textContent = 'Saving…';
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    if (!tab?.id || !/^https?:/.test(tab.url ?? '')) throw new Error('Not a web page');
    const [{result: page}] = await chrome.scripting.executeScript({
      target: {tabId: tab.id},
      func: () => document.documentElement.outerHTML,
    });
    let body = page;
    try {
      const [{result: photo}] = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: lookUpPhoto});
      if ('string' === typeof photo && /^https?:\/\//.test(photo)) body = withPhoto(page, photo);
    } catch {
      // No picture: the order is saved without one.
    }
    const asked = Date.now();
    // The worker's reply, or what it left in storage (Safari may not hand a late reply back); a minute at most.
    const stored = new Promise(resolve => {
      const look = changes => {
        const saved = changes.shopSaved?.newValue;
        if (saved?.url !== tab.url || saved.at < asked) return;
        chrome.storage.onChanged.removeListener(look);
        resolve(saved);
      };
      chrome.storage.onChanged.addListener(look);
    });
    const timeout = new Promise((_resolve, reject) => setTimeout(() => reject(new Error('No answer')), 60000));
    const sent = chrome.runtime.sendMessage({type: 'save-shop-page', url: tab.url, body});
    const answer = await Promise.race([sent.then(reply => reply ?? stored), stored, timeout]);
    const outcome =
      'unsaved' === answer?.state ? 'unsaved' : 'held' === answer?.state ? 'held' : 0 < answer?.read ? 'read' : 'kept';
    note.className = `server ${'read' === outcome ? 'ok' : 'unsaved' === outcome ? 'bad' : ''}`;
    note.textContent = SAVED_NOTES[outcome];
  } catch (error) {
    note.className = 'server bad';
    note.textContent =
      'No answer' === error?.message
        ? "The extension didn't answer. Reload it and try again."
        : "Couldn't read this page.";
  }
});

document.getElementById('key').addEventListener('submit', async event => {
  event.preventDefault();
  const input = document.getElementById('key-input');
  if (!input.value.trim()) return;
  await chrome.storage.local.set({ownerKey: input.value.trim()});
  input.value = '';
  await checkServer();
});

document.getElementById('key-forget').addEventListener('click', async () => {
  await chrome.storage.local.remove('ownerKey');
  await checkServer();
});

document.getElementById('toggle').addEventListener('click', async () => {
  const {recording = true} = await chrome.storage.local.get('recording');
  await chrome.storage.local.set({recording: !recording});
});

document.getElementById('clear').addEventListener('click', async () => {
  await chrome.storage.local.set({log: [], found: {}, saved: 0});
});

chrome.storage.onChanged.addListener(() => void render());
void render();
void checkServer();
