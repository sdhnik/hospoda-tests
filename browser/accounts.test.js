// Зміна акаунта й зникла таблиця очима людини (PK-06): вихід, вхід іншим акаунтом, запитання, перезавантаження,
// повернення. Вікно Google і сервер входу підставні: який акаунт «обрано», каже pick.
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { putSheet, seed } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { gadget, launch, serve } from './env.js';

const NOW = '2026-12-28T07:00:00Z';
const GIS = `window.google = { accounts: { oauth2: { hasGrantedAllScopes: () => true, revoke(t, done) { done?.({ successful: true }); },
  initCodeClient: (o) => ({ requestCode: () => o.callback({ code: 'code' }) }), initTokenClient: (o) => ({ requestAccessToken: () => {} }) } } };`;
let browser; let server; let d; let pick;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());
afterEach(async () => { await d?.context.close(); await server?.close(); });

async function start(app) {
  server = await serve({ komora: 'now', pich: 'now', bezmin: 'now' });
  const one = fakeGoogle({ token: 't1', email: 'test@example.invalid' }); const two = fakeGoogle({ token: 't2', email: 'other@example.invalid' });
  await putSheet(one, seed({ today: '2026-12-26' }));
  const g = { one, two, fetch: (u, o) => (o.headers.Authorization === 'Bearer t2' ? two : one).fetch(u, o) };
  d = await gadget(browser, server, { kind: app === 'pich' ? 'tablet' : 'phone', g, now: NOW });
  await d.context.route('https://accounts.google.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: GIS }));
  await d.context.route('https://hospoda-auth.sdhnik.workers.dev/**', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, contentType: 'application/json', body: JSON.stringify({ access_token: pick, expires_in: 360000, rt: `key-${pick}` }) }));
  return { g, page: await d.open(app) };
}
const until = async (page, fn, what) => { for (let i = 0; i < 40; i++) { if (await fn()) return; await page.waitForTimeout(250); } throw new Error(`Не дочекалися: ${what}`); };
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
const stock = (page) => page.locator('nav.tabs button', { hasText: 'Запаси' }).click();
/** Відкрити вікно з входом і виходом. */
const settings = {
  komora: async (page) => { if (await page.locator('nav.tabs').count()) { await stock(page); await page.locator('button[aria-label="Налаштування"]').first().click(); } await page.getByText('Google і таблиця').scrollIntoViewIfNeeded(); },
  pich: (page) => page.locator('button[aria-label*="инхроніз"], button[aria-label*="аблиц"]').first().click(),
  bezmin: (page) => page.locator('button.round').first().click(),
};
// До 1.21 вихід підтверджувала друга кнопка на місці, з 1.21 — вікно з числом невідправленого.
const out = async (page) => {
  await page.getByRole('button', { name: /^Вийти/ }).click(); await page.waitForTimeout(400);
  const dialog = page.getByRole('dialog', { name: 'Вийти з Google?' }); const old = page.getByRole('button', { name: 'Так, вийти' });
  if (await dialog.count()) { await dialog.getByRole('button', { name: 'Вийти' }).click(); await page.waitForTimeout(400); if (await page.getByRole('dialog').count() === 0 && !(await page.getByRole('button', { name: /Увійти/ }).count())) await reopen(page); }
  else if (await old.count()) await old.click();
};
/** Вікно синхронізації Печі й Безміна закривається перед запитанням: відкрити його знову, щоб увійти. */
const reopen = (page) => page.locator('button.round, button[aria-label*="инхроніз"]').first().click();
const signIn = (page) => page.getByRole('button', { name: /Увійти/ }).last().click();
const later = async (page) => { const b = page.getByText('Пізніше'); if (await b.count()) await b.click(); };

