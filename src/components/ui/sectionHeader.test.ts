import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSpanishTitleCase } from './SectionHeader';

test('formatSpanishTitleCase keeps Spanish connectors lowercase except at start', () => {
  assert.equal(formatSpanishTitleCase('RESUMEN DE VENTAS DEL DÍA'), 'Resumen de Ventas del Día');
  assert.equal(formatSpanishTitleCase('la carta y bebidas en barra'), 'La Carta y Bebidas en Barra');
  assert.equal(formatSpanishTitleCase('pedidos a domicilio'), 'Pedidos a Domicilio');
});

test('formatSpanishTitleCase preserves known operational acronyms', () => {
  assert.equal(formatSpanishTitleCase('reporte pos y kds'), 'Reporte POS y KDS');
  assert.equal(formatSpanishTitleCase('alertas sla del sistema'), 'Alertas SLA del Sistema');
  assert.equal(formatSpanishTitleCase('desglose de iva, pdf y qr'), 'Desglose de IVA, PDF y QR');
});

test('formatSpanishTitleCase handles extra whitespace and empty strings', () => {
  assert.equal(formatSpanishTitleCase('   '), '');
  assert.equal(formatSpanishTitleCase('  cortes   de   caja  '), 'Cortes de Caja');
});
