import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChefHat,
  Clock,
  RefreshCw,
  UtensilsCrossed,
} from 'lucide-react';
import type { PublicOrderStatusRecord, PublicOrderTrackingStatus } from '../types';
import { subscribePublicOrderStatus } from '../lib/firestoreSync';
import { formatMoney } from '../storage';
import { buildWhatsAppOrderUrl } from '../utils/menuSync';

interface OrderStatusViewProps {
  orderId: string;
  initialSummary?: {
    folio: string;
    customerName: string;
    service: 'mesa' | 'para_llevar' | 'domicilio';
    tableOrLocation: string;
    totalCents: number;
    itemCount: number;
  } | null;
  onBackToMenu: () => void;
  onStartNewOrder: () => void;
}

const STEPS: ReadonlyArray<{
  key: Exclude<PublicOrderTrackingStatus, 'rechazado'>;
  label: string;
  description: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'recibido',
    label: 'Recibido',
    description: 'Tu pedido llegó al sistema de Barbachu y está siendo confirmado.',
    Icon: Clock,
  },
  {
    key: 'en_cocina',
    label: 'En Cocina',
    description: 'Tu orden ya está en preparación en cocina o barra.',
    Icon: ChefHat,
  },
  {
    key: 'listo',
    label: 'Listo',
    description: '¡Tu pedido está listo para entregar o servir en tu mesa!',
    Icon: UtensilsCrossed,
  },
];

function stepIndexForStatus(status: PublicOrderTrackingStatus): number {
  if (status === 'listo') return 2;
  if (status === 'en_cocina') return 1;
  if (status === 'recibido') return 0;
  return -1;
}

function serviceLabel(service: 'mesa' | 'para_llevar' | 'domicilio', location: string): string {
  if (service === 'para_llevar') return 'Para Llevar (Mostrador)';
  if (service === 'domicilio') return 'Entrega a Domicilio';
  return location || 'En Mesa';
}

