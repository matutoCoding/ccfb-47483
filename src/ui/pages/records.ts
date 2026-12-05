// 记录与榜单页：训练记录、考核排名、操作日志三个标签；支持 JSON/CSV 导出与删除/清空。
import {
  getAllRecords, getAllExamAttempts, getAllLogs,
  deleteRecord, clearRecords, deleteExamAttempt, clearExamAttempts, clearLogs,
} from '../../core/db';
import { exportOperationsJSON, exportLogsCSV, exportRecordsCSV } from '../../core/export';
import { ensureBaselineExams } from '../../core/baseline';
import { formatTime } from '../../core/rng';
import { h, toast, confirmDialog, scoreRing } from '../dom';
import type { PageModule, AppContext } from '../app';
import type { TrainingRecord, ExamAttempt, OpLogEntry } from '../../core/types';

type Tab = 'records' | 'exam' | 'logs';

export const recordsPage: PageModule = {
  mount(root: HTMLElement, ctx: AppContext): void {
    const initialTab: Tab = (location.hash.includes('tab=exam') ? 'exam' : location.hash.includes('tab=logs') ? 'logs' : 'records');
    let tab: Tab = initialTab;

    const head = h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, h('span', { class: 'h-ico' }, '🗃️'), '训练记录与榜单'),
        h('p', { class: 'desc' }, '所有训练记录、考核成绩与操作日志均保存在浏览器 IndexedDB（本地，不上传）。可导出全量 JSON 或 CSV 用于教学归档。'),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn', id: 'exp-json' }, '⬇ 导出全部 JSON'),
        h('button', { class: 'btn', id: 'exp-csv-log' }, '⬇ 操作日志 CSV'),
        h('button', { class: 'btn primary', id: 'exp-csv-rec' }, '⬇ 训练记录 CSV'),
      ),
    );

    const tabBar = h('div', { class: 'seg', style: { maxWidth: 520, marginBottom: 16 } },
      h('button', { class: tab === 'records' ? 'active' : '', 'data-tab': 'records' }, '📒 训练记录'),
      h('button', { class: tab === 'exam' ? 'active' : '', 'data-tab': 'exam' }, '🏆 考核榜单'),
      h('button', { class: tab === 'logs' ? 'active' : '', 'data-tab': 'logs' }, '📜 操作日志'),
    );
    tabBar.querySelectorAll('button').forEach((b: Element) => {
      b.addEventListener('click', () => {
        tab = (b as HTMLElement).dataset.tab as Tab;
        tabBar.querySelectorAll('button').forEach((x: Element) => x.classList.remove('active'));
        b.classList.add('active');
        renderTab();
      });
    });

    const bodyHost = h('div', null);
    root.append(head, tabBar, bodyHost);

    (document.getElementById('exp-json') as HTMLButtonElement).addEventListener('click', async () => {
      await exportOperationsJSON();
      toast('已导出全量数据 JSON', 'ok');
      ctx.log('记录', '导出全量 JSON');
    });
    (document.getElementById('exp-csv-log') as HTMLButtonElement).addEventListener('click', async () => {
      await exportLogsCSV();
      toast('已导出操作日志 CSV', 'ok');
    });
    (document.getElementById('exp-csv-rec') as HTMLButtonElement).addEventListener('click', async () => {
      await exportRecordsCSV();
      toast('已导出训练记录 CSV', 'ok');
    });

    async function renderTab() {
      bodyHost.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'empty' }, h('div', { class: 'spinner dark' }), h('p', { class: 'mt-12' }, '读取 IndexedDB…'))));
      if (tab === 'records') await renderRecords();
      else if (tab === 'exam') { await ensureBaselineExams(); await renderExam(); }
      else await renderLogs();
    }

    async function renderRecords() {
      const records = await getAllRecords();
      bodyHost.replaceChildren();
      if (records.length === 0) {
        bodyHost.appendChild(emptyCard('暂无训练记录', '在「比对」页完成评分后点击「保存训练记录」，或在考核交卷后自动生成成绩。', '去显现', () => ctx.navigate('/develop')));
        return;
      }
      const stat = h('div', { class: 'kv-grid', style: { marginBottom: 14 } },
        kv('记录总数', String(records.length)),
        kv('平均清晰度', (records.reduce((s, r) => s + r.score.clarity, 0) / records.length).toFixed(1)),
        kv('最高清晰度', String(Math.max(...records.map((r) => r.score.clarity)))),
        kv('覆盖案例', String(new Set(records.map((r) => r.caseId)).size)),
      );
      const card = h('div', { class: 'card' },
        h('div', { class: 'card-head' },
          h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '📒'), `训练记录（${records.length}）`),
          h('button', {
            class: 'btn sm danger',
            onClick: async () => {
              if (await confirmDialog('清空训练记录', `将删除全部 ${records.length} 条训练记录（含成片图），此操作不可撤销。`, '全部清空')) {
                await clearRecords();
                toast('训练记录已清空', 'warn');
                renderTab();
              }
            },
          }, '清空'),
        ),
        h('div', { class: 'table-wrap' },
          h('table', { class: 'data' },
            h('thead', null, h('tr', null,
              h('th', null, '时间'), h('th', null, '学员'), h('th', null, '案例/客体'), h('th', null, '粉种/光法'),
              h('th', null, '清晰度'), h('th', null, '还原率'), h('th', null, '成片'), h('th', null, '操作'))),
            h('tbody', null, ...records.map((r) => recordRow(r)))),
        ),
      );
      bodyHost.append(stat, card);
    }

    function recordRow(r: TrainingRecord): HTMLElement {
      return h('tr', null,
        h('td', { class: 'muted mono small', style: { whiteSpace: 'nowrap' } }, formatTime(r.createdAt)),
        h('td', null, r.trainee || '未署名'),
        h('td', null, h('div', { style: { fontWeight: 700 } }, r.caseId.toUpperCase()), h('div', { class: 'small muted' }, `${r.objectName} · ${r.ageLabel}`)),
        h('td', { class: 'small' }, `${r.devParams.powderId}`, h('br'), h('span', { class: 'muted' }, `${r.lightParams.mode}/${r.lightParams.wavelength >= 5500 ? '白光' : r.lightParams.wavelength + 'nm'}/${r.lightParams.filterId}`)),
        h('td', null, h('span', { class: `score-pill s${r.score.grade}` }, String(r.score.clarity))),
        h('td', { class: 'mono' }, `${r.score.recovery}%`),
        h('td', null, r.photoUrl ? h('img', { src: r.photoUrl, class: 'thumb-mini', title: '点击查看大图', onClick: () => openImage(r.photoUrl) }) : h('span', { class: 'muted small' }, '—')),
        h('td', null, h('button', {
          class: 'btn sm danger',
          onClick: async () => {
            if (await confirmDialog('删除记录', `删除 ${r.trainee} 在 ${r.caseId} 的记录？`, '删除')) {
              await deleteRecord(r.id);
              toast('记录已删除', 'info');
              renderTab();
            }
          },
        }, '删除')),
      );
    }

    async function renderExam() {
      const all = await getAllExamAttempts();
      bodyHost.replaceChildren();
      if (all.length === 0) {
        bodyHost.appendChild(emptyCard('暂无考核成绩', '完成一次考核后，成绩会出现在这里并参与排名。', '去考核', () => ctx.navigate('/exam')));
        return;
      }
      const card = h('div', { class: 'card' },
        h('div', { class: 'card-head' },
          h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '🏆'), `考核排名（${all.length} 人次）`),
          h('button', {
            class: 'btn sm danger',
            onClick: async () => {
              if (await confirmDialog('清空考核榜单', '将删除全部考核成绩（含内置基线之外的所有记录）。基线可通过重置数据库重建。', '清空榜单')) {
                await clearExamAttempts();
                toast('考核榜单已清空', 'warn');
                renderTab();
              }
            },
          }, '清空'),
        ),
        h('div', { class: 'table-wrap' },
          h('table', { class: 'data' },
            h('thead', null, h('tr', null, h('th', null, '排名'), h('th', null, '学员'), h('th', null, '题量'), h('th', null, '平均分'), h('th', null, '最佳题'), h('th', null, '类型'), h('th', null, '时间'), h('th', null, '操作'))),
            h('tbody', null, ...all.map((a, i) => examRow(a, i)))),
        ),
      );
      bodyHost.appendChild(card);
    }

    function examRow(a: ExamAttempt, i: number): HTMLElement {
      return h('tr', null,
        h('td', null, h('span', { class: `rank-num ${i < 3 ? `r${i + 1}` : ''}` }, String(i + 1))),
        h('td', null, h('strong', null, a.trainee)),
        h('td', { class: 'muted' }, String(a.answers.length)),
        h('td', null, h('span', { class: `score-pill s${a.total >= 88 ? 'A' : a.total >= 75 ? 'B' : a.total >= 60 ? 'C' : a.total >= 45 ? 'D' : 'E'}` }, String(a.total))),
        h('td', { class: 'mono' }, String(a.best)),
        h('td', null, a.seed ? h('span', { class: 'badge gray' }, '基线学员') : h('span', { class: 'badge blue' }, '本机学员')),
        h('td', { class: 'muted mono small', style: { whiteSpace: 'nowrap' } }, formatTime(a.createdAt)),
        h('td', null, h('div', { class: 'row gap-8' },
          h('button', { class: 'btn sm', onClick: () => showExamDetail(a) }, '详情'),
          a.seed ? null : h('button', {
            class: 'btn sm danger',
            onClick: async () => {
              if (await confirmDialog('删除考核记录', `删除 ${a.trainee} 的考核成绩？`, '删除')) {
                await deleteExamAttempt(a.id);
                renderTab();
              }
            },
          }, '删除'),
        )),
      );
    }

    function showExamDetail(a: ExamAttempt) {
      const overlay = h('div', {
        style: { position: 'fixed', inset: 0, background: 'rgba(10,18,32,.55)', zIndex: 300, display: 'grid', placeItems: 'center', padding: 20, overflow: 'auto' },
        onClick: (e: Event) => { if (e.target === overlay) overlay.remove(); },
      });
      const rows = a.answers.map((ans, i) => h('tr', null,
        h('td', { class: 'mono' }, `Q${i + 1}`),
        h('td', null, ans.caseId.toUpperCase()),
        h('td', null, h('span', { class: `score-pill s${ans.score.grade}` }, String(ans.score.clarity))),
        h('td', { class: 'muted mono' }, String(ans.referenceClarity)),
        h('td', { class: 'small muted' }, `${ans.devParams.powderId} / ${ans.lightParams.mode}`),
      ));
      const box = h('div', { class: 'card', style: { maxWidth: 760, width: '100%', maxHeight: '88vh', overflow: 'auto' } },
        h('div', { class: 'row between' },
          h('h3', null, `${a.trainee} · 考核详情（平均分 ${a.total}）`),
          h('button', { class: 'btn sm', onClick: () => overlay.remove() }, '关闭'),
        ),
        h('div', { class: 'table-wrap mt-12' },
          h('table', { class: 'data' },
            h('thead', null, h('tr', null, h('th', null, '题'), h('th', null, '案例'), h('th', null, '你的分'), h('th', null, '参考分'), h('th', null, '配置'))),
            h('tbody', null, ...rows)),
        ),
      );
      overlay.appendChild(box);
      document.body.appendChild(overlay);
    }

    async function renderLogs() {
      const logs = await getAllLogs();
      bodyHost.replaceChildren();

      const clearBtn = h('button', {
        class: 'btn sm danger',
        onClick: async () => {
          if (await confirmDialog('清空操作日志', '删除全部操作日志？', '清空')) {
            await clearLogs();
            renderTab();
          }
        },
      }, '清空');
      const head = h('div', { class: 'card-head' },
        h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '📜'), `操作日志（${logs.length} 条）`),
        clearBtn,
      );

      let body: HTMLElement;
      if (logs.length === 0) {
        body = h('div', { class: 'empty' }, h('p', null, '暂无日志'));
      } else {
        const list = h('div', {
          style: { maxHeight: '62vh', overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 12 },
        });
        for (const l of logs) {
          list.appendChild(h('div', { class: 'log-line' },
            h('span', { class: 't' }, formatTime(l.ts)),
            h('span', { class: 'c' }, l.category),
            h('span', null, l.action + (l.detail ? ` — ${l.detail}` : '')),
          ));
        }
        body = list;
      }
      bodyHost.appendChild(h('div', { class: 'card' }, head, body));
    }

    function openImage(url: string) {
      const overlay = h('div', {
        style: { position: 'fixed', inset: 0, background: 'rgba(5,10,20,.82)', zIndex: 300, display: 'grid', placeItems: 'center', padding: 24, cursor: 'zoom-out' },
        onClick: (e: Event) => { if (e.target === overlay) overlay.remove(); },
      }, h('img', { src: url, style: { maxWidth: '92vw', maxHeight: '92vh', borderRadius: 12, boxShadow: '0 20px 60px rgba(0,0,0,.5)' } }));
      document.body.appendChild(overlay);
    }

    function kv(k: string, v: string): HTMLElement {
      return h('div', { class: 'kv' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v));
    }
    function emptyCard(title: string, desc: string, btnLabel: string, onClick: () => void): HTMLElement {
      return h('div', { class: 'card' }, h('div', { class: 'empty' },
        h('div', { class: 'e-ico' }, '🗂️'), h('h3', null, title), h('p', null, desc),
        h('button', { class: 'btn primary lg', onClick }, btnLabel)));
    }

    renderTab();
    ctx.log('记录', '打开记录与榜单', `标签=${tab}`);
  },
};
