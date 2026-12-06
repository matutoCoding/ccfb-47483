// 聚焦验证：考核出题与作答跳转、标准示范榜生成（20 组落 IndexedDB）、记录页列表。
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const shotDir = join(__dir, 'shots');
mkdirSync(shotDir, { recursive: true });
const BASE = process.argv[2] || 'http://127.0.0.1:5191';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1440, height: 1000 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack || e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push('CONSOLE ' + m.text()); });
const log = (...a) => console.log('[exam-ui]', ...a);

try {
  await page.goto(`${BASE}/#/exam`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await sleep(1500);

  // 出题（5 题；姓名用默认学员）
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('开始考核')), { timeout: 30000 });
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('开始考核'))?.click());
  await sleep(2000);
  const taskCount = await page.evaluate(() => document.querySelectorAll('.task-card').length);
  log('task cards:', taskCount);
  await page.screenshot({ path: join(shotDir, 'exam-tasks.png'), fullPage: true });

  // 进入第一题作答 -> 应跳转显现页并显示考核横幅
  await page.evaluate(() => [...document.querySelectorAll('.task-card button')].find((b) => b.textContent.includes('作答'))?.click());
  await sleep(2000);
  log('hash after 作答:', await page.evaluate(() => location.hash));
  log('exam banner:', await page.evaluate(() => !!document.querySelector('.flag-banner.exam')));
  await page.screenshot({ path: join(shotDir, 'exam-to-develop.png') });

  // 回到考核页，生成标准示范榜
  await page.goto(`${BASE}/#/exam`, { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  const benchBtn = await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('生成 20 组标准示范榜'))?.textContent || '');
  log('benchmark button:', benchBtn);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('生成 20 组标准示范榜'))?.click());
  let rows = 0;
  for (let i = 0; i < 260; i++) {
    await sleep(1000);
    rows = await page.evaluate(() => document.querySelectorAll('.data-table tbody tr').length);
    const btnText = await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('标准示范榜'))?.textContent ?? '');
    if (rows >= 20 && btnText.includes('重新生成')) break;
    if (i % 15 === 0) log('benchmark wait', i, 's rows=', rows);
  }
  log('leaderboard rows:', rows);
  const top = await page.evaluate(() => [...document.querySelectorAll('.data-table tbody tr')].slice(0, 6).map((tr) => [...tr.querySelectorAll('td')].slice(0, 5).map((td) => td.textContent.trim()).join(' | ')));
  log('top ranks:\n' + top.join('\n'));
  await page.screenshot({ path: join(shotDir, 'exam-leaderboard.png'), fullPage: true });

  // 记录页
  await page.goto(`${BASE}/#/records`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  const recRows = await page.evaluate(() => document.querySelectorAll('.data-table tbody tr').length);
  const stats = await page.evaluate(() => [...document.querySelectorAll('.stat-card .sc-num')].map((e) => e.textContent));
  log('records rows:', recRows, 'stats:', JSON.stringify(stats));
  await page.screenshot({ path: join(shotDir, 'records-list.png'), fullPage: true });

  log('ERRORS:', errors.length ? '\n' + errors.join('\n') : 'none');
  process.exitCode = errors.length === 0 && taskCount === 5 && rows >= 20 && recRows >= 20 ? 0 : 3;
} catch (e) {
  console.error('EXAM UI CHECK FAILED:', e);
  console.error('errors:', errors.join('\n'));
  await page.screenshot({ path: join(shotDir, 'exam-ui-failure.png'), fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
