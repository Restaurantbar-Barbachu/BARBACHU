import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BookOpen,
  CheckCircle2,
  Delete,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import type { PosUser, RolePermissions, UserRole } from '../../types';
import {
  fsFetchStaffUsersSnapshot,
  fsVerifyEmployeePinFromFirestore,
} from '../../lib/firestoreSync';
import { isTransientNetworkError } from '../../lib/offlineOrderQueue';
import {
  extractErrorMessage,
  isFirestorePermissionError,
} from '../../utils/firestoreRecovery';
import { sharedPinRateLimiter, verifyPinSecret } from '../../utils/pinSecurity';
import { verifyRoleHasPosAccess } from '../../utils/posAccessControl';
import { isE2eHarnessEnabled } from '../../utils/e2eHarness';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { BarbachuLogo } from '../common/BarbachuLogo';
import { GlassSurface } from '../ui';

export type PosViewRoute =
  | 'dashboard'
  | 'pos'
  | 'tables'
  | 'kitchen'
  | 'cash'
  | 'history'
  | 'inventory'
  | 'reports'
  | 'admin';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  caja: 'Caja y Cobros',
  mesero: 'Mesero / Piso',
  cocina: 'Cocina & Barra',
};

export function describeRoleCapabilities(
  role: UserRole,
  perms: RolePermissions
): string[] {
  if (role === 'admin') {
    return [
      'Acceso al Sistema POS (acceso-pos)',
      'Resumen y Reportes',
      'Comandero y Mesas',
      'KDS Cocina/Barra',
      'Caja y Cortes Z',
      'Historial de Pedidos',
      'Inventario',
      'Gestión de Empleados',
    ];
  }
  if (perms['acceso-pos'] === false) {
    return ['Sin permiso "acceso-pos" (acceso restringido al POS)'];
  }
  const caps: string[] = ['Acceso al Sistema POS (acceso-pos)'];
  if (perms.canTakeOrders) caps.push('Comandero y Mesas');
  if (perms.canAccessKds) caps.push('Cocina & Barra (KDS)');
  if (perms.canCollectPayment) caps.push('Cobros en Caja');
  if (perms.canTakeOrders || perms.canCollectPayment || perms.canViewReports) {
    caps.push('Historial de Pedidos');
  }
  if (perms.canCashShiftCut) caps.push('Arqueo y Corte Z');
  if (perms.canApplyDiscount) caps.push('Descuentos');
  if (perms.canViewReports) caps.push('Reportes de Venta');
  if (perms.canEditCatalog) caps.push('Catálogo e Inventario');
  return caps.length > 0 ? caps : ['Resumen Operativo'];
}

export function defaultViewForRole(
  role: UserRole,
  perms: RolePermissions
): PosViewRoute {
  if (role === 'admin') return 'dashboard';
  if (role === 'cocina') return 'kitchen';
  if (role === 'caja') return perms.canCollectPayment ? 'cash' : 'pos';
  if (role === 'mesero') return perms.canTakeOrders ? 'tables' : 'kitchen';
  return 'dashboard';
}

interface EmployeePinAuthPanelProps {
  users: PosUser[];
  activeUser: PosUser;
  permissions: Record<UserRole, RolePermissions>;
  firebaseUser: User | null;
  isFirebaseAdmin: boolean;
  authorizedEmails: string[];
  mode: 'gate' | 'switch' | 'unlock';
  onAuthenticated: (verifiedUser: PosUser) => void;
  onSyncUsers?: (freshUsers: PosUser[]) => void;
  onCancel?: () => void;
  onSwitchToMenu?: () => void;
  onSignOutGoogle?: () => void;
}

