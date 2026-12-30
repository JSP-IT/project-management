// Takes the README pictures in English (docs/screenshots) and in Finnish (docs/screenshots/fi, the same names).
// Builds nothing: run `npm run build` first. e2e/server.mjs starts the application with sample data in the language.
//   node scripts/screenshots.mjs en
// Uses Google Chrome. For another browser, give its path in CHROME_PATH.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const [locale] = process.argv.slice(2);
if (!['en', 'fi'].includes(locale)) throw new Error('Usage: node scripts/screenshots.mjs en|fi');
const PORT = '3211';
const base = `http://127.0.0.1:${PORT}`;
const dir = locale === 'en' ? 'docs/screenshots' : 'docs/screenshots/fi';
const PICTURES = [
  ['project', 'eero', '/projects/1', { viewport: { width: 1200, height: 2150 } }],
  ['board', 'eero', '/projects/1?view=board', { viewport: { width: 1200, height: 1160 } }],
  ['projects', 'aino', '/projects?status=all'],
  ['deadlines', 'eero', '/deadlines', { viewport: { width: 1200, height: 860 } }],
  ['settings', 'aino', '/settings', { viewport: { width: 1200, height: 1000 } }],
  ['home-dark', 'eero', '/', { colorScheme: 'dark', viewport: { width: 1200, height: 900 } }],
  ['phone-home', 'helmi', '/', { viewport: { width: 390, height: 800 } }],
  ['phone-project', 'helmi', '/projects/1', { viewport: { width: 390, height: 800 } }],
];

const server = spawn(process.execPath, ['e2e/server.mjs'], { env: { ...process.env, PORT, SAMPLE_DATA: locale }, stdio: ['ignore', 'ignore', 'inherit'] });
const stopped = new Promise((done) => server.on('exit', done));
for (let attempt = 0; !(await fetch(`${base}/api/health`).catch(() => null))?.ok; attempt++) {
  if (attempt === 100 || server.exitCode !== null) throw new Error('The application did not start');
  await sleep(200);
}

const executable = process.env.CHROME_PATH;
// Chrome takes the format of its date fields from the environment.
const env = { ...process.env, LANGUAGE: locale === 'fi' ? 'fi' : 'en_GB' };
const browser = await chromium.launch({ env, ...(executable ? { executablePath: executable } : { channel: 'chrome' }) });
try {
  mkdirSync(dir, { recursive: true });
  const sessions = new Map();
  for (const [name, person, path, options] of PICTURES) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 720 }, colorScheme: 'light', storageState: sessions.get(person), ...options });
    if (!sessions.has(person)) {
      const signIn = await context.request.post(`${base}/api/auth/login`, {
        headers: { 'X-Requested-With': 'project-management' },
        data: { email: `${person}@example.com`, password: 'sample-password' },
      });
      if (!signIn.ok()) throw new Error(`Sign-in of ${person}: ${signIn.status()}`);
      sessions.set(person, await context.storageState());
    }
    const page = await context.newPage();
    await page.goto(base + path);
    await page.waitForLoadState('networkidle');
    if ((await page.locator('html').getAttribute('lang')) !== locale) throw new Error(`The sample data is not in ${locale}`);
    if (name === 'phone-project') await page.getByRole('heading', { level: 2 }).nth(1).evaluate((el) => globalThis.scrollBy(0, el.getBoundingClientRect().top - 80));
    await page.screenshot({ path: `${dir}/${name}.png` });
    await context.close();
    console.log(`${dir}/${name}.png`);
  }
} finally {
  await browser.close();
  server.kill('SIGTERM');
  await stopped;
}
