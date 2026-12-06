// 显现页：选客体/指纹/遗留时间 -> 选粉末与刷显手法 -> 逐遍刷显动画 -> 确定性粉末场预览。
// 所有参数进入 session，生成可复现的 PowderResult，供打光拍照页 WebGL 渲染。

import { h, clear, sliderRow, toast, badge } from '../dom';
import type { SliderRow } from '../dom';
import type { PageModule } from '../../main';
import {
  SPECIMENS, FINGERPRINTS, MATERIAL_LABEL, PATTERN_LABEL, POWDER_META, CASES,
  defaultDevelop, referenceParams, developSeedFor, FIELD_N,
} from '../../core/catalog';
import type { PowderKind, DevelopParams } from '../../core/types';
import { session } from '../../core/session';
import { DevelopSim, composeDevelopImage, simulateDevelop } from '../../core/powder';
import type { PowderResult, StrokePath } from '../../core/powder';
import { configFingerprint } from '../../core/rng';

const POWDER_ORDER: PowderKind[] = ['black', 'magnetic', 'fluorescent'];

function recommendDevelop(): DevelopParams {
  const pair = CASES.find((c) => c.specimenId === session.specimenId && c.fingerprintId === session.fingerprintId);
  if (pair) return referenceParams(pair).develop;
  const spec = session.getSpecimen();
  const powder = POWDER_ORDER.reduce((a, b) => (spec.powderAffinity[a] >= spec.powderAffinity[b] ? a : b));
  const p = defaultDevelop(powder);
  p.brushPasses = 5;
  p.brushPressure = spec.material === 'paper' ? 0.45 : 0.55;
  p.powderLoad = spec.material === 'paper' ? 0.5 : 0.6;
  p.coverage = 0.85;
  p.magneticMethod = 'wand';
  p.seed = developSeedFor(session.specimenId, session.fingerprintId, p);
  return p;
}

