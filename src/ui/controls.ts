// 共享参数控件：滑杆字段、粉种选择、显现参数面板、打光参数面板、案例选择条。
// 面板工厂返回 { el, sync }：滑杆拖拽只自更新并回调；外部（预设/切案例）改参数后调用 sync 同步控件。
import { FILTERS, LIGHT_PRESETS, POWDERS, CASES } from '../core/catalog';
import type { DevelopParams, LightParams, PowderId } from '../core/types';
import { h } from './dom';

export interface SliderHandle {
  el: HTMLElement;
  /** 设置滑杆值；display 可覆盖数值标签（如白光 5500 映射到滑杆顶端） */
  set(v: number, display?: string): void;
}

export interface PanelHandle<T> {
  el: HTMLElement;
  sync(next: T): void;
}

export interface SliderOpts {
  min: number;
  max: number;
  step?: number;
  unit?: string;
  accent?: 'primary' | 'uv';
  format?: (v: number) => string;
  disabled?: boolean;
}

/** 带实时数值的滑杆字段 */
export function sliderField(
  label: string,
  value: number,
  opts: SliderOpts,
  onChange: (v: number) => void,
): SliderHandle {
  const step = opts.step ?? 1;
  const fmt = opts.format ?? ((v: number) => `${v}${opts.unit ?? ''}`);
  const valEl = h('span', { class: 'val' }, fmt(value));
  const range = h('input', {
    type: 'range', min: opts.min, max: opts.max, step, value: Math.max(opts.min, Math.min(opts.max, value)),
    class: opts.accent === 'uv' ? 'uv-range' : '',
    disabled: opts.disabled ? true : undefined,
  }) as HTMLInputElement;
  const paint = (v: number, label?: string) => {
    const cv = Math.max(opts.min, Math.min(opts.max, v));
    const pct = ((cv - opts.min) / (opts.max - opts.min)) * 100;
    range.style.setProperty('--fill', `${pct}%`);
    valEl.textContent = label ?? fmt(v);
  };
  range.addEventListener('input', () => {
    const v = Number(range.value);
    paint(v);
    onChange(v);
  });
  paint(value);
  const el = h('div', { class: 'field' },
    h('div', { class: 'field-label' }, h('span', null, label), valEl),
    range,
  );
  return {
    el,
    set(v: number, display?: string) {
      range.value = String(Math.max(opts.min, Math.min(opts.max, v)));
      paint(v, display);
    },
  };
}

/** 分段选择器（点击自管高亮并回调）；返回元素与 sync */
export function segControl<T extends string>(
  value: T,
  items: { id: T; label: string; activeClass?: string }[],
  onSelect: (id: T) => void,
): { el: HTMLElement; sync(v: T): void } {
  const seg = h('div', { class: 'seg' });
  const buttons = new Map<T, HTMLButtonElement>();
  for (const it of items) {
    const btn = h('button', {
      class: `${it.id === value ? 'active' : ''} ${it.activeClass && it.id === value ? it.activeClass : ''}`,
      onClick: () => onSelect(it.id),
    }, it.label) as HTMLButtonElement;
    buttons.set(it.id, btn);
    seg.appendChild(btn);
  }
  const sync = (v: T) => {
    for (const [id, b] of buttons) {
      b.classList.toggle('active', id === v);
      b.classList.toggle('uv', id === v && items.find((i) => i.id === id)?.activeClass === 'uv');
    }
  };
  return { el: seg, sync };
}

/** 粉种选择卡片网格 */
export function powderPicker(current: PowderId, onSelect: (id: PowderId) => void): { el: HTMLElement; sync(id: PowderId): void } {
  const grid = h('div', { class: 'powder-grid' });
  const cards = new Map<PowderId, HTMLElement>();
  for (const p of POWDERS) {
    const swatch = h('div', {
      class: 'powder-swatch',
      style: {
        background: p.fluorescent
          ? `linear-gradient(135deg, rgb(${p.emitColor.map((c) => Math.round(c * 255)).join(',')}), rgb(${p.bodyColor.map((c) => Math.round(c * 255)).join(',')}))`
          : `linear-gradient(135deg, rgb(${p.bodyColor.map((c) => Math.round(c * 255)).join(',')}), #000)`,
      },
    });
    const card = h('div', {
      class: `powder-card ${p.id === current ? 'selected' : ''}`,
      onClick: () => onSelect(p.id),
      title: p.fit,
    },
      h('span', { class: 'powder-check' }, '✓'),
      swatch,
      h('div', { class: 'powder-name' }, p.name),
      h('div', { class: 'powder-cat' }, p.categoryLabel),
    );
    cards.set(p.id, card);
    grid.appendChild(card);
  }
  return {
    el: grid,
    sync(id: PowderId) {
      for (const [pid, c] of cards) c.classList.toggle('selected', pid === id);
    },
  };
}

