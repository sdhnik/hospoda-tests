// Сам механізм блокування: підсумок не можна отримати з чужого, старого, порожнього чи невдалого звіту,
// а робочі процеси не дають секретів чужому коду.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ROOT, publishedShas } from '../scripts/lib.mjs';
import { versions } from '../src/versions.js';

const A = 'a'.repeat(40); const B = 'b'.repeat(40);
const { known } = JSON.parse(readFileSync(join(ROOT, 'versions.json'), 'utf8'));
const good = { success: true, numTotalTests: 5, numPassedTests: 5, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0, testResults: [{ assertionResults: known.map((title) => ({ title, fullName: title, status: 'passed' })) }] };
const app = (sha) => ({ version: '1.0.0', sha, lock: 'c'.repeat(64), core: { version: '1.0.0', sha: B } });
const set = { komora: app(A), pich: app(B), bezmin: app(B) };
const OK = { 'versions.json': { candidate: { app: 'komora', sha: A }, now: set, prev: set, oldest: set }, 'tests.json': good, 'browser.json': { ...good, testResults: [] } };
function result(files, args = ['--app', 'komora', '--sha', A]) {
  const d = mkdtempSync(join(tmpdir(), 'gate-')); const output = join(d, 'output'); writeFileSync(output, '');
  for (const [n, x] of Object.entries(files)) if (x) writeFileSync(join(d, n), typeof x === 'string' ? x : JSON.stringify(x));
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/result.mjs'), '--dir', d, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, CI: '1', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(d, 'summary'), TESTS_SHA: B } });
  return { ok: r.status === 0, output: readFileSync(output, 'utf8'), summary: existsSync(join(d, 'summary')) ? readFileSync(join(d, 'summary'), 'utf8') : '', json: existsSync(join(d, 'result.json')) && JSON.parse(readFileSync(join(d, 'result.json'), 'utf8')) };
}

describe('підсумок', () => {
  it('успіх називає коміт, версії залежностей і коміт тестів', () => {
    const r = result(OK); expect(r.ok).toBe(true); expect(r.output).toBe(`sha=${A}\n`);
    expect(r.json).toMatchObject({ app: 'komora', sha: A, testsSha: B, now: { komora: { sha: A, lock: 'c'.repeat(64), core: { sha: B } } } });
  });
  it('невдача називає тести, що впали', () => {
    const r = result({ ...OK, 'tests.json': { ...good, success: false, numFailedTests: 1, testResults: [{ assertionResults: [{ status: 'failed', fullName: 'покупка губиться' }, { status: 'passed', fullName: 'усе добре' }] }] } });
    expect(r.ok).toBe(false); expect(r.output).toBe(''); expect(r.summary).toContain('покупка губиться'); expect(r.summary).not.toContain('усе добре');
  });
  it.each([
    ['інший коміт', OK, ['--app', 'komora', '--sha', B]],
    ['інший застосунок', OK, ['--app', 'pich', '--sha', A]],
    ['версій не підготовлено', { ...OK, 'versions.json': null }],
    ['звіту тестів немає', { ...OK, 'tests.json': null }],
    ['браузер не запускався', { ...OK, 'browser.json': null }],
    ['звіт обірвано', { ...OK, 'browser.json': '{"success":tr' }],
    ['один тест упав', { ...OK, 'tests.json': { ...good, success: false, numFailedTests: 1, numPassedTests: 4 } }],
    ['тести пропущено', { ...OK, 'tests.json': { ...good, numPendingTests: 2, numPassedTests: 3 } }],
    ['зник сценарій відомої проблеми', { ...OK, 'tests.json': { ...good, testResults: [{ assertionResults: good.testResults[0].assertionResults.slice(1) }] } }],
    ['жодного тесту', { ...OK, 'tests.json': { ...good, numTotalTests: 0, numPassedTests: 0 } }],
    ['робоча папка замість коміту', { ...OK, 'versions.json': { ...OK['versions.json'], candidate: { app: 'komora', sha: 'dir123' } } }, []],
  ])('%s — не успіх, коміту у виході немає', (_, files, args) => {
    const r = result(files, args); expect(r.ok).toBe(false); expect(r.output).toBe('');
  });
});

