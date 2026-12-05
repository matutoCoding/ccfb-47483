// 清晰度评分：把「相机捕获的纹线响应场」二值化后与原始纹线 GT 逐像素比对。
// 评分主权重直接来自纹线重叠（Dice/召回），因此清晰度分数与纹线还原程度结构性一致、可复现。
import { GRID } from './types';
import type { DevelopResult, LightParams, PowderDef, ScoreResult, Substrate } from './types';
import { clamp01 } from './rng';

/** 原始纹线场二值化阈值：取纹线核心区（图章内核=1 的区域）作为比对真值，
 *  与相机响应二值图比较时避免软边造成的系统性漏检。 */
export const RIDGE_GT_THRESHOLD = 0.6;

/** Otsu 自动阈值（仅在印刷掩膜区域内统计） */
export function otsuThreshold(values: Float32Array, mask: Float32Array): number {
  const bins = 256;
  const hist = new Array<number>(bins).fill(0);
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    if (mask[i] > 0.5) {
      const b = Math.min(bins - 1, Math.max(0, Math.floor(clamp01(values[i]) * bins)));
      hist[b]++;
      total++;
    }
  }
  if (total === 0) return 0.5;
  let sum = 0;
  for (let b = 0; b < bins; b++) sum += b * hist[b];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 0.5;
  for (let b = 0; b < bins; b++) {
    wB += hist[b];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += b * hist[b];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      threshold = (b + 0.5) / bins;
    }
  }
  return threshold;
}

export interface ScoreInput {
  gt: Float32Array; // 原始纹线场
  mask: Float32Array; // 印刷掩膜
  observed: Float32Array; // 捕获响应场
  dev: DevelopResult;
  powder: PowderDef;
  sub: Substrate;
  light: LightParams;
}

export function scoreCapture(input: ScoreInput): ScoreResult {
  const { gt, mask, observed, dev, powder, sub, light } = input;
  const threshold = otsuThreshold(observed, mask);

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let gtSum = 0;
  let obsOnGt = 0;
  let obsOffGt = 0;
  let offCount = 0;
  let gradOnRidge = 0;
  let gradCount = 0;

  // 响应场梯度（锐度）
  const grad = new Float32Array(GRID * GRID);
  for (let y = 1; y < GRID - 1; y++) {
    for (let x = 1; x < GRID - 1; x++) {
      const i = y * GRID + x;
      const gx = observed[i + 1] - observed[i - 1];
      const gy = observed[i + GRID] - observed[i - GRID];
      grad[i] = Math.hypot(gx, gy);
    }
  }

  for (let i = 0; i < GRID * GRID; i++) {
    if (mask[i] <= 0.5) continue;
    const g = gt[i] >= RIDGE_GT_THRESHOLD;
    const r = observed[i] >= threshold;
    if (g) {
      gtSum++;
      obsOnGt += observed[i];
      gradOnRidge += grad[i];
      gradCount++;
      if (r) tp++;
      else fn++;
    } else {
      obsOffGt += observed[i];
      offCount++;
      if (r) fp++;
    }
  }

  const recall = gtSum > 0 ? tp / gtSum : 0; // 纹线还原率
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const dice = tp * 2 / (tp * 2 + fp + fn || 1);
  const meanOn = gtSum > 0 ? obsOnGt / gtSum : 0;
  const meanOff = offCount > 0 ? obsOffGt / offCount : 0;
  const contrastNorm = clamp01((meanOn - meanOff) / 0.55);
  const sharpNorm = clamp01((gradCount > 0 ? gradOnRidge / gradCount : 0) / 0.12);

  // 综合清晰度：纹线重叠占主导（75%），对比度/锐度为辅
  const clarityRaw = 0.5 * dice + 0.25 * recall + 0.15 * contrastNorm + 0.1 * sharpNorm;
  const clarity = Math.round(clamp01(clarityRaw) * 100);
  const recovery = Math.round(recall * 100);
  const dice100 = Math.round(dice * 100);
  const precision100 = Math.round(precision * 100);
  const contrast100 = Math.round(contrastNorm * 100);
  const sharp100 = Math.round(sharpNorm * 100);

  const grade: ScoreResult['grade'] =
    clarity >= 88 ? 'A' : clarity >= 75 ? 'B' : clarity >= 60 ? 'C' : clarity >= 45 ? 'D' : 'E';

  const advice = buildAdvice({
    recall, precision, contrastNorm, sharpNorm, clarity, dev, powder, sub, light, threshold,
  });

  return {
    clarity,
    recovery,
    dice: dice100,
    precision: precision100,
    contrast: contrast100,
    sharpness: sharp100,
    threshold: Math.round(threshold * 1000) / 1000,
    missed: fn,
    falsePositive: fp,
    grade,
    advice,
  };
}

