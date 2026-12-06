// 数据目录：20 个测试客体（4 类材质 × 5）、20 枚程序化指纹、20 组测试/考核组合。
// 全部为确定性内置数据，种子固定，保证任何机器上生成的纹线一致。

import type {
  Specimen, Fingerprint, PowderKind, LightMode, LightingParams, DevelopParams,
  FingerprintPattern, FilterKind,
} from './types';
import { hashString, mixSeed } from './rng';

export const APP_VERSION = '1.0.0';
export const FIELD_N = 512; // 纹线场/渲染/评分统一网格，保证像素级对齐

export const MATERIAL_LABEL: Record<Specimen['material'], string> = {
  glass: '玻璃',
  plastic: '塑料',
  paper: '纸张',
  metal: '金属',
};

export const PATTERN_LABEL: Record<FingerprintPattern, string> = {
  loop: '箕型纹',
  whorl: '斗型纹',
  arch: '弓型纹',
  tented: '帐形弓',
  composite: '复合纹',
};

export const POWDER_META: Record<PowderKind, {
  id: PowderKind; name: string; short: string;
  /** 粉体反照率（线性-ish sRGB 0..1） */
  albedo: [number, number, number];
  roughness: number;
  metallic: number;
  /** 对汗液残留物的附着选择性 */
  stickiness: number;
  /** 背景滞留倾向（越高越容易在粗糙表面留底灰） */
  bgRetention: number;
  /** 荧光参数（仅 fluorescent） */
  fluorescence?: {
    excitationPeaks: Array<{ nm: number; sigma: number; weight: number }>;
    emissionNm: number;
    emissionSigma: number;
    emissionColor: [number, number, number];
    yield: number;
  };
  desc: string;
  tips: string;
}> = {
  black: {
    id: 'black', name: '黑色碳粉', short: '黑粉',
    albedo: [0.045, 0.047, 0.055], roughness: 0.95, metallic: 0.0,
    stickiness: 0.92, bgRetention: 0.55,
    desc: '最常用的常规指纹粉，碳黑附着于汗液油脂，显黑色纹线。适合浅色、光滑非渗透性客体。',
    tips: '刷时“少蘸粉、轻刷、顺纹线方向”，刷至纹线清晰即停；过度刷扫会断纹、起底灰。',
  },
  magnetic: {
    id: 'magnetic', name: '磁性粉', short: '磁粉',
    albedo: [0.16, 0.17, 0.20], roughness: 0.42, metallic: 0.85,
    stickiness: 0.96, bgRetention: 0.30,
    desc: '含铁粉，用磁性刷/磁棒操作，粉束柔软不接触客体，对纹线损伤小、背景干净。特别适合金属、玻璃、镀铬等光滑客体。',
    tips: '磁棒悬扫（wand）优于普通刷扫；在金属面上可配合斜光利用铁粉微光泽。',
  },
  fluorescent: {
    id: 'fluorescent', name: '荧光粉', short: '荧光粉',
    albedo: [0.72, 0.82, 0.42], roughness: 0.8, metallic: 0.0,
    stickiness: 0.9, bgRetention: 0.42,
    fluorescence: {
      excitationPeaks: [
        { nm: 365, sigma: 22, weight: 1.0 },   // 紫外激发
        { nm: 450, sigma: 34, weight: 0.55 },  // 蓝光也可激发
      ],
      emissionNm: 525, emissionSigma: 30,
      emissionColor: [0.55, 1.0, 0.22], yield: 1.35,
    },
    desc: '在紫外/蓝绿光激发下发出黄绿荧光，配合屏障滤光片拍照，可压制多色、粗糙或有背景荧光的客体。',
    tips: '365nm 紫外激发 + 黄色（495）屏障滤光片最经典；纸张增白剂的蓝色自发荧光会被黄滤片挡住。',
  },
};

