import React, { useState } from 'react';
import {
  DEMO_ROLES,
  DEMO_STATE_STORAGE_KEY,
  loadDemoRole,
  saveDemoRole,
} from '../data/demoSeed';
import type { UserRole } from '../types';

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  caja: 'Caja',
  mesero: 'Mesero',
  cocina: 'Cocina',
};

// Banner fijo de la versión de pruebas/diseño. Solo se carga en el build
// demo (import dinámico bajo IS_DEMO_MODE en App.tsx); el build de
// producción no contiene este componente ni su texto.
export const DemoBanner: React.FC = () => {
  const [role, setRole] = useState<UserRole>(() => loadDemoRole());

  const handleRoleChange = (next: UserRole) => {
    setRole(next);
    saveDemoRole(next);
    // Recargar para que el POS arranque con el usuario ficticio del rol.
    window.location.reload();
  };

  const handleReset = () => {
    try {
      window.localStorage.removeItem(DEMO_STATE_STORAGE_KEY);
    } catch {
      // Ignorar: la recarga regenera la semilla en memoria.
    }
    window.location.reload();
  };

  return (
    <div
      role="status"
      className="sticky top-0 z-[120] w-full bg-[#d4af37] text-[#0a0a0b] px-3 py-1.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-bold uppercase tracking-wider"
    >
      <span>MODO PRUEBA — datos ficticios · sin cuenta · no es producción</span>
      <label className="flex items-center gap-1 normal-case tracking-normal">
        Rol:
        <select
          value={role}
          onChange={(e) => handleRoleChange(e.target.value as UserRole)}
          className="bg-[#0a0a0b] text-[#e8d090] rounded-md px-1.5 py-0.5 text-[11px] font-bold"
          aria-label="Rol ficticio para probar vistas y permisos"
        >
          {DEMO_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={handleReset}
        className="underline underline-offset-2 normal-case tracking-normal"
      >
        Reiniciar datos de prueba
      </button>
    </div>
  );
};

export default DemoBanner;