interface AdviceCtx {
  recall: number;
  precision: number;
  contrastNorm: number;
  sharpNorm: number;
  clarity: number;
  dev: DevelopResult;
  powder: PowderDef;
  sub: Substrate;
  light: LightParams;
  threshold: number;
}

function buildAdvice(c: AdviceCtx): string[] {
  const tips: string[] = [];
  const { recall, precision, contrastNorm, sharpNorm, dev, powder, sub, light } = c;

  if (recall < 0.55) {
    tips.push('纹线还原率偏低：残留纹线附着的粉末不足。可适当增加刷次/压力，或换用附着更强的磁性粉；老旧指纹应优先磁性粉 + 高匹配光源。');
  } else if (recall < 0.75) {
    tips.push('部分纹线断裂：遗留时间较长或刷显覆盖不均，建议增加 2–4 个扫刷行程并保持方向覆盖整个印痕。');
  }

  if (precision < 0.6) {
    tips.push('背景误报偏多（粉末污染/客体纹理干扰）：降低压力、减少刷次，改用细颗粒磁性粉；粗糙/纤维客体优先同轴光或荧光方案。');
  } else if (precision < 0.78) {
    tips.push('背景有散粉或纹理噪点：轻扫去除浮粉，压力保持在 0.3–0.5，避免重刷。');
  }

  if (contrastNorm < 0.35) {
    if (!powder.fluorescent) {
      tips.push(`粉-底明度反差不足（${sub.materialLabel}底色与${powder.name}接近）：改用荧光粉并选择与粉种匹配的激发波长和截止滤光片，或改用反差更大的粉种。`);
    } else {
      tips.push('荧光信号弱：检查激发波长是否对准粉的激发峰、滤光片截止波长是否低于发射峰（如绿粉勿用 600nm 红滤光），并在暗场拍摄。');
    }
  }

  if (sharpNorm < 0.4) {
    if (dev.wear > 0.35) {
      tips.push('纹线发糊：过刷/重压导致粉末蹭散（过刷损伤指数偏高）。减少刷次、降低压力，刷角保持 45°–65°。');
    } else if (light.mode === 'oblique' && (light.angle < 45 || light.angle > 78)) {
      tips.push('斜光角度不在最佳掠射区间：入射角（相对法线）建议 60°–72°，并调整方位角避开反光与纹理走向。');
    } else {
      tips.push('锐度不足：调整光入射角增强纹线 relief 阴影，或适当提高曝光/光强后重新拍摄。');
    }
  }

  // 粉-客体-光法匹配的专项提示
  if (powder.category === 'black' && (sub.color[0] + sub.color[1] + sub.color[2]) / 3 < 0.22) {
    tips.push('深色客体上使用黑色粉天生反差低，教学上应切换荧光粉 + 紫外/短波光 + 截止滤光片。');
  }
  if (sub.textureKind === 'print' && light.mode === 'oblique') {
    tips.push('报纸印刷面在斜光下网点与纤维 relief 会形成伪纹线，可尝试同轴光均匀照明或荧光法分离。');
  }
  if (sub.textureKind === 'brushed' && light.mode === 'oblique') {
    tips.push('拉丝金属上注意斜光方位角应大致垂直于拉丝方向，否则纹理条纹会干扰纹线。');
  }
  if (light.mode === 'uv' && !powder.fluorescent) {
    tips.push('紫外拍法需要荧光粉才有发光信号；普通黑/磁性粉在紫外下仍只靠反射，应切换粉种。');
  }
  if (tips.length === 0) {
    tips.push('参数组合优秀：纹线连续、背景干净、反差充分，可作为该客体的标准操作参数保存/提交考核。');
  }
  return tips.slice(0, 4);
}

/** 供比对页绘制叠加图：返回分类像素（0 背景, 1 一致, 2 漏检, 3 误报） */
export function buildOverlay(gt: Float32Array, mask: Float32Array, observed: Float32Array, threshold: number): Uint8Array {
  const out = new Uint8Array(GRID * GRID);
  for (let i = 0; i < GRID * GRID; i++) {
    if (mask[i] <= 0.5) continue;
    const g = gt[i] >= RIDGE_GT_THRESHOLD;
    const r = observed[i] >= threshold;
    if (g && r) out[i] = 1;
    else if (g && !r) out[i] = 2;
    else if (!g && r) out[i] = 3;
  }
  return out;
}
