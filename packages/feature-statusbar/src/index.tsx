/**
 * feature-statusbar: renders a bottom status bar from shell state.
 * Items are individual contributions so other features can append status
 * entries (e.g. usage) later.
 */
import type { DshDesktopPlugin, FeatureContext, StatusItem } from '@dsh-desktop/plugin-core';

const CONNECTION_LABEL: Record<string, string> = {
  ready: '● 已连接',
  connecting: '◐ 连接中',
  disconnected: '○ 未连接',
};

function ConnectionItem({ ctx }: { ctx: FeatureContext }) {
  return (
    <span className="status-item status-conn">
      {CONNECTION_LABEL[ctx.getState().connectionState] ?? ctx.getState().connectionState}
    </span>
  );
}

function SessionItem({ ctx }: { ctx: FeatureContext }) {
  const state = ctx.getState();
  return (
    <span className="status-item status-session" title={state.selectedSessionId}>
      {state.selectedSessionId ? `会话 ${state.selectedSessionId.slice(0, 8)}` : '未选会话'}
    </span>
  );
}

function ModelItem({ ctx }: { ctx: FeatureContext }) {
  const state = ctx.getState();
  if (!state.currentModel) return null;
  return (
    <span className="status-item status-model">
      {state.currentModel.provider} / {state.currentModel.model}
    </span>
  );
}

function CountItem({ ctx }: { ctx: FeatureContext }) {
  return <span className="status-item status-count">{ctx.getState().sessionCount} 会话</span>;
}

export function StatusBar({ ctx, items }: { ctx: FeatureContext; items: StatusItem[] }) {
  return (
    <footer className="statusbar">
      {items.map((item) => (
        <div key={item.id} className="statusbar-slot">
          {item.render(ctx)}
        </div>
      ))}
    </footer>
  );
}

export const statusbarPlugin: DshDesktopPlugin = {
  id: 'statusbar',
  version: '0.1.0',
  contributes: {
    statusItems: [
      { id: 'conn', order: 0, render: (ctx) => <ConnectionItem ctx={ctx} /> },
      { id: 'session', order: 1, render: (ctx) => <SessionItem ctx={ctx} /> },
      { id: 'model', order: 2, render: (ctx) => <ModelItem ctx={ctx} /> },
      { id: 'count', order: 3, render: (ctx) => <CountItem ctx={ctx} /> },
    ],
  },
  activate() {
    // Rendered by the shell's status bar slot.
  },
};