export const FILTER_META: Record<FilterKind, { id: FilterKind; name: string; cutoff?: number; desc: string }> = {
  none: { id: 'none', name: '无滤光片', desc: '不加装滤光片，接收全部可见光。' },
  yellow: { id: 'yellow', name: '黄色滤光片 (495)', cutoff: 495, desc: '长通屏障滤光片，透过 495nm 以上，阻挡紫外与蓝光；荧光拍照标配。' },
  orange: { id: 'orange', name: '橙色滤光片 (550)', cutoff: 550, desc: '长通 550nm 以上，进一步压制蓝绿背景，适合橙红荧光。' },
  red: { id: 'red', name: '红色滤光片 (600)', cutoff: 600, desc: '长通 600nm 以上，只透红/近红外，强背景抑制。' },
  uvpass: { id: 'uvpass', name: '紫外通过滤光片', desc: '只让 365nm 紫外波段通过，用于紫外反射照相（本系统以伪彩色呈现紫外反射差异）。' },
};

/** 波长(nm) -> 近似 RGB（0..1），用于光源颜色；365 紫外几乎不可见 */
export function wavelengthToRgb(nm: number): [number, number, number] {
  if (nm <= 0) return [1.0, 0.985, 0.95]; // 白光
  let r = 0, g = 0, b = 0;
  if (nm >= 380 && nm < 440) { r = -(nm - 440) / 60; b = 1; }
  else if (nm >= 440 && nm < 490) { g = (nm - 440) / 50; b = 1; }
  else if (nm >= 490 && nm < 510) { g = 1; b = -(nm - 510) / 20; }
  else if (nm >= 510 && nm < 580) { r = (nm - 510) / 70; g = 1; }
  else if (nm >= 580 && nm < 645) { r = 1; g = -(nm - 645) / 65; }
  else if (nm >= 645 && nm <= 780) { r = 1; }
  else if (nm < 380) {
    // 紫外：极弱的紫紫光泄漏
    const t = Math.max(0, (nm - 300) / 80);
    return [0.10 * t + 0.02, 0.0, 0.22 * t + 0.03];
  }
  // 边缘强度衰减
  let factor = 1;
  if (nm < 420) factor = 0.35 + 0.65 * ((nm - 380) / 40);
  else if (nm > 700) factor = 0.3 + 0.7 * ((780 - nm) / 80);
  return [r * factor, g * factor, b * factor];
}

/** 滤光片在某波长处的透过率 0..1 */
export function filterTransmission(filter: FilterKind, nm: number): number {
  if (filter === 'none') return 1;
  if (filter === 'uvpass') {
    if (nm >= 340 && nm <= 385) return 1;
    if (nm > 385 && nm < 420) return 1 - (nm - 385) / 35;
    return 0.02;
  }
  const cutoff = FILTER_META[filter].cutoff ?? 500;
  // 长通：截止附近 18nm 过渡
  return Math.min(1, Math.max(0, (nm - (cutoff - 9)) / 18));
}

/** 光源光谱与某激发峰的重叠效率 0..1 */
export function excitationOverlap(nm: number, peaks: Array<{ nm: number; sigma: number; weight: number }>): number {
  if (nm <= 0) return 0.35; // 白光含少量近紫外/蓝光成分，给基础激发
  let best = 0;
  for (const p of peaks) {
    const d = (nm - p.nm) / p.sigma;
    best = Math.max(best, p.weight * Math.exp(-0.5 * d * d));
  }
  return best;
}

// ---------------------------------------------------------------------------
// 20 个客体
// ---------------------------------------------------------------------------

function affinity(black: number, magnetic: number, fluorescent: number): Record<PowderKind, number> {
  return { black, magnetic, fluorescent };
}