for (const app of ['komora', 'pich', 'bezmin']) {
  criterion('PK-06', `${app}: інший акаунт — запитання, скасування нічого не міняє, згода відкриває окремі дані, повернення — свої`, async () => {
    const { g, page } = await start(app); pick = 't2';
    if (app === 'bezmin') await later(page);
    await settings[app](page); await shot(page, `${app}-1`);
    await out(page); await signIn(page);
    const dialog = page.getByRole('dialog', { name: 'Це інший акаунт Google' });
    await dialog.waitFor(); await page.waitForTimeout(400); await shot(page, `${app}-2-account`);
    expect(await dialog.textContent()).toContain('other@example.invalid');
    await dialog.getByRole('button', { name: 'Скасувати' }).click();
    expect(g.two.files).toHaveLength(0);
    await signIn(page); await dialog.waitFor(); await dialog.getByRole('button', { name: 'Перейти' }).click();
    await until(page, async () => (await page.evaluate(() => indexedDB.databases())).some((x) => x.name === { komora: 'hospoda-komora@2', pich: 'hospoda-recipes@2', bezmin: 'hospoda-bezmin@2' }[app]), 'окрема база');
    await page.waitForTimeout(2500); await shot(page, `${app}-3-other`);
    expect(g.two.files).toHaveLength(1);
    expect(['products', 'events', 'recipes', 'weights'].flatMap((t) => g.two.table(g.two.files[0].id, t))).toEqual([]);
    if (app !== 'bezmin') expect(await page.getByText(/^(Крупа|Страва) \d+/).count()).toBe(0);
    pick = 't1';
    if (app === 'bezmin') await later(page);
    await settings[app](page); await out(page); await signIn(page); await dialog.waitFor(); await dialog.getByRole('button', { name: 'Перейти' }).click();
    await until(page, () => page.evaluate(() => new Promise((ok) => { const r = indexedDB.open('hospoda'); r.onsuccess = () => { const q = r.result.transaction('meta').objectStore('meta').get('spaces'); q.onsuccess = () => { r.result.close(); ok(q.result.active === ''); }; }; })).catch(() => false), 'перший акаунт');
    await page.waitForTimeout(2000); await shot(page, `${app}-4-back`);
    if (app === 'komora') { await page.locator('button[aria-label="Назад"]').click(); await stock(page); await page.getByText('60 товарів').waitFor(); }
    if (app === 'pich') { await page.getByRole('button', { name: 'Інша страва' }).click(); await page.getByText(/Страва \d+/).first().waitFor(); }
    expect(d.errors).toEqual([]);
  }, [app]);
  criterion('PK-06', `${app}: таблиця зникла — плашка й запитання, згода переносить дані в нову`, async () => {
    const { g, page } = await start(app);
    const tab = { komora: 'products', pich: 'recipes', bezmin: 'weights' }[app];
    if (app === 'bezmin') { await later(page); await page.locator('.kg-input').fill('50,5'); await page.locator('button', { hasText: 'Записати' }).click(); await page.waitForTimeout(1500); }
    const n = g.one.table('s1', tab).length; expect(n).toBeGreaterThan(0);
    g.one.files[0].trashed = true; await page.reload();
    if (app === 'bezmin') { await page.waitForTimeout(1500); await later(page); }
    await page.getByText('Таблицю «Господа» не знайдено').first().waitFor(); await shot(page, `${app}-5-lost`);
    await page.getByRole('button', { name: 'Інша таблиця' }).click(); const dialog = page.getByRole('dialog', { name: 'Узяти іншу таблицю?' }); await dialog.waitFor(); await page.waitForTimeout(400); await shot(page, `${app}-6-ask`);
    expect(g.one.files).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Взяти іншу' }).click();
    await until(page, () => g.one.files.length === 2 && g.one.table(g.one.files[1].id, tab).length === n, 'дані в новій таблиці');
    await page.waitForTimeout(1500); await shot(page, `${app}-7-new`);
    expect(await page.getByText('Таблицю «Господа» не знайдено').count()).toBe(0); expect(d.errors).toEqual([]);
  }, [app]);
}
