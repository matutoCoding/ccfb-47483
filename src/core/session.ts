// 全局训练会话：跨页面共享当前客体/指纹/参数/最新仿真/拍照结果与操作步骤。
// 所有仿真均为参数的纯函数；会话只负责状态编排与持久化，不包含评分逻辑。

import {
  SPECIMENS, FINGERPRINTS, getSpecimen, getFingerprint, defaultDevelop, defaultLighting,
  deriveAgeState, deriveCaptureSeed, developSeedFor,
} from './catalog';
import type { FingerprintDef } from './catalog';
import { buildFingerprintField } from './fingerprint';
import type { FingerprintField } from './fingerprint';
import { simulateDevelop, DevelopSim } from './powder';
import type { PowderResult } from './powder';
import type { ScoringOutput } from './scoring';
import type { MatchCandidate } from './matching';
import { idbPut, metaGet, metaSet, STORE } from './db';
import { uid, mixSeed } from './rng';
import { paintRidgeToCanvas } from './fingerprint';
import type {
  Specimen, DevelopParams, LightingParams, TrainingRecord, OperationStep,
} from './types';

export interface CaptureSession {
  id: string;
  createdAt: number;
  specimenId: string;
  fingerprintId: string;
  develop: DevelopParams;
  lighting: LightingParams;
  seed: number;
  imageData: ImageData;
  dataUrl: string;
  referenceDataUrl: string;
  score: ScoringOutput;
  matches: MatchCandidate[];
  examId?: string;
  taskIndex?: number;
  caseId?: string;
}

interface SimCache {
  key: string;
  field: FingerprintField;
  result: PowderResult;
}

type Listener = () => void;

class LabSession {
  trainee = '学员';
  specimenId = SPECIMENS[0].id;
  fingerprintId = FINGERPRINTS[0].id;
  develop: DevelopParams = defaultDevelop('black');
  lighting: LightingParams = defaultLighting('oblique');
  fpOverrides: Record<string, { ageHours?: number }> = {};
  steps: OperationStep[] = [];
  captures: CaptureSession[] = [];
  examContext: { examId: string; taskIndex: number; caseId: string } | null = null;
  ready = false;

  private listeners = new Set<Listener>();
  private simCache: SimCache | null = null;

