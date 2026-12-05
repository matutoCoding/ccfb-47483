// 测试数据目录：20 组「客体 + 指纹」教学案例，以及粉种 / 滤光片 / 光源目录
import type {
  FilterDef,
  Fingerprint,
  PowderDef,
  Substrate,
} from './types';

// ---------------------------------------------------------------- 粉种目录
export const POWDERS: PowderDef[] = [
  {
    id: 'black',
    name: '黑色指纹粉',
    category: 'black',
    categoryLabel: '传统黑粉（毛刷）',
    bodyColor: [0.03, 0.03, 0.035],
    fluorescent: false,
    excPeak: 550,
    excWidth: 120,
    emitPeak: 0,
    emitColor: [0, 0, 0],
    quantum: 0,
    ridgeAdhesion: 0.92,
    bgAdhesion: 0.34,
    coarseness: 0.55,
    fit: '浅色、光滑非渗透客体（玻璃、白卡、金属）对比度最佳；深色客体上反差不足。',
  },
  {
    id: 'magnetic',
    name: '磁性粉（黑色）',
    category: 'magnetic',
    categoryLabel: '磁性粉（磁棒）',
    bodyColor: [0.06, 0.06, 0.07],
    fluorescent: false,
    excPeak: 550,
    excWidth: 120,
    emitPeak: 0,
    emitColor: [0, 0, 0],
    quantum: 0,
    ridgeAdhesion: 1.0,
    bgAdhesion: 0.16,
    coarseness: 0.28,
    fit: '颗粒细、靠磁棒吸附带粉，无刷毛摩擦，背景污染小；适合光滑、粗糙及老旧指纹。',
  },
  {
    id: 'fluoro-yellow',
    name: '黄色荧光粉',
    category: 'fluorescent',
    categoryLabel: '荧光粉（紫外/蓝激发）',
    bodyColor: [0.92, 0.82, 0.18],
    fluorescent: true,
    excPeak: 380,
    excWidth: 95,
    emitPeak: 545,
    emitColor: [1.0, 0.85, 0.15],
    quantum: 0.92,
    ridgeAdhesion: 0.88,
    bgAdhesion: 0.3,
    coarseness: 0.4,
    fit: '紫外 365nm 激发、配 470nm 以上截止滤光片；适合深色、杂色、粗糙客体。',
  },
  {
    id: 'fluoro-green',
    name: '绿色荧光粉',
    category: 'fluorescent',
    categoryLabel: '荧光粉（紫外/蓝激发）',
    bodyColor: [0.25, 0.85, 0.35],
    fluorescent: true,
    excPeak: 400,
    excWidth: 115,
    emitPeak: 525,
    emitColor: [0.25, 1.0, 0.35],
    quantum: 0.85,
    ridgeAdhesion: 0.86,
    bgAdhesion: 0.28,
    coarseness: 0.38,
    fit: '365/395nm 紫外或 450nm 蓝光激发，配 470/530nm 截止滤光片；深色客体反差极强。',
  },
  {
    id: 'fluoro-red',
    name: '红色荧光粉',
    category: 'fluorescent',
    categoryLabel: '荧光粉（绿/蓝激发）',
    bodyColor: [0.85, 0.12, 0.12],
    fluorescent: true,
    excPeak: 525,
    excWidth: 95,
    emitPeak: 630,
    emitColor: [1.0, 0.18, 0.15],
    quantum: 0.8,
    ridgeAdhesion: 0.87,
    bgAdhesion: 0.3,
    coarseness: 0.42,
    fit: '525nm 绿光或 450nm 蓝光激发，配 600nm 红色截止滤光片；用于深色/暖色客体。',
  },
];

export const POWDER_MAP: Record<string, PowderDef> = Object.fromEntries(
  POWDERS.map((p) => [p.id, p]),
) as Record<PowderIdLike, PowderDef>;
type PowderIdLike = PowderDef['id'];

