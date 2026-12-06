// 综合 UI 冒烟：显现动画完成 -> 拍照评分 -> 考核出题/进入作答 -> 生成标准示范榜 -> 记录页。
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
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader'],
  defaultViewport: { width: 1440, height: 1000 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack || e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push('CONSOLE ' + m.text()); });

const log = (...a) => console.log('[ui]', ...a);
try {
  // 1) 显现动画
  await page.goto(`${BASE}/#/develop`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await sleep(1200);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('开始刷显'))?.click());
  let phase = '';
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    phase = await page.evaluate(() => document.querySelector('.phase-text')?.textContent ?? '');
    if (phase.includes('刷显完成')) break;
  }
  log('develop final phase:', phase);
  const devStats = await page.evaluate(() => [...document.querySelectorAll('.stat-chip b')].map((b) => b.textContent));
  log('develop stats:', JSON.stringify(devStats));
  await page.screenshot({ path: join(shotDir, 'ui-develop-done.png') });

  // 2) 打光拍照
  await page.goto(`${BASE}/#/lighting`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('拍照并评分'))?.click());
  await page.waitForSelector('#capture-result:not(.hidden)', { timeout: 40000 });
  const cap = await page.evaluate(() => ({
    score: document.querySelector('#capture-result .ring-num')?.textContent,
    top: document.querySelector('#capture-result .match-row .match-name')?.textContent?.trim(),
  }));
  log('capture:', JSON.stringify(cap));
  await page.screenshot({ path: join(shotDir, 'ui-lighting.png') });

  // 3) 考核出题
  await page.goto(`${BASE}/#/exam`, { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  await page.evaluate(() => {
    const input = document.querySelector('.trainee-input input') || document.querySelector('input[placeholder*="姓名"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, '测试学员小马');
    input.dispatchEvent(new Event('change', { bubbles: true }));
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes('开始考核'))?.click();
  });
  await sleep(1500);
  const taskCount = await page.evaluate(() => document.querySelectorAll('.task-card').length);
  log('exam task cards:', taskCount);
  await page.screenshot({ path: join(shotDir, 'ui-exam-tasks.png'), fullPage: true });
  // 进入第一题作答
  await page.evaluate(() => [...document.querySelectorAll('.task-card button')].find((b) => b.textContent.includes('作答'))?.click());
  await sleep(1500);
  log('after task start hash:', await page.evaluate(() => location.hash));
  const examBanner = await page.evaluate(() => !!document.querySelector('.flag-banner.exam'));
  log('exam banner on develop:', examBanner);

  // 4) 标准示范榜（20 组流水线 + IndexedDB 写入）
  await page.goto(`${BASE}/#/exam`, { waitUntil: 'domcontentloaded' });
  await sleep(1200);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('生成 20 组标准示范榜'))?.click());
  let rows = 0;
  for (let i = 0; i < 240; i++) {
    await sleep(1000);
    rows = await page.evaluate(() => document.querySelectorAll('.data-table tbody tr').length);
    const btn = await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('标准示范'))?.textContent ?? '');
    if (rows >= 20 && btn.includes('重新生成')) break;
    if (i % 10 === 0) log('benchmark progress rows=', rows);
  }
  log('leaderboard rows:', rows);
  const topRows = await page.evaluate(() => [...document.querySelectorAll('.data-table tbody tr')].slice(0, 5).map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()).join(' | ')));
  log('top ranks:\n' + topRows.join('\n'));
  await page.screenshot({ path: join(shotDir, 'ui-leaderboard.png'), fullPage: true });

  // 5) 记录页
  await page.goto(`${BASE}/#/records`, { waitUntil: 'domcontentloaded' });
  await sleep(2000);
  const recRows = await page.evaluate(() => document.querySelectorAll('.data-table tbody tr').length);
  const statNums = await page.evaluate(() => [...document.querySelectorAll('.stat-card .sc-num')].map((e) => e.textContent));
  log('records rows:', recRows, 'stats:', JSON.stringify(statNums));
  await page.screenshot({ path: join(shotDir, 'ui-records.png'), fullPage: true });

  log('PAGE ERRORS:', errors.length ? '\n' + errors.join('\n') : 'none');
  process.exitCode = errors.length === 0 && taskCount === 5 && rows >= 20 && recRows >= 20 ? 0 : 3;
} catch (e) {
  console.error('UI CHECK FAILED:', e);
  console.error('errors:', errors.join('\n'));
  await page.screenshot({ path: join(shotDir, 'ui-failure.png'), fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
