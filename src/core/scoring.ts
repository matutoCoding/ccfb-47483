// 清晰度评分与纹线还原度量（与原始纹线真值同源、确定性）。
// 核心原则：综合清晰度分由“纹线还原程度”主导（权重 0.52），
// 其余对比度/完整度/洁净度也全部来自同一幅拍摄图的脊线响应，
// 因此同参数 => 同分数，且分数高低与纹线还原好坏单调一致。

import type { ScoreResult, PowderKind, LightingParams, DevelopParams, Specimen } from './types';
import type { FingerprintField } from './fingerprint';
import type { DevelopStats } from './powder';
import { clamp01 } from './rng';

export interface ScoringContext {
  powder: PowderKind;
  lighting: LightingParams;
  develop?: DevelopParams;
  specimen?: Specimen;
  developStats?: DevelopStats;
}

export interface ScoringOutput extends ScoreResult {
  N: number;
  /** 恢复出的二值脊线掩膜（与真值同网格、已对齐） */
  recovered: Uint8Array;
  /** 脊线响应图（极性校正后，正值=脊线信号） */
  signal: Float32Array;
  /** 每个真值纹线像素的平均响应（对比度原始单位） */
  gtMeanResponse: number;
  /** 评分管线诊断量 */
  diag: { threshold: number; bgP90: number; bgSigma: number; coverT: number };
}

/** 积分图盒式模糊（局部背景估计） */
function boxBackground(g: Float32Array, N: number, radius: number): Float32Array {
  const integral = new Float64Array((N + 1) * (N + 1));
  for (let y = 0; y < N; y++) {
    let rowSum = 0;
    for (let x = 0; x < N; x++) {
      rowSum += g[y * N + x];
      integral[(y + 1) * (N + 1) + (x + 1)] = integral[y * (N + 1) + (x + 1)] + rowSum;
    }
  }
  const out = new Float32Array(N * N);
  const r = radius;
  for (let y = 0; y < N; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(N - 1, y + r);
    for (let x = 0; x < N; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(N - 1, x + r);
      const xw = x1 - x0 + 1, yw = y1 - y0 + 1;
      const sum =
        integral[(y1 + 1) * (N + 1) + (x1 + 1)] -
        integral[y0 * (N + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (N + 1) + x0] +
        integral[y0 * (N + 1) + x0];
      out[y * N + x] = sum / (xw * yw);
    }
  }
  return out;
}

/** Otsu 阈值（确定性，256 直方图） */
function otsuThreshold(values: Float32Array, lo: number, hi: number): number {
  const hist = new Array(256).fill(0);
  for (const v of values) {
    const q = Math.max(0, Math.min(255, Math.round(((v - lo) / (hi - lo)) * 255)));
    hist[q]++;
  }
  const total = values.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, maxVar = -1, threshold = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) { maxVar = between; threshold = i; }
  }
  return lo + (threshold / 255) * (hi - lo);
}

/** 3×3 膨胀（容差匹配用） */
function dilate(mask: Uint8Array, N: number, iterations = 1): Uint8Array {
  let cur = mask;
  for (let it = 0; it < iterations; it++) {
    const next = new Uint8Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let v = 0;
        for (let dy = -1; dy <= 1 && !v; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= N) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= N) continue;
            if (cur[yy * N + xx]) { v = 1; break; }
          }
        }
        next[y * N + x] = v;
      }
    }
    cur = next;
  }
  return cur;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * (sorted.length - 1)));
  return sorted[idx];
}