// ---------------------------------------------------------------- 滤光片目录
export const FILTERS: FilterDef[] = [
  { id: 'none', name: '无滤光片', cutoff: 0, width: 1, desc: '镜头直通，用于可见光粉显现与斜光/同轴拍摄。' },
  { id: 'lp420', name: '420nm 截止（UV 镜）', cutoff: 420, width: 18, desc: '阻挡 365nm 紫外激发光，透过全部可见荧光。' },
  { id: 'lp470', name: '470nm 黄色截止', cutoff: 470, width: 22, desc: '阻挡紫外/蓝光，透过黄、绿、红荧光；黄绿粉标配。' },
  { id: 'lp530', name: '530nm 橙色截止', cutoff: 530, width: 24, desc: '阻挡蓝/绿光，透过黄峰与红色荧光。' },
  { id: 'lp600', name: '600nm 红色截止', cutoff: 600, width: 26, desc: '仅透过 600nm 以上红光；红色荧光粉专用。' },
];

export const FILTER_MAP: Record<string, FilterDef> = Object.fromEntries(
  FILTERS.map((f) => [f.id, f]),
);

// ---------------------------------------------------------------- 光源预设
export interface LightPreset {
  id: string;
  label: string;
  mode: 'oblique' | 'coaxial' | 'uv';
  wavelength: number; // 5500 表示白光
  angle: number;
  azimuth: number;
  filterId: FilterDef['id'];
  intensity: number;
  desc: string;
}

export const LIGHT_PRESETS: LightPreset[] = [
  {
    id: 'oblique-raking',
    label: '斜光（掠射）',
    mode: 'oblique',
    wavelength: 5500,
    angle: 66,
    azimuth: 32,
    filterId: 'none',
    intensity: 1.0,
    desc: '低角度掠射，纹线粉末微 relief 产生明暗阴影，强化纹线细节；黑粉/磁性粉首选。',
  },
  {
    id: 'coaxial',
    label: '同轴光',
    mode: 'coaxial',
    wavelength: 5500,
    angle: 6,
    azimuth: 0,
    filterId: 'none',
    intensity: 1.05,
    desc: '光轴与镜头同轴、近垂直照射，光照均匀，抑制纤维/刷痕等微 Relief 干扰，适合纸张与平面。',
  },
  {
    id: 'uv365',
    label: '紫外 365 + 黄滤光',
    mode: 'uv',
    wavelength: 365,
    angle: 42,
    azimuth: 120,
    filterId: 'lp470',
    intensity: 1.1,
    desc: '暗场 365nm 激发荧光粉，470nm 截止滤光片拦截紫外，纹线以荧光色显现。',
  },
  {
    id: 'blue450',
    label: '蓝光 450 + 橙滤光',
    mode: 'uv',
    wavelength: 450,
    angle: 40,
    azimuth: 200,
    filterId: 'lp530',
    intensity: 1.05,
    desc: '450nm 蓝光激发绿/黄荧光粉，530nm 截止滤光片挡蓝光。',
  },
  {
    id: 'green525-red',
    label: '绿光 525 + 红滤光',
    mode: 'uv',
    wavelength: 525,
    angle: 45,
    azimuth: 300,
    filterId: 'lp600',
    intensity: 1.1,
    desc: '525nm 绿光激发红色荧光粉，600nm 红截止滤光片分离红色发射。',
  },
];

