import test from 'node:test';
import assert from 'node:assert/strict';
import { RESTAURANT_MENU_SECTIONS } from '../data/restaurantMenu';
import {
  buildSyncedMenuSections,
  buildWhatsAppOrderUrl,
  inferMenuItemStation,
  matchesMenuItemFilter,
} from './menuSync';
import type { SoftProduct } from '../types';

test('Scenario 5: Producto marcado como soldOut se propaga al menú público como agotado', () => {
  const liveProducts: SoftProduct[] = [
    {
      key: '1420',
      name: 'Elote Barbachu',
      group: '1',
      category: 'ESPECIALIDADES',
      sourcePrice: 85,
      priceCents: 8500,
      saleEnabled: true,
      soldOut: true,
    },
  ];

  const synced = buildSyncedMenuSections(RESTAURANT_MENU_SECTIONS, liveProducts);
  const espec = synced.find((s) => s.id === 'espec');
  assert.ok(espec);
  const elote = espec.items.find((i) => i.id === 'esp-elote');
  assert.ok(elote);
  assert.equal(elote.soldOut, true);
});

test('Dynamic section ordering and custom section products appear cleanly', () => {
  const liveProducts: SoftProduct[] = [
    {
      key: '9001',
      name: 'Tacos de Rib Eye',
      group: '1',
      category: 'POSTRES Y TACOS',
      sourcePrice: 140,
      priceCents: 14000,
      saleEnabled: true,
      emoji: '🌮',
      description: '3 tacos en tortilla de maíz',
      sectionId: 'sec-tacos-custom',
      sortOrder: 1,
    },
  ];

  const synced = buildSyncedMenuSections(RESTAURANT_MENU_SECTIONS, liveProducts, [], [
    {
      id: 'sec-tacos-custom',
      title: 'Tacos Especiales',
      sortOrder: 2,
      active: true,
    },
  ]);

  const customSec = synced.find((s) => s.id === 'sec-tacos-custom');
  assert.ok(customSec);
  assert.equal(customSec.items[0].name, 'Tacos de Rib Eye');
  assert.equal(customSec.items[0].icon, '🌮');
  assert.equal(customSec.items[0].soldOut, false);
});

test('Quick filters match Camarones, Cortes, Sin alcohol, Picante and search queries', () => {
  const platillos = RESTAURANT_MENU_SECTIONS.find((s) => s.id === 'sec-platillos')!;
  const aguachile = platillos.items.find((i) => i.id === 'plat-aguachile')!;
  const ribeye = platillos.items.find((i) => i.id === 'plat-ribeye')!;

  assert.equal(matchesMenuItemFilter(aguachile, 'Platillos', '', 'camarones'), true);
  assert.equal(matchesMenuItemFilter(aguachile, 'Platillos', '', 'picante'), true);
  assert.equal(matchesMenuItemFilter(ribeye, 'Platillos', '', 'cortes'), true);
  assert.equal(matchesMenuItemFilter(ribeye, 'Platillos', 'aguachile', 'todos'), false);
});

test('Aguachile routes to cocina and unedited SoftRestaurant shorthand keeps editorial menu names', () => {
  assert.equal(inferMenuItemStation({ name: 'Aguachile RibEye', group: 'CORTES' }), 'cocina');
  assert.equal(inferMenuItemStation({ name: 'Botella de Agua', group: 'Sin alcohol' }), 'barra');

  const synced = buildSyncedMenuSections(RESTAURANT_MENU_SECTIONS, [
    {
      key: '709',
      name: 'BOTANA BAR CHICA',
      group: '1',
      category: 'BOTANAS',
      sourcePrice: 170,
      priceCents: 17000,
      saleEnabled: true,
    },
    {
      key: '707',
      name: 'Alas Especiales Editadas',
      group: '7',
      category: 'ALAS',
      sourcePrice: 115,
      priceCents: 11500,
      saleEnabled: true,
    },
  ]);

  const botanaSec = synced.find((s) => s.id === 'sec-botana');
  const botanaItem = botanaSec?.subcategories?.flatMap((s) => s.items).find((i) => i.id === 'bot-barbachu');
  assert.equal(botanaItem?.name, 'Botana Barbachu');

  const espec = synced.find((s) => s.id === 'espec');
  const alas = espec?.items.find((i) => i.id === 'esp-alas');
  assert.equal(alas?.name, 'Alas Especiales Editadas');
  assert.equal(alas?.price, '$115');
});

test('buildWhatsAppOrderUrl routes through server-side /api/pedir without embedding phone numbers', () => {
  const url = buildWhatsAppOrderUrl({ name: 'Elote Barbachu', price: '$85' });
  assert.ok(url.startsWith('/api/pedir?t='));
  assert.equal(url.includes('wa.me'), false);
  assert.equal(/\d{10,}/.test(url), false);
});

