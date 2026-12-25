import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import ts from 'typescript'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stampComponentSources } from './src/features/devRequests/pick/componentSourceTransform.ts'

// Stamps each React component's root element with data-src="src/…/File.tsx#Name"
// (Dev Requests → Pick on page names the component and file it picked from).
// All builds; +~1% bundle. DEV_SRC_STAMP=0 turns it off (e.g. to measure).
// Insertions stay on their own line, so line numbers in sourcemaps hold.
function componentSourceStamp(): Plugin {
  const root = process.cwd()
  return {
    name: 'lasci:component-source-stamp',
    enforce: 'pre',
    apply: () => process.env.DEV_SRC_STAMP !== '0',
    transform(code, id) {
      const file = id.split('?')[0]
      if (!file.endsWith('.tsx') || file.includes('/node_modules/')) return null
      const rel = path.relative(root, file).split(path.sep).join('/')
      if (!rel.startsWith('src/')) return null
      const out = stampComponentSources(ts, code, rel)
      return out == null ? null : { code: out, map: null }
    },
  }
}

export default defineConfig({
  // One id per build: shared/query/persist.ts drops a device copy another build wrote.
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  resolve: {
    // The app uses no Supabase Realtime, but supabase-js would bring realtime-js (16 kB gzip) to every page:
    // the stub keeps the methods the client calls (verify-realtime-stub).
    alias: [{ find: /^@supabase\/realtime-js$/, replacement: fileURLToPath(new URL('./src/integrations/supabase/realtimeStub.ts', import.meta.url)) }],
  },
  plugins: [
    componentSourceStamp(),
    react(),
    VitePWA({
      // 'prompt': a new version installs and WAITS; src/app/serviceWorkerUpdate.ts
      // lets it take over at a quiet moment (app in the background, or left
      // alone) and reloads then. 'autoUpdate' reloaded the page the moment a
      // deploy's worker was ready — on opening the app and mid-work.
      registerType: 'prompt',
      // We register the service worker ourselves (src/main.tsx).
      injectRegister: false,
      base: '/Project_Daily/',
      scope: '/Project_Daily/',
      includeAssets: ['favicon.svg', 'logo.svg'],
      manifest: {
        name: "Lasci's Board",
        short_name: 'Board',
        description: 'Personal dashboard — daily planning, tasks, media, training',
        // Matched to the app's actual light-mode header/canvas surfaces —
        // the old #ef4444 red predated the amber/cream design entirely and
        // tinted the installed PWA's splash/chrome the wrong color.
        theme_color: '#F3F5F9',
        background_color: '#F3F5F9',
        display: 'standalone',
        start_url: '/Project_Daily/',
        scope: '/Project_Daily/',
        icons: [
          {
            src: '/Project_Daily/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: '/Project_Daily/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'maskable',
          },
        ],
        // #43 — home-screen long-press quick actions (Android; harmless on iOS).
        shortcuts: [
          { name: 'Personal', short_name: 'Personal', url: '/Project_Daily/#/daily',    icons: [{ src: '/Project_Daily/favicon.svg', sizes: 'any', type: 'image/svg+xml' }] },
          { name: 'Log food', short_name: 'Food',     url: '/Project_Daily/#/recipes',  icons: [{ src: '/Project_Daily/favicon.svg', sizes: 'any', type: 'image/svg+xml' }] },
          { name: 'Work',     short_name: 'Work',     url: '/Project_Daily/#/work',     icons: [{ src: '/Project_Daily/favicon.svg', sizes: 'any', type: 'image/svg+xml' }] },
          { name: 'Training', short_name: 'Training', url: '/Project_Daily/#/training', icons: [{ src: '/Project_Daily/favicon.svg', sizes: 'any', type: 'image/svg+xml' }] },
        ],
      },
      workbox: {
        // Web Push handlers (push + notificationclick) live in public/push-sw.js
        // and are imported into the Workbox-generated SW — generateSW mode can't
        // express them otherwise. Relative path so it resolves under the Pages base.
        importScripts: ['push-sw.js'],
        // No skipWaiting: the new worker waits until serviceWorkerUpdate.ts
        // sends SKIP_WAITING at a quiet moment. Until then the old worker keeps
        // serving this page's own files, so a chunk loaded late never 404s.
        // clientsClaim: once it takes over, it serves every open tab at once.
        clientsClaim: true,
        // Above workbox's 2 MiB default, so no big chunk silently drops out of
        // the precache (pages load on demand since 12.10.2026: src/app/pages.ts).
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // Cache static assets indefinitely
        runtimeCaching: [
          {
            // The bundled Inter font files (fetched on demand by unicode-range).
            urlPattern: /\.woff2$/i,
            handler: 'CacheFirst',
            options: { cacheName: 'fonts', expiration: { maxEntries: 12, maxAgeSeconds: 365 * 24 * 60 * 60 } },
          },
          {
            urlPattern: /^https:\/\/image\.tmdb\.org\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'tmdb-images',
              expiration: { maxEntries: 200, maxAgeSeconds: 7 * 24 * 60 * 60 },
            },
          },
          {
            // MET's radar nowcast, warnings and air quality (Home, features/home/api/metExtras.ts): straight from the
            // network, never kept. A copy half an hour old is no use for the next minutes' rain, and their answers
            // name the neighbourhood the phone is in. Listed before the forecast's rule below, which would catch them.
            urlPattern: /^https:\/\/api\.met\.no\/weatherapi\/(?:nowcast|metalerts|airqualityforecast)\//i,
            handler: 'NetworkOnly',
          },
          {
            // Yr.no weather API
            urlPattern: /^https:\/\/api\.met\.no\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'weather-api',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 5, maxAgeSeconds: 30 * 60 },
            },
          },
          {
            // EnTur's place search (features/home/api/enturGeocoder.ts): straight from the network, never kept. With
            // the phone's position known, its address carries that position as a ranking hint (two decimals).
            // Listed before the Entur rule below, which would catch it.
            urlPattern: /^https:\/\/api\.entur\.io\/geocoder\//i,
            handler: 'NetworkOnly',
          },
          {
            // EnTur transit API
            urlPattern: /^https:\/\/api\.entur\.io\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'transit-api',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 10, maxAgeSeconds: 2 * 60 },
            },
          },
        ],
      },
    }),
  ],
  base: '/Project_Daily/',
  build: {
    // dist/.vite/manifest.json: every chunk's static imports, read by
    // scripts/verify-bundle-budget.mjs (what a page downloads before it can
    // render). The app never loads it and the service worker doesn't cache it.
    manifest: true,
    rolldownOptions: {
      output: {
        // Fewer files for a start (owner, 22.12.2026: "But remember first goal is to load app and data faster!"). Every icon and
        // every date helper two or more parts of the app share used to be a file of its own (52 of the 194 files
        // Personal needed before it could draw were single icons): each kind is now one file. Only modules shared by
        // two or more chunks are taken, so a page's own code stays with the page, and nothing else is regrouped —
        // grouping the app's own modules made every page download half as much again (measured, 22.12.2026;
        // docs/platform-shell.md, "Code loading").
        codeSplitting: {
          groups: [
            { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/, minShareCount: 2 },
            { name: 'dates', test: /node_modules[\\/]date-fns[\\/]/, minShareCount: 2 },
          ],
        },
      },
    },
  },
})