// ---------------------------------------------------------------- 20 个客体
export const SUBSTRATES: Substrate[] = [
  // ---------------- 玻璃 ×5
  {
    id: 'obj-01', name: '透明玻璃板', material: 'glass', materialLabel: '玻璃',
    color: [0.83, 0.91, 0.93], roughness: 0.07, reflectivity: 0.92, porosity: 0,
    backgroundAffinity: 0.06, textureKind: 'smooth', textureSeed: 1101, curvature: 0,
    note: '平整透明浮法玻璃，表面光滑非渗透，粉末只附着于残留纹线，经典教学客体。',
    recommended: { powderId: 'black', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 64 },
  },
  {
    id: 'obj-02', name: '深色车窗玻璃', material: 'glass', materialLabel: '玻璃',
    color: [0.07, 0.11, 0.15], roughness: 0.12, reflectivity: 0.85, porosity: 0,
    backgroundAffinity: 0.05, textureKind: 'smooth', textureSeed: 1102, curvature: 0.15,
    note: '深色镀膜玻璃，黑粉与基底反差极低；需荧光粉 + 紫外激发 + 截止滤光片。',
    recommended: { powderId: 'fluoro-green', lightMode: 'uv', wavelength: 365, filterId: 'lp470', angle: 42 },
  },
  {
    id: 'obj-03', name: '磨砂玻璃片', material: 'glass', materialLabel: '玻璃',
    color: [0.78, 0.82, 0.84], roughness: 0.78, reflectivity: 0.32, porosity: 0.1,
    backgroundAffinity: 0.34, textureKind: 'frosted', textureSeed: 1103, curvature: 0,
    note: '喷砂粗糙面，凹坑易滞留粉末形成背景噪声；细颗粒磁性粉 + 掠射可兼顾。',
    recommended: { powderId: 'magnetic', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 70 },
  },
  {
    id: 'obj-04', name: '玻璃杯壁（曲面）', material: 'glass', materialLabel: '玻璃',
    color: [0.86, 0.93, 0.96], roughness: 0.1, reflectivity: 0.95, porosity: 0,
    backgroundAffinity: 0.05, textureKind: 'smooth', textureSeed: 1104, curvature: 0.85,
    note: '圆柱曲面高反光，打光方位角需避开镜面反射带，斜光方位角决定纹线可见性。',
    recommended: { powderId: 'black', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 58 },
  },
  {
    id: 'obj-05', name: '玻璃台板（绿边）', material: 'glass', materialLabel: '玻璃',
    color: [0.66, 0.84, 0.78], roughness: 0.1, reflectivity: 0.9, porosity: 0,
    backgroundAffinity: 0.07, textureKind: 'smooth', textureSeed: 1105, curvature: 0,
    note: '带淡绿色边的厚玻璃台板，反射强；斜光低角度突出纹线 relief。',
    recommended: { powderId: 'magnetic', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 66 },
  },
  // ---------------- 塑料 ×5
  {
    id: 'obj-06', name: 'PET 矿泉水瓶', material: 'plastic', materialLabel: '塑料',
    color: [0.8, 0.9, 0.95], roughness: 0.16, reflectivity: 0.7, porosity: 0.02,
    backgroundAffinity: 0.11, textureKind: 'smooth', textureSeed: 1201, curvature: 0.7,
    note: '透明 PET 瓶壁，光滑略带曲面，湿度指纹常见；黑粉或磁性粉均可。',
    recommended: { powderId: 'magnetic', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 62 },
  },
  {
    id: 'obj-07', name: '黑色塑料遥控器', material: 'plastic', materialLabel: '塑料',
    color: [0.05, 0.05, 0.06], roughness: 0.32, reflectivity: 0.4, porosity: 0.05,
    backgroundAffinity: 0.17, textureKind: 'smooth', textureSeed: 1202, curvature: 0.25,
    note: '黑色 ABS 外壳，黑粉几乎无反差；绿色荧光粉 + 395nm 紫外 + 470 滤光片。',
    recommended: { powderId: 'fluoro-green', lightMode: 'uv', wavelength: 395, filterId: 'lp470', angle: 40 },
  },
  {
    id: 'obj-08', name: 'PVC 白色卡片', material: 'plastic', materialLabel: '塑料',
    color: [0.93, 0.92, 0.88], roughness: 0.24, reflectivity: 0.5, porosity: 0.08,
    backgroundAffinity: 0.12, textureKind: 'coated', textureSeed: 1203, curvature: 0,
    note: '覆膜 PVC 卡，表面光洁浅色，黑粉显现反差好，是标准训练客体。',
    recommended: { powderId: 'black', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 63 },
  },
  {
    id: 'obj-09', name: '红色塑料文具盒', material: 'plastic', materialLabel: '塑料',
    color: [0.72, 0.08, 0.08], roughness: 0.2, reflectivity: 0.55, porosity: 0.05,
    backgroundAffinity: 0.14, textureKind: 'smooth', textureSeed: 1204, curvature: 0.3,
    note: '高饱和红色面，黑色粉形成明度反差；红色荧光粉会与基底同色，不宜选用。',
    recommended: { powderId: 'black', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 64 },
  },
  {
    id: 'obj-10', name: 'PE 半透明包装袋', material: 'plastic', materialLabel: '塑料',
    color: [0.88, 0.88, 0.9], roughness: 0.52, reflectivity: 0.24, porosity: 0.12,
    backgroundAffinity: 0.27, textureKind: 'grain', textureSeed: 1205, curvature: 0.5,
    note: '半透明 PE 膜有颗粒质感且易皱，刷毛易带粉；磁棒宽幅轻扫更稳。',
    recommended: { powderId: 'magnetic', lightMode: 'coaxial', wavelength: 5500, filterId: 'none', angle: 8 },
  },
  // ---------------- 纸张 ×5
  {
    id: 'obj-11', name: 'A4 复印纸', material: 'paper', materialLabel: '纸张',
    color: [0.95, 0.94, 0.9], roughness: 0.92, reflectivity: 0.05, porosity: 0.9,
    backgroundAffinity: 0.55, textureKind: 'fibrous', textureSeed: 1301, curvature: 0,
    note: '纤维多孔，粉末易嵌入纤维造成背景；细颗粒磁性粉 + 同轴光抑制纤维 relief 与散粉。',
    recommended: { powderId: 'magnetic', lightMode: 'coaxial', wavelength: 5500, filterId: 'none', angle: 6 },
  },
  {
    id: 'obj-12', name: '牛皮纸信封', material: 'paper', materialLabel: '纸张',
    color: [0.55, 0.4, 0.24], roughness: 0.93, reflectivity: 0.04, porosity: 0.95,
    backgroundAffinity: 0.6, textureKind: 'fibrous', textureSeed: 1302, curvature: 0,
    note: '深黄褐色粗糙纤维，黑粉反差低；黄色荧光粉 + 365 紫外 + 470 滤光片。',
    recommended: { powderId: 'fluoro-yellow', lightMode: 'uv', wavelength: 365, filterId: 'lp470', angle: 42 },
  },
  {
    id: 'obj-13', name: '铜版纸杂志页', material: 'paper', materialLabel: '纸张',
    color: [0.96, 0.96, 0.97], roughness: 0.34, reflectivity: 0.35, porosity: 0.25,
    backgroundAffinity: 0.22, textureKind: 'coated', textureSeed: 1303, curvature: 0,
    note: '铜版涂层纸表面较致密光滑，吸粉少、背景低，黑粉 + 斜光效果接近玻璃。',
    recommended: { powderId: 'black', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 65 },
  },
  {
    id: 'obj-14', name: '深色卡纸', material: 'paper', materialLabel: '纸张',
    color: [0.1, 0.12, 0.16], roughness: 0.86, reflectivity: 0.06, porosity: 0.8,
    backgroundAffinity: 0.5, textureKind: 'grain', textureSeed: 1304, curvature: 0,
    note: '深蓝黑卡纸，纤维粗且底色深；绿色荧光粉在紫外下与深色基底反差最大。',
    recommended: { powderId: 'fluoro-green', lightMode: 'uv', wavelength: 365, filterId: 'lp470', angle: 40 },
  },
  {
    id: 'obj-15', name: '报纸印刷面', material: 'paper', materialLabel: '纸张',
    color: [0.85, 0.84, 0.8], roughness: 0.9, reflectivity: 0.05, porosity: 0.9,
    backgroundAffinity: 0.62, textureKind: 'print', textureSeed: 1305, curvature: 0,
    note: '网点印刷 + 纤维双重干扰，紫外下纸张自身荧光强；考验粉种、手法与拍法综合选择。',
    recommended: { powderId: 'magnetic', lightMode: 'coaxial', wavelength: 5500, filterId: 'none', angle: 7 },
  },
  // ---------------- 金属 ×5
  {
    id: 'obj-16', name: '不锈钢菜刀面', material: 'metal', materialLabel: '金属',
    color: [0.62, 0.65, 0.68], roughness: 0.3, reflectivity: 0.95, porosity: 0,
    backgroundAffinity: 0.12, textureKind: 'brushed', textureSeed: 1401, curvature: 0.1,
    note: '拉丝不锈钢有方向性纹理，斜光方位角应垂直于拉丝方向以突出纹线。',
    recommended: { powderId: 'magnetic', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 67 },
  },
  {
    id: 'obj-17', name: '铝合金窗框', material: 'metal', materialLabel: '金属',
    color: [0.7, 0.72, 0.74], roughness: 0.42, reflectivity: 0.8, porosity: 0,
    backgroundAffinity: 0.18, textureKind: 'brushed', textureSeed: 1402, curvature: 0,
    note: '阳极氧化铝合金，拉丝纹理较粗，黑粉 + 掠射，方位角避开纹理走向。',
    recommended: { powderId: 'black', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 68 },
  },
  {
    id: 'obj-18', name: '镀铬门把手', material: 'metal', materialLabel: '金属',
    color: [0.8, 0.82, 0.85], roughness: 0.08, reflectivity: 1.0, porosity: 0,
    backgroundAffinity: 0.08, textureKind: 'smooth', textureSeed: 1403, curvature: 0.6,
    note: '镜面镀铬强反射曲面，同轴光会形成大面积反射眩光；必须斜光并调整方位角。',
    recommended: { powderId: 'black', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 70 },
  },
  {
    id: 'obj-19', name: '生锈铁片', material: 'metal', materialLabel: '金属',
    color: [0.42, 0.2, 0.09], roughness: 0.95, reflectivity: 0.2, porosity: 0.3,
    backgroundAffinity: 0.52, textureKind: 'rust', textureSeed: 1404, curvature: 0.2,
    note: '铁锈疏松粗糙、橙褐色斑，黑粉与锈色接近且锈坑粘粉；黄色荧光 + 紫外分离。',
    recommended: { powderId: 'fluoro-yellow', lightMode: 'uv', wavelength: 365, filterId: 'lp470', angle: 44 },
  },
  {
    id: 'obj-20', name: '黄铜钥匙', material: 'metal', materialLabel: '金属',
    color: [0.72, 0.55, 0.22], roughness: 0.26, reflectivity: 0.9, porosity: 0,
    backgroundAffinity: 0.14, textureKind: 'brushed', textureSeed: 1405, curvature: 0.4,
    note: '黄铜暖色高反光，黑色粉明度反差好；斜光角度略高以压制金属反光。',
    recommended: { powderId: 'black', lightMode: 'oblique', wavelength: 5500, filterId: 'none', angle: 66 },
  },
];

