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

test.describe('Flujo Crítico de Meseros y KDS SLA', () => {
  test('Mesero arma comanda sin permisos de caja/descuento/precio y Cocina la avanza en KDS', async ({
    page,
  }) => {
    await page.goto('/?view=pos');

    await expect(page.getByText('Acceso de Empleados por PIN')).toBeVisible();
    await authenticateWithPin(page, 'usr-mesero', '3333');

    // Mesero no tiene acceso a Caja ni Administración en navegación
    await expect(page.getByRole('button', { name: /Comandero POS/i }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Caja$/i })).toHaveCount(0);

    // Ir a Comandero POS y seleccionar Mesa 2
    await page.getByRole('button', { name: /Comandero POS/i }).first().click();
    await page.getByRole('button', { name: /Mesa 2/i }).first().click();

    // Agregar primer platillo del catálogo visible
    const productCards = page.locator('.pos-product-grid .pos-prod-card button[aria-label^="Agregar "]');
    await expect(productCards.first()).toBeVisible();
    await productCards.first().click();

    // Verificar restricciones de Mesero: sin botón Descuento y precio unitario bloqueado
    await expect(page.getByRole('button', { name: /^Descuento$/ })).toHaveCount(0);
    await page.getByRole('button', { name: /^Editar$/i }).first().click();
    const priceInput = page
      .locator('#pos-comanda-panel input[type="number"][disabled]')
      .first();
    await expect(priceInput).toBeDisabled();
    await page.getByRole('button', { name: /^Cerrar$/i }).click();

    // Enviar comanda a KDS
    await page.getByRole('button', { name: /Enviar Comanda a Cocina\/Barra/i }).click();
    await expect(page.getByText('Cobro exclusivo de Caja')).toBeVisible();

    // Cambiar usuario a Cocina KDS con PIN 4444
    await page.locator('button[title="Cambiar usuario activo con PIN"]').first().click();
    await authenticateWithPin(page, 'usr-cocina', '4444');

    await expect(page.getByText('Pantalla de Producción (KDS)')).toBeVisible();
    const sentCol = page.getByTestId('kds-column-sent');
    await expect(sentCol.locator('.kds-ticket')).toHaveCount(1);

    // Cronómetro en vivo visible (MM:SS)
    const firstTimer = sentCol.locator('[data-testid^="kds-timer-"]').first();
    await expect(firstTimer).toHaveText(/\d{2}:\d{2}/);

    // Avanzar Recibida -> En preparación -> Lista
    await sentCol.getByRole('button', { name: /Iniciar Preparación Completa/i }).first().click();
    const prepCol = page.getByTestId('kds-column-preparing');
    await expect(prepCol.locator('.kds-ticket')).toHaveCount(1);

    await prepCol.getByRole('button', { name: /Marcar Estación Lista/i }).first().click();
    const readyCol = page.getByTestId('kds-column-ready');
    await expect(readyCol.locator('.kds-ticket')).toHaveCount(1);
  });

  test('KDS mide SLA en tiempo real y alerta comandas excedidas en cocina y barra', async ({
    page,
  }) => {
    const nowMs = Date.now();
    const seed = {
      orders: [
        {
          id: 'ord-kds-late',
          number: 41,
          service: 'mesa',
          location: '4',
          table: '4',
          waiter: 'Mesero Salón',
          note: '',
          items: [
            {
              lineId: 'l-cocina-1',
              key: '701',
              name: 'BONELES BBQ',
              priceCents: 13000,
              qty: 1,
              note: '',
              station: 'cocina',
              itemStatus: 'pending',
            },
          ],
          totalCents: 13000,
          discountCents: 0,
          priority: 'alta',
          status: 'sent',
          paid: false,
          createdAt: new Date(nowMs - 22 * 60_000).toISOString(),
          updatedAt: new Date(nowMs - 22 * 60_000).toISOString(),
        },
        {
          id: 'ord-kds-bar-late',
          number: 42,
          service: 'barra',
          location: 'B2',
          table: 'B2',
          waiter: 'Mesero Salón',
          note: '',
          items: [
            {
              lineId: 'l-barra-1',
              key: '201',
              name: 'MICHELADA BARBACHU',
              priceCents: 14500,
              qty: 1,
              note: '',
              station: 'barra',
              itemStatus: 'preparing',
            },
          ],
          totalCents: 14500,
          discountCents: 0,
          priority: 'normal',
          status: 'preparing',
          paid: false,
          createdAt: new Date(nowMs - 10 * 60_000).toISOString(),
          updatedAt: new Date(nowMs - 10 * 60_000).toISOString(),
        },
        {
          id: 'ord-kds-fresh',
          number: 43,
          service: 'mesa',
          location: '1',
          table: '1',
          waiter: 'Mesero Salón',
          note: '',
          items: [
            {
              lineId: 'l-fresh-1',
              key: '702',
              name: 'ELOTE',
              priceCents: 6500,
              qty: 1,
              note: '',
              station: 'cocina',
              itemStatus: 'pending',
            },
          ],
          totalCents: 6500,
          discountCents: 0,
          priority: 'normal',
          status: 'sent',
          paid: false,
          createdAt: new Date(nowMs - 60_000).toISOString(),
          updatedAt: new Date(nowMs - 60_000).toISOString(),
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
    await authenticateWithPin(page, 'usr-cocina', '4444');

    const banner = page.getByTestId('kds-overdue-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('2 comandas excedidas');
    await expect(banner).toContainText('Cocina: 1');
    await expect(banner).toContainText('Barra: 1');

    // Incluso con priority === 'alta', la comanda excedida conserva sla-critical y badge EXCEDIDA
    const lateCocinaTicket = page.getByTestId('kds-ticket-ord-kds-late');
    await expect(lateCocinaTicket).toHaveClass(/sla-critical/);
    await expect(page.getByTestId('kds-sla-badge-ord-kds-late')).toContainText('EXCEDIDA +');

    const lateBarTicket = page.getByTestId('kds-ticket-ord-kds-bar-late');
    await expect(lateBarTicket).toHaveClass(/sla-critical/);
    await expect(page.getByTestId('kds-sla-badge-ord-kds-bar-late')).toContainText('EXCEDIDA +');

    await expect(page.getByTestId('kds-sla-badge-ord-kds-fresh')).toContainText('EN TIEMPO');

    // Filtro "Solo Excedidas (2)" oculta la comanda fresca
    await page.getByTestId('kds-overdue-filter').click();
    await expect(page.getByTestId('kds-ticket-ord-kds-fresh')).toHaveCount(0);
    await expect(lateCocinaTicket).toBeVisible();
    await expect(lateBarTicket).toBeVisible();
  });
});
