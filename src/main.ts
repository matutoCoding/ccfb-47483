// 应用入口：顶栏框架 + 哈希路由 + 页面挂载。
import './styles.css';
import { h } from './ui/dom';
import { session } from './core/session';
import { specimensPage } from './ui/pages/specimens';
import { fingerprintsPage } from './ui/pages/fingerprints';
import { developPage } from './ui/pages/develop';
import { lightingPage } from './ui/pages/lighting';
import { comparePage } from './ui/pages/compare';
import { examPage } from './ui/pages/exam';
import { recordsPage } from './ui/pages/records';
import { selftestPage } from './ui/pages/selftest';
import { debugPage } from './ui/pages/debug';

export interface PageModule {
  mount: (root: HTMLElement, query: URLSearchParams) => void | (() => void) | Promise<void | (() => void)>;
}

const NAV = [
  { route: '/specimens', label: '客体库', ico: '🧫' },
  { route: '/fingerprints', label: '指纹库', ico: '🔏' },
  { route: '/develop', label: '显现', ico: '🖌️' },
  { route: '/lighting', label: '打光拍照', ico: '📷' },
  { route: '/compare', label: '比对', ico: '⚖️' },
  { route: '/exam', label: '考核', ico: '🏆' },
  { route: '/records', label: '训练记录', ico: '📋' },
];

const ROUTES: Record<string, PageModule> = {
  '/specimens': specimensPage,
  '/fingerprints': fingerprintsPage,
  '/develop': developPage,
  '/lighting': lightingPage,
  '/compare': comparePage,
  '/exam': examPage,
  '/records': recordsPage,
  '/selftest': selftestPage,
  '/debug': debugPage,
};

function fingerprintSvg(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', '#e8b34b');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  for (const d of [
    'M16 4c-6 0-10 4.6-10 10.5V19',
    'M16 8c-3.8 0-6.5 3-6.5 7v3.2c0 2.2-.6 3.8-1.6 5.3',
    'M16 12c-1.6 0-2.8 1.3-2.8 3v5.5c0 3.4-1 5.6-2.6 7.5',
    'M16 12c1.6 0 2.8 1.3 2.8 3v4.2c0 4.6 1.2 7.4 3.4 9.6',
    'M16 4c6 0 10 4.6 10 10.5v4.8c0 3-.7 5.4-2 7.4',
    'M19.5 8.6c2.6 1.7 4.2 4.5 4.2 7.9v3.4',
  ]) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

let currentCleanup: (() => void) | undefined;
let routeToken = 0;

function renderRoute(): void {
  const token = ++routeToken;
  const raw = window.location.hash.replace(/^#/, '') || '/develop';
  const [pathPart, queryPart] = raw.split('?');
  const path = pathPart || '/develop';
  const query = new URLSearchParams(queryPart ?? '');

  if (path === '/' || path === '') {
    window.location.hash = '#/develop';
    return;
  }

  currentCleanup?.();
  currentCleanup = undefined;

  const host = document.getElementById('page-host')!;
  host.replaceChildren();

  document.querySelectorAll<HTMLAnchorElement>('.nav a[data-route]').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === path);
  });

  const page = ROUTES[path] ?? developPage;
  const root = h('main', { class: 'page' });
  host.append(root);
  try {
    const ret = page.mount(root, query);
    if (ret && typeof (ret as Promise<unknown>).then === 'function') {
      (ret as Promise<void | (() => void)>).then((cleanup) => {
        if (token === routeToken) currentCleanup = cleanup ?? undefined;
      }).catch((e) => console.error('[page async mount error]', e));
    } else {
      currentCleanup = (ret as (() => void) | undefined) ?? undefined;
    }
  } catch (e) {
    console.error('[page mount error]', e);
    root.append(h('div', { class: 'empty-state' },
      h('span', { class: 'es-ico', text: '⚠️' }),
      h('h3', { text: '页面渲染出错' }),
      h('p', { text: String((e as Error)?.message ?? e) }),
    ));
  }
  window.scrollTo(0, 0);
}

function bootstrap(): void {
  const app = document.getElementById('app')!;
  app.replaceChildren();

  const traineeInput = h('input', {
    attrs: { type: 'text', maxlength: 12, placeholder: '学员姓名' },
    on: {
      change: (e) => { void session.setTrainee((e.target as HTMLInputElement).value); },
    },
  }) as HTMLInputElement;

  const nav = h('nav', { class: 'nav', attrs: { 'aria-label': '主导航' } },
    ...NAV.map((n) => h('a', {
      attrs: { href: `#${n.route}` },
      dataset: { route: n.route },
    }, h('span', { class: 'nav-ico', text: n.ico }), n.label)),
  );

  const topbar = h('header', { class: 'topbar' },
    h('a', { class: 'brand', attrs: { href: '#/develop' } },
      h('span', { class: 'brand-mark' }, fingerprintSvg()),
      h('span', { class: 'brand-text' },
        h('b', { text: '潜痕 · 指纹显现仿真' }),
        h('small', { text: 'LATENT PRINT LAB · TS + WEBGL2' }),
      ),
    ),
    nav,
    h('div', { class: 'topbar-right' },
      h('div', { class: 'trainee-input' }, h('label', { text: '学员' }), traineeInput),
      h('a', { class: 'selftest-link', attrs: { href: '#/selftest' }, text: '自检' }),
    ),
  );
  app.append(topbar);
  app.append(h('div', { id: 'page-host' }));

  window.addEventListener('hashchange', renderRoute);
  renderRoute();

  void session.init().then(() => {
    if (session.trainee !== '学员') traineeInput.value = session.trainee;
  });
}

bootstrap();
