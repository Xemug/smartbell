import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

import { colors } from './src/styles/designTokens';

const color = (name: string) => colors.find((c) => c.name === name)?.value;

// The dev server proxies /api to the FastAPI app. API_URL overrides the target, e.g. when
// port 8000 is already taken.
const apiUrl = process.env.API_URL ?? 'http://localhost:8000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'illustrations/*.svg'],
      workbox: {
        // The push and notificationclick handlers. Not precached: the worker keeps its own copy.
        importScripts: ['push-sw.js'],
        // Nor the payments SDK: it is large, only the purchase screens load it, and needs signal.
        globIgnores: ['push-sw.js', '**/Purchases*.js'],
        // The app is one file of just over 2 MiB, the default limit. Past the limit the build fails,
        // since the app wouldn't open without signal.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // Also the Latin subset of the self-hosted fonts (es-MX and en need no other), so text
        // keeps its typeface offline.
        globPatterns: ['**/*.{js,css,html}', '**/*-latin-[0-9]*-normal-*.woff2'],
        // Navigations to the api (same origin in production) must not get the cached SPA shell.
        // The legal pages come from the network, so a changed text shows at once.
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/openapi\.json$/,
          /^\/docs/,
          /^\/(privacidad|terminos)\/?$/,
        ],
      },
      manifest: {
        name: 'Smartbell',
        short_name: 'Smartbell',
        lang: 'es-MX',
        start_url: '/',
        display: 'standalone',
        theme_color: color('primary'),
        background_color: color('primary-background'),
        // Rendered from public/favicon.svg by `npm run app-icons`. The mark's ring sits inside the
        // maskable safe zone (a centred circle of 80% of the width), so the 512 icon is also maskable.
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    proxy: { '/api': apiUrl, '/openapi.json': apiUrl },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