export const SPECIMENS: Specimen[] = [
  // 玻璃 ×5
  { id: 's-glass-cup', name: '透明玻璃杯', material: 'glass', baseColor: [0.80, 0.89, 0.92], roughness: 0.08, texture: 0.12, backgroundFluorescence: 0.02, specular: 0.95, powderAffinity: affinity(0.95, 0.90, 0.55), note: '光滑、非渗透、高反光。黑粉或磁粉效果好；斜光掠射突出纹线 relief。' },
  { id: 's-glass-window', name: '车窗玻璃碎片', material: 'glass', baseColor: [0.72, 0.84, 0.88], roughness: 0.06, texture: 0.08, backgroundFluorescence: 0.02, specular: 0.98, powderAffinity: affinity(0.95, 0.92, 0.50), note: '大面积平整玻璃，易留指纹；拍照注意避开环境反射，斜光或同轴光均可。' },
  { id: 's-glass-phone', name: '手机黑屏钢化玻璃', material: 'glass', baseColor: [0.045, 0.05, 0.065], roughness: 0.05, texture: 0.05, backgroundFluorescence: 0.0, specular: 1.0, powderAffinity: affinity(0.42, 0.70, 0.96), note: '深色高反表面，黑粉色差极小；首选荧光粉+紫外+黄滤片，或磁粉配同轴光。' },
  { id: 's-glass-bottle', name: '棕色药瓶玻璃瓶', material: 'glass', baseColor: [0.34, 0.17, 0.07], roughness: 0.10, texture: 0.10, backgroundFluorescence: 0.05, specular: 0.90, powderAffinity: affinity(0.90, 0.85, 0.70), note: '琥珀色玻璃对蓝光有吸收；黑粉对比良好，荧光激发可优先 365nm。' },
  { id: 's-glass-lens', name: '眼镜镜片', material: 'glass', baseColor: [0.85, 0.92, 0.95], roughness: 0.04, texture: 0.05, backgroundFluorescence: 0.02, specular: 1.0, powderAffinity: affinity(0.90, 0.92, 0.50), note: '极光滑曲面，刷粉要轻；同轴光下镜面反射与粉纹散射形成强对比。' },
  // 塑料 ×5
  { id: 's-plastic-bottle', name: 'PET 透明矿泉水瓶', material: 'plastic', baseColor: [0.78, 0.87, 0.92], roughness: 0.18, texture: 0.18, backgroundFluorescence: 0.08, specular: 0.80, powderAffinity: affinity(0.92, 0.88, 0.62), note: '轻薄光滑塑料，曲面+褶皱；刷显力度要轻，避免瓶体变形。' },
  { id: 's-plastic-card', name: 'PVC 银行卡片', material: 'plastic', baseColor: [0.90, 0.90, 0.92], roughness: 0.30, texture: 0.20, backgroundFluorescence: 0.06, specular: 0.50, powderAffinity: affinity(0.90, 0.80, 0.72), note: '浅色哑光覆膜塑料，黑粉典型客体；注意卡面印刷区域的背景干扰。' },
  { id: 's-plastic-remote', name: '黑色遥控器外壳', material: 'plastic', baseColor: [0.05, 0.05, 0.06], roughness: 0.45, texture: 0.35, backgroundFluorescence: 0.0, specular: 0.35, powderAffinity: affinity(0.35, 0.75, 0.95), note: '黑色粗糙塑料，黑粉几乎无反差；荧光粉是最佳选择，磁粉次之。' },
  { id: 's-plastic-box', name: 'PP 半透明保鲜盒', material: 'plastic', baseColor: [0.85, 0.90, 0.88], roughness: 0.35, texture: 0.30, backgroundFluorescence: 0.10, specular: 0.40, powderAffinity: affinity(0.85, 0.75, 0.78), note: '半透明哑光塑料，微纹理会滞留少量粉末；控制粉量防止底灰。' },
  { id: 's-plastic-bag', name: 'PE 褶皱塑料袋', material: 'plastic', baseColor: [0.70, 0.72, 0.76], roughness: 0.25, texture: 0.42, backgroundFluorescence: 0.08, specular: 0.60, powderAffinity: affinity(0.80, 0.70, 0.82), note: '薄膜褶皱多、纹线易变形；荧光+紫外可在复杂褶皱背景中突出纹线。' },
  // 纸张 ×5
  { id: 's-paper-a4', name: 'A4 打印纸', material: 'paper', baseColor: [0.93, 0.92, 0.87], roughness: 0.92, texture: 0.72, backgroundFluorescence: 0.55, specular: 0.05, powderAffinity: affinity(0.72, 0.45, 0.85), note: '纤维多孔、易吃粉起底灰；纸张增白剂在紫外下发蓝荧光，必须配黄色屏障滤光片。' },
  { id: 's-paper-kraft', name: '牛皮纸信封', material: 'paper', baseColor: [0.62, 0.45, 0.28], roughness: 0.95, texture: 0.82, backgroundFluorescence: 0.20, specular: 0.04, powderAffinity: affinity(0.80, 0.40, 0.70), note: '粗糙纤维、颜色深；黑粉需足量但轻刷，斜光可增强纤维与纹线反差。' },
  { id: 's-paper-news', name: '报纸页面', material: 'paper', baseColor: [0.80, 0.78, 0.72], roughness: 0.95, texture: 0.85, backgroundFluorescence: 0.30, specular: 0.04, powderAffinity: affinity(0.68, 0.40, 0.78), note: '油墨图文干扰大；荧光粉+滤光片可利用油墨与粉体荧光差异分离纹线。' },
  { id: 's-paper-cartoon', name: '瓦楞纸箱纸板', material: 'paper', baseColor: [0.55, 0.42, 0.28], roughness: 0.95, texture: 0.92, backgroundFluorescence: 0.15, specular: 0.03, powderAffinity: affinity(0.70, 0.38, 0.65), note: '极粗糙多孔，粉末消耗大、纹线易被纤维淹没；属高难度客体。' },
  { id: 's-paper-thermal', name: '热敏收银小票', material: 'paper', baseColor: [0.95, 0.95, 0.92], roughness: 0.85, texture: 0.60, backgroundFluorescence: 0.40, specular: 0.08, powderAffinity: affinity(0.70, 0.50, 0.88), note: '热敏涂层光滑但会受热变黑；荧光显现+黄滤片效果好，避免高温。' },
  // 金属 ×5
  { id: 's-metal-spoon', name: '不锈钢勺', material: 'metal', baseColor: [0.62, 0.65, 0.68], roughness: 0.22, texture: 0.35, backgroundFluorescence: 0.0, specular: 0.95, powderAffinity: affinity(0.85, 0.98, 0.55), note: '抛光+拉丝金属，磁粉的最佳舞台；斜光角度要避开镜面反射带。' },
  { id: 's-metal-handle', name: '镀铬门把手', material: 'metal', baseColor: [0.75, 0.78, 0.82], roughness: 0.08, texture: 0.12, backgroundFluorescence: 0.0, specular: 1.0, powderAffinity: affinity(0.90, 0.95, 0.50), note: '镜面镀铬、曲面强反射；同轴光让平坦区域回光、粉纹散射显暗线。' },
  { id: 's-metal-frame', name: '铝合金窗框', material: 'metal', baseColor: [0.60, 0.63, 0.66], roughness: 0.35, texture: 0.50, backgroundFluorescence: 0.0, specular: 0.85, powderAffinity: affinity(0.80, 0.95, 0.60), note: '拉丝纹理有方向性；斜光方位角应与拉丝方向配合以突出纹线。' },
  { id: 's-metal-knife', name: '不锈钢菜刀刀面', material: 'metal', baseColor: [0.58, 0.61, 0.64], roughness: 0.18, texture: 0.30, backgroundFluorescence: 0.0, specular: 0.95, powderAffinity: affinity(0.88, 0.97, 0.55), note: '大面积光亮刀面，血痕/汗液指纹常见；磁粉+斜光是标准方案。' },
  { id: 's-metal-can', name: '铁皮罐头盒', material: 'metal', baseColor: [0.50, 0.52, 0.55], roughness: 0.40, texture: 0.45, backgroundFluorescence: 0.0, specular: 0.80, powderAffinity: affinity(0.82, 0.92, 0.65), note: '镀锡铁皮有轻微氧化与划痕；磁粉优先，注意卷边处的曲面变形。' },
];

