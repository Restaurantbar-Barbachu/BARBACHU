import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCartEntryKey,
  calculateConfiguredUnitPriceCents,
  flattenSelectedModifiers,
  getDefaultModifierGroupsForMenuItem,
  resolveProductModifierGroups,
  toggleModifierOptionSelection,
  validateModifierSelections,
} from './productModifiers';

test('Scenario 1: Elote Barbachu con salsa Búfalo x2', () => {
  const groups = getDefaultModifierGroupsForMenuItem('esp-elote', '1420');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].type, 'single_required');

  // Cannot add before selecting required salsa
  assert.equal(validateModifierSelections(groups, {}).valid, false);

  const selections = toggleModifierOptionSelection(groups[0], {}, 'bufalo');
  assert.equal(validateModifierSelections(groups, selections).valid, true);

  const unitCents = calculateConfiguredUnitPriceCents(8500, groups, selections);
  assert.equal(unitCents, 8500);
  const modifiers = flattenSelectedModifiers(groups, selections);
  assert.deepEqual(modifiers, [{ name: 'Salsa: Búfalo', priceCents: 0 }]);
  assert.equal(unitCents * 2, 17000);
});

test('Scenario 2: Aguachile Rojo x1 con nota por platillo "poco picante" genera línea distinta', () => {
  const groups = getDefaultModifierGroupsForMenuItem('plat-aguachile');
  const rojoSel = toggleModifierOptionSelection(groups[0], {}, 'rojo');
  const verdeSel = toggleModifierOptionSelection(groups[0], {}, 'verde');

  const rojoMods = flattenSelectedModifiers(groups, rojoSel);
  const verdeMods = flattenSelectedModifiers(groups, verdeSel);

  assert.deepEqual(rojoMods, [{ name: 'Tipo: Rojo', priceCents: 0 }]);
  assert.notEqual(
    buildCartEntryKey('plat-aguachile', rojoMods, 'poco picante'),
    buildCartEntryKey('plat-aguachile', rojoMods, '')
  );
  assert.notEqual(
    buildCartEntryKey('plat-aguachile', rojoMods, ''),
    buildCartEntryKey('plat-aguachile', verdeMods, '')
  );
});

test('Scenario 3: Michelada Barbachu sabor Tamarindo x1 ($145)', () => {
  const groups = getDefaultModifierGroupsForMenuItem('mich-barbachu', '225');
  assert.equal(validateModifierSelections(groups, {}).valid, false);

  const sel = toggleModifierOptionSelection(groups[0], {}, 'tamarindo');
  assert.equal(validateModifierSelections(groups, sel).valid, true);
  assert.equal(calculateConfiguredUnitPriceCents(14500, groups, sel), 14500);
  assert.deepEqual(flattenSelectedModifiers(groups, sel), [
    { name: 'Sabor: Tamarindo', priceCents: 0 },
  ]);
});

test('Scenario 4: Botana Barbachu Grande x1 ($170 + $75 = $245)', () => {
  const groups = getDefaultModifierGroupsForMenuItem('bot-barbachu', '709');
  assert.equal(validateModifierSelections(groups, {}).valid, false);

  const grandeSel = toggleModifierOptionSelection(groups[0], {}, 'grande');
  assert.equal(validateModifierSelections(groups, grandeSel).valid, true);
  assert.equal(calculateConfiguredUnitPriceCents(17000, groups, grandeSel), 24500);
  assert.deepEqual(flattenSelectedModifiers(groups, grandeSel), [
    { name: 'Tamaño: Grande', priceCents: 7500 },
  ]);
});

test('Alas Barbachu aclara Clásicas ($105) vs Mamalonas ($130) + Salsa + Picante', () => {
  const groups = getDefaultModifierGroupsForMenuItem('esp-alas', '707');
  assert.equal(groups.length, 3);

  let sel = toggleModifierOptionSelection(groups[0], {}, 'mamalonas');
  assert.equal(validateModifierSelections(groups, sel).valid, false);

  sel = toggleModifierOptionSelection(groups[1], sel, 'mango-habanero');
  sel = toggleModifierOptionSelection(groups[2], sel, 'picosas');
  assert.equal(validateModifierSelections(groups, sel).valid, true);
  assert.equal(calculateConfiguredUnitPriceCents(10500, groups, sel), 13000);
});

test('Scenario 6: Producto sin modificadores pasa validación inmediatamente', () => {
  const groups = getDefaultModifierGroupsForMenuItem('esp-salchicha', '726');
  assert.equal(groups.length, 0);
  assert.equal(validateModifierSelections(groups, {}).valid, true);
  assert.equal(calculateConfiguredUnitPriceCents(7000, groups, {}), 7000);
});

test('Multiple selection group enforces min/max bounds', () => {
  const multiGroup = {
    id: 'extras',
    label: 'Extras',
    type: 'multiple' as const,
    min: 1,
    max: 2,
    options: [
      { id: 'a', name: 'Limón', priceCents: 0 },
      { id: 'b', name: 'Pepino', priceCents: 1000 },
      { id: 'c', name: 'Cebolla', priceCents: 500 },
    ],
  };

  assert.equal(validateModifierSelections([multiGroup], {}).valid, false);
  let sel = toggleModifierOptionSelection(multiGroup, {}, 'a');
  sel = toggleModifierOptionSelection(multiGroup, sel, 'b');
  // Attempting a 3rd selection respects max=2
  sel = toggleModifierOptionSelection(multiGroup, sel, 'c');
  assert.deepEqual(sel.extras, ['a', 'b']);
  assert.equal(validateModifierSelections([multiGroup], sel).valid, true);
  assert.equal(calculateConfiguredUnitPriceCents(5000, [multiGroup], sel), 6000);
});

test('resolveProductModifierGroups prioritizes explicit product groups over defaults', () => {
  const fromDefault = resolveProductModifierGroups({ key: '1420' });
  assert.equal(fromDefault.length, 1);
  assert.equal(fromDefault[0].label, 'Salsa');

  const customGroups = [
    {
      id: 'termino',
      label: 'Término',
      type: 'single_required' as const,
      min: 1,
      max: 1,
      options: [
        { id: 'medio', name: 'Medio', priceCents: 0 },
        { id: 'bien-cocido', name: 'Bien cocido', priceCents: 0 },
      ],
    },
  ];
  const fromExplicit = resolveProductModifierGroups({ key: '1420', modifierGroups: customGroups });
  assert.equal(fromExplicit.length, 1);
  assert.equal(fromExplicit[0].id, 'termino');

  assert.deepEqual(resolveProductModifierGroups({ key: '726' }), []);
  assert.deepEqual(resolveProductModifierGroups(null), []);
});

