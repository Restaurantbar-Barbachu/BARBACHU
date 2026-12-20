import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCompleteFirebaseConfig,
  isOfflineFirestoreProbeError,
  normalizeFirebaseConfigSources,
} from './firebaseConfig';

test('normalizeFirebaseConfigSources trims env values and prefers env over local config', () => {
  const resolved = normalizeFirebaseConfigSources({
    envApiKey: '  key-123 \n',
    envAuthDomain: ' barbachu.firebaseapp.com ',
    envProjectId: ' barbachu-prod ',
    envAppId: ' 1:123:web:abc ',
    envDatabaseId: ' ai-studio-barbachu-d5d9c18a-3e30-4f57-83ae-eb37592edf0c ',
    localApiKey: 'local-key',
    localDatabaseId: 'local-db',
  });

  assert.equal(resolved.apiKey, 'key-123');
  assert.equal(resolved.authDomain, 'barbachu.firebaseapp.com');
  assert.equal(resolved.projectId, 'barbachu-prod');
  assert.equal(resolved.appId, '1:123:web:abc');
  assert.equal(
    resolved.firestoreDatabaseId,
    'ai-studio-barbachu-d5d9c18a-3e30-4f57-83ae-eb37592edf0c'
  );
  assert.equal(isCompleteFirebaseConfig(resolved), true);
});

test('normalizeFirebaseConfigSources falls back to local config when env values are blank whitespace', () => {
  const resolved = normalizeFirebaseConfigSources({
    envApiKey: '   ',
    envAuthDomain: '',
    envProjectId: '',
    envAppId: '',
    envDatabaseId: '  ',
    localApiKey: 'local-key',
    localAuthDomain: 'friendly-object-glvvl.firebaseapp.com',
    localProjectId: 'friendly-object-glvvl',
    localAppId: '1:811308969119:web:9273bce96e94935f4686aa',
    localDatabaseId: 'ai-studio-barbachu-d5d9c18a-3e30-4f57-83ae-eb37592edf0c',
  });

  assert.equal(resolved.apiKey, 'local-key');
  assert.equal(
    resolved.firestoreDatabaseId,
    'ai-studio-barbachu-d5d9c18a-3e30-4f57-83ae-eb37592edf0c'
  );
  assert.equal(isCompleteFirebaseConfig(resolved), true);
});

test('isCompleteFirebaseConfig rejects unconfigured placeholder values', () => {
  assert.equal(
    isCompleteFirebaseConfig({
      apiKey: 'unconfigured-firebase-placeholder',
      authDomain: 'unconfigured.invalid',
      projectId: 'barbachu-unconfigured',
      appId: '1:000000000000:web:unconfigured',
    }),
    false
  );
});

test('isOfflineFirestoreProbeError detects offline and unavailable Firestore probe failures', () => {
  assert.equal(
    isOfflineFirestoreProbeError(new Error('Failed to get document because the client is offline.')),
    true
  );
  assert.equal(
    isOfflineFirestoreProbeError(
      new Error("Could not reach Cloud Firestore backend. Backend didn't respond within 10 seconds.")
    ),
    true
  );
  assert.equal(isOfflineFirestoreProbeError({ code: 'deadline-exceeded', message: 'Timed out' }), true);
  assert.equal(isOfflineFirestoreProbeError({ code: 'unavailable', message: 'Network unavailable' }), true);
  assert.equal(isOfflineFirestoreProbeError({ code: 'permission-denied', message: 'Missing permissions' }), false);
});