export function scoreCapture(image: ImageData, gt: FingerprintField, ctx: ScoringContext): ScoringOutput {
  const N = gt.N;
  if (image.width !== N || image.height !== N) {
    // 尺寸不一致时按 N 重采样（理论上不会发生）
    throw new Error(`评分图像尺寸 ${image.width}x${image.height} 与纹线场 ${N} 不一致`);
  }
  const d = image.data;
  const g = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const o = i * 4;
    // 亮度（荧光绿对 G 敏感，加权后仍保留）
    g[i] = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
  }

  const bg = boxBackground(g, N, 8);
  const diff = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) diff[i] = g[i] - bg[i];

  // 极性：与真值纹线的相关性决定脊线在图中是更亮（荧光）还是更暗（黑粉）
  let corrBright = 0;
  let gtCount = 0;
  for (let i = 0; i < N * N; i++) {
    if (gt.binary[i] === 1) { corrBright += diff[i]; gtCount++; }
  }
  const polarity = corrBright >= 0 ? 1 : -1;
  const raw = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) raw[i] = polarity * diff[i];

  // 椭圆内统计：真值纹线像素 vs 远离纹线的真实背景（宽膨胀排除纹线间隙的边缘响应）
  const gtNear = dilate(gt.binary, N, 6);
  const bgValues: number[] = [];
  const gtValues: number[] = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const nx = (x + 0.5) / N, ny = (y + 0.5) / N;
      const e = ((nx - 0.5) / 0.40) ** 2 + ((ny - 0.52) / 0.46) ** 2;
      if (gt.binary[i] === 1) gtValues.push(raw[i]);
      else if (e <= 1.05 && gtNear[i] === 0) bgValues.push(raw[i]);
    }
  }
  bgValues.sort((a, b) => a - b);
  gtValues.sort((a, b) => a - b);
  const bgP90 = percentile(bgValues, 90);
  const bgMed = percentile(bgValues, 50);
  const absDev = bgValues.map((v) => Math.abs(v - bgMed)).sort((a, b) => a - b);
  const bgSigma = Math.max(4, 1.4826 * percentile(absDev, 50)); // 稳健噪声估计
  const gtMean = gtValues.reduce((s, v) => s + v, 0) / Math.max(1, gtValues.length);

  // 自适应阈值：Otsu 与稳健背景噪声（MAD）共同校准，并用真值脊线响应兜底，
  // 使低对比淡纹（如同轴光下的磁粉）也能被合理检出。
  const otsuT = otsuThreshold(raw, -30, 90);
  const noiseT = bgMed + 2.6 * bgSigma;
  let threshold = Math.max(noiseT, otsuT > 0 ? otsuT * 0.6 : 0, 7);
  threshold = Math.min(40, threshold);
  if (gtMean > 8) threshold = Math.min(threshold, gtMean * 0.6);
  const coverT = Math.max(9, threshold * 0.85);

  const recovered = new Uint8Array(N * N);
  const signal = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    signal[i] = clamp01(raw[i] / 26);
    if (raw[i] > threshold) recovered[i] = 1;
  }

  // ---- 容差 F1（双侧 1px 容差，兼容抗锯齿与轻微对齐误差）----
  const gtDil = dilate(gt.binary, N, 1);
  const recDil = dilate(recovered, N, 1);
  let tp = 0, fp = 0, fn = 0;
  for (let i = 0; i < N * N; i++) {
    if (recovered[i] === 1 && gtDil[i] === 1) tp++;
    else if (recovered[i] === 1 && gtDil[i] === 0) fp++;
    if (gt.binary[i] === 1 && recDil[i] === 0) fn++;
  }
  const precision = tp / Math.max(1, tp + fp);
  const recall = tp / Math.max(1, tp + fn); // 容差召回
  const f1 = (2 * precision * recall) / Math.max(1e-6, precision + recall);

  // 软还原：真值纹线位置的响应强度
  let softSum = 0, coverCount = 0, coverHit = 0;
  for (let i = 0; i < N * N; i++) {
    if (gt.binary[i] === 1) {
      softSum += clamp01(raw[i] / 26);
      if (raw[i] > coverT) coverHit++;
      coverCount++;
    }
  }
  const softRecall = softSum / Math.max(1, coverCount);
  const completeness = 100 * (coverHit / Math.max(1, coverCount));
  const ridgeRecovery = Math.round(100 * clamp01(0.45 * recall + 0.55 * softRecall));
  const ridgeF1 = Math.round(100 * f1);

  // 对比度（真值脊线平均响应映射）
  const contrast = Math.round(100 * clamp01((gtMean - 4) / 28));
  // 洁净度：以真实背景响应的稳健离散度（MAD→σ）为主，避免高反差脊线边缘振铃误伤
  const cleanliness = Math.round(100 * clamp01(1 - Math.max(0, bgSigma - 4) / 12));

  // 特征点召回
  let mHit = 0;
  const minR = 6;
  for (const m of gt.minutiae) {
    const mx = Math.round(m.x), my = Math.round(m.y), r = minR;
    let hit = false;
    for (let y = Math.max(0, my - r); y <= Math.min(N - 1, my + r) && !hit; y++) {
      for (let x = Math.max(0, mx - r); x <= Math.min(N - 1, mx + r); x++) {
        if (Math.hypot(x - mx, y - my) > r) continue;
        if (raw[y * N + x] > coverT || recovered[y * N + x] === 1) { hit = true; break; }
      }
    }
    if (hit) mHit++;
  }
  const minutiaRecall = Math.round(100 * (mHit / Math.max(1, gt.minutiae.length)));

  // ---- 综合清晰度：纹线还原主导，其余同源指标辅助 ----
  const clarity = Math.round(
    0.52 * ridgeRecovery +
    0.18 * contrast +
    0.15 * completeness +
    0.15 * cleanliness,
  );
  const grade: ScoreResult['grade'] = clarity >= 85 ? '优' : clarity >= 70 ? '良' : clarity >= 55 ? '中' : '差';

  const advice = buildAdvice({ clarity, ridgeRecovery, contrast, completeness, cleanliness, ridgeF1 }, ctx);

  return {
    clarity, ridgeRecovery, contrast, completeness, cleanliness, ridgeF1, minutiaRecall, grade, advice,
    N, recovered, signal, gtMeanResponse: gtMean,
    diag: { threshold: Math.round(threshold * 10) / 10, bgP90: Math.round(bgP90 * 10) / 10, bgSigma: Math.round(bgSigma * 10) / 10, coverT: Math.round(coverT * 10) / 10 },
  };
}

