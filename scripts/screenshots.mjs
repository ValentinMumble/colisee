// Takes the README's screenshots (docs/*.png) from made-up orders, never yours: it starts Vite on its own port, answers
// the app's /api calls with the sample orders below, and draws each photo as an emoji on a coloured square.
//
//   node scripts/screenshots.mjs
//
// Needs Playwright's Chromium once: npx playwright-core install chromium-headless-shell
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {createServer} from 'vite';

const PORT = 5199;
const OUT = new URL('../docs/', import.meta.url);

/** A day `ago` days before today, as the app stores it ("2026-12-07"), and as a note says it ("7 Dec"). */
const day = ago => {
  const date = new Date();
  date.setDate(date.getDate() - ago);

  return date.toISOString().slice(0, 10);
};
const short = ago => new Date(`${day(ago)}T12:00:00`).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'});

const photo = (emoji, background) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="${background}"/>` +
      `<text x="120" y="152" font-size="110" text-anchor="middle">${emoji}</text></svg>`,
  )}`;

let next = 1000;
const order = ({site, side, title, emoji, background, price, ago, stage, steps = [], ...rest}) => {
  next += 1;
  const paid = {at: day(ago), label: 'Paid'};

  return {
    key: `${site}:${next}`,
    site,
    side,
    title,
    photo: photo(emoji, background),
    price,
    currency: 'EUR',
    createdAt: day(ago),
    updatedAt: day(Math.max(0, ago - 2)),
    stage,
    timeline: [paid, ...steps],
    url: 'https://example.com/',
    ...rest,
  };
};

const ORDERS = [
  order({
    site: 'vinted',
    side: 'sale',
    title: 'Wool coat, size M',
    emoji: '🧥',
    background: '#3d4a5c',
    price: 4500,
    ago: 1,
    stage: 'paid',
    person: 'lea.martin',
    carrier: 'Mondial Relay',
    steps: [{at: day(1), label: 'Shipping label ready', detail: `Send by ${short(-6)}`}],
  }),
  order({
    site: 'vinted',
    side: 'sale',
    title: 'Film camera, 35 mm, with its strap',
    emoji: '📷',
    background: '#5b4636',
    price: 8000,
    ago: 4,
    stage: 'shipped',
    person: 'hugo_b',
    carrier: 'Vinted Go',
    trackingNumber: '0000000000001',
    trackingUrl: 'https://example.com/',
    steps: [
      {at: day(3), label: 'Tracking number created'},
      {at: day(2), label: 'Handed to the carrier'},
      {at: day(1), label: 'On its way', detail: `Expected ${short(-2)} to ${short(-4)}`},
    ],
  }),
  order({
    site: 'leboncoin',
    side: 'sale',
    title: 'Road bike helmet, size M',
    emoji: '⛑️',
    background: '#2f4f43',
    price: 2500,
    ago: 3,
    stage: 'shipped',
    person: 'Camille',
    carrier: 'Mondial Relay',
    steps: [{at: day(1), label: 'Handed to the carrier'}],
  }),
  order({
    site: 'leboncoin',
    side: 'purchase',
    title: 'Wooden chess set',
    emoji: '♟️',
    background: '#6b5a3e',
    price: 3000,
    ago: 5,
    stage: 'pickup',
    person: 'Martin',
    carrier: 'Mondial Relay',
    point: {name: 'CORNER SHOP, 12 HIGH STREET', address: '12 High Street, 75011 Paris'},
    steps: [
      {at: day(3), label: 'Handed to the carrier'},
      {at: day(0), label: 'At the pick-up point', detail: `Collect by ${short(-8)}`},
    ],
  }),
  order({
    site: 'ebay',
    side: 'purchase',
    title: 'Mechanical keyboard, 75 %',
    emoji: '⌨️',
    background: '#33384a',
    price: 6276,
    currency: 'USD',
    euros: 5390,
    ago: 6,
    stage: 'shipped',
    person: 'keys_and_co',
    steps: [{at: day(4), label: 'Shipped', detail: `Expected ${short(-3)}`}],
  }),
  order({
    site: 'amazon',
    side: 'purchase',
    title: 'USB-C cable, 2 m',
    emoji: '🔌',
    background: '#3a3a3a',
    price: 1299,
    ago: 2,
    stage: 'delivered',
    steps: [{at: day(0), label: 'Delivered'}],
  }),
  order({
    site: 'vinted',
    side: 'sale',
    title: 'Running shoes, size 42',
    emoji: '👟',
    background: '#45586b',
    price: 3500,
    ago: 9,
    stage: 'done',
    person: 'nico.r',
    steps: [
      {at: day(5), label: 'Delivered'},
      {at: day(3), label: 'Finished'},
    ],
  }),
  order({
    site: 'decathlon',
    side: 'purchase',
    title: 'Hiking backpack, 30 L',
    emoji: '🎒',
    background: '#30455e',
    price: 4999,
    ago: 18,
    stage: 'done',
  }),
  order({
    site: 'leboncoin',
    side: 'sale',
    title: 'Board game, 2 to 6 players',
    emoji: '🎲',
    background: '#5e3b3b',
    price: 2000,
    ago: 22,
    stage: 'done',
    person: 'Sophie',
  }),
  order({
    site: 'ikea',
    side: 'purchase',
    title: 'Desk lamp',
    emoji: '💡',
    background: '#4a4a32',
    price: 2499,
    ago: 26,
    stage: 'done',
  }),
  order({
    site: 'vinted',
    side: 'purchase',
    title: 'Jazz record, 1959 pressing',
    emoji: '💿',
    background: '#2e2e3e',
    price: 1500,
    ago: 30,
    stage: 'done',
    person: 'vinyl_corner',
  }),
  order({
    site: 'cdiscount',
    side: 'purchase',
    title: 'Coffee grinder',
    emoji: '☕',
    background: '#4b3a2e',
    price: 3990,
    ago: 33,
    stage: 'cancelled',
  }),
  order({
    site: 'vinted',
    side: 'sale',
    title: "Kids' bike, 16 inch",
    emoji: '🚲',
    background: '#36503f',
    price: 6000,
    ago: 41,
    stage: 'done',
    person: 'julie_d',
  }),
  order({
    site: 'banggood',
    side: 'purchase',
    title: 'Soldering iron kit',
    emoji: '🔧',
    background: '#4d3f3f',
    price: 2136,
    ago: 45,
    stage: 'done',
  }),
  order({
    site: 'aliexpress',
    side: 'purchase',
    title: 'Bike lights, front and back',
    emoji: '🔦',
    background: '#3c3c4c',
    price: 849,
    ago: 50,
    stage: 'done',
  }),
  order({
    site: 'darty',
    side: 'purchase',
    title: 'Electric kettle, 1.7 L',
    emoji: '🫖',
    background: '#404b52',
    price: 3499,
    ago: 58,
    stage: 'done',
  }),
  order({
    site: 'leboncoin',
    side: 'sale',
    title: 'Ceramic plant pots, set of 3',
    emoji: '🪴',
    background: '#3f5240',
    price: 1800,
    ago: 66,
    stage: 'done',
    person: 'Thomas',
  }),
];

