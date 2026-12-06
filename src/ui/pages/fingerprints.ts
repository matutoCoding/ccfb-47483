// 指纹库页：20 枚由纹线生成器确定性生成的指纹，可调节遗留时间并持久化。
import { h, clear, badge, modal, sliderRow, toast } from '../dom';
import type { PageModule } from '../../main';
import { FINGERPRINTS, PATTERN_LABEL, deriveAgeState } from '../../core/catalog';
import type { FingerprintDef } from '../../core/catalog';
import { getRidgeGeometry, paintRidgeToCanvas, buildFingerprintField } from '../../core/fingerprint';
import { session } from '../../core/session';

const PATTERNS = [
  { id: 'all', label: '全部' },
  { id: 'loop', label: '箕型' },
  { id: 'whorl', label: '斗型' },
  { id: 'arch', label: '弓型' },
  { id: 'tented', label: '帐形弓' },
  { id: 'composite', label: '复合' },
] as const;

function fingerprintCanvas(fp: FingerprintDef, size = 240, minutiae = false): HTMLCanvasElement {
  const c = h('canvas', { style: { width: '100%', height: '100%' } }) as HTMLCanvasElement;
  const geo = getRidgeGeometry(fp);
  paintRidgeToCanvas(c, geo, { dark: true, showMinutiae: minutiae ? geo.minutiae : undefined });
  c.style.width = '100%';
  c.style.height = '100%';
  void size;
  return c;
}

