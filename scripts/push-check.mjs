#!/usr/bin/env node
// Остання перевірка перед надсиланням у публічний репозиторій. Шукає справжні дані в усьому, що стане публічним: у змінених файлах КОЖНОГО нового коміту
// (і тих, які пізніший коміт виправляє), у назвах файлів і гілок та в повідомленнях комітів. Коментарі, документація й назви тестів — це теж рядки файлів.
//
// Справжніх значень тут немає й бути не може. Їхній список лежить у приватному місці, шлях дає HOSPODA_PRIVATE або `git config hospoda.private`.
// Немає списку — немає надсилання: «не змогли перевірити» не означає «чисто». У CI цей скрипт не працює, бо GitHub справжніх даних не бачить.
//
//   node scripts/push-check.mjs --all                 усі гілки й теги з усією історією
//   node scripts/push-check.mjs --range <старе>..<нове>
//   node scripts/push-check.mjs --repo ../komora …    інший репозиторій
//   node scripts/push-check.mjs --files <папка>       файли без git: журнали, звіти
// Як перевірка перед push: .githooks/pre-push (вмикається під час npm ci).
//
// Формат списку: { "groups": [{ "name": "ваги", "kind": "number" | "text" | "set", "values": […] }], "allow": [{ "file", "value", "why" }] }
//   number  число будь-де в рядку: 2417, 2 417, «2417 г»; 7.3 і 7,3 — те саме
//   text    дослівний збіг без урахування регістру
//   set     кілька чисел поруч у будь-якому порядку: кожне окремо звичайне, разом — упізнаване

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { RULES } from './privacy.mjs';

const BINARY = /\.(webp|png|jpe?g|gif|ico|woff2?|ttf|zip|xlsx|pdf)$/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NEAR = 24; // найбільше знаків між сусідніми числами набору

const numberSource = (n) => {
  const [whole, part] = String(n).split('.');
  const grouped = whole.length > 3 ? whole.replace(/\B(?=(\d{3})+$)/g, "[\\s_'\u00a0\u202f]?") : whole;
  return grouped + (part ? `[.,]${part}0*` : '(?:[.,]0+)?');
};
const START = '(?<![\\d\\p{L}#_-]|\\d[.,])'; const END = '(?![\\d_]|[.,]\\d|-\\d)';

// Значення має бути цілим: слово не всередині слова, число не всередині числа. У «<дата>T10:00» дата є.
const edge = (char) => (/\d/.test(char) ? '\\d' : /\p{L}/u.test(char) ? '[\\p{L}\\d]' : '[^\\s\\S]');

/** Перевірка тексту за списком. → [{ line, name, value }] */
export function matcher({ groups }) {
  const rules = RULES.map(([name, re]) => ({ name, re }));
  for (const { name, kind, values } of groups) {
    if (kind === 'number') { rules.push({ name, re: new RegExp(`${START}(?:${values.map(numberSource).join('|')})${END}`, 'gu') }); }
    else if (kind === 'text') {
      const by = Map.groupBy(values, (v) => `(?<!${edge(v[0])})(?:|)(?!${edge(v.at(-1))})`); // межі спільні для багатьох значень: одна перевірка замість тисяч
      for (const [frame, list] of by) rules.push({ name, re: new RegExp(frame.replace('|', () => list.map(esc).join('|')), 'giu') });
    }
    else if (kind === 'set') for (const set of values) rules.push({ name, set: set.map((n) => new RegExp(START + numberSource(n) + END, 'gu')) });
    else throw new Error(`невідомий вид «${kind}» у групі «${name}»`);
  }
  return (text) => {
    const found = []; const line = (at) => text.slice(0, at).split('\n').length;
    for (const { name, re, set } of rules) {
      if (re) { for (const m of text.matchAll(re)) found.push({ line: line(m.index), name, value: m[0] }); continue; }
      // Набір: беремо кожну появу першого числа й дивимося, чи решта є поруч.
      const at = set.map((r) => [...text.matchAll(r)].map((m) => [m.index, m.index + m[0].length]));
      if (at.some((l) => !l.length)) continue;
      for (const first of at[0]) {
        const span = [...first]; const left = new Set(at.keys()); left.delete(0);
        for (let grew = true; grew && left.size;) {
          grew = false;
          for (const i of left) {
            const near = at[i].find(([a, b]) => (a >= span[1] && a - span[1] <= NEAR) || (b <= span[0] && span[0] - b <= NEAR));
            if (near) { span[0] = Math.min(span[0], near[0]); span[1] = Math.max(span[1], near[1]); left.delete(i); grew = true; break; }
          }
        }
        if (!left.size) found.push({ line: line(span[0]), name, value: text.slice(...span) });
      }
    }
    return found;
  };
}

