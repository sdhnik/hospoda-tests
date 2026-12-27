#!/usr/bin/env node
// Готує версії застосунків, які перевіряємо:
//   now    — кандидат + опубліковані версії решти;
//   prev   — попередня версія кожного (для кандидата — та, що зараз опублікована);
//   oldest — найстаріша підтримувана (versions.json);
//   first  — проміжний випуск, до якого має бути можливе повернення (versions.json, first; null — такого немає).
//
//   node scripts/setup.mjs --app komora --sha <40 знаків>   кандидат — коміт (так працює CI)
//   node scripts/setup.mjs --app core --dir ../hospoda      кандидат — робоча папка (лише локально)
//   node scripts/setup.mjs                                  лише опубліковані версії
//
// Будь-яка помилка тут зупиняє перевірку. «Не вдалося підготувати» — це не «перевірено».

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { APPS, REPO, ROOT, SHA, publishedShas, run } from './lib.mjs';

const { values: o } = parseArgs({ options: { app: { type: 'string' }, sha: { type: 'string' }, dir: { type: 'string' }, build: { type: 'boolean' } } });
const fail = (text) => { console.error(`Не підготовлено: ${text}`); process.exit(1); };
if (o.app && !REPO[o.app]) fail(`невідомий застосунок «${o.app}»`);
if (o.app && !o.sha === !o.dir) fail('для кандидата потрібен або --sha, або --dir');
if (o.sha && !SHA.test(o.sha)) fail('--sha має бути повним комітом із 40 знаків');
if (o.dir && process.env.CI) fail('--dir лише для локальної роботи: у CI перевіряється коміт');

const base = process.env.REPOS_BASE || 'https://github.com/sdhnik';
const CACHE = join(ROOT, '.cache');
rmSync(join(ROOT, '.result'), { recursive: true, force: true }); // старий результат не має пережити нову перевірку
mkdirSync(join(ROOT, '.result'), { recursive: true });

