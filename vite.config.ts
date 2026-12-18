import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

function listFiles(dir: string, root = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, root));
    else out.push(relative(root, full).split(sep).join('/'));
  }
  return out;
}

/**
 * Generates dist/sw.js after the production build.
 * The precache list contains only the app's own hashed build files, and the
 * cache name embeds a content hash so old and new files are never mixed.
 */
function serviceWorkerPlugin(): Plugin {
  let outDir = '';
  return {
    name: 'snake-arena-sw',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      if (!outDir || !existsSync(outDir)) return;
      const files = listFiles(outDir)
        .filter((f) => f !== 'sw.js' && f !== 'sw.js.map' && !f.endsWith('.map'))
        .sort();
      const hash = createHash('sha256');
      for (const f of files) {
        hash.update(f);
        hash.update(readFileSync(join(outDir, f)));
      }
      const version = hash.digest('hex').slice(0, 12);
      const precache = ['./', ...files.map((f) => `./${f}`)];
      const sw = buildServiceWorker(version, precache);
      writeFileSync(join(outDir, 'sw.js'), sw, 'utf8');
      // eslint-disable-next-line no-console
      console.log(`[sw] generated sw.js (version ${version}, ${precache.length} precached entries)`);
    },
  };
}

function buildServiceWorker(version: string, precache: string[]): string {
  return `/* Snake Arena service worker - generated at build time. */
const VERSION = ${JSON.stringify(version)};
const PRECACHE = ${JSON.stringify(precache)};
const CACHE_PREFIX = 'snake-arena-';
const CACHE_NAME = CACHE_PREFIX + VERSION;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(
        PRECACHE.map(function (entry) {
          var url = new URL(entry, self.registration.scope).href;
          return fetch(new Request(url, { cache: 'reload' }))
            .then(function (response) {
              if (response && (response.ok || response.type === 'opaque')) {
                return cache.put(url, response);
              }
              return undefined;
            })
            .catch(function () {
              return undefined;
            });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (key) {
            return key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME;
          })
          .map(function (key) {
            return caches.delete(key);
          })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // App shell: always serve the cached index.html so the game opens offline.
    var indexUrl = new URL('./index.html', self.registration.scope).href;
    event.respondWith(
      caches.open(CACHE_NAME).then(function (cache) {
        return cache.match(indexUrl, { ignoreVary: true }).then(function (cached) {
          if (cached) return cached;
          return fetch(request).catch(function () {
            return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
          });
        });
      })
    );
    return;
  }

  // Precached static assets: cache first. Anything else goes to the network
  // and is never cached at runtime.
  event.respondWith(
    caches.open(CACHE_NAME).then(function (cache) {
      // ignoreVary: module script requests carry an Origin header while the
      // precached copy was fetched without one; both refer to the same file.
      return cache.match(request, { ignoreSearch: true, ignoreVary: true }).then(function (cached) {
        if (cached) return cached;
        return fetch(request).catch(function () {
          return new Response('', { status: 504, statusText: 'Offline' });
        });
      });
    })
  );
});
`;
}

export default defineConfig({
  base: './',
  plugins: [serviceWorkerPlugin()],
  build: {
    target: 'es2020',
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2600,
    rollupOptions: {
      output: {
        manualChunks: {
          phaser: ['phaser'],
        },
      },
    },
  },
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
});