// ---------------------------------------------------------------------------
// 20 枚指纹（纹线生成参数；遗留时间可在指纹库中调整并持久化）
// ---------------------------------------------------------------------------

export interface FingerprintDef extends Fingerprint {
  wobble: number;
  openingSide?: 1 | -1;
}

function fp(
  id: string, name: string, pattern: FingerprintPattern, seed: number,
  density: number, width: number, ageHours: number, damage: number,
  note: string, extra?: Partial<FingerprintDef>,
): FingerprintDef {
  const residueStrength = Math.round((0.95 * Math.exp(-ageHours / 120) + 0.05) * 100) / 100;
  return {
    id, name, pattern, seed, ridgeDensity: density, ridgeWidth: width,
    ageHours, residueStrength, damage, note, wobble: 0.5 + (seed % 7) / 10, ...extra,
  };
}

export const FINGERPRINTS: FingerprintDef[] = [
  fp('f-01', '样本 F-01 右箕型', 'loop', 101, 1.00, 1.00, 6, 0.04, '典型右箕，核心居中偏右，纹线清晰，遗留约 6 小时。', { openingSide: 1 }),
  fp('f-02', '样本 F-02 斗型纹', 'whorl', 202, 1.05, 1.05, 24, 0.08, '同心圆斗型，中心螺旋，遗留 24 小时，轻度老化。'),
  fp('f-03', '样本 F-03 弓型纹', 'arch', 303, 0.95, 0.95, 12, 0.05, '平缓弓型，纹线弧度自然，遗留 12 小时。'),
  fp('f-04', '样本 F-04 左箕型', 'loop', 404, 1.02, 1.00, 36, 0.12, '左箕，开口朝左，遗留 36 小时，局部有轻微破损。', { openingSide: -1 }),
  fp('f-05', '样本 F-05 帐形弓', 'tented', 505, 1.00, 1.08, 4, 0.03, '帐形弓，中心尖峰，新鲜汗液印，纹线饱满。'),
  fp('f-06', '样本 F-06 双箕复合', 'composite', 606, 1.08, 1.00, 18, 0.07, '双箕绞合复合纹，结构复杂，适合考核高分辨。'),
  fp('f-07', '样本 F-07 右箕型', 'loop', 707, 0.98, 0.92, 8, 0.05, '细纹线右箕，密度略高，适合检验清晰度评分。', { openingSide: 1 }),
  fp('f-08', '样本 F-08 螺旋斗', 'whorl', 808, 1.12, 0.98, 48, 0.15, '螺旋斗，遗留 48 小时，边缘纹线有断裂。'),
  fp('f-09', '样本 F-09 平弓型', 'arch', 909, 0.92, 1.02, 2, 0.02, '新鲜平弓，残留物丰富，理想对照样本。'),
  fp('f-10', '样本 F-10 左箕型', 'loop', 110, 1.04, 1.06, 20, 0.09, '粗纹线左箕，刷显容差较大。', { openingSide: -1 }),
  fp('f-11', '样本 F-11 斗型纹', 'whorl', 121, 1.00, 1.00, 8, 0.04, '标准环形斗，纹路规则，适合复现性验证。'),
  fp('f-12', '样本 F-12 帐形弓', 'tented', 132, 1.06, 0.95, 72, 0.20, '帐形弓遗留 72 小时，老化明显、部分纹线缺失。'),
  fp('f-13', '样本 F-13 右箕型', 'loop', 143, 1.00, 1.00, 14, 0.06, '右箕，带少量特征点（终点/分叉）。', { openingSide: 1 }),
  fp('f-14', '样本 F-14 复合纹', 'composite', 154, 1.10, 1.02, 96, 0.22, '复合纹遗留 96 小时，高难度老化样本。'),
  fp('f-15', '样本 F-15 左箕型', 'loop', 165, 0.96, 0.98, 3, 0.03, '新鲜左箕，纹线完整。', { openingSide: -1 }),
  fp('f-16', '样本 F-16 斗型纹', 'whorl', 176, 1.06, 1.04, 14, 0.07, '椭圆形斗，拉丝金属客体上的常见形态。'),
  fp('f-17', '样本 F-17 右箕型', 'loop', 187, 1.02, 1.00, 40, 0.11, '右箕遗留 40 小时，镀铬门把手上的典型检材。', { openingSide: 1 }),
  fp('f-18', '样本 F-18 弓型纹', 'arch', 198, 0.94, 1.00, 55, 0.16, '弓型遗留 55 小时，铝合金框上的老化印。'),
  fp('f-19', '样本 F-19 螺旋斗', 'whorl', 219, 1.14, 0.96, 12, 0.05, '细密螺旋斗，刀面上的汗液指纹。'),
  fp('f-20', '样本 F-20 左箕型', 'loop', 220, 1.00, 1.05, 60, 0.18, '左箕遗留 60 小时，铁皮罐上的残缺印。', { openingSide: -1 }),
];

