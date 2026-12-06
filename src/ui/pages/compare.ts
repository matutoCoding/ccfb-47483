// 比对页：原始纹线 vs 拍摄照片 vs 叠加比对；评分明细、诊断建议、库内 1:N 检索；
// 支持本次会话拍照与 IndexedDB 历史记录（历史照片重新跑同一评分管线）。
import { h, clear, badge, metricBar, toast, fmtTime } from '../dom';
import type { PageModule } from '../../main';
import {
  getSpecimen, getFingerprint, FINGERPRINTS, MATERIAL_LABEL, POWDER_META, FILTER_META,
} from '../../core/catalog';
import type { TrainingRecord } from '../../core/types';
import { session } from '../../core/session';
import type { CaptureSession } from '../../core/session';
import { buildFingerprintField, paintRidgeToCanvas } from '../../core/fingerprint';
import type { FingerprintField } from '../../core/fingerprint';
import { scoreCapture, dataUrlToImageData } from '../../core/scoring';
import type { ScoringOutput } from '../../core/scoring';
import { matchFingerprints } from '../../core/matching';
import type { MatchCandidate } from '../../core/matching';
import { paintOverlay, drawScoreRing } from '../canvas-helpers';
import { idbGetAll, STORE } from '../../core/db';

interface LoadedSource {
  key: string;
  label: string;
  photo: ImageData;
  dataUrl: string;
  field: FingerprintField;
  score: ScoringOutput;
  matches: MatchCandidate[];
  meta: {
    specimenName: string; fingerprintName: string;
    powder: string; mode: string; filter: string; wavelength: number; angle: number;
    trainee?: string; createdAt?: number;
  };
}

async function sourceFromCapture(cap: CaptureSession): Promise<LoadedSource> {
  const field = buildFingerprintField(session.getFpDef(cap.fingerprintId));
  const spec = getSpecimen(cap.specimenId);
  return {
    key: cap.id,
    label: `会话拍照 · ${cap.score.clarity}分`,
    photo: cap.imageData,
    dataUrl: cap.dataUrl,
    field,
    score: cap.score,
    matches: cap.matches,
    meta: {
      specimenName: spec.name, fingerprintName: session.getFpDef(cap.fingerprintId).name,
      powder: POWDER_META[cap.develop.powder].name,
      mode: cap.lighting.mode === 'uv' ? '紫外' : cap.lighting.mode === 'coaxial' ? '同轴光' : '斜光',
      filter: FILTER_META[cap.lighting.filter].name,
      wavelength: cap.lighting.wavelengthNm, angle: cap.lighting.angleDeg,
      createdAt: cap.createdAt,
    },
  };
}

async function sourceFromRecord(rec: TrainingRecord): Promise<LoadedSource> {
  const photo = await dataUrlToImageData(rec.imageDataUrl ?? rec.referenceDataUrl ?? '', 512);
  const field = buildFingerprintField(getFingerprint(rec.fingerprintId));
  const specimen = getSpecimen(rec.specimenId);
  const score = scoreCapture(photo, field, {
    powder: rec.develop.powder, lighting: rec.lighting, develop: rec.develop, specimen,
  });
  const allFields = FINGERPRINTS.map((f) => buildFingerprintField(f));
  const matches = matchFingerprints(score.recovered, score.signal, allFields);
  return {
    key: rec.id,
    label: `${rec.trainee} · ${fmtTime(rec.createdAt)} · ${score.clarity}分`,
    photo, dataUrl: rec.imageDataUrl ?? '', field, score, matches,
    meta: {
      specimenName: rec.specimenName, fingerprintName: rec.fingerprintName,
      powder: POWDER_META[rec.develop.powder].name,
      mode: rec.lighting.mode === 'uv' ? '紫外' : rec.lighting.mode === 'coaxial' ? '同轴光' : '斜光',
      filter: FILTER_META[rec.lighting.filter].name,
      wavelength: rec.lighting.wavelengthNm, angle: rec.lighting.angleDeg,
      trainee: rec.trainee, createdAt: rec.createdAt,
    },
  };
}