export const developPage: PageModule = {
  mount(root) {
    const examCtx = session.examContext;
    const examCase = examCtx ? CASES.find((c) => c.id === examCtx.caseId) : undefined;

    // ---------- 舞台 ----------
    const stageCanvas = h('canvas', { class: 'stage-canvas', attrs: { width: FIELD_N, height: FIELD_N } }) as HTMLCanvasElement;
    const sctx = stageCanvas.getContext('2d')!;
    const cursor = h('div', { class: 'brush-cursor' });
    const flash = h('div', { class: 'flash' });
    const phaseText = h('span', { class: 'phase-text', text: '设置参数后点击「开始刷显」' });
    const progressFill = h('div', { class: 'progress-fill' });
    const hudPowder = h('span', { class: 'hud-chip', text: POWDER_META[session.develop.powder].name });
    const hudMat = h('span', { class: 'hud-chip' });

    const statCover = h('b', { text: '—' });
    const statPowder = h('b', { text: '—' });
    const statDust = h('b', { text: '—' });
    const statHint = h('p', { class: 'panel-hint', text: '刷显后在此显示附着统计。' });

    const stage = h('div', { class: 'stage' },
      stageCanvas,
      h('div', { class: 'stage-hud' }, hudMat, hudPowder),
      cursor, flash,
      h('div', { class: 'stage-bottom' },
        phaseText,
        h('div', { class: 'progress-track' }, progressFill),
      ),
    );

    function paintResult(result: PowderResult): void {
      const img = composeDevelopImage(result, session.getSpecimen(), session.develop.seed);
      sctx.putImageData(img, 0, 0);
    }

    function updateStats(r: PowderResult): void {
      statCover.textContent = `${Math.round(r.stats.ridgeCoverage * 100)}%`;
      statPowder.textContent = `${Math.round(r.stats.ridgePowderMean * 100)}%`;
      statDust.textContent = `${Math.round(r.stats.bgDustRatio * 100)}%`;
      if (r.stats.overBrush > 0.25) {
        statHint.textContent = `⚠ 过刷指数 ${Math.round(r.stats.overBrush * 100)}%：刷压/遍数偏高，纹线可能被磨断。`;
        statHint.style.color = 'var(--warn)';
      } else if (r.stats.bgDustMean > 0.05) {
        statHint.textContent = `背景有一定底灰（均值 ${r.stats.bgDustMean.toFixed(3)}），可轻扫去浮粉或降低粉量。`;
        statHint.style.color = 'var(--fg-muted)';
      } else {
        statHint.textContent = '粉末选择性良好：纹线着粉充分、背景干净。';
        statHint.style.color = 'var(--good)';
      }
    }

    // 初始画面：已有缓存则恢复，否则绘制裸客体
    const cached = session.getCachedSim();
    if (cached && cached.result) {
      paintResult(cached.result);
      updateStats(cached.result);
      phaseText.textContent = '已载入上次刷显结果，可直接进入打光拍照';
    } else {
      const bare = session.createDevelopSim();
      paintResult(bare.finish());
    }

    // ---------- 左侧控件 ----------
    const specSel = h('select', { class: 'select', on: { change: () => {
      session.setSpecimenId(specSel.value);
      refreshSpecInfo();
      syncSeedText();
      markDirty();
    } } }) as HTMLSelectElement;
    for (const mat of ['glass', 'plastic', 'paper', 'metal'] as const) {
      const og = h('optgroup', { attrs: { label: MATERIAL_LABEL[mat] } });
      for (const s of SPECIMENS.filter((x) => x.material === mat)) {
        og.append(h('option', { attrs: { value: s.id }, text: `${s.name}` }));
      }
      specSel.append(og);
    }
    specSel.value = session.specimenId;

    const fpSel = h('select', { class: 'select', on: { change: () => {
      session.setFingerprintId(fpSel.value);
      ageSlider.set(session.getFpDef().ageHours);
      syncSeedText();
      markDirty();
    } } }) as HTMLSelectElement;
    for (const pat of ['loop', 'whorl', 'arch', 'tented', 'composite'] as const) {
      const og = h('optgroup', { attrs: { label: PATTERN_LABEL[pat] } });
      for (const f of FINGERPRINTS.filter((x) => x.pattern === pat)) {
        og.append(h('option', { attrs: { value: f.id }, text: f.name }));
      }
      fpSel.append(og);
    }
    fpSel.value = session.fingerprintId;

    function ageText(v: number): string {
      return v < 24 ? `遗留 ${v} h` : `遗留 ${v}h（${(v / 24).toFixed(v % 24 === 0 ? 0 : 1)} 天）`;
    }
    const ageSlider = sliderRow('遗留时间', {
      min: 0, max: 336, step: 1, value: session.getFpDef().ageHours,
      format: (v) => ageText(v),
      onChange: (v) => {
        void session.setFingerprintAge(session.fingerprintId, v);
        syncSeedText();
        markDirty();
      },
    });

    const specInfo = h('div', { class: 'panel', style: { padding: '12px 14px', background: 'var(--panel-2)' } });
    function refreshSpecInfo(): void {
      clear(specInfo);
      const s = session.getSpecimen();
      hudMat.textContent = MATERIAL_LABEL[s.material];
      hudMat.className = `hud-chip badge ${s.material}`;
      specInfo.append(
        h('div', { class: 'flex between align-center' },
          h('b', { style: { fontSize: '13.5px' }, text: s.name }),
          badge(MATERIAL_LABEL[s.material], s.material),
        ),
        h('p', { class: 'panel-hint', style: { fontSize: '12.5px', margin: '6px 0 10px' }, text: s.note }),
        h('div', { class: 'affinity-mini', style: { gap: '10px' } },
          ...POWDER_ORDER.map((p) => h('span', { class: 'am', dataset: { p }, style: { flex: '1' }, title: POWDER_META[p].name },
            h('i', { style: { width: '100%', height: '5px' } }, h('b', {
              style: { width: `${Math.round(s.powderAffinity[p] * 100)}%`, background: p === 'fluorescent' ? '#a3e635' : p === 'magnetic' ? '#b8c4d4' : '#8b98a8' },
            })),
            `${POWDER_META[p].short} ${Math.round(s.powderAffinity[p] * 100)}%`,
          )),
        ),
      );
    }
    refreshSpecInfo();

    // ---------- 粉末卡 ----------
    const powderCards: Record<PowderKind, HTMLElement> = {} as Record<PowderKind, HTMLElement>;
    const powderWrap = h('div', { class: 'powder-cards' });
    for (const p of POWDER_ORDER) {
      const meta = POWDER_META[p];
      const dotColor = p === 'fluorescent' ? 'radial-gradient(circle at 35% 30%, #e6f5b0, #9cc23a)'
        : p === 'magnetic' ? 'radial-gradient(circle at 35% 30%, #8b95a5, #2c313a)'
        : 'radial-gradient(circle at 35% 30%, #555a64, #0c0d10)';
      const card = h('div', {
        class: `powder-card ${session.develop.powder === p ? 'selected' : ''}`,
        on: { click: () => selectPowder(p) },
      },
        h('span', { class: 'powder-dot', style: { background: dotColor } }),
        h('div', { style: { minWidth: '0' } },
          h('div', { class: 'pc-name' }, meta.name, badge(p === 'fluorescent' ? '紫外/蓝光激发' : p === 'magnetic' ? '含铁粉' : '碳黑', p === 'fluorescent' ? 'uv' : '')),
          h('div', { class: 'pc-desc', text: meta.desc }),
        ),
      );
      powderCards[p] = card;
      powderWrap.append(card);
    }

    const methodRow = h('div', { class: 'field' });
    const methodSelect = h('select', { class: 'select', on: { change: () => {
      session.patchDevelop({ magneticMethod: (methodSelect as HTMLSelectElement).value as 'wand' | 'brush' });
      markDirty();
    } } }) as HTMLSelectElement;
    methodSelect.append(
      h('option', { attrs: { value: 'wand' }, text: '磁棒悬扫（推荐：粉束柔软、不伤纹线、背景干净）' }),
      h('option', { attrs: { value: 'brush' }, text: '普通刷扫（机械接触，底灰较多）' }),
    );
    methodSelect.value = session.develop.magneticMethod;
    methodRow.append(h('label', { class: 'field-label', text: '磁性粉施粉方式' }), methodSelect);
    methodRow.classList.toggle('hidden', session.develop.powder !== 'magnetic');

    function selectPowder(p: PowderKind): void {
      session.patchDevelop({ powder: p }, `选择粉末：${POWDER_META[p].name}`);
      for (const k of POWDER_ORDER) powderCards[k].classList.toggle('selected', k === p);
      hudPowder.textContent = POWDER_META[p].name;
      methodRow.classList.toggle('hidden', p !== 'magnetic');
      if (p === 'magnetic') session.patchDevelop({ magneticMethod: 'wand' });
      syncSeedText();
      markDirty();
    }

    const passesSlider = sliderRow('刷显遍数', { min: 1, max: 10, step: 1, value: session.develop.brushPasses, unit: ' 遍', onChange: (v) => { session.patchDevelop({ brushPasses: v }); syncSeedText(); markDirty(); } });
    const pressureSlider = sliderRow('刷压', { min: 0.1, max: 1, step: 0.01, value: session.develop.brushPressure, format: (v) => `${Math.round(v * 100)}%`, onChange: (v) => { session.patchDevelop({ brushPressure: v }); syncSeedText(); markDirty(); } });
    const coverageSlider = sliderRow('扫过覆盖', { min: 0.2, max: 1, step: 0.01, value: session.develop.coverage, format: (v) => `${Math.round(v * 100)}%`, onChange: (v) => { session.patchDevelop({ coverage: v }); syncSeedText(); markDirty(); } });
    const loadSlider = sliderRow('粉末用量', { min: 0.1, max: 1, step: 0.01, value: session.develop.powderLoad, format: (v) => `${Math.round(v * 100)}%`, onChange: (v) => { session.patchDevelop({ powderLoad: v }); syncSeedText(); markDirty(); } });

    const seedText = h('span', { class: 'mono', text: '' });
    const dirtyDot = h('span', { class: 'badge warn hidden', text: '参数已修改，需重新刷显' });
    function syncSeedText(): void {
      const fpDef = session.getFpDef();
      const fp = configFingerprint(session.specimenId, session.fingerprintId, fpDef.ageHours, session.develop);
      seedText.textContent = `参数指纹 #${fp} · 仿真种子 ${session.develop.seed.toString(16).padStart(8, '0')}`;
    }
    syncSeedText();
    function markDirty(): void { dirtyDot.classList.remove('hidden'); }

    // ---------- 动作按钮 ----------
    let running = false;
    let cancelled = false;
    let rafId = 0;

    const runBtn = h('button', { class: 'btn btn-primary btn-block', style: { padding: '13px', fontSize: '15px' }, text: '🖌️ 开始刷显（逐遍模拟）' }) as HTMLButtonElement;
    const recommendBtn = h('button', { class: 'btn btn-ghost', text: '✨ 填入推荐参数' });
    const verifyBtn = h('button', { class: 'btn btn-ghost', text: '🔁 复现校验' });
    const nextBtn = h('button', { class: 'btn btn-cyan btn-block', style: { padding: '12px' }, text: '下一步：打光拍照 →' });

    const controlsFieldset = h('fieldset', { style: { border: 'none', margin: '0', padding: '0', minWidth: '0' } },
      h('div', { class: 'field' },
        h('label', { class: 'field-label', text: '① 选择客体' }), specSel,
      ),
      h('div', { class: 'field' },
        h('label', { class: 'field-label', text: '② 选择指纹' }), fpSel,
      ),
      ageSlider.el,
      specInfo,
      h('div', { class: 'field', style: { marginTop: '14px' } },
        h('label', { class: 'field-label', text: '③ 选择粉末' }), powderWrap,
      ),
      methodRow,
      h('div', { class: 'field', style: { marginTop: '14px' } },
        h('label', { class: 'field-label', text: '④ 刷显手法参数' }),
        passesSlider.el, pressureSlider.el, coverageSlider.el, loadSlider.el,
      ),
    ) as HTMLFieldSetElement;

    function syncControlsFromParams(p: DevelopParams): void {
      for (const k of POWDER_ORDER) powderCards[k].classList.toggle('selected', k === p.powder);
      hudPowder.textContent = POWDER_META[p.powder].name;
      methodRow.classList.toggle('hidden', p.powder !== 'magnetic');
      methodSelect.value = p.magneticMethod;
      passesSlider.set(p.brushPasses);
      pressureSlider.set(p.brushPressure);
      coverageSlider.set(p.coverage);
      loadSlider.set(p.powderLoad);
      syncSeedText();
    }

    function wait(ms: number): Promise<void> {
      return new Promise((res) => setTimeout(res, ms));
    }

    function animateCursor(path: StrokePath | undefined, duration: number): Promise<void> {
      if (!path || path.pts.length < 2) return wait(duration * 0.5);
      cursor.style.display = 'block';
      const rect = stage.getBoundingClientRect();
      const diam = Math.max(34, Math.min(120, path.halfWidth * 2 * rect.width * 1.15));
      cursor.style.width = `${diam}px`;
      cursor.style.height = `${diam}px`;
      cursor.style.margin = '0';
      cursor.style.transform = 'translate(-50%, -50%)';
      const pts = path.pts;
      const totalFrames = Math.max(10, Math.round(duration / 16));
      return new Promise((resolve) => {
        let frame = 0;
        let finished = false;
        const finish = (): void => {
          if (finished) return;
          finished = true;
          clearTimeout(safety);
          cursor.style.display = 'none';
          resolve();
        };
        // 兜底：即便 rAF 在极端环境被节流/停顿，刷显流程也不会挂起
        const safety = setTimeout(finish, duration + 1200);
        const step = (): void => {
          if (cancelled) { finish(); return; }
          frame++;
          const t = Math.min(1, frame / totalFrames);
          const f = t * (pts.length - 1);
          const i = Math.max(0, Math.min(pts.length - 2, Math.floor(f)));
          const lt = f - i;
          const [x0, y0] = pts[i];
          const [x1, y1] = pts[i + 1];
          const x = (x0 + (x1 - x0) * lt) * rect.width;
          const y = (y0 + (y1 - y0) * lt) * rect.height;
          cursor.style.left = `${x}px`;
          cursor.style.top = `${y}px`;
          if (frame < totalFrames) rafId = requestAnimationFrame(step);
          else finish();
        };
        rafId = requestAnimationFrame(step);
      });
    }

    async function runAnimation(): Promise<void> {
      if (running) return;
      running = true;
      runBtn.disabled = true;
      controlsFieldset.disabled = true;
      dirtyDot.classList.add('hidden');
      cancelled = false;
      session.refreshDevelopSeed();
      const sim = session.createDevelopSim();
      const passes = session.develop.brushPasses;
      progressFill.style.width = '4%';
      phaseText.textContent = '开始刷显…';
      paintResult(sim.finish());
      try {
        for (let p = 0; p < passes; p++) {
          if (cancelled) return;
          phaseText.textContent = `第 ${p + 1}/${passes} 遍刷显 · 粉末选择性附着于纹线`;
          sim.applyPass(p);
          const snap = sim.finish();
          paintResult(snap);
          updateStats(snap);
          progressFill.style.width = `${Math.round(((p + 1) / passes) * 100)}%`;
          const paths = sim.pathsByPass[p] ?? [];
          await animateCursor(paths[0], 380);
          if (cancelled) return;
          await wait(60);
        }
        const result = sim.finish();
        session.setSimFromSimulator(sim, result);
        session.logStep('develop',
          `刷显完成：${POWDER_META[session.develop.powder].name}，${passes} 遍，刷压 ${Math.round(session.develop.brushPressure * 100)}%，粉量 ${Math.round(session.develop.powderLoad * 100)}%`);
        phaseText.textContent = `✓ 刷显完成（参数指纹 ${configFingerprint(session.specimenId, session.fingerprintId, session.getFpDef().ageHours, session.develop).slice(0, 8)}）`;
        toast('刷显完成，可进入打光拍照', 'success');
      } finally {
        running = false;
        runBtn.disabled = false;
        controlsFieldset.disabled = false;
        cursor.style.display = 'none';
      }
    }

    runBtn.addEventListener('click', () => void runAnimation());
    recommendBtn.addEventListener('click', () => {
      const p = recommendDevelop();
      session.applyDevelopParams(p, '填入推荐参数');
      syncControlsFromParams(p);
      toast('已按当前客体/指纹填入推荐粉末与手法', 'success');
      void runAnimation();
    });
    verifyBtn.addEventListener('click', () => {
      const cached = session.getSimulation();
      const fresh = simulateDevelop(cached.field, session.getSpecimen(), session.develop);
      if (fresh.checksum === cached.result.checksum && fresh.powder.length === cached.result.powder.length) {
        toast(`复现一致：同参数粉末场校验和 ${fresh.checksum.toString(16).padStart(8, '0')}`, 'success', 3600);
        session.logStep('develop', `复现校验通过（checksum ${fresh.checksum.toString(16)}）`);
      } else {
        toast('复现校验不一致，请检查种子逻辑', 'error');
      }
    });
    nextBtn.addEventListener('click', () => {
      session.logStep('light', '进入打光拍照页');
      location.hash = '#/lighting';
    });

    // 考试模式锁定检材选择
    if (examCtx) {
      specSel.value = session.specimenId;
      fpSel.value = session.fingerprintId;
      specSel.disabled = true;
      fpSel.disabled = true;
      ageSlider.input.disabled = true;
      ageSlider.el.classList.add('is-disabled');
    }

    const examBanner = examCase ? h('div', { class: 'flag-banner exam' },
      h('span', { class: 'fb-ico', text: '📝' }),
      h('div', { style: { flex: '1' } },
        h('b', { text: `考核任务 ${String(examCtx!.taskIndex + 1).padStart(2, '0')} · ${examCase.title}` }),
        h('div', { text: examCase.scenario, style: { marginTop: '2px' } }),
      ),
      h('button', { class: 'btn btn-sm btn-ghost', on: { click: () => { location.hash = '#/exam'; } }, text: '任务列表' }),
    ) : h('div');

    root.append(
      h('div', { class: 'page-head' },
        h('div', {},
          h('h1', {}, '🖌️ 潜在指纹显现工作台'),
          h('p', { class: 'sub', text: '选择客体与指纹（可设遗留时间），选择粉末与刷显手法后开始刷显。粉末附着、背景滞留、刷扫清理与过刷磨损均由确定性仿真计算；同一组参数生成逐像素相同的显现结果（见参数指纹与复现校验）。' }),
        ),
      ),
      examBanner,
      h('div', { class: 'grid-2' },
        h('div', {},
          h('section', { class: 'panel' },
            h('div', { class: 'panel-title' }, h('span', { class: 'step-no', text: '1' }), '检材与显现参数', dirtyDot),
            controlsFieldset,
            h('div', { class: 'mt-16' }, seedText),
          ),
          h('section', { class: 'panel' },
            h('div', { class: 'panel-title' }, h('span', { class: 'step-no', text: '2' }), '执行刷显'),
            h('div', { class: 'btn-row' }, runBtn),
            h('div', { class: 'btn-row mt-10' }, recommendBtn, verifyBtn),
            h('div', { class: 'mt-16' }, nextBtn),
          ),
        ),
        h('div', {},
          h('section', { class: 'panel stage-card' },
            h('div', { class: 'panel-title' }, '显现效果（粉末场实时合成预览）'),
            stage,
            h('div', { class: 'stat-chips' },
              h('div', { class: 'stat-chip' }, statCover, h('span', { text: '纹线有效覆盖' })),
              h('div', { class: 'stat-chip' }, statPowder, h('span', { text: '纹线着粉密度' })),
              h('div', { class: 'stat-chip' }, statDust, h('span', { text: '背景底灰指数' })),
            ),
            statHint,
            h('p', { class: 'panel-hint' }, '提示：黑粉/磁粉在可见光下呈深色纹线；荧光粉的发光着色在「打光拍照」页的紫外/蓝光激发与滤光片下呈现。'),
          ),
        ),
      ),
    );

    return () => { cancelled = true; cancelAnimationFrame(rafId); running = false; };
  },
};