/** Money left on the wallets (made up), shown in the title bar. */
const WALLETS = {
  vinted: {available: 1250, coming: 3000, at: new Date().toISOString()},
  leboncoin: {available: 4500, coming: 0, at: new Date().toISOString()},
};

const ADS = [
  {title: 'Road bike, 54 cm, 2019', emoji: '🚴', background: '#2f4f43', price: 42000, ago: 3, views: 58, favourites: 6},
  {title: 'Espresso machine', emoji: '☕', background: '#4b3a2e', price: 9000, ago: 8, views: 31, favourites: 2},
  {
    title: 'Graphic novels, set of 5',
    emoji: '📚',
    background: '#3d4a5c',
    price: 2500,
    ago: 15,
    views: 12,
    favourites: 1,
  },
].map(({emoji, background, ago, ...ad}, index) => ({
  key: `leboncoin:${index}`,
  site: 'leboncoin',
  photo: photo(emoji, background),
  url: 'https://example.com/',
  listedAt: day(ago),
  open: true,
  messages: index,
  ...ad,
}));

const server = await createServer({server: {port: PORT, strictPort: true}, logLevel: 'warn'});
await server.listen();
const browser = await chromium.launch();

/** A page of the app at this size, its /api answered with the sample orders. */
const open = async (viewport, path = '/', ready = '.order') => {
  const context = await browser.newContext({viewport, deviceScaleFactor: 2, colorScheme: 'dark'});
  // Every call to /api is answered here, whatever it asks (?since=...): one let through would reach your real orders.
  const answers = {
    '/api/orders': {orders: ORDERS, wallets: WALLETS, version: 'sample'},
    '/api/ads': {ads: ADS, version: 'sample'},
    '/api/capture': {running: true},
  };
  await context.route(
    // Not the code the app shares with the server, which Vite serves from there.
    url => url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/_lib/'),
    route => {
      const answer = answers[new URL(route.request().url()).pathname];

      return answer ? route.fulfill({json: answer}) : route.abort();
    },
  );
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${PORT}${path}`);
  await page.waitForSelector(ready);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);

  return page;
};

try {
  await mkdir(OUT, {recursive: true});

  const desktop = await open({width: 1280, height: 860});
  await desktop.screenshot({path: new URL('desktop.png', OUT).pathname});

  const phone = await open({width: 390, height: 844});
  await phone.screenshot({path: new URL('phone.png', OUT).pathname});

  // An open order: its timeline, carrier and tracking link.
  await phone.getByText('Film camera, 35 mm').click();
  await phone.waitForTimeout(600);
  // Its links above the dock.
  await phone.evaluate(() => window.scrollTo({top: 300}));
  await phone.waitForTimeout(300);
  await phone.screenshot({path: new URL('phone-order.png', OUT).pathname});

  // The Stats view, as a tap on the totals opens it.
  const stats = await open({width: 1280, height: 1100}, '/stats', '.figures');
  await stats.screenshot({path: new URL('stats.png', OUT).pathname});

  console.log('docs/desktop.png, docs/phone.png, docs/phone-order.png, docs/stats.png');
} finally {
  await browser.close();
  await server.close();
}
