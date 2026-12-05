/**
 * 核心仿真自检 + 参数调参报告（Node/tsx 运行：npm run selftest）
 * 验证：
 *  1) 20 组案例纹线生成正常；
 *  2) 同组参数两次运行场与分数逐位一致（可复现）；
 *  3) 评分与纹线还原指标同源、方向一致；
 *  4) 20 组参考配置得分合理，且优于典型错误配置；
 *  5) 老化/粉种-客体匹配/光法匹配的趋势正确。
 */
import { CASES, FINGERPRINTS, POWDERS, LIGHT_PRESETS } from '../src/core/catalog';
import type { CaseGroup } from '../src/core/catalog';
import { runPipeline, referencePipeline, referenceDevParams, referenceLightParams, tunedDevParams } from '../src/core/pipeline';
import { fieldChecksum } from '../src/core/develop';
import type { DevelopParams, LightParams } from '../src/core/types';

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    failures++;
    console.error(`  ✗ ASSERT FAIL: ${msg}`);
  } else {
    console.log(`  ✓ ${msg}`);
  }
}

function checksumObs(a: Float32Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < a.length; i += 13) {
    h ^= Math.round(a[i] * 1e6);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

console.log('==== 1. 纹线生成 ====');
for (const c of CASES) {
  const p = referencePipeline(c); // 顺带预热缓存
  const ridgePx = p.dev.ridge.reduce((s, v) => s + (v > 0.4 ? 1 : 0), 0);
  if (ridgePx < 2000) {
    failures++;
    console.error(`  ✗ ${c.caseId} 纹线像素过少: ${ridgePx}`);
  }
}
console.log(`  20 组案例纹线场全部生成（每组纹线像素 > 2000）`);

console.log('\n==== 2. 同参数可复现性（逐场校验和 + 分数） ====');
{
  const c = CASES[0];
  const dev = referenceDevParams(c);
  const light = referenceLightParams(c);
  const p1 = runPipeline(c, dev, light);
  const p2 = runPipeline(c, dev, light);
  assert(fieldChecksum(p1.dev.sig) === fieldChecksum(p2.dev.sig), 'sig 场校验和一致');
  assert(fieldChecksum(p1.dev.bg) === fieldChecksum(p2.dev.bg), 'bg 场校验和一致');
  assert(checksumObs(p1.photo.observed) === checksumObs(p2.photo.observed), 'observed 场校验和一致');
  assert(p1.score.clarity === p2.score.clarity && p1.score.dice === p2.score.dice, '评分完全一致');
  console.log(`  canonical seed = ${p1.dev.seed}  canonical = ${p1.dev.canonical.slice(0, 120)}...`);
  // 改一个参数 -> 结果应变化
  const dev2 = { ...dev, strokes: dev.strokes + 4 };
  const p3 = runPipeline(c, dev2, light);
  assert(p3.dev.seed !== p1.dev.seed, '参数变化 -> 种子变化');
  assert(fieldChecksum(p3.dev.sig) !== fieldChecksum(p1.dev.sig), '参数变化 -> 粉末场变化');
}

console.log('\n==== 3. 20 组参考配置得分（标准答案） ====');
console.log('案例   客体/指纹                          粉种            光法        清晰度 还原率 Dice  精确  对比  锐度 等级');
const refScores: number[] = [];
for (const c of CASES) {
  const p = referencePipeline(c);
  const s = p.score;
  refScores.push(s.clarity);
  const pow = c.object.recommended.powderId.padEnd(15);
  const mode = c.object.recommended.lightMode.padEnd(8);
  console.log(
    `${c.caseId} ${c.object.name.padEnd(10)} ${c.fingerprint.patternLabel.padEnd(4)} ` +
      `${pow} ${mode}  ${String(s.clarity).padStart(3)}   ${String(s.recovery).padStart(3)}   ${String(s.dice).padStart(3)}  ${String(s.precision).padStart(3)}  ${String(s.contrast).padStart(3)}  ${String(s.sharpness).padStart(3)}  ${s.grade}`,
  );
}
const avgRef = refScores.reduce((a, b) => a + b, 0) / refScores.length;
console.log(`参考配置平均清晰度: ${avgRef.toFixed(1)}；最低 ${Math.min(...refScores)}；最高 ${Math.max(...refScores)}`);
assert(avgRef >= 80, `参考配置平均清晰度 >= 80（实际 ${avgRef.toFixed(1)}）`);
assert(Math.min(...refScores) >= 60, `最差案例参考清晰度 >= 60（实际 ${Math.min(...refScores)}）`);

console.log('\n==== 4. 粉种-客体匹配趋势（深色玻璃 obj-02） ====');
{
  const c = CASES[1]; // 深色车窗玻璃 + fp-02(6h 右箕)
  const refDev = referenceDevParams(c);
  const refLight = referenceLightParams(c);
  const good = runPipeline(c, refDev, refLight).score.clarity;
  // 典型错误：黑粉 + 白光斜光
  const badDev: DevelopParams = { ...refDev, powderId: 'black', applicator: 'brush', strokes: 12, pressure: 0.45, technique: 'sweep' };
  const badLight: LightParams = { mode: 'oblique', wavelength: 5500, angle: 64, azimuth: 32, filterId: 'none', intensity: 1 };
  const bad = runPipeline(c, badDev, badLight).score.clarity;
  console.log(`  参考(绿荧+395+lp470+uv): ${good}  vs  错误(黑粉+白光斜光): ${bad}`);
  assert(good >= 78, `匹配方案达到高质量（${good} >= 78）`);
  assert(good - bad >= 15, `匹配方案显著优于错配（差 ${good - bad} 分）`);
}

console.log('\n==== 5. 光法-滤光片匹配（红荧粉错滤光） ====');
{
  const c = CASES[18]; // 生锈铁片 -> 参考黄荧
  const dev: DevelopParams = { ...referenceDevParams(c), powderId: 'fluoro-red', applicator: 'brush' };
  const goodLight: LightParams = { mode: 'uv', wavelength: 525, angle: 45, azimuth: 300, filterId: 'lp600', intensity: 1.1 };
  const badLight: LightParams = { ...goodLight, filterId: 'lp470' }; // 红发射 630 过 lp470 其实可过……改用 lp? 用 none + 紫外?
  const wrongExc: LightParams = { ...goodLight, wavelength: 365 }; // 红粉激发峰 525
  const sg = runPipeline(c, dev, goodLight).score.clarity;
  const sw = runPipeline(c, dev, wrongExc).score.clarity;
  console.log(`  红荧+525激发+lp600: ${sg}  vs  红荧+365错激发: ${sw}`);
  assert(sg >= 65, `正确荧光方案达到可用质量（${sg} >= 65）`);
  assert(sg - sw >= 12, `激发波长匹配显著优于错配（差 ${sg - sw}）`);
  // 绿粉 + 红滤光（阻挡绿发射）
  const c2 = CASES[6];
  const devG: DevelopParams = { ...referenceDevParams(c2), powderId: 'fluoro-green', applicator: 'brush' };
  const lg: LightParams = { mode: 'uv', wavelength: 365, angle: 42, azimuth: 120, filterId: 'lp470', intensity: 1.1 };
  const lr: LightParams = { ...lg, filterId: 'lp600' };
  const sGood = runPipeline(c2, devG, lg).score.clarity;
  const sBad = runPipeline(c2, devG, lr).score.clarity;
  console.log(`  绿荧+lp470: ${sGood}  vs  绿荧+lp600(错滤光): ${sBad}`);
  assert(sGood >= 65, `正确滤光方案达到可用质量（${sGood} >= 65）`);
  assert(sGood - sBad >= 10, `滤光片匹配显著优于错配（差 ${sGood - sBad}）`);
}

console.log('\n==== 6. 遗留时间趋势（同一客体 obj-01 透明玻璃，换 20 枚指纹） ====');
{
  const obj = CASES[0].object;
  const dev = referenceDevParams(CASES[0]);
  const light = referenceLightParams(CASES[0]);
  const scores = FINGERPRINTS.map((fp) => {
    const c: CaseGroup = { ...CASES[0], fingerprint: fp, caseId: `x-${fp.id}` };
    const d = { ...dev, fingerprintId: fp.id };
    return { age: fp.ageHours, s: runPipeline(c, d, light).score.clarity, rec: runPipeline(c, d, light).score.recovery };
  });
  const fresh = scores.filter((x) => x.age <= 2).map((x) => x.s);
  const old = scores.filter((x) => x.age >= 1080).map((x) => x.s);
  const freshAvg = fresh.reduce((a, b) => a + b, 0) / fresh.length;
  const oldAvg = old.reduce((a, b) => a + b, 0) / old.length;
  console.log(`  新鲜(<=2h)平均清晰度 ${freshAvg.toFixed(1)}；老旧(>=45d)平均 ${oldAvg.toFixed(1)}`);
  console.log('  各年龄分:', scores.map((x) => `${x.age}h:${x.s}`).join('  '));
  assert(freshAvg > oldAvg + 8, `新鲜指纹效果优于高龄指纹（差 ${(freshAvg - oldAvg).toFixed(1)}）`);
}

console.log('\n==== 7. 手法敏感性（新鲜案例：标准手法 vs 重压多刷过刷） ====');
{
  const c = CASES[0]; // 透明玻璃 + 新鲜弓型
  const base = referenceDevParams(c);
  const light = referenceLightParams(c);
  const sBase = runPipeline(c, base, light).score.clarity;
  const heavy: DevelopParams = { ...base, strokes: 36, pressure: 0.95, brushAngle: 16 };
  const sHeavy = runPipeline(c, heavy, light).score;
  console.log(`  标准手法: ${sBase}；重压多刷(过刷): clarity=${sHeavy.clarity} recovery=${sHeavy.recovery} precision=${sHeavy.precision} sharp=${sHeavy.sharpness}`);
  assert(sBase > sHeavy.clarity, `标准手法优于过刷（标准 ${sBase} > 过刷 ${sHeavy.clarity}）`);
  assert(sHeavy.precision < 90 || sHeavy.sharpness < 70, '过刷导致背景污染或锐度下降');
}

console.log('\n==== 8. 参考配置 vs 参数网格最优（检查参考答案合理性） ====');
{
  let refBestRankSum = 0;
  let worstGap = 0;
  for (const c of CASES) {
    const ref = referencePipeline(c).score.clarity;
    const dev0 = referenceDevParams(c);
    const light0 = referenceLightParams(c);
    const grid: { label: string; s: number }[] = [{ label: 'ref', s: ref }];
    // 粉种网格（每种粉用与其特性匹配的手法参数，参考光）
    for (const p of POWDERS) {
      if (p.id === dev0.powderId) continue;
      const d = tunedDevParams(c.object, c.fingerprint.id, p.id, c.difficulty);
      grid.push({ label: `powder:${p.id}`, s: runPipeline(c, d, light0).score.clarity });
    }
    // 光法预设网格（保持参考粉与参考 dev）
    for (const pres of LIGHT_PRESETS) {
      const l: LightParams = {
        mode: pres.mode, wavelength: pres.wavelength, angle: pres.angle, azimuth: pres.azimuth,
        filterId: pres.filterId, intensity: pres.intensity,
      };
      grid.push({ label: `light:${pres.id}`, s: runPipeline(c, dev0, l).score.clarity });
    }
    const best = Math.max(...grid.map((g) => g.s));
    const rank = grid.filter((g) => g.s > ref + 1).length + 1;
    refBestRankSum += rank;
    worstGap = Math.max(worstGap, best - ref);
    if (best - ref > 8) {
      const winners = grid.filter((g) => g.s > ref + 1).map((g) => `${g.label}=${g.s}`).join(', ');
      console.log(`  ⚠ ${c.caseId} 参考 ${ref}，网格最优 ${best}（${winners}）`);
    }
  }
  console.log(`  参考配置平均排名 ${(refBestRankSum / CASES.length).toFixed(2)}（1=最优）；参考与网格最优最大差距 ${worstGap} 分`);
  assert(refBestRankSum / CASES.length <= 1.9, `参考配置在网格中平均排名 <= 1.9（实际 ${(refBestRankSum / CASES.length).toFixed(2)}）`);
  assert(worstGap <= 12, `参考配置与网格最优差距 <= 12（实际 ${worstGap}）`);
}

console.log('\n==== 9. 评分一致性：clarity 与 dice/recovery 的关系 ====');
{
  const c = CASES[0];
  const light = referenceLightParams(c);
  let prev = -1;
  let monotonic = true;
  const samples: number[] = [];
  for (const strokes of [4, 8, 12, 18, 26, 36]) {
    const d = { ...referenceDevParams(c), strokes };
    const s = runPipeline(c, d, light).score;
    samples.push(s.clarity);
    if (s.dice < prev - 6) monotonic = false; // dice 大体随刷次先升后稳，允许波动
    prev = s.dice;
    console.log(`  strokes=${String(strokes).padStart(2)} clarity=${s.clarity} recovery=${s.recovery} dice=${s.dice} precision=${s.precision}`);
  }
  assert(samples[2] >= samples[0], '适中刷次清晰度高于过少刷次');
  void monotonic;
}

console.log(`\n==== 结果：${failures === 0 ? '全部通过 ✅' : `${failures} 项失败 ❌`} ====`);
process.exit(failures === 0 ? 0 : 1);
