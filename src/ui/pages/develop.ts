// 显现工位：选案例 -> 调粉种/手法参数 -> 播放确定性刷显动画 -> 查看粉末附着 -> 前往打光拍照
import { CASE_MAP, POWDER_MAP } from '../../core/catalog';
import type { DevelopParams, Fingerprint } from '../../core/types';
import { DevelopSimulation } from '../../core/develop';
import { generateRidges, formatAge } from '../../core/fingerprint';
import { buildPhoto } from '../../core/optics';
import { FILTER_MAP } from '../../core/catalog';
import { h, toast } from '../dom';
import { caseStrip, devPanel, sliderField, type PanelHandle, type SliderHandle } from '../controls';
import { compositeFields, putRgba, attachmentStats } from '../preview';
import type { PageModule, AppContext } from '../app';

const AGE_MIN = 0.5;
const AGE_MAX = 2880; // 120 天
const ageToPos = (h: number) => (Math.log(h / AGE_MIN) / Math.log(AGE_MAX / AGE_MIN)) * 100;
const posToAge = (v: number) => AGE_MIN * Math.pow(AGE_MAX / AGE_MIN, v / 100);
const AGE_PRESETS = [
  ['新鲜 0.5h', 0.5], ['6 小时', 6], ['1 天', 24], ['7 天', 168], ['30 天', 720], ['90 天', 2160], ['120 天', 2880],
] as const;

const INSPECT_LIGHT = {
  mode: 'oblique' as const, wavelength: 5500, angle: 58, azimuth: 35,
  filterId: 'none' as const, intensity: 1,
};

