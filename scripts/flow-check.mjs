// 快速复现显现->拍照交互流，打印页面错误堆栈与关键 DOM 状态。
import puppeteer from 'puppeteer-core';

const BASE = process.argv[2] || 'http://127.0.0.1:5181';
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader'],
  defaultViewport: { width: 1440, height: 1000 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR STACK:\n' + (e.stack || e.message) + '\n'));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE:', m.text()); });

await page.goto(`${BASE}/#/develop`, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 1000));
const clicked = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('开始刷显'));
  if (!b) return 'no-button';
  b.click();
  return 'clicked';
});
console.log('run button:', clicked);
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const t = await page.evaluate(() => document.querySelector('.phase-text')?.textContent ?? '');
  if (t.includes('刷显完成') || t.includes('失败')) { console.log('phase after', (i + 1) * 0.5, 's:', t); break; }
  if (i % 4 === 0) console.log('phase', (i + 1) * 0.5, 's:', t);
}
const stats = await page.evaluate(() => [...document.querySelectorAll('.stat-chip b')].map((b) => b.textContent));
console.log('stats:', JSON.stringify(stats));
await page.screenshot({ path: 'scripts/shots/flow-develop.png', fullPage: false });

// 进打光页拍照
await page.goto(`${BASE}/#/lighting`, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 2500));
await page.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.includes('拍照并评分'))?.click());
try {
  await page.waitForSelector('#capture-result:not(.hidden)', { timeout: 30000 });
  const score = await page.evaluate(() => ({
    num: document.querySelector('#capture-result .ring-num')?.textContent,
    metrics: [...document.querySelectorAll('#capture-result .metric-bar .metric-num')].map((m) => m.textContent),
  }));
  console.log('capture score:', JSON.stringify(score));
  await page.screenshot({ path: 'scripts/shots/flow-lighting.png' });
} catch (e) {
  console.log('capture wait failed:', e.message);
  await page.screenshot({ path: 'scripts/shots/flow-lighting-err.png' });
}
await browser.close();
