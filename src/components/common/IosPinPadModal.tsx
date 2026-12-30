import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Delete, Lock, ShieldCheck, X } from 'lucide-react';
import type { PosUser } from '../../types';
import { sharedPinRateLimiter } from '../../utils/pinSecurity';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { GlassSurface } from '../ui';

interface IosPinPadModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  users?: PosUser[];
  selectedUser?: PosUser | null;
  onSelectUser?: (user: PosUser) => void;
  onValidatePin: (pin: string, selectedUser: PosUser | null) => boolean | Promise<boolean>;
  onSuccess?: () => void;
  onCancel?: () => void;
  cancelLabel?: string;
  allowCancel?: boolean;
  rateLimitScope?: string;
}

export const IosPinPadModal: React.FC<IosPinPadModalProps> = ({
  open,
  title,
  subtitle,
  users,
  selectedUser = null,
  onSelectUser,
  onValidatePin,
  onSuccess,
  onCancel,
  cancelLabel = 'Cancelar',
  allowCancel = true,
  rateLimitScope,
}) => {
  const [pin, setPin] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [lockRemainingSec, setLockRemainingSec] = useState<number>(0);

  const rlScope = useMemo(
    () => rateLimitScope || `modal:${selectedUser?.id || title}`,
    [rateLimitScope, selectedUser?.id, title]
  );

  useEffect(() => {
    if (open) {
      setPin('');
      setErrorMsg(null);
      setVerifying(false);
      const status = sharedPinRateLimiter.check(rlScope);
      setLockRemainingSec(status.blocked ? Math.ceil(status.remainingMs / 1000) : 0);
    }
  }, [open, selectedUser?.id, rlScope]);

  useEffect(() => {
    if (!open || lockRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      const status = sharedPinRateLimiter.check(rlScope);
      setLockRemainingSec(status.blocked ? Math.ceil(status.remainingMs / 1000) : 0);
    }, 500);
    return () => window.clearInterval(timer);
  }, [open, lockRemainingSec, rlScope]);

  const isLocked = lockRemainingSec > 0;

  useDialogA11y(open, allowCancel ? onCancel : undefined);

  const handleDigit = useCallback(async (digit: string) => {
    if (verifying || isLocked || pin.length >= 4) return;
    const nextPin = pin + digit;
    setPin(nextPin);
    setErrorMsg(null);

    if (nextPin.length === 4) {
      const preCheck = sharedPinRateLimiter.check(rlScope);
      if (preCheck.blocked) {
        const sec = Math.ceil(preCheck.remainingMs / 1000);
        setLockRemainingSec(sec);
        setErrorMsg(`Bloqueado temporalmente. Espera ${sec}s.`);
        setPin('');
        return;
      }

      setVerifying(true);
      try {
        const ok = await onValidatePin(nextPin, selectedUser);
        if (ok) {
          sharedPinRateLimiter.reset(rlScope);
          setLockRemainingSec(0);
          setPin('');
          setErrorMsg(null);
          if (onSuccess) onSuccess();
        } else {
          const nextStatus = sharedPinRateLimiter.recordFailure(rlScope);
          if (nextStatus.blocked) {
            const sec = Math.ceil(nextStatus.remainingMs / 1000);
            setLockRemainingSec(sec);
            setErrorMsg(`Demasiados intentos. Bloqueado por ${sec}s.`);
          } else {
            setErrorMsg(
              `PIN incorrecto (${nextStatus.attemptsLeft} intento${nextStatus.attemptsLeft === 1 ? '' : 's'} restante${nextStatus.attemptsLeft === 1 ? '' : 's'}).`
            );
          }
          setTimeout(() => setPin(''), 260);
        }
      } catch {
        setErrorMsg('Error al verificar PIN.');
        setTimeout(() => setPin(''), 260);
      } finally {
        setVerifying(false);
      }
    }
  }, [isLocked, onSuccess, onValidatePin, pin, rlScope, selectedUser, verifying]);

  const handleBackspace = useCallback(() => {
    if (verifying || isLocked) return;
    setPin((p) => p.slice(0, -1));
    setErrorMsg(null);
  }, [isLocked, verifying]);

  const keyStateRef = useRef({ handleDigit, handleBackspace, verifying });
  keyStateRef.current = { handleDigit, handleBackspace, verifying };

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      const { handleDigit: digitFn, handleBackspace: backFn, verifying: busy } = keyStateRef.current;
      if (busy) return;
      if (e.key >= '0' && e.key <= '9') {
        void digitFn(e.key);
      } else if (e.key === 'Backspace') {
        backFn();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open]);

  if (!open) return null;

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div
      className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-pin-modal-title"
    >
      <GlassSurface variant="overlay" className="w-full max-w-[368px] p-6 space-y-5 text-center">
        <div className="flex items-center justify-between">
          <div className="w-10 h-10 rounded-full bg-accent/15 border border-accent/35 flex items-center justify-center text-accent-bright">
            {users ? <ShieldCheck className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
          </div>
          {allowCancel && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              aria-label={cancelLabel}
              className="w-11 h-11 rounded-full bg-surface-elevated-2/75 hover:bg-surface-elevated-2 flex items-center justify-center text-label-secondary hover:text-label-primary transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <div className="w-11 h-11" />
          )}
        </div>

        <div className="space-y-1">
          <h3 id="ios-pin-modal-title" className="font-serif font-bold text-xl text-label-primary tracking-[-0.02em] text-balance">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs text-label-secondary leading-relaxed">{subtitle}</p>
          )}
        </div>

        {users && users.length > 0 && onSelectUser && (
          <div className="text-left">
            <label
              htmlFor="ios-pin-operator-select"
              className="block text-xs font-semibold text-label-secondary mb-1.5 pl-1"
            >
              Operador
            </label>
            <select
              id="ios-pin-operator-select"
              value={selectedUser?.id || ''}
              disabled={verifying}
              onChange={(e) => {
                const u = users.find((x) => x.id === e.target.value);
                if (u) {
                  onSelectUser(u);
                  setPin('');
                  setErrorMsg(null);
                }
              }}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-inner bg-surface-bg/75 border border-separator text-sm text-label-primary font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright/60 focus:border-accent"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {u.role.toUpperCase()} ({u.area || 'General'})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 4-dot passcode indicator */}
        <div className="py-2 flex flex-col items-center gap-2.5">
          <div className="flex items-center justify-center gap-4">
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < pin.length;
              return (
                <div
                  key={idx}
                  className={`w-3.5 h-3.5 rounded-full transition-[transform,background-color,border-color] duration-150 border ${
                    errorMsg || isLocked
                      ? 'border-danger bg-danger/40 scale-105'
                      : filled
                      ? 'border-accent-bright bg-accent-bright scale-110 shadow-[0_0_12px_rgba(232,208,144,0.45)]'
                      : 'border-separator-strong bg-transparent'
                  }`}
                />
              );
            })}
          </div>
          {isLocked ? (
            <p className="text-xs font-semibold text-danger min-h-[16px] tabular-nums">
              Bloqueado temporalmente · Espera {lockRemainingSec}s
            </p>
          ) : verifying ? (
            <p className="text-xs font-semibold text-accent-bright min-h-[16px]">Verificando con Firestore...</p>
          ) : errorMsg ? (
            <p className="text-xs font-semibold text-danger min-h-[16px]">{errorMsg}</p>
          ) : (
            <p className="text-xs text-label-tertiary min-h-[16px]">
              Ingresa tu código de 4 dígitos
            </p>
          )}
        </div>

        {/* Tactile iOS numeric keypad */}
        <div className="grid grid-cols-3 gap-3 justify-items-center max-w-[244px] mx-auto">
          {keys.map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={verifying || isLocked}
              onClick={() => void handleDigit(digit)}
              className="w-16 h-16 rounded-full bg-surface-elevated-2/90 hover:bg-surface-elevated-2 active:scale-95 disabled:opacity-40 border border-separator text-2xl font-medium text-label-primary tabular-nums flex items-center justify-center transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
            >
              {digit}
            </button>
          ))}

          {allowCancel && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="w-16 h-16 rounded-full text-xs font-semibold text-label-secondary hover:text-label-primary active:scale-95 flex items-center justify-center transition-[color,transform] duration-150"
            >
              {cancelLabel}
            </button>
          ) : (
            <div className="w-16 h-16" />
          )}

          <button
            type="button"
            disabled={verifying || isLocked}
            onClick={() => void handleDigit('0')}
            className="w-16 h-16 rounded-full bg-surface-elevated-2/90 hover:bg-surface-elevated-2 active:scale-95 disabled:opacity-40 border border-separator text-2xl font-medium text-label-primary tabular-nums flex items-center justify-center transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
          >
            0
          </button>

          <button
            type="button"
            disabled={verifying || isLocked}
            onClick={handleBackspace}
            aria-label="Borrar dígito"
            className="w-16 h-16 rounded-full text-label-secondary hover:text-label-primary active:scale-95 disabled:opacity-40 flex items-center justify-center transition-[color,transform] duration-150"
          >
            <Delete className="w-5 h-5" />
          </button>
        </div>
      </GlassSurface>
    </div>
  );
};
