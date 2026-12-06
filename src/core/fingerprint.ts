// 指纹纹线生成器：按纹线形态（弓/箕/斗/帐弓/复合）生成参数化脊线曲线族，
// 再以胶囊笔触光栅化为 N×N 的纹线强度场。全程确定性、与分辨率无关的坐标定义。
// 同一种子与参数 => 完全相同的纹线场（可复现性的第一层）。

import type { FingerprintDef } from './catalog';
import { FIELD_N } from './catalog';
import { mulberry32, clamp01, smoothstep } from './rng';

export interface Minutia {
  x: number; // 像素坐标（N×N 网格，左上原点）
  y: number;
  nx: number; // 归一化坐标
  ny: number;
  type: 'ending' | 'bifurcation';
  angle: number; // 纹线走向（弧度）
}

export interface RidgeGeometry {
  N: number;
  /** 理想纹线强度 0..1（地面真值，用于评分与参考图） */
  ridge: Float32Array;
  /** 二值纹线掩膜 */
  binary: Uint8Array;
  minutiae: Minutia[];
  /** 损伤掩膜 0..1（老化/擦拭造成的缺失） */
  damageMask: Float32Array;
  seedKey: string;
}

export interface FingerprintField extends RidgeGeometry {
  /** 实际残留物场 = 理想纹线 × 遗留强度 × 损伤 × 微观波动（粉末附着目标） */
  residue: Float32Array;
  fp: FingerprintDef;
}

interface Curve {
  pts: Array<[number, number]>; // 归一化坐标（y 向下，与 Canvas 一致）
}

const geoCache = new Map<string, RidgeGeometry>();

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1e-9;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/** 把一条折线以软边胶囊笔触盖到强度场（取最大值，避免交叉叠加过曝） */
function rasterizeCurve(
  curve: Curve, N: number, halfW: number, ridge: Float32Array,
): void {
  const pts = curve.pts;
  for (let s = 0; s < pts.length - 1; s++) {
    const [x0n, y0n] = pts[s];
    const [x1n, y1n] = pts[s + 1];
    const ax = x0n * N, ay = y0n * N, bx = x1n * N, by = y1n * N;
    const pad = halfW + 1.6;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
    const maxX = Math.min(N - 1, Math.ceil(Math.max(ax, bx) + pad));
    const minY = Math.max(0, Math.floor(Math.min(ay, by) - pad));
    const maxY = Math.min(N - 1, Math.ceil(Math.max(ay, by) + pad));
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const d = distToSegment(px + 0.5, py + 0.5, ax, ay, bx, by);
        // 剖面：中心 1，边缘软过渡
        const cov = 1 - smoothstep(halfW * 0.55, halfW + 1.15, d);
        if (cov <= 0) continue;
        const idx = py * N + px;
        if (cov > ridge[idx]) ridge[idx] = cov;
      }
    }
  }
}

/** 给曲线点加确定性的微观抖动，模拟真实纹线的自然弯曲 */
function addWobble(pts: Array<[number, number]>, rng: () => number, amp: number, phase: number): Array<[number, number]> {
  const p1 = phase * 6.28;
  const p2 = phase * 11.7 + 1.3;
  return pts.map(([x, y], i) => {
    const t = i / Math.max(1, pts.length - 1);
    const wx = amp * Math.sin(t * 9 + p1) + amp * 0.5 * Math.sin(t * 23 + p2) + (rng() - 0.5) * amp * 0.6;
    const wy = amp * Math.cos(t * 7 + p2) + amp * 0.5 * Math.sin(t * 19 + p1) + (rng() - 0.5) * amp * 0.6;
    return [x + wx, y + wy] as [number, number];
  });
}

function sampleLine(x0: number, y0: number, x1: number, y1: number, step: number): Array<[number, number]> {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const n = Math.max(2, Math.ceil(len / step));
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
  }
  return out;
}

