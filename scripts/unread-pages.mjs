// Takes the pages Colisée has no reader for yet from the live site to captures/<site>/, to write their readers from,
// and says what each is. The live site lets go of them once they are saved here.
//
//   node scripts/unread-pages.mjs
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const LIVE = 'https://colisee.vumble.dev/api/capture';
const env = await readFile(join(ROOT, '.env.local'), 'utf8');
const key = env.match(/^OWNER_KEY="?([^"\n]+)/m)?.[1];
const headers = {authorization: `Bearer ${key}`, 'content-type': 'application/json'};

const ask = async (url, options) => {
  const response = await fetch(url, {...options, headers});
  if (!response.ok) throw new Error(`Colisée answered ${response.status}`);

  return response.json();
};

/** One page a call: together they could be more than Vercel lets an answer be. */
let count = 0;
for (;;) {
  const {page} = await ask(`${LIVE}?open=unread`);
  if (!page) break;
  const {id, site, url, kind, body} = page;
  const [at] = id.split(' ');
  const {hostname, pathname} = new URL(url);
  const slug = `${hostname}${pathname}`.replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 100);
  const folder = join(ROOT, 'captures', site);
  await mkdir(folder, {recursive: true});
  const name = `${at.replace(/[:.]/g, '-')}_${kind ?? 'page'}_${slug}.json`;
  let parsed = body;
  try {
    parsed = JSON.parse(body);
  } catch {
    // A page, not data: it stays as text.
  }
  await writeFile(join(folder, name), JSON.stringify({site, url, kind, status: 200, body: parsed}, null, 2));
  await ask(LIVE, {method: 'POST', body: JSON.stringify({unreadTaken: [id]})});
  console.log(`${at.slice(0, 16)}  ${hostname}${pathname.slice(0, 60)}  captures/${site}/${name}`);
  count++;
}
console.log(0 === count ? 'No page waits for a reader.' : `${count} taken.`);
