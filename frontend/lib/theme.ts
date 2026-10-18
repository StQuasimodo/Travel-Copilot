/**
 * 主题模式管理（Light / Dark / System）。
 *
 * 为什么不用 next-themes：需求只有三态切换 + 持久化 + 跟随系统，
 * 自己实现约 60 行；引入一个依赖来省这 60 行不划算（AGENTS.md §3.10）。
 *
 * 关键设计：**主题落在 <html data-theme> 上**，而不是在 body 上挂类。
 * 因为 CSS 变量定义在 :root / [data-theme="dark"]，挂在 html 才能让
 * 整棵树的变量一起切换；同时服务端渲染的初始 HTML 里也方便写。
 */

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

/** localStorage 键名。防止与其它应用冲突，带项目前缀。 */
const STORAGE_KEY = 'travel-copilot-theme';

/** 系统是否偏好深色。SSR 环境下返回 false（服务端不知道用户偏好）。 */
export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** 读取用户手动选择的模式；没有选择过则返回 'system'。 */
export function readStoredMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // 隐私模式或禁用存储时读取会抛错，静默回退到跟随系统
  }
  return 'system';
}

/** 把模式解析成实际生效的主题。 */
export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return mode;
}

/**
 * 把主题写到 <html> 上。
 *
 * 切换瞬间给 html 加一个 .theme-switching 类，禁用所有过渡 ——
 * 否则页面上每一处颜色都会各自播放一遍过渡动画，产生拖影和闪烁。
 * 下一帧移除该类，让后续交互恢复正常的过渡。
 */
export function applyTheme(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  root.classList.add('theme-switching');
  root.setAttribute('data-theme', resolved);

  // 用两帧确保浏览器已经应用了新颜色，再恢复过渡
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      root.classList.remove('theme-switching');
    });
  });
}

/** 保存用户选择并立即应用。 */
export function setThemeMode(mode: ThemeMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // 存储不可用时仍然应用主题，只是下次打开不会记住
  }
  applyTheme(resolveTheme(mode));
  /*
   * 通知同页面内的订阅者（例如地图需要切换底图样式）。
   * localStorage 的 storage 事件只在**其它标签页**触发，
   * 当前页面内的写入不会收到，所以必须自己派发。
   */
  window.dispatchEvent(new Event('themechange'));
}

/**
 * 首屏防闪烁脚本（以字符串形式注入 <head>）。
 *
 * 为什么必须是内联同步脚本：如果等 React hydrate 后再设置主题，
 * 用户会先看到一帧默认浅色（或深色）再跳变，即"闪白/闪黑"。
 * 这段脚本在解析 HTML 时同步执行，早于首次绘制。
 */
export const THEME_INIT_SCRIPT = `(function(){try{var m=localStorage.getItem('${STORAGE_KEY}');if(m!=='light'&&m!=='dark'&&m!=='system'){m='system'}var d=m==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches):(m==='dark');document.documentElement.setAttribute('data-theme',d?'dark':'light')}catch(e){document.documentElement.setAttribute('data-theme','light')}})();`;
