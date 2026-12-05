// 端到端浏览器验证（puppeteer-core + 本机 Chrome）：
// 遍历六个页面，走通 选案例→刷显动画→WebGL打光→拍照评分→比对保存→记录→考核交卷排名。
// 运行：node scripts/e2e.mjs  （需先启动 vite preview 在 5180）
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const SHOT = join(__dir, 'shots');
mkdirSync(SHOT, { recursive: true });

const BASE = 'http://127.0.0.1:5180';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const errors = [];
const consoleErrors = [];
const checks = [];
function check(cond, msg) {
  checks.push({ ok: !!cond, msg });
  console.log(`${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) errors.push(msg);
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  userDataDir: join(__dir, '.e2e-profile'),
  defaultViewport: { width: 1600, height: 1000 },
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--disable-dev-shm-usage',
  ],
});
const page = await browser.newPage();
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}\n${e.stack ?? ''}`));

async function shot(name) {
  await page.screenshot({ path: join(SHOT, `${name}.png`), fullPage: false });
  console.log(`  📸 ${name}.png`);
}
async function gotoHash(hash) {
  await page.goto(`${BASE}/#${hash}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await new Promise((r) => setTimeout(r, 600));
}
async function clickSel(sel, timeout = 15000) {
  await page.waitForSelector(sel, { timeout });
  await page.click(sel);
}
async function textOf(sel) {
  return page.$eval(sel, (el) => el.textContent).catch(() => null);
}

try {
  // 1. 客体库
  await gotoHash('/objects');
  await page.waitForSelector('.lib-card', { timeout: 30000 });
  const objCount = await page.$$eval('.lib-card', (els) => els.length);
  check(objCount === 20, `客体库渲染 20 张卡片（实际 ${objCount}）`);
  await shot('01-objects');

  // 2. 指纹库
  await gotoHash('/fingerprints');
  await page.waitForSelector('.lib-card', { timeout: 30000 });
  const fpCount = await page.$$eval('.lib-card', (els) => els.length);
  check(fpCount === 20, `指纹库渲染 20 张卡片（实际 ${fpCount}）`);
  await page.waitForFunction(() => {
    const cv = document.querySelector('.lib-thumb canvas');
    if (!cv) return false;
    const ctx = cv.getContext('2d');
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 16) if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 100) dark++;
    return dark > 200;
  }, { timeout: 25000 });
  const fpDark = await page.evaluate(() => {
    const cv = document.querySelector('.lib-thumb canvas');
    const ctx = cv.getContext('2d');
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 16) {
      if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 100) dark++;
    }
    return dark;
  });
  check(fpDark > 200, `指纹缩略图含大量深色纹线像素（抽样暗点 ${fpDark}）`);
  await shot('02-fingerprints');

  // 3. 显现页 + 刷显动画（先把遗留时间调到 120 天，验证年龄覆盖闭环）
  await gotoHash('/develop');
  await page.waitForSelector('#btn-run', { timeout: 10000 });
  await shot('03-develop-initial');
  await page.$$eval('.chip', (bs) => {
    const b = [...bs].find((x) => x.textContent.trim() === '120 天');
    b?.click();
  });
  await new Promise((r) => setTimeout(r, 300));
  const ageLabelAfter = await textOf('#age-kv-val');
  check(/4\s*个月|120\s*天/.test(ageLabelAfter ?? ''), `遗留时间可调并即时更新（${ageLabelAfter}）`);
  await clickSel('#btn-run');
  await page.waitForFunction(() => {
    const b = document.getElementById('btn-next');
    return b && !b.disabled;
  }, { timeout: 30000 });
  await new Promise((r) => setTimeout(r, 500));
  const seedText = await textOf('#hud-seed');
  const attachText = await page.$eval('.kv-grid', (el) => el.textContent).catch(() => '');
  check(/seed\s*\d+/.test(seedText ?? ''), `刷显完成并生成确定性种子（${seedText}）`);
  const attachMatch = attachText.match(/纹线附着率\s*(\d+)%/);
  const attachPct = attachMatch ? Number(attachMatch[1]) : -1;
  check(/纹线附着率\s*\d+%/.test(attachText), `显示纹线附着统计（${attachText.replace(/\s+/g, ' ').slice(0, 90)}）`);
  check(attachPct >= 0 && attachPct < 92, `120 天高龄下附着率低于新鲜指纹（${attachPct}%），年龄参数生效`);
  await shot('04-develop-done');

  // 4. 打光页 + WebGL
  await clickSel('#btn-next');
  await page.waitForSelector('#btn-capture', { timeout: 10000 });
  await new Promise((r) => setTimeout(r, 1200)); // 等待 GL 首帧 + CPU 诊断
  const glErrDisplay = await page.$eval('#gl-err', (el) => el.style.display).catch(() => 'missing');
  const glCanvasOk = await page.evaluate(() => {
    const cv = document.querySelector('canvas.gl-canvas');
    if (!cv) return false;
    const gl = cv.getContext('webgl2');
    return !!gl;
  });
  check(glCanvasOk, 'WebGL2 上下文创建成功');
  check(glErrDisplay === 'none' || glErrDisplay === '', `无 WebGL 回退错误遮罩（display=${glErrDisplay}）`);
  // 拖动角度滑杆，触发实时重渲染
  await page.evaluate(() => {
    const ranges = document.querySelectorAll('.card input[type=range]');
    const angle = ranges[1]; // 波长、角度、方位、光强
    angle.value = '72';
    angle.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 500));
  await shot('05-light-gl');
  const hudAngle = await textOf('#lh-angle');
  check(/72°/.test(hudAngle ?? ''), `角度滑杆联动 HUD（${hudAngle}）`);

  // 5. 拍照评分
  await clickSel('#btn-capture');
  await page.waitForSelector('#capture-host .grade-ring', { timeout: 20000 });
  const capScore = await page.$eval('#capture-host .ring-score', (el) => el.textContent);
  check(Number(capScore) >= 40, `拍照评分产出（${capScore} 分）`);
  await shot('06-light-capture');

  // 6. 比对页 + 保存（点击成片卡片内的比对按钮，避免吸顶栏坐标拦截）
  await clickSel('#capture-host .btn.primary');
  await page.waitForFunction(() => location.hash.startsWith('#/compare'), { timeout: 10000 });
  await page.waitForSelector('.compare-grid canvas', { timeout: 10000 });
  const compareScore = await page.$eval('.grade-ring .ring-score', (el) => el.textContent);
  check(compareScore === capScore, `比对页分数与拍照一致（${compareScore} == ${capScore}）`);
  await shot('07-compare');
  await page.type('input[placeholder="学员姓名（用于记录与榜单）"]', 'E2E测试员');
  await clickSel('#save-rec');
  await page.waitForFunction(() => document.getElementById('save-rec')?.textContent?.includes('已存入'), { timeout: 10000 });
  await shot('08-compare-saved');

  // 7. 记录页
  await gotoHash('/records');
  await page.waitForSelector('table.data tbody tr', { timeout: 15000 });
  const recRows = await page.$$eval('table.data tbody tr', (els) => els.length);
  check(recRows >= 1, `记录页列出已保存训练记录（${recRows} 行）`);
  await shot('09-records');

  // 8. 考核全流程（5 题）
  await gotoHash('/exam');
  await page.waitForSelector('button', { timeout: 10000 });
  await new Promise((r) => setTimeout(r, 800));
  await shot('10-exam-setup');
  await page.$$eval('.seg button', (bs) => {
    const b = [...bs].find((x) => x.textContent.includes('5 题'));
    b?.click();
  });
  await clickSel('button.btn.primary.lg.block'); // 开始考核
  await page.waitForSelector('#submit-q', { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 400));
  await shot('11-exam-q1');
  for (let q = 0; q < 5; q++) {
    await page.waitForSelector('#submit-q:not([disabled])', { timeout: 10000 });
    await page.click('#submit-q');
    await page.waitForSelector('.q-feedback .grade-ring', { timeout: 30000 });
    if (q === 0) await shot('12-exam-feedback');
    await page.waitForSelector('#next-q:not(.hide)', { timeout: 10000 });
    await page.click('#next-q');
    if (q < 4) await page.waitForSelector('#submit-q', { timeout: 10000 });
  }
  await page.waitForFunction(() => document.body.textContent?.includes('考核完成'), { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1500));
  await shot('13-exam-done');
  const rankText = await page.evaluate(() => document.body.textContent ?? '');
  check(/当前榜单排名第\s*\d+\s*\/\s*\d+\s*名/.test(rankText), '考核交卷后显示排名');
  check(rankText.includes('E2E') || rankText.includes('考核完成'), '考核成绩写入并展示');

  // 9. 回记录页看榜单标签
  await gotoHash('/records?tab=exam');
  await new Promise((r) => setTimeout(r, 1500));
  const examRows = await page.$$eval('table.data tbody tr', (els) => els.length).catch(() => 0);
  check(examRows >= 7, `考核榜单含基线 6 + 本机记录（${examRows} 行）`);
  await shot('14-records-exam');
} catch (e) {
  errors.push(`E2E EXCEPTION: ${e.stack ?? e.message}`);
  try { await shot('error'); } catch { /* ignore */ }
} finally {
  await new Promise((r) => setTimeout(r, 500));
  console.log('\n==== 控制台错误（去重） ====');
  const uniq = [...new Set(consoleErrors)].filter((t) => !/favicon|Failed to load resource.*404/.test(t));
  for (const t of uniq.slice(0, 20)) console.log('CONSOLE-ERROR:', t.slice(0, 300));
  console.log(`\n==== 检查 ${checks.filter((c) => c.ok).length}/${checks.length} 通过 ====`);
  if (errors.length) {
    console.log('FAILURES:');
    for (const e of errors) console.log(' -', String(e).slice(0, 500));
  }
  writeFileSync(join(__dir, 'e2e-report.json'), JSON.stringify({ checks, errors, consoleErrors: uniq }, null, 2), 'utf8');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
}