/** 显现参数面板 */
export function devPanel(params: DevelopParams, onChange: (next: DevelopParams) => void): PanelHandle<DevelopParams> {
  const root = h('div', null);
  const emit = (patch: Partial<DevelopParams>) => onChange({ ...params, ...patch });

  root.appendChild(h('div', { class: 'section-label' }, '① 选择粉末'));
  const powder = powderPicker(params.powderId, (id) => {
    emit({ powderId: id, applicator: id === 'magnetic' ? 'magnet' : 'brush' });
    powder.sync(id);
    appSeg.sync(id === 'magnetic' ? 'magnet' : 'brush');
  });
  root.appendChild(powder.el);
  const powderDef = POWDERS.find((p) => p.id === params.powderId)!;
  const hint = h('p', { class: 'field-hint', style: { marginTop: 8 } }, `💡 ${powderDef.fit}`);
  root.appendChild(hint);

  root.appendChild(h('div', { class: 'section-label' }, '② 施加方式与刷法'));
  const appSeg = segControl(params.applicator, [
    { id: 'brush', label: '🖌️ 毛刷' },
    { id: 'magnet', label: '🧲 磁棒' },
  ], (id) => emit({ applicator: id }));
  root.appendChild(appSeg.el);

  const techSeg = segControl(params.technique, [
    { id: 'sweep', label: '扫刷（平行）' },
    { id: 'dab', label: '点刷' },
    { id: 'circular', label: '打圈' },
  ], (id) => emit({ technique: id }));
  root.appendChild(h('div', { style: { marginTop: 10 } }, techSeg.el));

  root.appendChild(h('div', { class: 'section-label' }, '③ 手法参数'));
  const sStrokes = sliderField('刷次 / 扫过次数', params.strokes, { min: 4, max: 40, step: 1, unit: ' 次' }, (v) => emit({ strokes: v }));
  const sPressure = sliderField('刷压力', params.pressure, { min: 0.1, max: 1, step: 0.01, format: (v) => `${Math.round(v * 100)}%` }, (v) => emit({ pressure: v }));
  const sAngle = sliderField('刷角（刷毛与表面夹角）', params.brushAngle, { min: 15, max: 90, step: 1, unit: '°' }, (v) => emit({ brushAngle: v }));
  root.append(sStrokes.el, sPressure.el, sAngle.el);

  root.appendChild(h('div', { class: 'card tight', style: { background: 'var(--panel-2)', marginTop: 4 } },
    h('div', { class: 'small muted', style: { lineHeight: 1.7 } },
      '教学要点：压力过大、刷次过多或刷角过躺（<26°）会造成过刷糊纹与背景污染；刷带需充分重叠覆盖印痕。同一组参数的刷痕由参数哈希种子生成，重复运行结果逐像素一致。'),
  ));

  return {
    el: root,
    sync(next: DevelopParams) {
      powder.sync(next.powderId);
      appSeg.sync(next.applicator);
      techSeg.sync(next.technique);
      sStrokes.set(next.strokes);
      sPressure.set(next.pressure);
      sAngle.set(next.brushAngle);
      const pd = POWDERS.find((p) => p.id === next.powderId);
      if (pd) hint.textContent = `💡 ${pd.fit}`;
    },
  };
}

