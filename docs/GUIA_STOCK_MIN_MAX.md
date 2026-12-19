# Guía Práctica de Stock Mínimo y Stock Máximo — Barbachu Restaurante Bar

Este documento sirve como referencia operativa para configurar correctamente los umbrales **`Stock Mínimo` (`minStock`)** y **`Stock Máximo` (`maxStock`)** en el sistema POS e Inventario de Barbachu, evitando quiebres de servicio en hora pico y reduciendo mermas o capital inmovilizado.

---

## 1. Fórmulas Base (Punto de Reorden y Nivel Par)

1. **Consumo Diario Promedio (`CDP`)**  
   Suma el consumo de los últimos 14–30 días y divídelo entre los días operados. En insumos con fuerte pico de viernes y sábado (cerveza, alitas, limón), calcula usando los días de mayor venta.
2. **Tiempo de Entrega del Proveedor (`TEP`)**  
   Días que tarda en llegar el pedido desde que se solicita hasta que entra a almacén/barra.
3. **Stock de Seguridad (`SS`)**  
   Colchón contra atrasos o demanda inesperada (normalmente **20% a 30%** del consumo durante el `TEP`).

$$\text{Stock Mínimo (Punto de Reorden)} = (\text{CDP} \times \text{TEP}) + \text{Stock de Seguridad}$$

$$\text{Stock Máximo (Nivel Par)} = \text{Stock Mínimo} + (\text{CDP} \times \text{Frecuencia de Compra en Días})$$

$$\text{Cantidad Sugerida a Comprar} = \text{Stock Máximo} - \text{Existencia Actual}$$

> **Regla rápida en POS:** Cuando la existencia cae **por debajo del `Stock Mínimo`** (`stock < minStock`), el monitor de umbrales del Panel de Control del POS activa la advertencia **"Stock bajo"** para reabastecer hasta alcanzar el **`Stock Máximo`**.

---

## 2. Tabla de Referencia por Categoría (Barbachu)

| Categoría | Cobertura Mínima | Cobertura Máxima | Colchón Sugerido | Ejemplos de Referencia (`Mín` / `Máx`) |
|---|---|---|---|---|
| **Carnes, Alitas y Proteínas** | 2 días | 4–5 días | +25% | Alitas frescas: `15 Kg` / `35 Kg` · Pechuga boneless: `10 Kg` / `24 Kg` |
| **Verduras, Limón y Perecederos** | 2 días | 3–4 días | +20% | Limón verde: `10 Kg` / `20 Kg` · Queso: `4 Kg` / `8 Kg` |
| **Cerveza, Refrescos y Mixers** | 3 días | 7 días | +30% | Cerveza media: `48 Bot.` / `144 Bot.` · Refresco 355ml: `30 Pza` / `72 Pza` |
| **Destilados y Licores** | 5 días (o 2–3 bot.) | 14 días | +25% | Tequila alta rotación: `3 Bot.` / `8 Bot.` · Especialidad: `1 Bot.` / `3 Bot.` |
| **Abarrotes, Salsas y Aceites** | 4–5 días | 14 días | +20% | Aceite freidora: `15 Lt` / `40 Lt` · Papa francesa: `15 Kg` / `40 Kg` |
| **Desechables y Limpieza** | 5–7 días | 15–21 días | +25% | Empaque para llevar: `10 Paq.` / `30 Paq.` · Servilletas: `12 Paq.` / `36 Paq.` |

---

## 3. Semáforo del Monitor de Umbrales en el POS

| Estado en Monitor | Condición | Acción Recomendada |
|---|---|---|
| **Stock bajo (Crítico)** | `existencia === 0` o `existencia < minStock` | Advertencia inmediata en el Panel de Control del POS; generar pedido de compra hasta cubrir `maxStock`. |
| **En límite / Próximo a mínimo** | `existencia === minStock` o `existencia <= minStock × 1.35` | Incluir en la próxima lista de compras del día/semana. |
| **Óptimo** | `existencia > minStock × 1.35` y `existencia <= maxStock` | Operación normal; no requiere compra todavía. |
| **Sobre máximo** | `maxStock > 0` y `existencia > maxStock` | Pausar compras del insumo para evitar caducidad o exceso de inventario. |

---

## 4. Plantilla CSV Incluida

También tienes disponible la plantilla descargable en **`public/plantilla-stock-min-max.csv`** (y desde el botón **"Guía Mín / Máx"** dentro de **Control de Inventario**) con las columnas estándar:

```csv
Categoria,Ejemplo_Insumo,Unidad,Consumo_Diario_Est,Stock_Minimo_Sugerido,Stock_Maximo_Sugerido,Dias_Entrega_Proveedor,Regla_Operativa
```
