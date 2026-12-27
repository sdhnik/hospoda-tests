#!/usr/bin/env node
// Підсумок перевірки. Успіх є лише тоді, коли обидва набори справді пройшли на саме цьому коміті:
// немає звіту, немає тестів, щось пропущено чи впало — це не успіх. Вихід sha читає крок публікації застосунку.
//   node scripts/result.mjs --app komora --sha <40 знаків>

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { APPS, ROOT, SHA, missingKnown } from './lib.mjs';

const { values: o } = parseArgs({ options: { app: { type: 'string' }, sha: { type: 'string' }, dir: { type: 'string', default: join(ROOT, '.result') } } });
const summary = (text) => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text); };
const fail = (text, failed = []) => {
  const lines = [`Не перевірено: ${text}`, ...failed.map((x) => `- ${x}`)];
  console.error(lines.join('\n')); summary(`## Публікацію заблоковано\n\n${lines.join('\n')}\n`); process.exit(1);
};
const failedOf = (r) => (r.testResults || []).flatMap((f) => (f.assertionResults || []).filter((t) => t.status === 'failed').map((t) => t.fullName));
const read = (name) => { const f = join(resolve(o.dir), name); if (!existsSync(f)) fail(`немає ${name}`); try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return fail(`${name} не читається`); } };

const versions = read('versions.json');
if (!versions.candidate) fail('кандидата не вказано');
const { app, sha } = versions.candidate;
if (o.sha && (o.sha !== sha || o.app !== app)) fail(`результат для ${app} ${sha}, а потрібен ${o.app} ${o.sha}`);
if (process.env.CI && !SHA.test(sha)) fail('у CI перевіряється лише коміт');

const parts = {};
for (const part of ['tests', 'browser']) {
  const r = read(`${part}.json`);
  if (!r.success || r.numFailedTests || r.numPendingTests || r.numTodoTests || !r.numPassedTests) fail(`${part}: пройшло ${r.numPassedTests} з ${r.numTotalTests}`, failedOf(r));
  parts[part] = r.numPassedTests;
}
const lost = missingKnown(resolve(o.dir));
if (lost.length) fail('зі сценаріїв зникли відомі проблеми', lost);
const stages = ['tests', 'browser'].flatMap((p) => { const f = join(resolve(o.dir), `stages-${p}.jsonl`); return existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((x) => JSON.parse(x)) : []; });
const short = (v) => ({ version: v.version, sha: v.sha, lock: v.lock, core: v.core });
const out = {
  app, sha, passed: parts, testsSha: process.env.TESTS_SHA || null, run: process.env.GITHUB_RUN_ID || null,
  ...Object.fromEntries(['now', 'prev', 'oldest'].map((set) => [set, Object.fromEntries(APPS.map((a) => [a, short(versions[set][a])]))])),
  stages,
};
writeFileSync(join(resolve(o.dir), 'result.json'), `${JSON.stringify(out, null, 1)}\n`);

const table = (set) => APPS.map((a) => `${a} ${out[set][a].version} (${out[set][a].sha.slice(0, 7)}, ядро ${out[set][a].core.version} ${out[set][a].core.sha.slice(0, 7)}, lock ${out[set][a].lock.slice(0, 8)})`).join('; ');
const text = [`## Перевірено: ${app} ${sha}`, '', `Пройшло ${parts.tests} тестів і ${parts.browser} перевірок у браузері.`, '', `- Разом: ${table('now')}`, `- Попередні: ${table('prev')}`, `- Найстаріші: ${table('oldest')}`,
  '', '### Майбутні критерії, реліз не блокують', '', ...stages.map((s) => `- ${s.stage}: ${s.title} — ${s.status}`), ''].join('\n');
console.log(text);
summary(text);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\n`);
