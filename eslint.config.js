// ESLint, only for what oxlint can't do: Svelte's own rules, which read
// the template as well as the script (e.g. svelte/no-at-html-tags, the
// XSS check in AGENTS.md §3, and rules for runes and props).
// oxlint stays the main linter for TypeScript; eslint-plugin-oxlint turns
// off any ESLint rule oxlint already checks, so nothing is reported twice.
import oxlint from 'eslint-plugin-oxlint'
import svelte from 'eslint-plugin-svelte'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import ts from 'typescript-eslint'
import svelteConfig from './svelte.config.js'

export default defineConfig(
  { ignores: ['dist/', 'redirect/', 'node_modules/', '.wrangler/'] },
  ...svelte.configs.recommended,
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        // Some Svelte rules (like no-unused-props) need the types
        project: './tsconfig.app.json',
        extraFileExtensions: ['.svelte'],
        parser: ts.parser,
        svelteConfig,
      },
    },
  },
  ...oxlint.buildFromOxlintConfigFile('./.oxlintrc.json'),
)