export const comparePage: PageModule = {
  async mount(root, query) {
    const records = await idbGetAll<TrainingRecord>(STORE.records);
    records.sort((a, b) => b.createdAt - a.createdAt);

    const sourceSelect = h('select', { class: 'select' }) as HTMLSelectElement;
    const sessionCaps = session.captures;
    if (sessionCaps.length) {
      const og = h('optgroup', { attrs: { label: '本次会话拍照' } });
      for (const c of sessionCaps) og.append(h('option', { attrs: { value: `cap:${c.id}` }, text: `${c.score.clarity}分 · ${session.getSpecimen(c.specimenId).name}` }));
      sourceSelect.append(og);
    }
    if (records.length) {
      const og = h('optgroup', { attrs: { label: '训练记录（IndexedDB）' } });
      for (const r of records) og.append(h('option', { attrs: { value: `rec:${r.id}` }, text: `${r.score.clarity}分 · ${r.specimenName} · ${fmtTime(r.createdAt).slice(5, 16)}` }));
      sourceSelect.append(og);
    }

    const body = h('div', {});
    const loading = h('div', { class: 'loading-box' }, h('div', { class: 'spinner' }), h('span', { text: '正在加载比对数据…' }));

    let current: LoadedSource | null = null;

    async function loadSelected(): Promise<void> {
      const val = sourceSelect.value;
      clear(body);
      body.append(loading);
      try {
        let src: LoadedSource;
        if (val.startsWith('cap:')) {
          const cap = sessionCaps.find((c) => c.id === val.slice(4));
          if (!cap) throw new Error('会话拍照不存在');
          src = await sourceFromCapture(cap);
        } else if (val.startsWith('rec:')) {
          const rec = records.find((r) => r.id === val.slice(4));
          if (!rec) throw new Error('记录不存在');
          src = await sourceFromRecord(rec);
        } else {
          body.replaceChildren(emptyState());
          return;
        }
        current = src;
        renderSource(src);
      } catch (e) {
        clear(body);
        body.append(h('div', { class: 'empty-state' }, h('p', { text: '加载失败：' + (e as Error).message })));
      }
    }

    function emptyState(): HTMLElement {
      return h('div', { class: 'empty-state' },
        h('span', { class: 'es-ico', text: '⚖️' }),
        h('h3', { text: '还没有可比对的照片' }),
        h('p', { text: '在「打光拍照」页拍照后会自动出现在这里；或先完成一次训练并保存记录。' }),
        h('div', { class: 'btn-row', style: { justifyContent: 'center' } },
          h('a', { class: 'btn btn-primary', attrs: { href: '#/develop' }, text: '🖌️ 去显现' }),
          h('a', { class: 'btn btn-cyan', attrs: { href: '#/lighting' }, text: '📷 去拍照' }),
          h('a', { class: 'btn btn-ghost', attrs: { href: '#/records' }, text: '📋 训练记录' }),
        ),
      );
    }

    function renderSource(src: LoadedSource): void {
      clear(body);
      const s = src.score;

      // 评分总览
      const ringCanvas = h('canvas') as HTMLCanvasElement;
      drawScoreRing(ringCanvas, s.clarity);
      const ring = h('div', { class: 'score-ring' }, ringCanvas,
        h('div', { class: 'ring-center' },
          h('div', { class: 'ring-num', style: { color: `var(--${s.grade === '优' ? 'good' : s.grade === '良' ? 'accent' : s.grade === '中' ? 'warn' : 'bad'}` } }, String(s.clarity)),
          h('div', { class: 'ring-grade', text: `清晰度 · ${s.grade}` }),
        ),
      );
      const overview = h('section', { class: 'panel', style: { marginBottom: '18px' } },
        h('div', { class: 'score-summary' }, ring,
          h('div', { style: { flex: '1', minWidth: '280px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: '4px 22px' } },
            metricBar('纹线还原程度', s.ridgeRecovery),
            metricBar('脊线 F1（1px 容差）', s.ridgeF1, 'var(--accent-2)'),
            metricBar('对比度', s.contrast, 'var(--good)'),
            metricBar('完整度', s.completeness, 'var(--accent)'),
            metricBar('背景洁净度', s.cleanliness, 'var(--uv)'),
            metricBar('特征点召回', s.minutiaRecall, '#7dd3fc'),
          ),
        ),
        h('div', { class: 'flex wrap gap-8 mt-16' },
          badge(src.meta.specimenName),
          badge(src.meta.fingerprintName, 'cyan'),
          badge(`${src.meta.powder}`, 'accent'),
          badge(`${src.meta.mode} · ${src.meta.wavelength === 0 ? '白光' : src.meta.wavelength + 'nm'} · ${src.meta.angle}°`),
          badge(src.meta.filter),
          src.meta.trainee ? badge(`学员：${src.meta.trainee}`, 'good') : null,
        ),
      );

      // 三视图
      const refCanvas = h('canvas') as HTMLCanvasElement;
      paintRidgeToCanvas(refCanvas, src.field, { dark: true, showMinutiae: src.field.minutiae });
      const photoCanvas = h('canvas') as HTMLCanvasElement;
      photoCanvas.width = 512; photoCanvas.height = 512;
      photoCanvas.getContext('2d')!.putImageData(src.photo, 0, 0);
      const overlayCanvas = h('canvas') as HTMLCanvasElement;
      paintOverlay(overlayCanvas, src.photo, src.field, s);

      const images = h('div', { class: 'compare-grid', style: { marginBottom: '18px' } },
        imgCard('① 原始纹线（生成真值 + 特征点）', refCanvas, '红=终点 蓝=分叉'),
        imgCard('② 拍摄照片（WebGL 输出）', photoCanvas, '与真值同 512 网格对齐'),
        imgCard('③ 叠加比对（琥珀=真值 青=恢复）', overlayCanvas, '重合区域呈现混合色'),
      );

      // 诊断 + 库内匹配
      const advicePanel = h('section', { class: 'panel' },
        h('div', { class: 'panel-title' }, '🩺 评分诊断与建议'),
        h('ul', { class: 'advice-list' },
          ...s.advice.map((a, i) => h('li', { class: s.clarity >= 85 && i === 0 ? 'good' : s.clarity < 60 ? 'warn' : '' },
            h('span', { text: s.clarity >= 85 ? '✓' : '▸' }), h('span', { text: a }))),
        ),
      );

      const matchPanel = h('section', { class: 'panel' },
        h('div', { class: 'panel-title' }, '🔍 指纹库 1:N 检索（20 枚）'),
        ...src.matches.slice(0, 6).map((m, i) => h('div', {
          class: `match-row ${m.fingerprintId === src.field.fp.id ? 'top' : ''}`,
        },
          h('div', { class: 'match-rank', text: String(i + 1) }),
          h('div', { style: { minWidth: '0' } },
            h('div', { class: 'match-name', text: m.fingerprintName + (m.fingerprintId === src.field.fp.id ? '  ✓ 真值' : '') }),
            h('div', { class: 'match-sub' }, `F1 ${m.f1} · 相关 ${m.correlation}`),
            h('div', { class: 'match-bar' }, h('b', { style: { width: `${m.score}%` } })),
          ),
          h('div', { class: 'match-score', text: String(m.score) }),
        )),
        h('p', { class: 'panel-hint' }, '匹配基于恢复脊线掩膜的容差 F1 与脊线响应-真值强度相关性；清晰度越高，真值指纹排名越稳定。'),
      );

      body.append(overview, images, h('div', { class: 'grid-2' }, advicePanel, matchPanel));
    }

    function imgCard(title: string, canvas: HTMLCanvasElement, hint: string): HTMLElement {
      return h('div', { class: 'img-card' },
        h('div', { class: 'ic-head' }, h('span', { text: title })),
        h('div', { class: 'ic-body' }, canvas),
        h('div', { class: 'ic-head', style: { borderTop: '1px solid var(--border-soft)', borderBottom: 'none', color: 'var(--fg-dim)', fontSize: '11.5px' }, text: hint }),
      );
    }

    const header = h('div', { class: 'page-head' },
      h('div', {},
        h('h1', {}, '⚖️ 纹线比对与清晰度分析'),
        h('p', { class: 'sub', text: '将拍摄图的脊线响应与该指纹的原始生成纹线逐像素比较：容差 F1、纹线还原率、对比度、完整度、洁净度与特征点召回共同决定清晰度评分；并在指纹库中做 1:N 检索验证。' }),
      ),
    );

    const sourceBar = h('div', { class: 'panel', style: { marginBottom: '18px' } },
      h('div', { class: 'flex gap-12 align-center wrap' },
        h('span', { class: 'field-label', style: { margin: '0' }, text: '比对来源：' }),
        sourceSelect,
        h('a', { class: 'btn btn-sm btn-ghost', attrs: { href: '#/lighting' }, text: '📷 新拍照' }),
      ),
    );
    sourceSelect.style.flex = '1';
    sourceSelect.style.minWidth = '260px';
    sourceSelect.addEventListener('change', () => { void loadSelected(); });

    root.append(header, sourceBar, body);

    const initial = query.get('rec');
    if (initial) {
      sourceSelect.value = `rec:${initial}`;
      if (!sourceSelect.value) sourceSelect.value = sourceSelect.options[0]?.value ?? '';
    } else if (sessionCaps.length) {
      sourceSelect.value = `cap:${sessionCaps[0].id}`;
    } else if (records.length) {
      sourceSelect.value = `rec:${records[0].id}`;
    }
    if (sourceSelect.value) void loadSelected();
    else body.append(emptyState());

    // 会话中新拍照后回到本页时（hash 不变不会重挂载），订阅一次
    const unsub = session.subscribe(() => {
      if (session.captures.length && !current) {
        sourceSelect.value = `cap:${session.captures[0].id}`;
        void loadSelected();
      }
    });
    return () => unsub();
  },
};