export const developPage: PageModule = {
  mount(root: HTMLElement, ctx: AppContext): (() => void) | void {
    const c = CASE_MAP[ctx.state.caseId];
    if (!c) {
      root.appendChild(h('div', { class: 'empty' }, h('h3', null, '未选择案例')));
      return;
    }
    // 稳定参数对象：控件回调原地合并，避免闭包旧值丢字段
    const params: DevelopParams = ctx.state.devParams;
    const sub = c.object;
    const fp = c.fingerprint;
    // 遗留时间可在本工位调节（覆盖指纹库自带年龄）；纹线几何不变，残留场随年龄重建
    let ageHours = ctx.state.ageHours ?? fp.ageHours;
    const effFp: Fingerprint = { ...fp, ageHours };
    const powder = POWDER_MAP[params.powderId];

    let timer: number | null = null;
    let sim: DevelopSimulation | null = null;
    let lastDev = null as null | ReturnType<DevelopSimulation['finish']>;
    let dirty = false;
    let disposed = false;

    const head = h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, h('span', { class: 'h-ico' }, '🧹'), '潜在指纹显现'),
        h('p', { class: 'desc' }, `当前案例 ${c.caseId.toUpperCase()}：${c.scenario}`),
      ),
      h('div', { class: 'head-actions' },
        h('button', {
          class: 'btn',
          onClick: () => {
            ctx.selectCase(c.caseId, { resetParams: true });
            ctx.navigate('/develop');
          },
        }, '↺ 载入该案例参考参数'),
        h('button', { class: 'btn primary', onClick: () => ctx.navigate('/light') }, '下一步：打光拍照 →'),
      ),
    );

    const stripCard = h('div', { class: 'card', style: { marginBottom: 16, padding: '12px 14px 4px' } },
      h('div', { class: 'card-title', style: { marginBottom: 4 } }, h('span', { class: 'ico' }, '🗂️'), '20 组测试案例（客体 × 指纹）'),
      caseStrip(c.caseId, (id) => {
        ctx.selectCase(id);
        ctx.log('显现', '切换案例', id);
        ctx.navigate('/develop');
      }),
    );

    // 左：视口与播放控制
    const canvas = h('canvas', { class: 'photo-canvas', width: 512, height: 512 }) as HTMLCanvasElement;
    const hudTop = h('div', { class: 'vf-hud' },
      h('span', { class: 'vf-badge' }, `${c.caseId.toUpperCase()} · ${sub.name}`),
      h('span', { class: 'vf-badge', id: 'hud-seed' }, 'seed 待刷显'),
    );
    const hudBottom = h('div', { class: 'vf-bottom-hud' },
      h('span', { class: 'vf-badge', id: 'hud-powder' }, powder.name),
      h('span', { class: 'vf-badge', id: 'hud-status' }, '待刷显'),
    );
    const viewport = h('div', { class: 'viewport' },
      canvas,
      h('div', { class: 'vf-overlay' },
        h('span', { class: 'vf-corner tl' }), h('span', { class: 'vf-corner tr' }),
        h('span', { class: 'vf-corner bl' }), h('span', { class: 'vf-corner br' }),
      ),
      hudTop, hudBottom,
    );

    const progressBar = h('div', { class: 'brush-progress' }, h('i', { id: 'brush-fill' }));
    const statusText = h('div', { class: 'brush-status' },
      h('span', { id: 'brush-step' }, '准备就绪'),
      h('span', { id: 'brush-pct' }, '0%'),
    );
    const statsHost = h('div', { class: 'kv-grid', style: { marginTop: 12 } });

    const btnRun = h('button', { class: 'btn primary lg', id: 'btn-run' }, '▶ 开始刷显');
    const btnSkip = h('button', { class: 'btn lg', id: 'btn-skip', disabled: true }, '⏭ 立即完成');
    const btnReset = h('button', { class: 'btn lg', id: 'btn-reset' }, '🔄 重置');
    const btnNext = h('button', { class: 'btn cyan lg', id: 'btn-next', disabled: true }, '📷 去打光拍照');

    const controlsLeft = h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '🎥'), '刷显过程仿真'),
        h('span', { class: 'badge blue' }, '确定性 · 可复现'),
      ),
      viewport,
      progressBar,
      statusText,
      statsHost,
      h('div', { class: 'row', style: { marginTop: 14 } }, btnRun, btnSkip, btnReset, btnNext),
      h('p', { class: 'field-hint', style: { marginTop: 10 } }, '动画按参数生成的刷痕时间线逐痕沉积粉末；同参数重复播放结果完全相同。'),
    );

    // 右：案例信息 + 参数面板
    const ageVal = h('div', { class: 'v', id: 'age-kv-val', style: { fontSize: 12.5 } }, formatAge(ageHours));
    const applyAge = (hHours: number) => {
      ageHours = hHours;
      effFp.ageHours = hHours;
      ctx.state.ageHours = hHours;
      ageVal.textContent = formatAge(hHours);
      dirty = true;
      btnNext.disabled = true;
      const st = document.getElementById('hud-status');
      if (st) st.textContent = '遗留时间已调整，请重新刷显';
    };
    const ageSlider = sliderField('遗留时间（对数刻度）', ageToPos(ageHours), {
      min: 0, max: 100, step: 1,
      format: (pos) => formatAge(posToAge(pos)),
    }, (pos) => applyAge(posToAge(pos)));
    const ageBlock = h('div', null,
      h('div', { class: 'section-label' }, '遗留时间（沉积老化）'),
      ageSlider.el,
      h('div', { class: 'chips' },
        ...AGE_PRESETS.map(([label, hHours]) => h('button', {
          class: 'chip',
          onClick: () => {
            ageSlider.set(ageToPos(hHours), formatAge(hHours));
            applyAge(hHours);
          },
        }, label)),
      ),
      h('p', { class: 'field-hint' }, '遗留越久，残留衰减、扩散与斑状缺失越明显；调节后需重新刷显，打光/比对将沿用该年龄。'),
    );

    const infoCard = h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '📋'), '案例档案'),
        h('span', { class: `badge ${c.difficulty === 1 ? 'ok' : c.difficulty === 2 ? 'warn' : 'bad'}` },
          `难度 ${{ 1: '★☆☆', 2: '★★☆', 3: '★★★' }[c.difficulty]}`),
      ),
      h('div', { class: 'kv-grid' },
        kv('客体材质', `${sub.materialLabel} · ${sub.name}`),
        kv('纹型', fp.patternLabel),
        h('div', { class: 'kv' }, h('div', { class: 'k' }, '遗留时间'), ageVal),
        kv('推荐粉种', POWDER_MAP[sub.recommended.powderId].name),
        kv('推荐拍法', sub.recommended.lightMode === 'uv' ? '紫外荧光' : sub.recommended.lightMode === 'coaxial' ? '同轴光' : '斜光'),
        kv('推荐滤光', FILTER_MAP[sub.recommended.filterId].name),
      ),
      h('p', { class: 'small muted mt-12', style: { lineHeight: 1.7 } }, c.scenario),
      ageBlock,
    );

    const paramHost = h('div', { class: 'card' });
    let panel: PanelHandle<DevelopParams>;
    const buildPanel = () => {
      paramHost.replaceChildren();
      panel = devPanel(params, (next) => {
        Object.assign(params, next);
        ctx.state.devParams = params;
        dirty = true;
        btnNext.disabled = true;
        document.getElementById('hud-status')!.textContent = '参数已修改，请重新刷显';
      });
      paramHost.appendChild(panel.el);
    };
    buildPanel();

    const rightCol = h('div', null, infoCard, paramHost);
    const grid = h('div', { class: 'grid main-layout' }, controlsLeft, rightCol);
    root.append(head, stripCard, grid);

    // 初始画一帧空白客体 + 纹线提示底
    compositeFields(canvas, sub, new Float32Array(GRID_N()), new Float32Array(GRID_N()), powder, 1);
    drawIdleRidgeHint();

    function GRID_N() { return 512 * 512; }

    function kv(k: string, v: string): HTMLElement {
      return h('div', { class: 'kv' }, h('div', { class: 'k' }, k), h('div', { class: 'v', style: { fontSize: 12.5 } }, v));
    }

    function drawIdleRidgeHint() {
      // 未刷显时在视口上以极淡方式显示原始纹线位置（教学提示：粉末将附着于这些纹线）
      const { ridge } = generateRidges(fp);
      const ctx2d = canvas.getContext('2d')!;
      const img = ctx2d.getImageData(0, 0, 512, 512);
      for (let i = 0; i < ridge.length; i++) {
        const v = ridge[i] * 0.1;
        const o = i * 4;
        img.data[o] = img.data[o] * (1 - v) + 30 * v;
        img.data[o + 1] = img.data[o + 1] * (1 - v) + 40 * v;
        img.data[o + 2] = img.data[o + 2] * (1 - v) + 60 * v;
      }
      ctx2d.putImageData(img, 0, 0);
    }

    function setProgress(p: number, step: number, total: number) {
      (progressBar.querySelector('i') as HTMLElement).style.width = `${Math.round(p * 100)}%`;
      statusText.querySelector('#brush-pct')!.textContent = `${Math.round(p * 100)}%`;
      statusText.querySelector('#brush-step')!.textContent = total ? `刷痕 ${step}/${total}` : '准备就绪';
    }

    function renderFrame() {
      if (!sim) return;
      compositeFields(canvas, sub, sim.sig, sim.bg, powder, sim.seed);
    }

    function finishRun() {
      if (!sim) return;
      if (timer !== null) { clearInterval(timer); timer = null; }
      sim.step(sim.traces.length);
      const result = sim.finish();
      lastDev = result;
      // 完成帧用中性检验光光学模型出图（与打光页同构）
      const filter = FILTER_MAP.none;
      const photo = buildPhoto({
        dev: result, sub, light: INSPECT_LIGHT, powder,
        filterCutoff: filter.cutoff, filterWidth: filter.width,
      });
      putRgba(canvas, photo.rgba);
      const gt = generateRidges(fp).ridge;
      const stats = attachmentStats(result, gt);
      statsHost.replaceChildren(
        kv('复现种子', String(result.seed)),
        kv('刷痕轨迹', `${result.strokes.length} 条`),
        kv('过刷损伤', `${Math.round(result.wear * 100)}%`),
        kv('纹线附着率', `${Math.round(stats.coverage * 100)}%`),
      );
      document.getElementById('hud-seed')!.textContent = `seed ${result.seed}`;
      document.getElementById('hud-status')!.textContent = result.wear > 0.35 ? '完成（过刷风险）' : '刷显完成';
      setProgress(1, result.strokes.length, result.strokes.length);
      btnRun.disabled = false;
      btnRun.textContent = '▶ 重新刷显';
      btnSkip.disabled = true;
      btnNext.disabled = false;
      dirty = false;
      ctx.log('显现', '完成刷显', `${c.caseId} ${params.powderId} strokes=${params.strokes} p=${params.pressure} seed=${result.seed} 附着率${(stats.coverage * 100).toFixed(0)}%`);
      if (result.wear > 0.35) toast('过刷损伤偏高：纹线可能糊化、背景污染增加，建议降低压力/刷次', 'warn', 4200);
      else toast(`刷显完成：纹线附着率 ${Math.round(stats.coverage * 100)}%，参数种子 ${result.seed}（可复现）`, 'ok');
    }

    function startRun() {
      if (timer !== null) clearInterval(timer);
      sim = new DevelopSimulation(params, sub, effFp);
      lastDev = null;
      dirty = false;
      btnRun.disabled = true;
      btnSkip.disabled = false;
      btnNext.disabled = true;
      statsHost.replaceChildren();
      document.getElementById('hud-status')!.textContent = '刷显中…';
      const total = sim.traces.length;
      const perTick = Math.max(1, Math.ceil(total / 20));
      timer = window.setInterval(() => {
        if (disposed || !sim) return;
        const done = sim.step(perTick);
        renderFrame();
        setProgress(sim.progress, Math.min(total, Math.round(sim.progress * total)), total);
        if (done) finishRun();
      }, 130);
      ctx.log('显现', '开始刷显', `${c.caseId} 粉=${params.powderId} 手法=${params.technique} 刷次=${params.strokes}`);
    }

    btnRun.addEventListener('click', startRun);
    btnSkip.addEventListener('click', () => finishRun());
    btnReset.addEventListener('click', () => {
      if (timer !== null) { clearInterval(timer); timer = null; }
      sim = null;
      lastDev = null;
      btnRun.disabled = false;
      btnRun.textContent = '▶ 开始刷显';
      btnSkip.disabled = true;
      btnNext.disabled = true;
      statsHost.replaceChildren();
      setProgress(0, 0, 0);
      document.getElementById('hud-status')!.textContent = '已重置';
      compositeFields(canvas, sub, new Float32Array(512 * 512), new Float32Array(512 * 512), powder, 1);
      drawIdleRidgeHint();
      toast('已重置刷显场', 'info');
    });
    btnNext.addEventListener('click', () => {
      ctx.log('显现', '前往打光', c.caseId);
      ctx.navigate('/light');
    });

    // 键盘空格开始/完成
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        if (btnRun.disabled) finishRun(); else startRun();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      disposed = true;
      if (timer !== null) clearInterval(timer);
      window.removeEventListener('keydown', onKey);
    };
  },
};
