import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFullInventoryDocPayload,
  needsInventorySchemaRepair,
} from './inventoryFirestore';

test('needsInventorySchemaRepair detects compliant docs vs legacy schema drift', () => {
  assert.equal(
    needsInventorySchemaRepair({
      clave: 204,
      descripcion: 'JUGO DURAZNO',
      unidad: 'PZA',
      categoria: 'BEBIDAS',
      costo: 0,
      stock: 10,
      minStock: 3,
      maxStock: 12,
      ownerUid: 'izKWOXrxVQgLGIyUwp5aZ4f7Rjm1',
      authorizedEmails: ['admin@barbachu.example'],
      updatedAt: { seconds: 1 },
    }),
    false
  );

  // Missing ownerUid / authorizedEmails or unexpected legacy field -> needs repair
  assert.equal(
    needsInventorySchemaRepair({
      clave: 204,
      descripcion: 'JUGO DURAZNO',
      unidad: 'PZA',
      categoria: 'BEBIDAS',
      costo: 0,
      stock: 10,
      minStock: 3,
    }),
    true
  );

  assert.equal(
    needsInventorySchemaRepair({
      clave: 202,
      descripcion: 'JUGO MANGO',
      unidad: 'PZA',
      categoria: 'BEBIDAS',
      costo: 0,
      stock: 8,
      minStock: 2,
      costoPromedio: 0,
      ownerUid: 'izKWOXrxVQgLGIyUwp5aZ4f7Rjm1',
      authorizedEmails: ['admin@barbachu.example'],
    }),
    true
  );
});

test('buildFullInventoryDocPayload strips legacy fields and preserves valid ownerUid', () => {
  const payload = buildFullInventoryDocPayload({
    item: {
      clave: 204,
      descripcion: 'JUGO DURAZNO',
      unidad: 'PZA',
      categoria: 'BEBIDAS',
      costo: 0,
      stock: 10,
      minStock: 4,
      maxStock: 16,
    },
    existingData: {
      clave: 204,
      descripcion: 'JUGO DURAZNO',
      unidad: 'PZA',
      categoria: 'BEBIDAS',
      costo: 0,
      stock: 5,
      minStock: 0,
      costoPromedio: 12,
      ownerUid: 'origOwner123',
      authorizedEmails: [],
    },
    fallbackOwnerUid: 'izKWOXrxVQgLGIyUwp5aZ4f7Rjm1',
    authorizedEmails: ['admin@barbachu.example'],
    updatedAtValue: 'SERVER_TS',
    overrideStock: 10,
  });

  assert.equal('costoPromedio' in payload, false);
  assert.equal(payload.ownerUid, 'origOwner123');
  assert.deepEqual(payload.authorizedEmails, ['admin@barbachu.example']);
  assert.equal(payload.stock, 10);
  assert.equal(payload.minStock, 4);
  assert.equal(payload.maxStock, 16);
});
