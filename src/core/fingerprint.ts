// 程序化指纹纹线生成器（纯 TypeScript 类型数组，确定性）
// 思路：按纹型生成嵌套纹线中心线折线，用软图章光栅化为 GRID×GRID 软覆盖场；
// 同一 Fingerprint.seed 永远产出同一纹线。老化只作用于「残留场」，不改原始纹线。
import { GRID } from './types';
import type { Fingerprint } from './types';
import { clamp01, mulberry32, valueNoise2, fbm2, smoothstep } from './rng';

const CX = GRID / 2;
const CY = GRID / 2 + 6;
const ELL_RX = 188;
const ELL_RY = 214;

export interface RidgeFields {
  /** 原始纹线软覆盖 0..1（评分真值 GT） */
  ridge: Float32Array;
  /** 印刷区域软掩膜 0..1 */
  mask: Float32Array;
  /** 纹线中心线点（供叠加绘制/特征展示），按纹线分组 */
  centerlines: number[][][];
}

// --------------------------------------------------------------- 折线工具
type Pt = { x: number; y: number };

function rotate(p: Pt, ang: number): Pt {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const dx = p.x - CX;
  const dy = p.y - CY;
  return { x: CX + dx * c - dy * s, y: CY + dx * s + dy * c };
}

/** 沿折线以固定步长盖软圆章，coverage 取最大值（纹线不交叉，不会叠加超标） */
function stampPolyline(
  field: Float32Array,
  pts: Pt[],
  radius: number,
  rng: () => number,
  jitter: number,
): void {
  const inner = radius * 0.55;
  const step = Math.max(1.4, radius * 0.32);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const n = Math.max(1, Math.ceil(len / step));
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      // 有机抖动：沿法线方向微小偏移
      const jx = (rng() - 0.5) * jitter;
      const jy = (rng() - 0.5) * jitter;
      const px = a.x + dx * t + jx;
      const py = a.y + dy * t + jy;
      splat(field, px, py, radius, inner);
    }
  }
}

function splat(field: Float32Array, cx: number, cy: number, radius: number, inner: number): void {
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(GRID - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(GRID - 1, Math.ceil(cy + radius));
  const r2 = radius * radius;
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      const d = Math.sqrt(d2);
      let v: number;
      if (d <= inner) v = 1;
      else {
        const t = clamp01((radius - d) / (radius - inner));
        v = t * t * (3 - 2 * t);
      }
      const idx = y * GRID + x;
      if (v > field[idx]) field[idx] = v;
    }
  }
}

/** 低频有机扭曲：给控制点加种子确定性扰动 */
function warpPoints(pts: Pt[], seed: number, amp: number, freq: number): Pt[] {
  return pts.map((p, i) => {
    const n1 = fbm2(p.x * freq + seed * 0.01, p.y * freq, seed, 3) - 0.5;
    const n2 = fbm2(p.x * freq, p.y * freq + seed * 0.02, seed + 77, 3) - 0.5;
    return { x: p.x + n1 * amp, y: p.y + n2 * amp };
  });
}

// --------------------------------------------------------------- 各纹型纹线族
function archLines(fp: Fingerprint, rng: () => number): Pt[][] {
  const lines: Pt[][] = [];
  const sp = fp.spacing;
  const K = Math.ceil((ELL_RY * 2.1) / sp);
  const tilt = (rng() - 0.5) * 0.16;
  const sharp = fp.pattern === 'tented_arch';
  const riseBase = sharp ? 150 : 96;
  for (let k = 0; k < K; k++) {
    const yOff = -ELL_RY * 1.06 + k * sp;
    if (yOff > ELL_RY * 1.06) break;
    const W = ELL_RX * (0.92 + rng() * 0.1);
    const rise = riseBase * (0.75 + rng() * 0.5) * (1 - Math.abs(yOff) / (ELL_RY * 2.4));
    const pts: Pt[] = [];
    const N = 90;
    for (let i = 0; i <= N; i++) {
      const t = -1 + (2 * i) / N;
      const x = CX + t * W;
      // 弓顶在中央（y 更小）；帐弓用线性三角峰
      const shape = sharp ? Math.max(0, 1 - Math.abs(t)) ** 0.85 : Math.max(0, 1 - t * t) ** 1.15;
      let y = CY + yOff - rise * shape;
      // 细微波浪
      y += Math.sin(t * 6 + fp.seed * 0.01 + k) * 1.6;
      pts.push(rotate({ x, y }, tilt));
    }
    lines.push(warpPoints(pts, fp.seed + k * 13, 5, 0.012));
  }
  return lines;
}

