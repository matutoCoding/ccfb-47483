// 打光拍照页：WebGL2 实时多波段渲染 -> 拍照 -> 即时清晰度评分 + 库内比对 -> 保存/提交考核。
import { h, clear, sliderRow, selectRow, toast, metricBar } from '../dom';
import { drawScoreRing as ringDraw } from '../canvas-helpers';
import type { PageModule } from '../../main';
import {
  defaultLighting, wavelengthToRgb, FILTER_META, POWDER_META, FINGERPRINTS,
} from '../../core/catalog';
import type { LightMode, LightingParams, FilterKind } from '../../core/types';
import { session } from '../../core/session';
import { PhotoRenderer } from '../../webgl/renderer';
import { scoreCapture } from '../../core/scoring';
import { matchFingerprints } from '../../core/matching';
import { buildFingerprintField } from '../../core/fingerprint';
import { idbGet, STORE } from '../../core/db';
import { submitTaskScore } from '../../core/exam';
import type { CaptureSession } from '../../core/session';

const MODES: Array<{ id: LightMode; label: string; ico: string; desc: string }> = [
  { id: 'oblique', label: '斜光', ico: '🌗', desc: '低角度掠射，纹线凹凸产生阴影，粉末纹线立体' },
  { id: 'coaxial', label: '同轴光', ico: '💡', desc: '光沿相机轴入射，光滑客体回光、粉纹散射显暗线' },
  { id: 'uv', label: '紫外', ico: '🔆', desc: '365nm 激发荧光粉，配屏障滤光片拍摄发光纹线' },
];

const WL_CHIPS = [
  { nm: 0, label: '白光' },
  { nm: 365, label: '365 紫外' },
  { nm: 450, label: '450 蓝' },
  { nm: 530, label: '530 绿' },
  { nm: 625, label: '625 红' },
];

