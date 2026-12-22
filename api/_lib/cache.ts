import {getCache} from '@vercel/functions';

/**
 * Vercel's own cache, shared by every server of the app and kept from one deployment to the next: a server that starts
 * takes the lists from there, and the shared Redis (10 GB a month for every app) sends only what changed since. Free up
 * to 1M reads and 200K writes a month, of 8 KB each. It may forget a value at any time, so whatever is in it can be read
 * from Redis too. Off Vercel (`npm run dev`), nothing is kept.
 */
const cache = () => (process.env.VERCEL ? getCache({namespace: 'colisee'}) : null);

/** What the cache holds under this name; null when it holds nothing or does not answer. */
export async function recall<Value>(name: string): Promise<Value | null> {
  try {
    return ((await cache()?.get(name)) as Value | null | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Keeps a value (2 MB at most) for this many seconds. Failing only costs the next server a longer read. */
export async function remember(name: string, value: unknown, seconds: number): Promise<void> {
  try {
    await cache()?.set(name, value, {ttl: seconds});
  } catch {
    // The next server to start reads from Redis.
  }
}
