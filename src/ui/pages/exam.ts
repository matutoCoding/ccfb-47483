// 考核页：按难度分层从 20 组案例出题（5/8/10 题），学员独立配置粉光参数并逐题评分；
// 交卷后写入 IndexedDB 考核榜并给出排名（含内置基线学员）。
import { CASE_MAP } from '../../core/catalog';
import type { CaseGroup } from '../../core/catalog';
import type { DevelopParams, LightParams, ExamAnswer, ExamAttempt, PipelineResult } from '../../core/types';
import { generateExamQuestionCases, runPipeline, referencePipeline } from '../../core/pipeline';
import { addExamAttempt, getAllExamAttempts } from '../../core/db';
import { ensureBaselineExams } from '../../core/baseline';
import { drawRidgeToCanvas } from '../../core/fingerprint';
import { buildSubstrateTexture } from '../../core/substrate';
import { h, toast, scoreRing, metricBar, badge } from '../dom';
import { devPanel, lightPanel, type PanelHandle } from '../controls';
import type { PageModule, AppContext } from '../app';

interface QState {
  c: CaseGroup;
  dev: DevelopParams;
  light: LightParams;
  result: PipelineResult | null;
  submitted: boolean;
  answer: ExamAnswer | null;
}

function genericDev(c: CaseGroup): DevelopParams {
  return {
    objectId: c.object.id, fingerprintId: c.fingerprint.id,
    powderId: 'black', applicator: 'brush', strokes: 12, pressure: 0.45, brushAngle: 55, technique: 'sweep',
  };
}
function genericLight(): LightParams {
  return { mode: 'oblique', wavelength: 5500, angle: 60, azimuth: 30, filterId: 'none', intensity: 1 };
}

function objectThumb(c: CaseGroup): HTMLCanvasElement {
  const cv = h('canvas', { width: 256, height: 256, class: 'thumb-mini', style: { width: 64, height: 64, borderRadius: 10 } }) as HTMLCanvasElement;
  const tex = buildSubstrateTexture(c.object);
  const big = document.createElement('canvas');
  big.width = 512; big.height = 512;
  big.getContext('2d')!.putImageData(new ImageData(tex.rgba, 512, 512), 0, 0);
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(big, 0, 0, 256, 256);
  return cv;
}

function fpThumb(c: CaseGroup): HTMLCanvasElement {
  const cv = h('canvas', { width: 256, height: 256, class: 'thumb-mini', style: { width: 64, height: 64, borderRadius: 10 } }) as HTMLCanvasElement;
  drawRidgeToCanvas(cv, c.fingerprint, { background: '#f2eee2', ridgeColor: '#1d2129' });
  return cv;
}