// ---------------------------------------------------------------------------
// 20 组测试/考核组合（客体 × 指纹 × 推荐拍法 × 推荐粉末）
// ---------------------------------------------------------------------------

export interface TestCase {
  id: string;
  index: number;
  title: string;
  specimenId: string;
  fingerprintId: string;
  targetMode: LightMode;
  recommendedPowder: PowderKind;
  /** 教学情景 */
  scenario: string;
}

export const CASES: TestCase[] = [
  { id: 't-01', index: 1, title: '玻璃杯上的新鲜右箕', specimenId: 's-glass-cup', fingerprintId: 'f-01', targetMode: 'oblique', recommendedPowder: 'black', scenario: '现场一只玻璃杯，杯壁留有饮用者指纹，光线充足。' },
  { id: 't-02', index: 2, title: '车窗碎片上的斗型纹', specimenId: 's-glass-window', fingerprintId: 'f-02', targetMode: 'oblique', recommendedPowder: 'magnetic', scenario: '事故现场车窗破碎，碎片上有嫌疑人触碰痕迹。' },
  { id: 't-03', index: 3, title: '黑屏手机上的弓型纹', specimenId: 's-glass-phone', fingerprintId: 'f-03', targetMode: 'uv', recommendedPowder: 'fluorescent', scenario: '涉案手机屏幕熄灭，深色高反表面，普通黑粉难以反差。' },
  { id: 't-04', index: 4, title: '棕色药瓶上的左箕', specimenId: 's-glass-bottle', fingerprintId: 'f-04', targetMode: 'oblique', recommendedPowder: 'black', scenario: '药瓶标签旁的玻璃瓶身，指纹遗留约一天半。' },
  { id: 't-05', index: 5, title: '眼镜镜片上的帐形弓', specimenId: 's-glass-lens', fingerprintId: 'f-05', targetMode: 'oblique', recommendedPowder: 'magnetic', scenario: '遗落的眼镜，镜片极光滑曲面，需用掠射斜光避开镜面反射带。' },
  { id: 't-06', index: 6, title: '矿泉水瓶上的斗型纹', specimenId: 's-plastic-bottle', fingerprintId: 'f-06', targetMode: 'oblique', recommendedPowder: 'black', scenario: '大排档案发现场的 PET 水瓶，瓶身有褶皱。' },
  { id: 't-07', index: 7, title: '银行卡面上的右箕', specimenId: 's-plastic-card', fingerprintId: 'f-07', targetMode: 'coaxial', recommendedPowder: 'black', scenario: '诈骗案中的银行卡，浅色卡面有覆膜。' },
  { id: 't-08', index: 8, title: '黑色遥控器上的复合纹', specimenId: 's-plastic-remote', fingerprintId: 'f-08', targetMode: 'uv', recommendedPowder: 'fluorescent', scenario: '黑色遥控器外壳粗糙，普通粉末反差极低。' },
  { id: 't-09', index: 9, title: '保鲜盒上的弓型纹', specimenId: 's-plastic-box', fingerprintId: 'f-09', targetMode: 'oblique', recommendedPowder: 'magnetic', scenario: '厨房保鲜盒，半透明 PP 材质。' },
  { id: 't-10', index: 10, title: '褶皱塑料袋上的帐形弓', specimenId: 's-plastic-bag', fingerprintId: 'f-10', targetMode: 'uv', recommendedPowder: 'fluorescent', scenario: '装过赃物的 PE 塑料袋，褶皱多、背景杂乱。' },
  { id: 't-11', index: 11, title: 'A4 纸上的右箕', specimenId: 's-paper-a4', fingerprintId: 'f-11', targetMode: 'uv', recommendedPowder: 'fluorescent', scenario: '勒索信打印纸，纸张有增白剂，紫外下背景发蓝。' },
  { id: 't-12', index: 12, title: '牛皮纸信封上的斗型纹', specimenId: 's-paper-kraft', fingerprintId: 'f-12', targetMode: 'oblique', recommendedPowder: 'black', scenario: '牛皮纸信封，指纹已遗留三天，老化明显。' },
  { id: 't-13', index: 13, title: '报纸上的弓型纹', specimenId: 's-paper-news', fingerprintId: 'f-13', targetMode: 'oblique', recommendedPowder: 'black', scenario: '包裹物证的报纸，油墨图文与纹线重叠。' },
  { id: 't-14', index: 14, title: '纸箱上的复合纹', specimenId: 's-paper-cartoon', fingerprintId: 'f-14', targetMode: 'oblique', recommendedPowder: 'black', scenario: '盗窃案外包装纸箱，粗糙瓦楞纸，指纹已四天。' },
  { id: 't-15', index: 15, title: '热敏小票上的左箕', specimenId: 's-paper-thermal', fingerprintId: 'f-15', targetMode: 'uv', recommendedPowder: 'fluorescent', scenario: '收银小票，热敏涂层，指纹新鲜。' },
  { id: 't-16', index: 16, title: '不锈钢勺上的斗型纹', specimenId: 's-metal-spoon', fingerprintId: 'f-16', targetMode: 'oblique', recommendedPowder: 'magnetic', scenario: '餐馆餐具上的勺子，拉丝不锈钢。' },
  { id: 't-17', index: 17, title: '镀铬门把手上的右箕', specimenId: 's-metal-handle', fingerprintId: 'f-17', targetMode: 'coaxial', recommendedPowder: 'magnetic', scenario: '入室盗窃现场的镀铬门把手，强反射曲面。' },
  { id: 't-18', index: 18, title: '铝合金窗框上的弓型纹', specimenId: 's-metal-frame', fingerprintId: 'f-18', targetMode: 'oblique', recommendedPowder: 'magnetic', scenario: '破窗入室的铝合金窗框，指纹遗留两天多。' },
  { id: 't-19', index: 19, title: '菜刀刀面上的螺旋斗', specimenId: 's-metal-knife', fingerprintId: 'f-19', targetMode: 'oblique', recommendedPowder: 'magnetic', scenario: '案件凶器菜刀，光亮刀面有细微划痕。' },
  { id: 't-20', index: 20, title: '铁皮罐头盒上的左箕', specimenId: 's-metal-can', fingerprintId: 'f-20', targetMode: 'oblique', recommendedPowder: 'magnetic', scenario: '现场铁皮罐头，氧化划痕，指纹遗留约 60 小时。' },
];

