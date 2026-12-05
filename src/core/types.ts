// 全局共享类型定义 —— 潜在指纹显现与多波段打光仿真系统

export const GRID = 512; // 仿真场分辨率（方形），所有 CPU 场与 WebGL 纹理共用

export type MaterialKind = 'glass' | 'plastic' | 'paper' | 'metal';

export type TextureKind =
  | 'smooth'
  | 'frosted'
  | 'brushed'
  | 'fibrous'
  | 'grain'
  | 'rust'
  | 'coated'
  | 'print';

export interface Substrate {
  id: string;
  name: string;
  material: MaterialKind;
  materialLabel: string;
  /** 基底反照率 sRGB 0..1 */
  color: [number, number, number];
  /** 微观粗糙度 0(镜面)..1(漫散) */
  roughness: number;
  /** 镜面反射率 0..1 */
  reflectivity: number;
  /** 孔隙率 0..1（纸张高） */
  porosity: number;
  /** 裸客体表面粘粉倾向 0..1 */
  backgroundAffinity: number;
  textureKind: TextureKind;
  textureSeed: number;
  /** 表面曲率提示（影响高光/打光），0 平面 1 强曲面 */
  curvature: number;
  note: string;
  /** 教学推荐：首选粉 / 拍法 */
  recommended: {
    powderId: PowderId;
    lightMode: LightMode;
    wavelength: number;
    filterId: FilterId;
    angle: number;
  };
}

export type PatternClass =
  | 'arch' // 弓型
  | 'tented_arch' // 帐弓
  | 'left_loop' // 左箕
  | 'right_loop' // 右箕
  | 'whorl' // 斗型（同心）
  | 'spiral'; // 螺旋斗

export interface Fingerprint {
  id: string;
  name: string;
  pattern: PatternClass;
  patternLabel: string;
  /** 纹线生成种子 —— 同一指纹永远生成同一纹线 */
  seed: number;
  /** 纹线间距（像素，GRID 坐标系） */
  spacing: number;
  /** 遗留时间（小时） */
  ageHours: number;
  ageLabel: string;
  /** 残留物质衰减个体差异系数 */
  degradation: number;
  note: string;
}

export type PowderId = 'black' | 'magnetic' | 'fluoro-yellow' | 'fluoro-green' | 'fluoro-red';

export interface PowderDef {
  id: PowderId;
  name: string;
  category: 'black' | 'magnetic' | 'fluorescent';
  categoryLabel: string;
  /** 粉体本体颜色（白光下） */
  bodyColor: [number, number, number];
  /** 是否荧光粉 */
  fluorescent: boolean;
  /** 吸收/激发峰波长 nm */
  excPeak: number;
  /** 激发带宽 sigma nm */
  excWidth: number;
  /** 发射峰波长 nm */
  emitPeak: number;
  /** 荧光颜色（线性近似 sRGB） */
  emitColor: [number, number, number];
  /** 量子效率/发光强度 0..1 */
  quantum: number;
  /** 对残留纹线的附着系数 0..1 */
  ridgeAdhesion: number;
  /** 对裸客体的背景附着系数 0..1 */
  bgAdhesion: number;
  /** 颗粒粗细（越大越粗、噪声越强）0..1 */
  coarseness: number;
  /** 适用客体说明 */
  fit: string;
}

export type LightMode = 'oblique' | 'coaxial' | 'uv';

export type FilterId = 'none' | 'lp420' | 'lp470' | 'lp530' | 'lp600';

export interface FilterDef {
  id: FilterId;
  name: string;
  cutoff: number; // 长通截止 nm；none 为 0
  width: number; // 过渡带宽 nm
  desc: string;
}

export interface LightParams {
  mode: LightMode;
  /** 光源峰值波长 nm（365..700）；白光用 5500 特殊值 */
  wavelength: number;
  /** 入射角：与表面法线夹角 度（0=垂直/同轴，85=掠射） */
  angle: number;
  /** 方位角 度（斜光方向） */
  azimuth: number;
  filterId: FilterId;
  /** 曝光/光强 0.4..1.6 */
  intensity: number;
}

export type BrushTechnique = 'sweep' | 'dab' | 'circular';