const gitDir = (app) => {
  const dir = join(CACHE, 'git', app);
  if (!existsSync(dir)) run('git', ['clone', '--quiet', '--bare', `${base}/${REPO[app].split('/')[1]}`, dir]);
  return dir;
};
const has = (app, sha) => { try { run('git', ['-C', gitDir(app), 'cat-file', '-e', `${sha}^{commit}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const fetchSha = (app, sha) => { if (!has(app, sha)) run('git', ['-C', gitDir(app), 'fetch', '--quiet', 'origin', sha]); };
const versionAt = (app, sha) => JSON.parse(run('git', ['-C', gitDir(app), 'show', `${sha}:package.json`])).version;

/** Застосунок цієї версії з його власними залежностями з package-lock. */
function install(app, sha, core) {
  const name = `${app}-${sha.slice(0, 12)}${core ? `-core-${core.key}` : ''}`;
  const dir = join(CACHE, 'apps', name);
  if (existsSync(dir)) return dir;
  const tmp = `${dir}.tmp`;
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  if (o.dir && app === o.app && sha.startsWith('dir')) {
    cpSync(resolve(o.dir), tmp, { recursive: true, filter: (p) => !/\/(node_modules|\.git|dist|_site)(\/|$)/.test(p) });
  } else {
    fetchSha(app, sha);
    run('git', ['-C', gitDir(app), 'archive', '--format=tar', '-o', `${tmp}.tar`, sha]);
    run('tar', ['-xf', `${tmp}.tar`, '-C', tmp]); rmSync(`${tmp}.tar`);
  }
  run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: tmp });
  if (core) {
    const to = join(tmp, 'node_modules', 'hospoda-core');
    rmSync(to, { recursive: true, force: true });
    cpSync(core.dir, to, { recursive: true, filter: (p) => !/\/(node_modules|\.git|_site)(\/|$)/.test(p) });
  }
  renameSync(tmp, dir);
  return dir;
}

/** Відбиток робочої папки: коміт, правки й нові файли. Починається з «dir», тож за коміт його не прийняти. */
function dirKey(d) {
  const git = (...a) => run('git', ['-C', d, ...a]);
  const h = createHash('sha256').update(git('rev-parse', 'HEAD')).update(git('diff', 'HEAD'));
  for (const f of git('ls-files', '-o', '--exclude-standard', '-z').split('\0').filter(Boolean)) h.update(f).update(readFileSync(join(d, f)));
  return `dir${h.digest('hex').slice(0, 12)}`;
}

function describe(app, sha, core) {
  const dir = install(app, sha, core);
  const lockText = readFileSync(join(dir, 'package-lock.json'));
  const coreAt = JSON.parse(lockText).packages['node_modules/hospoda-core'].resolved.split('#')[1];
  const pkg = (p) => JSON.parse(readFileSync(join(dir, p), 'utf8')).version;
  return {
    version: pkg('package.json'), sha, dir,
    lock: createHash('sha256').update(lockText).digest('hex'),
    core: { version: pkg('node_modules/hospoda-core/package.json'), sha: core?.sha || coreAt },
  };
}

function published(app) {
  if (process.env.PUBLISHED_FILE) return JSON.parse(readFileSync(process.env.PUBLISHED_FILE, 'utf8'))[app];
  const api = (path) => JSON.parse(run('gh', ['api', `repos/${REPO[app]}/${path}`]));
  return publishedShas(api('deployments?environment=github-pages&per_page=30'), (id) => api(`deployments/${id}/statuses?per_page=1`));
}

const { oldest, first } = JSON.parse(readFileSync(join(ROOT, 'versions.json'), 'utf8'));
const candidateSha = o.app && (o.sha || dirKey(resolve(o.dir)));
let core = null;
function unpackCore(sha) {
  fetchSha('core', sha);
  const dir = join(CACHE, 'core', sha);
  if (!existsSync(dir)) { mkdirSync(dir, { recursive: true }); run('git', ['-C', gitDir('core'), 'archive', '-o', `${dir}.tar`, sha]); run('tar', ['-xf', `${dir}.tar`, '-C', dir]); }
  return dir;
}
if (o.app === 'core') {
  let dir = o.dir && resolve(o.dir);
  if (!dir) {
    dir = unpackCore(o.sha);
  }
  core = { dir, sha: candidateSha, key: candidateSha.slice(0, 15) };
}

/** Репозиторій ядра (сторінки входу, тести): кандидат або те, що зараз опубліковано. */
function coreRepo() {
  if (core) return { sha: core.sha, dir: core.dir };
  const api = (path) => JSON.parse(run('gh', ['api', `repos/${REPO.core}/${path}`]));
  const [sha] = publishedShas(api('deployments?environment=github-pages&per_page=10'), (id) => api(`deployments/${id}/statuses?per_page=1`));
  if (!sha) fail('не знайдено жодної успішної публікації ядра');
  return { sha, dir: unpackCore(sha) };
}

const out = { candidate: o.app ? { app: o.app, sha: candidateSha } : null, now: {}, prev: {}, oldest: {}, coreRepo: coreRepo() };
for (const app of APPS) {
  const shas = published(app);
  if (!shas?.length) fail(`не знайдено жодної успішної публікації ${app}`);
  const isCandidate = o.app === app;
  out.now[app] = describe(app, isCandidate ? candidateSha : shas[0], core);
  // Попередня: опублікована версія, від якої переходять на now; якщо now уже опубліковано — остання з іншим номером.
  const older = shas.filter((s) => s !== out.now[app].sha);
  const live = isCandidate && shas[0] !== candidateSha;
  for (const s of older) fetchSha(app, s);
  const prev = live || core ? shas[0] : older.find((s) => versionAt(app, s) !== out.now[app].version) || oldest[app];
  out.prev[app] = describe(app, prev);
  out.oldest[app] = describe(app, oldest[app]);
  if (first) (out.first ||= {})[app] = describe(app, first[app]);
}
const build = (app, { dir }) => { if (!existsSync(join(dir, 'dist', 'index.html'))) run('npm', ['run', 'build', '--silent'], { cwd: dir, env: { ...process.env, BASE_PATH: `/${app}/` } }); };
const distHash = ({ dir }) => {
  const h = createHash('sha256'); const root = join(dir, 'dist');
  for (const f of readdirSync(root, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => join(x.parentPath, x.name)).sort()) h.update(relative(root, f)).update(readFileSync(f));
  return h.digest('hex');
};
if (o.build) for (const app of APPS) {
  build(app, out.now[app]); build(app, out.prev[app]);
  // Коміт змінив лише .github чи тести: сторінка та сама, оновлення перевірити нема на чому. Беремо старшу версію.
  if (distHash(out.now[app]) !== distHash(out.prev[app])) continue;
  const older = published(app).find((s) => { fetchSha(app, s); return versionAt(app, s) !== out.now[app].version; }) || oldest[app];
  out.prev[app] = describe(app, older); build(app, out.prev[app]);
  if (distHash(out.now[app]) === distHash(out.prev[app])) fail(`${app}: немає старшої версії, що відрізняється від кандидата`);
}
writeFileSync(join(ROOT, '.result', 'versions.json'), JSON.stringify(out, null, 1));
for (const set of ['now', 'prev', 'oldest', ...(out.first ? ['first'] : [])]) console.log(`${set.padEnd(6)}`, APPS.map((a) => `${a} ${out[set][a].version} (${out[set][a].sha.slice(0, 7)}, ядро ${out[set][a].core.version})`).join(' · '));
