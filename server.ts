import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import pedirHandler from './api/pedir.js';
import { requireAuth, type AuthRequest } from './src/middleware/auth.js';
import {
  deleteRecipe,
  deleteSupplier,
  getOrCreateWorkspaceForUser,
  getProfitabilityReport,
  listPurchaseOrdersWithItems,
  listRecipesWithIngredients,
  listSuppliers,
  upsertInventoryBatch,
  upsertPurchaseOrder,
  upsertRecipe,
  upsertSaleWithItems,
  upsertShift,
  upsertSupplier,
} from './src/db/posRepository.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadLocalEnv(envFilePath: string): void {
  if (!fs.existsSync(envFilePath)) return;
  const raw = fs.readFileSync(envFilePath, 'utf8');
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const normalized = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eqIdx = normalized.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = normalized.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined && process.env[key] !== '') continue;
    let value = normalized.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadLocalEnv(path.join(__dirname, '.env'));

function readCliArg(flag: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === flag && args[i + 1]) {
      return args[i + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

const app = express();
const isProduction = process.env.NODE_ENV === 'production';
const cliPort = Number(readCliArg('--port'));
const PORT =
  Number.isFinite(cliPort) && cliPort > 0
    ? cliPort
    : isProduction
    ? Number(process.env.PORT || 3000)
    : 3000;
const HOST = readCliArg('--host') || process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  if (isProduction) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://apis.google.com https://www.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.googleusercontent.com https://*.gstatic.com; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://*.firebase.google.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com wss://*.firebaseio.com wss://firestore.googleapis.com; frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://apis.google.com; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self';"
    );
  }
  next();
});
app.use(express.json({ limit: '2mb' }));

// Proxy seguro de WhatsApp sin exponer el número en el código fuente
app.all('/api/pedir', (req, res) => {
  pedirHandler(req, res);
});

