// 粉末显现过程仿真：刷痕轨迹 -> 粉末在残留纹线上的确定性附着 / 背景散落 / 过刷糊化。
// 同组 DevelopParams 的规范串哈希出同一 seed，刷痕与颗粒完全一致 -> 效果可复现。
import { GRID } from './types';
import type { DevelopParams, DevelopResult, StrokeTrace, Substrate, Fingerprint, PowderDef } from './types';
import { POWDER_MAP } from './catalog';
import { generateResidue, generateRidges, boxBlur } from './fingerprint';
import { canonicalParams, clamp01, hash2, hashString, mulberry32 } from './rng';

const CX = GRID / 2;
const CY = GRID / 2 + 6;
const REG_RX = 182;
const REG_RY = 206;

function softWeight(d: number, r: number): number {
  if (d >= r) return 0;
  return 0.5 + 0.5 * Math.cos((Math.PI * d) / r); // 余弦软章
}

/** 根据参数生成刷痕时间线（确定性） */
export function buildStrokeTraces(params: DevelopParams, seed: number): StrokeTrace[] {
  const rng = mulberry32(seed ^ 0x51f15e);
  const traces: StrokeTrace[] = [];
  const contactR =
    12 + (1 - params.brushAngle / 90) * 11 + params.pressure * 5 +
    (params.applicator === 'magnet' ? 9 : 0);

  const pushStamp = (arr: StrokeTrace['stamps'], x: number, y: number, r: number, strength: number) => {
    arr.push({ x, y, r, strength });
  };

  if (params.technique === 'dab' && params.applicator === 'brush') {
    // 点刷：分层抖动网格的逐点 dab，数量随刷次增加
    const count = Math.round(26 + params.strokes * 3.2);
    const cols = Math.ceil(Math.sqrt(count * (REG_RX / REG_RY)));
    const rows = Math.ceil(count / cols);
    let made = 0;
    for (let rj = 0; rj < rows && made < count; rj++) {
      for (let ci = 0; ci < cols && made < count; ci++) {
        const u = (ci + 0.5 + (rng() - 0.5) * 0.8) / cols;
        const v = (rj + 0.5 + (rng() - 0.5) * 0.8) / rows;
        const x = CX + (u * 2 - 1) * REG_RX;
        const y = CY + (v * 2 - 1) * REG_RY;
        // 椭圆外舍弃一部分
        const e = ((x - CX) / REG_RX) ** 2 + ((y - CY) / REG_RY) ** 2;
        if (e > 1.05) continue;
        const r = contactR * (0.85 + rng() * 0.4);
        const strength = 0.9 + params.pressure * 0.7 + rng() * 0.15;
        traces.push({ kind: 'dab', stamps: [{ x, y, r, strength }] });
        made++;
      }
    }
    return traces;
  }

  if (params.technique === 'circular') {
    // 打圈：若干圆形揉刷轨迹
    for (let k = 0; k < params.strokes; k++) {
      const ccx = CX + (rng() - 0.5) * REG_RX * 1.2;
      const ccy = CY + (rng() - 0.5) * REG_RY * 1.2;
      const rc = 20 + rng() * 30;
      const stamps: StrokeTrace['stamps'] = [];
      const N = 54;
      const dir = rng() > 0.5 ? 1 : -1;
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2 * dir + rng() * 0.05;
        const x = ccx + Math.cos(a) * rc;
        const y = ccy + Math.sin(a) * rc * 0.92;
        pushStamp(stamps, x, y, contactR * (0.9 + rng() * 0.25), 0.7 + params.pressure * 0.5);
      }
      traces.push({ kind: 'circular', stamps });
    }
    return traces;
  }

  // sweep（毛刷扫刷）与 magnet（磁棒宽幅扫过）：平行往返扫描线
  const magnet = params.applicator === 'magnet';
  const baseDir = (-24 + (rng() - 0.5) * 26) * (Math.PI / 180);
  const dx = Math.cos(baseDir);
  const dy = Math.sin(baseDir);
  const nx = -dy;
  const ny = dx;
  const passes = params.strokes;
  for (let k = 0; k < passes; k++) {
    // 垂直于扫描方向的偏移，均匀覆盖椭圆 + 抖动
    const off = (-1 + (2 * (k + 0.5)) / passes) * REG_RY * 0.96 + (rng() - 0.5) * 20;
    const halfLen = REG_RX * 1.12;
    const ox = CX + nx * off;
    const oy = CY + ny * off;
    const stamps: StrokeTrace['stamps'] = [];
    const step = magnet ? 5.5 : 3.6;
    const r = contactR * (magnet ? 1.25 : 1) * (0.9 + rng() * 0.2);
    const strength = (magnet ? 0.85 : 0.72) + params.pressure * 0.5;
    const n = Math.ceil((halfLen * 2) / step);
    for (let i = 0; i <= n; i++) {
      const t = -halfLen + (2 * halfLen * i) / n;
      const x = ox + dx * t + (rng() - 0.5) * 2;
      const y = oy + dy * t + (rng() - 0.5) * 2;
      // 只保留椭圆附近（轨迹本身可略超出，由沉积场自然落到掩膜外但不影响评分）
      pushStamp(stamps, x, y, r, strength * (0.92 + rng() * 0.16));
    }
    traces.push({ kind: magnet ? 'magnet' : 'sweep', stamps });
  }
  return traces;
}

