import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Delete,
  KeyRound,
  RefreshCw,
  Search,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react';
import type { PosUser, RolePermissions, UserRole } from '../../types';
import {
  fsFetchStaffUsersSnapshot,
  fsVerifyEmployeePinFromFirestore,
} from '../../lib/firestoreSync';
import { isTransientNetworkError } from '../../lib/offlineOrderQueue';
import { isFirestorePermissionError } from '../../utils/firestoreRecovery';
import { sharedPinRateLimiter, verifyPinSecret } from '../../utils/pinSecurity';
import { verifyRoleHasPosAccess } from '../../utils/posAccessControl';
import { isE2eHarnessEnabled } from '../../utils/e2eHarness';
import { ROLE_LABELS } from './EmployeePinAuthPanel';

/**
 * Case- and accent-insensitive normalization helper for searching staff names.
 */
export function normalizePersonSearch(raw: string): string {
  return String(raw || '')
    .trim()
    .toLocaleLowerCase('es-MX')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

interface NamePinSignInPanelProps {
  users: PosUser[];
  permissions: Record<UserRole, RolePermissions>;
  firebaseUser: User | null;
  isFirebaseAdmin?: boolean;
  authorizedEmails: string[];
  isOnline: boolean;
  onAuthenticated: (verifiedUser: PosUser) => void;
  onSyncUsers?: (freshUsers: PosUser[]) => void;
  onRequireGoogleAuth?: () => void;
}

/**
 * Secondary POS sign-in panel ("Ingresar con Nombre y PIN") placed below
 * Google Sign-In. Strictly preserves Firestore security rules:
 * without an authenticated Google terminal session (firebaseUser),
 * Firestore cannot be read or written, so we clearly prompt for Google
 * authorization instead of relaxing rules or exposing plaintext PINs.
 */
export const NamePinSignInPanel: React.FC<NamePinSignInPanelProps> = ({
  users,
  permissions,
  firebaseUser,
  isFirebaseAdmin = false,
  authorizedEmails,
  isOnline,
  onAuthenticated,
  onSyncUsers,
  onRequireGoogleAuth,
}) => {
  const [nameQuery, setNameQuery] = useState<string>('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [pin, setPin] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lockRemainingSec, setLockRemainingSec] = useState<number>(0);

  const e2eMode = isE2eHarnessEnabled();
  const hasFirestoreSession = Boolean(firebaseUser);
  const canValidateDirectly = hasFirestoreSession || e2eMode;

  const filteredUsers = useMemo(() => {
    const q = normalizePersonSearch(nameQuery);
    const list = users || [];
    if (!q) return list;
    return list.filter((u) => {
      const hay = normalizePersonSearch(`${u.name} ${u.area || ''} ${ROLE_LABELS[u.role] || u.role}`);
      return hay.includes(q);
    });
  }, [users, nameQuery]);

  const selectedEmployee = useMemo(() => {
    if (selectedId) {
      const exact = users.find((u) => u.id === selectedId);
      if (exact) return exact;
    }
    const q = normalizePersonSearch(nameQuery);
    if (q && filteredUsers.length === 1) {
      return filteredUsers[0];
    }
    return null;
  }, [users, filteredUsers, nameQuery, selectedId]);

  const rlScope = useMemo(
    () => `signin:${selectedEmployee?.id || normalizePersonSearch(nameQuery) || 'default'}`,
    [selectedEmployee?.id, nameQuery]
  );

  useEffect(() => {
    const status = sharedPinRateLimiter.check(rlScope);
    setLockRemainingSec(status.blocked ? Math.ceil(status.remainingMs / 1000) : 0);
  }, [rlScope]);

  useEffect(() => {
    if (lockRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      const status = sharedPinRateLimiter.check(rlScope);
      setLockRemainingSec(status.blocked ? Math.ceil(status.remainingMs / 1000) : 0);
    }, 500);
    return () => window.clearInterval(timer);
  }, [lockRemainingSec, rlScope]);

  const isLocked = lockRemainingSec > 0;

  const handleRefreshDirectory = async () => {
    if (!firebaseUser || refreshing) return;
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const fresh = await fsFetchStaffUsersSnapshot(firebaseUser, isFirebaseAdmin);
      if (fresh.length > 0 && onSyncUsers) {
        onSyncUsers(fresh);
      } else if (fresh.length === 0) {
        setErrorMsg('No se encontraron empleados registrados en Firestore.');
      }
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        setErrorMsg('Sin permisos en Firestore para leer empleados.');
      } else if (isTransientNetworkError(err)) {
        setErrorMsg('Sin conexión a internet. Verifica tu red e intenta de nuevo.');
      } else {
        setErrorMsg('No se pudo consultar el directorio de empleados.');
      }
    } finally {
      setRefreshing(false);
    }
  };

  const submitPin = useCallback(
    async (candidatePin: string) => {
      if (verifying) return;
      if (!isOnline && !e2eMode) {
        setErrorMsg('Sin conexión con Firestore. Conéctate a internet para validar tu PIN.');
        setTimeout(() => setPin(''), 220);
        return;
      }

      if (!canValidateDirectly) {
        setErrorMsg(
          'Primero autoriza esta terminal con Google para validar tu PIN contra Firestore y habilitar escrituras sincronizadas.'
        );
        setTimeout(() => setPin(''), 220);
        return;
      }

      const target = selectedEmployee;
      if (!target) {
        setErrorMsg('Escribe o selecciona tu nombre de empleado antes de ingresar el PIN.');
        setTimeout(() => setPin(''), 220);
        return;
      }

      const preCheck = sharedPinRateLimiter.check(rlScope);
      if (preCheck.blocked) {
        const sec = Math.ceil(preCheck.remainingMs / 1000);
        setLockRemainingSec(sec);
        setErrorMsg(`Demasiados intentos. Espera ${sec}s.`);
        setPin('');
        return;
      }

      const accessCheck = verifyRoleHasPosAccess(permissions, target.role);
      if (!accessCheck.allowed) {
        setErrorMsg(
          accessCheck.reason ||
            'Tu usuario no tiene el permiso "acceso-pos" asignado en Firestore.'
        );
        setTimeout(() => setPin(''), 220);
        return;
      }

      setVerifying(true);
      setErrorMsg(null);
      try {
        let res: { ok: boolean; user?: PosUser; error?: string; errorCode?: string };
        if (!firebaseUser && e2eMode) {
          const valid = await verifyPinSecret(candidatePin, target.pinHash, target.pin);
          res = valid
            ? { ok: true, user: { ...target, pin: '****' } }
            : { ok: false, errorCode: 'INVALID_PIN', error: 'PIN incorrecto.' };
        } else if (firebaseUser) {
          res = await fsVerifyEmployeePinFromFirestore(
            target.id,
            candidatePin,
            firebaseUser,
            authorizedEmails,
            users
          );
        } else {
          res = {
            ok: false,
            errorCode: 'AUTH_REQUIRED',
            error: 'Autoriza la terminal con Google para validar tu PIN en Firestore.',
          };
        }

        if (res.ok && res.user) {
          sharedPinRateLimiter.reset(rlScope);
          setLockRemainingSec(0);
          setPin('');
          setErrorMsg(null);
          onAuthenticated(res.user);
        } else if (res.errorCode === 'NO_POS_ACCESS') {
          setErrorMsg(res.error || 'Tu rol no tiene permiso "acceso-pos".');
          setTimeout(() => setPin(''), 240);
        } else if (res.errorCode === 'NETWORK') {
          setErrorMsg(res.error || 'Sin conexión con Firestore. Revisa tu red.');
          setTimeout(() => setPin(''), 240);
        } else {
          const nextStatus = sharedPinRateLimiter.recordFailure(rlScope);
          if (nextStatus.blocked) {
            const sec = Math.ceil(nextStatus.remainingMs / 1000);
            setLockRemainingSec(sec);
            setErrorMsg(`Demasiados intentos fallidos. Bloqueado por ${sec}s.`);
          } else {
            setErrorMsg(
              `${res.error || 'PIN incorrecto.'} (${nextStatus.attemptsLeft} intento${
                nextStatus.attemptsLeft === 1 ? '' : 's'
              } restante${nextStatus.attemptsLeft === 1 ? '' : 's'}).`
            );
          }
          setTimeout(() => setPin(''), 240);
        }
      } catch (err) {
        if (isTransientNetworkError(err)) {
          setErrorMsg('Sin conexión con Firestore. Verifica tu internet e intenta nuevamente.');
        } else {
          setErrorMsg(
            err instanceof Error && err.message
              ? err.message
              : 'No se pudo verificar el PIN.'
          );
        }
        setTimeout(() => setPin(''), 240);
      } finally {
        setVerifying(false);
      }
    },
    [
      authorizedEmails,
      canValidateDirectly,
      e2eMode,
      firebaseUser,
      isOnline,
      onAuthenticated,
      permissions,
      rlScope,
      selectedEmployee,
      users,
      verifying,
    ]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (verifying || isLocked || pin.length >= 4) return;
      const next = pin + digit;
      setPin(next);
      setErrorMsg(null);
      if (next.length === 4) {
        void submitPin(next);
      }
    },
    [isLocked, pin, submitPin, verifying]
  );

  const handleBackspace = useCallback(() => {
    if (verifying || isLocked) return;
    setPin((prev) => prev.slice(0, -1));
    setErrorMsg(null);
  }, [isLocked, verifying]);

  const inputFocusedRef = useRef(false);
  const keyHandlersRef = useRef({ handleDigit, handleBackspace, verifying });
  keyHandlersRef.current = { handleDigit, handleBackspace, verifying };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (inputFocusedRef.current || keyHandlersRef.current.verifying) return;
      if (e.key >= '0' && e.key <= '9') {
        keyHandlersRef.current.handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        keyHandlersRef.current.handleBackspace();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div
      className="rounded-card bg-surface-bg/75 border border-separator p-4 space-y-4 text-left"
      data-testid="name-pin-signin-panel"
    >
      {/* Security & Connectivity Notices */}
      {!isOnline && !e2eMode && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3 rounded-inner bg-warning/12 border border-warning/35 text-xs text-warning leading-snug"
        >
          <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Sin conexión a internet. La validación de PIN requiere conexión activa con Firestore.</span>
        </div>
      )}

      {!hasFirestoreSession && !e2eMode && (
        <div
          role="note"
          className="flex items-start gap-2.5 p-3 rounded-inner bg-info/10 border border-info/30 text-xs text-label-secondary leading-relaxed"
        >
          <ShieldAlert className="w-4 h-4 text-info shrink-0 mt-0.5" />
          <div className="space-y-1.5">
            <p>
              Por seguridad de Firestore, las reglas exigen una sesión de Google autorizada en esta terminal para verificar PINs cifrados y sincronizar comandas.
            </p>
            {onRequireGoogleAuth && (
              <button
                type="button"
                onClick={onRequireGoogleAuth}
                className="text-accent-bright hover:underline font-semibold inline-flex items-center gap-1 min-h-[32px]"
              >
                <KeyRound className="w-3.5 h-3.5" /> Autorizar terminal con Google
              </button>
            )}
          </div>
        </div>
      )}

      {/* Accent-insensitive Employee Name Search & Picker */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="signin-employee-search"
            className="text-xs font-semibold text-label-primary"
          >
            Nombre del empleado
          </label>
          {hasFirestoreSession && (
            <button
              type="button"
              onClick={() => void handleRefreshDirectory()}
              disabled={refreshing}
              aria-label="Actualizar lista de empleados desde Firestore"
              className="min-h-[32px] px-2.5 rounded-inner bg-surface-elevated-2/80 hover:bg-surface-elevated-2 border border-separator text-xs font-medium text-accent-bright inline-flex items-center gap-1.5 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>
          )}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-label-tertiary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="signin-employee-search"
            type="text"
            autoComplete="off"
            value={nameQuery}
            onFocus={() => {
              inputFocusedRef.current = true;
            }}
            onBlur={() => {
              inputFocusedRef.current = false;
            }}
            onChange={(e) => {
              setNameQuery(e.target.value);
              setSelectedId('');
              setErrorMsg(null);
            }}
            placeholder="Busca tu nombre (sin importar acentos)..."
            className="w-full min-h-[44px] pl-9 pr-9 py-2 rounded-inner bg-surface-elevated border border-separator text-sm text-label-primary placeholder:text-label-tertiary focus:outline-none focus:border-accent"
          />
          {nameQuery && (
            <button
              type="button"
              aria-label="Limpiar búsqueda de nombre"
              onClick={() => {
                setNameQuery('');
                setSelectedId('');
                setErrorMsg(null);
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center text-label-tertiary hover:text-label-primary absolute right-1 top-1/2 -translate-y-1/2"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {canValidateDirectly && (
          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-0.5">
            {filteredUsers.length === 0 ? (
              <p className="py-3 text-center text-xs text-label-tertiary">
                No hay empleados que coincidan con &ldquo;{nameQuery}&rdquo;.
              </p>
            ) : (
              filteredUsers.map((emp) => {
                const isSelected = selectedEmployee?.id === emp.id;
                const empAccess = verifyRoleHasPosAccess(permissions, emp.role);
                return (
                  <button
                    key={emp.id}
                    type="button"
                    data-testid={`signin-emp-${emp.id}`}
                    onClick={() => {
                      setSelectedId(emp.id);
                      setNameQuery(emp.name);
                      setPin('');
                      setErrorMsg(null);
                    }}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-inner border text-left flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-success-surface/80 border-accent text-label-primary'
                        : !empAccess.allowed
                        ? 'bg-danger/8 border-danger/30 text-label-secondary'
                        : 'bg-surface-elevated/90 border-separator hover:border-separator-strong text-label-primary'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold truncate">{emp.name}</span>
                      <span className="block text-xs text-label-tertiary truncate">
                        {ROLE_LABELS[emp.role] || emp.role} · {emp.area || 'General'}
                      </span>
                    </span>
                    {!empAccess.allowed && (
                      <span className="text-caption font-semibold text-danger shrink-0">
                        Sin acceso-pos
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* 4-dot PIN display & status */}
      <div className="pt-1 flex flex-col items-center gap-2 text-center">
        <div className="flex items-center justify-center gap-4" aria-label={`PIN ingresado: ${pin.length} de 4 dígitos`}>
          {[0, 1, 2, 3].map((idx) => {
            const filled = idx < pin.length;
            return (
              <div
                key={idx}
                className={`w-3.5 h-3.5 rounded-full border transition-[transform,background-color,border-color] duration-150 ${
                  errorMsg || isLocked
                    ? 'border-danger bg-danger/35 scale-105'
                    : filled
                    ? 'border-accent-bright bg-accent-bright scale-110'
                    : 'border-separator-strong bg-transparent'
                }`}
              />
            );
          })}
        </div>
        {isLocked ? (
          <p className="text-xs font-semibold text-danger min-h-[18px] tabular-nums" role="alert">
            Bloqueado temporalmente · Espera {lockRemainingSec}s
          </p>
        ) : verifying ? (
          <p className="text-xs font-semibold text-accent-bright min-h-[18px]">
            Verificando PIN...
          </p>
        ) : errorMsg ? (
          <p
            data-testid="name-pin-error"
            role="alert"
            className="text-xs font-semibold text-danger min-h-[18px] flex items-start justify-center gap-1.5 leading-snug"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </p>
        ) : (
          <p className="text-xs text-label-tertiary min-h-[18px]">
            {selectedEmployee
              ? `Ingresa el PIN de 4 dígitos de ${selectedEmployee.name.split(' ')[0]}`
              : 'Ingresa tu PIN de 4 dígitos'}
          </p>
        )}
      </div>

      {/* Tactile 4-digit keypad (>= 44x44px hit targets) */}
      <div className="grid grid-cols-3 gap-2.5 justify-items-center max-w-[232px] mx-auto pt-1">
        {keys.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={verifying || isLocked}
            onClick={() => handleDigit(digit)}
            className="w-14 h-14 rounded-full bg-surface-elevated-2/90 hover:bg-surface-elevated-2 active:scale-95 disabled:opacity-40 border border-separator text-xl font-medium text-label-primary tabular-nums flex items-center justify-center transition-[background-color,transform] duration-150 touch-manipulation"
          >
            {digit}
          </button>
        ))}

        <button
          type="button"
          disabled={verifying || isLocked}
          onClick={() => {
            setPin('');
            setErrorMsg(null);
          }}
          className="w-14 h-14 rounded-full text-xs font-semibold text-label-secondary hover:text-label-primary active:scale-95 disabled:opacity-40 flex items-center justify-center transition-[color,transform] duration-150 touch-manipulation"
        >
          Limpiar
        </button>

        <button
          type="button"
          disabled={verifying || isLocked}
          onClick={() => handleDigit('0')}
          className="w-14 h-14 rounded-full bg-surface-elevated-2/90 hover:bg-surface-elevated-2 active:scale-95 disabled:opacity-40 border border-separator text-xl font-medium text-label-primary tabular-nums flex items-center justify-center transition-[background-color,transform] duration-150 touch-manipulation"
        >
          0
        </button>

        <button
          type="button"
          disabled={verifying || isLocked}
          onClick={handleBackspace}
          aria-label="Borrar último dígito"
          className="w-14 h-14 rounded-full text-label-secondary hover:text-label-primary active:scale-95 disabled:opacity-40 flex items-center justify-center transition-[color,transform] duration-150 touch-manipulation"
        >
          <Delete className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};
