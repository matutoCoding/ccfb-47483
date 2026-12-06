// 考核页：出题（20 组随机抽题）-> 逐题进入显现/打光工作台作答 -> 自动评分 ->
// 交卷结算 -> 排行榜（学员 + 标准示范）。记录存 IndexedDB。
import { h, clear, badge, toast, fmtTime, confirmDialog } from '../dom';
import type { PageModule } from '../../main';
import { CASES, getSpecimen, getFingerprint, MATERIAL_LABEL, defaultLighting } from '../../core/catalog';
import type { ExamSession, RankEntry } from '../../core/types';
import { session } from '../../core/session';
import { createExamSession, saveExam, loadExams, loadRanks } from '../../core/exam';
import { runBenchmark } from '../../core/benchmark';
import { idbGetAll, idbDelete, STORE } from '../../core/db';

const CURRENT_KEY = 'fp-current-exam';
const COUNT_OPTIONS = [5, 10, 20];

function caseOfTask(task: ExamSession['tasks'][number]) {
  return CASES.find((c) => c.specimenId === task.specimenId && c.fingerprintId === task.fingerprintId)!;
}

export const examPage: PageModule = {
  async mount(root) {
    root.append(
      h('div', { class: 'page-head' },
        h('div', {},
          h('h1', {}, '🏆 技能考核与排名'),
          h('p', { class: 'sub', text: '系统从 20 组标准测试情景中随机出题：给定客体与指纹，学员自主选择粉末、刷显手法、光源波长/角度与滤光片，拍照后由同一评分管线打分。交卷后按平均分排名，成绩与操作记录存入本机 IndexedDB。' }),
        ),
      ),
      h('div', { id: 'exam-content', class: 'exam-content' }),
    );
    const content = root.querySelector<HTMLElement>('#exam-content')!;
    const mainHost = h('div');
    content.append(mainHost);

    let exams = await loadExams();
    let ranks = await loadRanks();
    const currentId = localStorage.getItem(CURRENT_KEY);
    let current: ExamSession | null = exams.find((e) => e.id === currentId) ?? exams.find((e) => e.status === 'ongoing') ?? null;

    function render(): void {
      clear(mainHost);
      if (current) renderDashboard(current);
      else renderSetup();
      renderLeaderboard(ranks);
    }

    // ---------------- 出题设置 ----------------
    function renderSetup(): void {
      let count = 5;
      const nameInput = h('input', {
        class: 'select', attrs: { type: 'text', maxlength: 12, placeholder: '请输入学员姓名', value: session.trainee === '学员' ? '' : session.trainee },
        style: { maxWidth: '260px' },
        on: { change: (e) => void session.setTrainee((e.target as HTMLInputElement).value) },
      }) as HTMLInputElement;
      const countChips = h('div', { class: 'chip-row' },
        ...COUNT_OPTIONS.map((n) => h('button', {
          class: `chip amber ${n === count ? 'active' : ''}`,
          attrs: { type: 'button' }, text: `${n} 题`,
          on: { click: () => { count = n; countChips.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('active', COUNT_OPTIONS[i] === count)); } },
        })),
      );
      const startBtn = h('button', { class: 'btn btn-primary', style: { padding: '12px 28px', fontSize: '15px' }, text: '🎯 开始考核（随机出题）' });
      startBtn.addEventListener('click', async () => {
        const name = nameInput.value.trim() || session.trainee;
        await session.setTrainee(name);
        const exam = createExamSession(name, count);
        await saveExam(exam);
        localStorage.setItem(CURRENT_KEY, exam.id);
        exams = await loadExams();
        current = exam;
        toast(`考核已开始：${count} 道题`, 'success');
        render();
      });

      const history = exams.length ? h('section', { class: 'panel mt-16' },
        h('div', { class: 'panel-title', text: '历史考核' }),
        ...exams.slice(0, 8).map((e) => h('div', {
          class: 'task-card', style: { cursor: 'pointer' },
          on: { click: () => { current = e; localStorage.setItem(CURRENT_KEY, e.id); render(); } },
        },
          h('div', { class: 'task-no', text: e.status === 'finished' ? '✓' : '…' }),
          h('div', { class: 'task-info' },
            h('h4', { text: `${e.trainee} · ${e.tasks.length} 题` }),
            h('p', { text: `${fmtTime(e.createdAt)} · ${e.status === 'finished' ? `平均分 ${Math.round(e.tasks.reduce((s, t) => s + (t.score?.clarity ?? 0), 0) / e.tasks.length)}` : `进行中 ${e.tasks.filter((t) => t.done).length}/${e.tasks.length}` }` }),
          ),
          h('span', { class: 'badge ' + (e.status === 'finished' ? 'good' : 'warn'), text: e.status === 'finished' ? '已交卷' : '进行中' }),
        )),
      ) : h('div');

      mainHost.append(
        h('section', { class: 'panel', style: { maxWidth: '720px' } },
          h('div', { class: 'panel-title', text: '考核设置' }),
          h('div', { class: 'field' }, h('label', { class: 'field-label', text: '学员姓名（用于排行榜）' }), nameInput),
          h('div', { class: 'field' }, h('label', { class: 'field-label', text: '题量（从 20 组情景中随机抽取）' }), countChips),
          h('p', { class: 'panel-hint', text: '每题包含一个客体与一枚指纹，不提示推荐粉末/拍法；每题可多次拍照，以提交时评分为准。建议先在「显现」「打光拍照」页练习。' }),
          h('div', { class: 'mt-16' }, startBtn),
        ),
        history,
      );
    }

    // ---------------- 考核仪表盘/任务列表 ----------------
    function renderDashboard(exam: ExamSession): void {
      const done = exam.tasks.filter((t) => t.done).length;
      const finished = exam.status === 'finished';
      const avg = exam.tasks.filter((t) => t.score).length
        ? Math.round(exam.tasks.reduce((s, t) => s + (t.score?.clarity ?? 0), 0) / exam.tasks.length)
        : null;
      const rank = ranks.find((r) => r.id === exam.id);

      const head = h('section', { class: 'panel' },
        h('div', { class: 'flex between align-center wrap gap-12' },
          h('div', {},
            h('div', { class: 'flex align-center gap-8' },
              h('h2', { style: { fontSize: '19px' }, text: `${exam.trainee} 的考核` }),
              badge(finished ? '已交卷' : '进行中', finished ? 'good' : 'warn'),
            ),
            h('p', { class: 'panel-hint', text: `考核编号 ${exam.id.slice(-8)} · 创建于 ${fmtTime(exam.createdAt)} · 共 ${exam.tasks.length} 题` }),
          ),
          h('div', { class: 'flex gap-12 align-center' },
            h('div', { class: 'stat-card', style: { padding: '10px 18px', minWidth: '110px' } },
              h('div', { class: 'sc-num', style: { fontSize: '22px' }, text: `${done}/${exam.tasks.length}` }),
              h('div', { class: 'sc-label', text: '已完成题数' }),
            ),
            h('div', { class: 'stat-card', style: { padding: '10px 18px', minWidth: '110px' } },
              h('div', { class: 'sc-num', style: { fontSize: '22px', color: avg === null ? 'var(--fg-dim)' : 'var(--good)' }, text: avg === null ? '—' : String(avg) }),
              h('div', { class: 'sc-label', text: '当前平均分' }),
            ),
            rank ? h('div', { class: 'stat-card', style: { padding: '10px 18px', minWidth: '110px' } },
              h('div', { class: 'sc-num', style: { fontSize: '22px', color: 'var(--accent)' }, text: `#${ranks.findIndex((r) => r.id === exam.id) + 1}` }),
              h('div', { class: 'sc-label', text: '总榜排名' }),
            ) : null,
          ),
        ),
        finished ? h('div', { class: 'flag-banner info mt-16' },
          h('span', { class: 'fb-ico', text: '🎉' }),
          h('div', { style: { flex: '1' } },
            h('b', { text: `考核完成！总分 ${exam.totalScore}，平均分 ${avg}。` }),
            h('div', { text: '成绩已写入排行榜，可在下方榜单查看排名与标准示范对比。' }),
          ),
        ) : h('div', { class: 'progress-big mt-16' }, h('b', { style: { width: `${(done / exam.tasks.length) * 100}%` } })),
        h('div', { class: 'btn-row mt-16' },
          h('button', { class: 'btn btn-ghost btn-sm', text: '← 返回设置/历史', on: { click: () => { current = null; render(); } } }),
          finished ? h('button', {
            class: 'btn btn-primary btn-sm', text: '🔄 开始新考核', on: {
              click: async () => {
                if (await confirmDialog('将开始一套新考核，当前考核记录仍保留在历史与榜单中。', '开始新考核')) {
                  current = null; localStorage.removeItem(CURRENT_KEY); render();
                }
              },
            },
          }) : null,
        ),
      );

      const taskList = h('section', { class: 'mt-16' },
        h('div', { class: 'panel-title', style: { marginBottom: '12px' }, text: '试题列表（点击「作答」进入工作台，检材已锁定）' }),
        ...exam.tasks.map((t) => {
          const c = caseOfTask(t);
          const spec = getSpecimen(t.specimenId);
          const fp = getFingerprint(t.fingerprintId);
          const score = t.score;
          const right = h('div', { class: 'task-right' });
          if (score) {
            const pill = h('span', {
              class: 'score-pill',
              style: {
                background: `color-mix(in srgb, ${score.clarity >= 85 ? 'var(--good)' : score.clarity >= 70 ? 'var(--accent)' : score.clarity >= 55 ? 'var(--warn)' : 'var(--bad)'} 18%, transparent)`,
                color: score.clarity >= 85 ? 'var(--good)' : score.clarity >= 70 ? 'var(--accent)' : score.clarity >= 55 ? 'var(--warn)' : 'var(--bad)',
              },
              text: `${score.clarity}分 ${score.grade}`,
            });
            right.append(pill,
              h('button', {
                class: 'btn btn-sm btn-ghost', text: '查看比对',
                on: { click: () => { location.hash = `#/compare?rec=${t.recordId ?? ''}`; } },
              }),
            );
          } else {
            right.append(badge('未作答', 'warn'));
          }
          right.append(h('button', {
            class: `btn btn-sm ${t.done ? 'btn-ghost' : 'btn-cyan'}`,
            text: t.done ? '再次作答' : '▶ 作答',
            on: { click: () => startTask(exam, t.index, c.id) },
          }));
          return h('div', { class: `task-card ${t.done ? 'done' : ''}` },
            h('div', { class: 'task-no', text: String(t.index + 1).padStart(2, '0') }),
            h('div', { class: 'task-info' },
              h('h4', { text: c.title }),
              h('p', { text: `${spec.name}（${MATERIAL_LABEL[spec.material]}） · ${fp.name} · 情景：${c.scenario}` }),
            ),
            right,
          );
        }),
      );

      mainHost.append(head, taskList);
    }

    function startTask(exam: ExamSession, taskIndex: number, caseId: string): void {
      const t = exam.tasks[taskIndex];
      session.setSpecimenId(t.specimenId, false);
      session.setFingerprintId(t.fingerprintId, false);
      session.applyDevelopParams(defaultDevelopReset());
      session.applyLightingParams({ ...defaultLighting('oblique') });
      session.beginAttempt({ examId: exam.id, taskIndex, caseId });
      localStorage.setItem(CURRENT_KEY, exam.id);
      location.hash = '#/develop';
      toast('已进入考核作答：请完成刷显与拍照后提交', 'info', 3200);
    }

    // ---------------- 排行榜 ----------------
    let rankFilter: 'all' | 'trainee' | 'bench' = 'all';
    const rankHost = h('div', {});
    const benchBtn = h('button', { class: 'btn btn-cyan', text: '✨ 生成 20 组标准示范榜' }) as HTMLButtonElement;
    const benchProgress = h('div', { class: 'progress-big hidden', style: { maxWidth: '320px' } }, h('b', { style: { width: '0%' } }));
    const benchMsg = h('span', { class: 'panel-hint', text: '' });

    async function generateBenchmark(): Promise<void> {
      benchBtn.disabled = true;
      benchBtn.textContent = '标准示范计算中（WebGL 20 组）…';
      benchProgress.classList.remove('hidden');
      const bar = benchProgress.querySelector('b')!;
      try {
        // 清掉旧示范记录，避免重复
        const old = await idbGetAll<TrainingRecordLike>(STORE.records);
        for (const r of old) if (r.examId?.startsWith('benchmark-')) await idbDelete(STORE.records, r.id);
        await runBenchmark((done, total, msg) => {
          bar.style.width = `${(done / total) * 100}%`;
          benchMsg.textContent = msg;
        });
        ranks = await loadRanks();
        renderLeaderboard(ranks);
        toast('标准示范成绩已生成并写入榜单', 'success');
      } catch (e) {
        toast('示范计算失败：' + (e as Error).message, 'error');
      } finally {
        benchBtn.disabled = false;
        benchBtn.textContent = '✨ 重新生成标准示范榜';
        benchProgress.classList.add('hidden');
      }
    }
    benchBtn.addEventListener('click', () => void generateBenchmark());

    function renderLeaderboard(allRanks: RankEntry[]): void {
      clear(rankHost);
      const list = allRanks.filter((r) => rankFilter === 'all' ? true : rankFilter === 'bench' ? r.benchmark : !r.benchmark);
      const rows = list.map((r, i) => h('tr', {},
        h('td', { class: 'center' }, h('span', {
          style: {
            display: 'inline-grid', placeItems: 'center', width: '28px', height: '28px', borderRadius: '50%',
            fontFamily: 'var(--mono)', fontWeight: '700',
            background: i === 0 ? 'rgba(232,179,75,.2)' : i < 3 ? 'rgba(57,194,215,.15)' : 'var(--panel-3)',
            color: i === 0 ? 'var(--accent)' : i < 3 ? 'var(--accent-2)' : 'var(--fg-muted)',
          }, text: String(i + 1),
        })),
        h('td', {}, h('b', { text: r.trainee }), r.benchmark ? h('span', { class: 'badge uv', style: { marginLeft: '8px' }, text: '标准示范' }) : null),
        h('td', { class: 'mono', text: String(r.avgClarity) }),
        h('td', { class: 'mono', text: String(r.totalScore) }),
        h('td', { text: `${r.taskCount} 题` }),
        h('td', { class: 'mono', text: fmtTime(r.finishedAt).slice(5, 16) }),
      ));
      rankHost.append(
        h('div', { class: 'table-wrap' },
          h('table', { class: 'data-table' },
            h('thead', {}, h('tr', {},
              h('th', { class: 'center', text: '名次' }), h('th', { text: '学员/示范' }),
              h('th', { text: '平均分' }), h('th', { text: '总分' }), h('th', { text: '题量' }), h('th', { text: '完成时间' }),
            )),
            h('tbody', {}, ...rows),
          ),
        ),
      );
      if (!list.length) {
        rankHost.append(h('div', { class: 'empty-state', style: { marginTop: '14px' } },
          h('span', { class: 'es-ico', text: '🏅' }), h('h3', { text: '榜单暂无数据' }),
          h('p', { text: '完成一套考核后自动上榜；也可生成 20 组标准示范成绩作为训练对标。' }),
        ));
      }
    }

    const rankPanel = h('section', { class: 'panel mt-16' },
      h('div', { class: 'page-head', style: { marginBottom: '12px' } },
        h('div', { class: 'panel-title', style: { margin: '0' }, text: '📈 排行榜（按平均分降序）' }),
        h('div', { class: 'btn-row' },
          ...(['all', 'trainee', 'bench'] as const).map((f) => h('button', {
            class: `chip amber ${rankFilter === f ? 'active' : ''}`,
            attrs: { type: 'button' },
            text: f === 'all' ? '全部' : f === 'trainee' ? '学员榜' : '示范榜',
            on: { click: () => { rankFilter = f; rankPanel.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('active', (['all', 'trainee', 'bench'] as const)[i] === f)); renderLeaderboard(ranks); } },
          })),
          benchBtn,
        ),
      ),
      benchProgress,
      benchMsg,
      rankHost,
    );
    content.append(rankPanel);

    render();
  },
};

function defaultDevelopReset() {
  // 考核每题从统一的黑粉/斜光初始状态开始（种子按当前检材派生）
  const p = {
    powder: 'black' as const, brushPasses: 5, brushPressure: 0.55, coverage: 0.85,
    powderLoad: 0.6, magneticMethod: 'wand' as const, seed: 0,
  };
  return p;
}

interface TrainingRecordLike { id: string; examId?: string }
