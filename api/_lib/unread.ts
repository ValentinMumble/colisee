import {gunzipSync, gzipSync} from 'node:zlib';
import {READERS} from './readers.js';
import {redis} from './store.js';

/**
 * Pages of yours Colisée has no reader for yet (a carrier's Track page, an order saved from an unknown shop), kept so
 * their reader can be written: by "<when> <address>", each body compressed. scripts/unread-pages.mjs takes them to
 * captures/ and off this list. They name you, so the ones nobody takes go after a month.
 */
export const UNREAD = 'colisee:unread';

/** At most this many, the oldest going first; and no page over this size once compressed. */
const COUNT = 20;
const SIZE = 200_000;
const MONTH = 30 * 24 * 60 * 60;

/** A carrier with a reader: what it left out of a page there holds no parcel. */
const hasReader = (host: string) =>
  READERS.some(({site, page}) => 'carrier' === site && page instanceof RegExp && page.test(`${host}/`));

type Page = {site: string; url: string; kind?: unknown; body: unknown};

/** Whether a page nothing was read from is worth a reader. */
export const wantsReader = (site: string, url: string): boolean =>
  'shop' === site || ('carrier' === site && !hasReader(new URL(url).hostname));

/** Keeps such a page, in place of an older copy of the same address; whether it did. */
export async function keepUnread({site, url, kind, body}: Page): Promise<boolean> {
  // `npm run dev` keeps every page in captures/ already.
  if (process.env.COLISEE_LOCAL || !wantsReader(site, url)) return false;
  const packed = gzipSync('string' === typeof body ? body : JSON.stringify(body)).toString('base64');
  if (packed.length > SIZE) return false;
  const others = (await redis().hkeys(UNREAD)).sort();
  const copies = others.filter(id => id.endsWith(` ${url}`));
  const rest = others.filter(id => !copies.includes(id));
  const gone = [...copies, ...rest.slice(0, Math.max(0, rest.length - COUNT + 1))];
  const id = `${new Date().toISOString()} ${url}`;
  const change = redis()
    .multi()
    .hset(UNREAD, {[id]: {site, url, kind, packed}})
    .expire(UNREAD, MONTH);
  if (0 < gone.length) change.hdel(UNREAD, ...gone);
  await change.exec();

  return true;
}

/** The oldest page kept: one at a time, since together they could be more than Vercel lets an answer be. */
export async function oldestUnread(): Promise<(Page & {id: string}) | null> {
  const [id] = (await redis().hkeys(UNREAD)).sort();
  const kept = id ? await redis().hget<Omit<Page, 'body'> & {packed: string}>(UNREAD, id) : null;
  if (!id || !kept) return null;
  const {packed, ...page} = kept;

  return {id, ...page, body: gunzipSync(Buffer.from(packed, 'base64')).toString('utf8')};
}

/** The pages now in captures/: kept no more. */
export async function unreadTaken(ids: unknown): Promise<void> {
  const taken = Array.isArray(ids) ? ids.filter((id): id is string => 'string' === typeof id) : [];
  if (0 < taken.length) await redis().hdel(UNREAD, ...taken);
}
