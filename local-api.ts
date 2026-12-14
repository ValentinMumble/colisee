import {existsSync} from 'node:fs';
import {mkdir, writeFile} from 'node:fs/promises';
import type {IncomingMessage} from 'node:http';
import {join} from 'node:path';
import {loadEnv, type Plugin, type ViteDevServer} from 'vite';

/**
 * `npm run dev` serves the routes of api/ itself, with the variables of .env.local (the shared Redis), so Colisée runs
 * without `vercel dev`. A request needs no key (COLISEE_LOCAL): only this Mac can reach it, though a web page from
 * another site is refused (owner.ts).
 *
 * It also keeps each page the extension sends in captures/<site>/, to write the readers from. That folder holds orders,
 * messages and buyers' names: it never leaves this Mac (gitignored, .vercelignored, and the live site has no such step).
 */

/** Largest page kept: a page's data, not a photo. */
const MAX_BYTES = 5 * 1024 * 1024;

const readBody = async (request: AsyncIterable<Buffer>): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('Too big');
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
};

/** A file name from the time and the address: `2026-12-09T10-50-12-345Z_api_api-v2-transactions-123.json`. */
const fileNameOf = (kind: string, url: string): string => {
  const {pathname, search} = new URL(url);
  const slug = `${pathname}${search}`
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 100);

  return `${new Date().toISOString().replace(/[:.]/g, '-')}_${kind}_${slug || 'home'}.json`;
};

/** The sites Colisée reads (Site in api/_lib/orders.ts). */
const SITE_IDS =
  /^(vinted|leboncoin|ebay|amazon|cdiscount|fnac|aliexpress|banggood|decathlon|darty|ikea|materielnet|materielvelo|helidigital|originhobbies|alltricks|tradeinn|shop|carrier|mail)$/;

/** Keeps the page the extension sent in captures/<site>/, its body parsed when it is JSON. */
const keepCapture = async (server: ViteDevServer, raw: Buffer) => {
  const capture = JSON.parse(raw.toString('utf8'));
  if (!SITE_IDS.test(capture?.site) || 'string' !== typeof capture.url) return;
  const folder = join(server.config.root, 'captures', capture.site);
  await mkdir(folder, {recursive: true});
  const fileName = fileNameOf(String(capture.kind), capture.url);
  let body: unknown = capture.body;
  try {
    body = JSON.parse(capture.body);
  } catch {
    // A page's data that is not JSON stays as text.
  }
  await writeFile(join(folder, fileName), JSON.stringify({...capture, body}, null, 2));
  server.config.logger.info(`captured ${capture.site}/${fileName}`);
};

const route = async (server: ViteDevServer, request: IncomingMessage, url: URL, body?: Buffer): Promise<Response> => {
  const name = url.pathname.slice('/api/'.length).replace(/\/$/, '');
  if (!/^[a-z-]+$/.test(name) || !existsSync(join(server.config.root, 'api', `${name}.ts`))) {
    return Response.json({error: 'No such route'}, {status: 404});
  }
  const module = (await server.ssrLoadModule(`/api/${name}.ts`)) as Record<
    string,
    (request: Request) => Promise<Response>
  >;
  const handler = module[request.method ?? 'GET'];
  if (!handler) return Response.json({error: 'Method not allowed'}, {status: 405});
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) if ('string' === typeof value) headers.set(key, value);

  return handler(new Request(url, {method: request.method, headers, body: body ? new Uint8Array(body) : undefined}));
};

/**
 * The variables of the .env files, put into process.env for the routes. loadEnv lets process.env win over the files, so
 * the keys written on the last start are cleared first: a restart after an .env.local edit sees it.
 */
const applyEnv = (mode: string, root: string) => {
  for (const key of (process.env.COLISEE_ENV_KEYS ?? '').split(',').filter(Boolean)) delete process.env[key];
  const fromFiles = Object.entries(loadEnv(mode, root, '')).filter(([key]) => !(key in process.env));
  Object.assign(process.env, Object.fromEntries(fromFiles), {
    COLISEE_LOCAL: '1',
    COLISEE_ENV_KEYS: fromFiles.map(([key]) => key).join(','),
  });
};

export function localApi(mode: string): Plugin {
  return {
    name: 'colisee-local-api',
    apply: 'serve',
    configureServer(server) {
      applyEnv(mode, server.config.root);
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`);
        // Only a route (`/api/orders`): the app's own modules under api/ (`/api/_lib/orders.ts`) are Vite's to serve.
        if (!/^\/api\/[a-z-]+\/?$/.test(url.pathname)) return next();
        const answer = async () => {
          const hasBody = 'GET' !== request.method && 'HEAD' !== request.method;
          const body = hasBody ? await readBody(request) : undefined;
          // A replay (scripts/replay-captures.mjs) sends pages already kept.
          if (body && '/api/capture' === url.pathname && !request.headers['x-colisee-replay']) {
            await keepCapture(server, body).catch(error => server.config.logger.warn(`not kept: ${error}`));
          }
          const result = await route(server, request, url, body);
          response.statusCode = result.status;
          result.headers.forEach((value, key) => response.setHeader(key, value));
          response.end(Buffer.from(await result.arrayBuffer()));
        };
        answer().catch(error => {
          response.statusCode = 500;
          response.end(String(error));
        });
      });
    },
  };
}