function loopLines(fp: Fingerprint, rng: () => number): Pt[][] {
  const lines: Pt[][] = [];
  const sp = fp.spacing;
  // s=+1 开口朝右（右箕视觉），s=-1 开口朝左
  const s = fp.pattern === 'right_loop' ? 1 : -1;
  const tilt = (rng() - 0.5) * 0.12;
  // 回环圆心（核心区）略偏开口反侧
  const ox = CX - s * 26;
  const oy = CY + (rng() - 0.5) * 24;
  const xEdge = CX + s * ELL_RX * 1.02;
  const K = Math.ceil((ELL_RY * 1.05) / sp);
  for (let k = 0; k < K; k++) {
    const d = sp * (0.9 + k * 1.02); // 同心回环半径 / 腿间距
    if (d > ELL_RY * 1.02) break;
    const pts: Pt[] = [];
    // 开口侧腿：从边缘到回环端点（上腿 y=oy-d）
    const legN = 40;
    const yTop = oy - d;
    const yBot = oy + d;
    const bend = (rng() - 0.5) * 10;
    for (let i = 0; i <= legN; i++) {
      const t = i / legN;
      const x = xEdge + (ox - xEdge) * t;
      const y = yTop + Math.sin(t * Math.PI) * bend * 0.4;
      pts.push(rotate({ x, y }, tilt));
    }
    // 回环半圆弧：在开口反侧（s=+1 时为左半圆），从上端点绕到下端点
    const arcN = 46;
    for (let i = 1; i <= arcN; i++) {
      const a = i / arcN;
      // 角度：上端点 angle=-π/2（相对圆心 y 向下为正）……用参数化保证经过反侧顶点
      const ang = -Math.PI / 2 + a * Math.PI; // -90° -> +90°，cos 从 0 -> -1(中) -> 0
      const side = -s; // 圆弧凸向开口反侧
      const x = ox + side * d * Math.cos(ang);
      const y = oy + d * Math.sin(ang);
      pts.push(rotate({ x, y }, tilt));
    }
    // 下腿：从回环端点回到边缘
    for (let i = 1; i <= legN; i++) {
      const t = i / legN;
      const x = ox + (xEdge - ox) * t;
      const y = yBot + Math.sin(t * Math.PI) * bend * 0.4;
      pts.push(rotate({ x, y }, tilt));
    }
    lines.push(warpPoints(pts, fp.seed + k * 17, 4.5, 0.014));
  }
  // 注：回环族的上下腿已覆盖整个椭圆（腿从回环圆心延伸到印缘），
  // 不再叠加外围弓线，避免与回环腿交叉导致纹线密度失真。
  return lines;
}

function whorlLines(fp: Fingerprint, rng: () => number): Pt[][] {
  const lines: Pt[][] = [];
  const sp = fp.spacing;
  const tilt = (rng() - 0.5) * 0.1;
  const ccx = CX + (rng() - 0.5) * 18;
  const ccy = CY + (rng() - 0.5) * 18;
  if (fp.pattern === 'spiral') {
    // 阿基米德螺旋：相邻 turns 径向间距 ≈ sp
    const turns = Math.floor((ELL_RX * 1.02) / sp);
    const total = turns * Math.PI * 2;
    const pts: Pt[] = [];
    const N = turns * 46;
    const phase = rng() * Math.PI * 2;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * total;
      const r = sp * 0.7 + (sp / (Math.PI * 2)) * t;
      const wob = 1 + 0.05 * Math.sin(3 * t + phase) + (fbm2(Math.cos(t) * 2 + 9, Math.sin(t) * 2, fp.seed, 3) - 0.5) * 0.12;
      const x = ccx + Math.cos(t + phase * 0.1) * r * wob;
      const y = ccy + Math.sin(t + phase * 0.1) * r * 1.12 * wob;
      pts.push(rotate({ x, y }, tilt));
    }
    lines.push(warpPoints(pts, fp.seed + 99, 4, 0.02));
    // 螺旋外补几圈闭合环
    for (let k = 0; k < 5; k++) {
      const r = sp * (turns - 2 + k);
      lines.push(ellipseLine(ccx, ccy, r, r * 1.12, fp.seed + k, tilt, rng));
    }
    return lines;
  }
  // 同心斗：变形椭圆环
  const K = Math.ceil((ELL_RX * 1.05) / sp);
  for (let k = 0; k < K; k++) {
    const r = sp * (0.8 + k);
    if (r > ELL_RX * 1.08) break;
    lines.push(ellipseLine(ccx, ccy, r, r * 1.14, fp.seed + k * 13, tilt, rng));
  }
  return lines;
}

