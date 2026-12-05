// 客体表面程序化纹理：生成 GRID² RGBA 反照率纹理 + 微观高度场。
// CPU 光学模型与 WebGL2 着色器共用同一份纹理，保证所见即所测。
import { GRID } from './types';
import type { Substrate } from './types';
import { clamp01, fbm2, hash2, mulberry32, smoothstep } from './rng';

export interface SubstrateTexture {
  rgba: Uint8ClampedArray;
  /** 微观高度 0..1（用于斜光纹理干扰建模） */
  height: Float32Array;
  /** 拉丝/纤维主方向（弧度），供打光方位教学 */
  grainAngle: number;
}

const cache = new Map<string, SubstrateTexture>();

function mix3(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function buildSubstrateTexture(sub: Substrate): SubstrateTexture {
  const hit = cache.get(sub.id);
  if (hit) return hit;

  const rgba = new Uint8ClampedArray(GRID * GRID * 4);
  const height = new Float32Array(GRID * GRID);
  const rng = mulberry32(sub.textureSeed * 131 + 5);
  const grainAngle = rng() * Math.PI;
  const base = sub.color;

  // 锈色板
  const rustDark: [number, number, number] = [0.24, 0.1, 0.04];
  const rustMid: [number, number, number] = [0.5, 0.24, 0.08];
  const rustLight: [number, number, number] = [0.66, 0.38, 0.14];
  const ink: [number, number, number] = [0.12, 0.12, 0.13];

  const ca = Math.cos(grainAngle);
  const sa = Math.sin(grainAngle);

  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const i = y * GRID + x;
      const o = i * 4;
      let col: [number, number, number] = [base[0], base[1], base[2]];
      let h = 0.5;
      const nLarge = fbm2(x * 0.008, y * 0.008, sub.textureSeed, 4);
      const nFine = hash2(x, y, sub.textureSeed + 9);

      switch (sub.textureKind) {
        case 'smooth': {
          const v = (nLarge - 0.5) * 0.05 + (nFine - 0.5) * 0.012;
          col = [base[0] + v, base[1] + v, base[2] + v];
          h = 0.5 + (nFine - 0.5) * 0.05;
          break;
        }
        case 'coated': {
          const sheen = (nLarge - 0.5) * 0.04 + (nFine - 0.5) * 0.01;
          col = [base[0] + sheen, base[1] + sheen, base[2] + sheen * 1.05];
          h = 0.5 + (nFine - 0.5) * 0.08;
          break;
        }
        case 'frosted': {
          const g = fbm2(x * 0.12, y * 0.12, sub.textureSeed + 3, 3);
          const speck = nFine;
          const v = (g - 0.5) * 0.22 + (speck - 0.5) * 0.16;
          col = [base[0] + v, base[1] + v, base[2] + v];
          h = clamp01(0.35 + g * 0.5 + speck * 0.2);
          break;
        }
        case 'grain': {
          const g = fbm2(x * 0.16, y * 0.16, sub.textureSeed + 4, 3);
          const v = (g - 0.5) * 0.2 + (nFine - 0.5) * 0.18;
          col = [base[0] + v, base[1] + v, base[2] + v];
          h = clamp01(0.3 + g * 0.55 + nFine * 0.15);
          break;
        }
        case 'brushed': {
          // 沿 grainAngle 方向拉长的条纹：旋转坐标后，垂直方向高频
          const rx = x * ca + y * sa;
          const ry = -x * sa + y * ca;
          const streak = fbm2(rx * 0.015, ry * 0.9, sub.textureSeed + 6, 3);
          const lines = Math.sin(ry * 1.7 + fbm2(rx * 0.05, ry * 0.2, sub.textureSeed + 8, 2) * 6) * 0.5 + 0.5;
          const v = (streak - 0.5) * 0.16 + (lines - 0.5) * 0.07 + (nFine - 0.5) * 0.03;
          col = [base[0] + v, base[1] + v, base[2] + v];
          h = clamp01(0.5 + (streak - 0.5) * 0.4 + (lines - 0.5) * 0.25);
          break;
        }
        case 'fibrous': {
          // 纸张纤维：短而方向随机的细丝
          const fx = x * 0.05 + fbm2(x * 0.02, y * 0.02, sub.textureSeed + 11, 2) * 3;
          const fy = y * 0.12;
          const fiber = fbm2(fx * 0.6, fy * 2.2, sub.textureSeed + 12, 3);
          const v = (fiber - 0.5) * 0.18 + (nFine - 0.5) * 0.1;
          col = [base[0] + v * 1.02, base[1] + v, base[2] + v * 0.92];
          h = clamp01(0.4 + fiber * 0.5 + nFine * 0.1);
          break;
        }
        case 'print': {
          // 报纸：纤维底 + 网点 + 文字状墨点
          const fiber = fbm2(x * 0.08, y * 0.2, sub.textureSeed + 12, 3);
          let col0 = [base[0] + (fiber - 0.5) * 0.14, base[1] + (fiber - 0.5) * 0.14, base[2] + (fiber - 0.5) * 0.12];
          // 半色调网点
          const dotX = (x % 7) - 3.5;
          const dotY = (y % 7) - 3.5;
          const dot = Math.hypot(dotX, dotY);
          const halftone = smoothstep(1.6, 0.6, dot) * (0.5 + 0.5 * hash2(Math.floor(x / 7), Math.floor(y / 7), sub.textureSeed));
          // 文字行：周期性墨带
          const lineBand = ((y + Math.floor(hash2(0, Math.floor(y / 14), sub.textureSeed) * 4) * 0) % 14);
          const textRow = lineBand < 3 && hash2(Math.floor(x / 6), Math.floor(y / 14), sub.textureSeed + 21) > 0.35 ? 0.8 : 0;
          const inkAmt = clamp01(halftone * 0.5 + textRow * 0.7 + (nFine > 0.93 ? 0.5 : 0));
          col = mix3(col0 as [number, number, number], ink, inkAmt * 0.8);
          h = clamp01(0.45 + (fiber - 0.5) * 0.3 - inkAmt * 0.2);
          break;
        }
        case 'rust': {
          const blotch = fbm2(x * 0.02, y * 0.02, sub.textureSeed + 14, 5);
          const pit = fbm2(x * 0.14, y * 0.14, sub.textureSeed + 15, 3);
          let c = mix3(rustDark, rustMid, smoothstep(0.3, 0.65, blotch));
          c = mix3(c, rustLight, smoothstep(0.62, 0.85, blotch) * 0.7);
          const pits = smoothstep(0.62, 0.8, pit);
          c = mix3(c, rustDark, pits * 0.6);
          const v = (nFine - 0.5) * 0.12;
          col = [c[0] + v, c[1] + v, c[2] + v];
          h = clamp01(0.3 + blotch * 0.5 + pit * 0.25 - pits * 0.2);
          break;
        }
      }

      rgba[o] = Math.round(clamp01(col[0]) * 255);
      rgba[o + 1] = Math.round(clamp01(col[1]) * 255);
      rgba[o + 2] = Math.round(clamp01(col[2]) * 255);
      rgba[o + 3] = 255;
      height[i] = h;
    }
  }

  const tex: SubstrateTexture = { rgba, height, grainAngle };
  cache.set(sub.id, tex);
  return tex;
}