export interface DevelopParams {
  objectId: string;
  fingerprintId: string;
  powderId: PowderId;
  applicator: 'brush' | 'magnet';
  /** 刷次/磁棒扫过次数 */
  strokes: number;
  /** 压力 0..1 */
  pressure: number;
  /** 刷角（刷毛与表面夹角）度 15..90 */
  brushAngle: number;
  technique: BrushTechnique;
}

/** 一次刷显仿真的完整确定性结果 */
export interface DevelopResult {
  /** 纹线原始场（软覆盖 0..1），来自指纹生成器 */
  ridge: Float32Array;
  /** 老化/扩散后的残留物场 */
  residue: Float32Array;
  /** 纹线上附着的粉末密度（有用信号通道） */
  sig: Float32Array;
  /** 裸客体上的散落粉末（背景污染通道） */
  bg: Float32Array;
  /** 粉末总密度（渲染用） */
  powder: Float32Array;
  /** 每像素颗粒噪声（0..1，已按种子生成） */
  speckle: Float32Array;
  /** 本次参数的规范哈希种子 */
  seed: number;
  /** 刷痕时间线（供动画/操作记录回放） */
  strokes: StrokeTrace[];
  /** 综合技术量（过刷/压力等导致的损伤 0..1） */
  wear: number;
  /** 参数规范串（复现凭据） */
  canonical: string;
}

export interface StrokeTrace {
  kind: BrushTechnique | 'magnet';
  /** 沿路径的图章点（像素坐标，GRID 系） */
  stamps: { x: number; y: number; r: number; strength: number }[];
}

/** CPU 光学拍照结果 */
export interface PhotoResult {
  /** 合成照片 RGBA 字节（GRID*GRID*4） */
  rgba: Uint8ClampedArray;
  /** 可直接用于 <img> 的 dataURL（JPEG） */
  dataUrl: string;
  /** 相机实际捕获的纹线响应场 0..1（评分依据，与 GL 着色器同源模型） */
  observed: Float32Array;
  /** 滤光后三波段透过率 [R620,G540,B450] */
  filterVec: [number, number, number];
  /** 本次光学配置派生量（调试/诊断用） */
  diagnostics: {
    contrastDark: number;
    excitation: number;
    emissionGate: number;
    reliefGain: number;
  };
}

export interface ScoreResult {
  /** 综合清晰度 0..100（与纹线还原程度一致） */
  clarity: number;
  /** 纹线还原率（召回）0..100 */
  recovery: number;
  /**  Dice/F1 0..100 */
  dice: number;
  /** 精确率 0..100（检出纹线中真实纹线占比） */
  precision: number;
  /** 对比度得分 0..100 */
  contrast: number;
  /** 锐度得分 0..100 */
  sharpness: number;
  /** 二值化阈值 */
  threshold: number;
  /** 漏检像素数（真值有、检出无） */
  missed: number;
  /** 误报像素数（检出有、真值无） */
  falsePositive: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'E';
  /** 诊断建议 */
  advice: string[];
}

export interface PipelineResult {
  dev: DevelopResult;
  photo: PhotoResult;
  score: ScoreResult;
}

/** IndexedDB 训练记录 */
export interface TrainingRecord {
  id: string;
  createdAt: number;
  trainee: string;
  caseId: string;
  objectId: string;
  fingerprintId: string;
  objectName: string;
  fingerprintName: string;
  materialLabel: string;
  ageLabel: string;
  devParams: DevelopParams;
  lightParams: LightParams;
  score: ScoreResult;
  photoUrl: string;
  seed: number;
}

export interface ExamAnswer {
  caseId: string;
  objectId: string;
  fingerprintId: string;
  devParams: DevelopParams;
  lightParams: LightParams;
  score: ScoreResult;
  photoUrl: string;
  /** 参考最优分（用于排名归一与反馈） */
  referenceClarity: number;
}

export interface ExamAttempt {
  id: string;
  trainee: string;
  createdAt: number;
  questionCaseIds: string[];
  answers: ExamAnswer[];
  total: number; // 平均清晰度
  best: number;
  seed?: boolean; // 内置基线榜单
}

export interface OpLogEntry {
  id: string;
  ts: number;
  category: string;
  action: string;
  detail?: string;
}

export interface KVRow {
  key: string;
  value: unknown;
}
