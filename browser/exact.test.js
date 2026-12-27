// Точний облік пальцем людини: увімкнути, порахувати вдома, швидкі дії, скасування, контейнери морозилки. Дані вигадані.
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { autoMenu } from '../src/automenu.js';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { putSheet, seed } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { gadget, launch, serve } from './env.js';

const STAGE = 'Точний облік';
let browser; let server; let devices = []; let g;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());
afterEach(async () => { for (const d of devices) await d.context.close(); devices = []; await server?.close(); server = null; });
const until = async (page, fn, what) => { for (let i = 0; i < 40; i++) { if (await fn()) return; await page.waitForTimeout(250); } throw new Error(`Не дочекалися: ${what}`); };
const tap = (page, name) => page.getByRole('button', { name }).first().click();
const events = () => g.table('s1', 'events');
const send = async (page, n, what) => { await page.clock.runFor(5000); await until(page, () => events().length >= n, what); };
async function open(app, now) {
  server ||= await serve({ komora: 'now', pich: 'now', bezmin: 'now' });
  const d = await gadget(browser, server, { kind: app === 'pich' ? 'tablet' : 'phone', g, now }); devices.push(d);
  return [await d.open(app), d];
}
/** Увімкнути точний облік у Коморі; перед цим вона зберігає копію у файл. → текст копії */
async function enable(page) {
  await page.locator('nav.tabs button', { hasText: 'Запаси' }).click(); await tap(page, 'Налаштування'); await tap(page, /Увімкнути точний облік/);
  const [file] = await Promise.all([page.waitForEvent('download'), tap(page, 'Зберегти копію й увімкнути')]);
  await page.getByText('Точний облік увімкнено').first().waitFor(); return readFileSync(await file.path(), 'utf8');
}
const count = async (page, name, fill) => { await tap(page, `Порахувати: ${name}`); await fill(); await tap(page, 'Далі'); await page.waitForTimeout(500); if (await page.getByRole('button', { name: 'Закрити' }).count()) await tap(page, 'Закрити'); };

criterion(STAGE, 'komora: увімкнути, порахувати, списати й скасувати — у таблиці рівно ці записи', async () => {
  g = fakeGoogle(); const rows = seed({ today: '2026-12-26' }); await putSheet(g, rows); const n = events().length;
  const veg = rows.products.find((x) => x.unit === 'g'); const NOW = '2026-12-28T07:00:00Z';
  const [page, d] = await open('komora', NOW);
  expect(await page.getByText('Порахувати вдома').count()).toBe(0); // до ввімкнення все як було
  const copy = await enable(page); expect(copy).toContain(veg.id); expect(events()).toHaveLength(n);
  await tap(page, /Порахувати вдома/);
  const place = { fridge: /Холодильник/, freezer: /Морозилка/, cupboard: /Шафа/ }[veg.storage]; await tap(page, place);
  await count(page, veg.name, () => page.getByLabel('г', { exact: true }).fill('650')); await send(page, n + 1, 'підрахунок у таблиці');
  expect(events().at(-1)).toMatchObject({ type: 'counted', productId: veg.id }); expect(JSON.parse(events().at(-1).data).lots[0]).toMatchObject({ q: 650, unit: 'g' });
  await tap(page, 'Назад'); await tap(page, 'Назад');
  await page.getByPlaceholder('Пошук').fill(veg.name); await page.getByRole('button', { name: `Відкрити: ${veg.name}`, exact: true }).click();
  await tap(page, 'Використав'); await page.getByLabel('Скільки').fill('140'); await page.locator('.sheet button[type=submit]').click();
  await page.getByText('500 г').first().waitFor(); await send(page, n + 2, 'списання в таблиці');
  await tap(page, /Скасувати/); await page.getByText('650 г').first().waitFor(); await send(page, n + 3, 'скасування в таблиці');
  expect(events().slice(n).map((e) => e.type)).toEqual(['counted', 'used', 'undone']); expect(d.errors).toEqual([]);
}, ['komora']);

criterion(STAGE, 'pich: на завтра пропонує контейнери з найменшим залишком, вибір можна змінити й повернути', async () => {
  g = fakeGoogle(); const rows = seed({ today: '2026-12-26' }); const at = '2026-12-26T06:00:00Z';
  const meat = rows.products.filter((x) => x.name.startsWith('М’ясо')); const lots = [180, 500, 130].map((q) => ({ q, unit: 'g', place: 'freezer', frozen: true, since: '2026-12-20' }));
  await putSheet(g, { ...rows, events: [...rows.events, ...meat.map((x, i) => ({ id: `m${i}`, date: '2026-12-26', productId: x.id, type: 'counted', value: '', createdAt: at, seq: 1e15 + i, by: 'x', data: JSON.stringify({ at, lots }) }))] });
  await autoMenu(g, { now: '2026-12-26T09:02:00+02:00' });
  // День перед першою стравою з м'ясом: саме тоді Піч просить дістати контейнер.
  const uses = (r) => rows.ingredients.some((x) => x.recipeId === r.recipeId && meat.some((m) => m.id === x.productId));
  const dish = g.table('s1', 'mealPlan').filter(uses).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
  const eve = new Date(Date.parse(`${dish.date}T15:00:00Z`) - 864e5).toISOString();
  const [page, d] = await open('pich', eve); const n = events().length;
  const card = page.locator('.note-card.thaw').first(); await card.waitFor();
  expect(await card.locator('.chip.on').count()).toBeGreaterThan(0); expect(await card.locator('.chip.on', { hasText: '500' }).count()).toBe(0);
  for (const c of await card.locator('.chip.on').all().then((x) => x.map((_, i) => i).reverse())) await card.locator('.chip.on').nth(c).click();
  await card.locator('.chip', { hasText: '500' }).click(); await card.getByRole('button', { name: 'Дістав' }).click();
  await page.getByText(/Розморожується: .*500 г/).waitFor(); await send(page, n + 1, 'розморожування в таблиці');
  expect(events().at(-1)).toMatchObject({ type: 'thaw', value: '500 г' });
  await tap(page, 'Повернути'); await send(page, n + 2, 'скасування в таблиці'); expect(events().at(-1)).toMatchObject({ type: 'undone' });
  await card.waitFor(); expect(d.errors).toEqual([]);
}, ['pich']);
