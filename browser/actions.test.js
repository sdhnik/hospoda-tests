// Захист дій пальцем людини: подвійні дотики, вихід із невідправленим, робота без зв'язку, скасування.
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { autoMenu } from '../src/automenu.js';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { putSheet, seed } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { gadget, launch, serve } from './env.js';

const NOW = '2026-12-28T07:00:00Z';
const STAGE = 'Захист дій';
let browser; let server; let d; let g;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());
afterEach(async () => { await d?.context.close(); await server?.close(); d = server = null; });
async function start(app) {
  server = await serve({ komora: 'now', pich: 'now', bezmin: 'now' });
  g = fakeGoogle(); await putSheet(g, seed({ today: '2026-12-26' }));
  if (app === 'pich') await autoMenu(g, { now: '2026-12-26T09:02:00+02:00' });
  d = await gadget(browser, server, { kind: app === 'pich' ? 'tablet' : 'phone', g, now: NOW });
  return d.open(app);
}
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
const until = async (page, fn, what) => { for (let i = 0; i < 40; i++) { if (await fn()) return; await page.waitForTimeout(250); } throw new Error(`Не дочекалися: ${what}`); };
const stock = (page) => page.locator('nav.tabs button', { hasText: 'Запаси' }).click();
/** Два дотики поспіль, швидше за будь-який запис. */
const twice = (loc) => loc.evaluate((b) => { b.click(); b.click(); });
/** Приготувати сніданок сьогоднішнього меню. */
const cook = async (page) => {
  await page.locator('button', { hasText: 'СНІДАНОК' }).click(); await page.locator('button', { hasText: 'Готувати' }).last().click();
  const goods = page.locator('button', { hasText: /^(Крупа|Овоч на вагу|Молочне|Соус|Напій|Штучне|Морозиво)/ }); await goods.first().waitFor();
  for (let i = 0; i < await goods.count(); i++) await goods.nth(i).click();
  await page.locator('button', { hasText: 'Готувати' }).last().click(); await page.locator('button.btn.next').click(); await page.getByText('До бібліотеки').click();
};
const later = async (page) => { const b = page.getByText('Пізніше'); if (await b.count()) await b.click(); };

criterion(STAGE, 'komora: подвійний дотик «Купив» у Запасах — одна покупка в таблиці', async () => {
  const page = await start('komora'); await stock(page);
  const n = g.table('s1', 'events').length;
  // Після покупки рядок переходить в іншу групу, тож далі шукаємо його за повною назвою.
  const name = await page.locator('button[aria-label^="Купив: Крупа"]').first().getAttribute('aria-label');
  const buy = page.getByRole('button', { name, exact: true });
  const tap = () => buy.evaluate((b) => b.click()); // без очікування Playwright: до 2 с це той самий дотик
  await twice(buy); await page.waitForTimeout(120); await tap();
  await page.waitForTimeout(500); await tap(); await page.waitForTimeout(300); // ще один одразу після збереження
  await page.clock.runFor(5000); await until(page, () => g.table('s1', 'events').length > n, 'покупка в таблиці'); await page.waitForTimeout(1500);
  expect(g.table('s1', 'events').length - n).toBe(1); expect(d.errors).toEqual([]);
}, ['komora']);

criterion(STAGE, 'komora: подвійне «Готово» в майстрі — один товар; подвійне «Зберегти» повертає рівно на один екран', async () => {
  const page = await start('komora'); await stock(page);
  await page.getByRole('button', { name: 'Додати товари' }).click(); await page.getByText('Ввести назви').click();
  await page.locator('#add-list').fill('Новинка тестова'); await page.getByRole('button', { name: /^Далі/ }).click();
  await twice(page.getByRole('button', { name: 'Готово' })); await page.getByText('Додано 1 товар').waitFor();
  await page.getByRole('button', { name: 'До списку' }).click(); await stock(page);
  expect(await page.getByRole('button', { name: 'Відкрити: Новинка тестова' }).count()).toBe(1);
  await page.getByRole('button', { name: 'Відкрити: Новинка тестова' }).click();
  await page.getByRole('button', { name: 'Інші дії' }).click(); await page.getByText('Редагувати').click();
  await twice(page.getByRole('button', { name: 'Зберегти' })); await page.waitForTimeout(800);
  expect(await page.locator('nav.tabs').count()).toBe(0); // картка товару, а не Запаси за нею
  expect(d.errors).toEqual([]);
}, ['komora']);

