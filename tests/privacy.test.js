// Перевірка перед надсиланням ловить справжні дані. Список тут вигаданий: справжній лежить у приватному місці й у репозиторій не потрапляє.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROOT } from '../scripts/lib.mjs';
import { check, matcher } from '../scripts/push-check.mjs';

const LIST = {
  groups: [
    { name: 'ваги', kind: 'number', values: ['317', '2417', '71.3'] },
    { name: 'дати', kind: 'text', values: ['2031-05-17'] },
    { name: 'набори', kind: 'set', values: [['150', '400', '250'], ['350', '1.5']] },
    { name: 'назви', kind: 'text', values: ['Вигадана паста «Зорі»', '4899999000017'] },
  ],
  allow: [{ file: 'a.js', value: '317', why: 'приклад дозволеного збігу' }, { file: 'b.js', value: '317' }],
};
const groups = (text) => matcher(LIST)(text).map((f) => f.name);

describe('приватність: що вважаємо витоком', () => {
  it.each([
    ['число в тесті', 'expect(stock).toBe(317);', 'ваги'], ['з одиницею', "'317 г'", 'ваги'], ['злито з одиницею', '317г, 317ml', 'ваги'], ['з пробілом у тисячах', 'лишилось 2 417 г', 'ваги'],
    ['дріб із комою', 'вага 71,3 кг', 'ваги'], ['дріб із крапкою', 'kg: 71.30', 'ваги'], ['коментар', '// удома справді 317', 'ваги'], ['назва тесту', "it('розморозили 317 і ще трохи')", 'ваги'],
    ['дата', "exp: '2031-05-17T10:00'", 'дати'], ['контейнери', '[150, 400, 250]', 'набори'], ['контейнери в іншому порядку', 'q: 250 }, { q: 150 }, { q: 400', 'набори'], ['вага і штуки', '350 г, 1,5 шт', 'набори'],
    ['назва іншим регістром', 'вигадана паста «зорі»', 'назви'], ['штрихкод', 'code=4899999000017', 'назви'],
  ])('%s', (_, text, name) => { expect(groups(text)).toContain(name); });
  it.each([
    ['частина більшого числа', '1317, 3170, 13.317, 317.5'], ['частина слова чи хеша', 'a317 e317f_317 #317'], ['штрихкод усередині довшого', '48999990000170'],
    ['самі лише круглі числа набору', '150 тут, а 400 далеко'.padEnd(20) + ' '.repeat(60) + '250'], ['частина дати', '2031-05-18'],
  ])('не витік: %s', (_, text) => { expect(groups(text)).toEqual([]); });
  it('дозволений збіг діє лише у своєму файлі й лише з поясненням', () => {
    expect(['a.js', 'b.js', 'c.js'].map((f) => check(LIST, [['x', f, '317']]).length)).toEqual([0, 1, 1]);
  });
});

describe('приватність: надсилання через git', () => {
  let tmp; let repo; let env;
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', stdio: 'pipe' });
  const commit = (file, text, message = 'зміна') => { writeFileSync(join(repo, file), text); git('add', '-A'); git('commit', '-qm', message); };
  const push = (...a) => { const r = spawnSync('git', ['-C', repo, 'push', '-q', 'origin', ...(a.length ? a : ['HEAD:main'])], { env, encoding: 'utf8' }); return { ok: r.status === 0, text: r.stderr }; };
  const there = () => execFileSync('git', ['-C', join(tmp, 'there.git'), 'for-each-ref', '--format=%(refname:short)'], { encoding: 'utf8' }).trim();
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'privacy-')); repo = join(tmp, 'here'); mkdirSync(repo); execFileSync('git', ['init', '-q', '--bare', join(tmp, 'there.git')]);
    git('init', '-q', '-b', 'main'); git('remote', 'add', 'origin', join(tmp, 'there.git'));
    for (const d of ['.githooks', 'scripts']) cpSync(join(ROOT, d), join(repo, d), { recursive: true });
    chmodSync(join(repo, '.githooks/pre-push'), 0o755); git('config', 'core.hooksPath', '.githooks');
    writeFileSync(join(tmp, 'list.json'), JSON.stringify(LIST)); env = { ...process.env, HOSPODA_PRIVATE: join(tmp, 'list.json') };
    commit('README.md', 'початок');
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it('чисте надсилається', () => { expect(push()).toMatchObject({ ok: true }); expect(there()).toBe('main'); });
  it('витік у файлі: не надіслано, місце названо, саме значення сховано', () => {
    commit('x.test.js', '// один\nconst q = 2417;\n'); const r = push();
    expect(r.ok).toBe(false); expect(r.text).toMatch(/x\.test\.js:2: ваги/); expect(r.text).not.toContain('2417'); expect(there()).toBe('');
  });
  it('витік у старішому коміті, який наступний уже прибрав: теж не надіслано', () => {
    push(); commit('x.js', 'q = 317'); commit('x.js', 'q = 300'); expect(push().ok).toBe(false);
  });
  it('витік у повідомленні коміту, у назві файла й у назві гілки', () => {
    push(); commit('x.js', '1', 'лишилось 317 г'); expect(push().text).toMatch(/повідомлення коміту:\d+: ваги/); git('reset', '-q', '--hard', 'HEAD~1');
    commit('вага-2031-05-17.md', '1'); expect(push().text).toMatch(/назва файла:1: дати/); git('reset', '-q', '--hard', 'HEAD~1');
    git('branch', 'термін/2031-05-17'); expect(push('термін/2031-05-17').text).toMatch(/назва гілки:1: дати/);
  });
  it('немає списку, він зіпсований чи з порожньою групою: не надіслано', () => {
    const list = join(tmp, 'list.json');
    env.HOSPODA_PRIVATE = join(tmp, 'немає.json'); expect(push().ok).toBe(false); env.HOSPODA_PRIVATE = list;
    writeFileSync(list, '{'); expect(push().ok).toBe(false);
    writeFileSync(list, JSON.stringify({ groups: [{ name: 'ваги', kind: 'number', values: [] }] })); expect(push().ok).toBe(false);
    delete env.HOSPODA_PRIVATE; expect(push().text).toMatch(/немає приватного списку/); expect(there()).toBe('');
  });
  it('пошта, ключ і токен зупиняють і без списку значень', () => {
    commit('x.js', ['ghp_', 'a'.repeat(30)].join('')); expect(push().text).toMatch(/x\.js:1: токен/);
  });
});
