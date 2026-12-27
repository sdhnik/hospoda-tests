import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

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