function ellipseLine(
  ccx: number,
  ccy: number,
  rx: number,
  ry: number,
  seed: number,
  tilt: number,
  rng: () => number,
): Pt[] {
  const pts: Pt[] = [];
  const N = 120;
  const lobes = 2 + Math.floor(rng() * 3);
  const ph = rng() * Math.PI * 2;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const wob = 1 + 0.05 * Math.sin(lobes * a + ph) + (fbm2(Math.cos(a) * 3 + seed * 0.01, Math.sin(a) * 3, seed, 3) - 0.5) * 0.1;
    pts.push(rotate({ x: ccx + Math.cos(a) * rx * wob, y: ccy + Math.sin(a) * ry * wob }, tilt));
  }
  return warpPoints(pts, seed, 3.5, 0.02);
}

// --------------------------------------------------------------- 主生成
const ridgeCache = new Map<string, RidgeFields>();

export function generateRidges(fp: Fingerprint): RidgeFields {
  const cached = ridgeCache.get(fp.id);
  if (cached) return cached;

  const ridge = new Float32Array(GRID * GRID);
  const mask = new Float32Array(GRID * GRID);
  const rng = mulberry32(fp.seed * 7919 + 17);

  let lines: Pt[][];
  switch (fp.pattern) {
    case 'arch':
    case 'tented_arch':
      lines = archLines(fp, rng);
      break;
    case 'left_loop':
    case 'right_loop':
      lines = loopLines(fp, rng);
      break;
    case 'whorl':
    case 'spiral':
      lines = whorlLines(fp, rng);
      break;
  }

  const radius = fp.spacing * 0.36;
  for (const line of lines) {
    stampPolyline(ridge, line, radius, rng, 1.1);
  }

  // 椭圆印刷区域软掩膜 + 不规则边缘
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const nx = (x - CX) / ELL_RX;
      const ny = (y - CY) / ELL_RY;
      const e = Math.sqrt(nx * nx + ny * ny);
      const edgeWarp = (fbm2(x * 0.012, y * 0.012, fp.seed + 5, 3) - 0.5) * 0.1;
      const m = 1 - smoothstep(0.86, 1.02, e + edgeWarp);
      mask[y * GRID + x] = m;
      ridge[y * GRID + x] *= m;
    }
  }

  const centerlines = lines.map((l) => l.map((p) => [p.x, p.y]));
  const fields: RidgeFields = { ridge, mask, centerlines };
  ridgeCache.set(fp.id, fields);
  return fields;
}

// --------------------------------------------------------------- 老化残留场
const residueCache = new Map<string, Float32Array>();

/** 遗留时间 -> 残留保留强度（0..1）。慢衰减 + 持久残留底，高龄案例仍可通过最优手法显现 */
export function ageRetention(ageHours: number, degradation: number): number {
  return clamp01(0.3 + 0.7 * Math.exp(-ageHours / 260) * degradation);
}

/** 遗留小时数 -> 中文标签 */
export function formatAge(hours: number): string {
  if (hours < 1) return `遗留 ${Math.round(hours * 60)} 分钟`;
  if (hours < 48) return `遗留 ${Math.round(hours * 10) / 10} 小时`;
  const days = hours / 24;
  if (days < 60) return `遗留 ${Math.round(days)} 天`;
  return `遗留 ${Math.round(days / 30)} 个月`;
}

