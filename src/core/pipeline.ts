// 管线编排：显现仿真 -> 光学拍照 -> 清晰度评分；以及每案例的参考答案配置与考核出题。
import type {
  CaseGroup,
} from './catalog';
import { CASES, FILTER_MAP, POWDER_MAP } from './catalog';
import type {
  DevelopParams,
  LightParams,
  PipelineResult,
} from './types';
import { runDevelop } from './develop';
import { buildPhoto } from './optics';
import { generateRidges } from './fingerprint';
import { scoreCapture } from './score';
import { buildSubstrateTexture } from './substrate';
import { mulberry32 } from './rng';

/** 为指定粉种生成与其特性匹配的参考显现参数 */
export function tunedDevParams(
  object: CaseGroup['object'],
  fingerprintId: string,
  powderId: DevelopParams['powderId'],
  difficulty: CaseGroup['difficulty'] = 1,
): DevelopParams {
  const isMag = powderId === 'magnetic';
  const isFluor = powderId.startsWith('fluoro');
  return {
    objectId: object.id,
    fingerprintId,
    powderId,
    applicator: isMag ? 'magnet' : 'brush',
    // 刷次保证平行刷带充分重叠（刷带间距 <= 铺粉宽度），避免条带状漏覆
    strokes: isMag ? 10 : isFluor ? 16 : 18 - (difficulty === 3 ? 2 : 0),
    pressure: isMag ? 0.5 : isFluor ? 0.48 : 0.5,
    brushAngle: isMag ? 62 : 58,
    technique: 'sweep',
  };
}

/** 依据客体教学推荐生成参考显现参数（粉种/施加方式/刷次/压力/刷角/手法） */
export function referenceDevParams(c: CaseGroup): DevelopParams {
  return tunedDevParams(c.object, c.fingerprint.id, c.object.recommended.powderId, c.difficulty);
}

/** 依据客体推荐生成参考打光参数（含确定性方位角；拉丝件方位垂直纹理） */
export function referenceLightParams(c: CaseGroup): LightParams {
  const r = c.object.recommended;
  const tex = buildSubstrateTexture(c.object);
  let azimuth = (c.object.textureSeed * 37) % 360;
  if (c.object.textureKind === 'brushed') {
    const grainDeg = (tex.grainAngle * 180) / Math.PI;
    azimuth = (grainDeg + 90) % 360; // 光向垂直拉丝
  }
  if (r.lightMode === 'uv') {
    azimuth = (c.object.textureSeed * 13) % 360;
  }
  return {
    mode: r.lightMode,
    wavelength: r.wavelength,
    angle: r.angle,
    azimuth: Math.round(azimuth),
    filterId: r.filterId,
    intensity: r.lightMode === 'uv' ? 1.1 : 1.0,
  };
}

export function runPipeline(
  c: CaseGroup,
  devParams: DevelopParams,
  lightParams: LightParams,
): PipelineResult {
  const dev = runDevelop(devParams, c.object, c.fingerprint);
  const powder = POWDER_MAP[devParams.powderId];
  const filter = FILTER_MAP[lightParams.filterId] ?? FILTER_MAP.none;
  const photo = buildPhoto({
    dev,
    sub: c.object,
    light: lightParams,
    powder,
    filterCutoff: filter.cutoff,
    filterWidth: filter.width,
  });
  const rf = generateRidges(c.fingerprint);
  const score = scoreCapture({
    gt: rf.ridge,
    mask: rf.mask,
    observed: photo.observed,
    dev,
    powder,
    sub: c.object,
    light: lightParams,
  });
  return { dev, photo, score };
}

const refCache = new Map<string, PipelineResult>();

/** 案例参考最优管线（教学标准答案，带缓存） */
export function referencePipeline(c: CaseGroup): PipelineResult {
  const hit = refCache.get(c.caseId);
  if (hit) return hit;
  const dev = referenceDevParams(c);
  const light = referenceLightParams(c);
  const p = runPipeline(c, dev, light);
  refCache.set(c.caseId, p);
  return p;
}

export function referenceClarity(c: CaseGroup): number {
  return referencePipeline(c).score.clarity;
}

/** 考核出题：从 20 组中确定性/随机抽取 n 组（默认 8），难度分层覆盖 */
export function generateExamQuestionCases(seed: number, n = 8): CaseGroup[] {
  const rng = mulberry32(seed >>> 0);
  // 按难度分层：保证简单/中等/困难都出现
  const byDiff: Record<number, CaseGroup[]> = { 1: [], 2: [], 3: [] };
  for (const c of CASES) byDiff[c.difficulty].push(c);
  const pick = (arr: CaseGroup[], k: number): CaseGroup[] => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.slice(0, Math.min(k, a.length));
  };
  const plan = n >= 8 ? [3, 3, 2] : [Math.ceil(n / 3), Math.ceil(n / 3), n - 2 * Math.ceil(n / 3)];
  const out = [...pick(byDiff[1], plan[0]), ...pick(byDiff[2], plan[1]), ...pick(byDiff[3], plan[2])];
  // 再整体洗牌
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.slice(0, n);
}
