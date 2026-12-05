// 客体库页面：按材质分类浏览 20 个测试客体，程序化表面纹理缩略图，可一键带入显现流程
import { SUBSTRATES, MATERIAL_INFO, CASES, POWDER_MAP, FILTER_MAP } from '../../core/catalog';
import type { MaterialKind, Substrate } from '../../core/types';
import { buildSubstrateTexture } from '../../core/substrate';
import { h, badge, toast } from '../dom';
import type { PageModule, AppContext } from '../app';

function substrateThumb(sub: Substrate, order: number): HTMLCanvasElement {
  const canvas = h('canvas', { width: 512, height: 512 }) as HTMLCanvasElement;
  // 异步分帧绘制，避免 20 张程序化纹理同步生成阻塞首屏卡片插入
  setTimeout(() => {
    const tex = buildSubstrateTexture(sub);
    canvas.getContext('2d')!.putImageData(new ImageData(tex.rgba, 512, 512), 0, 0);
  }, 30 + order * 26);
  return canvas;
}

function materialBadge(m: MaterialKind): HTMLElement {
  const map: Record<MaterialKind, string> = { glass: 'glass', plastic: 'plastic', paper: 'paper', metal: 'metal' };
  const label = { glass: '玻璃', plastic: '塑料', paper: '纸张', metal: '金属' }[m];
  return badge(label, map[m]);
}

export const objectsPage: PageModule = {
  mount(root: HTMLElement, ctx: AppContext): void {
    let filter: MaterialKind | 'all' = 'all';
    let keyword = '';

    const head = h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, h('span', { class: 'h-ico' }, '🧊'), '客体库'),
        h('p', { class: 'desc' }, '20 个按玻璃 / 塑料 / 纸张 / 金属录建的测试客体，表面纹理、粗糙度、反射率、孔隙率与粘粉倾向均为确定性参数化建模。选择客体后自动配对案例指纹并进入显现工位。'),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn primary', onClick: () => ctx.navigate('/develop') }, '前往显现工位 →'),
      ),
    );

    const filterBar = h('div', { class: 'card tight', style: { marginBottom: 16 } },
      h('div', { class: 'row between' },
        h('div', { class: 'chips', id: 'mat-chips' },
          ...(['all', 'glass', 'plastic', 'paper', 'metal'] as const).map((m) =>
            h('button', {
              class: `chip ${m === 'all' ? 'active' : ''}`,
              onClick: (e: Event) => {
                filter = m;
                (e.currentTarget as HTMLElement).closest('.chips')!.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
                (e.currentTarget as HTMLElement).classList.add('active');
                renderGrid();
              },
            }, m === 'all' ? '全部材质 (20)' : `${MATERIAL_INFO[m].label} (5)`),
          ),
        ),
        h('input', {
          type: 'search', placeholder: '搜索客体名称 / 备注…', style: { maxWidth: 240 },
          onInput: (e: Event) => { keyword = (e.target as HTMLInputElement).value.trim(); renderGrid(); },
        }),
      ),
    );

    const gridHost = h('div', null);

    function renderGrid() {
      gridHost.replaceChildren();
      const list = SUBSTRATES.filter((s) =>
        (filter === 'all' || s.material === filter) &&
        (!keyword || (s.name + s.note + s.materialLabel).includes(keyword)),
      );
      const grid = h('div', { class: 'lib-grid' });
      list.forEach((s, i) => {
        const recPowder = POWDER_MAP[s.recommended.powderId];
        const recFilter = FILTER_MAP[s.recommended.filterId];
        const caseOf = CASES.find((c) => c.object.id === s.id) ?? CASES[0];
        const card = h('div', {
          class: 'lib-card',
          onClick: () => {
            ctx.selectCase(caseOf.caseId);
            ctx.log('客体库', '选用客体', `${s.name}（${s.materialLabel}）`);
            toast(`已选用「${s.name}」并配对 ${caseOf.fingerprint.name}`, 'ok');
            ctx.navigate('/develop');
          },
        },
          h('div', { class: 'lib-thumb' },
            substrateThumb(s, i),
            h('span', { class: 'thumb-tag' }, materialBadge(s.material)),
          ),
          h('div', { class: 'lib-body' },
            h('div', { class: 'lib-name' }, s.name),
            h('div', { class: 'lib-meta' },
              badge(`粗糙度 ${s.roughness.toFixed(2)}`, 'gray'),
              badge(`反射 ${s.reflectivity.toFixed(2)}`, 'gray'),
              s.porosity > 0.2 ? badge(`孔隙 ${s.porosity.toFixed(2)}`, 'warn') : null,
            ),
            h('p', { class: 'small muted', style: { display: '-webkit-box', WebkitLineClamp: '2', WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, s.note),
            h('div', { class: 'lib-meta' },
              badge(`推荐 ${recPowder.name}`, s.recommended.powderId.startsWith('fluoro') ? 'uv' : 'blue'),
              badge(s.recommended.lightMode === 'uv' ? `紫外·${recFilter.name}` : s.recommended.lightMode === 'coaxial' ? '同轴光' : '斜光', 'cyan'),
            ),
            h('div', { class: 'lib-foot' },
              h('button', {
                class: 'btn sm primary',
                onClick: (e: Event) => {
                  e.stopPropagation();
                  ctx.selectCase(caseOf.caseId);
                  ctx.log('客体库', '选用客体', `${s.name}`);
                  ctx.navigate('/develop');
                },
              }, '用于实训 →'),
            ),
          ),
        );
        grid.appendChild(card);
      });
      if (list.length === 0) {
        gridHost.appendChild(h('div', { class: 'empty' }, h('div', { class: 'e-ico' }, '🔍'), h('h3', null, '没有匹配的客体'), h('p', null, '换个关键词或材质筛选试试。')));
      }
      gridHost.appendChild(grid);

      // 材质教学要点
      if (filter !== 'all') {
        const info = MATERIAL_INFO[filter];
        gridHost.appendChild(h('div', { class: 'card mt-16' },
          h('div', { class: 'card-title' }, h('span', { class: 'ico' }, '📚'), `${info.label}客体显现要点`),
          h('p', { class: 'mt-8', style: { color: 'var(--ink-2)' } }, info.desc),
          h('p', { class: 'mt-8', style: { color: 'var(--primary-dark)', fontWeight: 700 } }, `粉种与光法建议：${info.powderAdvice}`),
        ));
      }
    }

    root.append(head, filterBar, gridHost);
    renderGrid();
    ctx.log('客体库', '浏览客体库', `共 ${SUBSTRATES.length} 个客体`);
  },
};