/** 增量式显现仿真（供刷显动画逐痕推进） */
export class DevelopSimulation {
  readonly seed: number;
  readonly canonical: string;
  readonly traces: StrokeTrace[];
  readonly sig: Float32Array = new Float32Array(GRID * GRID);
  readonly bg: Float32Array = new Float32Array(GRID * GRID);
  readonly residue: Float32Array;
  private applied = 0;
  readonly powder: PowderDef;

  constructor(
    readonly params: DevelopParams,
    readonly sub: Substrate,
    readonly fp: Fingerprint,
  ) {
    this.canonical = canonicalParams(params);
    this.seed = hashString(this.canonical);
    this.powder = POWDER_MAP[params.powderId];
    this.residue = generateResidue(fp);
    this.traces = buildStrokeTraces(params, this.seed);
  }

  get progress(): number {
    return this.traces.length === 0 ? 1 : this.applied / this.traces.length;
  }

  /** 应用下 n 条刷痕；返回是否全部完成 */
  step(n = 1): boolean {
    const end = Math.min(this.traces.length, this.applied + n);
    for (let t = this.applied; t < end; t++) this.applyTrace(this.traces[t]);
    this.applied = end;
    return this.applied >= this.traces.length;
  }

  applyTrace(trace: StrokeTrace): void {
    const { params, sub, powder, residue, sig, bg } = this;
    const pressRidge = 0.3 + 0.7 * params.pressure;
    const pressBg = 0.35 + params.pressure * 1.25;
    const magFactor = params.applicator === 'magnet' ? 0.3 : 1;
    const coarseFactor = 0.7 + powder.coarseness * 0.7;
    for (const st of trace.stamps) {
      const x0 = Math.max(0, Math.floor(st.x - st.r));
      const x1 = Math.min(GRID - 1, Math.ceil(st.x + st.r));
      const y0 = Math.max(0, Math.floor(st.y - st.r));
      const y1 = Math.min(GRID - 1, Math.ceil(st.y + st.r));
      const r2 = st.r * st.r;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - st.x;
          const dy = y + 0.5 - st.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > r2) continue;
          const w = softWeight(Math.sqrt(d2), st.r);
          const idx = y * GRID + x;
          const res = residue[idx];
          // 纹线上：粉末被残留物粘附（饱和累积）
          const ridgeDep = w * st.strength * powder.ridgeAdhesion * pressRidge * 0.62 * res;
          let v = sig[idx] + ridgeDep;
          sig[idx] = v > 1.7 ? 1.7 : v;
          // 裸客体：散落/被刷毛压入的粉末（背景污染）
          const bgDep =
            w * st.strength * powder.bgAdhesion * sub.backgroundAffinity *
            pressBg * magFactor * coarseFactor * 0.22;
          let b = bg[idx] + bgDep;
          bg[idx] = b > 1.4 ? 1.4 : b;
        }
      }
    }
  }

  /** 收尾：过刷损伤 / 颗粒噪声 / 总粉末场，产出不可变结果 */
  finish(): DevelopResult {
    const { params, sig, bg, seed } = this;
    const optStrokes = params.technique === 'dab' ? 16 : 12;
    const over = clamp01((params.strokes - optStrokes) / 24);
    const pressureWear = clamp01((params.pressure - 0.62) * 1.1);
    const angleWear = params.brushAngle < 26 ? ((26 - params.brushAngle) / 60) * 0.55 : 0;
    const wear = clamp01(over * 0.75 + pressureWear * 0.8 + angleWear);

    let finalSig = sig;
    const finalBg = bg;
    if (wear > 0.04) {
      const blurredSig = boxBlur(sig, wear * 2.8);
      const keep = 1 - 0.34 * wear;
      const mix = 0.3 * wear;
      finalSig = new Float32Array(GRID * GRID);
      for (let i = 0; i < sig.length; i++) {
        finalSig[i] = sig[i] * keep + blurredSig[i] * mix;
        // 被蹭下的粉末落入背景
        finalBg[i] = Math.min(1.4, finalBg[i] + blurredSig[i] * 0.16 * wear);
      }
    }

    const speckle = new Float32Array(GRID * GRID);
    const powder = new Float32Array(GRID * GRID);
    for (let i = 0; i < GRID * GRID; i++) {
      const sp = hash2(i % GRID, Math.floor(i / GRID), seed + 101);
      speckle[i] = sp;
      // 颗粒感：粗粉密度抖动更大
      const grain = 1 + (sp - 0.5) * 0.22 * this.powder.coarseness;
      powder[i] = clamp01((finalSig[i] * 1.05 + finalBg[i] * 0.85) * grain);
    }

    return {
      ridge: generateRidges(this.fp).ridge,
      residue: this.residue,
      sig: finalSig,
      bg: finalBg,
      powder,
      speckle,
      seed,
      strokes: this.traces,
      wear,
      canonical: this.canonical,
    } as DevelopResult & { ridge: Float32Array };
  }
}

/** 便捷入口：一次性跑完整个刷显过程（考核/评分/复现用） */
export function runDevelop(params: DevelopParams, sub: Substrate, fp: Fingerprint): DevelopResult {
  const sim = new DevelopSimulation(params, sub, fp);
  sim.step(sim.traces.length);
  return sim.finish();
}

/** 复现校验：同参数两次运行的场哈希是否一致（selftest 用） */
export function fieldChecksum(a: Float32Array): number {
  let h = 2166136261;
  for (let i = 0; i < a.length; i += 37) {
    const v = Math.round(a[i] * 1e5);
    h ^= v;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
