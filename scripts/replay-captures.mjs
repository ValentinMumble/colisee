// Sends every page kept in captures/ to Colisée again, oldest first, so the orders are read anew into Redis: after a
// reader changes, or to fill a new store. Needs `npm run dev`; the pages are not kept a second time.
//
//   node scripts/replay-captures.mjs          every site
//   node scripts/replay-captures.mjs ebay     one site
//   node scripts/replay-captures.mjs leboncoin messaging-items    one site's pages whose file name has that text
import {readdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';

const ROOT = join(import.meta.dirname, '..', 'captures');
const files = [];
const [only, named] = process.argv.slice(2);
for (const site of await readdir(ROOT)) {
  if (only && site !== only) continue;
  for (const name of await readdir(join(ROOT, site))) {
    if (name.endsWith('.json') && (!named || name.includes(named))) files.push({site, name});
  }
}
// File names start with the time they were saved.
files.sort((one, other) => one.name.localeCompare(other.name));

let read = 0;
for (const {site, name} of files) {
  const {url, kind, status, body} = JSON.parse(await readFile(join(ROOT, site, name), 'utf8'));
  const response = await fetch('http://127.0.0.1:5195/api/capture', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-colisee-replay': '1'},
    body: JSON.stringify({site, kind, url, status, body: 'string' === typeof body ? body : JSON.stringify(body)}),
  });
  if (!response.ok) throw new Error(`${site}/${name}: ${response.status} ${await response.text()}`);
  read += (await response.json()).read;
}
console.log(`${files.length} pages sent, ${read} order facts read`);
