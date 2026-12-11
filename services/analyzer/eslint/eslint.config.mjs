// Bundled config for analyzing PRs: ESLint recommended rules only.
// Repository configs are never loaded (they are executable JS; see docs/DECISIONS.md D11).
import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    files: ['**/*.{js,jsx,mjs,cjs}'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node, ...globals.es2021 },
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
];
