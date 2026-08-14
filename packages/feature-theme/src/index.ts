/**
 * feature-theme: mode (system/light/dark) + accent color, applied to the
 * document as `data-theme` / `--accent` CSS variables.
 */
import type { DshDesktopPlugin, FeatureContext } from '@dsh-desktop/plugin-core';

export type ThemeMode = 'system' | 'light' | 'dark';

const MODE_KEY = 'theme.mode';
const ACCENT_KEY = 'theme.accent';

function resolveMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return mode;
}

export function applyTheme(ctx: FeatureContext): void {
  const mode = ctx.getSetting<ThemeMode>(MODE_KEY);
  const accent = ctx.getSetting<string>(ACCENT_KEY);
  document.documentElement.dataset.theme = resolveMode(mode);
  if (accent) {
    document.documentElement.style.setProperty('--accent', accent);
  }
}

export const themePlugin: DshDesktopPlugin = {
  id: 'theme',
  version: '0.1.0',
  contributes: {
    commands: [
      {
        id: 'theme.toggle',
        title: '切换主题（明/暗）',
        keywords: 'theme 主题 深色 浅色',
        run(ctx) {
          const current = ctx.getSetting<ThemeMode>(MODE_KEY);
          const next: ThemeMode =
            current === 'dark' ? 'light' : current === 'light' ? 'dark' : 'dark';
          void ctx.setSetting(MODE_KEY, next);
        },
      },
      {
        id: 'theme.set-light',
        title: '主题：浅色',
        keywords: 'light 浅色',
        run(ctx) {
          void ctx.setSetting(MODE_KEY, 'light' as ThemeMode);
        },
      },
      {
        id: 'theme.set-dark',
        title: '主题：深色',
        keywords: 'dark 深色',
        run(ctx) {
          void ctx.setSetting(MODE_KEY, 'dark' as ThemeMode);
        },
      },
    ],
    settings: [
      {
        key: MODE_KEY,
        label: '主题模式',
        kind: 'select',
        options: [
          { value: 'system', label: '跟随系统' },
          { value: 'light', label: '浅色' },
          { value: 'dark', label: '深色' },
        ],
        default: 'system',
      },
      {
        key: ACCENT_KEY,
        label: '强调色',
        kind: 'select',
        options: [
          { value: '#6c7cff', label: '靛蓝' },
          { value: '#4fc3f7', label: '天蓝' },
          { value: '#81c784', label: '翠绿' },
          { value: '#ffb74d', label: '琥珀' },
          { value: '#f06292', label: '粉红' },
        ],
        default: '#6c7cff',
      },
    ],
  },
  activate(ctx) {
    applyTheme(ctx);
    // Re-apply when any setting changes (e.g. from the settings page).
    ctx.onSettingChange((key) => {
      if (key === MODE_KEY || key === ACCENT_KEY) applyTheme(ctx);
    });
    // Follow system scheme changes when in 'system' mode.
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (ctx.getSetting<ThemeMode>(MODE_KEY) === 'system') applyTheme(ctx);
    });
  },
};
