// 系统自检页：运行 20 组端到端流水线，验证可复现性、评分-还原一致性、库内匹配率。
// 结果挂到 window.__SELFTEST_REPORT__ / __SELFTEST_DONE__，供无头浏览器自动化核验。
import { h, clear } from '../dom';
import type { PageModule } from '../../main';
import { runSelfTest } from '../../core/benchmark';
import type { SelfTestReport } from '../../core/benchmark';
import type { ScoringOutput } from '../../core/scoring';
import type { ScoreResult } from '../../core/types';

declare global {
  interface Window {
    __SELFTEST_DONE__?: boolean;
    __SELFTEST_REPORT__?: SelfTestReport;
  }
}

/** 去掉 TypedArray 等不可经 CDP 按值回传的大字段，只保留标量指标 */
function stripScore(s: ScoringOutput): ScoreResult {
  return {
    clarity: s.clarity, ridgeRecovery: s.ridgeRecovery, contrast: s.contrast,
    completeness: s.completeness, cleanliness: s.cleanliness, ridgeF1: s.ridgeF1,
    minutiaRecall: s.minutiaRecall, grade: s.grade, advice: s.advice,
  };
}

function toViewReport(r: SelfTestReport): SelfTestReport {
  return {
    ...r,
    ladder: r.ladder,
    cases: r.cases.map((c) => ({ ...c, good: stripScore(c.good) as ScoringOutput, bad: stripScore(c.bad) as ScoringOutput })),
  };
}

