import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const pkgJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version?: string;
};
const APP_SW_VERSION = `${pkgJson.version || '1.0.0'}-${Date.now().toString(36)}`;

function whatsappProxyPlugin(): Plugin {
  const handlePedir = (
    req: { method?: string; url?: string },
    res: {
      statusCode: number;
      setHeader: (name: string, value: string) => void;
      end: (body?: string) => void;
    },
    next: () => void
  ) => {
    if (!req.url || !req.url.startsWith('/api/pedir')) {
      return next();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      res.statusCode = 405;
      return res.end('Método no permitido');
    }

    const number = String(process.env.WA_NUMBER || '').replace(/\D/g, '');
    if (number.length < 10 || number.length > 15) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.end('Pedidos por WhatsApp disponibles al configurar WA_NUMBER en el servidor.');
    }

    const url = new URL(req.url, 'https://barbachu.local');
    let text = url.searchParams.get('t') || 'Hola, quiero consultar el menú de Barbachu';
    text = text
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (text.length > 1800) {
      const marker = '\n… (mensaje recortado por longitud; confirma el resto por WhatsApp) …\n';
      text = text.slice(0, 1100) + marker + text.slice(-(1800 - 1100 - marker.length));
    }
    if (!text) text = 'Hola, quiero consultar el menú de Barbachu';

    res.statusCode = 302;
    res.setHeader('Location', `https://wa.me/${number}?text=${encodeURIComponent(text)}`);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.end();
  };

  const attachMiddlewares = (server: {
    middlewares: {
      use: (
        fn: (
          req: { method?: string; url?: string; originalUrl?: string },
          res: {
            statusCode: number;
            setHeader: (name: string, value: string) => void;
            end: (body?: string) => void;
          },
          next: () => void
        ) => void
      ) => void;
    };
  }) => {
    server.middlewares.use((req, res, next) => {
      if (req.url && req.url.split('?')[0] === '/sw.js') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader('Service-Worker-Allowed', '/');
      }
      next();
    });
    server.middlewares.use(handlePedir);

    // Post-middleware: never let Vite SPA htmlFallbackMiddleware serve index.html for module scripts or asset files
    return () => {
      server.middlewares.use((req, res, next) => {
        const origPath = (req.originalUrl || req.url || '').split('?')[0];
        const currentPath = (req.url || '').split('?')[0];
        const isModuleOrAssetRequest =
          origPath.startsWith('/src/') ||
          origPath.startsWith('/node_modules/') ||
          origPath.startsWith('/@vite') ||
          origPath.startsWith('/@fs/') ||
          origPath.startsWith('/@id/') ||
          origPath.startsWith('/assets/') ||
          /\.(?:tsx?|jsx?|mjs|cjs|css|map|json|wasm)$/i.test(origPath);

        if (isModuleOrAssetRequest && currentPath === '/index.html' && origPath !== '/index.html') {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          return res.end(`Module or asset not found: ${origPath}`);
        }
        next();
      });
    };
  };

  return {
    name: 'whatsapp-server-redirect',
    configureServer: attachMiddlewares,
    configurePreviewServer: attachMiddlewares,
  };
}

export default defineConfig({
  define: {
    __APP_SW_VERSION__: JSON.stringify(APP_SW_VERSION),
  },
  plugins: [
    react(),
    whatsappProxyPlugin(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      includeAssets: [
        'manifest.json',
        'sw-push.js',
        'favicon.ico',
        'icon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
        'og-image.png',
      ],
      workbox: {
        importScripts: ['/sw-push.js'],
        cleanupOutdatedCaches: true,
        skipWaiting: false,
        clientsClaim: true,
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,json}'],
        navigateFallback: '/index.html',
        ignoreURLParametersMatching: [/^view$/, /^targetView$/, /^orderId$/, /^station$/],
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/node_modules\//,
          /\/@vite/,
          /\/@fs\//,
          /\/@id\//,
          /\/src\//,
          /\.[a-zA-Z0-9]+(\?.*)?$/,
        ],
        runtimeCaching: [
          {
            urlPattern:
              /^https:\/\/firestore\.googleapis\.com\/v\d+\/projects\/[^/]+\/databases\/[^/]+\/documents\/(?:products|menu_sections|pos_config)(?:\/.*)?$/i,
            method: 'GET',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'barbachu-firestore-products-config',
              expiration: {
                maxEntries: 80,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern:
              /^https?:\/\/[^/]+\/(?:api\/(?:products|productos|menu|config|pos[-_]?config)|(?:data|config)\/.*\.json|.*(?:products|productos|pos[-_]?config)\.json|__\/firebase\/init\.json)(?:\?.*)?$/i,
            method: 'GET',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'barbachu-pos-products-config',
              expiration: {
                maxEntries: 60,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-stylesheets',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              expiration: {
                maxEntries: 30,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[/\\]node_modules[/\\](?:react|react-dom|scheduler)[/\\]/.test(id)) {
            return 'react-vendor';
          }
          if (/[/\\]node_modules[/\\](?:firebase|@firebase)[/\\]/.test(id)) {
            return 'firebase';
          }
          if (/[/\\]node_modules[/\\]framer-motion[/\\]/.test(id)) {
            return 'motion';
          }
          if (/[/\\]node_modules[/\\](?:recharts|d3-|victory-vendor)/.test(id)) {
            return 'charts';
          }
          if (/[/\\]node_modules[/\\]@capacitor[/\\]/.test(id)) {
            return 'capacitor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    watch: {
      ignored: ['**/dist/**', '**/dev-dist/**', '**/android/**'],
    },
  },
});
