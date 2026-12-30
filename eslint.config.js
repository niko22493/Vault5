import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/**
 * El runtime de ps5-react (QuickJS) no ofrece estas APIs. En la preview web sí
 * existen, así que sin esta regla un uso accidental solo fallaría en la consola.
 */
const missingOnConsole = [
  'fetch',
  'AbortController',
  'URL',
  'URLSearchParams',
  'Proxy',
  'ArrayBuffer',
  'Uint8Array',
  'TextEncoder',
  'TextDecoder',
  'localStorage',
  'sessionStorage',
  'window',
  'document',
  'navigator',
  'crypto',
  'Intl',
].map((name) => ({ name, message: 'No existe en el runtime de ps5-react.' }));

export default tseslint.config(
  { ignores: ['**/dist/**', '**/dist-ps5/**', '**/node_modules/**', '.tools/**', 'vendor/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly', URL: 'readonly' },
    },
  },
  {
    files: ['apps/backend/panel/**/*.js'],
    languageOptions: {
      globals: {
        document: 'readonly',
        window: 'readonly',
        fetch: 'readonly',
        sessionStorage: 'readonly',
        navigator: 'readonly',
        FormData: 'readonly',
        URLSearchParams: 'readonly',
        TextDecoder: 'readonly',
        AbortController: 'readonly',
        setTimeout: 'readonly',
        confirm: 'readonly',
        Intl: 'readonly',
      },
    },
  },
  {
    files: ['apps/ps5-store/src/**/*.{ts,tsx}', 'packages/contracts/src/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'no-restricted-globals': ['error', ...missingOnConsole],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date']",
          message: 'ps5-react no tiene objetos Date; usa Date.now() o trata la fecha como texto.',
        },
        {
          selector: 'MemberExpression[property.name=/^toLocale/]',
          message: 'Intl no está verificado en ps5-react.',
        },
      ],
    },
  },
);
