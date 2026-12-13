import type { Order, OrderItem, OrderStatus } from '../types';

export type KdsStationFilter = 'todas' | 'cocina' | 'barra';

export interface KdsColumnBuckets {
  sent: Order[];
  preparing: Order[];
  readyOrServed: Order[];
}

export const KDS_CARD_SPRING_TRANSITION = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.85,
};

export function getKdsTicketLayoutId(orderId: string): string {
  return `kds-ticket-${orderId}`;
}

export function getKdsColumnForStatus(
  status: OrderStatus
): keyof KdsColumnBuckets | null {
  if (status === 'sent') return 'sent';
  if (status === 'preparing') return 'preparing';
  if (status === 'ready' || status === 'served') return 'readyOrServed';
  return null;
}

export function partitionKdsOrders(openOrders: ReadonlyArray<Order>): KdsColumnBuckets {
  const sent: Order[] = [];
  const preparing: Order[] = [];
  const readyOrServed: Order[] = [];

  for (const order of openOrders) {
    const column = getKdsColumnForStatus(order.status);
    if (column === 'sent') {
      sent.push(order);
    } else if (column === 'preparing') {
      preparing.push(order);
    } else if (column === 'readyOrServed') {
      readyOrServed.push(order);
    }
  }

  return { sent, preparing, readyOrServed };
}

export function filterKdsOrderItems(
  items: ReadonlyArray<OrderItem>,
  station: KdsStationFilter
): OrderItem[] {
  if (station === 'todas') return [...items];
  return items.filter((item) => (item.station || 'cocina') === station);
}
