// Забутий імпорт збірка не помічає: екран падає лише тоді, коли людина дійде до цього рядка. Тому шукаємо в коді
// застосунків і ядра імена, яких ніде не оголошено.
import { ESLint } from 'eslint';
import globals from 'globals';
import { expect, it } from 'vitest';
import { APPS } from '../scripts/lib.mjs';
import { dir, versions } from '../src/versions.js';

const lint = new ESLint({
  cwd: '/', overrideConfigFile: true, allowInlineConfig: false, ignore: false,
  overrideConfig: [{
    files: ['**/*.{js,jsx}'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } }, globals: { ...globals.browser, ...globals.serviceworker, process: 'readonly', __APP_VERSION__: 'readonly' } }, // __APP_VERSION__ підставляє Vite
    rules: { 'no-undef': 'error' },
  }],
});

it.each([...APPS.map((a) => [a, dir(a)]), ['ядро', versions.coreRepo.dir]])('%s: у коді немає неоголошених імен', async (_, root) => {
  const files = await lint.lintFiles([`${root}/src/**/*.{js,jsx}`]);
  expect(files.length).toBeGreaterThan(5);
  expect(files.flatMap((f) => f.messages.map((m) => `${f.filePath.slice(root.length + 1)}:${m.line} ${m.message}`))).toEqual([]);
}, 60000);