/** 弓型族：水平纹线在中部向上拱起 */
function buildArch(rng: () => number, density: number, tented: boolean): Curve[] {
  const curves: Curve[] = [];
  const nR = Math.round((tented ? 28 : 32) * density);
  for (let i = 0; i < nR; i++) {
    const t = i / (nR - 1);
    const yBase = 0.94 - t * 0.88;
    const amp = tented ? 0.15 + rng() * 0.05 : 0.08 + rng() * 0.06;
    const width = tented ? 0.16 + rng() * 0.05 : 0.26 + rng() * 0.08;
    const pts: Array<[number, number]> = [];
    const steps = 90;
    for (let k = 0; k <= steps; k++) {
      const x = 0.04 + (0.92 * k) / steps;
      const q = Math.abs(x - 0.5) / width;
      const arch = tented ? amp * Math.max(0, 1 - q) : amp * Math.exp(-0.5 * q * q);
      // 弓顶在 y 向下坐标中向上 => 减
      pts.push([x, yBase - arch + (rng() - 0.5) * 0.0015]);
    }
    curves.push({ pts: addWobble(pts, rng, 0.0035, rng()) });
  }
  return curves;
}

/** 箕型族：一组嵌套发夹形（U 形回弯）曲线，开口朝向 openDir(+1 右 / -1 左) */
function buildLoop(rng: () => number, density: number, openDir: 1 | -1, cx0?: number, cy0?: number, scale = 1): Curve[] {
  const curves: Curve[] = [];
  const ccx = cx0 ?? 0.5 - openDir * 0.10; // 回弯中心（封闭端一侧）
  const ccy = cy0 ?? 0.52;
  const xOpen = 0.5 + openDir * 0.45;
  // 发夹嵌套数按 ~11-13px 臂间距标定，保证 512 网格下纹线/谷分离（可评分）
  const nR = Math.round(15 * density * scale);
  for (let i = 0; i < nR; i++) {
    const t = i / Math.max(1, nR - 1);
    const r = (0.018 + t * 0.30) * scale;
    const slant = (rng() - 0.5) * 0.03;
    const pts: Array<[number, number]> = [];
    // 上臂：开口端 -> 回弯弧上端点
    const armTop = sampleLine(xOpen, ccy - r + slant, ccx, ccy - r, 0.012);
    pts.push(...armTop);
    // 半圆回弯：a: -pi/2 -> pi/2，弧顶在封闭侧 (-openDir)
    const arcN = 26;
    for (let k = 1; k <= arcN; k++) {
      const a = -Math.PI / 2 + (Math.PI * k) / arcN;
      const x = ccx + -openDir * r * Math.cos(a);
      const y = ccy + r * Math.sin(a);
      pts.push([x, y]);
    }
    // 下臂：回弯弧下端点 -> 开口端
    const armBot = sampleLine(ccx, ccy + r, xOpen, ccy + r - slant, 0.012);
    pts.push(...armBot.slice(1));
    curves.push({ pts: addWobble(pts, rng, 0.004, rng()) });
  }
  // 上下外缘补充少量近平直纹线，填满椭圆区域
  for (let j = 0; j < 6; j++) {
    const yb = j < 3 ? 0.06 + j * 0.028 : 0.90 - (j - 3) * 0.028;
    const pts = sampleLine(0.06, yb, 0.94, yb + (rng() - 0.5) * 0.02, 0.014);
    curves.push({ pts: addWobble(pts, rng, 0.004, rng()) });
  }
  return curves;
}

/** 斗型族：同心椭圆环 + 内侧螺旋（节距与弓/箕型一致，避免环间粘连） */
function buildWhorl(rng: () => number, density: number): Curve[] {
  const curves: Curve[] = [];
  const cx = 0.5 + (rng() - 0.5) * 0.04;
  const cy = 0.5 + (rng() - 0.5) * 0.04;
  const rot = (rng() - 0.5) * 0.25;
  // 内侧阿基米德螺旋：约 5 圈，径向节距 ~0.023 归一化（≈12px@512）
  {
    const pts: Array<[number, number]> = [];
    const turns = 5;
    const steps = 320;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const a = t * turns * Math.PI * 2;
      const r = 0.012 + t * 0.115;
      const ex = r * 1.0;
      const ey = r * 0.82;
      const x = cx + ex * Math.cos(a) * Math.cos(rot) - ey * Math.sin(a) * Math.sin(rot);
      const y = cy + ex * Math.cos(a) * Math.sin(rot) + ey * Math.sin(a) * Math.cos(rot);
      pts.push([x, y]);
    }
    curves.push({ pts: addWobble(pts, rng, 0.0025, rng()) });
  }
  // 外侧同心椭圆环：半径 0.145→0.345，约 9 环，径向节距 ~0.025（≈13px）
  const nR = Math.max(7, Math.round(9 * density));
  for (let i = 0; i < nR; i++) {
    const t = i / Math.max(1, nR - 1);
    const r = 0.145 + t * 0.20;
    const rx = r * (0.96 + rng() * 0.08);
    const ry = r * 0.82;
    const pts: Array<[number, number]> = [];
    const steps = 80;
    for (let k = 0; k <= steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const wob = 1 + 0.015 * Math.sin(a * 3 + i);
      const x = cx + rx * wob * Math.cos(a) * Math.cos(rot) - ry * wob * Math.sin(a) * Math.sin(rot);
      const y = cy + rx * wob * Math.cos(a) * Math.sin(rot) + ry * wob * Math.sin(a) * Math.cos(rot);
      pts.push([x, y]);
    }
    curves.push({ pts: addWobble(pts, rng, 0.0028, rng()) });
  }
  return curves;
}

