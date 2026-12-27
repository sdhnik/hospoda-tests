// Справжній Chrome з одним сервером на всі застосунки: /komora/, /pich/, /bezmin/ на одній адресі, як на
// sdhnik.github.io, тож база «hospoda» й service worker працюють так само. Google — імітація, решту мережі закрито.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { APPS } from '../scripts/lib.mjs';
import { dir } from '../src/versions.js';

const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2' };
export const VIEW = { phone: { width: 412, height: 860 }, tablet: { width: 1280, height: 800 } };

/** Сервер: served[app] — яка версія зараз «опублікована». Змінити її = опублікувати нову. */
export async function serve(served) {
  const server = createServer((q, r) => {
    const [, app, ...rest] = decodeURIComponent(q.url.split('?')[0]).split('/');
    let file = APPS.includes(app) && !rest.includes('..') && join(dir(app, served[app]), 'dist', ...rest);
    if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!file || !existsSync(file)) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': TYPE[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    r.end(readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://localhost:${server.address().port}`, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }) };
}

export const launch = () => chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });

/** Пристрій: окремий профіль браузера, уже з входом в акаунт імітації. */
export async function gadget(browser, server, { kind, g, now }) {
  const context = await browser.newContext({ viewport: VIEW[kind], locale: 'uk-UA', timezoneId: 'Asia/Nicosia' });
  const d = { context, offline: false, errors: [], outside: [], pages: {} };
  await context.route((u) => !u.href.startsWith(server.url), async (route) => {
    const q = route.request(); const url = q.url();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (d.offline) return route.abort('internetdisconnected');
    if (!/^https:\/\/(sheets|www|oauth2)\.googleapis\.com\//.test(url)) { d.outside.push(new URL(url).host); return route.abort(); }
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    let r; let body;
    try {
      r = await g.fetch(url, { method: q.method(), headers: { Authorization: q.headers().authorization }, body: q.postData() || undefined });
      body = JSON.stringify(await r.json());
    } catch { return route.abort('connectionreset').catch(() => {}); } // імітація обриву: див. g.fail
    return route.fulfill({ status: r.status, headers: cors, contentType: 'application/json', body });
  });
  d.open = async (app) => {
    const page = await context.newPage();
    page.on('pageerror', (e) => d.errors.push(`${app}: ${e.message}`));
    await page.clock.install({ time: new Date(now) });
    page.setDefaultTimeout(8000);
    await page.goto(`${server.url}/${app}/`);
    // Service worker має керувати сторінкою після перезавантаження, інакше нова версія вмикається без «Оновити».
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
    await put(page, 'hospoda', { session: { email: 'test@example.invalid', sheetId: 's1' }, gtoken: { token: 't1', expiresAt: Date.parse(now) + 9 * 36e5 } });
    if (app === 'komora') await put(page, 'hospoda-komora', { settings: { welcomed: true, shoppingDay: 7 } });
    if (app === 'bezmin') await put(page, 'hospoda-bezmin', { welcomed: true });
    await page.reload(); await page.waitForTimeout(1500);
    d.pages[app] = page; return page;
  };
  return d;
}
const put = (page, name, values) => page.evaluate(([n, v]) => new Promise((ok, no) => {
  const r = indexedDB.open(n); r.onerror = () => no(r.error);
  r.onsuccess = () => { const t = r.result.transaction('meta', 'readwrite'); for (const [k, x] of Object.entries(v)) t.objectStore('meta').put(x, k); t.oncomplete = () => { r.result.close(); ok(); }; };
}), [name, values]);
/** Усе, що сторінка зберегла в базі name, одним текстом — просто з IndexedDB, без коду застосунку. */
export const stored = (page, name) => page.evaluate((n) => new Promise((ok, no) => {
  const r = indexedDB.open(n); r.onerror = () => no(r.error);
  r.onsuccess = () => {
    const db = r.result; const names = [...db.objectStoreNames]; if (!names.length) { db.close(); no(new Error(`бази ${n} немає`)); return; } const t = db.transaction(names); const all = names.map((s) => t.objectStore(s).getAll());
    t.oncomplete = () => { db.close(); ok(JSON.stringify(all.map((q) => q.result))); };
  };
}), name);