// ---------------------------------------------------------------------------
// 默认参数与“推荐参数”（用于示范、自检与“填入推荐”）
// ---------------------------------------------------------------------------

export function defaultDevelop(powder: PowderKind = 'black', seedSalt = ''): DevelopParams {
  const seed = mixSeed('develop-default', powder, seedSalt);
  return {
    powder,
    brushPasses: 5,
    brushPressure: 0.55,
    coverage: 0.85,
    powderLoad: 0.6,
    magneticMethod: 'wand',
    seed,
  };
}

export function defaultLighting(mode: LightMode = 'oblique'): LightingParams {
  switch (mode) {
    case 'oblique':
      return { mode, wavelengthNm: 550, angleDeg: 72, azimuthDeg: 35, intensity: 1.25, filter: 'none', exposureEv: 0 };
    case 'coaxial':
      return { mode, wavelengthNm: 0, angleDeg: 6, azimuthDeg: 0, intensity: 1.05, filter: 'none', exposureEv: 0.1 };
    case 'uv':
      return { mode, wavelengthNm: 365, angleDeg: 45, azimuthDeg: 0, intensity: 1.25, filter: 'yellow', exposureEv: 0.15 };
  }
}

/** 每个测试组的“标准参考参数”——训练目标与自检基准 */
export function referenceParams(c: TestCase): { develop: DevelopParams; lighting: LightingParams } {
  const develop = defaultDevelop(c.recommendedPowder, c.id);
  // 针对组内老化/材质微调
  const fpDef = FINGERPRINTS.find((f) => f.id === c.fingerprintId)!;
  if (fpDef.ageHours >= 48) {
    develop.brushPasses = 6;
    develop.brushPressure = 0.62;
    develop.powderLoad = 0.7;
  }
  if (c.recommendedPowder === 'magnetic') develop.magneticMethod = 'wand';
  if (c.specimenId.includes('paper')) {
    develop.powderLoad = c.recommendedPowder === 'fluorescent' ? 0.62 : 0.5;
    develop.brushPressure = 0.45; // 纸张轻刷防起灰
  }
  if (c.specimenId === 's-plastic-remote' || c.specimenId === 's-glass-phone') {
    develop.brushPasses = 4;
    develop.brushPressure = 0.5;
  }
  const lighting = defaultLighting(c.targetMode);
  if (c.targetMode === 'oblique' && c.specimenId.includes('metal')) {
    lighting.angleDeg = 78;
    lighting.azimuthDeg = c.index % 2 === 0 ? 120 : -60;
  }
  if (c.targetMode === 'uv') {
    lighting.filter = 'yellow';
    lighting.exposureEv = 0.2;
    lighting.intensity = 1.3;
  }
  return { develop, lighting };
}