function buildAdvice(m: {
  clarity: number; ridgeRecovery: number; contrast: number; completeness: number; cleanliness: number; ridgeF1: number;
}, ctx: ScoringContext): string[] {
  const advice: string[] = [];
  const { powder, lighting, specimen, developStats } = ctx;
  const darkSpecimen = specimen ? (specimen.baseColor[0] < 0.12 && specimen.baseColor[1] < 0.12) : false;

  if (m.ridgeRecovery < 55 || m.completeness < 55) {
    if (developStats && developStats.ridgeCoverage < 0.55) {
      advice.push('纹线附着不足：增加刷显遍数、粉量或刷扫覆盖范围，使粉末充分落到残留物上。');
    } else if (lighting.mode === 'uv' && powder !== 'fluorescent') {
      advice.push('紫外拍摄需要荧光粉产生发光纹线；黑/磁粉在 365nm 下没有荧光信号，请改用荧光粉。');
    } else {
      advice.push('纹线还原偏低：检查粉末与客体是否匹配、刷压是否过轻，并尝试调整光照角度增强脊线响应。');
    }
  }
  if (m.cleanliness < 60) {
    advice.push('背景干扰/底灰较重：减少粉量与刷压，刷后用干净刷轻扫去除浮粉；粗糙纸张可降低刷压或改用荧光粉+滤光片。');
  }
  if (developStats && developStats.overBrush > 0.25) {
    advice.push('疑似过刷：刷压过高或遍数过多会磨断纹线、扩大底灰，建议降低压力、刷至清晰即停。');
  }
  if (m.contrast < 55 && lighting.mode === 'oblique' && lighting.angleDeg < 55) {
    advice.push('斜光角度不够掠射：把入射角调到 65°–82°，并改变方位角，让纹线凹凸产生阴影反差。');
  }
  if (lighting.mode === 'uv' && powder === 'fluorescent' && lighting.filter === 'none') {
    advice.push('荧光拍照应加装黄色(495)屏障滤光片：阻挡 365nm 激发光与纸张蓝背景，只保留 525nm 黄绿荧光。');
  }
  if (darkSpecimen && powder === 'black') {
    advice.push('深色客体上黑色碳粉色差极小：改用荧光粉+紫外+黄滤片，或磁性粉配合同轴/斜光。');
  }
  if (specimen?.material === 'paper' && powder !== 'fluorescent' && m.cleanliness < 70) {
    advice.push('纸张纤维多孔易吃粉：建议轻刷、少粉，或改用荧光粉并在紫外下用屏障滤光片分离背景荧光。');
  }
  if (m.clarity >= 85) {
    advice.push('显现与拍摄参数得当，纹线还原良好，可进入比对与考核提交。');
  } else if (advice.length === 0) {
    advice.push('整体可用但仍有提升空间：逐项调整粉末适配、刷显手法与光照滤光组合后重拍。');
  }
  // 去重并限制条数
  return Array.from(new Set(advice)).slice(0, 4);
}

/** dataURL -> 顶向下 ImageData（浏览器环境，用于历史记录复评/比对页） */
export function dataUrlToImageData(dataUrl: string, N = 512): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = N; c.height = N;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, N, N);
      resolve(ctx.getImageData(0, 0, N, N));
    };
    img.onerror = () => reject(new Error('照片加载失败'));
    img.src = dataUrl;
  });
}
