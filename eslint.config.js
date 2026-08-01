import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import globals from 'globals'
import prettierConfig from 'eslint-config-prettier'

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettierConfig,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    files: ['site/**/*.ts'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    ignores: [
      'build/',
      'dist/',
      'dist-site/',
      'node_modules/',
      // generated + vendored site assets (npm run prepare:site)
      'site/public/',
      'test-results/',
      'playwright-report/',
      '**/*.timestamp-*',
    ],
  },
)
