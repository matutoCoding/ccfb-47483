// 客体库页：20 个测试客体（玻璃/塑料/纸张/金属 ×5），材质参数与粉末适配度。
import { h, clear, badge, modal, toast } from '../dom';
import type { PageModule } from '../../main';
import { SPECIMENS, MATERIAL_LABEL, CASES, POWDER_META } from '../../core/catalog';
import type { MaterialKind, Specimen, PowderKind } from '../../core/types';
import { session } from '../../core/session';
import { paintSpecimenSwatch } from '../canvas-helpers';

const MATERIALS: Array<{ id: MaterialKind | 'all'; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'glass', label: '玻璃' },
  { id: 'plastic', label: '塑料' },
  { id: 'paper', label: '纸张' },
  { id: 'metal', label: '金属' },
];

const POWDER_ORDER: PowderKind[] = ['black', 'magnetic', 'fluorescent'];
const POWDER_SHORT: Record<PowderKind, string> = { black: '黑', magnetic: '磁', fluorescent: '荧' };

function affinityMini(spec: Specimen): HTMLElement {
  return h('div', { class: 'affinity-mini' },
    ...POWDER_ORDER.map((p) => h('span', { class: 'am', dataset: { p }, title: `${POWDER_META[p].name}适配 ${Math.round(spec.powderAffinity[p] * 100)}%` },
      h('i', {}, h('b', { style: { width: `${Math.round(spec.powderAffinity[p] * 100)}%` } })),
      POWDER_SHORT[p],
    )),
  );
}

function openDetail(spec: Specimen): void {
  const swatch = h('canvas', { class: 'detail-img' }) as HTMLCanvasElement;
  paintSpecimenSwatch(swatch, spec);
  const linked = CASES.filter((c) => c.specimenId === spec.id);
  const m = modal({
    title: `${spec.name} · ${MATERIAL_LABEL[spec.material]}`,
    width: 820,
    content: h('div', {},
      h('div', { class: 'two-col-modal' },
        h('div', {},
          swatch,
          h('p', { class: 'panel-hint mt-10', text: spec.note }),
        ),
        h('div', {},
          h('dl', { class: 'kv-grid' },
            h('dt', { text: '材质类别' }), h('dd', {}, badge(MATERIAL_LABEL[spec.material], spec.material)),
            h('dt', { text: '表面粗糙度' }), h('dd', { text: `${Math.round(spec.roughness * 100)}%（越高越粗糙）` }),
            h('dt', { text: '镜面反射' }), h('dd', { text: `${Math.round(spec.specular * 100)}%` }),
            h('dt', { text: '微观纹理' }), h('dd', { text: `${Math.round(spec.texture * 100)}%` }),
            h('dt', { text: '背景荧光' }), h('dd', { text: `${Math.round(spec.backgroundFluorescence * 100)}%` }),
            h('dt', { text: '关联测试组' }), h('dd', { text: linked.map((c) => `T-${String(c.index).padStart(2, '0')}`).join('、') || '无' }),
          ),
          h('h4', { class: 'mt-16', text: '粉末适配度' }),
          ...POWDER_ORDER.map((p) => {
            const v = spec.powderAffinity[p];
            return h('div', { class: 'metric-bar mt-10' },
              h('div', { class: 'metric-head' },
                h('span', { text: `${POWDER_META[p].name}（${POWDER_META[p].short}）` }),
                h('span', { class: 'metric-num', text: `${Math.round(v * 100)}%` }),
              ),
              h('div', { class: 'metric-track' }, h('div', {
                class: 'metric-fill',
                style: { width: `${v * 100}%`, background: p === 'fluorescent' ? '#a3e635' : p === 'magnetic' ? '#b8c4d4' : '#8b98a8' },
              })),
            );
          }),
        ),
      ),
    ),
    footer: [
      h('button', { class: 'btn btn-ghost', on: { click: () => m.close() }, text: '关闭' }),
      h('button', {
        class: 'btn btn-primary', on: {
          click: () => {
            session.setSpecimenId(spec.id);
            session.logStep('select', `从客体库选用 ${spec.name}`);
            m.close();
            location.hash = '#/develop';
            toast(`已选用客体：${spec.name}`, 'success');
          },
        }, text: '🧪 用此客体去显现',
      }),
    ],
  });
}

export const specimensPage: PageModule = {
  mount(root) {
    let filter: MaterialKind | 'all' = 'all';

    const grid = h('div', { class: 'grid-cards' });

    function renderGrid(): void {
      clear(grid);
      const list = filter === 'all' ? SPECIMENS : SPECIMENS.filter((s) => s.material === filter);
      for (const spec of list) {
        const thumb = h('canvas') as HTMLCanvasElement;
        // 卡片挂载后绘制（canvas 已在文档中也可直接画）
        paintSpecimenSwatch(thumb, spec);
        const card = h('article', {
          class: 'lib-card',
          on: { click: () => openDetail(spec) },
        },
          h('div', { class: 'lib-thumb' },
            thumb,
            h('span', { class: 'thumb-tag' }, badge(MATERIAL_LABEL[spec.material], spec.material)),
            h('span', { class: 'thumb-seed mono', text: spec.id.replace('s-', '').toUpperCase() }),
          ),
          h('div', { class: 'lib-body' },
            h('h3', { class: 'lib-name', text: spec.name }),
            h('p', { class: 'lib-desc', text: spec.note }),
            h('div', { class: 'lib-foot' },
              affinityMini(spec),
              h('button', {
                class: 'btn btn-sm btn-cyan',
                on: {
                  click: (e) => {
                    e.stopPropagation();
                    session.setSpecimenId(spec.id);
                    location.hash = '#/develop';
                    toast(`已选用：${spec.name}`, 'success');
                  },
                },
                text: '选用',
              }),
            ),
          ),
        );
        grid.append(card);
      }
    }

    const chips = h('div', { class: 'chip-row' },
      ...MATERIALS.map((m) => h('button', {
        class: `chip ${m.id === filter ? 'active' : ''}`,
        dataset: { m: m.id },
        text: `${m.label} ${m.id === 'all' ? SPECIMENS.length : SPECIMENS.filter((s) => s.material === m.id).length}`,
        on: {
          click: () => {
            filter = m.id;
            chips.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('active', MATERIALS[i].id === filter));
            renderGrid();
          },
        },
      })),
    );

    root.append(
      h('div', { class: 'page-head' },
        h('div', {},
          h('h1', {}, '🧫 客体库'),
          h('p', { class: 'sub', text: '内置 20 个测试客体，覆盖玻璃、塑料、纸张、金属四类常见承痕客体。材质参数（粗糙度、反光、纹理、背景荧光、粉末适配度）直接驱动粉末附着与光照仿真。点击卡片查看材质档案。' }),
        ),
      ),
      h('div', { class: 'panel', style: { marginBottom: '18px' } }, chips),
      grid,
    );
    renderGrid();
  },
};