// Rutas SQL autenticadas (Cloud SQL PostgreSQL + Drizzle ORM)
app.get('/api/sql/recipes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const items = await listRecipesWithIngredients(workspace.id);
    res.json({ recipes: items });
  } catch (error) {
    console.error('GET /api/sql/recipes failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.post('/api/sql/recipes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body ?? {};
    const productKey = String(body.productKey ?? '').trim();
    const productName = String(body.productName ?? '').trim();
    if (!productKey || !productName) {
      res.status(400).json({ error: 'productKey and productName are required.' });
      return;
    }
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const saved = await upsertRecipe(workspace.id, {
      productKey,
      productName,
      salePriceCents: Number(body.salePriceCents) || 0,
      yieldQty: Number(body.yieldQty) || 1,
      ingredients: Array.isArray(body.ingredients) ? body.ingredients : [],
    });
    res.json({ recipe: saved });
  } catch (error) {
    console.error('POST /api/sql/recipes failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.delete('/api/sql/recipes/:productKey', requireAuth, async (req: AuthRequest, res) => {
  try {
    const productKey = String(req.params.productKey ?? '').trim();
    if (!productKey) {
      res.status(400).json({ error: 'productKey is required.' });
      return;
    }
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const result = await deleteRecipe(workspace.id, productKey);
    res.json(result);
  } catch (error) {
    console.error('DELETE /api/sql/recipes failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.post('/api/sql/sync-inventory', requireAuth, async (req: AuthRequest, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const result = await upsertInventoryBatch(workspace.id, items);
    res.json(result);
  } catch (error) {
    console.error('POST /api/sql/sync-inventory failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.post('/api/sql/sync-shift', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body ?? {};
    if (!body.externalId || !body.openedAt) {
      res.status(400).json({ error: 'externalId and openedAt are required.' });
      return;
    }
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const row = await upsertShift(workspace.id, body);
    res.json({ shift: row });
  } catch (error) {
    console.error('POST /api/sql/sync-shift failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.post('/api/sql/sync-sale', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body ?? {};
    if (!body.externalId || !body.receipt || !body.paidAt) {
      res.status(400).json({ error: 'externalId, receipt, and paidAt are required.' });
      return;
    }
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const saved = await upsertSaleWithItems(workspace.id, {
      ...body,
      items: Array.isArray(body.items) ? body.items : [],
      movements: Array.isArray(body.movements) ? body.movements : [],
    });
    res.json({ sale: saved });
  } catch (error) {
    console.error('POST /api/sql/sync-sale failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.get('/api/sql/reports/profitability', requireAuth, async (req: AuthRequest, res) => {
  try {
    const days = Number(req.query.days) || 30;
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const report = await getProfitabilityReport(workspace.id, days);
    res.json(report);
  } catch (error) {
    console.error('GET /api/sql/reports/profitability failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.get('/api/sql/suppliers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const items = await listSuppliers(workspace.id);
    res.json({ suppliers: items });
  } catch (error) {
    console.error('GET /api/sql/suppliers failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.post('/api/sql/suppliers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body ?? {};
    const externalId = String(body.id ?? body.externalId ?? '').trim();
    const name = String(body.name ?? '').trim();
    if (!externalId || !name) {
      res.status(400).json({ error: 'id and name are required.' });
      return;
    }
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const saved = await upsertSupplier(workspace.id, {
      externalId,
      name,
      contactName: body.contactName ?? null,
      phone: body.phone ?? null,
      email: body.email ?? null,
      category: String(body.category ?? 'General'),
      leadTimeDays: Number(body.leadTimeDays) || 1,
      notes: body.notes ?? null,
      active: body.active !== false,
    });
    res.json({ supplier: saved });
  } catch (error) {
    console.error('POST /api/sql/suppliers failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.delete('/api/sql/suppliers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const externalId = String(req.params.id ?? '').trim();
    if (!externalId) {
      res.status(400).json({ error: 'id is required.' });
      return;
    }
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const result = await deleteSupplier(workspace.id, externalId);
    res.json(result);
  } catch (error) {
    console.error('DELETE /api/sql/suppliers failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.get('/api/sql/purchase-orders', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const items = await listPurchaseOrdersWithItems(workspace.id);
    res.json({ purchaseOrders: items });
  } catch (error) {
    console.error('GET /api/sql/purchase-orders failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

app.post('/api/sql/purchase-orders', requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = req.body ?? {};
    const externalId = String(body.id ?? body.externalId ?? '').trim();
    const folio = String(body.folio ?? '').trim();
    const supplierName = String(body.supplierName ?? '').trim();
    if (!externalId || !folio || !supplierName) {
      res.status(400).json({ error: 'id, folio, and supplierName are required.' });
      return;
    }
    const { workspace } = await getOrCreateWorkspaceForUser(
      req.user!.uid,
      req.user!.email ?? ''
    );
    const saved = await upsertPurchaseOrder(workspace.id, {
      externalId,
      folio,
      supplierId: body.supplierId ?? null,
      supplierName,
      status: String(body.status ?? 'borrador'),
      totalCents: Number(body.totalCents) || 0,
      notes: body.notes ?? null,
      createdBy: String(body.createdBy ?? req.user!.email ?? 'Staff'),
      receivedBy: body.receivedBy ?? null,
      createdAt: String(body.createdAt ?? new Date().toISOString()),
      receivedAt: body.receivedAt ?? null,
      items: Array.isArray(body.items) ? body.items : [],
    });
    res.json({ purchaseOrder: saved });
  } catch (error) {
    console.error('POST /api/sql/purchase-orders failed:', error);
    res.status(500).json({ error: 'Database query failed. Please try again later.' });
  }
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // Vite 8 injects /@vite/client even when hmr/ws are false in middlewareMode, which attempts a
    // WebSocket connection to :24678 and logs "WebSocket closed without opened." behind proxies.
    // Serve a clean WebSocket-free client shim that keeps dev CSS injection working.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(`const sheets = new Map();
export function updateStyle(id, content) {
  let style = sheets.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheets.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheets.get(id);
  if (style) {
    style.remove();
    sheets.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url || !queryToInject) return url;
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + queryToInject;
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, '..', 'dist');
    const resolvedDistPath = fs.existsSync(distPath) ? distPath : path.join(__dirname, 'dist');
    app.use((req, res, next) => {
      if (req.path === '/sw.js') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader('Service-Worker-Allowed', '/');
      }
      next();
    });
    if (fs.existsSync(resolvedDistPath)) {
      app.use(
        express.static(resolvedDistPath, {
          setHeaders: (res, filePath) => {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        })
      );
    }
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/assets/') ||
        /\.(?:js|mjs|cjs|css|map|wasm)$/i.test(req.path)
      ) {
        return res.status(404).type('text/plain').send(`Asset not found: ${req.path}`);
      }
      const indexPath = path.join(resolvedDistPath, 'index.html');
      if (fs.existsSync(indexPath)) {
        return res.sendFile(indexPath);
      }
      return res.status(404).send('Application build not found. Please run npm run build.');
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(
      `Barbachu POS server (${isProduction ? 'production' : 'development'}) running on http://${HOST}:${PORT}`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start Barbachu POS server:', err);
  process.exit(1);
});