// ---------------------------------------------------------------- 20 枚指纹
export const FINGERPRINTS: Fingerprint[] = [
  { id: 'fp-01', name: '指纹 F-01 · 弓型（新鲜）', pattern: 'arch', patternLabel: '弓型纹', seed: 2001, spacing: 11.5, ageHours: 0.5, ageLabel: '遗留 0.5 小时（新鲜）', degradation: 1.0, note: '近期接触留下，残留物质饱满、纹线清晰。' },
  { id: 'fp-02', name: '指纹 F-02 · 右箕（6 小时）', pattern: 'right_loop', patternLabel: '右箕型', seed: 2002, spacing: 10.8, ageHours: 6, ageLabel: '遗留 6 小时', degradation: 0.96, note: '汗液开始蒸发，残留物仍较完整。' },
  { id: 'fp-03', name: '指纹 F-03 · 斗型（1 天）', pattern: 'whorl', patternLabel: '斗型纹', seed: 2003, spacing: 12.2, ageHours: 24, ageLabel: '遗留 1 天', degradation: 0.92, note: '油脂与汗液混合，边缘略有扩散。' },
  { id: 'fp-04', name: '指纹 F-04 · 左箕（3 天）', pattern: 'left_loop', patternLabel: '左箕型', seed: 2004, spacing: 11.0, ageHours: 72, ageLabel: '遗留 3 天', degradation: 0.85, note: '残留物部分氧化降解，附着力下降。' },
  { id: 'fp-05', name: '指纹 F-05 · 帐弓（7 天）', pattern: 'tented_arch', patternLabel: '帐型弓', seed: 2005, spacing: 10.4, ageHours: 168, ageLabel: '遗留 7 天', degradation: 0.78, note: '干燥环境下残留收缩，纹线变细。' },
  { id: 'fp-06', name: '指纹 F-06 · 螺旋斗（14 天）', pattern: 'spiral', patternLabel: '螺旋斗', seed: 2006, spacing: 12.6, ageHours: 336, ageLabel: '遗留 14 天', degradation: 0.7, note: '残留明显衰减，需足量粉与合适光法。' },
  { id: 'fp-07', name: '指纹 F-07 · 右箕（20 天）', pattern: 'right_loop', patternLabel: '右箕型', seed: 2007, spacing: 11.2, ageHours: 480, ageLabel: '遗留 20 天', degradation: 0.66, note: '老旧指纹，仅脊线中央残留可附着。' },
  { id: 'fp-08', name: '指纹 F-08 · 弓型（30 天）', pattern: 'arch', patternLabel: '弓型纹', seed: 2008, spacing: 11.8, ageHours: 720, ageLabel: '遗留 30 天', degradation: 0.6, note: '长期遗留，残留扩散并斑状缺失。' },
  { id: 'fp-09', name: '指纹 F-09 · 左箕（45 天）', pattern: 'left_loop', patternLabel: '左箕型', seed: 2009, spacing: 10.6, ageHours: 1080, ageLabel: '遗留 45 天', degradation: 0.52, note: '高龄指纹，显现难度高，参数窗口窄。' },
  { id: 'fp-10', name: '指纹 F-10 · 同心斗（60 天）', pattern: 'whorl', patternLabel: '斗型纹', seed: 2010, spacing: 12.0, ageHours: 1440, ageLabel: '遗留 60 天', degradation: 0.46, note: '两个月遗留，需最优粉光组合才有完整还原。' },
  { id: 'fp-11', name: '指纹 F-11 · 帐弓（90 天）', pattern: 'tented_arch', patternLabel: '帐型弓', seed: 2011, spacing: 10.2, ageHours: 2160, ageLabel: '遗留 90 天', degradation: 0.4, note: '极老旧残留，模拟极限考核题。' },
  { id: 'fp-12', name: '指纹 F-12 · 右箕（新鲜）', pattern: 'right_loop', patternLabel: '右箕型', seed: 2012, spacing: 11.4, ageHours: 1, ageLabel: '遗留 1 小时（新鲜）', degradation: 1.0, note: '新鲜指纹，适合练习手法差异。' },
  { id: 'fp-13', name: '指纹 F-13 · 螺旋斗（12 小时）', pattern: 'spiral', patternLabel: '螺旋斗', seed: 2013, spacing: 12.4, ageHours: 12, ageLabel: '遗留 12 小时', degradation: 0.95, note: '螺旋纹线连续，适合观察刷痕方向。' },
  { id: 'fp-14', name: '指纹 F-14 · 弓型（2 天）', pattern: 'arch', patternLabel: '弓型纹', seed: 2014, spacing: 10.9, ageHours: 48, ageLabel: '遗留 2 天', degradation: 0.9, note: '弓型纹线平行度好，便于比对清晰度。' },
  { id: 'fp-15', name: '指纹 F-15 · 左箕（4 天）', pattern: 'left_loop', patternLabel: '左箕型', seed: 2015, spacing: 11.6, ageHours: 96, ageLabel: '遗留 4 天', degradation: 0.82, note: '箕口方向明确，可考核方位角调整。' },
  { id: 'fp-16', name: '指纹 F-16 · 斗型（10 天）', pattern: 'whorl', patternLabel: '斗型纹', seed: 2016, spacing: 12.1, ageHours: 240, ageLabel: '遗留 10 天', degradation: 0.72, note: '斗型中心纹线密集，考验分辨率。' },
  { id: 'fp-17', name: '指纹 F-17 · 右箕（25 天）', pattern: 'right_loop', patternLabel: '右箕型', seed: 2017, spacing: 10.7, ageHours: 600, ageLabel: '遗留 25 天', degradation: 0.58, note: '中老龄，压力过大易糊纹。' },
  { id: 'fp-18', name: '指纹 F-18 · 帐弓（40 天）', pattern: 'tented_arch', patternLabel: '帐型弓', seed: 2018, spacing: 10.5, ageHours: 960, ageLabel: '遗留 40 天', degradation: 0.5, note: '帐弓尖顶处残留易断，考核刷次控制。' },
  { id: 'fp-19', name: '指纹 F-19 · 左箕（75 天）', pattern: 'left_loop', patternLabel: '左箕型', seed: 2019, spacing: 11.1, ageHours: 1800, ageLabel: '遗留 75 天', degradation: 0.44, note: '高难度老旧箕纹。' },
  { id: 'fp-20', name: '指纹 F-20 · 螺旋斗（120 天）', pattern: 'spiral', patternLabel: '螺旋斗', seed: 2020, spacing: 12.8, ageHours: 2880, ageLabel: '遗留 120 天', degradation: 0.36, note: '最老螺旋纹，系统极限场景。' },
];

