/**
 * feature-context: a collapsible "上下文" inspector next to the chat title
 * (Codex /context). Data comes from the contextPressure / contextBreakdown /
 * permissions / usage projections, collected via `ctx.onEvent` into a small
 * package-local store.
 */
import { useSyncExternalStore } from 'react';
import type { DshDesktopPlugin, FeatureContext } from '@dsh-desktop/plugin-core';
import type { ContextInfo, UsageStats } from '@dsh-desktop/protocol';

interface SessionState {
  info: ContextInfo;
  usage: UsageStats;
}

// ── package-local store ──────────────────────────────────────────────────────

let open = false;
const bySession = new Map<string, SessionState>();
const listeners = new Set<() => void>();
// Monotonic version — the ONLY thing getSnapshot returns. listeners.size is
// not a valid snapshot (it never changes when open/state changes), which made
// the panel invisible until an unrelated App re-render.
let version = 0;
const notify = (): void => {
  version += 1;
  for (const listener of [...listeners]) listener();
};

/** Last manual-compaction outcome, surfaced in the dropdown (D2). */
let lastCompaction: { at: number; text: string } | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function getSnapshot(): number {
  return version;
}

function mergeState(sessionId: string, patch: Partial<SessionState>): void {
  const prev = bySession.get(sessionId) ?? { info: { sessionId }, usage: {} };
  const next = {
    info: { ...prev.info, ...(patch.info ?? {}), sessionId },
    usage: { ...prev.usage, ...(patch.usage ?? {}) },
  };
  bySession.set(sessionId, next);
  notify();
}

function ingest(ctx: FeatureContext): void {
  ctx.onEvent((envelope) => {
    const event = envelope.payload;
    if (event.type === 'context.updated') {
      mergeState(event.sessionId, { info: event.info });
    } else if (event.type === 'usage.updated') {
      mergeState(event.sessionId, { usage: event.usage });
    }
  });
}

// ── helpers ──────────────────────────────────────────────────────────────────

function fmtTokens(n: number | undefined): string {
  if (n === undefined) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/**
 * Execute `/compact` through the host command registry (never sent to the
 * model). Compaction events render progress notices; the RPC result is the
 * settled outcome, remembered for the dropdown (D2).
 */
async function runCompact(ctx: FeatureContext): Promise<void> {
  const sessionId = ctx.getState().selectedSessionId;
  if (!sessionId) return;
  const view = await ctx.ipc.call('session:command', { sessionId, line: '/compact' });
  if (!view.matched) {
    ctx.notify(sessionId, '未知命令：/compact（宿主未注册压缩命令）');
    return;
  }
  // The outcome renders as a command card in the conversation
  // (command/run + command/done events) — only remember the summary here.
  const result = view.result;
  if (result && result.kind === 'success' && result.text) {
    lastCompaction = { at: Date.now(), text: result.text };
    notify();
  }
}

// ── panel (header-actions slot) ──────────────────────────────────────────────

function ContextPanel({ ctx }: { ctx: FeatureContext }) {
  useSyncExternalStore(subscribe, getSnapshot);
  const sessionId = ctx.getState().selectedSessionId;
  const state = sessionId ? bySession.get(sessionId) : undefined;

  return (
    <>
      <button
        className={open ? 'header-toggle active' : 'header-toggle'}
        onClick={() => {
          open = !open;
          notify();
        }}
        title="上下文（/context）"
      >
        上下文<span className="chevron">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="context-dropdown" onClick={(event) => event.stopPropagation()}>
          {!state ? (
            <p className="muted context-empty">上下文数据加载中…</p>
          ) : (
            <div className="context-body">
              {state.usage.turns !== undefined && (
                <div className="context-row">
                  <span className="context-label">进度</span>
                  <span className="context-value">
                    {state.usage.turns} 轮 · {state.usage.steps} 步
                  </span>
                </div>
              )}
              {state.info.pressure?.contextWindow ? (
                <div className="context-row">
                  <span className="context-label">上下文压力</span>
                  <span className="context-value">
                    {fmtTokens(state.info.pressure.pressureTokens)} /{' '}
                    {fmtTokens(state.info.pressure.contextWindow)}
                  </span>
                  <div className="pressure-track">
                    <div
                      className="pressure-fill"
                      style={{
                        width: `${Math.min(
                          100,
                          ((state.info.pressure.pressureTokens ?? 0) /
                            state.info.pressure.contextWindow) *
                            100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              ) : null}
              {state.info.breakdown && (
                <div className="context-row">
                  <span className="context-label">构成</span>
                  <span className="context-value">
                    system {fmtTokens(state.info.breakdown.systemTokens)} · tools{' '}
                    {fmtTokens(state.info.breakdown.toolsTokens)} · messages{' '}
                    {fmtTokens(state.info.breakdown.messageTokens)}
                  </span>
                </div>
              )}
              {state.info.permissions?.currentValue !== undefined && (
                <div className="context-row">
                  <span className="context-label">权限</span>
                  <span className="context-value">{state.info.permissions.currentValue}</span>
                </div>
              )}
              {state.usage.uncachedInputTokens !== undefined && (
                <div className="context-row">
                  <span className="context-label">Token</span>
                  <span className="context-value">
                    输入 {fmtTokens((state.usage.uncachedInputTokens ?? 0) + (state.usage.cacheReadTokens ?? 0))} ·
                    输出 {fmtTokens(state.usage.outputTokens ?? 0)}
                  </span>
                </div>
              )}
              <div className="context-footer">
                {lastCompaction && (
                  <span className="context-last-compact" title={lastCompaction.text}>
                    上次压缩：{lastCompaction.text}
                  </span>
                )}
                <button
                  className="context-compact-btn"
                  disabled={!sessionId}
                  onClick={() => void runCompact(ctx).catch((error) => console.error(error))}
                >
                  立即压缩（/compact）
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

// ── the plugin ───────────────────────────────────────────────────────────────

export const contextPlugin: DshDesktopPlugin = {
  id: 'context',
  version: '0.1.0',
  contributes: {
    commands: [
      {
        id: 'context.toggle',
        title: '查看上下文（/context）',
        keywords: 'context 上下文 压力 权限',
        run: () => {
          open = !open;
          notify();
        },
      },
      {
        id: 'context.compact',
        title: '压缩上下文（/compact）',
        keywords: 'compact 压缩 上下文 总结',
        run: (runCtx) => runCompact(runCtx),
      },
    ],
    panels: [{ id: 'context', slot: 'header-actions', Component: ContextPanel }],
  },
  activate(ctx) {
    ingest(ctx);
  },
};
