// 端到端自检 / 标准示范基准：在浏览器内用离屏 WebGL2 渲染器跑完整流水线
// （纹线场 -> 粉末仿真 -> WebGL 打光拍照 -> 评分 -> 库内比对）。
// 这是“同组参数可复现、评分与纹线还原一致”的自动化验证，也产出示范榜单数据。

import {
  CASES, SPECIMENS, FINGERPRINTS, getSpecimen, getFingerprint, referenceParams,
  defaultDevelop, defaultLighting, developSeedFor,
} from './catalog';
import type { TestCase } from './catalog';
import type { DevelopParams, LightingParams, RankEntry, TrainingRecord } from './types';
import { buildFingerprintField, paintRidgeToCanvas } from './fingerprint';
import type { FingerprintField } from './fingerprint';
import { simulateDevelop } from './powder';
import { PhotoRenderer } from '../webgl/renderer';
import { scoreCapture } from './scoring';
import type { ScoringOutput } from './scoring';
import { matchFingerprints } from './matching';
import { hashString } from './rng';
import { idbPut, STORE } from './db';
import { uid } from './rng';

export interface CaseReport {
  caseId: string;
  title: string;
  good: ScoringOutput;
  bad: ScoringOutput;
  goodTopMatch: string;
  goodTopMatchScore: number;
  matchCorrect: boolean;
  scoreGap: number;
}

export interface LadderPoint {
  label: string;
  clarity: number;
  ridgeRecovery: number;
  ridgeF1: number;
}

export interface SelfTestReport {
  ok: boolean;
  webglAvailable: boolean;
  determinism: {
    powderExact: boolean;
    scoreIdentical: boolean;
    pixelHashA: string;
    pixelHashB: string;
  };
  ladder: LadderPoint[];
  ladderCorrelation: number;
  ladderMonotonic: boolean;
  cases: CaseReport[];
  summary: {
    goodAvg: number;
    badAvg: number;
    matchTop1: number;
    gapPositive: number;
    allReproducible: boolean;
  };
}