export const SUBSTRATE_MAP: Record<string, Substrate> = Object.fromEntries(
  SUBSTRATES.map((s) => [s.id, s]),
);
export const FINGERPRINT_MAP: Record<string, Fingerprint> = Object.fromEntries(
  FINGERPRINTS.map((f) => [f.id, f]),
);

/** 20 组测试案例：客体与指纹一一配对（同编号） */
export interface CaseGroup {
  caseId: string;
  index: number;
  object: Substrate;
  fingerprint: Fingerprint;
  title: string;
  difficulty: 1 | 2 | 3;
  scenario: string;
}

export const CASES: CaseGroup[] = SUBSTRATES.map((object, i) => {
  const fingerprint = FINGERPRINTS[i];
  const hard =
    object.recommended.powderId.startsWith('fluoro') ||
    fingerprint.ageHours >= 336 ||
    object.textureKind === 'rust' ||
    object.textureKind === 'print';
  const veryHard = fingerprint.ageHours >= 1080 || object.id === 'obj-15' || object.id === 'obj-19';
  return {
    caseId: `case-${String(i + 1).padStart(2, '0')}`,
    index: i + 1,
    object,
    fingerprint,
    title: `案例 ${String(i + 1).padStart(2, '0')} · ${object.name} / ${fingerprint.patternLabel}`,
    difficulty: (veryHard ? 3 : hard ? 2 : 1) as 1 | 2 | 3,
    scenario: `${object.note} ${fingerprint.note}`,
  };
});

