/**
 * feature-plan-mode: a client-side plan-mode flag. The shell reads the
 * `app.planMode` setting to adjust the composer; this plugin owns the toggle
 * command, keybinding, and a status-bar badge.
 */
import type { DshDesktopPlugin, FeatureContext, StatusItem } from '@dsh-desktop/plugin-core';

export const PLAN_MODE_KEY = 'app.planMode';

export function isPlanMode(ctx: FeatureContext): boolean {
  return ctx.getSetting<boolean>(PLAN_MODE_KEY) === true;
}

const planBadge: StatusItem = {
  id: 'plan-mode',
  order: 10,
  render(ctx) {
    if (!isPlanMode(ctx)) return null;
    return <span className="plan-badge">计划模式</span>;
  },
};

export const planModePlugin: DshDesktopPlugin = {
  id: 'plan-mode',
  version: '0.1.0',
  contributes: {
    commands: [
      {
        id: 'plan.toggle',
        title: '切换计划模式',
        keywords: 'plan 计划模式',
        run(ctx) {
          void ctx.setSetting(PLAN_MODE_KEY, !isPlanMode(ctx));
        },
      },
    ],
    keybindings: [{ commandId: 'plan.toggle', accelerator: 'CmdOrCtrl+Shift+P' }],
    settings: [
      { key: PLAN_MODE_KEY, label: '计划模式', kind: 'toggle', default: false },
    ],
    statusItems: [planBadge],
  },
  activate() {
    // stateless — reads the shared setting.
  },
};