for (const app of ['komora', 'pich', 'bezmin']) {
  criterion(STAGE, `${app}: без зв'язку — не помилка, видно число; вихід каже, скільки не відправлено`, async () => {
    const page = await start(app); if (app === 'bezmin') await later(page);
    d.offline = true;
    if (app === 'komora') { await stock(page); await page.locator('button[aria-label^="Купив: Крупа"]').first().click(); }
    if (app === 'bezmin') { await page.locator('.kg-input').fill('50,5'); await page.locator('button', { hasText: 'Записати' }).click(); }
    if (app === 'pich') await cook(page);
    await page.waitForTimeout(600); await page.clock.runFor(5000); await page.waitForTimeout(1200); await shot(page, `${app}-offline`);
    const text = app === 'pich' ? await page.locator('body').textContent() : (await page.locator('button.round').evaluateAll((x) => x.map((b) => b.ariaLabel || '').join(' ')));
    expect(text).toMatch(/Немає зв'язку/); expect(text).not.toMatch(/Помилка/);
    if (app === 'komora') { await page.getByRole('button', { name: 'Налаштування' }).click(); await page.getByText('Google і таблиця').scrollIntoViewIfNeeded(); await shot(page, 'komora-offline-settings'); } else await page.locator('button.round, button[aria-label="Синхронізація"]').first().click();
    await page.getByRole('button', { name: /^Вийти/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Вийти з Google?' }); await dialog.waitFor(); await page.waitForTimeout(400); await shot(page, `${app}-signout`);
    expect(await dialog.textContent()).toMatch(/Ще не відправлено: 1 зміна/);
    await dialog.getByRole('button', { name: 'Скасувати' }).click(); d.offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.clock.runFor(5000); await page.waitForTimeout(1500);
    expect(d.errors).toEqual([]);
  }, [app]);
}

criterion(STAGE, 'komora: з таблиці видалили рядок — плашка, «Дописати» повертає саме його', async () => {
  const page = await start('komora');
  const s = g.files[0].sheets.find((x) => x.title === 'products'); const row = s.rows[3]; const id = row[s.rows[0].indexOf('id')]; const n = g.table('s1', 'products').length;
  s.rows[3] = []; await page.reload(); await page.getByText('У таблиці бракує 1 запису').waitFor(); await shot(page, 'komora-missing');
  await page.getByRole('button', { name: 'Що робити' }).click(); const dialog = page.getByRole('dialog', { name: 'Дописати в таблицю?' }); await dialog.waitFor(); await page.waitForTimeout(400); await shot(page, 'komora-missing-ask');
  await dialog.getByRole('button', { name: 'Дописати' }).click();
  await until(page, () => g.table('s1', 'products').length === n, 'рядок повернувся');
  expect(g.table('s1', 'products').filter((r) => r.id === id)).toHaveLength(1); expect(d.errors).toEqual([]);
}, ['komora']);

criterion(STAGE, 'pich: чернетка меню не зникає від одного дотику', async () => {
  const page = await start('pich');
  await page.getByRole('button', { name: 'Тиждень' }).first().click(); await page.getByRole('button', { name: /Скласти/ }).first().click();
  await page.getByRole('button', { name: 'Підтвердити тиждень' }).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Скасувати' }).click(); const dialog = page.getByRole('dialog', { name: 'Відкинути нове меню?' }); await dialog.waitFor(); await shot(page, 'pich-draft');
  await dialog.getByRole('button', { name: 'Скасувати' }).click(); await page.getByRole('button', { name: 'Підтвердити тиждень' }).waitFor();
  await page.getByRole('button', { name: 'Скасувати' }).click(); await dialog.getByRole('button', { name: 'Відкинути' }).click();
  await until(page, async () => !(await page.getByRole('button', { name: 'Підтвердити тиждень' }).count()), 'чернетку відкинуто'); expect(d.errors).toEqual([]);
}, ['pich']);