export const lightingPage: PageModule = {
  mount(root) {
    const examCtx = session.examContext;

    // ---------- WebGL 画布 ----------
    const glCanvas = h('canvas', { class: 'webgl-canvas' }) as HTMLCanvasElement;
    const flash = h('div', { class: 'flash' });
    const rendererError = h('div', { class: 'stage-empty' });
    let renderer: PhotoRenderer | null = null;
    try {
      renderer = new PhotoRenderer(glCanvas, 512);
    } catch (e) {
      rendererError.append(h('span', { class: 'big-ico', text: '🚫' }), h('p', { text: String((e as Error).message) }));
    }

    const hudMode = h('span', { class: 'hud-chip', text: '' });
    const hudWl = h('span', { class: 'hud-chip mono', text: '' });
    const stage = h('div', { class: 'stage' },
      glCanvas, flash,
      h('div', { class: 'stage-hud' }, hudMode, hudWl),
    );
    if (!renderer) {
      glCanvas.style.display = 'none';
      rendererError.append(h('span', { class: 'big-ico', text: '🚫' }), h('p', { text: '当前浏览器不支持 WebGL2 或上下文创建失败，打光仿真无法运行。' }));
      stage.append(rendererError);
    }

    // ---------- 控件 ----------
    const modeBtns: Record<LightMode, HTMLButtonElement> = {} as Record<LightMode, HTMLButtonElement>;
    const modeSeg = h('div', { class: 'seg' },
      ...MODES.map((m) => {
        const b = h('button', {
          attrs: { 'data-mode': m.id, type: 'button' },
          on: { click: () => applyMode(m.id) },
        }, h('span', { class: 'seg-ico', text: m.ico }), m.label) as HTMLButtonElement;
        modeBtns[m.id] = b;
        return b;
      }),
    );
    const modeDesc = h('p', { class: 'panel-hint', text: MODES.find((m) => m.id === session.lighting.mode)!.desc });

    const wlSwatch = h('span', { style: { display: 'inline-block', width: '16px', height: '16px', borderRadius: '4px', border: '1px solid rgba(255,255,255,.3)', verticalAlign: 'middle' } });
    const wlSlider = sliderRow('光源波长', {
      min: 365, max: 680, step: 5, value: Math.max(365, session.lighting.wavelengthNm || 550),
      format: (v) => `${v} nm`,
      onChange: (v) => { session.patchLighting({ wavelengthNm: v }); syncWl(); scheduleRender(); },
    });
    const wlChips = h('div', { class: 'chip-row mt-10' },
      ...WL_CHIPS.map((c) => h('button', {
        class: 'chip',
        attrs: { type: 'button' },
        text: c.label,
        on: { click: () => { session.patchLighting({ wavelengthNm: c.nm }); syncWl(); wlSlider.set(Math.max(365, c.nm || 550)); scheduleRender(); } },
      })),
    );
    function syncWl(): void {
      const nm = session.lighting.wavelengthNm;
      const rgb = wavelengthToRgb(nm);
      wlSwatch.style.background = `rgb(${rgb.map((c) => Math.round(c * 255)).join(',')})`;
      hudWl.textContent = nm === 0 ? '白光全谱' : `${nm} nm`;
      wlChips.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('active', WL_CHIPS[i].nm === nm));
    }

    const angleSlider = sliderRow('入射角（相对法线）', {
      min: 0, max: 88, step: 1, value: session.lighting.angleDeg, format: (v) => `${v}°${v >= 60 ? ' 掠射' : v <= 15 ? ' 近同轴' : ''}`,
      onChange: (v) => { session.patchLighting({ angleDeg: v }); scheduleRender(); },
    });
    const azSlider = sliderRow('方位角', {
      min: 0, max: 360, step: 5, value: session.lighting.azimuthDeg, format: (v) => `${v}°`,
      onChange: (v) => { session.patchLighting({ azimuthDeg: v }); scheduleRender(); },
    });
    const intSlider = sliderRow('光强', {
      min: 0.3, max: 2, step: 0.05, value: session.lighting.intensity, format: (v) => `${v.toFixed(2)}×`,
      onChange: (v) => { session.patchLighting({ intensity: v }); scheduleRender(); },
    });
    const expSlider = sliderRow('曝光补偿', {
      min: -2, max: 2, step: 0.1, value: session.lighting.exposureEv, format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} EV`,
      onChange: (v) => { session.patchLighting({ exposureEv: v }); scheduleRender(); },
    });

    const filterSel = selectRow<FilterKind>('相机滤光片',
      (Object.keys(FILTER_META) as FilterKind[]).map((k) => ({ value: k, label: FILTER_META[k].name })),
      session.lighting.filter,
      (v) => { session.patchLighting({ filter: v }); filterDesc.textContent = FILTER_META[v].desc; scheduleRender(); },
    );
    const filterDesc = h('p', { class: 'panel-hint', text: FILTER_META[session.lighting.filter].desc });

    function applyMode(mode: LightMode): void {
      session.applyLightingParams(defaultLighting(mode), `切换拍摄方式：${MODES.find((m) => m.id === mode)!.label}`);
      syncUI();
      scheduleRender();
      toast(`已应用「${MODES.find((m) => m.id === mode)!.label}」默认光位与滤光配置`, 'info', 1800);
    }

    function syncUI(): void {
      const l = session.lighting;
      for (const m of MODES) modeBtns[m.id].classList.toggle('active', l.mode === m.id);
      modeDesc.textContent = MODES.find((m) => m.id === l.mode)!.desc;
      wlSlider.set(Math.max(365, l.wavelengthNm || 550));
      angleSlider.set(l.angleDeg);
      azSlider.set(l.azimuthDeg);
      intSlider.set(l.intensity);
      expSlider.set(l.exposureEv);
      const sel = filterSel.querySelector('select') as HTMLSelectElement;
      sel.value = l.filter;
      filterDesc.textContent = FILTER_META[l.filter].desc;
      hudMode.textContent = MODES.find((m) => m.id === l.mode)!.label;
      syncWl();
    }
    syncUI();

    // ---------- 实时渲染（rAF 节流） ----------
    let rafId = 0;
    let rafPending = false;
    let disposed = false;
    function renderLive(): void {
      if (!renderer || disposed) return;
      const sim = session.getSimulation();
      renderer.render({
        field: sim.field, result: sim.result, specimen: session.getSpecimen(),
        develop: session.develop, lighting: session.lighting, seed: session.captureSeed(),
      });
    }
    function scheduleRender(): void {
      if (rafPending) return;
      rafPending = true;
      rafId = requestAnimationFrame(() => { rafPending = false; renderLive(); });
    }
    renderLive();

    // ---------- 拍照与评分结果 ----------
    const resultPanel = h('section', { class: 'panel hidden', id: 'capture-result' });
    const captureBtn = h('button', { class: 'btn btn-primary', style: { padding: '13px 26px', fontSize: '15px' }, text: '📸 拍照并评分' }) as HTMLButtonElement;
    let lastCap: CaptureSession | null = null;
    const savedRecordIds = new Set<string>();

    function buildResultPanel(cap: CaptureSession, matches: ReturnType<typeof matchFingerprints>): void {
      clear(resultPanel);
      const s = cap.score;
      const ringCanvas = h('canvas') as HTMLCanvasElement;
      ringDraw(ringCanvas, s.clarity);
      const ring = h('div', { class: 'score-ring' },
        ringCanvas,
        h('div', { class: 'ring-center' },
          h('div', { class: 'ring-num', style: { color: `var(--${s.grade === '优' ? 'good' : s.grade === '良' ? 'accent' : s.grade === '中' ? 'warn' : 'bad'}` } }, String(s.clarity)),
          h('div', { class: 'ring-grade', text: `评级 ${s.grade}` }),
        ),
      );
      const metrics = h('div', { style: { flex: '1', minWidth: '260px' } },
        metricBar('纹线还原程度', s.ridgeRecovery),
        metricBar('脊线 F1（容差）', s.ridgeF1, 'var(--accent-2)'),
        metricBar('对比度', s.contrast, 'var(--good)'),
        metricBar('完整度', s.completeness, 'var(--accent)'),
        metricBar('背景洁净度', s.cleanliness, 'var(--uv)'),
        metricBar('特征点召回', s.minutiaRecall, '#7dd3fc'),
      );

      const matchList = h('div', { class: 'mt-16' },
        h('h4', { class: 'panel-title', text: '库内 1:N 比对（拍摄图 vs 指纹库 20 枚）' }),
        ...matches.slice(0, 5).map((m, i) => h('div', { class: `match-row ${m.fingerprintId === cap.fingerprintId ? 'top' : ''}` },
          h('div', { class: 'match-rank', text: String(i + 1) }),
          h('div', { style: { minWidth: '0' } },
            h('div', { class: 'match-name', text: m.fingerprintName + (m.fingerprintId === cap.fingerprintId ? '  ✓ 当前检材' : '') }),
            h('div', { class: 'match-sub', text: `F1 ${m.f1} · 相关性 ${m.correlation}` },
              h('div', { class: 'match-bar' }, h('b', { style: { width: `${m.score}%` } })),
            ),
          ),
          h('div', { class: 'match-score', text: String(m.score) }),
        )),
      );

      const advice = h('ul', { class: 'advice-list' },
        ...s.advice.map((a, i) => h('li', { class: s.clarity >= 85 && i === 0 ? 'good' : s.clarity < 60 ? 'warn' : '' },
          h('span', { text: s.clarity >= 85 ? '✓' : '▸' }), h('span', { text: a }))),
      );

      const actions = h('div', { class: 'btn-row mt-16' });
      const compareBtn = h('button', { class: 'btn btn-cyan', text: '⚖️ 查看详细比对', on: { click: () => { location.hash = '#/compare'; } } });
      if (examCtx) {
        const submitBtn = h('button', { class: 'btn btn-primary', text: '📝 提交本题成绩', on: { click: () => void submitExamTask(cap, submitBtn) } }) as HTMLButtonElement;
        actions.append(submitBtn, compareBtn);
      } else {
        const saveBtn = h('button', { class: 'btn btn-primary', text: '💾 保存训练记录', on: { click: () => void savePractice(cap, saveBtn) } }) as HTMLButtonElement;
        actions.append(saveBtn, compareBtn);
      }

      resultPanel.append(
        h('div', { class: 'panel-title' }, '📊 拍照评分结果（与原始纹线同源计算）'),
        h('div', { class: 'score-summary' }, ring, metrics),
        advice,
        matchList,
        actions,
        h('p', { class: 'panel-hint', text: `照片参数指纹 #${session.captureSeed().toString(16).slice(0, 8)} · 同组参数可在「训练记录/自检」中复现` }),
      );
      resultPanel.classList.remove('hidden');
      resultPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    async function savePractice(cap: CaptureSession, btn: HTMLButtonElement): Promise<void> {
      btn.disabled = true;
      try {
        const rec = await session.saveRecord(cap, 'practice');
        savedRecordIds.add(cap.id);
        btn.textContent = '✓ 已保存到 IndexedDB';
        toast(`训练记录已保存（评分 ${cap.score.clarity}）`, 'success');
        session.logStep('score', `练习记录保存 ${rec.id}，清晰度 ${cap.score.clarity}`);
      } catch (e) {
        btn.disabled = false;
        toast('保存失败：' + (e as Error).message, 'error');
      }
    }

    async function submitExamTask(cap: CaptureSession, btn: HTMLButtonElement): Promise<void> {
      if (!examCtx) return;
      btn.disabled = true;
      btn.textContent = '提交中…';
      try {
        const rec = await session.saveRecord(cap, 'exam');
        const exam = await idbGet<import('../../core/types').ExamSession>(STORE.exams, examCtx.examId);
        if (!exam) throw new Error('考核会话不存在');
        const { rank } = await submitTaskScore(exam, examCtx.taskIndex, rec.id, cap.score);
        session.beginAttempt(null);
        toast(`本题已提交：${cap.score.clarity} 分${rank ? `，考核完成！平均分 ${rank.avgClarity}` : ''}`, 'success', 3600);
        btn.textContent = rank ? '🏆 考核完成，返回榜单' : '✓ 已提交，返回任务列表';
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-cyan');
        btn.addEventListener('click', () => { location.hash = '#/exam'; }, { once: true });
        const back = h('button', { class: 'btn btn-ghost', text: '返回考核页', on: { click: () => { location.hash = '#/exam'; } } });
        btn.parentElement?.append(back);
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '📝 提交本题成绩';
        toast('提交失败：' + (e as Error).message, 'error');
      }
    }

    captureBtn.addEventListener('click', () => {
      if (!renderer) { toast('WebGL2 不可用，无法拍照', 'error'); return; }
      const sim = session.getSimulation();
      const out = renderer.render({
        field: sim.field, result: sim.result, specimen: session.getSpecimen(),
        develop: session.develop, lighting: session.lighting, seed: session.captureSeed(),
      });
      flash.classList.remove('go');
      void flash.offsetWidth; // 重启动画
      flash.classList.add('go');
      session.logStep('capture', `拍照：${MODES.find((m) => m.id === session.lighting.mode)!.label} / ${session.lighting.wavelengthNm === 0 ? '白光' : session.lighting.wavelengthNm + 'nm'} / ${FILTER_META[session.lighting.filter].name}`);

      const score = scoreCapture(out.imageData, sim.field, {
        powder: session.develop.powder, lighting: session.lighting, develop: session.develop,
        specimen: session.getSpecimen(), developStats: sim.result.stats,
      });
      const libFields = FINGERPRINTS.map((f) => buildFingerprintField(f));
      const matches = matchFingerprints(score.recovered, score.signal, libFields);

      const cap = session.addCapture({
        specimenId: session.specimenId,
        fingerprintId: session.fingerprintId,
        develop: { ...session.develop },
        lighting: { ...session.lighting },
        seed: session.captureSeed(),
        imageData: out.imageData,
        dataUrl: out.dataUrl,
        score,
        matches,
        examId: examCtx?.examId,
        taskIndex: examCtx?.taskIndex,
        caseId: examCtx?.caseId,
      });
      lastCap = cap;
      session.logStep('score', `评分：清晰度 ${score.clarity}，纹线还原 ${score.ridgeRecovery}，F1 ${score.ridgeF1}`);
      buildResultPanel(cap, matches);
      toast(`拍照完成：清晰度 ${score.clarity}（纹线还原 ${score.ridgeRecovery}）`, score.clarity >= 70 ? 'success' : 'info', 3200);
    });

    const powderHint = h('p', { class: 'panel-hint' },
      `当前粉末：${POWDER_META[session.develop.powder].name}。${session.develop.powder === 'fluorescent' ? '荧光粉需在 365/450nm 激发并配合屏障滤光片。' : session.develop.powder === 'magnetic' ? '磁粉在金属/玻璃上表现最佳，斜光或同轴光均可。' : '黑粉适合浅色光滑客体，深色客体请换荧光粉。'}`);

    const examBanner = examCtx ? h('div', { class: 'flag-banner exam' },
      h('span', { class: 'fb-ico', text: '📝' }),
      h('div', { style: { flex: '1' }, text: `考核任务 ${examCtx.taskIndex + 1}：调整光照与滤光，拍到最清晰的纹线后提交本题成绩。` }),
    ) : h('div');

    root.append(
      h('div', { class: 'page-head' },
        h('div', {},
          h('h1', {}, '📷 多波段打光与拍照'),
          h('p', { class: 'sub', text: 'WebGL2 实时渲染光源光谱、入射角/方位角、滤光片透过率与荧光激发发射。三种标准拍法一键预设，所有参数可调；拍照后立即与原始纹线比对评分。' }),
        ),
      ),
      examBanner,
      h('div', { class: 'grid-2-wide' },
        h('div', {},
          h('section', { class: 'panel' },
            h('div', { class: 'panel-title' }, '拍摄方式'),
            modeSeg,
            modeDesc,
          ),
          h('section', { class: 'panel' },
            h('div', { class: 'panel-title' }, '光源与滤光'),
            h('div', { class: 'flex align-center gap-8', style: { marginBottom: '10px' } },
              wlSwatch, h('span', { class: 'slider-label', text: '光源颜色' }),
            ),
            wlSlider.el,
            wlChips,
            h('div', { style: { height: '14px' } }),
            angleSlider.el,
            azSlider.el,
            intSlider.el,
            expSlider.el,
            filterSel,
            filterDesc,
          ),
          h('section', { class: 'panel' },
            powderHint,
            captureBtn,
          ),
        ),
        h('div', {},
          h('section', { class: 'panel stage-card' },
            h('div', { class: 'panel-title' }, '相机取景（实时渲染）'),
            stage,
            h('p', { class: 'panel-hint' }, '画面为 512×512 仿真相机输出；纹线场、粉末场与评分网格像素对齐。'),
          ),
          resultPanel,
        ),
      ),
    );

    return () => { disposed = true; cancelAnimationFrame(rafId); renderer?.dispose(); };
  },
};
