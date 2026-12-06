// 极简 DOM 构建与通用 UI 组件（无框架）。

export type Child = Node | string | false | null | undefined;

type Props = {
  class?: string;
  className?: string;
  id?: string;
  style?: Partial<CSSStyleDeclaration> | string;
  text?: string;
  html?: string;
  attrs?: Record<string, string | number | boolean | undefined>;
  on?: Record<string, EventListenerOrEventListenerObject>;
  dataset?: Record<string, string>;
  [key: string]: unknown;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Props = {}, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.className) el.className = props.className;
  if (props.id) el.id = props.id;
  if (props.text !== undefined) el.textContent = props.text;
  if (props.html !== undefined) el.innerHTML = props.html;
  if (props.style) {
    if (typeof props.style === 'string') el.setAttribute('style', props.style);
    else Object.assign(el.style, props.style);
  }
  if (props.attrs) {
    for (const [k, v] of Object.entries(props.attrs)) {
      if (v !== undefined && v !== false) el.setAttribute(k, String(v));
    }
  }
  if (props.dataset) Object.assign(el.dataset, props.dataset);
  if (props.on) {
    for (const [ev, fn] of Object.entries(props.on)) el.addEventListener(ev, fn);
  }
  // 其余以 onXxx 形式传入的事件
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on') && typeof v === 'function' && k !== 'on') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    }
  }
  for (const child of children) {
    if (child === false || child === null || child === undefined) continue;
    el.append(child instanceof Node ? child : document.createTextNode(child));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

let toastContainer: HTMLDivElement | null = null;
export function toast(message: string, type: 'info' | 'success' | 'error' = 'info', ms = 2600): void {
  if (!toastContainer) {
    toastContainer = h('div', { class: 'toast-container' });
    document.body.append(toastContainer);
  }
  const t = h('div', { class: `toast toast-${type}`, text: message });
  toastContainer.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

export interface ModalHandle {
  close: () => void;
  body: HTMLElement;
}

export function modal(opts: {
  title: string;
  content?: Child | HTMLElement;
  footer?: Child | HTMLElement[];
  width?: number;
  onClose?: () => void;
}): ModalHandle {
  const overlay = h('div', { class: 'modal-overlay', on: { click: (e) => { if (e.target === overlay) close(); } } });
  const body = h('div', { class: 'modal-body' });
  if (opts.content) body.append(opts.content instanceof Node ? opts.content : document.createTextNode(opts.content));
  const close = () => {
    overlay.classList.remove('show');
    setTimeout(() => overlay.remove(), 180);
    opts.onClose?.();
  };
  const dialog = h('div', {
    class: 'modal-dialog',
    style: { maxWidth: `${opts.width ?? 720}px` },
  },
    h('div', { class: 'modal-head' },
      h('h3', { text: opts.title }),
      h('button', {
        class: 'icon-btn', attrs: { 'aria-label': '关闭' },
        on: { click: close }, html: '✕',
      }),
    ),
    body,
    opts.footer ? h('div', { class: 'modal-foot' }, ...(Array.isArray(opts.footer) ? opts.footer : [opts.footer])) : null,
  );
  overlay.append(dialog);
  document.body.append(overlay);
  requestAnimationFrame(() => overlay.classList.add('show'));
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } };
  document.addEventListener('keydown', onKey);
  return { close, body };
}

export function confirmDialog(message: string, title = '确认操作'): Promise<boolean> {
  return new Promise((resolve) => {
    const m = modal({
      title,
      width: 440,
      content: h('p', { class: 'confirm-text', text: message }),
      footer: [
        h('button', { class: 'btn btn-ghost', on: { click: () => { m.close(); resolve(false); } }, text: '取消' }),
        h('button', {
          class: 'btn btn-danger', on: {
            click: () => { m.close(); resolve(true); },
          }, text: '确认',
        }),
      ],
    });
  });
}

/** 带数值显示的滑块行 */
export interface SliderRow {
  el: HTMLElement;
  input: HTMLInputElement;
  valueLabel: HTMLElement;
  set: (v: number) => void;
}

export function sliderRow(label: string, opts: {
  min: number; max: number; step: number; value: number;
  unit?: string; format?: (v: number) => string;
  onChange?: (v: number) => void;
  disabled?: boolean;
  accent?: string;
}): SliderRow {
  const valueLabel = h('span', { class: 'slider-value' });
  const fmt = opts.format ?? ((v: number) => `${v}${opts.unit ?? ''}`);
  valueLabel.textContent = fmt(opts.value);
  const input = h('input', {
    attrs: { type: 'range', min: opts.min, max: opts.max, step: opts.step, value: opts.value, ...(opts.disabled ? { disabled: true } : {}) },
    style: { accentColor: opts.accent ?? 'var(--accent)' },
    on: {
      input: () => {
        const v = Number(input.value);
        valueLabel.textContent = fmt(v);
        opts.onChange?.(v);
      },
    },
  }) as HTMLInputElement;
  const el = h('label', { class: `slider-row${opts.disabled ? ' is-disabled' : ''}` },
    h('span', { class: 'slider-label', text: label }),
    valueLabel,
    input,
  );
  return {
    el, input, valueLabel,
    set: (v: number) => { input.value = String(v); valueLabel.textContent = fmt(v); },
  };
}

export function selectRow<T extends string>(label: string, options: Array<{ value: T; label: string }>, value: T, onChange: (v: T) => void): HTMLElement {
  const sel = h('select', {
    class: 'select',
    on: { change: () => onChange((sel as HTMLSelectElement).value as T) },
  }) as HTMLSelectElement;
  for (const o of options) {
    const opt = h('option', { attrs: { value: o.value }, text: o.label });
    if (o.value === value) opt.setAttribute('selected', '');
    sel.append(opt);
  }
  return h('label', { class: 'select-row' }, h('span', { class: 'slider-label', text: label }), sel);
}

export function badge(text: string, cls = ''): HTMLElement {
  return h('span', { class: `badge ${cls}`, text });
}

export function metricBar(label: string, value: number, color = 'var(--accent)'): HTMLElement {
  const bar = h('div', { class: 'metric-fill', style: { width: `${Math.max(0, Math.min(100, value))}%`, background: color } });
  return h('div', { class: 'metric-bar' },
    h('div', { class: 'metric-head' }, h('span', { text: label }), h('span', { class: 'metric-num', text: `${Math.round(value)}` })),
    h('div', { class: 'metric-track' }, bar),
  );
}

export function scoreColor(score: number): string {
  if (score >= 85) return 'var(--good)';
  if (score >= 70) return 'var(--accent)';
  if (score >= 55) return 'var(--warn)';
  return 'var(--bad)';
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob(['﻿' + text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
