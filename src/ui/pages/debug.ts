// 开发调试页（不在导航中）：可视化指定测试组的完整流水线输出，
// 用于诊断渲染/评分一致性。路由 #/debug?cases=t-16,t-02
import { h, clear } from '../dom';
import type { PageModule } from '../../main';
import { CASES, FINGERPRINTS } from '../../core/catalog';
import { buildFingerprintField, paintRidgeToCanvas } from '../../core/fingerprint';
import { PhotoRenderer } from '../../webgl/renderer';
import { paintOverlay } from '../canvas-helpers';
import { runCaseVisual } from '../../core/benchmark';
import type { CaseVisual } from '../../core/benchmark';

declare global {
  interface Window {
    __DEBUG_DONE__?: boolean;
    __DEBUG_REPORT__?: unknown;
    __DEBUG_ERROR__?: string;
  }
}

export const debugPage: PageModule = {
  async mount(root, query) {
    window.__DEBUG_DONE__ = false;
    const want = (query.get('cases') ?? 't-16,t-02,t-11,t-01,t-19').split(',').map((s) => s.trim()).filter(Boolean);
    const host = h('div', {});
    const status = h('p', { class: 'panel-hint', text: '调试流水线运行中…' });
    root.append(
      h('div', { class: 'page-head' }, h('div', {}, h('h1', { text: '🧪 流水线调试视图' }))),
      h('section', { class: 'panel', style: { marginBottom: '16px' } }, status),
      host,
    );

    try {
      const renderer = new PhotoRenderer(undefined, 512);
      const allFields = FINGERPRINTS.map((f) => buildFingerprintField(f));
      const report: Array<Record<string, unknown>> = [];
      for (const id of want) {
        const c = CASES.find((x) => x.id === id);
        if (!c) continue;
        const v: CaseVisual = runCaseVisual(renderer, allFields, c);
        status.textContent = `已完成 ${c.id}：清晰度 ${v.score.clarity}`;

        const photoCanvas = h('canvas') as HTMLCanvasElement;
        photoCanvas.width = 512; photoCanvas.height = 512;
        photoCanvas.getContext('2d')!.putImageData(v.imageData, 0, 0);
        const refCanvas = h('canvas') as HTMLCanvasElement;
        paintRidgeToCanvas(refCanvas, v.field, { dark: true });
        const ovCanvas = h('canvas') as HTMLCanvasElement;
        paintOverlay(ovCanvas, v.imageData, v.field, v.score);

        const card = h('section', { class: 'panel', style: { marginBottom: '20px' } },
          h('div', { class: 'panel-title' },
            `${c.id} ${c.title} — 清晰度 ${v.score.clarity} / 还原 ${v.score.ridgeRecovery} / F1 ${v.score.ridgeF1} / 对比 ${v.score.contrast} / 完整 ${v.score.completeness} / 洁净 ${v.score.cleanliness}`,
          ),
          h('div', { class: 'compare-grid' },
            h('div', { class: 'img-card' }, h('div', { class: 'ic-head', text: '拍摄照片' }), h('div', { class: 'ic-body' }, photoCanvas)),
            h('div', { class: 'img-card' }, h('div', { class: 'ic-head', text: '原始纹线' }), h('div', { class: 'ic-body' }, refCanvas)),
            h('div', { class: 'img-card' }, h('div', { class: 'ic-head', text: '叠加' }), h('div', { class: 'ic-body' }, ovCanvas)),
          ),
          h('p', { class: 'panel-hint' }, `粉末 ${v.develop.powder} 遍数 ${v.develop.brushPasses} 压 ${v.develop.brushPressure} · 光 ${v.lighting.mode} ${v.lighting.wavelengthNm}nm 角 ${v.lighting.angleDeg} 方位 ${v.lighting.azimuthDeg} 滤 ${v.lighting.filter} · top1 ${v.matches[0]?.fingerprintId} ${v.matches[0]?.score}`),
        );
        host.append(card);
        report.push({
          caseId: c.id, clarity: v.score.clarity, recovery: v.score.ridgeRecovery, f1: v.score.ridgeF1,
          contrast: v.score.contrast, completeness: v.score.completeness, cleanliness: v.score.cleanliness,
          gtMean: Math.round(v.score.gtMeanResponse * 10) / 10, top1: v.matches[0]?.fingerprintId, top1Score: v.matches[0]?.score,
          diag: v.score.diag,
        });
      }
      renderer.dispose();
      window.__DEBUG_REPORT__ = report;
      window.__DEBUG_DONE__ = true;
      status.textContent = '调试完成';
    } catch (e) {
      window.__DEBUG_ERROR__ = (e as Error).stack ?? String(e);
      status.textContent = '调试失败：' + (e as Error).message;
      host.append(h('pre', { style: { color: 'var(--bad)', whiteSpace: 'pre-wrap' }, text: window.__DEBUG_ERROR__ }));
      window.__DEBUG_DONE__ = true;
    }
  },
};
