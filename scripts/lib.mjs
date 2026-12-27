import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const APPS = ['komora', 'pich', 'bezmin'];
export const REPO = { komora: 'sdhnik/komora', pich: 'sdhnik/pich', bezmin: 'sdhnik/bezmin', core: 'sdhnik/hospoda' };
export const SHA = /^[0-9a-f]{40}$/;

/** Команда без оболонки: аргументи ніколи не стають кодом. */
export const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts }).trim();

/** «1.18.0» ≥ «1.17.2». */
export function atLeast(version, need) {
  const a = version.split('.').map(Number); const b = need.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

/**
 * Коміти, які справді були опубліковані, від найновішого. Стан публікації — її останній статус: success або
 * inactive (була успішною, потім її змінила новіша). Невдалі, скасовані й незавершені не рахуються.
 */
export function publishedShas(list, statusesOf) {
  const out = [];
  for (const d of list) {
    const state = statusesOf(d.id)[0]?.state;
    if (['success', 'inactive'].includes(state) && SHA.test(d.sha) && !out.includes(d.sha)) out.push(d.sha);
  }
  return out;
}

/** Відомі проблеми (versions.json, known), сценаріїв яких немає серед виконаних у dir: ні звичайним тестом, ні критерієм. */
export function missingKnown(dir) {
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
  const lines = ['tests', 'browser'].flatMap((p) => read(`stages-${p}.jsonl`).split('\n').filter(Boolean).map((x) => JSON.parse(x).title));
  const ran = ['tests', 'browser'].flatMap((p) => (JSON.parse(read(`${p}.json`) || '{}').testResults || []).flatMap((f) => f.assertionResults || []).filter((t) => t.status === 'passed').map((t) => t.title));
  const seen = new Set([...lines, ...ran]);
  return JSON.parse(readFileSync(join(ROOT, 'versions.json'), 'utf8')).known.filter((t) => !seen.has(t));
}