export const selftestPage: PageModule = {
  mount(root) {
    window.__SELFTEST_DONE__ = false;
    const progressBar = h('b', { style: { width: '0%' } });
    const progressText = h('span', { class: 'panel-hint', text: '准备运行…' });
    const reportHost = h('div', {});
    const rerunBtn = h('button', { class: 'btn btn-primary', text: '🔄 重新运行自检' }) as HTMLButtonElement;

    async function run(): Promise<void> {
      rerunBtn.disabled = true;
      clear(reportHost);
      progressBar.style.width = '2%';
      progressText.textContent = '初始化 WebGL2…';
      const report = await runSelfTest((done, total, msg) => {
        progressBar.style.width = `${Math.round((done / total) * 100)}%`;
        progressText.textContent = `${msg}（${done}/${total}）`;
      });
      progressBar.style.width = '100%';
      progressText.textContent = '自检完成';
      renderReport(report);
      window.__SELFTEST_REPORT__ = toViewReport(report);
      window.__SELFTEST_DONE__ = true;
      rerunBtn.disabled = false;
    }

    function renderReport(r: SelfTestReport): void {
      clear(reportHost);
      if (!r.webglAvailable) {
        reportHost.append(h('div', { class: 'empty-state' }, h('h3', { text: 'WebGL2 不可用' }), h('p', { text: '请使用支持 WebGL2 的现代浏览器并启用硬件加速。' })));
        return;
      }
      const s = r.summary;
      const passCls = r.ok ? 'selftest-pass' : 'selftest-fail';
      reportHost.append(
        h('div', { class: `flag-banner ${r.ok ? 'info' : 'exam'}` },
          h('span', { class: 'fb-ico', text: r.ok ? '✅' : '❌' }),
          h('div', { style: { flex: '1' } },
            h('b', { class: passCls, style: { fontSize: '16px' }, text: r.ok ? '全部关键校验通过：同参数可复现，评分与纹线还原一致' : '存在未通过的校验项，请查看下方明细' }),
            h('div', { class: 'panel-hint', text: `好参数平均清晰度 ${s.goodAvg} / 差手法平均 ${s.badAvg}；库内 top1 命中 ${s.matchTop1}/20；好-差分差>12 的组 ${s.gapPositive}/20；参数梯清晰度-还原相关系数 ${r.ladderCorrelation}` }),
          ),
        ),

        h('div', { class: 'grid-3' },
          checkCard('粉末场逐像素一致', r.determinism.powderExact),
          checkCard('两次拍照分数一致', r.determinism.scoreIdentical),
          checkCard('像素哈希相同', r.determinism.pixelHashA === r.determinism.pixelHashB && r.determinism.pixelHashA !== ''),
        ),
        h('p', { class: 'mono mt-10', text: `pixelHash A=${r.determinism.pixelHashA} B=${r.determinism.pixelHashB}` }),

        h('section', { class: 'panel mt-16' },
          h('div', { class: 'panel-title', text: `参数梯一致性（T-16 不锈钢勺+磁粉，刷显遍数 1→7；清晰度 vs 纹线还原相关 ${r.ladderCorrelation}，前段单调 ${r.ladderMonotonic ? '是' : '否'}）` }),
          h('div', { class: 'table-wrap' },
            h('table', { class: 'data-table report-table' },
              h('thead', {}, h('tr', {}, h('th', { text: '参数' }), h('th', { text: '清晰度' }), h('th', { text: '纹线还原' }), h('th', { text: 'F1' }))),
              h('tbody', {}, ...r.ladder.map((l) => h('tr', {},
                h('td', { text: l.label }),
                h('td', { class: 'mono', text: String(l.clarity) }),
                h('td', { class: 'mono', text: String(l.ridgeRecovery) }),
                h('td', { class: 'mono', text: String(l.ridgeF1) }),
              ))),
            ),
          ),
        ),

        h('section', { class: 'panel mt-16' },
          h('div', { class: 'panel-title', text: '20 组端到端结果（标准参数 vs 差手法；库内 top1 核验）' }),
          h('div', { class: 'table-wrap' },
            h('table', { class: 'data-table report-table' },
              h('thead', {}, h('tr', {},
                h('th', { text: '组' }), h('th', { text: '情景' }),
                h('th', { text: '好·清晰度' }), h('th', { text: '好·还原' }), h('th', { text: '好·F1' }),
                h('th', { text: '差·清晰度' }), h('th', { text: '分差' }),
                h('th', { text: '库内top1' }), h('th', { text: '命中' }),
              )),
              h('tbody', {}, ...r.cases.map((c) => h('tr', {},
                h('td', { class: 'mono', text: c.caseId }),
                h('td', { text: c.title }),
                h('td', { class: 'mono', style: { color: 'var(--good)' }, text: String(c.good.clarity) }),
                h('td', { class: 'mono', text: String(c.good.ridgeRecovery) }),
                h('td', { class: 'mono', text: String(c.good.ridgeF1) }),
                h('td', { class: 'mono', style: { color: 'var(--bad)' }, text: String(c.bad.clarity) }),
                h('td', { class: 'mono', text: String(c.scoreGap) }),
                h('td', { class: 'mono', text: c.goodTopMatch }),
                h('td', {}, c.matchCorrect ? h('span', { class: 'badge good', text: '✓' }) : h('span', { class: 'badge bad', text: '✗' })),
              ))),
            ),
          ),
        ),
      );
    }

    function checkCard(label: string, ok: boolean): HTMLElement {
      return h('div', { class: 'stat-card', style: { borderColor: ok ? 'rgba(63,206,141,.4)' : 'rgba(239,100,97,.4)' } },
        h('div', { style: { fontSize: '22px' }, text: ok ? '✅' : '❌' }),
        h('div', { class: 'sc-label', style: { color: 'var(--fg)', marginTop: '6px' }, text: label }),
      );
    }

    rerunBtn.addEventListener('click', () => void run());

    root.append(
      h('div', { class: 'page-head' },
        h('div', {},
          h('h1', {}, '🧪 系统自检（可复现性与评分一致性）'),
          h('p', { class: 'sub', text: '在真实 WebGL2 管线中跑全部 20 组测试情景：验证同参数粉末场/像素/分数完全一致、参数梯上清晰度与纹线还原高度相关、标准参数显著优于差手法、库内比对 top1 命中。' }),
        ),
        h('div', { class: 'head-actions' }, rerunBtn),
      ),
      h('section', { class: 'panel', style: { marginBottom: '16px' } },
        h('div', { class: 'progress-big' }, progressBar),
        h('p', { class: 'panel-hint mt-10' }, progressText),
      ),
      reportHost,
    );

    void run();
    return () => { window.__SELFTEST_DONE__ = false; };
  },
};