const mask = (v) => (v.length < 5 ? '•'.repeat(v.length) : `${v.slice(0, 2)}${'•'.repeat(Math.min(v.length - 2, 8))}`);

/** Усе, що стане публічним разом із комітами: [де, файл, текст]. Однаковий вміст файла не повторюється. */
export function* published(repo, revs) {
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1e9 });
  const seen = new Set();
  for (const c of git('rev-list', '--reverse', ...revs).split('\n').filter(Boolean)) {
    yield [c.slice(0, 7), 'повідомлення коміту', git('show', '-s', '--format=%an <%ae>%n%cn <%ce>%n%B', c)];
    // -m: зміни відносно кожного з батьків; --root: перший коміт цілком
    for (const row of git('diff-tree', '-r', '-m', '--root', '--no-commit-id', '-z', '--raw', '--no-renames', '--abbrev=40', c).split('\0:').map((x) => x.replace(/^:/, '').replace(/\0$/, '')).filter(Boolean)) {
      const [head, file] = row.split('\0'); const [, mode, , blob, status] = head.split(' ');
      if (status === 'D' || mode === '160000' || seen.has(`${blob} ${file}`)) continue;
      seen.add(`${blob} ${file}`);
      yield [c.slice(0, 7), 'назва файла', file];
      if (!BINARY.test(file) && !file.endsWith('package-lock.json')) yield [c.slice(0, 7), file, git('cat-file', 'blob', blob)];
    }
  }
}

export function check(list, texts) {
  const find = matcher(list); const allowed = (file, value) => (list.allow || []).some((a) => a.why && a.file === file && a.value === value);
  const out = [];
  for (const [where, file, text] of texts) for (const f of find(text)) if (!allowed(file, f.value)) out.push({ where, file, ...f });
  return out;
}

function main() {
  const { values: o } = parseArgs({ options: { all: { type: 'boolean' }, range: { type: 'string' }, repo: { type: 'string', default: '.' }, files: { type: 'string' }, 'pre-push': { type: 'boolean' }, show: { type: 'boolean' } } });
  const stop = (text) => { console.error(`Надсилання зупинено: ${text}`); process.exit(1); };
  let path = process.env.HOSPODA_PRIVATE;
  if (!path) try { path = execFileSync('git', ['config', 'hospoda.private'], { encoding: 'utf8' }).trim(); } catch { /* не задано */ }
  if (!path) stop('немає приватного списку справжніх даних (HOSPODA_PRIVATE або git config hospoda.private)');
  let list; try { list = JSON.parse(readFileSync(path, 'utf8')); } catch { stop('приватний список не читається'); }
  if (!list.groups?.length || list.groups.some((g) => !g.values?.length)) stop('у приватному списку є порожня група, перевірка була б неповною');

  let texts;
  if (o.files) {
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    texts = walk(o.files).map((f) => ['файл', relative(o.files, f), readFileSync(f, 'utf8')]);
  } else {
    let revs; const names = [];
    if (o['pre-push']) { // git дає рядки: <моя гілка> <sha> <гілка там> <sha там>
      const ZERO = /^0+$/; revs = [];
      for (const [, sha, ref, there] of readFileSync(0, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split(' '))) {
        if (ZERO.test(sha)) continue; // видалення гілки нічого не публікує
        names.push(['надсилання', 'назва гілки', ref]); revs.push(sha); if (!ZERO.test(there)) names.known = [...(names.known || []), there];
      }
      if (!revs.length) return;
      // Виключаємо лише те, що вже є на GitHub і що ми маємо тут; невідомий коміт — перевіряємо все.
      const has = (s) => { try { execFileSync('git', ['cat-file', '-e', `${s}^{commit}`], { stdio: 'ignore' }); return true; } catch { return false; } };
      revs.push(...(names.known || []).filter(has).map((s) => `^${s}`));
    } else if (o.range) revs = [o.range];
    else if (o.all) revs = ['--all'];
    else stop('вкажіть --all, --range або --files');
    texts = [...names, ...published(o.repo, revs)];
  }
  const found = check(list, texts);
  if (found.length) stop(`знайдено справжні дані (${found.length}). Самих значень не показуємо${o.show ? '' : ', подивитися їх: --show'}.\n${found.map((f) => `  ${f.where} ${f.file}:${f.line}: ${f.name}: ${o.show ? f.value : mask(f.value)}`).join('\n')}`);
  console.log(`Справжніх даних не знайдено: ${texts.length} текстів, ${list.groups.length} груп значень.`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
