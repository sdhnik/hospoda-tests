// Автоменю так, як його запускає GitHub Actions: scripts/auto-menu.js кандидата, імітація Google, тестовий ключ.
import { generateKeyPairSync } from 'node:crypto';
import { vi } from 'vitest';
import { load } from './world.js';
import { dir } from './versions.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY = JSON.stringify({ client_email: 'test@example.invalid', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });

export async function autoMenu(g, { now, env = { SCHEDULED: '1' }, root = dir('pich'), fetchFn = g.fetch }) {
  vi.resetModules();
  const { main } = await load(`${root}/scripts/auto-menu.js`);
  const lines = [];
  await main({
    env: { GOOGLE_SERVICE_ACCOUNT_KEY: KEY, HOSPODA_SHEET_ID: 's1', ...env }, now: new Date(now), log: (x) => lines.push(String(x)),
    fetchFn: async (url, opts) => (String(url).startsWith('https://oauth2.googleapis.com/token')
      ? { ok: true, status: 200, json: async () => ({ access_token: 't1' }) } : fetchFn(url, opts)),
  });
  return lines.join('\n');
}
