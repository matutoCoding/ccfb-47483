// 多波段光学成像模型（CPU 参考实现）。
// 与 src/gl/renderer.ts 的 GLSL 着色器使用同一套物理常量与参数语义：
// 波长->颜色、入射角/方位角几何、斜光 relief 增强、同轴均匀照明、紫外荧光激发-发射-滤光。
// 产出两部分：rgba 照片（展示/存档）与 observed 纹线响应场（评分唯一依据）。
import { GRID } from './types';
import type { LightParams, PhotoResult, PowderDef, Substrate } from './types';
import type { DevelopResult } from './types';
import { buildSubstrateTexture } from './substrate';
import { clamp, clamp01, hash2, smoothstep } from './rng';

const CX = GRID / 2;
const CY = GRID / 2 + 6;

/** 波长(nm) -> 近似 sRGB（经典 Dan Bruton 近似）；5500 表示白光 */
export function wavelengthToRGB(nm: number): [number, number, number] {
  if (nm >= 5500) return [1, 1, 1];
  let r = 0;
  let g = 0;
  let b = 0;
  if (nm >= 380 && nm <= 440) {
    r = -(nm - 440) / 60;
    b = 1;
  } else if (nm <= 490) {
    g = (nm - 440) / 50;
    b = 1;
  } else if (nm <= 510) {
    g = 1;
    b = -(nm - 510) / 20;
  } else if (nm <= 580) {
    r = (nm - 510) / 70;
    g = 1;
  } else if (nm <= 645) {
    r = 1;
    g = -(nm - 645) / 65;
  } else if (nm <= 780) {
    r = 1;
  } else if (nm < 380) {
    // 紫外：人眼不可见，给极弱紫调（主要靠荧光路径成像）
    r = 0.22;
    b = 0.5;
    g = 0.02;
  }
  let factor = 1;
  if (nm >= 380 && nm <= 420) factor = 0.3 + (0.7 * (nm - 380)) / 40;
  else if (nm > 700 && nm <= 780) factor = 0.3 + (0.7 * (780 - nm)) / 80;
  return [clamp01(r * factor), clamp01(g * factor), clamp01(b * factor)];
}

/** 长通滤光片在某波长的透过率 */
export function filterTransmission(cutoff: number, width: number, nm: number): number {
  if (cutoff <= 0) return 1;
  return smoothstep(cutoff - width / 2, cutoff + width / 2, nm);
}

/** 滤光片对 RGB 三波段中心(620/540/450nm)的通道透过率（GL 与 CPU 共用） */
export function filterVector(filterId: string, cutoff: number, width: number): [number, number, number] {
  if (filterId === 'none' || cutoff <= 0) return [1, 1, 1];
  return [
    filterTransmission(cutoff, width, 620),
    filterTransmission(cutoff, width, 540),
    filterTransmission(cutoff, width, 450),
  ];
}

function luma(c: [number, number, number]): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Sobel 梯度幅值（对场做归一化），返回 0..~1 */
function gradientMagnitude(field: Float32Array, scale: number): Float32Array {
  const out = new Float32Array(GRID * GRID);
  for (let y = 1; y < GRID - 1; y++) {
    for (let x = 1; x < GRID - 1; x++) {
      const i = y * GRID + x;
      const tl = field[i - GRID - 1];
      const t = field[i - GRID];
      const tr = field[i - GRID + 1];
      const l = field[i - 1];
      const r = field[i + 1];
      const bl = field[i + GRID - 1];
      const b = field[i + GRID];
      const br = field[i + GRID + 1];
      const gx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const gy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      out[i] = clamp01(Math.hypot(gx, gy) * scale);
    }
  }
  return out;
}

export interface OpticsContext {
  dev: DevelopResult;
  sub: Substrate;
  light: LightParams;
  powder: PowderDef;
  filterCutoff: number;
  filterWidth: number;
}

