// 访问 #/debug 可视化指定案例，截图并打印标量报告与页面错误堆栈。
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const shotDir = join(__dir, 'shots');
mkdirSync(shotDir, { recursive: true });
const BASE = process.argv[2] || 'http://127.0.0.1:5181';
const CASES = process.argv[3] || 't-16,t-02,t-11,t-01,t-19';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader'],
  defaultViewport: { width: 1500, height: 1100 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR STACK:\n', e.stack || e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) console.log('CONSOLE:', m.text()); });

await page.goto(`${BASE}/#/debug?cases=${CASES}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__DEBUG_DONE__ === true, { timeout: 180000, polling: 1000 });
const err = await page.evaluate(() => window.__DEBUG_ERROR__);
const report = await page.evaluate(() => window.__DEBUG_REPORT__);
console.log('DEBUG ERROR:', err || 'none');
console.log(JSON.stringify(report, null, 1));
await new Promise((r) => setTimeout(r, 1200));
await page.screenshot({ path: join(shotDir, 'debug-cases.png'), fullPage: true });
console.log('screenshot -> scripts/shots/debug-cases.png');
await browser.close();
