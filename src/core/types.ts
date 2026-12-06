// 领域类型定义

export type MaterialKind = 'glass' | 'plastic' | 'paper' | 'metal';

export type FingerprintPattern = 'loop' | 'whorl' | 'arch' | 'tented' | 'composite';

export type PowderKind = 'black' | 'magnetic' | 'fluorescent';

export type LightMode = 'oblique' | 'coaxial' | 'uv';

export type FilterKind = 'none' | 'yellow' | 'orange' | 'red' | 'uvpass';

/** 客体（承载指纹的物体） */
export interface Specimen {
  id: string;
  name: string;
  material: MaterialKind;
  /** 材质基底反照率 RGB 0..1（sRGB） */
  baseColor: [number, number, number];
  /** 表面粗糙度 0(镜面)..1(粗糙) */
  roughness: number;
  /** 表面微观纹理强度（影响粉末附着与背景噪声） */
  texture: number;
  /** 背景荧光强度 0..1（纸张/某些塑料在紫外下自发荧光） */
  backgroundFluorescence: number;
  /** 镜面反射强度 0..1（玻璃/金属高，纸张低） */
  specular: number;
  /** 对各类粉末的适配度 0..1（教学推荐依据） */
  powderAffinity: Record<PowderKind, number>;
  /** 教学说明 */
  note: string;
}

/** 指纹样本：由纹线生成参数确定性生成 */
export interface Fingerprint {
  id: string;
  name: string;
  pattern: FingerprintPattern;
  /** 生成种子 —— 相同种子+参数 => 完全相同的纹线场 */
  seed: number;
  /** 纹线密度系数（纹线间距） */
  ridgeDensity: number;
  /** 纹线粗细 */
  ridgeWidth: number;
  /** 遗留时间（小时）：影响残留物量与纹线完整性 */
  ageHours: number;
  /** 残留物（汗液油脂）强度 0..1，由遗留时间派生但可单独调 */
  residueStrength: number;
  /** 纹线破损/缺失比例 0..1（老化、擦拭） */
  damage: number;
  note: string;
}

/** 显现操作参数（一组完整参数，决定可复现的显现结果） */
export interface DevelopParams {
  powder: PowderKind;
  /** 刷显遍数 */
  brushPasses: number;
  /** 刷压 0..1 */
  brushPressure: number;
  /** 刷显覆盖/扫过范围 0..1 */
  coverage: number;
  /** 粉末用量 0..1 */
  powderLoad: number;
  /** 磁性粉的磁棒接触方式：'brush' 普通刷扫 / 'wand' 磁棒悬扫 */
  magneticMethod: 'brush' | 'wand';
  /** 随机扰动种子（刷痕微观分布）；默认由参数哈希决定 */
  seed: number;
}

/** 打光/拍照参数 */
export interface LightingParams {
  mode: LightMode;
  /** 光源波长 nm（可见 400-700，紫外 365） */
  wavelengthNm: number;
  /** 入射角（度，相对表面法线）：斜光常用 60-85 */
  angleDeg: number;
  /** 方位角（度），斜光方向 */
  azimuthDeg: number;
  /** 光强 0..2 */
  intensity: number;
  /** 相机/目镜滤光片 */
  filter: FilterKind;
  /** 曝光补偿 -2..2 */
  exposureEv: number;
}

/** 一次拍照的完整参数快照 */
export interface CaptureParams {
  specimenId: string;
  fingerprintId: string;
  develop: DevelopParams;
  lighting: LightingParams;
  /** 渲染分辨率边长 */
  resolution: number;
  /** 仿真随机种子（渲染噪声等），由全部参数派生 */
  seed: number;
}

/** 评分结果 */
export interface ScoreResult {
  /** 综合清晰度评分 0..100 */
  clarity: number;
  /** 纹线还原程度 0..100（与原始纹线场的结构重合） */
  ridgeRecovery: number;
  /** 对比度评分 0..100 */
  contrast: number;
  /** 完整度/覆盖率 0..100 */
  completeness: number;
  /** 噪声/背景干扰扣分后 0..100 */
  cleanliness: number;
  /** 与原始纹线的像素级 F1（二值化后） */
  ridgeF1: number;
  /** 关键特征点（ minutiae ）召回率 */
  minutiaRecall: number;
  /** 等级文字 */
  grade: '优' | '良' | '中' | '差';
  /** 诊断建议 */
  advice: string[];
  /** 用于比对页的叠加数据（降采样的评分图等，可选） */
}

/** 一条训练/考核记录 */
export interface TrainingRecord {
  id: string;
  createdAt: number;
  kind: 'practice' | 'exam';
  trainee: string;
  examId?: string;
  specimenId: string;
  fingerprintId: string;
  fingerprintName: string;
  specimenName: string;
  material: MaterialKind;
  develop: DevelopParams;
  lighting: LightingParams;
  score: ScoreResult;
  /** 拍照得到的图像 dataURL（JPEG/PNG），可能为空（仅参数记录） */
  imageDataUrl?: string;
  /** 原始纹线预览 dataURL */
  referenceDataUrl?: string;
  /** 操作日志摘要 */
  steps: OperationStep[];
  /** 考核得分（考核模式下等于 clarity，用于排名） */
  examScore?: number;
}

export interface OperationStep {
  t: number;
  phase: 'select' | 'develop' | 'light' | 'capture' | 'score';
  action: string;
  detail?: string;
}

/** 考核会话 */
export interface ExamSession {
  id: string;
  trainee: string;
  createdAt: number;
  /** 题目组：每组是一个 Specimen+Fingerprint 组合 */
  tasks: ExamTask[];
  status: 'ongoing' | 'finished';
  finishedAt?: number;
  totalScore?: number;
  rank?: number;
}

export interface ExamTask {
  id: string;
  index: number;
  specimenId: string;
  fingerprintId: string;
  /** 本题要求的拍摄方式提示（考核可隐藏建议） */
  targetMode: LightMode;
  /** 学员提交的记录 id */
  recordId?: string;
  score?: ScoreResult;
  /** 是否完成 */
  done: boolean;
}

/** 排行榜条目 */
export interface RankEntry {
  id: string;
  trainee: string;
  examId: string;
  totalScore: number;
  avgClarity: number;
  finishedAt: number;
  taskCount: number;
  /** 标准示范成绩（系统生成的参考榜） */
  benchmark?: boolean;
  material?: MaterialKind;
}

/** 导出的操作记录包 */
export interface ExportBundle {
  exportedAt: number;
  app: string;
  version: string;
  records: TrainingRecord[];
  exams: ExamSession[];
  ranks: RankEntry[];
}
