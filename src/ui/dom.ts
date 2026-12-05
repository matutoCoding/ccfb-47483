// 轻量 DOM 构建工具（无框架）：h('div.cls', {onClick}, children...)
export type Child = Node | string | number | null | undefined | false;
export type Props = Record<string, unknown> & {
  class?: string;
  className?: string;
  html?: string;
  ref?: (el: HTMLElement) => void;
  on?: Record<string, EventListener>;
};

const SVG_TAGS = new Set(['svg', 'circle', 'ellipse', 'path', 'rect', 'line', 'polygon', 'polyline', 'g', 'defs', 'use', 'text', 'tspan']);

export function h(tag: string, props?: Props | null, ...children: Child[]): any {
  const isSvg = SVG_TAGS.has(tag);
  const el: any = isSvg
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || key === 'ref') continue;
      if (key === 'class' || key === 'className') {
        el.setAttribute('class', String(value));
      } else if (key === 'html') {
        el.innerHTML = String(value);
      } else if (key === 'on' && typeof value === 'object') {
        for (const [evt, fn] of Object.entries(value as Record<string, EventListener>)) {
          el.addEventListener(evt, fn);
        }
      } else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (key === 'style' && typeof value === 'object') {
        Object.assign(el.style, value as Record<string, string>);
      } else if (key === 'dataset' && typeof value === 'object') {
        Object.assign(el.dataset, value);
      } else if (value === true) {
        el.setAttribute(key, '');
      } else if (value === false) {
        // 跳过布尔 false
      } else {
        el.setAttribute(key, String(value));
      }
    }
    if (props.ref) props.ref(el);
  }
  appendChildren(el as HTMLElement, children);
  return el;
}

export function appendChildren(el: HTMLElement, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

/** 清空容器 */
export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

/** 批量替换内容 */
export function renderInto(el: HTMLElement, node: Node): void {
  clear(el);
  el.appendChild(node);
}

// --------------------------------------------------------------- Toast
let toastStack: HTMLDivElement | null = null;
export function toast(message: string, kind: 'info' | 'ok' | 'err' | 'warn' = 'info', ms = 3200): void {
  if (!toastStack) {
    const stack = h('div', { class: 'toast-stack' }) as HTMLDivElement;
    toastStack = stack;
    document.body.appendChild(stack);
  }
  const icon = kind === 'ok' ? '✅' : kind === 'err' ? '❌' : kind === 'warn' ? '⚠️' : 'ℹ️';
  // 最多同时保留 4 条，避免快速连续提示堆满屏幕
  while (toastStack!.children.length >= 4) {
    toastStack!.firstElementChild?.remove();
  }
  const t = h('div', { class: `toast ${kind}` }, h('span', null, icon), h('span', null, message));
  toastStack!.appendChild(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 320);
  }, ms);
}

// --------------------------------------------------------------- 评分环
export function scoreRing(score: number, grade: string, size = 118): HTMLElement {
  const r = 50;
  const circ = 2 * Math.PI * r;
  const color = score >= 88 ? '#16a34a' : score >= 75 ? '#0284c7' : score >= 60 ? '#d97706' : score >= 45 ? '#ea580c' : '#dc2626';
  const ring = h('div', { class: 'grade-ring', style: { width: `${size}px`, height: `${size}px` } },
    h('svg', { width: size, height: size, viewBox: '0 0 120 120' },
      h('circle', { class: 'ring-bg', cx: 60, cy: 60, r, fill: 'none', 'stroke-width': 11 }),
      h('circle', {
        class: 'ring-fg', cx: 60, cy: 60, r, fill: 'none', 'stroke-width': 11,
        stroke: color, 'stroke-dasharray': circ,
        'stroke-dashoffset': circ * (1 - Math.max(0, Math.min(100, score)) / 100),
      }),
    ),
    h('div', { class: 'ring-center' },
      h('div', null,
        h('div', { class: 'ring-score', style: { color } }, String(score)),
        h('div', { class: 'ring-grade', style: { color } }, `等级 ${grade}`),
      ),
    ),
  );
  return ring;
}

/** 指标条 */
export function metricBar(label: string, value: number, suffix = '', opts: { invert?: boolean } = {}): HTMLElement {
  const cls = value >= 80 ? 'good' : value >= 55 ? 'mid' : 'low';
  return h('div', { class: 'metric' },
    h('div', { class: 'metric-head' },
      h('span', null, label),
      h('span', { class: 'm-val' }, `${Math.round(value)}${suffix}`),
    ),
    h('div', { class: `meter ${opts.invert ? '' : cls}` }, h('i', { style: { width: `${Math.max(2, Math.min(100, value))}%` } })),
  );
}

/** 徽章 */
export function badge(text: string, kind = 'gray'): HTMLElement {
  return h('span', { class: `badge ${kind}` }, text);
}

/** 简易确认对话框（返回 Promise<boolean>） */
export function confirmDialog(title: string, message: string, confirmText = '确认', danger = true): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = h('div', {
      style: {
        position: 'fixed', inset: 0, background: 'rgba(10,18,32,.5)', zIndex: 300,
        display: 'grid', placeItems: 'center', padding: '20px', backdropFilter: 'blur(2px)',
      },
      onClick: (e: Event) => { if (e.target === overlay) { close(); resolve(false); } },
    });
    const close = () => overlay.remove();
    const box = h('div', { class: 'card', style: { maxWidth: 420, width: '100%' } },
      h('h3', { style: { fontSize: 16, marginBottom: 8 } }, title),
      h('p', { class: 'muted', style: { fontSize: 13.5, marginBottom: 18 } }, message),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
        h('button', { class: 'btn', onClick: () => { close(); resolve(false); } }, '取消'),
        h('button', {
          class: `btn ${danger ? 'danger' : 'primary'}`,
          onClick: () => { close(); resolve(true); },
        }, confirmText),
      ),
    );
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  });
}

/** 把 dataURL 载入为 img 元素 */
export function imgFromDataUrl(url: string, cls = ''): HTMLImageElement {
  return h('img', { src: url, class: cls, alt: '拍摄照片' }) as HTMLImageElement;
}

export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
