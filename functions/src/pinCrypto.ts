import { pbkdf2Sync, timingSafeEqual } from 'node:crypto';

const PBKDF2_PREFIX = 'pbkdf2_sha256';
const PIN_REGEX = /^\d{4}$/;
const DEFAULT_MAX_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 30_000;

export function isValidFourDigitPin(pin: unknown): boolean {
  return typeof pin === 'string' && PIN_REGEX.test(pin.trim());
}

export function isWeakDefaultPin(pin: unknown): boolean {
  return typeof pin === 'string' && pin.trim() === '0000';
}

export function verifyPbkdf2Sha256Pin(enteredPin: string, storedPinHash?: string | null): boolean {
  const cleanPin = String(enteredPin || '').trim();
  if (!isValidFourDigitPin(cleanPin)) return false;

  const cleanHash = String(storedPinHash || '').trim();
  if (!cleanHash.startsWith(`${PBKDF2_PREFIX}$`)) return false;

  const parts = cleanHash.split('$');
  if (parts.length !== 4) return false;

  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHex = parts[3];

  if (
    !Number.isInteger(iterations) ||
    iterations < 1000 ||
    iterations > 500_000 ||
    !/^[0-9a-fA-F]+$/.test(saltHex) ||
    saltHex.length % 2 !== 0 ||
    !/^[0-9a-fA-F]+$/.test(expectedHex) ||
    expectedHex.length % 2 !== 0
  ) {
    return false;
  }

  const saltBuf = Buffer.from(saltHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derivedBuf = pbkdf2Sync(cleanPin, saltBuf, iterations, expectedBuf.length, 'sha256');
  if (derivedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(derivedBuf, expectedBuf);
}

export interface ServerPinAttemptRecord {
  failures: number;
  lockoutLevel: number;
  lockedUntilMs: number;
}

export interface ServerPinLockStatus {
  blocked: boolean;
  remainingMs: number;
  failures: number;
  attemptsLeft: number;
}

export function evaluateServerPinLockout(
  record: Partial<ServerPinAttemptRecord> | undefined,
  nowMs: number = Date.now()
): ServerPinLockStatus {
  const failures = Number(record?.failures) || 0;
  const lockedUntilMs = Number(record?.lockedUntilMs) || 0;
  if (lockedUntilMs > nowMs) {
    return {
      blocked: true,
      remainingMs: lockedUntilMs - nowMs,
      failures,
      attemptsLeft: 0,
    };
  }
  const effectiveFailures = lockedUntilMs > 0 && lockedUntilMs <= nowMs ? 0 : failures;
  return {
    blocked: false,
    remainingMs: 0,
    failures: effectiveFailures,
    attemptsLeft: Math.max(0, DEFAULT_MAX_ATTEMPTS - effectiveFailures),
  };
}

export function nextServerPinFailureState(
  record: Partial<ServerPinAttemptRecord> | undefined,
  nowMs: number = Date.now()
): { nextRecord: ServerPinAttemptRecord; status: ServerPinLockStatus } {
  const prevFailures = Number(record?.failures) || 0;
  const prevLevel = Number(record?.lockoutLevel) || 0;
  const prevLockedUntil = Number(record?.lockedUntilMs) || 0;

  if (prevLockedUntil > nowMs) {
    return {
      nextRecord: {
        failures: prevFailures,
        lockoutLevel: prevLevel,
        lockedUntilMs: prevLockedUntil,
      },
      status: evaluateServerPinLockout(record, nowMs),
    };
  }

  const baseFailures = prevLockedUntil > 0 && prevLockedUntil <= nowMs ? 0 : prevFailures;
  const nextFailures = baseFailures + 1;

  if (nextFailures >= DEFAULT_MAX_ATTEMPTS) {
    const nextLevel = prevLevel + 1;
    const multiplier = Math.min(4, 2 ** (nextLevel - 1));
    const lockoutMs = BASE_LOCKOUT_MS * multiplier;
    const nextRecord: ServerPinAttemptRecord = {
      failures: nextFailures,
      lockoutLevel: nextLevel,
      lockedUntilMs: nowMs + lockoutMs,
    };
    return {
      nextRecord,
      status: {
        blocked: true,
        remainingMs: lockoutMs,
        failures: nextFailures,
        attemptsLeft: 0,
      },
    };
  }

  const nextRecord: ServerPinAttemptRecord = {
    failures: nextFailures,
    lockoutLevel: prevLevel,
    lockedUntilMs: 0,
  };
  return {
    nextRecord,
    status: {
      blocked: false,
      remainingMs: 0,
      failures: nextFailures,
      attemptsLeft: Math.max(0, DEFAULT_MAX_ATTEMPTS - nextFailures),
    },
  };
}
