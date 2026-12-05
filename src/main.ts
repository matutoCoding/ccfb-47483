// 应用入口：构建顶栏外壳、注册路由、启动哈希路由与基线榜单预热
import './styles.css';
import { h } from './ui/dom';
import { createApp, registerRoute } from './ui/app';
import { objectsPage } from './ui/pages/objects';
import { fingerprintsPage } from './ui/pages/fingerprints';
import { developPage } from './ui/pages/develop';
import { lightPage } from './ui/pages/lighting';
import { comparePage } from './ui/pages/compare';
import { examPage } from './ui/pages/exam';
import { recordsPage } from './ui/pages/records';

registerRoute('/objects', objectsPage);
registerRoute('/fingerprints', fingerprintsPage);
registerRoute('/develop', developPage);
registerRoute('/light', lightPage);
registerRoute('/compare', comparePage);
registerRoute('/exam', examPage);
registerRoute('/records', recordsPage);
registerRoute('/', objectsPage);

const NAV_ITEMS: { route: string; label: string; ico: string }[] = [
  { route: '/objects', label: '客体库', ico: '🧊' },
  { route: '/fingerprints', label: '指纹库', ico: '🔬' },
  { route: '/develop', label: '显现', ico: '🧹' },
  { route: '/light', label: '打光拍照', ico: '💡' },
  { route: '/compare', label: '比对', ico: '🧐' },
  { route: '/exam', label: '考核', ico: '🎯' },
  { route: '/records', label: '记录榜单', ico: '🗃️' },
];

function fingerprintMark(): SVGSVGElement {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', '#eaf6ff');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  const paths = [
    'M12 3c-3.9 0-7 2.6-7 6.2 0 1.2.2 2.3.6 3.3',
    'M12 3c3.9 0 7 2.6 7 6.2 0 4.6-1.6 7.6-2.6 10.6',
    'M8.2 5.4C6.7 6.6 6 8.3 6 10.2c0 3.4 1.2 5.6 2 8.2',
    'M15.8 5.4c1.5 1.2 2.2 2.9 2.2 4.8 0 3.6-1.4 6-2.4 8.6',
    'M12 6.5c-2.4 0-4 1.7-4 4 0 3 1 5 1.7 7.2',
    'M12 6.5c2.4 0 4 1.7 4 4 0 3-1 5-1.7 7.2',
    'M12 10c-1 0-1.8.8-1.8 1.9 0 1.8.7 3.2 1.2 4.8',
  ];
  for (const d of paths) {
    const p = document.createElementNS(svgNS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function buildShell(): void {
  const app = document.getElementById('app')!;
  const brandMark = h('div', { class: 'brand-mark' }, fingerprintMark());
  const brand = h('div', { class: 'brand' },
    brandMark,
    h('div', null,
      h('div', { class: 'brand-title' }, '潜在指纹显现 · 多波段打光仿真'),
      h('div', { class: 'brand-sub' }, 'Latent Fingerprint Lab · TS + WebGL2'),
    ),
  );

  const nav = h('nav', { class: 'nav', id: 'nav' },
    ...NAV_ITEMS.map((item) => h('button', {
      class: 'nav-tab',
      'data-route': item.route,
      onClick: () => {
        const target = item.route;
        if (location.hash === `#${target}`) {
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } else {
          location.hash = target;
        }
      },
    }, h('span', { class: 'nav-ico' }, item.ico), item.label)),
  );

  const traineeChip = h('span', { class: 'trainee-chip', id: 'trainee-chip' },
    h('span', { class: 'dot' }), '👮 未署名学员');

  const topbar = h('header', { class: 'topbar' }, brand, nav, h('div', { class: 'topbar-right' }, traineeChip));
  const page = h('main', { id: 'page', class: 'page' });
  app.append(topbar, page);
}

buildShell();
const app = createApp();
app.start();
// 考核基线榜单在进入考核页/记录榜单时惰性生成，避免首屏主线程竞争。
