/**
 * Counts the bytes an app exchanges with the shared Redis, which Upstash only shows for all apps together. The same file
 * is in every app that uses it; Usage shows the counts. One hash a month, one field a day, app and place ("live", or
 * "dev" for `npm run dev`): `usage:traffic:2026-12`, `2026-12-16|tillroll|live`.
 */
export const trafficKey = (day: string) => `usage:traffic:${day.slice(0, 7)}`;
/** Answers that come this close together are saved in one go. */
const PAUSE_MS = 300;

type World = typeof globalThis & Record<symbol, unknown>;
type VercelContext = {get?: () => {waitUntil?: (work: Promise<unknown>) => void} | undefined};

const COUNTING = Symbol.for('vumble.redis-traffic');
const VERCEL_CONTEXT = Symbol.for('@vercel/request-context');

/**
 * Starts counting, once per server: the Upstash client has no hook for an answer's size, so this goes around `fetch`
 * and looks only at the calls to the database. A count that fails never fails the call it is about.
 */
export function countTraffic(app: string, url: string, token: string): void {
  const world = globalThis as World;
  if (world[COUNTING] || 'test' === process.env.NODE_ENV) return;
  world[COUNTING] = true;
  const send = globalThis.fetch;
  // Vite says "development"; a .env.local copied from Vercel can say "production" on the Mac too.
  const isLive = 'production' === process.env.VERCEL_ENV && 'development' !== process.env.NODE_ENV;
  const place = isLive ? 'live' : 'dev';
  let unsaved = 0;
  let saving: Promise<void> | null = null;

  const save = async () => {
    await new Promise(resolve => setTimeout(resolve, PAUSE_MS));
    saving = null;
    const counted = unsaved;
    unsaved = 0;
    const day = new Date().toISOString().slice(0, 10);
    const command = ['HINCRBY', trafficKey(day), `${day}|${app}|${place}`, counted];
    try {
      const answer = await send(url, {
        method: 'POST',
        headers: {authorization: `Bearer ${token}`},
        body: JSON.stringify(command),
      });
      if (!answer.ok) unsaved += counted;
    } catch {
      unsaved += counted;
    }
  };

  const count = async (copy: Response, sent: unknown) => {
    try {
      const received = await copy.arrayBuffer();
      unsaved += received.byteLength + ('string' === typeof sent ? Buffer.byteLength(sent) : 0);
      await (saving ??= save());
    } catch {
      // An answer cut short: the app's own read of it tells.
    }
  };

  globalThis.fetch = async (input, init) => {
    const response = await send(input, init);
    const address = input instanceof Request ? input.url : String(input);
    if (!address.startsWith(url)) return response;
    const counted = count(response.clone(), init?.body);
    // On Vercel a server may stop as soon as it has answered: this keeps it up until the count is saved.
    (world[VERCEL_CONTEXT] as VercelContext | undefined)?.get?.()?.waitUntil?.(counted);

    return response;
  };
}
