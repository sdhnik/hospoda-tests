#!/usr/bin/env node
// Чи справді перевірка зупиняє зламаний реліз і чи лишається автоменю на справній версії. У тимчасовій папці бере добрі версії, ламає їх по одній і проганяє той
// самий шлях, що й реліз: setup → тести → підсумок → умова кроку публікації. Нікуди нічого не надсилає.
//   node scripts/sabotage.mjs --from ..     поруч лежать папки hospoda, komora, pich, bezmin (з незакоміченими правками)

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO, ROOT, atLeast, publishedShas, run } from './lib.mjs';

const { values: o } = parseArgs({ options: { from: { type: 'string' } } });
if (!o.from) { console.error('Потрібно --from <папка з репозиторіями>'); process.exit(1); }
const GATE = 'test "$RESULT" = success && test "$CHECKED" = "$GITHUB_SHA"'; // той самий крок є в deploy.yml, його наявність перевіряє gate.test.js
const REPOS = ['hospoda', 'komora', 'pich', 'bezmin'];

// [назва, репозиторій, застосунок, файл, було, стало, що має впасти]
const BROKEN = [
  ['Комора купує на 60 менше, ніж треба', 'komora', 'komora', 'src/core/planStock.js', 'u.amount - have', 'u.amount - have - 60', /шість тижнів/],
  ['Піч дозволяє страви минулого тижня', 'pich', 'pich', 'src/core/rotation.js', 'previousWeek: 1000', 'previousWeek: 0', /G1/],
  ['у Печі забуто імпорт', 'pich', 'pich', 'src/ui/App.jsx', "import { lastBought } from '../core/plan.js';", '', /неоголошених імен/],
  ['ядро не чистить чергу після відправки', 'hospoda', 'core', 'src/outbox.js', 'await clearOutbox(queue.map((o) => o.seq));', '', /./],
  ['публікація не чекає тестів', 'komora', 'komora', '.github/workflows/deploy.yml', 'needs: [build, family]', 'needs: build', /публікація лише після перевірки/],
];
// Захист даних при зміні акаунта й таблиці є від ядра 1.19.0 (PK-06.1): для старіших наборів ламати нічого.
const BROKEN_PK06 = [
  ['два акаунти Google в одній базі', 'hospoda', 'core', 'src/store.js', '(await readSpacesFrom(r.db)).active', "''", /акаунта|таблицю/],
  ['Безмін стирає історію за порожньою таблицею', 'bezmin', 'bezmin', 'src/data.js', 'throw new SheetEmpty();', ';', /спорожнили/],
  ['Комора не дописує каталог у нову таблицю', 'komora', 'komora', 'src/sync.js', 'if (linked) await enqueueAll();', '', /нову таблицю взяв один/],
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
  // Нове ядро ще без тега: застосунки, чий lock називає старішу версію, у тимчасових копіях беруть його з папки,
  // а версія в lock стає такою, як у package.json: у справжньому релізі обидві правки робляться після тега.
  const core = JSON.parse(readFileSync(join(repos, 'hospoda/package.json'), 'utf8')).version; const coreSha = git('hospoda', 'rev-parse', 'HEAD');
  const pk06 = atLeast(core, '1.19.0');
  for (const r of ['komora', 'pich', ...(pk06 ? ['bezmin'] : [])]) { // Безмін 0.4.2 лишається на ядрі 1.17.0
    const pkg = join(repos, r, 'package.json'); const lock = join(repos, r, 'package-lock.json');
    const l = JSON.parse(readFileSync(lock, 'utf8')); const dep = l.packages['node_modules/hospoda-core'];
    if (dep.version === core) continue;
    const url = `git+file://${join(repos, 'hospoda')}#${coreSha}`; const p = JSON.parse(readFileSync(pkg, 'utf8'));
    p.dependencies['hospoda-core'] = url; l.packages[''].dependencies['hospoda-core'] = url; l.version = p.version; l.packages[''].version = p.version; Object.assign(dep, { version: core, resolved: url }); delete dep.integrity;
    writeFileSync(pkg, JSON.stringify(p, null, 2)); writeFileSync(lock, JSON.stringify(l, null, 2)); git(r, 'commit', '--quiet', '-am', 'нове ядро');
  }
  cpSync(ROOT, tests, { recursive: true, filter: (p) => skip(p.slice(ROOT.length)) });
  symlinkSync(join(ROOT, 'node_modules'), join(tests, 'node_modules'));
  if (existsSync(join(ROOT, '.cache/apps'))) cpSync(join(ROOT, '.cache/apps'), join(tests, '.cache/apps'), { recursive: true });

  // Публікації, як їх бачить GitHub: опубліковані зараз, а далі те, що справді пропустив крок публікації.
  const gh = (path) => JSON.parse(run('gh', ['api', path]));
  const live = Object.fromEntries(['komora', 'pich', 'bezmin'].map((a) => [a, publishedShas(gh(`repos/${REPO[a]}/deployments?environment=github-pages&per_page=30`), (id) => gh(`repos/${REPO[a]}/deployments/${id}/statuses?per_page=1`))]));
  const pages = Object.fromEntries(Object.entries(live).map(([a, l]) => [a, l.map((sha) => ({ sha, state: 'success' }))]));
  const gate = (result, checked, sha) => spawnSync('bash', ['-c', GATE], { env: { PATH: process.env.PATH, RESULT: result, CHECKED: checked, GITHUB_SHA: sha } }).status === 0;
  /** Який коміт узяло б автоменю: справжній scripts/released.mjs Печі, лише відповіді GitHub підставні. */
  const autoMenuTakes = async () => {
    const { releasedSha } = await import(pathToFileURL(join(repos, 'pich/scripts/released.mjs')).href);
    return releasedSha(pages.pich.map((p, id) => ({ id, sha: p.sha })), (id) => [{ state: pages.pich[id].state }]);
  };
  /** Той самий шлях, що в family.yml і в кроці публікації. → { published, why } */
  const release = (app, sha, browser) => {
    const output = join(tmp, 'output'); writeFileSync(output, '');
    const list = join(tmp, 'published.json'); writeFileSync(list, JSON.stringify(Object.fromEntries(Object.entries(pages).map(([a, l]) => [a, l.filter((p) => p.state === 'success').map((p) => p.sha)]))));
    const env = { ...process.env, CI: '1', PUBLISHED_FILE: list, REPOS_BASE: repos, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '' };
    const step = (cmd, args) => spawnSync(cmd, args, { cwd: tests, env, encoding: 'utf8', maxBuffer: 1e9 });
    let ok = step('node', ['scripts/setup.mjs', '--app', app, '--sha', sha, '--build']).status === 0;
    if (ok) ok = step('npm', ['test']).status === 0;
    if (ok && browser) ok = step('npm', ['run', 'browser']).status === 0;
    const r = step('node', ['scripts/result.mjs', '--app', app, '--sha', sha]);
    const checked = readFileSync(output, 'utf8').match(/^sha=(.*)$/m)?.[1] || '';
    const published = gate(ok && r.status === 0 ? 'success' : 'failure', checked, sha);
    if (pages[app]) pages[app].unshift({ sha, state: published ? 'success' : 'failure' });
    return { published, checked, why: r.stderr.trim() };
  };
  const report = (good, text, why = '') => { if (!good) bad++; console.log(`${good ? '✓' : '✗'} ${text}${why ? `\n    ${why.split('\n').slice(0, 4).join('\n    ')}` : ''}`); };

  /** Власні тести репозиторію: у його CI вони йдуть перед публікацією, тож їхня помилка теж зупинила б реліз. */
  const own = (repo) => {
    const cwd = join(repos, repo); const env = { ...process.env, CI: '1' };
    const i = spawnSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd, env, encoding: 'utf8' });
    // Ядро вже встановлено; тестам показуємо адресу, яка буде в релізі (перевірка lock не приймає file://), потім повертаємо.
    for (const f of ['package.json', 'package-lock.json']) { const p = join(cwd, f); writeFileSync(p, readFileSync(p, 'utf8').replaceAll(`git+file://${join(repos, 'hospoda')}`, 'git+https://github.com/sdhnik/hospoda.git')); }
    const t = i.status === 0 ? spawnSync('npm', ['test'], { cwd, env, encoding: 'utf8', maxBuffer: 1e9 }) : i;
    git(repo, 'checkout', '--quiet', '--', 'package.json', 'package-lock.json');
    return { ok: t.status === 0, why: t.status === 0 ? '' : `${t.stdout}${t.stderr}`.split('\n').filter((l) => /FAIL|Error/.test(l)).join('\n') };
  };

  const good = Object.fromEntries(REPOS.map((r) => [r, git(r, 'rev-parse', 'HEAD')]));
  for (const [app, name, repo = app] of [['core', 'версія ядра', 'hospoda'], ['komora', 'Комора'], ['pich', 'Піч'], ['bezmin', 'Безмін']]) { // порядок релізів
    const mine = own(repo); report(mine.ok, `${name}: власні тести проходять`, mine.why);
    const fine = release(app, good[repo], true); report(fine.published, `справна ${name} публікується`, fine.why);
    report(!gate('success', fine.checked, 'f'.repeat(40)), `${name}: успіх цього коміту не пропускає інший, неперевірений`);
  }
  report(await autoMenuTakes() === good.pich, 'автоменю бере щойно опубліковану Піч');
  report(!['failure', 'cancelled', 'skipped', ''].some((r) => gate(r, '', good.komora)), 'тести недоступні, скасовані чи пропущені: публікації немає');
  for (const [title, repo, app, path, was, now, expected] of [...BROKEN, ...(pk06 ? BROKEN_PK06 : [])]) {
    const file = join(repos, repo, path); const text = readFileSync(file, 'utf8');
    if (!text.includes(was)) { report(false, `${title}: у ${path} немає «${was}», оновіть сценарій`); continue; }
    writeFileSync(file, text.replace(was, now)); git(repo, 'commit', '--quiet', '-am', 'зламана версія');
    const r = release(app, git(repo, 'rev-parse', 'HEAD'), false);
    report(!r.published && expected.test(r.why) && /tests: пройшло/.test(r.why), `${title}: публікацію зупинено`, r.why);
    git(repo, 'reset', '--quiet', '--hard', 'HEAD~1');
    if (app === 'pich') report(await autoMenuTakes() === good.pich, 'зламана Піч не потрапляє в автоменю, воно лишається на справній');
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