/** 可分离盒式模糊（用于老化扩散/过刷糊化） */
export function boxBlur(src: Float32Array, radius: number): Float32Array {
  if (radius <= 0) return src.slice();
  const r = Math.round(radius);
  const tmp = new Float32Array(GRID * GRID);
  const out = new Float32Array(GRID * GRID);
  const win = r * 2 + 1;
  for (let y = 0; y < GRID; y++) {
    let sum = 0;
    const row = y * GRID;
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(GRID - 1, Math.max(0, x))];
    for (let x = 0; x < GRID; x++) {
      tmp[row + x] = sum / win;
      const xAdd = Math.min(GRID - 1, x + r + 1);
      const xSub = Math.max(0, x - r);
      sum += src[row + xAdd] - src[row + xSub];
    }
  }
  for (let x = 0; x < GRID; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(GRID - 1, Math.max(0, y)) * GRID + x];
    for (let y = 0; y < GRID; y++) {
      out[y * GRID + x] = sum / win;
      const yAdd = Math.min(GRID - 1, y + r + 1);
      const ySub = Math.max(0, y - r);
      sum += tmp[yAdd * GRID + x] - tmp[ySub * GRID + x];
    }
  }
  return out;
}

/** 生成老化后的残留物场（在纹线上、随时间衰减 + 斑状缺失 + 扩散） */
export function generateResidue(fp: Fingerprint): Float32Array {
  const cacheKey = `${fp.id}:${Math.round(fp.ageHours * 100)}`;
  const cached = residueCache.get(cacheKey);
  if (cached) return cached;
  const { ridge } = generateRidges(fp);
  const strength = ageRetention(fp.ageHours, fp.degradation);
  const out = new Float32Array(GRID * GRID);
  // 低频斑状缺失（老化不均匀）
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const patch = 0.55 + 0.45 * fbm2(x * 0.02, y * 0.02, fp.seed + 31, 3);
      out[y * GRID + x] = ridge[y * GRID + x] * strength * patch;
    }
  }
  // 老化越久扩散越明显
  const diffR = Math.min(3.6, 0.5 + (fp.ageHours / 24) * 0.12);
  const blurred = boxBlur(out, diffR);
  // 扩散后再压回纹线区域主导，避免整体发糊
  for (let i = 0; i < out.length; i++) {
    out[i] = out[i] * 0.72 + blurred[i] * 0.28;
  }
  residueCache.set(cacheKey, out);
  return out;
}

/** 把纹线场绘制到 2D canvas（指纹库缩略图 / 比对页原图） */
export function drawRidgeToCanvas(
  canvas: HTMLCanvasElement,
  fp: Fingerprint,
  opts: { background?: string; ridgeColor?: string; showMinutiae?: boolean } = {},
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { ridge, mask } = generateRidges(fp);
  const img = ctx.createImageData(GRID, GRID);
  const bg = opts.background ?? '#f4f1e8';
  const rc = opts.ridgeColor ?? '#1c1c1e';
  const bgR = parseInt(bg.slice(1, 3), 16);
  const bgG = parseInt(bg.slice(3, 5), 16);
  const bgB = parseInt(bg.slice(5, 7), 16);
  const rR = parseInt(rc.slice(1, 3), 16);
  const rG = parseInt(rc.slice(3, 5), 16);
  const rB = parseInt(rc.slice(5, 7), 16);
  for (let i = 0; i < GRID * GRID; i++) {
    const v = ridge[i];
    const m = mask[i];
    const a = v * 255;
    const o = i * 4;
    // 纹线颜色覆盖在背景上（纹线外透明区填背景）
    img.data[o] = bgR * (1 - v) + rR * v;
    img.data[o + 1] = bgG * (1 - v) + rG * v;
    img.data[o + 2] = bgB * (1 - v) + rB * v;
    img.data[o + 3] = 255;
    void a;
    void m;
  }
  ctx.putImageData(img, 0, 0);
}
