import React, { useEffect, useMemo, useState } from 'react';
import { CreditCard, Plus, Search, UserCheck, Users, X } from 'lucide-react';
import { formatMoney } from '../../storage';
import { uid } from '../../core';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import {
  applyCustomerLedgerEntry,
  loadCustomers,
  saveCustomers,
  searchCustomers,
  type CustomerAccount,
} from '../../utils/customers';
import { GlassSurface, SectionHeader } from '../ui';
import { auth } from '../../lib/firebase';
import {
  fsRecordCustomerLedgerEntry,
  fsSaveCustomerProfile,
  fsSubscribeCustomerLedger,
  fsSubscribeCustomers,
} from '../../lib/firestoreSync';
import type { CustomerLedgerEntry } from '../../utils/customers';

interface CustomersPanelProps {
  open: boolean;
  onClose: () => void;
  linkedCustomerId?: string;
  onSelectCustomer?: (customer: CustomerAccount | null) => void;
  authorizedEmails?: string[];
  onNotify: (msg: string) => void;
}

export const CustomersPanel: React.FC<CustomersPanelProps> = ({
  open,
  onClose,
  linkedCustomerId,
  onSelectCustomer,
  authorizedEmails,
  onNotify,
}) => {
  const [customers, setCustomers] = useState<CustomerAccount[]>(() => loadCustomers());
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [discountPct, setDiscountPct] = useState('');
  const [activeLedgerId, setActiveLedgerId] = useState<string | null>(null);
  const [remoteLedger, setRemoteLedger] = useState<CustomerLedgerEntry[] | null>(null);
  const [ledgerAmount, setLedgerAmount] = useState('');
  const [ledgerNote, setLedgerNote] = useState('');
  const [ledgerType, setLedgerType] = useState<'cargo' | 'abono'>('cargo');

  useDialogA11y(open, onClose);

  useEffect(() => {
    if (!open) return undefined;
    const fbUser = auth.currentUser;
    if (!fbUser?.emailVerified) return undefined;
    return fsSubscribeCustomers(
      fbUser,
      (rows) => {
        setCustomers(rows);
        saveCustomers(rows);
      },
      () => undefined
    );
  }, [open]);

  useEffect(() => {
    if (!open || !activeLedgerId) {
      setRemoteLedger(null);
      return undefined;
    }
    const fbUser = auth.currentUser;
    if (!fbUser?.emailVerified) return undefined;
    return fsSubscribeCustomerLedger(
      activeLedgerId,
      fbUser,
      (rows) => setRemoteLedger(rows),
      () => undefined
    );
  }, [open, activeLedgerId]);

  const filtered = useMemo(() => searchCustomers(customers, query), [customers, query]);
  const ledgerCustomer = customers.find((c) => c.id === activeLedgerId) || null;
  const visibleLedgerEntries = remoteLedger ?? ledgerCustomer?.ledger ?? [];

  if (!open) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;
    const nowIso = new Date().toISOString();
    const disc = discountPct.trim() === '' ? undefined : Math.max(0, Math.min(50, Number(discountPct)));
    const record: CustomerAccount = {
      id: `cli-${uid().slice(0, 8)}`,
      name: cleanName,
      phone: phone.trim(),
      notes: notes.trim() || undefined,
      discountPct: Number.isFinite(disc) ? disc : undefined,
      balanceCents: 0,
      ledger: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const next = [record, ...customers];
    setCustomers(next);
    saveCustomers(next);
    const fbUser = auth.currentUser;
    if (fbUser?.emailVerified) {
      const emails = authorizedEmails?.length ? authorizedEmails : fbUser.email ? [fbUser.email] : [];
      void fsSaveCustomerProfile(record, fbUser, emails).catch(() => {
        onNotify('Cliente guardado localmente (sin conexión o permiso).');
      });
    }
    setName('');
    setPhone('');
    setNotes('');
    setDiscountPct('');
    onNotify(`Cliente "${cleanName}" registrado.`);
  };

  const handleApplyLedger = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledgerCustomer) return;
    const pesos = Number(ledgerAmount);
    if (!Number.isFinite(pesos) || pesos <= 0) {
      onNotify('Ingresa un monto válido mayor a $0.00.');
      return;
    }
    const amountCents = Math.round(pesos * 100);
    if (ledgerType === 'abono' && amountCents > ledgerCustomer.balanceCents) {
      onNotify('El abono no puede superar el saldo pendiente del cliente.');
      return;
    }
    const cleanNote = ledgerNote.trim() || (ledgerType === 'cargo' ? 'Cargo a cuenta corriente' : 'Abono recibido');
    const entryId = `led-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const updated = applyCustomerLedgerEntry(ledgerCustomer, {
      id: entryId,
      type: ledgerType,
      amountCents,
      note: cleanNote,
    });
    const next = customers.map((c) => (c.id === updated.id ? updated : c));
    setCustomers(next);
    saveCustomers(next);
    const fbUser = auth.currentUser;
    if (fbUser?.emailVerified) {
      const emails = authorizedEmails?.length ? authorizedEmails : fbUser.email ? [fbUser.email] : [];
      void fsRecordCustomerLedgerEntry({
        customerId: ledgerCustomer.id,
        entryId,
        type: ledgerType,
        amountCents,
        note: cleanNote,
        recordedBy: fbUser.displayName || 'Caja',
        user: fbUser,
        authorizedEmails: emails,
      }).catch((err: unknown) => {
        onNotify(err instanceof Error ? err.message : 'No se pudo sincronizar el movimiento.');
      });
    }
    setLedgerAmount('');
    setLedgerNote('');
    onNotify(
      ledgerType === 'cargo'
        ? `Cargo aplicado a ${updated.name}. Saldo: ${formatMoney(updated.balanceCents)}`
        : `Abono aplicado a ${updated.name}. Saldo: ${formatMoney(updated.balanceCents)}`
    );
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/75">
      <GlassSurface
        variant="overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Clientes y Cuentas Corrientes"
        className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-5"
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-separator">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-accent-bright" aria-hidden="true" />
            <SectionHeader
              as="h3"
              title="Clientes y Cuentas Corrientes"
              subtitle="Descuento automático opcional y control de saldo fiado / abonos"
              className="!pt-0 !pb-0"
            />
          </div>
          <button
            type="button"
            aria-label="Cerrar clientes"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-inner bg-surface-elevated-2 border border-separator text-label-secondary hover:text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Create new customer */}
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
          <input
            type="text"
            required
            aria-label="Nombre del cliente"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nombre completo"
            className="sm:col-span-4 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
          />
          <input
            type="tel"
            aria-label="Teléfono del cliente"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Teléfono"
            className="sm:col-span-3 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
          />
          <input
            type="number"
            min="0"
            max="50"
            aria-label="Descuento automático opcional"
            value={discountPct}
            onChange={(e) => setDiscountPct(e.target.value)}
            placeholder="% Desc."
            className="sm:col-span-2 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white font-mono tabular-nums"
          />
          <button
            type="submit"
            className="sm:col-span-3 min-h-[44px] px-3 rounded-inner bg-accent hover:bg-accent-bright text-label-inverse font-bold inline-flex items-center justify-center gap-1"
          >
            <Plus className="w-4 h-4" />
            Crear
          </button>
          <input
            type="text"
            aria-label="Notas del cliente"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notas (preferencias, cumpleaños, límite de crédito)..."
            className="sm:col-span-12 min-h-[40px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
          />
        </form>

        {/* Search */}
        <div className="relative">
          <Search className="w-4 h-4 text-label-tertiary absolute left-3 top-3.5" aria-hidden="true" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar cliente por nombre, teléfono o notas..."
            aria-label="Buscar clientes"
            className="w-full min-h-[44px] pl-9 pr-3 rounded-inner bg-surface-bg border border-separator text-xs text-white"
          />
        </div>

        {/* Customer List */}
        <div className="space-y-2 max-h-64 overflow-y-auto pr-1 text-xs">
          {linkedCustomerId && onSelectCustomer && (
            <button
              type="button"
              onClick={() => {
                onSelectCustomer(null);
                onClose();
              }}
              className="w-full min-h-[40px] px-3 rounded-inner bg-danger/10 border border-danger/30 text-danger font-semibold text-left"
            >
              Desvincular cliente de la venta actual
            </button>
          )}
          {filtered.length === 0 ? (
            <p className="text-center text-label-tertiary py-6">
              Sin clientes registrados que coincidan con la búsqueda.
            </p>
          ) : (
            filtered.map((c) => {
              const isLinked = c.id === linkedCustomerId;
              return (
                <div
                  key={c.id}
                  className={`p-3 rounded-inner border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    isLinked
                      ? 'bg-accent/12 border-accent/45'
                      : 'bg-surface-elevated-2 border-separator'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-white">{c.name}</span>
                      {c.discountPct ? (
                        <span className="text-caption font-semibold text-success">
                          −{c.discountPct}% auto
                        </span>
                      ) : null}
                      {c.balanceCents > 0 && (
                        <span className="text-caption font-mono font-bold text-warning tabular-nums">
                          Saldo: {formatMoney(c.balanceCents)}
                        </span>
                      )}
                    </div>
                    <div className="text-label-tertiary truncate">
                      {c.phone || 'Sin teléfono'}
                      {c.notes ? ` · ${c.notes}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveLedgerId(activeLedgerId === c.id ? null : c.id)}
                      className="min-h-[40px] px-3 rounded-inner bg-surface-bg border border-separator text-label-secondary hover:text-white font-semibold inline-flex items-center gap-1"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Cuenta
                    </button>
                    {onSelectCustomer && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectCustomer(c);
                          onClose();
                        }}
                        className="min-h-[40px] px-3 rounded-inner bg-accent hover:bg-accent-bright text-label-inverse font-bold inline-flex items-center gap-1"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        {isLinked ? 'Vinculado' : 'Vincular'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Inline Credit Account Ledger */}
        {ledgerCustomer && (
          <div className="p-4 rounded-inner bg-surface-bg border border-accent/35 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">
                Cuenta corriente: {ledgerCustomer.name}
              </span>
              <span className="font-mono font-bold text-accent-bright tabular-nums">
                Saldo actual: {formatMoney(ledgerCustomer.balanceCents)}
              </span>
            </div>
            <form onSubmit={handleApplyLedger} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <select
                aria-label="Tipo de movimiento"
                value={ledgerType}
                onChange={(e) => setLedgerType(e.target.value as 'cargo' | 'abono')}
                className="sm:col-span-3 min-h-[40px] px-2.5 rounded-inner bg-surface-elevated-2 border border-separator text-white"
              >
                <option value="cargo">Cargo (+)</option>
                <option value="abono">Abono (−)</option>
              </select>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                aria-label="Monto de movimiento"
                value={ledgerAmount}
                onChange={(e) => setLedgerAmount(e.target.value)}
                placeholder="$ MXN"
                className="sm:col-span-3 min-h-[40px] px-2.5 rounded-inner bg-surface-elevated-2 border border-separator text-white font-mono tabular-nums"
              />
              <input
                type="text"
                aria-label="Nota del movimiento"
                value={ledgerNote}
                onChange={(e) => setLedgerNote(e.target.value)}
                placeholder="Motivo..."
                className="sm:col-span-4 min-h-[40px] px-2.5 rounded-inner bg-surface-elevated-2 border border-separator text-white"
              />
              <button
                type="submit"
                className="sm:col-span-2 min-h-[40px] px-2.5 rounded-inner bg-accent text-label-inverse font-bold"
              >
                Aplicar
              </button>
            </form>
            {visibleLedgerEntries.length > 0 && (
              <div className="space-y-1 max-h-28 overflow-y-auto pt-1 border-t border-separator">
                {visibleLedgerEntries.slice(0, 6).map((mov) => (
                  <div key={mov.id} className="flex justify-between gap-2 tabular-nums">
                    <span className="text-label-secondary truncate">{mov.note}</span>
                    <span className={mov.type === 'cargo' ? 'text-warning font-mono' : 'text-success font-mono'}>
                      {mov.type === 'cargo' ? '+' : '−'}
                      {formatMoney(mov.amountCents)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </GlassSurface>
    </div>
  );
};
