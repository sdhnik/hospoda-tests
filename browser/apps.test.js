// Усі три застосунки в справжньому браузері: відкриття, відправка після втрати зв'язку, оновлення й відкат
// через service worker із невідправленою чергою.
import { afterEach, beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoMenu } from '../src/automenu.js';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { putSheet, seed } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { dir, versions } from '../src/versions.js';
import { gadget, launch, serve, stored } from './env.js';

const NOW = '2026-12-28T07:00:00Z';
const APPS = ['komora', 'bezmin', 'pich'];
const TAB = { komora: 'events', bezmin: 'weights', pich: 'cooklog' };
let browser; let server; let served; let g; let phone; let tablet; let before;
const of = (app) => (app === 'pich' ? tablet : phone);
const rows = (app) => g.table('s1', TAB[app]);
const added = (app) => rows(app).length - before[app];
const sleep = (page, ms) => page.waitForTimeout(ms);
const until = async (page, fn, what, ms = 15000) => { for (let t = 0; t < ms; t += 250) { if (await fn()) return; await sleep(page, 250); } throw new Error(`Не дочекалися: ${what}`); };
const syncLabel = (page) => page.locator('button.round').evaluateAll((x) => x.map((b) => b.ariaLabel || '').join(' | '));

/** Одна зміна пальцем людини в кожному застосунку. */
const change = {
  async komora(page) {
    await page.locator('nav.tabs button', { hasText: 'Запаси' }).click();
    await page.locator('button[aria-label^="Купив: Крупа"]').first().click();
  },
  async bezmin(page) {
    const later = page.getByText('Пізніше'); if (await later.count()) await later.click();
    await page.locator('.kg-input').fill('50,5');
    await page.locator('button', { hasText: 'Записати' }).click();
  },
  async pich(page) {
    await page.locator('button', { hasText: 'СНІДАНОК' }).click();
    await page.locator('button', { hasText: 'Готувати' }).last().click();
    const goods = page.locator('button', { hasText: /^(Крупа|Овоч на вагу|Молочне|Соус|Напій|Штучне|Морозиво)/ });
    await goods.first().waitFor();
    for (let i = 0; i < await goods.count(); i++) await goods.nth(i).click();
    await page.locator('button', { hasText: 'Готувати' }).last().click();
    await page.locator('button.btn.next').click(); // єдиний крок — і страву приготовано
    await page.getByText('До бібліотеки').click();
  },
};

/** Яка збірка справді працює на сторінці. */
const build = (app, set) => readFileSync(join(dir(app, set), 'dist', 'index.html'), 'utf8').match(/assets\/index-[\w-]+\.js/)[0];
const running = (page) => page.locator('script[type=module][src]').first().getAttribute('src');

beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());
async function start(set, only = APPS) {
  served = Object.fromEntries(APPS.map((a) => [a, set])); server = await serve(served);
  g = fakeGoogle(); await putSheet(g, seed({ today: '2026-12-26' }));
  await autoMenu(g, { now: '2026-12-26T09:02:00+02:00' });
  phone = await gadget(browser, server, { kind: 'phone', g, now: NOW }); tablet = await gadget(browser, server, { kind: 'tablet', g, now: NOW });
  await Promise.all(only.map((a) => of(a).open(a)));
  before = Object.fromEntries(APPS.map((a) => [a, rows(a).length]));
}
afterEach(async () => { await phone?.context.close(); await tablet?.context.close(); await server?.close(); phone = tablet = server = null; });

