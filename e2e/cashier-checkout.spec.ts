import { expect, test } from '@playwright/test';

const E2E_SEED_KEY = 'barbachu.e2e.seed.v1';

async function authenticateWithPin(
  page: import('@playwright/test').Page,
  userId: string,
  pin: string
) {
  await page.getByTestId(`pin-user-${userId}`).click();
  for (const digit of pin) {
    await page.keyboard.press(digit);
  }
}

test.describe('Flujo Crítico de Caja, Cobros y Corte Z', () => {
  test('Cajero valida efectivo mínimo, cobra cuenta con cambio, registra ingreso y cierra Corte Z', async ({
    page,
  }) => {
    const nowIso = new Date().toISOString();
    const seed = {
      initialCashCents: 100_000, // $1,000.00
      orders: [
        {
          id: 'ord-cash-1',
          number: 7,
          service: 'mesa',
          location: '3',
          table: '3',
          waiter: 'Mesero Salón',
          note: '',
          items: [
            {
              lineId: 'l-cash-1',
              key: '701',
              name: 'BONELES BBQ',
              priceCents: 13000,
              qty: 2,
              note: '',
              station: 'cocina',
              itemStatus: 'served',
            },
          ],
          totalCents: 26000, // $260.00
          discountCents: 0,
          priority: 'normal',
          status: 'served',
          paid: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'ord-cash-mix',
          number: 8,
          service: 'mesa',
          location: '5',
          table: '5',
          waiter: 'Mesero Salón',
          note: '',
          items: [
            {
              lineId: 'l-cash-2',
              key: '201',
              name: 'MICHELADA BARBACHU',
              priceCents: 14500,
              qty: 2,
              note: '',
              station: 'barra',
              itemStatus: 'served',
            },
          ],
          totalCents: 29000, // $290.00
          discountCents: 0,
          priority: 'normal',
          status: 'served',
          paid: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
    };

    await page.addInitScript(
      ({ key, value }) => {
        window.localStorage.setItem(key, value);
      },
      { key: E2E_SEED_KEY, value: JSON.stringify(seed) }
    );

    await page.goto('/?view=pos');
    await authenticateWithPin(page, 'usr-caja', '2222');

    // Caja aterriza directo en Control de Caja con Turno Abierto
    await expect(page.getByText('Módulo de Cobro en Caja')).toBeVisible();
    await expect(page.getByText('Turno Abierto')).toBeVisible();

    // Seleccionar Cuenta #7 ($260.00)
    await page.locator('#cashier-pay-order').selectOption('ord-cash-1');

    // Rechazar efectivo menor al total ($100 < $260)
    await page.locator('#cashier-cash-tendered').fill('100');
    await expect(page.getByText('Faltan $160.00')).toBeVisible();
    await page.getByRole('button', { name: /Confirmar Cobro e Imprimir Ticket/i }).click();
    await expect(page.locator('#printable-receipt')).toHaveCount(0);

    // Pagar con billete de $500 -> Cambio $240.00 y recibo BC-00001
    await page.getByRole('button', { name: '$500', exact: true }).click();
    await expect(page.getByText('$240.00')).toBeVisible();
    await page.getByRole('button', { name: /Confirmar Cobro e Imprimir Ticket/i }).click();

    await expect(page.locator('#printable-receipt')).toContainText('BC-00001');
    await expect(page.locator('#printable-receipt')).toContainText('260.00');
    await page.getByRole('button', { name: /^Cerrar$/i }).click();

    // Cobrar Cuenta #8 ($290.00) en pago MIXTO ($90.00 efectivo + $200.00 tarjeta)
    await page.locator('#cashier-pay-order').selectOption('ord-cash-mix');
    await page.getByRole('button', { name: /^mixto$/i }).click();
    await page.locator('#cashier-mixed-cash').fill('90');
    await expect(page.getByText('Efectivo: $90.00')).toBeVisible();
    await expect(page.getByText('Tarjeta: $200.00')).toBeVisible();
    await page.getByRole('button', { name: /Confirmar Cobro e Imprimir Ticket/i }).click();
    await expect(page.locator('#printable-receipt')).toContainText('BC-00002');
    await page.getByRole('button', { name: /^Cerrar$/i }).click();

    // Registrar Ingreso de Efectivo ($200.00)
    await page.getByRole('button', { name: /Ingreso de Efectivo/i }).click();
    await page.locator('#cashier-drawer-amount').fill('200');
    await page.locator('#cashier-drawer-reason').fill('Cambio adicional en monedas');
    await page.getByRole('button', { name: /Registrar Ingreso/i }).click();

    // Esperado en cajón: $1,000 + $260 + $90 + $200 = $1,550.00
    await expect(page.getByText('$1,550.00')).toBeVisible();

    // Realizar Corte Z con conteo físico exacto de $1,550.00
    await page.locator('#cashier-physical-count').fill('1550');
    await page.getByRole('button', { name: /Hacer Corte Z/i }).click();

    await expect(page.getByText('Turno Cerrado')).toBeVisible();
    await expect(page.getByText('Diferencia: $0.00')).toBeVisible();
  });
});
