#!/usr/bin/env node
// Чи справді перевірка зупиняє зламаний реліз і чи лишається автоменю на справній версії. У тимчасовій папці бере добрі версії, ламає їх по одній і проганяє той
// самий шлях, що й реліз: setup → тести → підсумок → умова кроку публікації. Нікуди нічого не надсилає.
//   node scripts/sabotage.mjs --from <етап 1> --from <етап 2> …
// Кожен етап — папка з тими з репозиторіїв hospoda, komora, pich, bezmin, які в ньому виходять (з незакоміченими правками). Етапи йдуть по черзі:
// справні версії попереднього для наступного вже опубліковані. Перший починає з версій, опублікованих зараз.
//   --work <папка>  де тримати копії й стан: перерваний прогін продовжить з першого незавершеного кроку
//   --all-broken    на кожному етапі всі поломки, а не лише нові (в останньому етапі всі в будь-якому разі)

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO, ROOT, atLeast, publishedShas, run } from './lib.mjs';

const { values: o } = parseArgs({ options: { from: { type: 'string', multiple: true }, work: { type: 'string' }, 'all-broken': { type: 'boolean' } } });
if (!o.from?.length) { console.error('Потрібно --from <папка етапу>, можна кілька'); process.exit(1); }
const GATE = 'test "$RESULT" = success && test "$CHECKED" = "$GITHUB_SHA"'; // той самий крок є в deploy.yml, його наявність перевіряє gate.test.js
const REPOS = ['hospoda', 'komora', 'pich', 'bezmin'];

// [назва, репозиторій, застосунок, файл, було, стало, що має впасти, від якої версії цього репозиторію є що ламати]
const BROKEN = [
  ['Комора купує на 60 менше, ніж треба', 'komora', 'komora', 'src/core/planStock.js', 'u.amount - have', 'u.amount - have - 60', /шість тижнів/, '0.41.0'],
  ['Піч дозволяє страви минулого тижня', 'pich', 'pich', 'src/core/rotation.js', 'previousWeek: 1000', 'previousWeek: 0', /G1/, '0.28.0'],
  ['у Печі забуто імпорт', 'pich', 'pich', 'src/ui/App.jsx', "import { lastBought } from '../core/plan.js';", '', /неоголошених імен/, '0.28.0'],
  ['ядро не чистить чергу після відправки', 'hospoda', 'core', 'src/outbox.js', /await clearOutbox\((queue|own)\.map\(\(o\) => o\.seq\)\);/, '', /./, '1.18.0'],
  ['публікація не чекає тестів', 'komora', 'komora', '.github/workflows/deploy.yml', 'needs: [build, family]', 'needs: build', /публікація лише після перевірки/, '0.41.0'],
  // Захист даних при зміні акаунта й таблиці
  ['два акаунти Google в одній базі', 'hospoda', 'core', 'src/store.js', '(await readSpacesFrom(r.db)).active', "''", /акаунта|таблицю/, '1.19.0'],
  ['Безмін стирає історію за порожньою таблицею', 'bezmin', 'bezmin', 'src/data.js', 'throw new SheetEmpty();', ';', /спорожнили/, '0.5.0'],
  ['Комора не дописує каталог у нову таблицю', 'komora', 'komora', 'src/sync.js', 'if (linked) await enqueueAll();', '', /нову таблицю взяв один/, '0.42.0'],
  // Точний облік
  ['підрахунок не знає, які записи вже врахував', 'hospoda', 'core', 'src/ledger.js', 'known = new Set((Array.isArray(m.data.seen) ? m.data.seen : []).map(String));', 'known = new Set();', /годинник планшета/, '1.23.0'],
  ['Комора губить точні числа дорогою в таблицю', 'komora', 'komora', 'src/sync.js', "{ ...o.data, by: 'komora' }", "{ ...o.data, data: '', by: 'komora' }", /після зважування вдома/, '0.46.0'],
  ['Піч списує штуки грамами', 'pich', 'pich', 'src/core/session.js', 'const n = usedPieces(x, product, d.portion);', 'const n = null;', /лише в штуках/, '0.33.0'],
  ['точний облік увімкнено, а старі застосунки пишуть далі', 'hospoda', 'core', 'src/index.js', 'await api.setMinWriter(id, EXACT_VERSION);', '', /Увімкнути точний облік/, '1.23.0'],
  ['страва бере не той контейнер морозилки', 'hospoda', 'core', 'src/ledger.js', 'return best ? best.set : byAge;', 'return byAge;', /контейнер має власну вагу/, '1.23.0'],
];

