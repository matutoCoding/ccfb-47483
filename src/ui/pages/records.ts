// 训练记录页：IndexedDB 记录列表、详情（照片/评分/参数/操作时间线）、
// 导出操作记录（JSON 完整包 + CSV 摘要）、清空数据。
import { h, clear, badge, modal, toast, confirmDialog, downloadJson, downloadText, fmtTime, metricBar } from '../dom';
import type { PageModule } from '../../main';
import { MATERIAL_LABEL, POWDER_META, FILTER_META, APP_VERSION } from '../../core/catalog';
import type { TrainingRecord, ExportBundle } from '../../core/types';
import { idbGetAll, idbClear, STORE } from '../../core/db';
import { loadExams, loadRanks } from '../../core/exam';
import { drawScoreRing } from '../canvas-helpers';

type KindFilter = 'all' | 'practice' | 'exam' | 'bench';

function kindOf(r: TrainingRecord): KindFilter {
  if (r.trainee === '标准示范' || r.examId?.startsWith('benchmark-')) return 'bench';
  return r.kind === 'exam' ? 'exam' : 'practice';
}

function scorePill(score: number): HTMLElement {
  const color = score >= 85 ? 'var(--good)' : score >= 70 ? 'var(--accent)' : score >= 55 ? 'var(--warn)' : 'var(--bad)';
  return h('span', { class: 'score-pill', style: { background: `color-mix(in srgb, ${color} 16%, transparent)`, color }, text: String(score) });
}

function openDetail(r: TrainingRecord): void {
  const ringCanvas = h('canvas') as HTMLCanvasElement;
  drawScoreRing(ringCanvas, r.score.clarity);
  const ring = h('div', { class: 'score-ring', style: { width: '110px', height: '110px' } }, ringCanvas,
    h('div', { class: 'ring-center' },
      h('div', { class: 'ring-num', style: { fontSize: '28px' }, text: String(r.score.clarity) }),
      h('div', { class: 'ring-grade', text: r.score.grade }),
    ),
  );
  const photo = h('img', { class: 'detail-img', attrs: { src: r.imageDataUrl ?? '', alt: '拍摄照片' } });
  const ref = h('img', { class: 'detail-img', attrs: { src: r.referenceDataUrl ?? '', alt: '原始纹线' } });
  const steps = h('ul', { class: 'timeline' },
    ...r.steps.map((st) => h('li', {},
      h('span', { class: 'tl-time', text: new Date(st.t).toLocaleTimeString('zh-CN', { hour12: false }) }),
      h('span', { class: `tl-phase badge ${st.phase === 'score' ? 'good' : st.phase === 'capture' ? 'cyan' : ''}`, text: phaseLabel(st.phase) }),
      h('span', { class: 'tl-action', text: st.action + (st.detail ? `（${st.detail}）` : '') }),
    )),
  );
  const m = modal({
    title: `${r.specimenName} · ${r.fingerprintName}`,
    width: 920,
    content: h('div', {},
      h('div', { class: 'two-col-modal' },
        h('div', {},
          h('p', { class: 'field-label', text: '原始纹线' }), ref,
          h('p', { class: 'field-label mt-16', text: '拍摄照片' }), photo,
        ),
        h('div', {},
          h('div', { class: 'score-summary' }, ring,
            h('div', { style: { flex: '1', minWidth: '200px' } },
              metricBar('纹线还原', r.score.ridgeRecovery),
              metricBar('F1', r.score.ridgeF1, 'var(--accent-2)'),
              metricBar('对比度', r.score.contrast, 'var(--good)'),
              metricBar('完整度', r.score.completeness, 'var(--accent)'),
              metricBar('洁净度', r.score.cleanliness, 'var(--uv)'),
            ),
          ),
          h('dl', { class: 'kv-grid mt-16' },
            h('dt', { text: '学员' }), h('dd', { text: r.trainee }),
            h('dt', { text: '类型' }), h('dd', {}, badge(kindOf(r) === 'bench' ? '标准示范' : r.kind === 'exam' ? '考核' : '练习', kindOf(r) === 'bench' ? 'uv' : r.kind === 'exam' ? 'accent' : '')),
            h('dt', { text: '材质' }), h('dd', {}, badge(MATERIAL_LABEL[r.material], r.material)),
            h('dt', { text: '粉末' }), h('dd', { text: `${POWDER_META[r.develop.powder].name}（${r.develop.brushPasses}遍/压${Math.round(r.develop.brushPressure * 100)}%/粉${Math.round(r.develop.powderLoad * 100)}%）` }),
            h('dt', { text: '拍法/光' }), h('dd', { text: `${r.lighting.mode === 'uv' ? '紫外' : r.lighting.mode === 'coaxial' ? '同轴光' : '斜光'} · ${r.lighting.wavelengthNm === 0 ? '白光' : r.lighting.wavelengthNm + 'nm'} · 入射角 ${r.lighting.angleDeg}° · 方位 ${r.lighting.azimuthDeg}°` }),
            h('dt', { text: '滤光片' }), h('dd', { text: FILTER_META[r.lighting.filter].name }),
            h('dt', { text: '时间' }), h('dd', { text: fmtTime(r.createdAt) }),
          ),
          h('h4', { class: 'mt-16', text: '诊断建议' }),
          h('ul', { class: 'advice-list' }, ...r.score.advice.map((a) => h('li', {}, h('span', { text: '▸' }), h('span', { text: a })))),
          h('h4', { class: 'mt-16', text: '操作步骤（操作记录）' }),
          steps,
        ),
      ),
    ),
    footer: [
      h('button', { class: 'btn btn-ghost', on: { click: () => m.close() }, text: '关闭' }),
      h('a', { class: 'btn btn-cyan', attrs: { href: `#/compare?rec=${r.id}` }, on: { click: () => m.close() }, text: '⚖️ 在比对页打开' }),
    ],
  });
}

