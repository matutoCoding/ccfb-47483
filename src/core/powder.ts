// 粉末附着仿真（自己写的核心物理-经验模型）：
//  - 残留物场（沿纹线的汗液油脂）决定粉末选择性附着；
//  - 每一遍刷显由确定性的刷扫路径 + 刷毛条带足迹驱动；
//  - 背景滞留受材质粗糙度/孔隙与粉末背景滞留系数影响；
//  - 刷扫同时带走松散底灰；高压多遍会磨损纹线粉（过刷）；
//  - 磁性粉可用磁棒悬扫：无刷毛机械作用、覆盖更柔、背景更干净。
// 全部随机量来自 params.seed 派生的 PRNG，同参数 => 同结果（含逐像素数组）。

import type { DevelopParams, Specimen, PowderKind } from './types';
import { POWDER_META } from './catalog';
import type { FingerprintField } from './fingerprint';
import { mulberry32, hashString, valueNoise2D, clamp01 } from './rng';

export interface StrokePath {
  /** 归一化路径点（动画笔刷游标用） */
  pts: Array<[number, number]>;
  /** 刷带半宽（归一化） */
  halfWidth: number;
  magnetic?: boolean;
}

export interface DevelopStats {
  /** 纹线区粉末平均密度 */
  ridgePowderMean: number;
  /** 非纹线区底灰平均密度 */
  bgDustMean: number;
  /** 纹线像素达到有效显影的比例 */
  ridgeCoverage: number;
  /** 底灰像素比例（干扰） */
  bgDustRatio: number;
  /** 过刷损伤指数 0..1 */
  overBrush: number;
}

export interface PowderResult {
  N: number;
  powder: Float32Array;
  dust: Float32Array;
  params: DevelopParams;
  specimenId: string;
  stats: DevelopStats;
  /** 逐像素校验和（复现比对用） */
  checksum: number;
  /** 每一遍的刷扫路径（过程动画） */
  pathsByPass: StrokePath[][];
}

export class DevelopSim {
  readonly N: number;
  readonly powder: Float32Array;
  readonly dust: Float32Array;
  readonly pathsByPass: StrokePath[][] = [];
  private appliedPasses = 0;

  constructor(
    readonly field: FingerprintField,
    private specimen: Specimen,
    readonly params: DevelopParams,
  ) {
    this.N = field.N;
    this.powder = new Float32Array(this.N * this.N);
    this.dust = new Float32Array(this.N * this.N);
  }