export function buildPhoto(ctx: OpticsContext): PhotoResult {
  const { dev, sub, light, powder } = ctx;
  const tex = buildSubstrateTexture(sub);
  const N = GRID * GRID;
  const rgba = new Uint8ClampedArray(N * 4);
  const observed = new Float32Array(N);

  const fv = filterVector(light.filterId, ctx.filterCutoff, ctx.filterWidth);
  const lc = wavelengthToRGB(light.wavelength);
  const theta = (light.angle * Math.PI) / 180;
  const az = (light.azimuth * Math.PI) / 180;
  const Lx = Math.sin(theta) * Math.cos(az);
  const Ly = Math.sin(theta) * Math.sin(az);
  const Lz = Math.max(0, Math.cos(theta));

  const reliefCoef = light.mode === 'oblique' ? 1 : light.mode === 'coaxial' ? 0.15 : 0;
  const ambient = light.mode === 'oblique' ? 0.16 : light.mode === 'coaxial' ? 0.34 : 0.05;
  const angleRelief = Math.sin(theta); // 掠射越强 relief 阴影越明显
  const irr = 0.55 + 0.45 * Lz; // 角度对整体照度的影响（保留环境底）

  // 荧光激发匹配 / 发射过片
  const excRatio = (light.wavelength - powder.excPeak) / powder.excWidth;
  const exc = powder.fluorescent ? Math.exp(-excRatio * excRatio) : 0;
  const emitLum = luma(powder.emitColor);
  const fluorGate = powder.fluorescent
    ? clamp01((powder.emitColor[0] * fv[0] + powder.emitColor[1] * fv[1] + powder.emitColor[2] * fv[2]) / Math.max(emitLum, 0.05))
    : 0;

  // 粉-底明度反差（经光源色与滤光片）
  const subMean: [number, number, number] = [0, 0, 0];
  let maskCount = 0;
  for (let i = 0; i < N; i += 7) {
    // 抽样估计印刷区内基底平均色（用纹理与掩膜近似：中心椭圆）
    const x = i % GRID;
    const y = (i / GRID) | 0;
    const e = ((x - CX) / 188) ** 2 + ((y - CY) / 214) ** 2;
    if (e < 1) {
      subMean[0] += tex.rgba[i * 4] / 255;
      subMean[1] += tex.rgba[i * 4 + 1] / 255;
      subMean[2] += tex.rgba[i * 4 + 2] / 255;
      maskCount++;
    }
  }
  subMean[0] /= maskCount;
  subMean[1] /= maskCount;
  subMean[2] /= maskCount;
  const subLitLum =
    0.2126 * subMean[0] * lc[0] * fv[0] +
    0.7152 * subMean[1] * lc[1] * fv[1] +
    0.0722 * subMean[2] * lc[2] * fv[2];
  const powLitLum =
    0.2126 * powder.bodyColor[0] * lc[0] * fv[0] +
    0.7152 * powder.bodyColor[1] * lc[1] * fv[1] +
    0.0722 * powder.bodyColor[2] * lc[2] * fv[2];
  const contrastDark = powder.fluorescent
    ? clamp01((subLitLum - powLitLum) / (subLitLum + 0.12))
    : clamp((subLitLum - powLitLum) / (subLitLum + 0.12), 0, 1);

  const sigGrad = gradientMagnitude(dev.sig, 2.6);
  const texGrad = gradientMagnitude(tex.height, 2.0);
  const shin = 6 + (1 - sub.roughness) * 220;
  const intensity = light.intensity;

  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const i = y * GRID + x;
      const o = i * 4;
      const sr = tex.rgba[o] / 255;
      const sg = tex.rgba[o + 1] / 255;
      const sb = tex.rgba[o + 2] / 255;

      // 纹线粉末微 relief 法线（用于斜光明暗）
      const gx = sigGrad[i];
      const gy = sigGrad[i]; // 梯度幅值仅用于信号；着色法线用邻域差分（下方近似）
      void gx;
      void gy;
      let nx = 0;
      let ny = 0;
      if (x > 0 && x < GRID - 1 && y > 0 && y < GRID - 1) {
        const hL = dev.sig[i - 1];
        const hR = dev.sig[i + 1];
        const hU = dev.sig[i - GRID];
        const hD = dev.sig[i + GRID];
        nx = -(hR - hL) * 2.4;
        ny = -(hD - hU) * 2.4;
      }
      const nLen = Math.hypot(nx, ny, 1);
      const Nx = nx / nLen;
      const Ny = ny / nLen;
      const Nz = 1 / nLen;
      const ndlPow = clamp01(Nx * Lx + Ny * Ly + Nz * Lz);

      // 基底（平面）照明 + Blinn-Phong 镜面
      const subShade = ambient + (1 - ambient) * Lz;
      let cr = sr * lc[0] * subShade;
      let cg = sg * lc[1] * subShade;
      let cb = sb * lc[2] * subShade;
      // H = normalize(L + V), V=(0,0,1)
      const hx = Lx;
      const hy = Ly;
      const hz = Lz + 1;
      const hl = Math.hypot(hx, hy, hz);
      const hNz = hz / hl;
      const spec = Math.pow(clamp01(hNz), shin) * sub.reflectivity * 0.85;
      cr += lc[0] * spec;
      cg += lc[1] * spec;
      cb += lc[2] * spec;

      // 粉末层覆盖
      const cCov = clamp01(dev.powder[i]);
      const sn = clamp01(dev.sig[i] / 1.15);
      const bn = clamp01(dev.bg[i] / 0.55);
      const powShade = ambient + (1 - ambient) * ndlPow;
      const pr = powder.bodyColor[0] * lc[0] * powShade;
      const pg = powder.bodyColor[1] * lc[1] * powShade;
      const pb = powder.bodyColor[2] * lc[2] * powShade;
      cr = cr * (1 - cCov) + pr * cCov;
      cg = cg * (1 - cCov) + pg * cCov;
      cb = cb * (1 - cCov) + pb * cCov;

      // 荧光发射（滤光前叠加，随后统一过滤光片通道）
      if (powder.fluorescent && exc > 0.001) {
        const emitAmt =
          (sn * 1.05 + bn * 0.22) * exc * powder.quantum * intensity * 1.35;
        cr += powder.emitColor[0] * emitAmt;
        cg += powder.emitColor[1] * emitAmt;
        cb += powder.emitColor[2] * emitAmt;
      }

      // 滤光片（相机端）
      cr *= fv[0];
      cg *= fv[1];
      cb *= fv[2];

      // 曝光 + 确定性传感器颗粒 + 暗角 + 色调映射
      cr *= intensity;
      cg *= intensity;
      cb *= intensity;
      const grain = (hash2(x, y, dev.seed + 3) - 0.5) * 0.03 * (0.7 + (light.mode === 'uv' ? 0.9 : 0.25));
      cr += grain;
      cg += grain;
      cb += grain;
      const vr = Math.hypot((x - CX) / 268, (y - CY) / 278);
      const vig = 1 - 0.16 * clamp01((vr - 0.72) / 0.5);
      cr *= vig;
      cg *= vig;
      cb *= vig;
      cr = cr / (1 + cr * 0.32);
      cg = cg / (1 + cg * 0.32);
      cb = cb / (1 + cb * 0.32);
      rgba[o] = Math.round(clamp01(Math.pow(cr, 0.96)) * 255);
      rgba[o + 1] = Math.round(clamp01(Math.pow(cg, 0.96)) * 255);
      rgba[o + 2] = Math.round(clamp01(Math.pow(cb, 0.96)) * 255);
      rgba[o + 3] = 255;

      // ---------------- 评分用：相机可提取的纹线响应场 ----------------
      const edge = clamp01(sigGrad[i] * 1.5);
      const reliefW = reliefCoef * angleRelief;
      let resp = 0;
      if (powder.fluorescent) {
        // 荧光路径：自发光，角度几何影响小；主导项 = 附着 × 激发匹配 × 过片率
        const fluor = sn * exc * powder.quantum * fluorGate * (0.8 + 0.4 * intensity) * 1.15;
        const fluorBg = bn * exc * powder.quantum * fluorGate * 0.55;
        resp = fluor + fluorBg * 0.6;
        // 荧光下斜光 relief 微弱附加
        resp += edge * reliefW * 0.12 * sn;
      } else {
        // 吸收型粉：粉-底明度反差 × 照度几何；斜光 relief 边缘增强
        const colorResp = (sn * 1.0 + bn * 0.9) * contrastDark * irr * 1.05;
        const edgeResp = edge * reliefW * contrastDark * (0.35 + 0.65 * sn) * 0.9;
        resp = colorResp + edgeResp;
      }
      // 客体微观纹理在斜光下产生的伪纹线干扰（粗糙/纤维/锈蚀/拉丝）
      const texInterf =
        clamp01(texGrad[i] * 2.0) * sub.roughness *
        (0.08 + 0.92 * angleRelief) * reliefCoef * 0.4;
      resp += texInterf;
      // 极轻确定性噪声
      resp += (hash2(x, y, dev.seed + 11) - 0.5) * 0.015;
      observed[i] = clamp01(resp);
    }
  }

  const dataUrl = typeof document !== 'undefined' ? rgbaToDataUrl(rgba) : '';

  return {
    rgba,
    dataUrl,
    observed,
    filterVec: fv,
    diagnostics: {
      contrastDark,
      excitation: exc,
      emissionGate: fluorGate,
      reliefGain: reliefCoef * angleRelief,
    },
  };
}

export function rgbaToDataUrl(rgba: Uint8ClampedArray): string {
  const canvas = document.createElement('canvas');
  canvas.width = GRID;
  canvas.height = GRID;
  const ctx = canvas.getContext('2d')!;
  const img = new ImageData(rgba, GRID, GRID);
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.88);
}

/** 把响应场渲染为灰度/热力 canvas（比对页叠加用） */
export function observedToCanvas(canvas: HTMLCanvasElement, observed: Float32Array, mode: 'gray' | 'heat' = 'gray'): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(GRID, GRID);
  for (let i = 0; i < GRID * GRID; i++) {
    const v = observed[i];
    const o = i * 4;
    if (mode === 'heat') {
      // 蓝->青->黄->红
      const t = v;
      img.data[o] = Math.round(255 * clamp01(t * 1.6 - 0.2));
      img.data[o + 1] = Math.round(255 * clamp01(1 - Math.abs(t - 0.5) * 2) * 0.9 + 40 * t);
      img.data[o + 2] = Math.round(255 * clamp01(1.2 - t * 1.6));
    } else {
      const g = Math.round(255 * clamp01(v * 1.15));
      img.data[o] = g;
      img.data[o + 1] = g;
      img.data[o + 2] = g;
    }
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