function phaseLabel(p: string): string {
  return ({ select: '选择', develop: '显现', light: '打光', capture: '拍照', score: '评分' } as Record<string, string>)[p] ?? p;
}

function recordsToCsv(records: TrainingRecord[]): string {
  const head = ['记录ID', '时间', '学员', '类型', '客体', '材质', '指纹', '粉末', '刷遍数', '刷压%', '粉量%', '拍法', '波长nm', '角度', '方位', '光强', '滤光片', '曝光EV', '清晰度', '纹线还原', 'F1', '对比度', '完整度', '洁净度', '特征点召回', '评级'];
  const rows = records.map((r) => [
    r.id, fmtTime(r.createdAt), r.trainee, kindOf(r), r.specimenName, MATERIAL_LABEL[r.material], r.fingerprintName,
    POWDER_META[r.develop.powder].name, r.develop.brushPasses, Math.round(r.develop.brushPressure * 100), Math.round(r.develop.powderLoad * 100),
    r.lighting.mode, r.lighting.wavelengthNm, r.lighting.angleDeg, r.lighting.azimuthDeg, r.lighting.intensity,
    FILTER_META[r.lighting.filter].name, r.lighting.exposureEv,
    r.score.clarity, r.score.ridgeRecovery, r.score.ridgeF1, r.score.contrast, r.score.completeness, r.score.cleanliness,
    r.score.minutiaRecall, r.score.grade,
  ].map((v) => String(v).replace(/"/g, '""')));
  return [head, ...rows].map((row) => row.map((c) => `"${c}"`).join(',')).join('\n');
}

export const recordsPage: PageModule = {
  async mount(root) {
    let records = await idbGetAll<TrainingRecord>(STORE.records);
    records.sort((a, b) => b.createdAt - a.createdAt);
    const exams = await loadExams();
    const ranks = await loadRanks();
    let filter: KindFilter = 'all';

    const tableHost = h('div', {});

    const stats = h('div', { class: 'stat-row' },
      statCard(String(records.length), '训练/示范记录'),
      statCard(String(exams.length), '考核会话'),
      statCard(String(ranks.length), '排行榜条目'),
      statCard(records.length ? String(Math.round(records.reduce((s, r) => s + r.score.clarity, 0) / records.length)) : '—', '平均清晰度'),
    );

    function statCard(num: string, label: string): HTMLElement {
      return h('div', { class: 'stat-card' }, h('div', { class: 'sc-num', text: num }), h('div', { class: 'sc-label', text: label }));
    }

    function renderTable(): void {
      clear(tableHost);
      const list = records.filter((r) => filter === 'all' ? true : kindOf(r) === filter);
      if (!list.length) {
        tableHost.append(h('div', { class: 'empty-state' },
          h('span', { class: 'es-ico', text: '📋' }),
          h('h3', { text: '暂无操作记录' }),
          h('p', { text: '完成一次显现-打光-拍照并保存后，记录会出现在这里；考核提交的成绩也会自动归档。' }),
          h('div', { class: 'btn-row', style: { justifyContent: 'center' } },
            h('a', { class: 'btn btn-primary', attrs: { href: '#/develop' }, text: '🖌️ 开始训练' }),
            h('a', { class: 'btn btn-ghost', attrs: { href: '#/exam' }, text: '🏆 去考核' }),
          ),
        ));
        return;
      }
      const rows = list.map((r) => h('tr', { style: { cursor: 'pointer' }, on: { click: () => openDetail(r) } },
        h('td', { class: 'mono', style: { whiteSpace: 'nowrap' }, text: fmtTime(r.createdAt).slice(5) }),
        h('td', { text: r.trainee },
          kindOf(r) === 'bench' ? h('span', { class: 'badge uv', style: { marginLeft: '6px' }, text: '示范' }) : null),
        h('td', {}, badge(MATERIAL_LABEL[r.material], r.material)),
        h('td', { text: r.specimenName }),
        h('td', { style: { maxWidth: '180px' } }, h('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, text: r.fingerprintName })),
        h('td', { text: POWDER_META[r.develop.powder].short }),
        h('td', { text: r.lighting.mode === 'uv' ? '紫外' : r.lighting.mode === 'coaxial' ? '同轴' : '斜光' }),
        h('td', {}, scorePill(r.score.clarity)),
        h('td', { class: 'center' }, h('button', {
          class: 'btn btn-sm btn-ghost',
          on: { click: (e) => { e.stopPropagation(); openDetail(r); } }, text: '详情',
        })),
      ));
      tableHost.append(h('div', { class: 'table-wrap' },
        h('table', { class: 'data-table' },
          h('thead', {}, h('tr', {},
            h('th', { text: '时间' }), h('th', { text: '学员' }), h('th', { text: '材质' }), h('th', { text: '客体' }),
            h('th', { text: '指纹' }), h('th', { text: '粉末' }), h('th', { text: '拍法' }), h('th', { text: '清晰度' }), h('th', { text: '操作' }),
          )),
          h('tbody', {}, ...rows),
        ),
      ));
    }
    renderTable();

    const filterChips = h('div', { class: 'chip-row' },
      ...([['all', '全部'], ['practice', '练习'], ['exam', '考核'], ['bench', '标准示范']] as const).map(([f, label], i) =>
        h('button', {
          class: `chip ${filter === f ? 'active' : ''}`, attrs: { type: 'button' }, text: label,
          on: { click: () => { filter = f; filterChips.querySelectorAll('.chip').forEach((c, j) => c.classList.toggle('active', j === i)); renderTable(); } },
        })),
    );

    const exportJsonBtn = h('button', { class: 'btn btn-cyan', text: '📦 导出操作记录 (JSON)' });
    const exportCsvBtn = h('button', { class: 'btn btn-ghost', text: '📄 导出摘要 (CSV)' });
    const clearBtn = h('button', { class: 'btn btn-danger', text: '🗑 清空本机数据' });

    exportJsonBtn.addEventListener('click', async () => {
      const bundle: ExportBundle = {
        exportedAt: Date.now(), app: 'latent-fingerprint-lab', version: APP_VERSION,
        records: await idbGetAll<TrainingRecord>(STORE.records),
        exams: await loadExams(),
        ranks: await loadRanks(),
      };
      downloadJson(`指纹训练操作记录_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`, bundle);
      toast('已导出完整操作记录包（含照片与步骤）', 'success');
    });
    exportCsvBtn.addEventListener('click', () => {
      downloadText(`指纹训练记录摘要_${Date.now()}.csv`, recordsToCsv(records));
      toast('已导出 CSV 摘要', 'success');
    });
    clearBtn.addEventListener('click', async () => {
      const ok = await confirmDialog('将清空本机 IndexedDB 中的全部训练记录、考核会话与排行榜（含标准示范），且不可恢复。建议先导出备份。', '清空训练数据');
      if (!ok) return;
      await idbClear(STORE.records);
      await idbClear(STORE.exams);
      await idbClear(STORE.ranks);
      records = [];
      renderTable();
      toast('本机训练数据已清空', 'success');
    });

    root.append(
      h('div', { class: 'page-head' },
        h('div', {},
          h('h1', {}, '📋 训练记录与导出'),
          h('p', { class: 'sub', text: '所有练习与考核的参数快照、评分、照片与逐步操作日志均保存在浏览器 IndexedDB。可按类型筛选、查看详情，并导出 JSON 操作记录包或 CSV 摘要用于教学归档。' }),
        ),
        h('div', { class: 'head-actions' }, exportJsonBtn, exportCsvBtn, clearBtn),
      ),
      stats,
      h('div', { class: 'panel', style: { marginBottom: '16px' } }, filterChips),
      tableHost,
    );
  },
};
