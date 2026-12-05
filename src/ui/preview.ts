// 显现过程 2D 预览合成：把粉末附着场与客体纹理合成为画布图像。
// 动画中间帧用原始 sig/bg 场快速合成；完成帧可用完整光学模型（中性检验光）出图。
import { GRID } from '../core/types';
import type { DevelopResult, PowderDef, Substrate } from '../core/types';
import { buildSubstrateTexture } from '../core/substrate';
import { hash2, clamp01 } from '../core/rng';

function ensureSize(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  if (canvas.width !== GRID) {
    canvas.width = GRID;
    canvas.height = GRID;
  }
  return canvas.getContext('2d')!;
}

/** 由场直接合成（动画帧） */
export function compositeFields(
  canvas: HTMLCanvasElement,
  sub: Substrate,
  sig: Float32Array,
  bg: Float32Array,
  powder: PowderDef,
  seed: number,
): void {
  const ctx = ensureSize(canvas);
  const tex = buildSubstrateTexture(sub);
  const img = ctx.createImageData(GRID, GRID);
  const pcol = powder.bodyColor;
  const coarse = powder.coarseness;
  for (let i = 0; i < GRID * GRID; i++) {
    const o = i * 4;
    const x = i % GRID;
    const y = (i / GRID) | 0;
    const grain = 1 + (hash2(x, y, seed + 5) - 0.5) * 0.28 * coarse;
    const c = clamp01((sig[i] * 1.05 + bg[i] * 0.85) * grain);
    // 粉末在纹线处堆厚时颜色更实
    const dens = clamp01(sig[i] / 1.1);
    const pr = pcol[0] * (0.85 + 0.15 * dens);
    const pg = pcol[1] * (0.85 + 0.15 * dens);
    const pb = pcol[2] * (0.85 + 0.15 * dens);
    img.data[o] = Math.round(tex.rgba[o] * (1 - c) + pr * 255 * c);
    img.data[o + 1] = Math.round(tex.rgba[o + 1] * (1 - c) + pg * 255 * c);
    img.data[o + 2] = Math.round(tex.rgba[o + 2] * (1 - c) + pb * 255 * c);
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

/** 完成态：直接把光学模型 RGBA 贴到画布 */
export function putRgba(canvas: HTMLCanvasElement, rgba: Uint8ClampedArray): void {
  const ctx = ensureSize(canvas);
  ctx.putImageData(new ImageData(rgba, GRID, GRID), 0, 0);
}

/** 统计纹线 GT 核心上的粉末覆盖率（显现页 KV 用） */
export function attachmentStats(dev: DevelopResult, gt: Float32Array): {
  corePx: number;
  coveredPx: number;
  coverage: number;
  meanSig: number;
} {
  let core = 0;
  let covered = 0;
  let sum = 0;
  for (let i = 0; i < GRID * GRID; i++) {
    if (gt[i] >= 0.6) {
      core++;
      sum += dev.sig[i];
      if (dev.sig[i] > 0.35) covered++;
    }
  }
  return {
    corePx: core,
    coveredPx: covered,
    coverage: core ? covered / core : 0,
    meanSig: core ? sum / core : 0,
  };
}