  /** 生成第 p 遍的刷扫路径（确定性） */
  private buildPassPaths(p: number): StrokePath[] {
    const { params, specimen } = this;
    const rng = mulberry32(params.seed ^ Math.imul(p + 1, 0x9e3779b9) ^ hashString(specimen.id));
    const paths: StrokePath[] = [];
    const magneticWand = params.powder === 'magnetic' && params.magneticMethod === 'wand';

    if (magneticWand) {
      // 磁棒：宽幅柔和悬扫，2~3 条大扫描带 + 环形移动
      const bands = 2 + Math.round(params.coverage * 2);
      const baseAng = rng() * Math.PI;
      for (let k = 0; k < bands; k++) {
        const ang = baseAng + (k % 2) * (Math.PI / 2) + (rng() - 0.5) * 0.3;
        const off = -0.32 + (0.64 * (k + 0.5)) / bands + (rng() - 0.5) * 0.05;
        const hw = 0.085 + params.coverage * 0.05;
        paths.push(this.sweepPath(ang, off, hw, rng, true));
      }
      // 一个环形盘旋路径
      const ring: Array<[number, number]> = [];
      const cx = 0.5 + (rng() - 0.5) * 0.08;
      const cy = 0.52 + (rng() - 0.5) * 0.08;
      const rr = 0.16 + rng() * 0.08;
      for (let i = 0; i <= 60; i++) {
        const a = (i / 60) * Math.PI * 2.2;
        const rad = rr * (0.7 + 0.3 * (i / 60));
        ring.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad * 0.9]);
      }
      paths.push({ pts: ring, halfWidth: 0.07, magnetic: true });
      return paths;
    }

    // 毛刷：交叉往复扫掠，条带数随覆盖度
    const sweeps = Math.round(4 + params.coverage * 8);
    const baseAng = (p % 2 === 0 ? 0.15 : 1.42) + (rng() - 0.5) * 0.45;
    const hw = 0.030 + params.coverage * 0.028;
    for (let k = 0; k < sweeps; k++) {
      const ang = baseAng + (rng() - 0.5) * 0.18;
      const off = -0.42 + (0.84 * (k + 0.5)) / sweeps + (rng() - 0.5) * 0.03;
      paths.push(this.sweepPath(ang, off, hw * (0.85 + rng() * 0.3), rng, false));
    }
    return paths;
  }

  private sweepPath(ang: number, off: number, halfWidth: number, rng: () => number, magnetic: boolean): StrokePath {
    // 沿方向 ang 的直线，法向偏移 off（归一化坐标，中心 0.5）
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const nx = -dy;
    const ny = dx;
    const cx = 0.5 + nx * off;
    const cy = 0.52 + ny * off;
    const pts: Array<[number, number]> = [];
    const steps = 42;
    const wobPhase = rng() * 10;
    for (let i = 0; i <= steps; i++) {
      const t = -0.62 + (1.24 * i) / steps;
      const wob = Math.sin(i * 0.9 + wobPhase) * 0.006 + (rng() - 0.5) * 0.004;
      pts.push([cx + dx * t + nx * wob, cy + dy * t + ny * wob]);
    }
    return { pts, halfWidth, magnetic };
  }

  /** 应用一遍刷显（动画按遍调用） */
  applyPass(p: number): void {
    if (p !== this.appliedPasses) {
      // 允许顺序调用；若跳号则补齐
      for (let q = this.appliedPasses; q < p; q++) this.applyPass(q);
    }
    const paths = this.buildPassPaths(p);
    this.pathsByPass[p] = paths;
    const { N, field, specimen, params } = this;
    const meta = POWDER_META[params.powder];
    const rng = mulberry32(params.seed ^ Math.imul(p + 1, 0x85ebca6b));
    const materialAff = specimen.powderAffinity[params.powder as PowderKind];
    const pressure = params.brushPressure;
    const load = params.powderLoad;
    const magneticWand = params.powder === 'magnetic' && params.magneticMethod === 'wand';
    const passFrac = (p + 1) / Math.max(1, params.brushPasses);

    for (const path of paths) {
      // 把路径栅格化为足迹场（局部包围盒），逐像素沉积
      const ptsPx = path.pts.map(([x, y]) => [x * N, y * N] as [number, number]);
      const hwPx = path.halfWidth * N;
      // 条带内的刷毛条纹频率
      for (let s = 0; s < ptsPx.length - 1; s++) {
        const [ax, ay] = ptsPx[s];
        const [bx, by] = ptsPx[s + 1];
        const pad = hwPx + 2;
        const minX = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
        const maxX = Math.min(N - 1, Math.ceil(Math.max(ax, bx) + pad));
        const minY = Math.max(0, Math.floor(Math.min(ay, by) - pad));
        const maxY = Math.min(N - 1, Math.ceil(Math.max(ay, by) + pad));
        const segLen = Math.hypot(bx - ax, by - ay) || 1;
        const sdx = (bx - ax) / segLen;
        const sdy = (by - ay) / segLen;
        for (let py = minY; py <= maxY; py++) {
          for (let px = minX; px <= maxX; px++) {
            const cxp = px + 0.5;
            const cyp = py + 0.5;
            // 点到线段距离
            let t = ((cxp - ax) * (bx - ax) + (cyp - ay) * (by - ay)) / (segLen * segLen);
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const qx = ax + t * (bx - ax);
            const qy = ay + t * (by - ay);
            const dist = Math.hypot(cxp - qx, cyp - qy);
            if (dist > hwPx + 1.5) continue;
            // 软条带剖面
            let footprint = 1 - smoothstepLocal(hwPx * 0.5, hwPx + 1.2, dist);
            if (footprint <= 0.01) continue;
            // 刷毛条纹（沿扫向的垂直高频）；磁棒无条纹
            if (!path.magnetic) {
              const perp = (cxp - qx) * -sdy + (cyp - qy) * sdx; // 法向距离带符号
              const streak = 0.72 + 0.28 * valueNoise2D(perp / 2.2, (qx * sdx + qy * sdy) / 6, params.seed ^ 0x57a);
              footprint *= streak;
            } else {
              footprint *= 0.9 + 0.1 * rng();
            }
            const i = py * N + px;
            const R = field.residue[i];
            const contact = footprint * (magneticWand ? 0.5 + 0.5 * pressure : 0.30 + 0.70 * pressure) * (0.35 + 0.65 * load);

            // 纹线（残留物）选择性附着
            const selectivity = meta.stickiness * (0.55 + 0.45 * materialAff) * (magneticWand ? 1.08 : 1);
            const ridgeAdd = contact * R * selectivity * 0.85;
            this.powder[i] = clamp01(this.powder[i] + ridgeAdd);

            // 背景滞留：材质纹理/孔隙 + 粉末背景滞留系数
            const porous = specimen.material === 'paper' ? 1.25 : specimen.material === 'metal' ? 0.5 : 0.8;
            const trap = specimen.texture * (0.4 + 0.6 * specimen.roughness) * meta.bgRetention * porous;
            const bgAdd = contact * (1 - R * 0.88) * trap * 0.30;
            this.dust[i] = clamp01(this.dust[i] + bgAdd);

            // 刷扫清理松散底灰（磁棒几乎不清理也不磨损）
            if (!magneticWand) {
              const sweepOff = footprint * pressure * 0.12;
              this.dust[i] *= 1 - sweepOff * (1 - R);
              // 过刷磨损：高压、多遍累积
              const wear = footprint * pressure * pressure * passFrac * 0.045;
              this.powder[i] *= 1 - wear * (0.35 + 0.65 * (1 - R));
            } else {
              this.dust[i] *= 1 - footprint * 0.02;
            }
          }
        }
      }
    }
    this.appliedPasses = p + 1;
  }

  /** 应用全部遍数并产出结果 */
  runAll(): PowderResult {
    for (let p = 0; p < this.params.brushPasses; p++) this.applyPass(p);
    return this.finish();
  }

  finish(): PowderResult {
    const { N, field } = this;
    let ridgeSum = 0, ridgeCnt = 0, bgSum = 0, bgCnt = 0, ridgeCovered = 0;
    let checksum = 2166136261;
    for (let i = 0; i < N * N; i++) {
      const pv = this.powder[i];
      const dv = this.dust[i];
      // FNV 校验和（量化到 8bit，稳定且对浮点微差不敏感）
      const q = Math.round(pv * 255);
      checksum = Math.imul(checksum ^ q, 16777619) >>> 0;
      if (field.binary[i] === 1) {
        ridgeSum += pv; ridgeCnt++;
        if (pv > 0.22) ridgeCovered++;
      } else {
        // 只统计指纹椭圆内的背景
        const nx = (i % N + 0.5) / N;
        const ny = (Math.floor(i / N) + 0.5) / N;
        const e = ((nx - 0.5) / 0.40) ** 2 + ((ny - 0.52) / 0.46) ** 2;
        if (e <= 1.05) { bgSum += dv; bgCnt++; }
      }
    }
    const overBrush = clamp01(
      Math.max(0, this.params.brushPasses - 6) * 0.12 +
      Math.max(0, this.params.brushPressure - 0.75) * 0.9 +
      (this.params.powder === 'magnetic' && this.params.magneticMethod === 'brush' ? 0.15 : 0),
    );
    const stats: DevelopStats = {
      ridgePowderMean: ridgeCnt ? ridgeSum / ridgeCnt : 0,
      bgDustMean: bgCnt ? bgSum / bgCnt : 0,
      ridgeCoverage: ridgeCnt ? ridgeCovered / ridgeCnt : 0,
      bgDustRatio: bgCnt ? Math.min(1, bgSum / bgCnt * 6) : 0,
      overBrush,
    };
    return {
      N, powder: this.powder, dust: this.dust, params: this.params,
      specimenId: this.specimen.id, stats, checksum, pathsByPass: this.pathsByPass,
    };
  }
}