/** 打光参数面板 */
export function lightPanel(light: LightParams, onChange: (next: LightParams) => void): PanelHandle<LightParams> {
  const root = h('div', null);
  const emit = (patch: Partial<LightParams>) => onChange({ ...light, ...patch });

  root.appendChild(h('div', { class: 'section-label' }, '拍摄方式（三种拍法）'));
  const modeSeg = segControl(light.mode, [
    { id: 'oblique', label: '🔦 斜光' },
    { id: 'coaxial', label: '💡 同轴光' },
    { id: 'uv', label: '🟣 紫外荧光', activeClass: 'uv' },
  ], (mode) => {
    const p = LIGHT_PRESETS.find((x) => x.mode === mode)!;
    emit({ mode, wavelength: p.wavelength, angle: p.angle, azimuth: p.azimuth, filterId: p.filterId, intensity: p.intensity });
    panel.sync({ ...light, mode, wavelength: p.wavelength, angle: p.angle, azimuth: p.azimuth, filterId: p.filterId, intensity: p.intensity });
  });
  root.appendChild(modeSeg.el);

  root.appendChild(h('div', { class: 'section-label' }, '光源波长'));
  const wlFormat = (v: number) => (v >= 5500 ? '白光 5500K' : `${v} nm`);
  const sWl = sliderField('峰值波长', Math.min(light.wavelength, 700), {
    min: 365, max: 700, step: 5,
    format: wlFormat,
    accent: light.mode === 'uv' ? 'uv' : 'primary',
  }, (v) => emit({ wavelength: v }));
  if (light.wavelength >= 5500) sWl.set(700, '白光 5500K');
  root.appendChild(sWl.el);
  const wlChips = h('div', { class: 'chips', style: { marginBottom: 4 } },
    ...([['365 紫外', 365], ['395 近紫外', 395], ['450 蓝光', 450], ['525 绿光', 525], ['630 红光', 630], ['白光', 5500]] as const)
      .map(([label, wl]) => h('button', {
        class: 'chip',
        onClick: () => { emit({ wavelength: wl }); panel.sync({ ...light, wavelength: wl }); },
      }, label)),
  );
  root.appendChild(wlChips);

  root.appendChild(h('div', { class: 'section-label' }, '几何角度'));
  const sAngle = sliderField('入射角（相对表面法线）', light.angle, { min: 0, max: 85, step: 1, unit: '°' }, (v) => emit({ angle: v }));
  const sAz = sliderField('方位角（斜光方向）', light.azimuth, { min: 0, max: 360, step: 5, unit: '°' }, (v) => emit({ azimuth: v }));
  root.append(sAngle.el, sAz.el);

  root.appendChild(h('div', { class: 'section-label' }, '滤光片（相机端）'));
  const filterSel = h('select', {
    onChange: (e: Event) => emit({ filterId: (e.target as HTMLSelectElement).value as LightParams['filterId'] }),
  }, ...FILTERS.map((f) => h('option', { value: f.id }, `${f.name} — ${f.desc}`))) as HTMLSelectElement;
  filterSel.value = light.filterId;
  root.appendChild(filterSel);
  const fHint = h('p', { class: 'field-hint' }, FILTERS.find((f) => f.id === light.filterId)!.desc);
  root.appendChild(fHint);

  root.appendChild(h('div', { class: 'section-label' }, '曝光'));
  const sInt = sliderField('光强 / 曝光', light.intensity, { min: 0.4, max: 1.6, step: 0.05, format: (v) => `${Math.round(v * 100)}%` }, (v) => emit({ intensity: v }));
  root.appendChild(sInt.el);

  root.appendChild(h('div', { class: 'section-label' }, '标准拍法预设'));
  const presetChips = h('div', { class: 'chips' },
    ...LIGHT_PRESETS.map((p) => h('button', {
      class: 'chip',
      title: p.desc,
      onClick: () => {
        const next: LightParams = { mode: p.mode, wavelength: p.wavelength, angle: p.angle, azimuth: p.azimuth, filterId: p.filterId, intensity: p.intensity };
        emit(next);
        panel.sync(next);
      },
    }, p.label)),
  );
  root.appendChild(presetChips);

  const panel: PanelHandle<LightParams> = {
    el: root,
    sync(next: LightParams) {
      modeSeg.sync(next.mode);
      if (next.wavelength >= 5500) sWl.set(700, '白光 5500K');
      else sWl.set(next.wavelength);
      sAngle.set(next.angle);
      sAz.set(next.azimuth);
      sInt.set(next.intensity);
      filterSel.value = next.filterId;
      const fd = FILTERS.find((f) => f.id === next.filterId);
      if (fd) fHint.textContent = fd.desc;
    },
  };
  return panel;
}

/** 20 组案例横向选择条 */
export function caseStrip(currentCaseId: string, onPick: (caseId: string) => void): HTMLElement {
  const strip = h('div', { class: 'case-strip' });
  for (const c of CASES) {
    const diff = h('div', { class: 'cp-diff' },
      ...[1, 2, 3].map((d) => h('span', { class: `diff-dot d${d} ${c.difficulty >= d ? 'on' : ''}` })),
    );
    const pill = h('button', {
      class: `case-pill ${c.caseId === currentCaseId ? 'active' : ''}`,
      onClick: () => onPick(c.caseId),
    },
      h('div', { class: 'cp-id' }, c.caseId.toUpperCase()),
      h('div', { class: 'cp-name', title: c.title }, `${c.object.name}·${c.fingerprint.patternLabel}`),
      diff,
    );
    strip.appendChild(pill);
  }
  return strip;
}
