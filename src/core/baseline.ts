// 首次启动时生成内置考核榜单基线：6 名不同水平学员的确定性答题记录，
// 其配置由「参考参数 + 与水平成比例的扰动/错配」生成，并经真实管线评分，
// 因此榜单分数与仿真评分口径完全一致。
import { CASES } from './catalog';
import type { ExamAttempt, ExamAnswer, DevelopParams, LightParams, PowderId } from './types';
import { referencePipeline, referenceDevParams, referenceLightParams, runPipeline, generateExamQuestionCases } from './pipeline';
import { addExamAttempt, kvGet, kvSet } from './db';
import { mulberry32 } from './rng';

const BASELINE_TRAINEES = [
  { name: '林法医（高级）', skill: 0.98, seed: 9101, daysAgo: 2 },
  { name: '周技师（中级）', skill: 0.82, seed: 9102, daysAgo: 5 },
  { name: '吴警官（初级）', skill: 0.66, seed: 9103, daysAgo: 9 },
  { name: '郑实习', skill: 0.5, seed: 9104, daysAgo: 14 },
  { name: '冯学员', skill: 0.36, seed: 9105, daysAgo: 21 },
  { name: '褚新警', skill: 0.22, seed: 9106, daysAgo: 30 },
];

function perturbConfig(
  caseIndex: number,
  t: (typeof BASELINE_TRAINEES)[number],
): { dev: DevelopParams; light: LightParams } {
  const c = CASES[caseIndex];
  const refDev = referenceDevParams(c);
  const refLight = referenceLightParams(c);
  const rng = mulberry32(t.seed * 1000 + caseIndex * 97);
  const err = 1 - t.skill; // 0(高手)..1(新手)

  // 高手直接用参考；其余按错误概率决定是否错配粉种/光法
  const dev: DevelopParams = { ...refDev };
  const light: LightParams = { ...refLight };

  if (rng() < err * 0.8) {
    // 粉种错配：从其余粉中随机
    const allPowderIds: PowderId[] = ['black', 'magnetic', 'fluoro-yellow', 'fluoro-green', 'fluoro-red'];
    const others = allPowderIds.filter((p) => p !== refDev.powderId);
    const pick = others[Math.floor(rng() * others.length)];
    dev.powderId = pick;
    dev.applicator = pick === 'magnetic' ? 'magnet' : 'brush';
  }
  dev.strokes = Math.max(4, Math.round(refDev.strokes + (rng() - 0.5) * 26 * err));
  dev.pressure = Math.min(1, Math.max(0.1, refDev.pressure + (rng() - 0.5) * 1.1 * err));
  dev.brushAngle = Math.min(90, Math.max(15, Math.round(refDev.brushAngle + (rng() - 0.5) * 60 * err)));
  if (rng() < err * 0.5) dev.technique = (['sweep', 'dab', 'circular'] as const)[Math.floor(rng() * 3)];

  if (rng() < err * 0.7) {
    // 光法/波长/滤光错配：随机挑一个预设
    const presets = [
      { mode: 'oblique' as const, wavelength: 5500, angle: 64, azimuth: 32, filterId: 'none' as const, intensity: 1 },
      { mode: 'coaxial' as const, wavelength: 5500, angle: 6, azimuth: 0, filterId: 'none' as const, intensity: 1.05 },
      { mode: 'uv' as const, wavelength: 365, angle: 42, azimuth: 120, filterId: 'lp470' as const, intensity: 1.1 },
      { mode: 'uv' as const, wavelength: 450, angle: 40, azimuth: 200, filterId: 'lp530' as const, intensity: 1.05 },
      { mode: 'uv' as const, wavelength: 525, angle: 45, azimuth: 300, filterId: 'lp600' as const, intensity: 1.1 },
    ];
    const p = presets[Math.floor(rng() * presets.length)];
    Object.assign(light, p);
  }
  light.angle = Math.min(85, Math.max(0, Math.round(light.angle + (rng() - 0.5) * 40 * err)));
  light.intensity = Math.min(1.6, Math.max(0.4, light.intensity + (rng() - 0.5) * 0.5 * err));
  return { dev, light };
}

let seeding: Promise<void> | null = null;

export function ensureBaselineExams(): Promise<void> {
  if (seeding) return seeding;
  seeding = (async () => {
    const seeded = await kvGet<boolean>('baselineSeeded', false);
    if (seeded) return;
    const questionCases = generateExamQuestionCases(20260101, 8);
    for (const t of BASELINE_TRAINEES) {
      const answers: ExamAnswer[] = questionCases.map((c) => {
        const caseIndex = CASES.findIndex((x) => x.caseId === c.caseId);
        const { dev, light } = perturbConfig(caseIndex < 0 ? 0 : caseIndex, t);
        const pipeline = runPipeline(c, dev, light);
        const ref = referencePipeline(c);
        return {
          caseId: c.caseId,
          objectId: c.object.id,
          fingerprintId: c.fingerprint.id,
          devParams: dev,
          lightParams: light,
          score: pipeline.score,
          photoUrl: '', // 榜单基线不存大图
          referenceClarity: ref.score.clarity,
        };
      });
      const total = Math.round(answers.reduce((s, a) => s + a.score.clarity, 0) / answers.length);
      const best = Math.max(...answers.map((a) => a.score.clarity));
      const attempt: ExamAttempt = {
        id: `baseline-${t.seed}`,
        trainee: t.name,
        createdAt: Date.now() - t.daysAgo * 86400000,
        questionCaseIds: questionCases.map((c) => c.caseId),
        answers,
        total,
        best,
        seed: true,
      };
      await addExamAttempt(attempt);
    }
    await kvSet('baselineSeeded', true);
  })().catch((e) => {
    console.error('基线榜单生成失败', e);
    seeding = null;
  });
  return seeding;
}