export function getSpecimen(id: string): Specimen {
  const s = SPECIMENS.find((x) => x.id === id);
  if (!s) throw new Error(`未知客体 ${id}`);
  return s;
}

export function getFingerprint(id: string): FingerprintDef {
  const f = FINGERPRINTS.find((x) => x.id === id);
  if (!f) throw new Error(`未知指纹 ${id}`);
  return f;
}

export function getCase(id: string): TestCase {
  const c = CASES.find((x) => x.id === id);
  if (!c) throw new Error(`未知测试组 ${id}`);
  return c;
}

/** 遗留时间滑块 -> 残留物强度/破损（与指纹库调整联动，确定性） */
export function deriveAgeState(ageHours: number, seed: number): { residueStrength: number; damage: number } {
  const residueStrength = Math.round((0.95 * Math.exp(-ageHours / 120) + 0.05) * 100) / 100;
  const wear = (hashString(`wear-${seed}`) % 100) / 100; // 0..1 个体差异
  const damage = Math.round(Math.min(0.45, ageHours / 320 * 0.28 + wear * 0.06) * 100) / 100;
  return { residueStrength, damage };
}

/** 由完整参数派生仿真种子（同组参数 => 同一种子 => 完全可复现） */
export function deriveCaptureSeed(specimenId: string, fingerprintId: string, develop: DevelopParams, lighting: LightingParams): number {
  return mixSeed(specimenId, fingerprintId, JSON.stringify(develop), JSON.stringify(lighting));
}

/** 显现仿真种子：客体+指纹+全部显现参数（不含 seed 自身）的规范哈希 */
export function developSeedFor(specimenId: string, fingerprintId: string, p: DevelopParams): number {
  const { seed: _seed, ...rest } = p;
  void _seed;
  return mixSeed('powder-sim-v2', specimenId, fingerprintId, JSON.stringify(rest));
}