function openDetail(fp: FingerprintDef): void {
  let currentAge = session.getFpDef(fp.id).ageHours;
  const detailCanvas = h('canvas', { class: 'detail-img', style: { aspectRatio: '1' } }) as HTMLCanvasElement;
  const minToggle = h('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;

  function paint(): void {
    const def = session.getFpDef(fp.id);
    const field = buildFingerprintField(def);
    paintRidgeToCanvas(detailCanvas, field, { dark: true, showMinutiae: minToggle.checked ? field.minutiae : undefined });
  }
  paint();

  const ageSlider = sliderRow('遗留时间', {
    min: 0, max: 336, step: 1, value: currentAge, unit: ' h',
    format: (v) => `${v} h（${v < 24 ? `${v} 小时` : `${(v / 24).toFixed(v % 24 === 0 ? 0 : 1)} 天`}）`,
    onChange: (v) => {
      currentAge = v;
      void session.setFingerprintAge(fp.id, v).then(() => {
        const st = deriveAgeState(v, fp.seed);
        resLabel.textContent = `残留物强度 ${Math.round(st.residueStrength * 100)}% · 纹线破损 ${Math.round(st.damage * 100)}%`;
        paint();
      });
    },
  });
  const resLabel = h('p', { class: 'panel-hint', text: '' });
  const st0 = deriveAgeState(currentAge, fp.seed);
  resLabel.textContent = `残留物强度 ${Math.round(st0.residueStrength * 100)}% · 纹线破损 ${Math.round(st0.damage * 100)}%`;

  minToggle.addEventListener('change', paint);

  const m = modal({
    title: fp.name,
    width: 860,
    content: h('div', {},
      h('div', { class: 'two-col-modal' },
        h('div', {},
          detailCanvas,
          h('label', { class: 'flex gap-8 align-center mt-10', style: { cursor: 'pointer', fontSize: '13px', color: 'var(--fg-muted)' } },
            minToggle, '叠加特征点（红=终点，蓝=分叉，共 18 个）'),
        ),
        h('div', {},
          h('dl', { class: 'kv-grid' },
            h('dt', { text: '纹线形态' }), h('dd', {}, badge(PATTERN_LABEL[fp.pattern], 'cyan')),
            h('dt', { text: '生成种子' }), h('dd', { class: 'mono', text: String(fp.seed) }),
            h('dt', { text: '纹线密度' }), h('dd', { text: `${fp.ridgeDensity.toFixed(2)}` }),
            h('dt', { text: '纹线粗细' }), h('dd', { text: `${fp.ridgeWidth.toFixed(2)}` }),
            h('dt', { text: '开口方向' }), h('dd', { text: fp.pattern === 'loop' ? (fp.openingSide === -1 ? '朝左' : '朝右') : '—' }),
          ),
          h('p', { class: 'panel-hint mt-10', style: { fontSize: '13px' }, text: fp.note }),
          h('div', { class: 'mt-16' }, ageSlider.el, resLabel),
          h('p', { class: 'panel-hint', text: '调整遗留时间会改变残留物衰减与纹线破损，参数保存在本机 IndexedDB；纹线几何由种子固定，永不改变。' }),
        ),
      ),
    ),
    footer: [
      h('button', { class: 'btn btn-ghost', on: { click: () => m.close() }, text: '关闭' }),
      h('button', {
        class: 'btn btn-primary', on: {
          click: () => {
            session.setFingerprintId(fp.id);
            m.close();
            location.hash = '#/develop';
            toast(`已选用指纹：${fp.name}`, 'success');
          },
        }, text: '🔏 用此指纹去显现',
      }),
    ],
  });
}

export const fingerprintsPage: PageModule = {
  mount(root) {
    let pattern: string = 'all';
    const grid = h('div', { class: 'grid-cards' });

    function renderGrid(): void {
      clear(grid);
      const list = pattern === 'all' ? FINGERPRINTS : FINGERPRINTS.filter((f) => f.pattern === pattern);
      for (const fp of list) {
        const c = fingerprintCanvas(fp);
        const curAge = session.getFpDef(fp.id).ageHours;
        const card = h('article', { class: 'lib-card', on: { click: () => openDetail(fp) } },
          h('div', { class: 'lib-thumb', style: { aspectRatio: '1' } },
            c,
            h('span', { class: 'thumb-tag' }, badge(PATTERN_LABEL[fp.pattern], 'cyan')),
            h('span', { class: 'thumb-seed mono', text: `seed ${fp.seed}` }),
          ),
          h('div', { class: 'lib-body' },
            h('h3', { class: 'lib-name', text: fp.name }),
            h('div', { class: 'flex between align-center' },
              h('span', { class: 'mono', text: `遗留 ${curAge}h` }),
              h('span', { class: 'mono', text: `F-${String(FINGERPRINTS.indexOf(fp) + 1).padStart(2, '0')}` }),
            ),
            h('div', { class: 'lib-foot' },
              h('span', { class: 'lib-desc', style: { minHeight: 'auto', webkitLineClamp: '1' }, text: fp.note }),
              h('button', {
                class: 'btn btn-sm btn-cyan',
                on: {
                  click: (e) => {
                    e.stopPropagation();
                    session.setFingerprintId(fp.id);
                    location.hash = '#/develop';
                    toast(`已选用：${fp.name}`, 'success');
                  },
                }, text: '选用',
              }),
            ),
          ),
        );
        grid.append(card);
      }
    }

    const chips = h('div', { class: 'chip-row' },
      ...PATTERNS.map((p) => h('button', {
        class: `chip ${pattern === p.id ? 'active' : ''}`,
        text: p.id === 'all' ? `全部 ${FINGERPRINTS.length}` : `${p.label} ${FINGERPRINTS.filter((f) => f.pattern === p.id).length}`,
        on: {
          click: () => {
            pattern = p.id;
            chips.querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('active', PATTERNS[i].id === pattern));
            renderGrid();
          },
        },
      })),
    );

    root.append(
      h('div', { class: 'page-head' },
        h('div', {},
          h('h1', {}, '🔏 指纹库'),
          h('p', { class: 'sub', text: '20 枚内置指纹全部由纹线生成器按形态参数（箕/斗/弓/帐弓/复合）与固定种子程序化生成，含 18 个确定性特征点。同一枚指纹在任何时间、任何机器上生成的纹线完全一致；遗留时间可调节残留物衰减与破损。' }),
        ),
      ),
      h('div', { class: 'panel', style: { marginBottom: '18px' } }, chips),
      grid,
    );
    renderGrid();
  },
};
