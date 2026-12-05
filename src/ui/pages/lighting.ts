// 打光拍照工位：WebGL2 自定义着色器实时预览多波段照明/荧光/滤光；
// 「拍照」运行确定性管线产出成片与评分，写入会话并前往比对页。
import { CASE_MAP, FILTER_MAP, POWDER_MAP } from '../../core/catalog';
import type { LightParams } from '../../core/types';
import { FpGLRenderer } from '../../gl/renderer';
import { runPipeline } from '../../core/pipeline';
import { runDevelop } from '../../core/develop';
import { buildPhoto } from '../../core/optics';
import { formatAge } from '../../core/fingerprint';
import { h, toast, scoreRing, metricBar } from '../dom';
import { lightPanel, type PanelHandle } from '../controls';
import type { PageModule, AppContext, Capture } from '../app';

export const lightPage: PageModule = {
  mount(root: HTMLElement, ctx: AppContext): (() => void) | void {
    const c = CASE_MAP[ctx.state.caseId];
    if (!c) {
      root.appendChild(h('div', { class: 'empty' }, h('h3', null, '未选择案例')));
      return;
    }
    const light: LightParams = ctx.state.lightParams;
    const devParams = ctx.state.devParams;
    const sub = c.object;
    const fp = c.fingerprint;
    // 沿用显现工位设置的遗留时间覆盖
    const effAge = ctx.state.ageHours ?? fp.ageHours;
    const effFp = { ...fp, ageHours: effAge };
    const effCase = { ...c, fingerprint: effFp };
    const ageLabel = ctx.state.ageHours !== undefined ? formatAge(effAge) : fp.ageLabel;
    const powder = POWDER_MAP[devParams.powderId];

    // 显现场（确定性，与显现页同参数同结果）
    const devResult = runDevelop(devParams, sub, effFp);

    const head = h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, h('span', { class: 'h-ico' }, '💡'), '多波段打光与拍照'),
        h('p', { class: 'desc' }, '调节光源波长、入射角/方位角与滤光片，在 WebGL2 着色器中实时观察斜光 relief、同轴均匀光与紫外荧光效果。拍照后由同一光学模型生成成片并与原始纹线评分。'),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn', onClick: () => ctx.navigate('/develop') }, '← 返回调整显现'),
        h('button', { class: 'btn primary', id: 'btn-compare-top', disabled: true }, '查看比对 →'),
      ),
    );

    // 视口
    const glCanvas = h('canvas', { class: 'gl-canvas', width: 512, height: 512 }) as HTMLCanvasElement;
    const hudTop = h('div', { class: 'vf-hud' },
      h('span', { class: 'vf-badge', id: 'lh-mode' }, ''),
      h('span', { class: 'rec' }, 'LIVE WebGL2'),
    );
    const hudBottom = h('div', { class: 'vf-bottom-hud' },
      h('span', { class: 'vf-badge', id: 'lh-wl' }, ''),
      h('span', { class: 'vf-badge', id: 'lh-angle' }, ''),
      h('span', { class: 'vf-badge', id: 'lh-filter' }, ''),
    );
    const diagLine = h('div', { class: 'small mono muted', style: { marginTop: 8, minHeight: 18 }, id: 'lh-diag' }, '光学诊断：—');
    const viewport = h('div', { class: 'viewport' },
      glCanvas,
      h('div', { class: 'vf-overlay' },
        h('span', { class: 'vf-corner tl' }), h('span', { class: 'vf-corner tr' }),
        h('span', { class: 'vf-corner bl' }), h('span', { class: 'vf-corner br' }),
      ),
      hudTop, hudBottom,
    );
    const glErr = h('div', { class: 'vf-loading', id: 'gl-err', style: { display: 'none' } });
    viewport.appendChild(glErr);

    const btnCapture = h('button', { class: 'btn primary lg block', id: 'btn-capture', style: { marginTop: 14 } }, '📸 拍照并评分');
    const captureHost = h('div', { id: 'capture-host' });

    const leftCard = h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '🎥'), '取景器'),
        h('span', { class: 'badge cyan' }, '自定义荧光/照明着色器'),
      ),
      viewport, diagLine, btnCapture, captureHost,
    );

    // 右：案例 + 光控
    const caseCard = h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '📋'), `${c.caseId.toUpperCase()} · ${sub.name}`),
        h('span', { class: `badge ${devParams.powderId.startsWith('fluoro') ? 'uv' : 'blue'}` }, powder.name),
      ),
      h('div', { class: 'small muted' }, `${effFp.name}｜${ageLabel}｜显现：${devParams.strokes}刷 / 压力${Math.round(devParams.pressure * 100)}% / ${devParams.technique}`),
    );
    const lightHost = h('div', { class: 'card' });
    const rightCol = h('div', null, caseCard, lightHost);
    const grid = h('div', { class: 'grid lab-layout' }, leftCard, rightCol);
    root.append(head, grid);

    // WebGL 渲染器
    const renderer = new FpGLRenderer(glCanvas);
    let cpuFallback = false;
    let cpuCtx: CanvasRenderingContext2D | null = null;
    if (renderer.ok) {
      renderer.uploadScene(devResult, sub);
    } else {
      cpuFallback = true;
      cpuCtx = glCanvas.getContext('2d');
      glErr.style.display = 'grid';
      glErr.textContent = `WebGL2 不可用（${renderer.error ?? '未知原因'}），已切换 CPU 光学预览`;
    }

    const filterDefOf = () => FILTER_MAP[light.filterId] ?? FILTER_MAP.none;

    function updateHud() {
      const modeLabel = light.mode === 'oblique' ? '斜光 RAKING' : light.mode === 'coaxial' ? '同轴 COAXIAL' : '紫外 UV-FLUOR';
      const wl = light.wavelength >= 5500 ? '白光 5500K' : `${light.wavelength}nm`;
      (hudTop.querySelector('#lh-mode') as HTMLElement).textContent = modeLabel;
      (hudBottom.querySelector('#lh-wl') as HTMLElement).textContent = `λ ${wl}`;
      (hudBottom.querySelector('#lh-angle') as HTMLElement).textContent = `θ ${light.angle}° / az ${light.azimuth}°`;
      (hudBottom.querySelector('#lh-filter') as HTMLElement).textContent = `滤光 ${filterDefOf().name}`;
    }

    let cpuTimer: number | null = null;
    function renderLive() {
      updateHud();
      const f = filterDefOf();
      if (renderer.ok) {
        renderer.render(light, powder, f.cutoff, f.width, devResult.seed, sub);
      }
      // 诊断 + CPU 回退预览（防抖）
      if (cpuTimer !== null) clearTimeout(cpuTimer);
      cpuTimer = window.setTimeout(() => {
        const photo = buildPhoto({ dev: devResult, sub, light, powder, filterCutoff: f.cutoff, filterWidth: f.width });
        const d = photo.diagnostics;
        const diag = document.getElementById('lh-diag');
        if (diag) {
          if (powder.fluorescent) {
            diag.textContent = `光学诊断：激发匹配 ${(d.excitation * 100).toFixed(0)}%｜荧光过片 ${(d.emissionGate * 100).toFixed(0)}%｜粉-底反差 ${(d.contrastDark * 100).toFixed(0)}%`;
          } else {
            diag.textContent = `光学诊断：粉-底明度反差 ${(d.contrastDark * 100).toFixed(0)}%｜斜光 relief 增益 ${(d.reliefGain * 100).toFixed(0)}%`;
          }
        }
        if (cpuFallback && cpuCtx) {
          cpuCtx.putImageData(new ImageData(photo.rgba, 512, 512), 0, 0);
        }
      }, 90);
    }

    const panel: PanelHandle<LightParams> = lightPanel(light, (next) => {
      Object.assign(light, next);
      ctx.state.lightParams = light;
      renderLive();
    });
    lightHost.appendChild(panel.el);
    renderLive();

    let lastCapture: Capture | null = null;
    const btnCompareTop = document.getElementById('btn-compare-top') as HTMLButtonElement;

    function renderCapture(cap: Capture) {
      lastCapture = cap;
      btnCompareTop.disabled = false;
      const s = cap.pipeline.score;
      captureHost.replaceChildren(
        h('div', { class: 'card tight mt-16', style: { background: 'var(--panel-2)' } },
          h('div', { class: 'result-hero' },
            scoreRing(s.clarity, s.grade, 104),
            h('div', { style: { flex: 1, minWidth: 220 } },
              h('div', { class: 'card-title', style: { marginBottom: 10 } }, '本次拍照评分（与原始纹线比对）'),
              metricBar('纹线还原率', s.recovery),
              metricBar('Dice 重叠', s.dice),
              metricBar('检出精确率', s.precision),
              metricBar('对比度', s.contrast),
              metricBar('锐度', s.sharpness),
            ),
          ),
          h('div', { class: 'row mt-12' },
            h('img', { src: cap.pipeline.photo.dataUrl, class: 'thumb-mini', style: { width: 72, height: 72 }, alt: '成片' }),
            h('div', { style: { flex: 1 } },
              h('p', { class: 'small muted' }, `阈值 ${s.threshold}｜漏检 ${s.missed} px｜误报 ${s.falsePositive} px｜种子 ${cap.pipeline.dev.seed}`),
            ),
            h('button', {
              class: 'btn primary',
              onClick: () => {
                ctx.log('打光拍照', '查看比对', c.caseId);
                ctx.navigate('/compare');
              },
            }, '查看比对与建议 →'),
          ),
        ),
      );
    }

    btnCapture.addEventListener('click', () => {
      const btn = btnCapture as HTMLButtonElement;
      btn.disabled = true;
      const original = btn.textContent;
      btn.textContent = '⏳ 正在成像与评分…';
      // 让按钮状态先绘制
      setTimeout(() => {
        try {
          const pipeline = runPipeline(effCase, ctx.state.devParams, light);
          const cap = ctx.commitCapture(pipeline);
          renderCapture(cap);
          ctx.log('打光拍照', '拍照评分', `${c.caseId} 光=${light.mode}/${light.wavelength}nm/θ${light.angle}/${light.filterId} 清晰度=${pipeline.score.clarity}`);
          toast(`拍照完成：清晰度 ${pipeline.score.clarity} 分（${pipeline.score.grade} 级），纹线还原 ${pipeline.score.recovery}%`, pipeline.score.clarity >= 75 ? 'ok' : 'warn', 4200);
        } catch (e) {
          toast(`成像失败：${(e as Error).message}`, 'err');
        } finally {
          btn.disabled = false;
          btn.textContent = original;
        }
      }, 30);
    });

    btnCompareTop.addEventListener('click', () => ctx.navigate('/compare'));

    // 若已有本案例的 capture（从比对页返回），回显
    if (ctx.state.capture && ctx.state.capture.caseId === c.caseId) {
      renderCapture(ctx.state.capture);
    }

    return () => {
      if (cpuTimer !== null) clearTimeout(cpuTimer);
      renderer.dispose();
    };
  },
};