export const OrderStatusView: React.FC<OrderStatusViewProps> = ({
  orderId,
  initialSummary,
  onBackToMenu,
  onStartNewOrder,
}) => {
  const [liveStatus, setLiveStatus] = useState<PublicOrderStatusRecord | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setSyncNotice(null);
    const unsub = subscribePublicOrderStatus(
      orderId,
      (record) => {
        setLiveStatus(record);
        setLoading(false);
        setSyncNotice(null);
      },
      () => {
        setLoading(false);
        setSyncNotice('Reconectando con cocina para actualizar tu pedido en tiempo real...');
      }
    );
    return unsub;
  }, [orderId]);

  const status: PublicOrderTrackingStatus = liveStatus?.status || 'recibido';
  const folio = liveStatus?.folio || initialSummary?.folio || orderId.slice(-6).toUpperCase();
  const customerName = liveStatus?.customerName || initialSummary?.customerName || 'Cliente';
  const service = liveStatus?.service || initialSummary?.service || 'mesa';
  const tableOrLocation =
    liveStatus?.tableOrLocation || initialSummary?.tableOrLocation || 'Mesa';
  const totalCents = liveStatus?.totalCents ?? initialSummary?.totalCents ?? 0;
  const itemCount = liveStatus?.itemCount ?? initialSummary?.itemCount ?? 1;
  const currentStepIdx = stepIndexForStatus(status);
  const updatedTime = liveStatus?.updatedAt
    ? new Date(liveStatus.updatedAt).toLocaleTimeString('es-MX', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <section
      aria-label="Estado de Pedido"
      className="max-w-2xl mx-auto py-4 space-y-5 text-left"
      data-testid="order-status-view"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToMenu}
          className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#f0e6d3] inline-flex items-center gap-2 transition-colors"
        >
          <ArrowLeft className="w-4 h-4 text-[#c8a84b]" />
          <span>Volver al menú</span>
        </button>

        <span className="text-xs text-[rgba(240,230,211,0.74)] inline-flex items-center gap-1.5">
          <RefreshCw className="w-3.5 h-3.5 text-[#c8a84b]" />
          <span>Actualización en tiempo real</span>
        </span>
      </div>

      <div className="p-6 rounded-[24px] bg-[#161618]/90 border border-[#c8a84b]/35 shadow-[0_16px_40px_rgba(0,0,0,0.45)] space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-white/10">
          <div className="space-y-1">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#c8a84b] tabular-nums">
              Folio #{folio}
            </p>
            <h2 className="font-serif font-bold text-2xl sm:text-3xl text-[#f0e6d3]">
              Estado de Pedido
            </h2>
            <p className="text-xs text-[rgba(240,230,211,0.82)]">
              A nombre de <strong className="text-white">{customerName}</strong> ·{' '}
              {serviceLabel(service, tableOrLocation)}
            </p>
          </div>

          <div className="text-right">
            <p className="text-[11px] uppercase tracking-wider text-[rgba(240,230,211,0.68)]">
              Total ({itemCount} {itemCount === 1 ? 'artículo' : 'artículos'})
            </p>
            <p className="font-bold text-xl text-[#e8d090] tabular-nums">
              {formatMoney(totalCents)} <span className="text-xs font-semibold">MXN</span>
            </p>
            {updatedTime && (
              <p className="text-[11px] text-[rgba(240,230,211,0.62)] mt-0.5 tabular-nums">
                Actualizado {updatedTime}
              </p>
            )}
          </div>
        </div>

        {status === 'rechazado' ? (
          <div className="p-4 rounded-2xl bg-[#e05252]/12 border border-[#e05252]/40 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#e05252] shrink-0 mt-0.5" />
            <div className="space-y-2 text-xs">
              <p className="font-bold text-white text-sm">
                Este pedido no pudo procesarse en caja
              </p>
              <p className="text-[rgba(240,230,211,0.82)] leading-relaxed">
                Por favor consulta con nuestro personal en barra o escríbenos directo por WhatsApp para atenderte de inmediato.
              </p>
              <a
                href={buildWhatsAppOrderUrl()}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center justify-center min-h-[42px] px-4 rounded-xl bg-[#25d366] text-[#0a0a0b] font-bold"
              >
                Escribir por WhatsApp
              </a>
            </div>
          </div>
        ) : (
          <ol className="space-y-3" aria-label="Progreso del pedido">
            {STEPS.map((step, idx) => {
              const isDone = idx < currentStepIdx || (status === 'listo' && idx === 2);
              const isCurrent = idx === currentStepIdx && status !== 'listo';
              const StepIcon = isDone ? CheckCircle2 : step.Icon;

              return (
                <li
                  key={step.key}
                  aria-current={isCurrent || (status === 'listo' && idx === 2) ? 'step' : undefined}
                  className={`p-4 rounded-2xl border flex items-start gap-3.5 transition-colors ${
                    isDone
                      ? 'bg-[#122822]/80 border-[#25d366]/45'
                      : isCurrent
                      ? 'bg-[#c8a84b]/15 border-[#c8a84b]/65'
                      : 'bg-white/[0.03] border-white/10 opacity-65'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      isDone
                        ? 'bg-[#25d366] border-[#25d366] text-[#0a0a0b]'
                        : isCurrent
                        ? 'bg-[#c8a84b] border-[#c8a84b] text-[#0a0a0b]'
                        : 'bg-white/[0.06] border-white/15 text-[rgba(240,230,211,0.72)]'
                    }`}
                  >
                    <StepIcon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-serif font-bold text-base text-[#f0e6d3]">
                        {idx + 1}. {step.label}
                      </span>
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wider ${
                          isDone
                            ? 'text-[#25d366]'
                            : isCurrent
                            ? 'text-[#e8d090]'
                            : 'text-[rgba(240,230,211,0.55)]'
                        }`}
                      >
                        {isDone ? 'Completado' : isCurrent ? 'En curso' : 'Pendiente'}
                      </span>
                    </div>
                    <p className="text-xs text-[rgba(240,230,211,0.8)] mt-1 leading-relaxed">
                      {step.description}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {loading && !liveStatus && (
          <p className="text-xs text-[rgba(240,230,211,0.68)]">
            Conectando con cocina para recibir actualizaciones...
          </p>
        )}

        {syncNotice && (
          <p className="text-xs text-[#e8d090]">
            {syncNotice}
          </p>
        )}

        <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={onBackToMenu}
            className="flex-1 min-h-[48px] px-4 rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] font-bold text-xs sm:text-sm transition-colors"
          >
            Seguir viendo el menú
          </button>
          <button
            type="button"
            onClick={onStartNewOrder}
            className="min-h-[48px] px-4 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-[#f0e6d3] font-semibold text-xs sm:text-sm transition-colors"
          >
            Hacer otro pedido
          </button>
        </div>
      </div>
    </section>
  );
};