/** 复合纹：两个反向箕形核心 + 中央螺旋 */
function buildComposite(rng: () => number, density: number): Curve[] {
  const curves: Curve[] = [];
  curves.push(...buildLoop(rng, density * 0.8, -1, 0.40, 0.44, 0.72));
  curves.push(...buildLoop(rng, density * 0.8, 1, 0.60, 0.60, 0.72));
  curves.push(...buildWhorl(rng, density * 0.7));
  return curves;
}

function buildDamageMask(N: number, seed: number, damage: number): Float32Array {
  const mask = new Float32Array(N * N);
  if (damage <= 0.001) return mask;
  const rng = mulberry32(seed ^ 0x51a7e);
  const blobs = Math.round(damage * 30);
  for (let b = 0; b < blobs; b++) {
    // 在指纹椭圆内选中心
    const a = rng() * Math.PI * 2;
    const rr = Math.sqrt(rng()) * 0.9;
    const cx = (0.5 + Math.cos(a) * 0.40 * rr) * N;
    const cy = (0.52 + Math.sin(a) * 0.46 * rr) * N;
    const rad = (0.018 + rng() * 0.05) * N;
    const strength = 0.55 + rng() * 0.45;
    const x0 = Math.max(0, Math.floor(cx - rad));
    const x1 = Math.min(N - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad));
    const y1 = Math.min(N - 1, Math.ceil(cy + rad));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const m = (1 - smoothstep(rad * 0.45, rad, d)) * strength;
        const idx = y * N + x;
        if (m > mask[idx]) mask[idx] = m;
      }
    }
  }
  return mask;
}

function extractMinutiae(curves: Curve[], N: number, rng: () => number, count: number): Minutia[] {
  const mins: Minutia[] = [];
  const flat: Array<{ x: number; y: number; angle: number }> = [];
  for (const c of curves) {
    for (let i = 1; i < c.pts.length - 1; i += 2) {
      const [x, y] = c.pts[i];
      const [px, py] = c.pts[i - 1];
      const [nx, ny] = c.pts[i + 1];
      flat.push({ x: x * N, y: y * N, angle: Math.atan2((ny - py) * N, (nx - px) * N) });
    }
  }
  if (flat.length === 0) return mins;
  const used = new Set<number>();
  let attempts = 0;
  // 持续采样直到采满 count 个椭圆内特征点（确定性 rng）
  while (mins.length < count && attempts < count * 60) {
    attempts++;
    let idx = Math.floor(rng() * flat.length);
    let guard = 0;
    while (used.has(idx) && guard++ < 24) idx = Math.floor(rng() * flat.length);
    if (used.has(idx)) continue;
    used.add(idx);
    const p = flat[idx];
    const nx = p.x / N, ny = p.y / N;
    const e = ((nx - 0.5) / 0.40) ** 2 + ((ny - 0.52) / 0.46) ** 2;
    if (e > 0.98) continue; // 只保留指纹接触区内
    mins.push({
      x: p.x, y: p.y, nx, ny,
      type: rng() < 0.5 ? 'ending' : 'bifurcation',
      angle: p.angle,
    });
  }
  return mins;
}

