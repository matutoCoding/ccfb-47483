// 应用级会话状态 + 哈希路由 + 页面挂载生命周期
import { CASES, CASE_MAP } from '../core/catalog';
import type { DevelopParams, LightParams, PipelineResult } from '../core/types';
import { referenceDevParams, referenceLightParams } from '../core/pipeline';
import { addLog, kvGet, kvSet } from '../core/db';
import { formatAge } from '../core/fingerprint';
import { toast } from './dom';

export interface Capture {
  caseId: string;
  objectId: string;
  fingerprintId: string;
  ageHours: number;
  ageLabel: string;
  devParams: DevelopParams;
  lightParams: LightParams;
  pipeline: PipelineResult;
  createdAt: number;
}

export interface AppState {
  trainee: string;
  caseId: string;
  /** 遗留时间覆盖（小时）；undefined 表示使用指纹库自带年龄 */
  ageHours?: number;
  devParams: DevelopParams;
  lightParams: LightParams;
  capture: Capture | null;
}

type PageCleanup = () => void;
export interface PageModule {
  mount(root: HTMLElement, ctx: AppContext): PageCleanup | void;
}

export interface AppContext {
  state: AppState;
  navigate(path: string): void;
  toast: typeof toast;
  log(category: string, action: string, detail?: string): Promise<void>;
  setTrainee(name: string): void;
  /** 切换当前案例并把参数重置为该案例的参考配置 */
  selectCase(caseId: string, opts?: { resetParams?: boolean }): void;
  /** 用当前 state 中的参数生成一次拍摄并写入 capture */
  commitCapture(pipeline: PipelineResult): Capture;
  refreshTopbar(): void;
}

function initialState(): AppState {
  const c = CASES[0];
  return {
    trainee: '',
    caseId: c.caseId,
    devParams: referenceDevParams(c),
    lightParams: referenceLightParams(c),
    capture: null,
  };
}

export function createApp(): AppContext & { start(): void } {
  const state = initialState();
  let topbarTraineeEl: HTMLElement | null = null;
  let currentCleanup: PageCleanup | null = null;
  const pageRoot = document.getElementById('page')!;

  const ctx: AppContext = {
    state,
    navigate(path: string) {
      if (location.hash !== `#${path}`) location.hash = path;
      else renderRoute();
    },
    toast,
    async log(category, action, detail) {
      await addLog(category, action, detail);
    },
    setTrainee(name: string) {
      state.trainee = name;
      kvSet('traineeName', name);
      renderTopbarTrainee();
    },
    selectCase(caseId, opts = {}) {
      const c = CASE_MAP[caseId];
      if (!c) return;
      state.caseId = caseId;
      state.ageHours = undefined;
      if (opts.resetParams !== false) {
        state.devParams = referenceDevParams(c);
        state.lightParams = referenceLightParams(c);
      }
      state.capture = null;
    },
    commitCapture(pipeline: PipelineResult): Capture {
      const c = CASE_MAP[state.caseId];
      const ageHours = state.ageHours ?? c.fingerprint.ageHours;
      const ageLabel = state.ageHours !== undefined ? formatAge(ageHours) : c.fingerprint.ageLabel;
      const cap: Capture = {
        caseId: state.caseId,
        objectId: c.object.id,
        fingerprintId: c.fingerprint.id,
        ageHours,
        ageLabel,
        devParams: { ...state.devParams },
        lightParams: { ...state.lightParams },
        pipeline,
        createdAt: Date.now(),
      };
      state.capture = cap;
      return cap;
    },
    refreshTopbar() {
      renderTopbarTrainee();
    },
  };

  function renderTopbarTrainee() {
    if (!topbarTraineeEl) return;
    topbarTraineeEl.textContent = state.trainee ? `👮 ${state.trainee}` : '👮 未署名学员';
  }

  function renderRoute() {
    if (currentCleanup) {
      try { currentCleanup(); } catch { /* ignore */ }
      currentCleanup = null;
    }
    const hash = location.hash.replace(/^#/, '') || '/objects';
    const path = hash.split('?')[0];
    const route = ROUTES[path] ?? ROUTES['/objects'];
    // 更新导航高亮
    document.querySelectorAll<HTMLElement>('.nav-tab[data-route]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.route === path || (path === '/' && btn.dataset.route === '/objects'));
    });
    pageRoot.classList.remove('page-enter');
    pageRoot.replaceChildren();
    void pageRoot.offsetWidth; // 重启动画
    pageRoot.classList.add('page-enter');
    const cleanup = route.mount(pageRoot, ctx);
    currentCleanup = typeof cleanup === 'function' ? cleanup : null;
    window.scrollTo({ top: 0 });
  }

  async function start() {
    const name = await kvGet<string>('traineeName', '');
    state.trainee = name;
    topbarTraineeEl = document.getElementById('trainee-chip');
    renderTopbarTrainee();
    window.addEventListener('hashchange', renderRoute);
    if (!location.hash) location.hash = '/objects';
    renderRoute();
    addLog('系统', '启动仿真系统', `加载 ${CASES.length} 组测试案例`);
  }

  return { ...ctx, start };
}

// 路由表在页面模块注册（避免循环依赖，由 main 注入）
export const ROUTES: Record<string, PageModule> = {};

export function registerRoute(path: string, mod: PageModule): void {
  ROUTES[path] = mod;
}
