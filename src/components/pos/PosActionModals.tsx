import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';

interface ReasonModalProps {
  modalReason: { title: string; onConfirm: (reason: string) => void } | null;
  onClose: () => void;
}

export const PosReasonModal: React.FC<ReasonModalProps> = React.memo(({ modalReason, onClose }) => {
  const [reasonInput, setReasonInput] = useState<string>('');

  useEffect(() => {
    if (modalReason) setReasonInput('');
  }, [modalReason]);

  if (!modalReason) return null;

  return (
    <div
      className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reason-modal-title"
    >
      <div className="ios-glass-modal max-w-md w-full p-6 space-y-4 text-left">
        <h3
          id="reason-modal-title"
          className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance"
        >
          {modalReason.title}
        </h3>
        <p className="text-xs text-[rgba(240,230,211,0.72)] leading-relaxed">
          Por trazabilidad y control de auditoría, escribe el motivo justificado de esta acción:
        </p>
        <textarea
          autoFocus
          rows={3}
          value={reasonInput}
          onChange={(e) => setReasonInput(e.target.value)}
          placeholder="Escribe el motivo aquí..."
          aria-label="Motivo de la acción"
          className="w-full px-3.5 py-2.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white text-xs placeholder-[rgba(240,230,211,0.48)] focus:outline-none focus:border-[#c8a84b]"
        />
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              setReasonInput('');
              onClose();
            }}
            className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!reasonInput.trim()}
            onClick={() => {
              modalReason.onConfirm(reasonInput.trim());
              setReasonInput('');
              onClose();
            }}
            className="min-h-[44px] px-5 py-2 rounded-2xl text-xs font-bold bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] disabled:opacity-40 transition-colors"
          >
            Confirmar y Registrar
          </button>
        </div>
      </div>
    </div>
  );
});

PosReasonModal.displayName = 'PosReasonModal';

interface PromptModalProps {
  promptModal: { title: string; label: string; defaultValue?: string; onConfirm: (val: string) => void } | null;
  onClose: () => void;
}

export const PosPromptModal: React.FC<PromptModalProps> = React.memo(({ promptModal, onClose }) => {
  const [promptValue, setPromptValue] = useState<string>('');

  useEffect(() => {
    if (promptModal) {
      setPromptValue(promptModal.defaultValue ?? '');
    }
  }, [promptModal]);

  if (!promptModal) return null;

  return (
    <div
      className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prompt-modal-title"
    >
      <div className="ios-glass-modal max-w-sm w-full p-6 space-y-4 text-left">
        <h3
          id="prompt-modal-title"
          className="font-serif font-bold text-base text-white tracking-[-0.02em] text-balance"
        >
          {promptModal.title}
        </h3>
        <label htmlFor="pos-prompt-input" className="block text-xs text-[rgba(240,230,211,0.72)]">
          {promptModal.label}
        </label>
        <input
          id="pos-prompt-input"
          autoFocus
          type="text"
          value={promptValue}
          onChange={(e) => setPromptValue(e.target.value)}
          className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white text-xs focus:outline-none focus:border-[#c8a84b]"
        />
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => {
              promptModal.onConfirm(promptValue);
              onClose();
            }}
            className="min-h-[44px] px-5 py-2 rounded-2xl text-xs font-bold bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] transition-colors"
          >
            Aceptar
          </button>
        </div>
      </div>
    </div>
  );
});

PosPromptModal.displayName = 'PosPromptModal';

interface ManualItemModalProps {
  open: boolean;
  onClose: () => void;
  onAddManualItem: (payload: {
    name: string;
    pricePesos: number;
    qty: number;
    station: 'cocina' | 'barra';
    note: string;
  }) => boolean;
}

export const PosManualItemModal: React.FC<ManualItemModalProps> = React.memo(
  ({ open, onClose, onAddManualItem }) => {
    const [manualItemName, setManualItemName] = useState<string>('');
    const [manualItemPrice, setManualItemPrice] = useState<string>('');
    const [manualItemQty, setManualItemQty] = useState<string>('1');
    const [manualItemStation, setManualItemStation] = useState<'cocina' | 'barra'>('cocina');
    const [manualItemNote, setManualItemNote] = useState<string>('');

    useEffect(() => {
      if (open) {
        setManualItemName('');
        setManualItemPrice('');
        setManualItemQty('1');
        setManualItemStation('cocina');
        setManualItemNote('');
      }
    }, [open]);

    if (!open) return null;

    return (
      <div
        onClick={onClose}
        className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-item-modal-title"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="ios-glass-modal max-w-md w-full p-6 space-y-4 text-left"
        >
          <div className="flex items-center justify-between pb-2 border-b border-white/10">
            <div>
              <h3
                id="manual-item-modal-title"
                className="font-serif font-bold text-base text-white tracking-[-0.02em] text-balance"
              >
                Agregar Artículo Manual
              </h3>
              <p className="text-xs text-[rgba(240,230,211,0.68)]">
                Captura un platillo especial, descorche o cargo fuera de carta.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar artículo manual"
              className="w-10 h-10 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const ok = onAddManualItem({
                name: manualItemName,
                pricePesos: Number(manualItemPrice),
                qty: Number(manualItemQty),
                station: manualItemStation,
                note: manualItemNote,
              });
              if (ok) {
                onClose();
              }
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="block text-[rgba(240,230,211,0.68)] mb-1 font-semibold">
                Nombre o Descripción *
              </label>
              <input
                required
                autoFocus
                placeholder="Ej. Descorche Botella / Orden Especial"
                value={manualItemName}
                onChange={(e) => setManualItemName(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-semibold focus:outline-none focus:border-[#c8a84b]"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[rgba(240,230,211,0.68)] mb-1 font-semibold">
                  Precio ($ MXN) *
                </label>
                <input
                  required
                  type="number"
                  min="0"
                  step="0.5"
                  placeholder="0.00"
                  value={manualItemPrice}
                  onChange={(e) => setManualItemPrice(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-[#c8a84b]/60 text-white font-mono tabular-nums font-bold focus:outline-none focus:border-[#c8a84b]"
                />
              </div>
              <div>
                <label className="block text-[rgba(240,230,211,0.68)] mb-1 font-semibold">
                  Cantidad
                </label>
                <input
                  required
                  type="number"
                  min="1"
                  max="99"
                  value={manualItemQty}
                  onChange={(e) => setManualItemQty(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                />
              </div>
              <div>
                <label className="block text-[rgba(240,230,211,0.68)] mb-1 font-semibold">
                  Estación
                </label>
                <select
                  value={manualItemStation}
                  onChange={(e) => setManualItemStation(e.target.value as 'cocina' | 'barra')}
                  className="w-full min-h-[42px] px-2.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-semibold focus:outline-none focus:border-[#c8a84b]"
                >
                  <option value="cocina">Cocina</option>
                  <option value="barra">Barra</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[rgba(240,230,211,0.68)] mb-1 font-semibold">
                Nota para preparación (opcional)
              </label>
              <input
                placeholder="Ej. Sin sal, servir aparte..."
                value={manualItemNote}
                onChange={(e) => setManualItemNote(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white focus:outline-none focus:border-[#c8a84b]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[42px] px-5 py-2 rounded-2xl text-xs font-bold bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] transition-colors"
              >
                Añadir a Comanda
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }
);

PosManualItemModal.displayName = 'PosManualItemModal';