function smoothstepLocal(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** 一次性仿真（自检/考核基准/评分流水线用） */
export function simulateDevelop(field: FingerprintField, specimen: Specimen, params: DevelopParams): PowderResult {
  return new DevelopSim(field, specimen, params).runAll();
}

/** 把显现结果合成为 2D ImageData（显现页预览；与 WebGL 拍照共享同一粉末场） */
export function composeDevelopImage(result: PowderResult, specimen: Specimen, seed: number): ImageData {
  const N = result.N;
  const img = new ImageData(N, N);
  const meta = POWDER_META[result.params.powder];
  const sseed = hashString(specimen.id) ^ seed;
  const [br, bgc, bb] = specimen.baseColor;
  const [pr, pg, pb] = meta.albedo;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      // 材质微观明暗
      let tex = 0;
      if (specimen.material === 'metal') {
        tex = (valueNoise2D(x / 1.5, y / 26, sseed) - 0.5) * 0.5; // 拉丝
        tex += (Math.sin(y * 1.7 + valueNoise2D(x / 40, y / 8, sseed) * 6) * 0.5) * specimen.texture * 0.25;
      } else if (specimen.material === 'paper') {
        tex = (fbmLocal(x / 5, y / 5, sseed, 3) - 0.5) * specimen.texture * 0.5;
        tex += (valueNoise2D(x / 2.2, y / 9, sseed ^ 9) - 0.5) * specimen.texture * 0.3;
      } else {
        tex = (valueNoise2D(x / 18, y / 18, sseed) - 0.5) * specimen.texture * 0.35;
      }
      let r = br * (1 + tex);
      let g = bgc * (1 + tex);
      let b = bb * (1 + tex);
      // 背景底灰
      const d = result.dust[i] * 0.55;
      r = r + (pr - r) * d;
      g = g + (pg - g) * d;
      b = b + (pb - b) * d;
      // 纹线粉末
      const p = clamp01(result.powder[i] * 1.12);
      // 荧光粉在自然光下呈粉体本色（略亮）
      r = r + (pr - r) * p;
      g = g + (pg - g) * p;
      b = b + (pb - b) * p;
      const o = i * 4;
      img.data[o] = Math.max(0, Math.min(255, r * 255));
      img.data[o + 1] = Math.max(0, Math.min(255, g * 255));
      img.data[o + 2] = Math.max(0, Math.min(255, b * 255));
      img.data[o + 3] = 255;
    }
  }
  return img;
}

function fbmLocal(x: number, y: number, seed: number, oct: number): number {
  let amp = 0.5, f = 1, sum = 0, norm = 0;
  for (let o = 0; o < oct; o++) {
    sum += amp * valueNoise2D(x * f, y * f, seed + o * 31);
    norm += amp; amp *= 0.5; f *= 2.1;
  }
  return sum / norm;
}