  async init(): Promise<void> {
    try {
      const name = await metaGet<string>('trainee');
      if (name) this.trainee = name;
      const ov = await metaGet<Record<string, { ageHours?: number }>>('fp-overrides');
      if (ov) this.fpOverrides = ov;
    } catch { /* IndexedDB 不可用时退回内存模式 */ }
    this.refreshDevelopSeed();
    this.ready = true;
    this.emit();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(): void {
    for (const fn of this.listeners) fn();
  }

  async setTrainee(name: string): Promise<void> {
    this.trainee = name.trim() || '学员';
    await metaSet('trainee', this.trainee);
    this.emit();
  }

  getSpecimen(id: string = this.specimenId): Specimen {
    return getSpecimen(id);
  }

  /** 取指纹定义（合并指纹库中调整过的遗留时间） */
  getFpDef(id: string = this.fingerprintId): FingerprintDef {
    const def = getFingerprint(id);
    const ov = this.fpOverrides[id];
    if (ov?.ageHours !== undefined && ov.ageHours !== def.ageHours) {
      const { residueStrength, damage } = deriveAgeState(ov.ageHours, def.seed);
      return { ...def, ageHours: ov.ageHours, residueStrength, damage };
    }
    return def;
  }

  async setFingerprintAge(id: string, ageHours: number): Promise<void> {
    this.fpOverrides = { ...this.fpOverrides, [id]: { ageHours } };
    await metaSet('fp-overrides', this.fpOverrides);
    this.simCache = null;
    this.logStep('select', `调整指纹遗留时间为 ${ageHours} 小时`, id);
    this.emit();
  }

  setSpecimenId(id: string, log = true): void {
    this.specimenId = id;
    this.simCache = null;
    this.refreshDevelopSeed();
    if (log) this.logStep('select', `选择客体：${this.getSpecimen(id).name}`);
    this.emit();
  }

  setFingerprintId(id: string, log = true): void {
    this.fingerprintId = id;
    this.simCache = null;
    this.refreshDevelopSeed();
    if (log) this.logStep('select', `选择指纹：${this.getFpDef(id).name}`);
    this.emit();
  }

  /** 更新显现参数并重置确定性种子（同参数 => 同种子） */
  patchDevelop(patch: Partial<DevelopParams>, logAction?: string): void {
    this.develop = { ...this.develop, ...patch };
    this.refreshDevelopSeed();
    this.simCache = null;
    if (logAction) this.logStep('develop', logAction);
    this.emit();
  }

  patchLighting(patch: Partial<LightingParams>, logAction?: string): void {
    this.lighting = { ...this.lighting, ...patch };
    if (logAction) this.logStep('light', logAction);
    this.emit();
  }

  applyDevelopParams(p: DevelopParams, logAction?: string): void {
    this.develop = { ...p };
    this.refreshDevelopSeed();
    this.simCache = null;
    if (logAction) this.logStep('develop', logAction);
    this.emit();
  }

  applyLightingParams(l: LightingParams, logAction?: string): void {
    this.lighting = { ...l };
    if (logAction) this.logStep('light', logAction);
    this.emit();
  }

  /** 种子由“客体+指纹+全部显现参数”的规范哈希派生 */
  refreshDevelopSeed(): void {
    this.develop.seed = developSeedFor(this.specimenId, this.fingerprintId, this.develop);
  }

  captureSeed(): number {
    return deriveCaptureSeed(this.specimenId, this.fingerprintId, this.develop, this.lighting);
  }

  /** 取当前参数对应的仿真（惰性、带缓存） */
  getSimulation(): SimCache {
    const fpDef = this.getFpDef();
    const key = `${this.specimenId}|${this.fingerprintId}|${fpDef.ageHours}|${JSON.stringify(this.develop)}`;
    if (this.simCache && this.simCache.key === key) return this.simCache;
    const field = buildFingerprintField(fpDef);
    const result = simulateDevelop(field, this.getSpecimen(), this.develop);
    this.simCache = { key, field, result };
    return this.simCache;
  }

  /** 读取最近一次仿真缓存（可能为 null） */
  getCachedSim(): SimCache | null {
    return this.simCache;
  }

  /** 显现页动画用：创建增量仿真器 */
  createDevelopSim(): DevelopSim {
    const fpDef = this.getFpDef();
    const field = buildFingerprintField(fpDef);
    return new DevelopSim(field, this.getSpecimen(), this.develop);
  }

  /** 动画完成后写入缓存 */
  setSimFromSimulator(sim: DevelopSim, result: PowderResult): void {
    const key = `${this.specimenId}|${this.fingerprintId}|${this.getFpDef().ageHours}|${JSON.stringify(this.develop)}`;
    this.simCache = { key, field: sim.field, result };
  }

  logStep(phase: OperationStep['phase'], action: string, detail?: string): void {
    this.steps.push({ t: Date.now(), phase, action, detail });
    if (this.steps.length > 300) this.steps.shift();
  }

  beginAttempt(ctx: { examId: string; taskIndex: number; caseId: string } | null): void {
    this.examContext = ctx;
    this.steps = [];
  }

  addCapture(cap: Omit<CaptureSession, 'id' | 'createdAt' | 'referenceDataUrl'> & { referenceDataUrl?: string }): CaptureSession {
    const referenceDataUrl = cap.referenceDataUrl ?? this.makeReferenceUrl();
    const full: CaptureSession = {
      ...cap,
      id: uid('cap'),
      createdAt: Date.now(),
      referenceDataUrl,
    };
    this.captures.unshift(full);
    if (this.captures.length > 24) this.captures.pop();
    this.emit();
    return full;
  }

  makeReferenceUrl(withMinutiae = false): string {
    const sim = this.getSimulation();
    const c = document.createElement('canvas');
    paintRidgeToCanvas(c, sim.field, { dark: true, showMinutiae: withMinutiae ? sim.field.minutiae : undefined });
    return c.toDataURL('image/jpeg', 0.9);
  }

  latestCapture(): CaptureSession | undefined {
    return this.captures[0];
  }

  /** 保存一条训练/考核记录到 IndexedDB */
  async saveRecord(cap: CaptureSession, kind: 'practice' | 'exam'): Promise<TrainingRecord> {
    const fpDef = this.getFpDef(cap.fingerprintId);
    const spec = getSpecimen(cap.specimenId);
    const s = cap.score;
    const record: TrainingRecord = {
      id: uid('rec'),
      createdAt: cap.createdAt,
      kind,
      trainee: this.trainee || '学员',
      examId: cap.examId,
      specimenId: cap.specimenId,
      fingerprintId: cap.fingerprintId,
      fingerprintName: fpDef.name,
      specimenName: spec.name,
      material: spec.material,
      develop: cap.develop,
      lighting: cap.lighting,
      score: {
        clarity: s.clarity, ridgeRecovery: s.ridgeRecovery, contrast: s.contrast,
        completeness: s.completeness, cleanliness: s.cleanliness, ridgeF1: s.ridgeF1,
        minutiaRecall: s.minutiaRecall, grade: s.grade, advice: s.advice,
      },
      imageDataUrl: cap.dataUrl,
      referenceDataUrl: cap.referenceDataUrl,
      steps: this.steps.slice(),
      examScore: kind === 'exam' ? s.clarity : undefined,
    };
    await idbPut(STORE.records, record);
    this.steps = [];
    return record;
  }
}

export const session = new LabSession();