describe('нові версії разом', () => {
  beforeEach(() => start('now'));

  it('відкриваються без помилок, бачать ту саму таблицю й не звертаються нікуди, крім Google', async () => {
    await phone.pages.komora.locator('nav.tabs button', { hasText: 'Запаси' }).click();
    await phone.pages.komora.getByText('60 товарів').waitFor();
    await tablet.pages.pich.getByText(/Страва \d+/).first().waitFor();
    for (const d of [phone, tablet]) { expect(d.errors).toEqual([]); expect(new Set(d.outside)).toEqual(new Set(['accounts.google.com'])); }
  });

  it('телефон і планшет змінюють одночасно, відповідь на запис губиться: усе доходить по разу й видно на обох', async () => {
    g.delay = () => 40; // запити пристроїв перекриваються
    g.fail(/:append/, 'after', 2); // Google записав, а відповідь не дійшла
    await Promise.all([change.komora(phone.pages.komora), change.pich(tablet.pages.pich)]);
    for (const page of [phone.pages.komora, tablet.pages.pich]) await page.clock.runFor(310_000);
    await until(phone.pages.komora, () => added('komora') > 0 && added('pich') > 0, 'обидві зміни в таблиці');
    for (const page of [phone.pages.komora, tablet.pages.pich]) { await page.reload(); await sleep(page, 2500); }
    for (const app of ['komora', 'pich']) { expect(added(app)).toBe(1); expect(new Set(rows(app).map((r) => r.id)).size).toBe(rows(app).length); }
    expect(g.faults[0].times).toBe(0); // обриви справді сталися
    const cooked = rows('pich').at(-1).id; const bought = rows('komora').at(-1).id;
    expect(await stored(phone.pages.komora, 'hospoda-komora')).toContain(cooked); // приготоване на планшеті знає телефон
    expect(await stored(tablet.pages.pich, 'hospoda-recipes')).toContain(bought);
    for (const d of [phone, tablet]) expect(d.errors).toEqual([]);
  });

  const retry = (app) => async () => {
    const page = of(app).pages[app];
    of(app).offline = true; await change[app](page); await sleep(page, 1500);
    expect(added(app)).toBe(0);
    of(app).offline = false; // без події online: телефон лише знову має зв'язок
    // Повтори — через 30 с, 2 і 5 хв (hospoda-core/syncLoop): за 5 хвилин черговий настає завжди.
    await page.clock.runFor(310_000); await until(page, () => added(app) > 0, `${app}: зміна в таблиці`, 6000);
    const n = added(app); await page.clock.runFor(310_000); await sleep(page, 1000);
    expect(added(app)).toBe(n); expect(new Set(rows(app).map((r) => r.id)).size).toBe(rows(app).length);
    expect(of(app).errors).toEqual([]);
  };
  it('Комора: зміна без зв’язку доходить сама, один раз', retry('komora'));
  it('Піч: приготоване без зв’язку доходить само, один раз', retry('pich'));
  it('FAM-089: Піч: значок червоний, доки є невідправлене, також після помилки сервера, і зелений після відправки', async () => {
    const page = tablet.pages.pich; const icon = page.locator('button[aria-label="Синхронізація"] svg');
    const shows = (color) => until(page, async () => (await icon.count()) && (await icon.getAttribute('stroke')) === color, `значок ${color}`);
    await shows('#3FA374');
    tablet.offline = true; await change.pich(page); await shows('#B8401C'); expect(added('pich')).toBe(0);
    g.fail(/sheets\.googleapis\.com/, 500, 999); tablet.offline = false; // Google відповідає помилкою, доки не скажемо інакше
    await page.clock.runFor(310_000); await until(page, () => g.faults[0].times < 999, 'помилка сервера'); await sleep(page, 1500);
    await shows('#B8401C'); expect(added('pich')).toBe(0); g.faults[0].times = 0;
    await page.clock.runFor(310_000); await until(page, () => added('pich') === 1, 'приготоване в таблиці'); await shows('#3FA374');
  });
  criterion('Безмін 0.4.2', 'FAM-088: зміна без зв’язку доходить сама, один раз', retry('bezmin'));
  criterion('Безмін 0.4.2', 'FAM-087: після помилки кнопка показує, скільки записів чекає', async () => {
    const page = phone.pages.bezmin; phone.offline = true; await change.bezmin(page);
    await sleep(page, 2500); expect(await syncLabel(page)).toMatch(/\d+ змін/);
  });
});

describe('таблицю вже веде новіша версія', () => {
  criterion('Точний облік: читання', 'застосунок, який не розуміє підрахунку, показує «Оновіть, щоб побачити залишок», а не старе число', async () => {
    await start('now', ['komora']); const page = phone.pages.komora; const warned = () => page.getByText('Оновіть, щоб побачити залишок').count();
    await page.locator('nav.tabs button', { hasText: 'Запаси' }).click(); expect(await warned()).toBe(0);
    g.setMeta('s1', 'hospoda.minWriterCore', '99.0.0'); await page.reload(); await sleep(page, 2500);
    await page.locator('nav.tabs button', { hasText: 'Запаси' }).click(); expect(await warned()).toBeGreaterThan(0);
    phone.offline = true; await page.reload(); await sleep(page, 1500); // без зв'язку застосунок це пам'ятає
    await page.locator('nav.tabs button', { hasText: 'Запаси' }).click(); expect(await warned()).toBeGreaterThan(0);
  });
});

describe.each([['оновлення', 'prev', 'now'], ['відкат', 'now', 'prev']])('%s з невідправленою чергою', (_, from, to) => {
  // Коли обидві збірки однакові (опубліковано лише один застосунок), оновлювати в цьому застосунку нічого.
  it.each(APPS.filter((a) => versions.now[a].dir !== versions.prev[a].dir))('%s: стара версія працює, доки не натиснуто «Оновити»; черга ціла', async (app) => {
    await start(from, [app]);
    const d = of(app); const page = d.pages[app];
    expect(await running(page)).toContain(build(app, from));
    d.offline = true; await change[app](page); await sleep(page, 1200); expect(added(app)).toBe(0);
    served[app] = to;
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).then(() => 1));
    const button = page.locator('button', { hasText: 'Оновити' }).first();
    await button.waitFor({ timeout: 15000 });
    expect(await running(page)).toContain(build(app, from)); // сама не перезавантажилась
    await button.click();
    await until(page, async () => (await running(page).catch(() => '')).includes(build(app, to)), 'нова версія');
    expect(added(app)).toBe(0);
    d.offline = false; await sleep(page, 500); await page.reload();
    await until(page, () => added(app) > 0, 'черга після оновлення');
    await page.reload(); await sleep(page, 2500);
    expect(added(app)).toBe(1); expect(d.errors).toEqual([]);
  });
});
