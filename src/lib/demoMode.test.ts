import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IS_DEMO_MODE } from './demoMode';
import {
  createDemoPosState,
  DEMO_ROLE_STORAGE_KEY,
  DEMO_STATE_STORAGE_KEY,
} from '../data/demoSeed';

function readRepoFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

test('demo mode is off outside the demo build (no account-verification bypass in prod/test)', () => {
  assert.equal(IS_DEMO_MODE, false);
});

test('demo seed is fictional, complete and namespaced away from production storage', () => {
  const state = createDemoPosState('cocina');
  assert.equal(state.activeUser.role, 'cocina');
  assert.ok(state.users.every((u) => u.name.includes('Prueba')));
  assert.ok(state.products.length >= 10);
  assert.ok(state.products.every((p) => p.key.startsWith('demo-') && p.emoji));
  assert.ok(state.products.some((p) => (p.modifierGroups?.length ?? 0) > 0));
  const statuses = new Set(state.orders.map((o) => o.status));
  for (const status of ['sent', 'preparing', 'ready', 'served']) {
    assert.ok(statuses.has(status as never), `falta comanda demo en estado ${status}`);
  }
  assert.equal(state.shift.isOpen, true);
  assert.ok(state.sales.length > 0);
  assert.ok(Object.keys(state.inventory).length > 0);
  assert.ok(DEMO_STATE_STORAGE_KEY.startsWith('barbachu.demo.'));
  assert.ok(DEMO_ROLE_STORAGE_KEY.startsWith('barbachu.demo.'));
});

test('demo flag is read in exactly one module and never from the URL', () => {
  const demoMode = readRepoFile('src/lib/demoMode.ts');
  assert.match(demoMode, /__BARBACHU_DEMO__ === true/);
  for (const path of [
    'src/App.tsx',
    'src/components/PosView.tsx',
    'src/components/MenuView.tsx',
    'src/lib/firebase.ts',
    'src/lib/securePosApi.ts',
  ]) {
    const source = readRepoFile(path);
    assert.ok(
      !source.includes('VITE_BARBACHU_DEMO'),
      `${path} no debe leer el flag demo directamente`
    );
    assert.ok(
      !/searchParams\.get\(['"]demo['"]\)|params\.get\(['"]demo['"]\)/.test(source),
      `${path} no debe activar demo por query param`
    );
  }
});

test('demo isolation guards exist: fake Firebase config, local-only mutations, simulated WhatsApp', () => {
  const firebase = readRepoFile('src/lib/firebase.ts');
  assert.match(firebase, /IS_DEMO_MODE/);
  assert.match(firebase, /barbachu-demo-prueba/);

  const securePosApi = readRepoFile('src/lib/securePosApi.ts');
  assert.match(securePosApi, /IS_DEMO_MODE/);

  const menuView = readRepoFile('src/components/MenuView.tsx');
  assert.match(menuView, /IS_DEMO_MODE/);
  assert.match(menuView, /PRUEBA — no se envió/);

  const posView = readRepoFile('src/components/PosView.tsx');
  assert.match(posView, /IS_DEMO_MODE/);
  assert.match(posView, /loadDemoPosState/);
});
