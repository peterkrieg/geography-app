import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { VitePWA } from "vite-plugin-pwa";

const DAY = 24 * 3600;

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    cloudflare(),
    VitePWA({
      registerType: "prompt", // show "New version available" rather than reloading mid-review
      includeAssets: ["favicon.ico", "favicon.svg", "apple-touch-icon-180x180.png", "icon.svg"],
      manifest: {
        name: "Geo: learn the world",
        short_name: "Geo",
        description: "Learn every country's location, capital, flag and languages with spaced repetition.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#0f172a",
        theme_color: "#0e7490",
        icons: [
          { src: "pwa-64x64.png", sizes: "64x64", type: "image/png" },
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          { src: "maskable-icon-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // App shell plus the country data and world map, so Explore works offline.
        globPatterns: ["**/*.{js,css,html,ico,png}", "favicon.svg", "icon.svg", "data/*.json"],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // 220 flags (3.4 MB): cached as they're seen rather than all up front.
            urlPattern: /\/data\/flags\/.*\.svg$/,
            handler: "StaleWhileRevalidate",
            options: { cacheName: "flags", expiration: { maxEntries: 400, maxAgeSeconds: 60 * DAY }, cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: /\/data\/audio\/.*\.mp3$/,
            handler: "CacheFirst",
            options: { cacheName: "audio", expiration: { maxEntries: 600, maxAgeSeconds: 60 * DAY }, cacheableResponse: { statuses: [200] } },
          },
          // /api is never cached: reviews go through the app's own offline outbox.
        ],
      },
    }),
  ],
});
