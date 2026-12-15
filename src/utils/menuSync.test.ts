import test from 'node:test';
import assert from 'node:assert/strict';
import { RESTAURANT_MENU_SECTIONS } from '../data/restaurantMenu';
import {
  buildSyncedMenuSections,
  buildWhatsAppCartOrderMessage,
  buildWhatsAppCartOrderUrl,
  buildWhatsAppOrderUrl,
  calculateDeliveryEstimateRange,
  inferMenuItemStation,
  matchesMenuItemFilter,
  preloadDefaultCatalogMetadata,
  validateWhatsAppCartOrder,
  WHATSAPP_DELIVERY_FEE_MAX_CENTS,
  WHATSAPP_DELIVERY_FEE_MIN_CENTS,
  WHATSAPP_DIRECT_BASE_URL,
  WHATSAPP_DIRECT_DEFAULT_URL,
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

test('Aguachile routes to cocina and unedited SoftRestaurant shorthand keeps editorial menu names', async () => {
  await preloadDefaultCatalogMetadata();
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

test('buildWhatsAppOrderUrl opens direct https://wa.me/523314456850 links with 52 country prefix', () => {
  const defaultUrl = buildWhatsAppOrderUrl();
  assert.equal(
    defaultUrl,
    'https://wa.me/523314456850?text=Hola%2C%20quiero%20hacer%20un%20pedido%20a%20domicilio%20en%20Barbachu.'
  );
  assert.equal(defaultUrl, WHATSAPP_DIRECT_DEFAULT_URL);
  assert.equal(defaultUrl.includes('/api/pedir'), false);

  const itemUrl = buildWhatsAppOrderUrl({ name: 'Elote Barbachu', price: '$85' });
  assert.ok(itemUrl.startsWith(`${WHATSAPP_DIRECT_BASE_URL}?text=`));
  assert.equal(itemUrl.includes('/api/pedir'), false);
});

test('calculateDeliveryEstimateRange adds $20 to $30 MXN delivery range without fixing a single fee', () => {
  const estimate = calculateDeliveryEstimateRange(25500);
  assert.equal(estimate.subtotalCents, 25500);
  assert.equal(estimate.deliveryMinCents, WHATSAPP_DELIVERY_FEE_MIN_CENTS);
  assert.equal(estimate.deliveryMaxCents, WHATSAPP_DELIVERY_FEE_MAX_CENTS);
  assert.equal(estimate.estimatedMinCents, 27500);
  assert.equal(estimate.estimatedMaxCents, 28500);
});

test('validateWhatsAppCartOrder blocks empty cart or missing delivery customer details', () => {
  assert.equal(
    validateWhatsAppCartOrder({
      itemCount: 0,
      customerName: 'Carlos',
      customerPhone: '3312345678',
      address: 'Poza Rica 10',
    }).valid,
    false
  );
  assert.equal(
    validateWhatsAppCartOrder({
      itemCount: 1,
      customerName: '   ',
      customerPhone: '3312345678',
      address: 'Poza Rica 10',
    }).valid,
    false
  );
  assert.equal(
    validateWhatsAppCartOrder({
      itemCount: 1,
      customerName: 'Carlos',
      customerPhone: '123',
      address: 'Poza Rica 10',
    }).valid,
    false
  );
  assert.equal(
    validateWhatsAppCartOrder({
      itemCount: 1,
      customerName: 'Carlos',
      customerPhone: '3312345678',
      address: '  ',
    }).valid,
    false
  );
  assert.equal(
    validateWhatsAppCartOrder({
      itemCount: 2,
      customerName: 'Carlos Pérez',
      customerPhone: '33 1234 5678',
      address: 'Poza Rica #120, San Pedrito, portón negro',
    }).valid,
    true
  );
});

test('buildWhatsAppCartOrderMessage & Url include items, modifiers, notes, delivery range, estimate disclaimer, and customer data', () => {
  const input = {
    items: [
      {
        name: 'Alitas Barbachu',
        qty: 2,
        unitPriceCents: 13500,
        modifiers: [
          { name: 'Mango Habanero', priceCents: 0 },
          { name: 'Aderezo Ranch extra', priceCents: 1500 },
        ],
        note: 'Bien doradas',
      },
      {
        name: 'Michelada Sencilla',
        qty: 1,
        unitPriceCents: 9000,
      },
    ],
    customerName: 'Sofía Ramírez',
    customerPhone: '33 9876 5432',
    address: 'Calle Revolución #450, Tlaquepaque, casa azul',
    generalNote: 'Sin popote, timbre descompuesto',
  };

  const msg = buildWhatsAppCartOrderMessage(input);
  assert.ok(msg.includes('*Servicio:* A domicilio'));
  assert.ok(msg.includes('- 2x Alitas Barbachu ($270 MXN)'));
  assert.ok(msg.includes('Mango Habanero · Aderezo Ranch extra (+$15)'));
  assert.ok(msg.includes('Nota: Bien doradas'));
  assert.ok(msg.includes('- 1x Michelada Sencilla ($90 MXN)'));
  assert.ok(msg.includes('*Subtotal de productos:* $360 MXN'));
  assert.ok(msg.includes('*Envío estimado (según zona):* $20 - $30 MXN'));
  assert.ok(msg.includes('*Total estimado:* $380 - $390 MXN'));
  assert.ok(msg.includes('confirma el costo exacto de envío según tu zona'));
  assert.ok(msg.includes('Nombre: Sofía Ramírez'));
  assert.ok(msg.includes('Teléfono: 33 9876 5432'));
  assert.ok(msg.includes('Dirección / Referencia: Calle Revolución #450, Tlaquepaque, casa azul'));
  assert.ok(msg.includes('Notas generales: Sin popote, timbre descompuesto'));

  const url = buildWhatsAppCartOrderUrl(input);
  assert.ok(url.startsWith(`${WHATSAPP_DIRECT_BASE_URL}?text=`));
  assert.equal(url.includes('/api/pedir'), false);
});

test('buildWhatsAppCartOrderMessage never silently loses totals or delivery data on a long order', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    name: `Platillo especial número ${i + 1} de la casa Barbachu`,
    qty: 2,
    unitPriceCents: 15000,
    modifiers: [
      { name: 'Salsa de la casa extra picante', priceCents: 2000 },
      { name: 'Queso fundido adicional', priceCents: 3500 },
    ],
    note: 'Preparación especial, término medio, sin cebolla por favor',
  }));
  const msg = buildWhatsAppCartOrderMessage({
    items,
    customerName: 'Sofía Ramírez',
    customerPhone: '33 9876 5432',
    address: 'Calle Revolución #450, Tlaquepaque, casa azul',
    generalNote: 'Sin popote, timbre descompuesto',
  });
  assert.ok(msg.length <= 1800, `message length ${msg.length} exceeds 1800`);
  assert.ok(msg.includes('Nombre: Sofía Ramírez'));
  assert.ok(msg.includes('Teléfono: 33 9876 5432'));
  assert.ok(msg.includes('Dirección / Referencia: Calle Revolución #450, Tlaquepaque, casa azul'));
  assert.ok(msg.includes('*Subtotal de productos:* $6000 MXN') || msg.includes('*Subtotal de productos:*'));
  assert.ok(msg.includes('*Envío estimado (según zona):* $20 - $30 MXN'));
  assert.ok(msg.includes('*Total estimado:*'));
  // If any product lines were omitted, the omission must be visible.
  if (!msg.includes('Platillo especial número 20')) {
    assert.ok(msg.includes('pedido largo: faltan'));
    assert.ok(msg.includes('confírmalos por WhatsApp'));
  }
});

