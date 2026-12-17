// Stub vacío del modo pruebas/diseño para builds que NO son demo.
//
// vite.config.ts aliasa `demoSeed` y `DemoBanner` a este archivo cuando el
// modo no es `demo`, así la semilla ficticia y el banner ni siquiera se
// emiten en el bundle de producción. Estas funciones nunca se llaman en
// producción (IS_DEMO_MODE es false); existen solo para satisfacer imports.
import type { FullPosState, UserRole } from '../types';

export const DEMO_STATE_STORAGE_KEY = '';
export const DEMO_ROLE_STORAGE_KEY = '';
export const DEMO_ROLES: UserRole[] = [];

export function loadDemoRole(): UserRole {
  return 'admin';
}

export function saveDemoRole(_role: UserRole): void {
  // Sin efecto fuera del build demo.
}

export function createDemoPosState(_role: UserRole = 'admin'): FullPosState {
  throw new Error('Modo prueba no disponible en este build.');
}

export function loadDemoPosState(_role: UserRole = 'admin'): FullPosState {
  throw new Error('Modo prueba no disponible en este build.');
}

export function persistDemoPosState(_state: FullPosState): void {
  // Sin efecto fuera del build demo.
}

export function resetDemoPosState(_role: UserRole = 'admin'): FullPosState {
  throw new Error('Modo prueba no disponible en este build.');
}

export const DemoBanner = (): null => null;
export default DemoBanner;
