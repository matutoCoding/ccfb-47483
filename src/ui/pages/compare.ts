// 比对页：原始纹线 / 拍摄成片 / 逐像素叠加（一致·漏检·误报）+ 清晰度评分与诊断建议；
// 可将本次训练存入 IndexedDB 并导出单条报告。
import { CASE_MAP } from '../../core/catalog';
import { generateRidges, drawRidgeToCanvas } from '../../core/fingerprint';
import { buildOverlay, otsuThreshold } from '../../core/score';
import { observedToCanvas } from '../../core/optics';
import { addTrainingRecord } from '../../core/db';
import { exportRecordJSON } from '../../core/export';
import { h, toast, scoreRing, metricBar, badge } from '../dom';
import type { PageModule, AppContext } from '../app';

function renderOverlayCanvas(canvas: HTMLCanvasElement, overlay: Uint8Array): void {
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(512, 512);
  const colors: Record<number, [number, number, number]> = {
    0: [244, 241, 232], // 背景
    1: [22, 163, 74],   // 一致（绿）
    2: [220, 38, 38],   // 漏检（红）
    3: [234, 120, 12],  // 误报（橙）
  };
  for (let i = 0; i < 512 * 512; i++) {
    const c = colors[overlay[i]];
    const o = i * 4;
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export const comparePage: PageModule = {
  mount(root: HTMLElement, ctx: AppContext): void {
    const cap = ctx.state.capture;

    if (!cap) {
      root.appendChild(h('div', { class: 'page-head' },
        h('div', null, h('h1', null, h('span', { class: 'h-ico' }, '🧐'), '纹线比对与清晰度评分'),
          h('p', { class: 'desc' }, '拍照后在此将成片与原始纹线逐像素比对。'))));
      root.appendChild(h('div', { class: 'card' },
        h('div', { class: 'empty' },
          h('div', { class: 'e-ico' }, '📷'),
          h('h3', null, '还没有可比对的拍摄结果'),
          h('p', null, '请先在「显现」工位完成刷显，再到「打光拍照」页点击「拍照并评分」。'),
          h('div', { class: 'row', style: { justifyContent: 'center' } },
            h('button', { class: 'btn primary lg', onClick: () => ctx.navigate('/develop') }, '去显现'),
            h('button', { class: 'btn cyan lg', onClick: () => ctx.navigate('/light') }, '去打光拍照'),
          ),
        ),
      ));
      return;
    }

    const c = CASE_MAP[cap.caseId];
    const fp = c.fingerprint;
    const score = cap.pipeline.score;
    const { ridge, mask } = generateRidges(fp);
    const observed = cap.pipeline.photo.observed;
    const threshold = otsuThreshold(observed, mask);
    const overlay = buildOverlay(ridge, mask, observed, threshold);

    const head = h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, h('span', { class: 'h-ico' }, '🧐'), '纹线比对与清晰度评分'),
        h('p', { class: 'desc' }, `${c.caseId.toUpperCase()} · ${c.object.name} / ${fp.name}｜${cap.ageLabel}｜评分由捕获响应场与原始纹线的重叠指标计算，同参数结果固定。`),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn', onClick: () => ctx.navigate('/light') }, '↺ 重新打光'),
        h('button', { class: 'btn', onClick: () => ctx.navigate('/develop') }, '↺ 重新显现'),
      ),
    );

    // 评分总览
    const nameInput = h('input', {
      type: 'text', placeholder: '学员姓名（用于记录与榜单）', value: ctx.state.trainee,
      style: { maxWidth: 220 },
    }) as HTMLInputElement;
    const saveBtn = h('button', { class: 'btn ok', id: 'save-rec' }, '💾 保存训练记录');
    const exportBtn = h('button', { class: 'btn', id: 'export-one' }, '⬇ 导出本报告 JSON');

    const heroCard = h('div', { class: 'card' },
      h('div', { class: 'result-hero' },
        scoreRing(score.clarity, score.grade, 128),
        h('div', { style: { flex: 1, minWidth: 260 } },
          h('div', { class: 'grid cols-2', style: { gap: '6px 22px' } },
            metricBar('纹线还原率（召回）', score.recovery),
            metricBar('Dice / F1 重叠', score.dice),
            metricBar('检出精确率', score.precision),
            metricBar('对比度', score.contrast),
            metricBar('锐度', score.sharpness),
          ),
        ),
        h('div', { class: 'col gap-8', style: { minWidth: 210 } },
          h('div', { class: 'kv' }, h('div', { class: 'k' }, '二值化阈值 / 种子'), h('div', { class: 'v', style: { fontSize: 12.5 } }, `${score.threshold} / ${cap.pipeline.dev.seed}`)),
          h('div', { class: 'kv' }, h('div', { class: 'k' }, '漏检 / 误报像素'), h('div', { class: 'v', style: { fontSize: 12.5 } }, `${score.missed} / ${score.falsePositive}`)),
        ),
      ),
      h('div', { class: 'row mt-16' }, nameInput, saveBtn, exportBtn),
    );

    // 三图比对
    const gtCanvas = h('canvas', { width: 512, height: 512 }) as HTMLCanvasElement;
    drawRidgeToCanvas(gtCanvas, fp, { background: '#f4f1e8', ridgeColor: '#191c22' });

    const overlayCanvas = h('canvas', { width: 512, height: 512 }) as HTMLCanvasElement;
    renderOverlayCanvas(overlayCanvas, overlay);
    const heatCanvas = h('canvas', { width: 512, height: 512, style: { display: 'none' } }) as HTMLCanvasElement;
    observedToCanvas(heatCanvas, observed, 'heat');

    const overlayHost = h('div', null, overlayCanvas, heatCanvas);
    const toggleChips = h('div', { class: 'chips', style: { justifyContent: 'center', marginBottom: 10 } },
      h('button', {
        class: 'chip active', id: 'mode-overlay',
        onClick: () => {
          overlayCanvas.style.display = ''; heatCanvas.style.display = 'none';
          (document.getElementById('mode-overlay') as HTMLElement).classList.add('active');
          (document.getElementById('mode-heat') as HTMLElement).classList.remove('active');
        },
      }, '分类叠加'),
      h('button', {
        class: 'chip', id: 'mode-heat',
        onClick: () => {
          overlayCanvas.style.display = 'none'; heatCanvas.style.display = '';
          (document.getElementById('mode-heat') as HTMLElement).classList.add('active');
          (document.getElementById('mode-overlay') as HTMLElement).classList.remove('active');
        },
      }, '捕获响应热力'),
    );

    const compareCard = h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '🖼️'), '图像比对'),
        h('span', { class: 'badge gray' }, '绿=一致 · 红=漏检 · 橙=误报'),
      ),
      toggleChips,
      h('div', { class: 'compare-grid' },
        h('div', { class: 'compare-tile' },
          h('div', { class: 'tile-label' }, '① 原始纹线（真值 GT）', badge(fp.patternLabel, 'blue')),
          gtCanvas,
        ),
        h('div', { class: 'compare-tile' },
          h('div', { class: 'tile-label' }, '② 拍摄成片（仿真成像）', badge(cap.lightParams.mode === 'uv' ? '紫外' : cap.lightParams.mode === 'coaxial' ? '同轴' : '斜光', 'cyan')),
          h('img', { src: cap.pipeline.photo.dataUrl, alt: '拍摄成片' }),
        ),
        h('div', { class: 'compare-tile' },
          h('div', { class: 'tile-label' }, '③ 纹线还原比对', badge(`Dice ${score.dice}`, score.dice >= 80 ? 'ok' : score.dice >= 60 ? 'warn' : 'bad')),
          overlayHost,
        ),
      ),
      h('div', { class: 'legend' },
        h('span', null, h('i', { style: { background: '#16a34a' } }), '正确还原'),
        h('span', null, h('i', { style: { background: '#dc2626' } }), '漏检（纹线缺失）'),
        h('span', null, h('i', { style: { background: '#ea780c' } }), '误报（背景/噪声）'),
      ),
    );

    // 建议
    const adviceCard = h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '💡'), '诊断与改进建议'),
        h('span', { class: `badge ${score.grade === 'A' || score.grade === 'B' ? 'ok' : score.grade === 'C' ? 'warn' : 'bad'}` }, `评级 ${score.grade}`),
      ),
      h('ul', { class: 'advice-list' },
        ...score.advice.map((a, i) => h('li', { class: score.clarity >= 85 && i === 0 ? 'good' : '' },
          h('span', { class: 'a-ico' }, score.clarity >= 85 ? '✅' : '🔧'), h('span', null, a))),
      ),
    );

    const paramsCard = h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '⚙️'), '本组参数（复现凭据）')),
      h('div', { class: 'kv-grid' },
        kv('粉种', cap.devParams.powderId),
        kv('施加 / 手法', `${cap.devParams.applicator} / ${cap.devParams.technique}`),
        kv('刷次 / 压力 / 刷角', `${cap.devParams.strokes} / ${Math.round(cap.devParams.pressure * 100)}% / ${cap.devParams.brushAngle}°`),
        kv('拍法', cap.lightParams.mode),
        kv('波长 / 角度', `${cap.lightParams.wavelength >= 5500 ? '白光' : cap.lightParams.wavelength + 'nm'} / ${cap.lightParams.angle}°`),
        kv('方位 / 滤光', `${cap.lightParams.azimuth}° / ${cap.lightParams.filterId}`),
      ),
    );

    root.append(head, heroCard, compareCard, h('div', { class: 'grid cols-2 mt-16' }, adviceCard, paramsCard));

    saveBtn.addEventListener('click', async () => {
      const name = nameInput.value.trim() || '未署名学员';
      ctx.setTrainee(name);
      saveBtn.disabled = true;
      saveBtn.textContent = '⏳ 保存中…';
      try {
        await addTrainingRecord({
          trainee: name,
          caseId: cap.caseId,
          objectId: cap.objectId,
          fingerprintId: cap.fingerprintId,
          objectName: c.object.name,
          fingerprintName: c.fingerprint.name,
          materialLabel: c.object.materialLabel,
          ageLabel: cap.ageLabel,
          devParams: cap.devParams,
          lightParams: cap.lightParams,
          score: cap.pipeline.score,
          photoUrl: cap.pipeline.photo.dataUrl,
          seed: cap.pipeline.dev.seed,
        });
        saveBtn.textContent = '✓ 已存入 IndexedDB';
        toast('训练记录已保存到本地 IndexedDB，可在「记录与榜单」查看/导出', 'ok', 4200);
        ctx.log('比对', '保存训练记录', `${cap.caseId} 清晰度 ${score.clarity} 学员=${name}`);
      } catch (e) {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 保存训练记录';
        toast(`保存失败：${(e as Error).message}`, 'err');
      }
    });

    exportBtn.addEventListener('click', () => {
      exportRecordJSON({
        report: '潜在指纹显现与多波段打光仿真训练报告',
        exportedAt: new Date().toISOString(),
        trainee: nameInput.value.trim() || '未署名学员',
        case: { caseId: c.caseId, object: c.object.name, material: c.object.materialLabel, fingerprint: c.fingerprint.name, pattern: c.fingerprint.patternLabel, age: c.fingerprint.ageLabel },
        parameters: { development: cap.devParams, lighting: cap.lightParams, seed: cap.pipeline.dev.seed, canonical: cap.pipeline.dev.canonical },
        score: cap.pipeline.score,
        metrics: { threshold, missed: score.missed, falsePositive: score.falsePositive },
        advice: score.advice,
      });
      toast('报告 JSON 已导出', 'ok');
    });

    ctx.log('比对', '查看比对', `${cap.caseId} 清晰度 ${score.clarity}`);

    function kv(k: string, v: string): HTMLElement {
      return h('div', { class: 'kv' }, h('div', { class: 'k' }, k), h('div', { class: 'v', style: { fontSize: 12.5, textTransform: 'none' } }, v));
    }
  },
};