export const examPage: PageModule = {
  mount(root: HTMLElement, ctx: AppContext): void {
    let phase: 'setup' | 'taking' | 'done' = 'setup';
    let name = ctx.state.trainee || '';
    let qCount = 8;
    let questions: CaseGroup[] = [];
    let qs: QState[] = [];
    let idx = 0;
    let attemptId: string | null = null;

    const host = h('div', null);
    root.appendChild(host);

    // ------------------------------------------------------------  setup
    function renderSetup() {
      phase = 'setup';
      host.replaceChildren();
      const nameInput = h('input', { type: 'text', placeholder: '输入学员姓名（计入榜单）', value: name, style: { maxWidth: 320 } }) as HTMLInputElement;
      nameInput.addEventListener('input', () => { name = nameInput.value; });

      const countSeg = h('div', { class: 'seg', style: { maxWidth: 360 } },
        ...[5, 8, 10].map((n) => h('button', {
          class: qCount === n ? 'active' : '',
          onClick: (e: Event) => {
            qCount = n;
            countSeg.querySelectorAll('button').forEach((b: Element, i: number) => b.classList.toggle('active', [5, 8, 10][i] === n));
          },
        }, `${n} 题`)),
      );

      host.appendChild(h('div', { class: 'page-head' },
        h('div', null,
          h('h1', null, h('span', { class: 'h-ico' }, '🎯'), '技能考核'),
          h('p', { class: 'desc' }, '系统从 20 组「客体 × 指纹」案例中按难度分层随机出题。每题由你独立选择粉末、刷显手法与多波段打光参数，提交后按成片与原始纹线的还原程度实时评分；全部题目完成后按平均分进入排名榜（记录存于 IndexedDB）。'),
        ),
      ));

      host.appendChild(h('div', { class: 'grid cols-2' },
        h('div', { class: 'card' },
          h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '📝'), '考核设置'),
          h('div', { class: 'field mt-16' }, h('div', { class: 'field-label' }, '学员姓名'), nameInput),
          h('div', { class: 'field' }, h('div', { class: 'field-label' }, '题量'), countSeg),
          h('div', { class: 'card tight', style: { background: 'var(--panel-2)' } },
            h('div', { class: 'small', style: { lineHeight: 1.9, color: 'var(--ink-2)' } },
              '· 题目覆盖玻璃 / 塑料 / 纸张 / 金属与各纹型、不同遗留时间；', h('br'),
              '· 每题可反复调整参数后一次性提交，提交即评分并展示参考答案；', h('br'),
              '· 评分 = 纹线 Dice/还原率为主的清晰度 0–100，同参数结果可复现；', h('br'),
              '· 交卷成绩写入本地 IndexedDB 榜单，与内置基线学员同榜排名。'),
          ),
          h('button', {
            class: 'btn primary lg block mt-16',
            onClick: async () => {
              ctx.setTrainee(name.trim() || '匿名学员');
              name = ctx.state.trainee;
              await ensureBaselineExams();
              questions = generateExamQuestionCases((Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0, qCount);
              qs = questions.map((c) => ({ c, dev: genericDev(c), light: genericLight(), result: null, submitted: false, answer: null }));
              idx = 0;
              ctx.log('考核', '开始考核', `学员=${name} 题量=${qCount}  seed 出题`);
              renderQuestion();
            },
          }, '🚀 开始考核'),
        ),
        h('div', { class: 'card' },
          h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '🏆'), '榜单预览'),
          h('p', { class: 'small muted mt-8' }, '内置 6 名基线学员成绩（真实仿真评分），交卷后你的成绩将参与排名。'),
          h('div', { id: 'setup-rank', class: 'mt-12' }, h('div', { class: 'empty' }, h('div', { class: 'spinner dark' }), h('p', { class: 'mt-12' }, '加载榜单…'))),
          h('button', { class: 'btn mt-12', onClick: () => ctx.navigate('/records?tab=exam') }, '前往完整记录与榜单 →'),
        ),
      ));

      getAllExamAttempts().then((all) => {
        const host2 = host.querySelector('#setup-rank');
        if (!host2) return;
        const top = all.slice(0, 6);
        host2.replaceChildren(rankTable(top));
      });
    }

    // ------------------------------------------------------------  taking
    function renderQuestion() {
      phase = 'taking';
      host.replaceChildren();
      const q = qs[idx];
      const c = q.c;

      const dots = h('div', { class: 'exam-progress-bar' },
        ...qs.map((_, i) => h('div', {
          class: `seg-dot ${i < idx ? 'done' : i === idx ? 'current' : ''}`,
        })),
      );

      const caseHead = h('div', { class: 'card exam-question-card' },
        h('div', { class: 'row between' },
          h('div', null,
            h('div', { class: 'cp-id mono', style: { color: 'var(--primary)', fontWeight: 800 } }, `QUESTION ${idx + 1} / ${qs.length}　${c.caseId.toUpperCase()}`),
            h('h2', { style: { fontSize: 18, marginTop: 4 } }, c.title),
          ),
          h('span', { class: `badge ${c.difficulty === 1 ? 'ok' : c.difficulty === 2 ? 'warn' : 'bad'}` },
            `难度 ${{ 1: '★☆☆', 2: '★★☆', 3: '★★★' }[c.difficulty]}`),
        ),
        h('div', { class: 'row mt-12 gap-12' },
          objectThumb(c), fpThumb(c),
          h('div', { style: { flex: 1, minWidth: 220 } },
            h('div', { class: 'row gap-8', style: { flexWrap: 'wrap' } },
              h('span', { class: 'badge glass' }, c.object.materialLabel),
              h('span', { class: 'badge blue' }, c.fingerprint.patternLabel),
              h('span', { class: 'badge gray' }, c.fingerprint.ageLabel),
            ),
            h('p', { class: 'small muted mt-8', style: { lineHeight: 1.7 } }, c.scenario),
          ),
        ),
        dots,
      );

      const devHost = h('div', { class: 'card' });
      const lightHost = h('div', { class: 'card' });
      const feedbackHost = h('div', null);

      let devPanelHandle: PanelHandle<DevelopParams>;
      let lightPanelHandle: PanelHandle<LightParams>;
      const devPanelEl = devPanel(q.dev, (next) => { Object.assign(q.dev, next); });
      devPanelHandle = devPanelEl;
      devHost.appendChild(devPanelEl.el);
      const lightPanelEl = lightPanel(q.light, (next) => { Object.assign(q.light, next); });
      lightPanelHandle = lightPanelEl;
      lightHost.appendChild(lightPanelEl.el);

      const submitBtn = h('button', { class: 'btn primary lg block', id: 'submit-q' }, '✅ 提交本题并评分');
      const nextBtn = h('button', { class: 'btn cyan lg block hide', id: 'next-q' }, idx === qs.length - 1 ? '🏁 查看考核成绩' : '下一题 →');

      const actionCard = h('div', { class: 'card' },
        h('div', { class: 'col gap-10' }, submitBtn, nextBtn),
        h('p', { class: 'field-hint', style: { marginTop: 10 } }, '提示：先根据客体材质与底色、指纹遗留时间选择粉种，再调刷法与光法；可在提交前反复调整。'),
      );

      const controlsGrid = h('div', { class: 'grid cols-2' }, devHost, lightHost);
      host.append(caseHead, controlsGrid, h('div', { class: 'grid cols-2 mt-16' }, actionCard, feedbackHost));

      submitBtn.addEventListener('click', () => {
        submitBtn.disabled = true;
        submitBtn.textContent = '⏳ 评分中…';
        setTimeout(() => {
          try {
            const pipeline = runPipeline(c, { ...q.dev }, { ...q.light });
            q.result = pipeline;
            q.submitted = true;
            const ref = referencePipeline(c);
            q.answer = {
              caseId: c.caseId,
              objectId: c.object.id,
              fingerprintId: c.fingerprint.id,
              devParams: { ...q.dev },
              lightParams: { ...q.light },
              score: pipeline.score,
              photoUrl: pipeline.photo.dataUrl,
              referenceClarity: ref.score.clarity,
            };
            renderFeedback(feedbackHost, q, ref.score.clarity, () => {
              submitBtn.classList.add('hide');
              nextBtn.classList.remove('hide');
            });
            ctx.log('考核', '提交题目', `${c.caseId} 得分 ${pipeline.score.clarity} 参考 ${ref.score.clarity}`);
            toast(`第 ${idx + 1} 题：${pipeline.score.clarity} 分`, pipeline.score.clarity >= 75 ? 'ok' : 'warn');
          } catch (e) {
            toast(`评分失败：${(e as Error).message}`, 'err');
            submitBtn.disabled = false;
            submitBtn.textContent = '✅ 提交本题并评分';
          }
        }, 30);
      });

      nextBtn.addEventListener('click', () => {
        if (idx < qs.length - 1) { idx++; renderQuestion(); }
        else renderDone();
      });
    }

    function renderFeedback(hostEl: HTMLElement, q: QState, refClarity: number, onReady: () => void) {
      const s = q.result!.score;
      const good = s.clarity >= refClarity - 5;
      const fb = h('div', { class: `q-feedback ${s.clarity >= 75 ? 'good' : s.clarity >= 60 ? 'mid' : 'bad'}` },
        h('div', { class: 'result-hero' },
          scoreRing(s.clarity, s.grade, 96),
          h('div', { style: { flex: 1, minWidth: 180 } },
            metricBar('还原率', s.recovery),
            metricBar('Dice', s.dice),
            metricBar('精确率', s.precision),
            metricBar('对比度', s.contrast),
          ),
        ),
        h('div', { class: 'row mt-12 gap-12' },
          h('img', { src: q.result!.photo.dataUrl, class: 'thumb-mini', style: { width: 84, height: 84 } }),
          h('div', { style: { flex: 1 } },
            h('div', { class: 'row gap-8' },
              badge(`你的得分 ${s.clarity}`, s.clarity >= 75 ? 'ok' : s.clarity >= 60 ? 'warn' : 'bad'),
              badge(`参考最优 ${refClarity}`, 'blue'),
              badge(good ? '达到参考水平' : `距参考 ${refClarity - s.clarity > 0 ? refClarity - s.clarity : 0} 分`, good ? 'ok' : 'warn'),
            ),
            h('ul', { class: 'advice-list mt-8' }, ...s.advice.slice(0, 2).map((a) => h('li', null, h('span', { class: 'a-ico' }, '🔧'), h('span', null, a)))),
          ),
        ),
        h('details', { class: 'mt-12' },
          h('summary', { style: { cursor: 'pointer', fontWeight: 700, fontSize: 13 } }, '查看参考答案参数'),
          h('div', { class: 'small mono mt-8', style: { lineHeight: 1.8, color: 'var(--ink-2)' } },
            `粉种 ${q.c.object.recommended.powderId}｜光法 ${q.c.object.recommended.lightMode}｜波长 ${q.c.object.recommended.wavelength}nm｜角度 ${q.c.object.recommended.angle}°｜滤光 ${q.c.object.recommended.filterId}`, h('br'),
            '参考参数已按该案例材质/纹型/遗留时间标定，可回到显现与打光工位对照练习。'),
        ),
      );
      hostEl.replaceChildren(fb);
      onReady();
    }

    // ------------------------------------------------------------  done
    async function renderDone() {
      phase = 'done';
      host.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'empty' }, h('div', { class: 'spinner dark' }), h('p', { class: 'mt-12' }, '正在汇总成绩并写入榜单…'))));

      const answers = qs.map((q) => q.answer!).filter(Boolean);
      const total = Math.round(answers.reduce((s, a) => s + a.score.clarity, 0) / Math.max(1, answers.length));
      const best = Math.max(...answers.map((a) => a.score.clarity));
      const attempt: ExamAttempt = {
        id: `exam-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
        trainee: name.trim() || '匿名学员',
        createdAt: Date.now(),
        questionCaseIds: questions.map((c) => c.caseId),
        answers,
        total,
        best,
      };
      const saved = await addExamAttempt(attempt);
      attemptId = saved.id;
      ctx.log('考核', '交卷', `学员=${attempt.trainee} 总分=${total} 最佳=${best}`);

      const all = await getAllExamAttempts();
      const rank = all.findIndex((a) => a.id === attemptId) + 1;
      const grade = total >= 88 ? 'A' : total >= 75 ? 'B' : total >= 60 ? 'C' : total >= 45 ? 'D' : 'E';

      host.replaceChildren();
      const hero = h('div', { class: 'card exam-question-card' },
        h('div', { class: 'result-hero' },
          scoreRing(total, grade, 140),
          h('div', { style: { flex: 1, minWidth: 240 } },
            h('h2', { style: { fontSize: 20 } }, `考核完成，${attempt.trainee}`),
            h('p', { class: 'muted mt-8' }, `共 ${answers.length} 题｜最佳单题 ${best} 分｜当前榜单排名第 ${rank} / ${all.length} 名`),
            h('div', { class: 'row mt-12' },
              h('button', { class: 'btn primary', onClick: () => ctx.navigate('/records?tab=exam') }, '🏆 查看排名榜'),
              h('button', {
                class: 'btn',
                onClick: () => { renderSetup(); },
              }, '🔄 再考一次（重新出题）'),
            ),
          ),
        ),
      );

      const detailRows = answers.map((a, i) => {
        const c = CASE_MAP[a.caseId];
        return h('tr', null,
          h('td', { class: 'mono' }, `Q${i + 1}`),
          h('td', null, `${c.object.name} / ${c.fingerprint.patternLabel}`),
          h('td', { class: 'small muted' }, `${a.devParams.powderId} · ${a.lightParams.mode} · ${a.lightParams.wavelength >= 5500 ? '白光' : a.lightParams.wavelength + 'nm'}`),
          h('td', null, h('span', { class: `score-pill s${a.score.grade}` }, String(a.score.clarity))),
          h('td', { class: 'muted mono' }, String(a.referenceClarity)),
          h('td', null, h('img', { src: a.photoUrl || '', class: 'thumb-mini', style: a.photoUrl ? {} : { display: 'none' } })),
        );
      });
      const detailCard = h('div', { class: 'card mt-16' },
        h('div', { class: 'card-title', style: { marginBottom: 12 } }, '逐题成绩'),
        h('div', { class: 'table-wrap' },
          h('table', { class: 'data' },
            h('thead', null, h('tr', null, h('th', null, '题号'), h('th', null, '案例'), h('th', null, '你的配置'), h('th', null, '得分'), h('th', null, '参考分'), h('th', null, '成片'))),
            h('tbody', null, ...detailRows),
          ),
        ),
      );

      const rankCard = h('div', { class: 'card mt-16' },
        h('div', { class: 'card-title', style: { marginBottom: 12 } }, '综合排名榜'),
        rankTable(all.slice(0, 12), attemptId),
      );

      host.append(hero, detailCard, rankCard);
      toast(`考核成绩已保存：总分 ${total}，排名第 ${rank}`, 'ok', 5000);
    }

    function rankTable(all: ExamAttempt[], highlightId?: string): HTMLElement {
      const wrap = h('div', { class: 'table-wrap' });
      const rows = all.map((a, i) => {
        const nameCell = h('td', null,
          document.createTextNode(a.trainee),
          a.seed ? h('span', { class: 'badge gray', style: { marginLeft: 6 } }, '基线') : null,
          a.id === highlightId ? h('span', { style: { color: 'var(--primary)', fontWeight: 800, marginLeft: 6 } }, '← 你') : null,
        );
        return h('tr', { style: a.id === highlightId ? { background: 'var(--primary-soft)', fontWeight: 700 } : {} },
          h('td', null, h('span', { class: `rank-num ${i < 3 ? `r${i + 1}` : ''}` }, String(i + 1))),
          nameCell,
          h('td', { class: 'small muted' }, `${a.answers.length} 题`),
          h('td', null, h('span', { class: `score-pill s${a.total >= 88 ? 'A' : a.total >= 75 ? 'B' : a.total >= 60 ? 'C' : a.total >= 45 ? 'D' : 'E'}` }, String(a.total))),
          h('td', { class: 'muted mono small' }, new Date(a.createdAt).toLocaleDateString('zh-CN')),
        );
      });
      wrap.appendChild(h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, '排名'), h('th', null, '学员'), h('th', null, '题量'), h('th', null, '平均分'), h('th', null, '日期'))),
        h('tbody', null, ...rows),
      ));
      return wrap;
    }

    renderSetup();
    ensureBaselineExams();
  },
};
