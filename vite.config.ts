import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import react from '@vitejs/plugin-react';
import {defineConfig, type Plugin} from 'vite';
import {localApi} from './local-api.ts';

/**
 * Writes the service worker (sw/sw.js) into the build, with an id that changes with the build and the files it keeps
 * on the device: all of them, but for the fonts only the Latin ones (the others come when a page needs them).
 */
const serviceWorker = (): Plugin => ({
  name: 'colisee-service-worker',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle)
      .filter(fileName => fileName.startsWith('assets/') && !fileName.endsWith('.woff'))
      .filter(fileName => !fileName.endsWith('.woff2') || /-latin(-ext)?-/.test(fileName))
      .map(fileName => `/${fileName}`)
      .sort();
    const page = bundle['index.html'];
    const pageSource = page && 'asset' === page.type ? String(page.source) : String(Date.now());
    const build = createHash('sha256').update(files.join('\n')).update(pageSource).digest('hex').slice(0, 12);
    const source = readFileSync('sw/sw.js', 'utf8')
      .replace('__BUILD__', build)
      .replace(/\[\s*\/\* FILES \*\/\s*\]/, JSON.stringify(files));
    this.emitFile({type: 'asset', fileName: 'sw.js', source});
  },
});

export default defineConfig(({mode}) => ({
  // 5190 is Retrospin's, 5191 Rreel's, 5192 another app's and 5194 Blotted's: they can all run side by side. The
  // extension sends what it sees to this port first (see local-api.ts).
  server: {
    host: '127.0.0.1',
    port: 5195,
    strictPort: true,
    // Vite's own pages (localhost), and the extension: Safari's calls this server like any other site would.
    cors: {
      origin: /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|safari-web-extension:\/\/.+|chrome-extension:\/\/.+)$/,
    },
  },
  plugins: [react(), serviceWorker(), localApi(mode)],
}));
