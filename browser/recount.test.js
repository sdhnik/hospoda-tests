// Піч у справжньому браузері: перерахунок закупів живе в екрані, і модульні тести його не бачать.
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { autoMenu } from '../src/automenu.js';
import { fakeGoogle } from '../src/fakeGoogle.js';
import { putSheet, seed } from '../src/seed.js';
import { criterion } from '../src/stage.js';
import { gadget, launch, serve } from './env.js';

let browser; let server; let d;
beforeAll(async () => { browser = await launch(); });
afterAll(() => browser?.close());
afterEach(async () => { await d?.context.close(); await server?.close(); d = server = null; });

criterion('G2.1', 'pich: дату закупів змінили — запити на закупи перераховано', async () => {
  const g = fakeGoogle(); await putSheet(g, seed({ today: '2026-12-26' })); await autoMenu(g, { now: '2026-12-26T09:02:00+02:00' });
  const NOW = '2026-12-26T10:00:00.000Z'; const s = g.files[0].sheets.find((x) => x.title === 'settings');
  s.rows.push(s.rows[0].map((c) => ({ id: 'shopDate:2026-12-28', value: '2026-12-26', updatedAt: '2026-12-26T09:30:00.000Z' })[c] ?? ''));
  server = await serve({ komora: 'now', pich: 'now', bezmin: 'now' }); d = await gadget(browser, server, { kind: 'tablet', g, now: NOW }); const page = await d.open('pich');
  const fresh = () => g.table('s1', 'buyRequests').some((r) => r.updatedAt >= NOW);
  await page.clock.runFor(5000);
  for (let i = 0; i < 40 && !fresh() && !d.errors.length; i++) await page.waitForTimeout(250);
  expect(d.errors).toEqual([]); expect(fresh()).toBe(true);
}, ['pich']);
