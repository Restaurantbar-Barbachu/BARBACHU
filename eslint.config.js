import js from '@eslint/js';
import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: [
      'dist/**/*',
      'dist-server/**/*',
      'dev-dist/**/*',
      'node_modules/**/*',
      'public/**/*',
      'android/**/*',
      '.github/**/*',
      'functions/**/*',
      'e2e/**/*',
      'playwright-report/**/*',
      'test-results/**/*',
      '**/*.ts',
      '**/*.tsx',
    ],
  },
  js.configs.recommended,
  {
    files: ['api/**/*.js'],
    languageOptions: {
      globals: {
        process: 'readonly',
        URL: 'readonly',
      },
    },
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
