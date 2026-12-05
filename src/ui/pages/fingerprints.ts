// 指纹库页面：20 枚按纹线生成的指纹（6 种纹型 + 遗留时间），确定性纹线缩略图
import { FINGERPRINTS, CASES } from '../../core/catalog';
import type { Fingerprint, PatternClass } from '../../core/types';
import { drawRidgeToCanvas } from '../../core/fingerprint';
import { h, badge, toast } from '../dom';
import type { PageModule, AppContext } from '../app';

const PATTERN_LABEL: Record<PatternClass, string> = {
  arch: '弓型纹',
  tented_arch: '帐弓',
  left_loop: '左箕',
  right_loop: '右箕',
  whorl: '同心斗',
  spiral: '螺旋斗',
};

function fpThumb(fp: Fingerprint, order: number): HTMLCanvasElement {
  const canvas = h('canvas', { width: 512, height: 512 }) as HTMLCanvasElement;
  // 分帧绘制纹线，避免 20 枚纹线同步光栅化阻塞卡片插入
  setTimeout(() => {
    drawRidgeToCanvas(canvas, fp, { background: '#f2eee2', ridgeColor: '#1d2129' });
  }, 30 + order * 26);
  return canvas;
}

function ageKind(age: number): string {
  if (age <= 2) return 'ok';
  if (age <= 168) return 'blue';
  if (age <= 720) return 'warn';
  return 'bad';
}

export const fingerprintsPage: PageModule = {
  mount(root: HTMLElement, ctx: AppContext): void {
    let pattern: PatternClass | 'all' = 'all';
    let keyword = '';

    const head = h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, h('span', { class: 'h-ico' }, '🔬'), '指纹库'),
        h('p', { class: 'desc' }, '20 枚按纹型（弓/帐弓/左箕/右箕/同心斗/螺旋斗）程序化生成的纹线，每枚有独立种子与纹线间距，并可设定遗留时间（0.5 小时～120 天）。同一指纹的原始纹线永久确定，老化只影响残留场。'),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn primary', onClick: () => ctx.navigate('/develop') }, '前往显现工位 →'),
      ),
    );

    const patterns: (PatternClass | 'all')[] = ['all', 'arch', 'tented_arch', 'left_loop', 'right_loop', 'whorl', 'spiral'];
    const filterBar = h('div', { class: 'card tight', style: { marginBottom: 16 } },
      h('div', { class: 'row between' },
        h('div', { class: 'chips' },
          ...patterns.map((p) => h('button', {
            class: `chip ${p === 'all' ? 'active' : ''}`,
            onClick: (e: Event) => {
              pattern = p;
              (e.currentTarget as HTMLElement).closest('.chips')!.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
              (e.currentTarget as HTMLElement).classList.add('active');
              renderGrid();
            },
          }, p === 'all' ? '全部纹型 (20)' : PATTERN_LABEL[p])),
        ),
        h('input', {
          type: 'search', placeholder: '搜索指纹编号 / 备注…', style: { maxWidth: 240 },
          onInput: (e: Event) => { keyword = (e.target as HTMLInputElement).value.trim(); renderGrid(); },
        }),
      ),
    );

    const gridHost = h('div', null);

    function renderGrid() {
      gridHost.replaceChildren();
      const list = FINGERPRINTS.filter((f) =>
        (pattern === 'all' || f.pattern === pattern) &&
        (!keyword || (f.name + f.note + f.patternLabel).includes(keyword)),
      );
      const grid = h('div', { class: 'lib-grid' });
      list.forEach((fp, i) => {
        const caseOf = CASES.find((c) => c.fingerprint.id === fp.id) ?? CASES[0];
        const card = h('div', {
          class: 'lib-card',
          onClick: () => {
            ctx.selectCase(caseOf.caseId);
            ctx.log('指纹库', '选用指纹', `${fp.name} / ${fp.ageLabel}`);
            toast(`已选用「${fp.name}」，配对客体「${caseOf.object.name}」`, 'ok');
            ctx.navigate('/develop');
          },
        },
          h('div', { class: 'lib-thumb' },
            fpThumb(fp, i),
            h('span', { class: 'thumb-tag' }, badge(fp.patternLabel, 'blue')),
            h('span', { class: 'thumb-age' }, fp.ageLabel),
          ),
          h('div', { class: 'lib-body' },
            h('div', { class: 'lib-name' }, fp.name),
            h('div', { class: 'lib-meta' },
              badge(`种子 ${fp.seed}`, 'gray'),
              badge(`纹距 ${fp.spacing.toFixed(1)}px`, 'gray'),
              badge(fp.ageHours <= 2 ? '新鲜' : fp.ageHours <= 720 ? '中期遗留' : '高龄遗留', ageKind(fp.ageHours)),
            ),
            h('p', { class: 'small muted', style: { display: '-webkit-box', WebkitLineClamp: '2', WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, fp.note),
            h('div', { class: 'lib-foot' },
              h('button', {
                class: 'btn sm primary',
                onClick: (e: Event) => {
                  e.stopPropagation();
                  ctx.selectCase(caseOf.caseId);
                  ctx.navigate('/develop');
                },
              }, '用于实训 →'),
            ),
          ),
        );
        grid.appendChild(card);
      });
      if (list.length === 0) {
        gridHost.appendChild(h('div', { class: 'empty' }, h('div', { class: 'e-ico' }, '🔍'), h('h3', null, '没有匹配的指纹'), h('p', null, '换个纹型或关键词试试。')));
      }
      gridHost.appendChild(grid);
      gridHost.appendChild(h('div', { class: 'card mt-16' },
        h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '🧮'), '可复现性说明'),
        h('p', { class: 'mt-8', style: { color: 'var(--ink-2)', lineHeight: 1.8 } },
          '每枚指纹的纹线由其 seed 经确定性 PRNG 生成，刷新页面或在任意工位重复运行，原始纹线逐像素一致；显现阶段的刷痕与粉末附着再由「全部显现参数的规范哈希」作为种子，因此',
          h('strong', null, '同组参数必定得到同一张显现图与同一个清晰度评分'),
          '。遗留时间通过残留保留强度、斑状缺失与扩散半径影响可附着粉末量，是评分差异的主要来源之一。'),
      ));
    }

    root.append(head, filterBar, gridHost);
    renderGrid();
    ctx.log('指纹库', '浏览指纹库', `共 ${FINGERPRINTS.length} 枚指纹`);
  },
};