describe('підготовка версій', () => {
  const setup = (env, args) => spawnSync(process.execPath, [join(ROOT, 'scripts/setup.mjs'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
  // Лише помилки, які трапляються до будь-яких змін у .result.
  it.each([['короткий коміт', ['--app', 'komora', '--sha', 'abc1234']], ['гілка замість коміту', ['--app', 'komora', '--sha', 'main']], ['невідомий застосунок', ['--app', 'x', '--sha', A]], ['коміт не вказано', ['--app', 'komora']], ['команда в параметрі', ['--app', 'komora', '--sha', '$(id)']], ['робоча папка в CI', ['--app', 'komora', '--dir', '.']]])('%s — зупинка', (_, args) => {
    expect(setup({ CI: '1' }, args).status).toBe(1);
  });
  it('опублікованою вважається лише успішна публікація', () => {
    const states = { 3: 'failure', 2: 'success', 1: 'inactive' };
    expect(publishedShas([{ id: 3, sha: 'c'.repeat(40) }, { id: 2, sha: B }, { id: 1, sha: A }], (id) => [{ state: states[id] }])).toEqual([B, A]);
  });
});

const flows = (d) => readdirSync(d).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, readFileSync(join(d, f), 'utf8')]).map(([f, text]) => ({ f, text, y: parse(text) }));
const triggers = (y) => (typeof y.on === 'string' ? [y.on] : Array.isArray(y.on) ? y.on : Object.keys(y.on));
function safe(list) {
  for (const { f, text, y } of list) {
    expect(triggers(y), f).not.toContain('pull_request_target');
    expect(triggers(y), f).not.toContain('workflow_run');
    if (triggers(y).includes('pull_request')) {
      expect(text, f).not.toMatch(/secrets\./);
      for (const p of [y.permissions, ...Object.values(y.jobs).map((j) => j.permissions || {})]) expect(Object.values(p), f).not.toContain('write');
    }
    expect(text, f).not.toMatch(/continue-on-error/);
  }
}

describe('робочі процеси', () => {
  it('цей репозиторій: секретів немає, чужий pull request лише читає', () => {
    const own = flows(join(ROOT, '.github/workflows')); safe(own);
    for (const { f, text } of own) expect(text, f).not.toMatch(/secrets\.|secrets:/);
  });
  // Інакше GitHub відхиляє весь файл, і жоден реліз не почнеться: на рівні завдання контекстів кроку ще немає.
  it('env і if завдання не беруть job, steps, runner та env', () => {
    for (const { f, y } of flows(join(ROOT, '.github/workflows'))) for (const j of Object.values(y.jobs)) {
      expect(JSON.stringify([j.env || {}, j.if || '']), f).not.toMatch(/\$\{\{[^}]*\b(job|steps|runner|env)\./);
    }
  });
  const app = versions.candidate?.app;
  it.runIf(app)('кандидат: публікація лише після перевірки саме цього коміту', () => {
    const d = app === 'core' ? join(versions.now.komora.dir, 'node_modules/hospoda-core') : versions.now[app].dir;
    const list = flows(join(d, '.github/workflows')); safe(list);
    const pages = list.filter(({ text }) => /actions\/deploy-pages@/.test(text));
    expect(pages).toHaveLength(1);
    const { y } = pages[0]; const { build, family, deploy } = y.jobs;
    expect(family.uses).toMatch(/^sdhnik\/hospoda-tests\/\.github\/workflows\/family\.yml@[0-9a-f]{40}$/);
    expect(family.with).toEqual({ app, sha: '${{ github.sha }}' });
    expect(family.if).toBeUndefined(); expect(family.secrets).toBeUndefined();
    expect(deploy.needs).toEqual(['build', 'family']);
    expect(deploy.if).toBe("github.ref == 'refs/heads/main'");
    expect(deploy.steps[0]).toMatchObject({ env: { CHECKED: '${{ needs.family.outputs.sha }}', RESULT: '${{ needs.family.result }}' }, run: 'test "$RESULT" = success && test "$CHECKED" = "$GITHUB_SHA"' });
    // Збирається той самий коміт: checkout без ref.
    expect(build.steps[0].with?.ref).toBeUndefined();
  });
});
