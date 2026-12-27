// Майбутні критерії приймання. Функції ще немає (або помилка відома й запланована) — сценарій записано вже
// зараз, він виконується й потрапляє у звіт, але реліз не блокує. Щойно версія з since стає кандидатом чи
// опублікованою, той самий сценарій стає звичайним тестом і блокує. Версії етапів — versions.json, stages:
// { "Безмін 0.4.2": { "bezmin": "0.4.2" } }; null — номер ще не вирішено, його ставить зміна, яка етап реалізує.

import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import { ROOT, atLeast } from '../scripts/lib.mjs';
import { versions } from './versions.js';

const { stages } = JSON.parse(readFileSync(join(ROOT, 'versions.json'), 'utf8'));
const versionOf = (app) => (app === 'core' ? versions.now.komora.core.version : versions.now[app].version);

/** Чи етап уже обов'язковий для версій, які перевіряємо. apps — лише ці застосунки етапу (за замовчуванням усі). */
export function isActive(stage, apps) {
  if (!(stage in stages)) throw new Error(`Етапу «${stage}» немає у versions.json`);
  return !!stages[stage] && Object.entries(stages[stage]).filter(([app]) => !apps || apps.includes(app)).every(([app, v]) => atLeast(versionOf(app), v));
}
export const record = (row) => appendFileSync(join(ROOT, '.result', `stages-${process.env.PART}.jsonl`), `${JSON.stringify(row)}\n`);

/** Сценарій етапу stage. apps — кого він стосується: блокує, щойно вийшли саме вони, не чекаючи решти. Без fn — лише записаний критерій: перевірити його поки нічим. */
export function criterion(stage, title, fn, apps) {
  const active = isActive(stage, apps);
  if (active && fn) { it(title, fn); return; }
  it(`[${stage}] ${title}`, async () => {
    if (active) throw new Error(`Етап «${stage}» уже обов’язковий, а критерій без тесту: ${title}`);
    let status = 'записано'; let why;
    if (fn) { try { await fn(); status = 'уже виконується'; } catch (e) { status = 'ще не виконується'; why = String(e.message).split('\n')[0]; } }
    record({ stage, title, status, why });
  });
}