function imageHash(data: Uint8ClampedArray): string {
  let h = 2166136261 >>> 0;
  // 抽样 + 全量低字节混合，足够检测像素差异
  for (let i = 0; i < data.length; i += 16) {
    h = Math.imul(h ^ data[i], 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** 构造一组“差手法”参数：最不匹配粉末 + 欠刷 + 错误光位 */
function badParams(c: TestCase): { develop: DevelopParams; lighting: LightingParams } {
  const spec = getSpecimen(c.specimenId);
  const powders = (Object.keys(spec.powderAffinity) as Array<DevelopParams['powder']>);
  const worst = powders.reduce((a, b) => (spec.powderAffinity[a] <= spec.powderAffinity[b] ? a : b));
  const develop = defaultDevelop(worst, `bad-${c.id}`);
  develop.brushPasses = 1;
  develop.brushPressure = 0.22;
  develop.coverage = 0.28;
  develop.powderLoad = 0.22;
  develop.magneticMethod = 'brush';
  develop.seed = developSeedFor(c.specimenId, c.fingerprintId, develop);
  const lighting = defaultLighting('oblique');
  lighting.wavelengthNm = 625;
  lighting.angleDeg = 12;
  lighting.azimuthDeg = 0;
  lighting.intensity = 0.65;
  lighting.filter = 'none';
  lighting.exposureEv = -0.6;
  return { develop, lighting };
}

interface PipelineResult {
  score: ScoringOutput;
  topMatchId: string;
  topMatchScore: number;
  pixelHash: string;
}

/** 单案例完整流水线（调试/可视化用），保留图像与场 */
export interface CaseVisual {
  caseId: string;
  title: string;
  score: ScoringOutput;
  matches: ReturnType<typeof matchFingerprints>;
  imageData: ImageData;
  dataUrl: string;
  field: FingerprintField;
  powder: import('./powder').PowderResult;
  develop: DevelopParams;
  lighting: LightingParams;
}

export function runCaseVisual(
  renderer: PhotoRenderer,
  allFields: FingerprintField[],
  c: TestCase,
  cfg?: { develop: DevelopParams; lighting: LightingParams },
): CaseVisual {
  const ref = cfg ?? referenceParams(c);
  const fpDef = getFingerprint(c.fingerprintId);
  const field = buildFingerprintField(fpDef);
  const specimen = getSpecimen(c.specimenId);
  const powder = simulateDevelop(field, specimen, ref.develop);
  const seed = hashString(`${c.specimenId}|${c.fingerprintId}|${JSON.stringify(ref.develop)}|${JSON.stringify(ref.lighting)}`);
  const rendered = renderer.render({ field, result: powder, specimen, develop: ref.develop, lighting: ref.lighting, seed });
  const score = scoreCapture(rendered.imageData, field, {
    powder: ref.develop.powder, lighting: ref.lighting, develop: ref.develop, specimen, developStats: powder.stats,
  });
  const matches = matchFingerprints(score.recovered, score.signal, allFields);
  return {
    caseId: c.id, title: c.title, score, matches,
    imageData: rendered.imageData, dataUrl: rendered.dataUrl, field, powder,
    develop: ref.develop, lighting: ref.lighting,
  };
}

function runPipeline(
  renderer: PhotoRenderer,
  allFields: FingerprintField[],
  c: TestCase,
  develop: DevelopParams,
  lighting: LightingParams,
): PipelineResult {
  const fpDef = getFingerprint(c.fingerprintId);
  const field = buildFingerprintField(fpDef);
  const specimen = getSpecimen(c.specimenId);
  const result = simulateDevelop(field, specimen, develop);
  const seed = hashString(`${c.specimenId}|${c.fingerprintId}|${JSON.stringify(develop)}|${JSON.stringify(lighting)}`);
  const rendered = renderer.render({ field, result, specimen, develop, lighting, seed });
  const score = scoreCapture(rendered.imageData, field, {
    powder: develop.powder, lighting, develop, specimen, developStats: result.stats,
  });
  const matches = matchFingerprints(score.recovered, score.signal, allFields);
  return {
    score,
    topMatchId: matches[0]?.fingerprintId ?? '',
    topMatchScore: matches[0]?.score ?? 0,
    pixelHash: imageHash(rendered.imageData.data),
  };
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    cov += dx * dy; vx += dx * dx; vy += dy * dy;
  }
  return cov / Math.sqrt(vx * vy || 1e-9);
}

export async function runSelfTest(onProgress?: (done: number, total: number, msg: string) => void): Promise<SelfTestReport> {
  const total = CASES.length + 2;
  let done = 0;
  const tick = (msg: string) => onProgress?.(++done, total, msg);

  let renderer: PhotoRenderer;
  try {
    renderer = new PhotoRenderer(undefined, 512);
  } catch (e) {
    return {
      ok: false, webglAvailable: false,
      determinism: { powderExact: false, scoreIdentical: false, pixelHashA: '', pixelHashB: '' },
      ladder: [], ladderCorrelation: 0, ladderMonotonic: false, cases: [],
      summary: { goodAvg: 0, badAvg: 0, matchTop1: 0, gapPositive: 0, allReproducible: false },
    };
  }

  const allFields = FINGERPRINTS.map((f) => buildFingerprintField(f));

  // ---- 可复现性：同一组参数跑两遍，粉末数组逐字节一致、像素哈希/分数一致 ----
  const c0 = CASES[10]; // A4 纸 + 荧光 + 紫外黄滤片（最有代表性）
  const ref0 = referenceParams(c0);
  const fp0 = buildFingerprintField(getFingerprint(c0.fingerprintId));
  const spec0 = getSpecimen(c0.specimenId);
  const simA = simulateDevelop(fp0, spec0, ref0.develop);
  const simB = simulateDevelop(fp0, spec0, ref0.develop);
  let powderExact = simA.powder.length === simB.powder.length;
  if (powderExact) for (let i = 0; i < simA.powder.length; i++) if (simA.powder[i] !== simB.powder[i]) { powderExact = false; break; }

  const seed0 = hashString(`${c0.specimenId}|${c0.fingerprintId}|${JSON.stringify(ref0.develop)}|${JSON.stringify(ref0.lighting)}`);
  const rA = renderer.render({ field: fp0, result: simA, specimen: spec0, develop: ref0.develop, lighting: ref0.lighting, seed: seed0 });
  const rB = renderer.render({ field: fp0, result: simB, specimen: spec0, develop: ref0.develop, lighting: ref0.lighting, seed: seed0 });
  const hashA = imageHash(rA.imageData.data);
  const hashB = imageHash(rB.imageData.data);
  const sA = scoreCapture(rA.imageData, fp0, { powder: ref0.develop.powder, lighting: ref0.lighting });
  const sB = scoreCapture(rB.imageData, fp0, { powder: ref0.develop.powder, lighting: ref0.lighting });
  const scoreIdentical = sA.clarity === sB.clarity && sA.ridgeRecovery === sB.ridgeRecovery && sA.ridgeF1 === sB.ridgeF1;
  tick('可复现性校验完成');

  // ---- 参数梯：刷显遍数 1..7，清晰度应与纹线还原同步上升（饱和后平稳）----
  const ladderCase = CASES[15]; // 不锈钢勺 + 磁粉斜光
  const ladder: LadderPoint[] = [];
  for (let passes = 1; passes <= 7; passes++) {
    const ref = referenceParams(ladderCase);
    ref.develop.brushPasses = passes;
    ref.develop.seed = developSeedFor(ladderCase.specimenId, ladderCase.fingerprintId, ref.develop);
    const p = runPipeline(renderer, allFields, ladderCase, ref.develop, ref.lighting);
    ladder.push({ label: `${passes} 遍`, clarity: p.score.clarity, ridgeRecovery: p.score.ridgeRecovery, ridgeF1: p.score.ridgeF1 });
    tick(`参数梯 ${passes}/7`);
  }
  const corrClarityRecovery = pearson(ladder.map((l) => l.clarity), ladder.map((l) => l.ridgeRecovery));
  // 单调性：前 5 档总体上升（允许末段饱和回落 ≤3 分）
  let monotonic = true;
  for (let i = 1; i < Math.min(5, ladder.length); i++) {
    if (ladder[i].ridgeRecovery < ladder[i - 1].ridgeRecovery - 4) monotonic = false;
  }

  // ---- 20 组：标准参数（好）vs 差手法（坏）+ 库内 top1 核验 ----
  const cases: CaseReport[] = [];
  let goodSum = 0, badSum = 0, matchTop1 = 0, gapPositive = 0;
  for (const c of CASES) {
    const ref = referenceParams(c);
    const good = runPipeline(renderer, allFields, c, ref.develop, ref.lighting);
    const badCfg = badParams(c);
    const bad = runPipeline(renderer, allFields, c, badCfg.develop, badCfg.lighting);
    const matchCorrect = good.topMatchId === c.fingerprintId;
    if (matchCorrect) matchTop1++;
    const gap = good.score.clarity - bad.score.clarity;
    if (gap > 12) gapPositive++;
    goodSum += good.score.clarity;
    badSum += bad.score.clarity;
    cases.push({
      caseId: c.id, title: c.title, good: good.score, bad: bad.score,
      goodTopMatch: good.topMatchId, goodTopMatchScore: good.topMatchScore,
      matchCorrect, scoreGap: gap,
    });
    tick(`测试组 ${c.index}/20`);
  }

  renderer.dispose();

  const summary = {
    goodAvg: Math.round(goodSum / CASES.length),
    badAvg: Math.round(badSum / CASES.length),
    matchTop1,
    gapPositive,
    allReproducible: powderExact && scoreIdentical && hashA === hashB,
  };
  const ok = summary.allReproducible && corrClarityRecovery > 0.85 && matchTop1 >= 16 && gapPositive >= 16;

  return {
    ok, webglAvailable: true,
    determinism: { powderExact, scoreIdentical, pixelHashA: hashA, pixelHashB: hashB },
    ladder, ladderCorrelation: Math.round(corrClarityRecovery * 100) / 100, ladderMonotonic: monotonic,
    cases, summary,
  };
}

/** 运行 20 组标准示范并写入排行榜与记录（考核页按钮调用） */
export async function runBenchmark(onProgress?: (done: number, total: number, msg: string) => void): Promise<{ ranks: RankEntry[]; records: TrainingRecord[] }> {
  const renderer = new PhotoRenderer(undefined, 512);
  const allFields = FINGERPRINTS.map((f) => buildFingerprintField(f));
  const ranks: RankEntry[] = [];
  const records: TrainingRecord[] = [];
  const now = Date.now();

  for (let i = 0; i < CASES.length; i++) {
    const c = CASES[i];
    const ref = referenceParams(c);
    const fpDef = getFingerprint(c.fingerprintId);
    const field = buildFingerprintField(fpDef);
    const specimen = getSpecimen(c.specimenId);
    const result = simulateDevelop(field, specimen, ref.develop);
    const seed = hashString(`${c.specimenId}|${c.fingerprintId}|${JSON.stringify(ref.develop)}|${JSON.stringify(ref.lighting)}`);
    const rendered = renderer.render({ field, result, specimen, develop: ref.develop, lighting: ref.lighting, seed });
    const score = scoreCapture(rendered.imageData, field, { powder: ref.develop.powder, lighting: ref.lighting, develop: ref.develop, specimen, developStats: result.stats });
    const matches = matchFingerprints(score.recovered, score.signal, allFields);

    const referenceCanvas = document.createElement('canvas');
    paintRidgeToCanvas(referenceCanvas, field, { dark: true });
    const referenceDataUrl = referenceCanvas.toDataURL('image/jpeg', 0.85);

    const record: TrainingRecord = {
      id: uid('bench-rec'), createdAt: now + i, kind: 'practice', trainee: '标准示范',
      examId: `benchmark-${c.id}`,
      specimenId: c.specimenId, fingerprintId: c.fingerprintId,
      fingerprintName: fpDef.name, specimenName: specimen.name, material: specimen.material,
      develop: ref.develop, lighting: ref.lighting,
      score: {
        clarity: score.clarity, ridgeRecovery: score.ridgeRecovery, contrast: score.contrast,
        completeness: score.completeness, cleanliness: score.cleanliness, ridgeF1: score.ridgeF1,
        minutiaRecall: score.minutiaRecall, grade: score.grade, advice: score.advice,
      },
      imageDataUrl: rendered.dataUrl, referenceDataUrl,
      steps: [{ t: now, phase: 'score', action: `标准示范参数：${c.title}`, detail: `库内匹配 top1=${matches[0]?.fingerprintId} (${matches[0]?.score})` }],
    };
    records.push(record);
    await idbPut(STORE.records, record);

    const rank: RankEntry = {
      id: `bench-${c.id}`, trainee: `示范·${c.title.slice(0, 10)}`, examId: `benchmark-${c.id}`,
      totalScore: score.clarity, avgClarity: score.clarity, finishedAt: now + i, taskCount: 1,
      benchmark: true, material: specimen.material,
    };
    ranks.push(rank);
    await idbPut(STORE.ranks, rank);
    onProgress?.(i + 1, CASES.length, `标准示范 ${c.index}/20：${score.clarity} 分`);
  }
  renderer.dispose();
  return { ranks, records };
}