/** 生成（或取缓存的）纹线几何：只依赖形态/种子/密度/粗细 */
export function getRidgeGeometry(fp: FingerprintDef, N: number = FIELD_N): RidgeGeometry {
  const key = `${fp.id}|${fp.seed}|${fp.pattern}|${fp.ridgeDensity}|${fp.ridgeWidth}|${fp.openingSide ?? 0}|${N}`;
  const cached = geoCache.get(key);
  if (cached) return cached;

  const rng = mulberry32(fp.seed * 2654435761 + 17);
  let curves: Curve[];
  switch (fp.pattern) {
    case 'arch': curves = buildArch(rng, fp.ridgeDensity, false); break;
    case 'tented': curves = buildArch(rng, fp.ridgeDensity, true); break;
    case 'loop': curves = buildLoop(rng, fp.ridgeDensity, fp.openingSide ?? (fp.seed % 2 === 0 ? 1 : -1)); break;
    case 'whorl': curves = buildWhorl(rng, fp.ridgeDensity); break;
    case 'composite': curves = buildComposite(rng, fp.ridgeDensity); break;
  }

  const ridge = new Float32Array(N * N);
  const halfW = (2.6 * fp.ridgeWidth); // 纹线半宽（像素）
  for (const c of curves) rasterizeCurve(c, N, halfW, ridge);

  // 指纹接触椭圆遮罩（柔和边界）
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const nx = (x + 0.5) / N;
      const ny = (y + 0.5) / N;
      const e = ((nx - 0.5) / 0.40) ** 2 + ((ny - 0.52) / 0.46) ** 2;
      const ell = 1 - smoothstep(0.82, 1.06, e);
      const idx = y * N + x;
      ridge[idx] *= ell;
    }
  }

  const binary = new Uint8Array(N * N);
  for (let i = 0; i < ridge.length; i++) binary[i] = ridge[i] > 0.5 ? 1 : 0;

  const damageMask = buildDamageMask(N, fp.seed, fp.damage);
  const minutiae = extractMinutiae(curves, N, rng, 18);

  const geo: RidgeGeometry = { N, ridge, binary, minutiae, damageMask, seedKey: key };
  geoCache.set(key, geo);
  return geo;
}

/** 由几何 + 当前遗留状态构造实际残留物场 */
export function buildFingerprintField(fp: FingerprintDef, N: number = FIELD_N): FingerprintField {
  const geo = getRidgeGeometry(fp, N);
  const residue = new Float32Array(N * N);
  const rng = mulberry32(fp.seed ^ 0xAB1E);
  for (let i = 0; i < residue.length; i++) {
    const micro = 0.82 + 0.18 * rng(); // 汗液分布微观不均
    const damaged = 1 - geo.damageMask[i];
    residue[i] = clamp01(geo.ridge[i] * fp.residueStrength * damaged * micro);
  }
  return { ...geo, residue, fp };
}

/** 把纹线场渲染到 2D canvas（参考图/缩略图）。dark=true 深色纹线浅底（指纹卡样式） */
export function paintRidgeToCanvas(
  canvas: HTMLCanvasElement,
  field: Pick<RidgeGeometry, 'ridge' | 'N'>,
  opts: { dark?: boolean; background?: [number, number, number]; showMinutiae?: Minutia[] } = {},
): void {
  const N = field.N;
  if (canvas.width !== N) canvas.width = N;
  if (canvas.height !== N) canvas.height = N;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(N, N);
  const bg = opts.background ?? (opts.dark === false ? [18, 20, 24] : [244, 241, 232]);
  const line = opts.dark === false ? [232, 236, 240] : [26, 24, 20];
  for (let i = 0; i < N * N; i++) {
    const a = field.ridge[i];
    const o = i * 4;
    // 抗锯齿混合
    img.data[o] = bg[0] + (line[0] - bg[0]) * a;
    img.data[o + 1] = bg[1] + (line[1] - bg[1]) * a;
    img.data[o + 2] = bg[2] + (line[2] - bg[2]) * a;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  if (opts.showMinutiae) {
    for (const m of opts.showMinutiae) {
      ctx.strokeStyle = m.type === 'ending' ? 'rgba(220,60,50,0.9)' : 'rgba(30,110,220,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(m.x - Math.cos(m.angle) * 8, m.y - Math.sin(m.angle) * 8);
      ctx.lineTo(m.x + Math.cos(m.angle) * 8, m.y + Math.sin(m.angle) * 8);
      ctx.stroke();
    }
  }
}
