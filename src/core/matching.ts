// 库内比对：把拍摄图恢复出的脊线掩膜/响应与指纹库全部纹线场做容差匹配，
// 输出相似度排名。用于“比对”页的 1:N 检索与考核的身份核验。

import type { FingerprintField } from './fingerprint';

export interface MatchCandidate {
  fingerprintId: string;
  fingerprintName: string;
  pattern: string;
  /** 综合相似度 0..100 */
  score: number;
  /** 容差 F1 0..100 */
  f1: number;
  /** 响应-纹线相关性 0..100 */
  correlation: number;
}

function dilateMask(mask: Uint8Array, N: number): Uint8Array {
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
          if (mask[yy * N + xx]) { v = 1; break; }
        }
      }
      next[y * N + x] = v;
    }
  }
  return next;
}

/**
 * @param recovered 拍摄图恢复的二值脊线（与库场同网格）
 * @param signal    脊线响应图
 * @param fields    指纹库全部纹线场
 */
export function matchFingerprints(
  recovered: Uint8Array,
  signal: Float32Array,
  fields: FingerprintField[],
): MatchCandidate[] {
  const N = fields[0]?.N ?? 512;
  const recDil = dilateMask(recovered, N);
  // signal 归一化（用其自身均值/标准差做相关）
  let sMean = 0;
  for (let i = 0; i < signal.length; i++) sMean += signal[i];
  sMean /= signal.length;
  let sVar = 0;
  for (let i = 0; i < signal.length; i++) sVar += (signal[i] - sMean) ** 2;
  sVar /= signal.length;
  const sStd = Math.sqrt(sVar) || 1e-6;

  const out: MatchCandidate[] = [];
  for (const f of fields) {
    const gtDil = dilateMask(f.binary, N);
    let tp = 0, fp = 0, fn = 0;
    for (let i = 0; i < N * N; i++) {
      if (recovered[i] === 1 && gtDil[i] === 1) tp++;
      else if (recovered[i] === 1 && gtDil[i] === 0) fp++;
      if (f.binary[i] === 1 && recDil[i] === 0) fn++;
    }
    const prec = tp / Math.max(1, tp + fp);
    const rec = tp / Math.max(1, tp + fn);
    const f1 = (2 * prec * rec) / Math.max(1e-6, prec + rec);

    // 响应与理想纹线强度的皮尔逊相关
    let gMean = 0;
    for (let i = 0; i < f.ridge.length; i++) gMean += f.ridge[i];
    gMean /= f.ridge.length;
    let gVar = 0, cov = 0;
    for (let i = 0; i < f.ridge.length; i++) {
      const a = signal[i] - sMean;
      const b = f.ridge[i] - gMean;
      gVar += b * b;
      cov += a * b;
    }
    const gStd = Math.sqrt(gVar / f.ridge.length) || 1e-6;
    const corr = Math.max(0, cov / f.ridge.length / (sStd * gStd));

    const score = 100 * Math.min(1, 0.62 * f1 + 0.38 * corr);
    out.push({
      fingerprintId: f.fp.id,
      fingerprintName: f.fp.name,
      pattern: f.fp.pattern,
      score: Math.round(score),
      f1: Math.round(f1 * 100),
      correlation: Math.round(corr * 100),
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}