const tmp = o.work ? resolve(o.work) : mkdtempSync(join(tmpdir(), 'sabotage-')); const repos = join(tmp, 'repos'); const tests = join(tmp, 'tests');
const git = (repo, ...a) => run('git', ['-C', join(repos, repo), '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...a]);
const skip = (p) => !/\/(node_modules|\.git|\.cache|\.result|dist|_site)(\/|$)/.test(p);
const json = (p) => JSON.parse(readFileSync(p, 'utf8')); const version = (r) => json(join(repos, r, 'package.json')).version;
const STATE = join(tmp, 'state.json');
const state = existsSync(STATE) ? json(STATE) : { done: {}, pages: null }; // done: крок → рядки звіту; pages: публікації, як їх бачить GitHub
const save = () => writeFileSync(STATE, JSON.stringify(state));
let bad = 0;

/** Робочі папки етапу стають новими комітами в копіях репозиторіїв. */
function takeStage(from) {
  const here = REPOS.filter((r) => existsSync(join(from, r)));
  for (const r of here) {
    git(r, 'rm', '-r', '--quiet', '.');
    cpSync(join(from, r), join(repos, r), { recursive: true, filter: (p) => skip(p.slice(join(from, r).length)) });
    git(r, 'add', '-A'); git(r, 'commit', '--quiet', '--allow-empty', '-m', 'добра версія');
  }
  // Нове ядро ще без тега: застосунки етапу в тимчасових копіях беруть його з папки, а версія в lock стає такою, як у package.json:
  // у справжньому релізі обидві правки робляться після тега. Без нового ядра в етапі застосунок лишається на тому, яке називає його lock.
  if (!here.includes('hospoda')) return here;
  const core = version('hospoda'); const url = `git+file://${join(repos, 'hospoda')}#${git('hospoda', 'rev-parse', 'HEAD')}`;
  for (const r of here.filter((x) => x !== 'hospoda')) {
    const pkg = join(repos, r, 'package.json'); const lock = join(repos, r, 'package-lock.json');
    const l = json(lock); const p = json(pkg); const dep = l.packages['node_modules/hospoda-core'];
    p.dependencies['hospoda-core'] = url; l.packages[''].dependencies['hospoda-core'] = url; l.version = p.version; l.packages[''].version = p.version; Object.assign(dep, { version: core, resolved: url }); delete dep.integrity;
    writeFileSync(pkg, JSON.stringify(p, null, 2)); writeFileSync(lock, JSON.stringify(l, null, 2)); git(r, 'commit', '--quiet', '-am', 'нове ядро');
  }
  return here;
}

try {
  if (!existsSync(repos)) { mkdirSync(repos, { recursive: true }); for (const r of REPOS) run('git', ['clone', '--quiet', `https://github.com/sdhnik/${r}`, join(repos, r)]); }
  rmSync(tests, { recursive: true, force: true });
  cpSync(ROOT, tests, { recursive: true, filter: (p) => skip(p.slice(ROOT.length)) });
  symlinkSync(join(ROOT, 'node_modules'), join(tests, 'node_modules'));
  if (existsSync(join(ROOT, '.cache/apps'))) cpSync(join(ROOT, '.cache/apps'), join(tests, '.cache/apps'), { recursive: true });

  // Публікації, як їх бачить GitHub: опубліковані зараз, а далі те, що справді пропустив крок публікації.
  const gh = (path) => JSON.parse(run('gh', ['api', path]));
  const live = () => Object.fromEntries(['core', 'komora', 'pich', 'bezmin'].map((a) => [a, publishedShas(gh(`repos/${REPO[a]}/deployments?environment=github-pages&per_page=30`), (id) => gh(`repos/${REPO[a]}/deployments/${id}/statuses?per_page=1`))]));
  const pages = state.pages ||= Object.fromEntries(Object.entries(live()).map(([a, l]) => [a, l.map((sha) => ({ sha, state: 'success' }))]));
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
    pages[app].unshift({ sha, state: published ? 'success' : 'failure' });
    const n = (k) => { try { return json(join(tests, '.result', `${k}.json`)).numPassedTests; } catch { return 0; } };
    return { published, checked, why: r.stderr.trim(), passed: `${n('tests')} тестів${browser ? `, ${n('browser')} у браузері` : ''}` };
  };
  let lines = [];
  const report = (good, text, why = '') => { if (!good) bad++; lines.push([good, text]); console.log(`${good ? '✓' : '✗'} ${text}${why ? `\n    ${why.split('\n').slice(0, 4).join('\n    ')}` : ''}`); };

  /** Власні тести репозиторію: у його CI вони йдуть перед публікацією, тож їхня помилка теж зупинила б реліз. */
  const own = (repo) => {
    const cwd = join(repos, repo); const env = { ...process.env, CI: '1' };
    const i = spawnSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd, env, encoding: 'utf8' });
    // Ядро вже встановлено; тестам показуємо адресу, яка буде в релізі (перевірка lock не приймає file://), потім повертаємо.
    for (const f of ['package.json', 'package-lock.json']) { const p = join(cwd, f); writeFileSync(p, readFileSync(p, 'utf8').replaceAll(`git+file://${join(repos, 'hospoda')}`, 'git+https://github.com/sdhnik/hospoda.git')); }
    const t = i.status === 0 ? spawnSync('npm', ['test'], { cwd, env, encoding: 'utf8', maxBuffer: 1e9 }) : i;
    git(repo, 'checkout', '--quiet', '--', 'package.json', 'package-lock.json');
    return { ok: t.status === 0, passed: t.stdout?.match(/Tests\s+(.*)/)?.[1] || '', why: t.status === 0 ? '' : `${t.stdout}${t.stderr}`.split('\n').filter((l) => /FAIL|Error/.test(l)).join('\n') };
  };

  /** Крок із назвою виконується один раз: перерваний прогін його не повторює, лише нагадує підсумок. Невдалий крок повторюється. */
  const once = async (key, title, fn) => {
    if (state.done[key]) { console.log(`= ${title}: зроблено раніше`); return; }
    lines = []; const before = bad; await fn();
    if (bad === before) { state.done[key] = lines; }
    save();
  };
  for (const [i, dir] of o.from.entries()) {
    const from = resolve(dir); const name = basename(from); const last = i === o.from.length - 1;
    console.log(`\n== ${name}`);
    if (!last && state.done[`${basename(resolve(o.from[i + 1]))}/узято`]) { console.log('= пройдено раніше'); continue; }
    if (!state.done[`${name}/узято`]) { state.done[`${name}/узято`] = takeStage(from); state.good = Object.fromEntries(REPOS.map((r) => [r, git(r, 'rev-parse', 'HEAD')])); save(); }
    const here = state.done[`${name}/узято`]; const good = state.good;
    for (const r of REPOS) git(r, 'reset', '--quiet', '--hard', good[r]); // після перерви могла лишитися зламана версія
    for (const [app, title, repo = app] of [['core', 'версія ядра', 'hospoda'], ['komora', 'Комора'], ['pich', 'Піч'], ['bezmin', 'Безмін']]) { // порядок релізів
      if (!here.includes(repo)) continue;
      await once(`${name}/${app}`, `${title} ${version(repo)}`, async () => {
        const mine = own(repo); report(mine.ok, `${title} ${version(repo)}: власні тести, ${mine.passed}`, mine.why);
        const fine = release(app, good[repo], true); report(fine.published, `справна ${title} ${version(repo)} публікується: ${fine.passed}`, fine.why);
        report(!gate('success', fine.checked, 'f'.repeat(40)), `${title}: успіх цього коміту не пропускає інший, неперевірений`);
        if (app === 'pich') report(await autoMenuTakes() === good.pich, 'автоменю бере щойно опубліковану Піч');
      });
    }
    report(!['failure', 'cancelled', 'skipped', ''].some((r) => gate(r, '', good.komora)), 'тести недоступні, скасовані чи пропущені: публікації немає');
    for (const [title, repo, app, path, was, now, expected, since] of BROKEN) {
      const key = `зламано/${title}`;
      if (!here.includes(repo) || !atLeast(version(repo), since) || (state.done[key] && !last && !o['all-broken'])) continue;
      await once(last || o['all-broken'] ? `${name}/${key}` : key, title, async () => {
        const file = join(repos, repo, path); const text = readFileSync(file, 'utf8');
        if (text.replace(was, '') === text) { report(false, `${title}: у ${path} немає «${was}», оновіть сценарій`); return; }
        writeFileSync(file, text.replace(was, () => now)); git(repo, 'commit', '--quiet', '-am', 'зламана версія');
        const r = release(app, git(repo, 'rev-parse', 'HEAD'), false);
        report(!r.published && expected.test(r.why) && /tests: пройшло/.test(r.why), `${title}: публікацію зупинено`, r.why);
        git(repo, 'reset', '--quiet', '--hard', 'HEAD~1');
        if (app === 'pich') report(await autoMenuTakes() === good.pich, 'зламана Піч не потрапляє в автоменю, воно лишається на справній');
      });
    }
  }
} finally { if (!o.work) rmSync(tmp, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
