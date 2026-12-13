import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getActiveOrderDraftState,
  setActiveOrderDraftState,
  shouldDeferSwReload,
} from './swUpdate';

test('shouldDeferSwReload defers when cart, unsaved changes, or offline queue are active', () => {
  assert.equal(
    shouldDeferSwReload({ hasActiveCart: false, hasUnsavedChanges: false, queuedOpsCount: 0 }),
    false
  );
  assert.equal(
    shouldDeferSwReload({ hasActiveCart: true, hasUnsavedChanges: false, queuedOpsCount: 0 }),
    true
  );
  assert.equal(
    shouldDeferSwReload({ hasActiveCart: false, hasUnsavedChanges: true, queuedOpsCount: 0 }),
    true
  );
  assert.equal(
    shouldDeferSwReload({ hasActiveCart: false, hasUnsavedChanges: false, queuedOpsCount: 2 }),
    true
  );
});

test('setActiveOrderDraftState merges partial state cleanly', () => {
  setActiveOrderDraftState({ hasActiveCart: false, hasUnsavedChanges: false, queuedOpsCount: 0 });
  const next = setActiveOrderDraftState({ hasActiveCart: true });
  assert.deepEqual(next, {
    hasActiveCart: true,
    hasUnsavedChanges: false,
    queuedOpsCount: 0,
  });
  assert.deepEqual(getActiveOrderDraftState(), next);
  setActiveOrderDraftState({ hasActiveCart: false, hasUnsavedChanges: false, queuedOpsCount: 0 });
});
