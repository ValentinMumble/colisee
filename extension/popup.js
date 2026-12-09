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
