// 无头 Chrome 端到端验证：打开自检页读取 window.__SELFTEST_REPORT__，
// 截图各页面，并走通“显现动画 -> 打光拍照 -> 评分”交互。
// 用法：node scripts/browser-check.mjs [baseUrl]
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const shotDir = join(__dir, 'shots');
mkdirSync(shotDir, { recursive: true });

const BASE = process.argv[2] || 'http://127.0.0.1:5180';
const CHROME = process.env.CHROME_PATH || [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => { try { return true; } catch { return false; } });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--use-angle=swiftshader',
    '--window-size=1440,1000',
  ],
  defaultViewport: { width: 1440, height: 1000 },
});

const errors = [];
const page = await browser.newPage();
page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.stack || e.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    const text = msg.text();
    if (text.startsWith('Failed to load resource')) return; // favicon 等
    errors.push(`CONSOLE: ${text}`);
  }
});

function shot(name, full = false) {
  return page.screenshot({ path: join(shotDir, `${name}.png`), fullPage: full });
}

try {
  // ---------- 自检 ----------
  console.log(`[check] opening ${BASE}/#/selftest ...`);
  await page.goto(`${BASE}/#/selftest`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForFunction(() => window.__SELFTEST_DONE__ === true, { timeout: 240000, polling: 2000 });
  const report = await page.evaluate(() => window.__SELFTEST_REPORT__);
  writeFileSync(join(__dir, 'selftest-report.json'), JSON.stringify(report, null, 2));

  console.log('\n===== SELFTEST SUMMARY =====');
  console.log('ok:', report.ok, '| webgl:', report.webglAvailable);
  console.log('determinism:', JSON.stringify(report.determinism));
  console.log('ladder corr:', report.ladderCorrelation, 'monotonic:', report.ladderMonotonic);
  console.log('summary:', JSON.stringify(report.summary));
  console.log('\ncase  good(clr/rec/f1)  bad(clr) gap  top1/match');
  for (const c of report.cases) {
    console.log(
      `${c.caseId}  ${String(c.good.clarity).padStart(3)}/${String(c.good.ridgeRecovery).padStart(3)}/${String(c.good.ridgeF1).padStart(3)}` +
      `   ${String(c.bad.clarity).padStart(3)}   ${String(c.scoreGap).padStart(3)}  ` +
      `${c.goodTopMatch} ${c.matchCorrect ? '✓' : '✗'}  ${c.title}`,
    );
  }
  await sleep(800);
  await shot('01-selftest', true);

  // ---------- 各页面截图 ----------
  const pages = [
    ['specimens', '02-specimens'],
    ['fingerprints', '03-fingerprints'],
    ['exam', '06-exam'],
    ['records', '07-records'],
  ];
  for (const [route, name] of pages) {
    await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle0', timeout: 60000 }).catch(() => {});
    await sleep(1800);
    await shot(name, true);
    console.log(`[shot] ${name}`);
  }

  // ---------- 显现交互 ----------
  await page.goto(`${BASE}/#/develop`, { waitUntil: 'networkidle0', timeout: 60000 }).catch(() => {});
  await sleep(1200);
  await shot('04-develop-init');
  const runBtn = await page.$('button.btn-primary');
  // 找到“开始刷显”按钮
  const brushed = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('button')];
    const b = btns.find((x) => x.textContent.includes('开始刷显'));
    if (!b) return false;
    b.click();
    return true;
  });
  console.log('[flow] click run brush:', brushed);
  await page.waitForFunction(() => {
    const t = document.querySelector('.phase-text')?.textContent ?? '';
    return t.includes('刷显完成');
  }, { timeout: 30000, polling: 500 });
  await sleep(800);
  await shot('04-develop-done');
  const devStats = await page.evaluate(() => [...document.querySelectorAll('.stat-chip b')].map((b) => b.textContent));
  console.log('[flow] develop stats:', JSON.stringify(devStats));

  // ---------- 打光拍照交互 ----------
  await page.goto(`${BASE}/#/lighting`, { waitUntil: 'networkidle0', timeout: 60000 }).catch(() => {});
  await sleep(2500); // 等 WebGL 首帧
  await shot('05-lighting-live');
  const clicked = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('拍照并评分'));
    if (!b) return false;
    b.click();
    return true;
  });
  console.log('[flow] click capture:', clicked);
  await page.waitForSelector('#capture-result:not(.hidden)', { timeout: 30000 });
  await sleep(1000);
  await shot('05-lighting-scored', true);
  const flowScore = await page.evaluate(() => {
    const num = document.querySelector('#capture-result .ring-num')?.textContent;
    const metrics = [...document.querySelectorAll('#capture-result .metric-bar')].map((m) => ({
      label: m.querySelector('.metric-head span')?.textContent,
      value: m.querySelector('.metric-num')?.textContent,
    }));
    const matches = [...document.querySelectorAll('#capture-result .match-row')].slice(0, 3).map((r) => r.querySelector('.match-name')?.textContent?.trim());
    const advice = [...document.querySelectorAll('#capture-result .advice-list li span:last-child')].map((x) => x.textContent);
    return { num, metrics, matches, advice };
  });
  console.log('\n[flow] default case capture score:', flowScore.num);
  console.log('[flow] metrics:', JSON.stringify(flowScore.metrics));
  console.log('[flow] top matches:', JSON.stringify(flowScore.matches));
  console.log('[flow] advice:', JSON.stringify(flowScore.advice, null, 1));

  // ---------- 比对页 ----------
  await page.goto(`${BASE}/#/compare`, { waitUntil: 'networkidle0', timeout: 60000 }).catch(() => {});
  await sleep(2500);
  await shot('08-compare', true);

  // ---------- 考核页生成示范榜（验证 benchmark 路径，只跑一次按钮太慢？跳过自动，自检已覆盖） ----------

  console.log('\n[check] console/page errors:', errors.length ? '\n' + errors.join('\n') : 'none');
  const fatal = errors.filter((e) => !e.includes('favicon') && !e.includes('WebGL') && !e.includes('GPU'));
  console.log('[check] done. report ok =', report.ok);
  process.exitCode = report.ok && fatal.length === 0 ? 0 : 2;
} catch (e) {
  console.error('[check] FAILED:', e);
  console.error('errors so far:', errors.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