export const CASE_MAP: Record<string, CaseGroup> = Object.fromEntries(
  CASES.map((c) => [c.caseId, c]),
);

/** 材料中文名与教学要点 */
export const MATERIAL_INFO: Record<string, { label: string; desc: string; powderAdvice: string }> = {
  glass: {
    label: '玻璃',
    desc: '光滑、非渗透、高反射；粉末仅附着于残留纹线，背景污染低，但反光强需控制打光方位。',
    powderAdvice: '浅色透明玻璃用黑粉/磁性粉 + 斜光；深色/镀膜玻璃用荧光粉 + 紫外 + 截止滤光片。',
  },
  plastic: {
    label: '塑料',
    desc: '种类多：光滑 PET/ABS/PVC 与粗糙 PE 膜并存；深色塑料与红色塑料需考虑粉-底明度/色相反差。',
    powderAdvice: '浅色光滑面用黑粉/磁性粉；深色 ABS 用荧光粉；半透明颗粒膜宜磁棒轻扫 + 同轴光。',
  },
  paper: {
    label: '纸张',
    desc: '纤维多孔、粉末易嵌入，背景污染随粗糙度上升；涂布纸接近非渗透，报纸/牛皮纸干扰最强。',
    powderAdvice: '轻压少刷；浅色纸可用黑粉 + 同轴光抑制纤维 relief；深色/黄褐色纸用荧光粉 + 滤光片。',
  },
  metal: {
    label: '金属',
    desc: '非渗透但高反射，拉丝/锈蚀纹理干扰大；方位角应垂直拉丝方向，镜面件需避眩光。',
    powderAdvice: '不锈钢/铝/铜用黑粉或磁性粉 + 掠射斜光；锈蚀铁片用荧光粉分离锈色。',
  },
};