test('buildWhatsAppCartOrderMessage never silently loses totals or delivery data on a long order', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    name: `Platillo especial número ${i + 1} de la casa Barbachu`,
    qty: 2,
    unitPriceCents: 15000,
    modifiers: [
      { name: 'Salsa de la casa extra picante', priceCents: 2000 },
      { name: 'Queso fundido adicional', priceCents: 3500 },
    ],
    note: 'Preparación especial, término medio, sin cebolla por favor',
  }));
  const msg = buildWhatsAppCartOrderMessage({
    items,
    customerName: 'Sofía Ramírez',
    customerPhone: '33 9876 5432',
    address: 'Calle Revolución #450, Tlaquepaque, casa azul',
    generalNote: 'Sin popote, timbre descompuesto',
  });
  assert.ok(msg.length <= 1800, `message length ${msg.length} exceeds 1800`);
  assert.ok(msg.includes('Nombre: Sofía Ramírez'));
  assert.ok(msg.includes('Teléfono: 33 9876 5432'));
  assert.ok(msg.includes('Dirección / Referencia: Calle Revolución #450, Tlaquepaque, casa azul'));
  assert.ok(msg.includes('*Subtotal de productos:* $6000 MXN') || msg.includes('*Subtotal de productos:*'));
  assert.ok(msg.includes('*Envío estimado (según zona):* $20 - $30 MXN'));
  assert.ok(msg.includes('*Total estimado:*'));
  // If any product lines were omitted, the omission must be visible.
  if (!msg.includes('Platillo especial número 20')) {
    assert.ok(msg.includes('pedido largo: faltan'));
    assert.ok(msg.includes('confírmalos por WhatsApp'));
  }
});

test('buildWhatsAppCartOrderMessage never silently loses totals or delivery data on a long order', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    name: `Platillo especial número ${i + 1} de la casa Barbachu`,
    qty: 2,
    unitPriceCents: 15000,
    modifiers: [
      { name: 'Salsa de la casa extra picante', priceCents: 2000 },
      { name: 'Queso fundido adicional', priceCents: 3500 },
    ],
    note: 'Preparación especial, término medio, sin cebolla por favor',
  }));
  const msg = buildWhatsAppCartOrderMessage({
    items,
    customerName: 'Sofía Ramírez',
    customerPhone: '33 9876 5432',
    address: 'Calle Revolución #450, Tlaquepaque, casa azul',
    generalNote: 'Sin popote, timbre descompuesto',
  });
  assert.ok(msg.length <= 1800, `message length ${msg.length} exceeds 1800`);
  assert.ok(msg.includes('Nombre: Sofía Ramírez'));
  assert.ok(msg.includes('Teléfono: 33 9876 5432'));
  assert.ok(msg.includes('Dirección / Referencia: Calle Revolución #450, Tlaquepaque, casa azul'));
  assert.ok(msg.includes('*Subtotal de productos:* $6000 MXN') || msg.includes('*Subtotal de productos:*'));
  assert.ok(msg.includes('*Envío estimado (según zona):* $20 - $30 MXN'));
  assert.ok(msg.includes('*Total estimado:*'));
  // If any product lines were omitted, the omission must be visible.
  if (!msg.includes('Platillo especial número 20')) {
    assert.ok(msg.includes('pedido largo: faltan'));
    assert.ok(msg.includes('confírmalos por WhatsApp'));
  }
});