export const EmployeePinAuthPanel: React.FC<EmployeePinAuthPanelProps> = ({
  users,
  activeUser,
  permissions,
  firebaseUser,
  isFirebaseAdmin,
  authorizedEmails,
  mode,
  onAuthenticated,
  onSyncUsers,
  onCancel,
  onSwitchToMenu,
  onSignOutGoogle,
}) => {
  const [roleFilter, setRoleFilter] = useState<'todos' | UserRole>('todos');
  const [nameQuery, setNameQuery] = useState<string>('');
  const [selectedId, setSelectedId] = useState<string>(() => {
    const firebaseEmail = firebaseUser?.email?.trim().toLowerCase();
    const matchedByEmail = firebaseEmail
      ? (users || []).find((u) => u.email?.trim().toLowerCase() === firebaseEmail)
      : undefined;
    return matchedByEmail?.id || activeUser?.id || users[0]?.id || '';
  });
  const [pin, setPin] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lockRemainingSec, setLockRemainingSec] = useState<number>(0);

  useDialogA11y(true, mode === 'switch' ? onCancel : undefined);

  const filteredUsers = useMemo(() => {
    const list = users || [];
    const byRole = roleFilter === 'todos' ? list : list.filter((u) => u.role === roleFilter);
    const norm = nameQuery
      .trim()
      .toLocaleLowerCase('es-MX')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (!norm) return byRole;
    return byRole.filter((u) =>
      `${u.name} ${u.area || ''} ${ROLE_LABELS[u.role] || u.role}`
        .toLocaleLowerCase('es-MX')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .includes(norm)
    );
  }, [users, roleFilter, nameQuery]);

  const selectedEmployee = useMemo(() => {
    return (
      users.find((u) => u.id === selectedId) ||
      filteredUsers[0] ||
      users[0] ||
      activeUser
    );
  }, [users, filteredUsers, selectedId, activeUser]);

  const rlScope = useMemo(
    () => `gate:${selectedEmployee?.id || 'default'}`,
    [selectedEmployee?.id]
  );

  useEffect(() => {
    if (!users.length) return;
    const existsInUsers = Boolean(selectedId && users.some((u) => u.id === selectedId));
    if (!existsInUsers) {
      const firebaseEmail = firebaseUser?.email?.trim().toLowerCase();
      const matchedByEmail = firebaseEmail
        ? users.find((u) => u.email?.trim().toLowerCase() === firebaseEmail)
        : undefined;
      setSelectedId(matchedByEmail?.id || activeUser?.id || users[0].id);
    }
  }, [users, selectedId, activeUser?.id, firebaseUser?.email]);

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

  const selectedCapabilities = useMemo(() => {
    if (!selectedEmployee) return [];
    const rolePerms = permissions[selectedEmployee.role] || permissions.mesero;
    return describeRoleCapabilities(selectedEmployee.role, rolePerms);
  }, [selectedEmployee, permissions]);

  const selectedPosAccess = useMemo(() => {
    if (!selectedEmployee) return { allowed: true as const };
    return verifyRoleHasPosAccess(permissions, selectedEmployee.role);
  }, [permissions, selectedEmployee]);

  const handleRefreshFromFirestore = async () => {
    if (refreshing || !firebaseUser) return;
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const fresh = await fsFetchStaffUsersSnapshot(firebaseUser, isFirebaseAdmin);
      if (fresh.length > 0 && onSyncUsers) {
        onSyncUsers(fresh);
      } else if (fresh.length === 0) {
        setErrorMsg('No se encontraron perfiles de empleados en Firestore para esta cuenta.');
      }
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        setErrorMsg('Sin permisos en Firestore para consultar empleados (verifica acceso o reglas).');
      } else if (isTransientNetworkError(err)) {
        setErrorMsg('Sin conexión con Firestore. Revisa tu internet e intenta de nuevo.');
      } else {
        const detail = extractErrorMessage(err);
        setErrorMsg(
          detail
            ? `No se pudo actualizar la lista desde Firestore (${detail}).`
            : 'No se pudo actualizar la lista desde Firestore.'
        );
      }
    } finally {
      setRefreshing(false);
    }
  };

  const isLocked = lockRemainingSec > 0;

  const submitPinAttempt = useCallback(async (candidatePin: string) => {
    if (!selectedEmployee || verifying) return;
    const preCheck = sharedPinRateLimiter.check(rlScope);
    if (preCheck.blocked) {
      const sec = Math.ceil(preCheck.remainingMs / 1000);
      setLockRemainingSec(sec);
      setErrorMsg(`Demasiados intentos. Espera ${sec}s.`);
      setPin('');
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    try {
      let res: { ok: boolean; user?: PosUser; error?: string; errorCode?: string };
      if (!firebaseUser && isE2eHarnessEnabled()) {
        const valid = await verifyPinSecret(
          candidatePin,
          selectedEmployee.pinHash,
          selectedEmployee.pin
        );
        if (!valid) {
          res = {
            ok: false,
            errorCode: 'INVALID_PIN',
            error: 'PIN incorrecto. Verifica tus 4 dígitos.',
          };
        } else {
          const accessCheck = verifyRoleHasPosAccess(permissions, selectedEmployee.role);
          res = accessCheck.allowed
            ? {
                ok: true,
                user: { ...selectedEmployee, pin: '****' },
              }
            : {
                ok: false,
                errorCode: 'NO_POS_ACCESS',
                error: accessCheck.reason,
              };
        }
      } else if (firebaseUser) {
        res = await fsVerifyEmployeePinFromFirestore(
          selectedEmployee.id,
          candidatePin,
          firebaseUser,
          authorizedEmails,
          users
        );
      } else {
        res = {
          ok: false,
          errorCode: 'NETWORK',
          error: 'Se requiere sesión autenticada en Firestore para validar el PIN.',
        };
      }
      if (res.ok && res.user) {
        sharedPinRateLimiter.reset(rlScope);
        setLockRemainingSec(0);
        setPin('');
        setErrorMsg(null);
        onAuthenticated(res.user);
      } else if (res.errorCode === 'NO_POS_ACCESS') {
        setErrorMsg(
          res.error || 'Tu rol registrado en Firestore no tiene permisos de "acceso-pos".'
        );
        setTimeout(() => setPin(''), 260);
      } else {
        const nextStatus = sharedPinRateLimiter.recordFailure(rlScope);
        if (nextStatus.blocked) {
          const sec = Math.ceil(nextStatus.remainingMs / 1000);
          setLockRemainingSec(sec);
          setErrorMsg(`Demasiados intentos fallidos. Bloqueado por ${sec}s.`);
        } else {
          setErrorMsg(
            `${res.error || 'PIN incorrecto.'} (${nextStatus.attemptsLeft} intento${nextStatus.attemptsLeft === 1 ? '' : 's'} restante${nextStatus.attemptsLeft === 1 ? '' : 's'})`
          );
        }
        setTimeout(() => setPin(''), 260);
      }
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : 'Error al validar el PIN en Firestore.';
      setErrorMsg(detail);
      setTimeout(() => setPin(''), 260);
    } finally {
      setVerifying(false);
    }
  }, [authorizedEmails, firebaseUser, onAuthenticated, permissions, rlScope, selectedEmployee, users, verifying]);

  const handleDigit = useCallback((digit: string) => {
    if (verifying || isLocked || !selectedEmployee || pin.length >= 4) return;
    const nextPin = pin + digit;
    setPin(nextPin);
    setErrorMsg(null);
    if (nextPin.length === 4) {
      void submitPinAttempt(nextPin);
    }
  }, [isLocked, pin, selectedEmployee, submitPinAttempt, verifying]);

  const handleBackspace = useCallback(() => {
    if (verifying || isLocked) return;
    setPin((p) => p.slice(0, -1));
    setErrorMsg(null);
  }, [isLocked, verifying]);

  const keyHandlersRef = useRef({ handleDigit, handleBackspace, verifying });
  keyHandlersRef.current = { handleDigit, handleBackspace, verifying };

  const searchFocusedRef = useRef(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (searchFocusedRef.current) return;
      const { handleDigit: digitFn, handleBackspace: backFn, verifying: busy } = keyHandlersRef.current;
      if (busy) return;
      if (e.key >= '0' && e.key <= '9') {
        digitFn(e.key);
      } else if (e.key === 'Backspace') {
        backFn();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  const headerTitle =
    mode === 'unlock'
      ? 'Terminal Bloqueada'
      : mode === 'switch'
      ? 'Cambiar Empleado Activo'
      : 'Acceso de Empleados por PIN';

  const headerSubtitle =
    mode === 'unlock'
      ? 'Selecciona tu perfil e ingresa tu PIN personal para reanudar tus funciones.'
      : 'Selecciona tu perfil de Firestore e ingresa tu PIN de 4 dígitos para desbloquear tu área.';

  return (
    <div className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-3 sm:p-6 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="employee-pin-auth-title">
      <GlassSurface variant="overlay" className="w-full max-w-4xl p-5 sm:p-7 my-auto space-y-5">
        {/* Top bar */}
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-separator">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-inner bg-success-surface border border-accent/40 flex items-center justify-center shrink-0">
              {mode === 'unlock' ? (
                <Lock className="w-5 h-5 text-accent-bright" />
              ) : (
                <BarbachuLogo className="w-7 h-auto" />
              )}
            </div>
            <div>
              <h2 id="employee-pin-auth-title" className="font-serif font-bold text-xl sm:text-2xl text-label-primary tracking-[-0.02em] text-balance">
                {headerTitle}
              </h2>
              <p className="text-xs text-label-secondary mt-0.5">
                {headerSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRefreshFromFirestore()}
              disabled={refreshing}
              title="Sincronizar empleados desde Firestore"
              className="min-h-[44px] px-3 py-2 rounded-inner bg-surface-elevated-2/75 hover:bg-surface-elevated-2 border border-separator text-xs font-semibold text-label-primary inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
            {mode === 'switch' && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                aria-label="Cerrar"
                className="w-11 h-11 rounded-full bg-surface-elevated-2/75 hover:bg-surface-elevated-2 flex items-center justify-center text-label-secondary hover:text-label-primary transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left: Firestore Employee Directory */}
          <div className="lg:col-span-7 flex flex-col space-y-3">
            {/* Search by Name (accent-insensitive) */}
            <div className="relative">
              <Search className="w-4 h-4 text-label-tertiary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={nameQuery}
                onFocus={() => {
                  searchFocusedRef.current = true;
                }}
                onBlur={() => {
                  searchFocusedRef.current = false;
                }}
                onChange={(e) => setNameQuery(e.target.value)}
                aria-label="Buscar empleado por nombre"
                placeholder="Buscar por nombre o área..."
                className="w-full min-h-[44px] pl-9 pr-9 py-2 rounded-inner bg-surface-bg/70 border border-separator text-sm text-label-primary placeholder:text-label-tertiary focus:outline-none focus:border-accent"
              />
              {nameQuery && (
                <button
                  type="button"
                  aria-label="Limpiar búsqueda"
                  onClick={() => setNameQuery('')}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-label-tertiary hover:text-label-primary absolute right-1 top-1/2 -translate-y-1/2"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Role Filter Segmented Bar */}
            <div className="flex items-center gap-1.5 p-1 rounded-inner bg-surface-bg/70 border border-separator overflow-x-auto">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'admin', label: 'Admin' },
                  { id: 'caja', label: 'Caja' },
                  { id: 'mesero', label: 'Mesero' },
                  { id: 'cocina', label: 'Cocina' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRoleFilter(tab.id)}
                  className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-inner text-xs font-bold transition-[background-color,color] duration-150 whitespace-nowrap ${
                    roleFilter === tab.id
                      ? 'bg-accent text-label-inverse'
                      : 'text-label-secondary hover:text-label-primary'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Staff Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[300px] overflow-y-auto pr-1">
              {filteredUsers.length === 0 ? (
                <div className="sm:col-span-2 py-12 text-center text-xs text-label-secondary surface-card">
                  No hay empleados que coincidan con el filtro actual.
                </div>
              ) : (
                filteredUsers.map((emp) => {
                  const isSelected = selectedEmployee?.id === emp.id;
                  const empPosAccess = verifyRoleHasPosAccess(permissions, emp.role);
                  return (
                    <button
                      key={emp.id}
                      type="button"
                      data-testid={`pin-user-${emp.id}`}
                      disabled={verifying}
                      onClick={() => {
                        setSelectedId(emp.id);
                        setPin('');
                        setErrorMsg(null);
                      }}
                      className={`min-h-[68px] p-3.5 rounded-card border text-left flex items-center gap-3 transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] ${
                        isSelected
                          ? 'bg-success-surface/80 border-accent shadow-[0_8px_24px_rgba(0,0,0,0.35)]'
                          : !empPosAccess.allowed
                          ? 'bg-surface-elevated/60 border-danger/30 hover:bg-surface-elevated-2 opacity-80'
                          : 'bg-surface-elevated border-separator hover:bg-surface-elevated-2 hover:border-separator-strong'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-full font-bold text-xs flex items-center justify-center shrink-0 border ${
                          isSelected
                            ? 'bg-accent text-label-inverse border-accent-bright'
                            : 'bg-surface-elevated-2 text-accent-bright border-separator-strong'
                        }`}
                      >
                        {emp.avatar}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-label-primary truncate flex items-center justify-between gap-2">
                          <span className="truncate">{emp.name}</span>
                          {!empPosAccess.allowed ? (
                            <span className="px-1.5 py-0.5 rounded-md bg-danger/15 border border-danger/30 text-caption font-semibold text-danger shrink-0">
                              Sin acceso-pos
                            </span>
                          ) : (
                            isSelected && <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                          )}
                        </div>
                        <div className="text-xs text-label-tertiary truncate mt-0.5">
                          {ROLE_LABELS[emp.role] || emp.role} · {emp.area || 'General'}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Selected Employee Capabilities Preview */}
            {selectedEmployee && (
              <div className="p-3.5 rounded-inner bg-surface-bg/60 border border-separator space-y-1.5">
                <div className="text-xs font-semibold text-accent-bright flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5" />
                  Funciones Habilitadas para {selectedEmployee.name.split(' ')[0]}
                </div>
                <p className="text-xs text-label-secondary leading-relaxed">
                  {selectedCapabilities.join(' · ')}
                </p>
                {!selectedPosAccess.allowed && (
                  <p className="text-xs font-semibold text-danger pt-0.5">
                    Acceso POS bloqueado: el rol &ldquo;{ROLE_LABELS[selectedEmployee.role] || selectedEmployee.role}&rdquo; no tiene permiso &ldquo;acceso-pos&rdquo; en Firestore.
                  </p>
                )}
                {selectedEmployee.mustChangePin && (
                  <p className="text-xs font-semibold text-warning pt-0.5">
                    PIN inicial activo — deberás configurar un PIN personal al ingresar.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Right: iOS Tactile 4-Digit Keypad */}
          <div className="lg:col-span-5 p-5 rounded-card bg-surface-bg/60 border border-separator flex flex-col justify-between space-y-4 text-center">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent">
                <ShieldCheck className="w-3.5 h-3.5" />
                Validación Firestore
              </div>
              <div className="text-base font-bold text-label-primary truncate">
                {selectedEmployee ? selectedEmployee.name : 'Selecciona empleado'}
              </div>
              <div className="text-xs text-label-secondary">
                {selectedEmployee ? `${ROLE_LABELS[selectedEmployee.role]} · ${selectedEmployee.area}` : 'Sin perfil'}
              </div>
            </div>

            {/* 4-dot passcode indicator */}
            <div className="py-1 flex flex-col items-center gap-2">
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
                <p className="text-xs font-semibold text-danger min-h-[18px] tabular-nums">
                  Bloqueado temporalmente · Espera {lockRemainingSec}s
                </p>
              ) : verifying ? (
                <p className="text-xs font-semibold text-accent-bright min-h-[18px]">
                  Verificando PIN en Firestore...
                </p>
              ) : errorMsg ? (
                <p data-testid="pin-auth-error" className="text-xs font-semibold text-danger min-h-[18px]">
                  {errorMsg}
                </p>
              ) : (
                <p className="text-xs text-label-tertiary min-h-[18px]">
                  Ingresa tu PIN de 4 dígitos
                </p>
              )}
            </div>

            {/* Numeric keypad */}
            <div className="grid grid-cols-3 gap-2.5 justify-items-center max-w-[232px] mx-auto">
              {keys.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  disabled={verifying || isLocked || !selectedEmployee}
                  onClick={() => handleDigit(digit)}
                  className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-surface-elevated-2/90 hover:bg-surface-elevated-2 active:scale-95 disabled:opacity-40 border border-separator text-xl sm:text-2xl font-medium text-label-primary tabular-nums flex items-center justify-center transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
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
                className="w-14 h-14 sm:w-16 sm:h-16 rounded-full text-xs font-semibold text-label-secondary hover:text-label-primary active:scale-95 disabled:opacity-40 flex items-center justify-center transition-[color,transform] duration-150"
              >
                Limpiar
              </button>

              <button
                type="button"
                disabled={verifying || isLocked || !selectedEmployee}
                onClick={() => handleDigit('0')}
                className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-surface-elevated-2/90 hover:bg-surface-elevated-2 active:scale-95 disabled:opacity-40 border border-separator text-xl sm:text-2xl font-medium text-label-primary tabular-nums flex items-center justify-center transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
              >
                0
              </button>

              <button
                type="button"
                disabled={verifying || isLocked}
                onClick={handleBackspace}
                aria-label="Borrar dígito"
                className="w-14 h-14 sm:w-16 sm:h-16 rounded-full text-label-secondary hover:text-label-primary active:scale-95 disabled:opacity-40 flex items-center justify-center transition-[color,transform] duration-150"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Footer links for terminal management */}
        {(onSwitchToMenu || onSignOutGoogle) && (
          <div className="pt-3 border-t border-separator flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-label-secondary truncate">
              Terminal enlazada:{' '}
              <strong className="text-label-primary">{firebaseUser?.email || 'Modo E2E Local'}</strong>
            </span>
            <div className="flex items-center gap-2">
              {onSwitchToMenu && (
                <button
                  type="button"
                  onClick={onSwitchToMenu}
                  className="min-h-[44px] px-3.5 py-1.5 rounded-inner bg-surface-elevated-2/75 hover:bg-surface-elevated-2 border border-separator text-accent-bright font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <BookOpen className="w-3.5 h-3.5" /> Menú Público
                </button>
              )}
              {onSignOutGoogle && (
                <button
                  type="button"
                  onClick={onSignOutGoogle}
                  className="min-h-[44px] px-3.5 py-1.5 rounded-inner bg-danger/10 hover:bg-danger/20 border border-danger/30 text-danger font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" /> Cerrar Terminal
                </button>
              )}
            </div>
          </div>
        )}
      </GlassSurface>
    </div>
  );
};
