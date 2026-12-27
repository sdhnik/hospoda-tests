#!/usr/bin/env node
// Чи справді перевірка зупиняє зламаний реліз. У тимчасовій папці бере добрі версії, ламає їх по одній і проганяє той
// самий шлях, що й реліз: setup → тести → підсумок → умова кроку публікації. Нікуди нічого не надсилає.
//   node scripts/sabotage.mjs --from ..     поруч лежать папки hospoda, komora, pich, bezmin (з незакоміченими правками)

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, run } from './lib.mjs';

const { values: o } = parseArgs({ options: { from: { type: 'string' } } });
if (!o.from) { console.error('Потрібно --from <папка з репозиторіями>'); process.exit(1); }
const REPOS = ['hospoda', 'komora', 'pich', 'bezmin'];

// [назва, репозиторій, застосунок, файл, було, стало, що має впасти]
const BROKEN = [
  ['Комора купує на 60 менше, ніж треба', 'komora', 'komora', 'src/core/planStock.js', 'u.amount - have', 'u.amount - have - 60', /шість тижнів/],
  ['Піч дозволяє страви минулого тижня', 'pich', 'pich', 'src/core/rotation.js', 'previousWeek: 1000', 'previousWeek: 0', /G1/],
  ['ядро не чистить чергу після відправки', 'hospoda', 'core', 'src/outbox.js', 'await clearOutbox(queue.map((o) => o.seq));', '', /./],
  ['публікація не чекає тестів', 'komora', 'komora', '.github/workflows/deploy.yml', 'needs: [build, family]', 'needs: build', /публікація лише після перевірки/],
];

const tmp = mkdtempSync(join(tmpdir(), 'sabotage-')); const repos = join(tmp, 'repos'); const tests = join(tmp, 'tests');
const git = (repo, ...a) => run('git', ['-C', join(repos, repo), '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...a]);
const skip = (p) => !/\/(node_modules|\.git|\.cache|\.result|dist|_site)(\/|$)/.test(p);
let bad = 0;
try {
  mkdirSync(repos);
  for (const r of REPOS) {
    const from = resolve(o.from, r);
    run('git', ['clone', '--quiet', from, join(repos, r)]);
    cpSync(from, join(repos, r), { recursive: true, filter: (p) => skip(p.slice(from.length)) });
    git(r, 'add', '-A'); git(r, 'commit', '--quiet', '--allow-empty', '-m', 'добра версія');
  }
  cpSync(ROOT, tests, { recursive: true, filter: (p) => skip(p.slice(ROOT.length)) });
  symlinkSync(join(ROOT, 'node_modules'), join(tests, 'node_modules'));
  if (existsSync(join(ROOT, '.cache/apps'))) cpSync(join(ROOT, '.cache/apps'), join(tests, '.cache/apps'), { recursive: true });

  /** Той самий шлях, що в family.yml і в кроці публікації. → { published, failed } */
  const release = (app, sha, browser) => {
    const output = join(tmp, 'output'); writeFileSync(output, '');
    const env = { ...process.env, CI: '1', REPOS_BASE: repos, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '' };
    const step = (cmd, args) => spawnSync(cmd, args, { cwd: tests, env, encoding: 'utf8', maxBuffer: 1e9 });
    let ok = step('node', ['scripts/setup.mjs', '--app', app, '--sha', sha, '--build']).status === 0;
    if (ok) ok = step('npm', ['test']).status === 0;
    if (ok && browser) ok = step('npm', ['run', 'browser']).status === 0;
    const r = step('node', ['scripts/result.mjs', '--app', app, '--sha', sha]);
    const checked = readFileSync(output, 'utf8').match(/^sha=(.*)$/m)?.[1] || '';
    const gate = spawnSync('bash', ['-c', 'test "$RESULT" = success && test "$CHECKED" = "$GITHUB_SHA"'], { env: { PATH: process.env.PATH, RESULT: ok && r.status === 0 ? 'success' : 'failure', CHECKED: checked, GITHUB_SHA: sha } });
    return { published: gate.status === 0, why: r.stderr.trim() };
  };
  const report = (good, text, why = '') => { if (!good) bad++; console.log(`${good ? '✓' : '✗'} ${text}${why ? `\n    ${why.split('\n').slice(0, 4).join('\n    ')}` : ''}`); };

  const fine = release('komora', git('komora', 'rev-parse', 'HEAD'), true);
  report(fine.published, 'добра Комора публікується', fine.why);
  for (const [title, repo, app, path, was, now, expected] of BROKEN) {
    const file = join(repos, repo, path); const text = readFileSync(file, 'utf8');
    if (!text.includes(was)) { report(false, `${title}: у ${path} немає «${was}», оновіть сценарій`); continue; }
    writeFileSync(file, text.replace(was, now)); git(repo, 'commit', '--quiet', '-am', 'зламана версія');
    const r = release(app, git(repo, 'rev-parse', 'HEAD'), false);
    report(!r.published && expected.test(r.why) && /tests: пройшло/.test(r.why), `${title}: публікацію зупинено`, r.why);
    git(repo, 'reset', '--quiet', '--hard', 'HEAD~1');
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
