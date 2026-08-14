/**
 * Downlink frame → `DesktopEvent` projection (M2: chat + approvals).
 * Frames that need correlation (approval respond) receive the frame's rpcId.
 *
 * `SessionEvent` is a `{ type, seq, time, data }` envelope — the domain fields
 * live under `data` (dsh-session/types).
 */
import type { HostFrame, MuxFrame } from '@deepseek-ai/dsh-host-apiproxy/api';
import type { SessionEvent } from '@deepseek-ai/dsh-session/types';
import type {
  AssistantMessage,
  ContentBlock,
  UserMessage,
} from '@deepseek-ai/dsh-llm/types';
import type { DesktopEvent, StepKey } from '@dsh-desktop/protocol';

export function mapHostFrame(frame: HostFrame): DesktopEvent[] {
  switch (frame.type) {
    case 'host/session-added':
      return [
        {
          type: 'session.created',
          session: {
            sessionId: frame.sessionId,
            updatedAt: Date.now(),
            blank: frame.blank,
            running: false,
          },
        },
      ];
    case 'host/session-removed':
      return [{ type: 'session.deleted', sessionId: frame.sessionId }];
    case 'host/session-status':
      return [
        {
          type: 'session.updated',
          session: {
            sessionId: frame.sessionId,
            updatedAt: Date.now(),
            blank: false,
            running: frame.running,
          },
        },
      ];
    case 'host/workspace-changed':
      return [{ type: 'workspace.changed', workspace: frame.workspace }];
    case 'host/workspace-removed':
      return [{ type: 'workspace.removed', workspaceId: frame.workspaceId }];
    case 'host/archived-sessions-changed':
      return [{ type: 'workspace.archived', archivedSessionIds: frame.archivedSessionIds }];
    default:
      // host/remote-event (via ctx.remote.$on, M4).
      return [];
  }
}

export function mapMuxFrame(frame: MuxFrame, rpcId: string): DesktopEvent[] {
  switch (frame.type) {
    case 'session/event':
      return mapSessionEvent(frame.sessionId, frame.event);
    case 'approval/requested':
      return [
        {
          type: 'approval.pending',
          sessionId: frame.sessionId,
          approvalId: frame.approvalId,
          toolName: frame.toolName,
          reason: frame.reason,
          rpcId,
        },
      ];
    case 'approval/resolved':
      return [
        {
          type: 'approval.resolved',
          sessionId: frame.sessionId,
          approvalId: frame.approvalId,
          outcome: frame.outcome,
        },
      ];
    case 'question/requested':
      return [
        {
          type: 'question.pending',
          sessionId: frame.sessionId,
          rpcId,
          questions: frame.questions,
        },
      ];
    case 'question/resolved':
      return [
        { type: 'question.resolved', sessionId: frame.sessionId, rpcId: frame.questionRpcId },
      ];
    case 'session/projection': {
      const base = [
        {
          type: 'projection.updated',
          sessionId: frame.sessionId,
          key: frame.key,
          value: frame.value,
          seq: frame.seq,
        },
      ] as DesktopEvent[];
      // Surface usage projections as typed events (official GUI shows these
      // under the composer).
      if (frame.key === 'sessionStats' || frame.key === 'tokenUsage') {
        const usage = normalizeUsage(frame.key, frame.value);
        if (usage) {
          base.push({ type: 'usage.updated', sessionId: frame.sessionId, usage });
        }
      }
      const contextPart = normalizeContext(frame.key, frame.value);
      if (contextPart) {
        base.push({
          type: 'context.updated',
          sessionId: frame.sessionId,
          info: { sessionId: frame.sessionId, ...contextPart },
        });
      }
      return base;
    }
    case 'session/jobs':
      return [{ type: 'session.jobs', sessionId: frame.sessionId, jobs: frame.jobs }];
    default:
      // M4+: question/requested, session/queue.
      return [];
  }
}

function mapSessionEvent(sessionId: string, event: SessionEvent): DesktopEvent[] {
  // Compaction events are plugin-merged into SessionEventMap (dsh-compaction)
  // — handled by raw type guard before the typed switch.
  const notice = mapCompactionNotice(sessionId, event);
  if (notice) return [{ type: 'session.notice', sessionId, text: notice }];
  // command/run + command/done are merged by dsh-commands' lifecycle logging
  // (not declared on SessionEventMap) — same raw-guard treatment.
  const command = mapCommandEvent(sessionId, event);
  if (command) return command;
  switch (event.type) {
    case 'user/message': {
      const message = event.data;
      // Only direct human prompts belong on the chat surface; injected
      // context (runtime context, skill catalogs, file-change notices …)
      // carries a non-user source kind and is filtered here.
      if (message.source.kind !== 'user') return [];
      return [
        {
          type: 'message.user',
          sessionId,
          itemId: message.id,
          text: extractText(message.content),
          time: event.time,
        },
      ];
    }
    case 'assistant/chunk': {
      const { turn, step, chunk } = event.data;
      const stepKey: StepKey = { turn, step };
      switch (chunk.type) {
        case 'text-delta':
          return [
            {
              type: 'message.delta',
              sessionId,
              step: stepKey,
              kind: 'text',
              text: chunk.text,
              time: event.time,
            },
          ];
        case 'reasoning-delta':
          return [
            {
              type: 'message.delta',
              sessionId,
              step: stepKey,
              kind: 'reasoning',
              text: chunk.text,
              time: event.time,
            },
          ];
        default:
          return [];
      }
    }
    case 'assistant/message': {
      const { turn, step, message } = event.data;
      return [
        {
          type: 'message.assistant',
          sessionId,
          step: { turn, step },
          itemId: message.id,
          text: extractText(message.content),
          reasoning: extractReasoning(message.content),
          toolCalls: extractToolCalls(message.content),
          time: event.time,
        },
      ];
    }
    case 'tool/call': {
      const { turn, step, callId, name, arguments: raw } = event.data;
      return [
        { type: 'tool.call', sessionId, step: { turn, step }, callId, name, arguments: raw },
      ];
    }
    case 'tool/result': {
      const { turn, step, message } = event.data;
      const source = message.source;
      const block = message.content[0];
      return [
        {
          type: 'tool.result',
          sessionId,
          step: { turn, step },
          callId: source.kind === 'tool' ? source.callId : `unknown:${message.id}`,
          ok: block?.isError !== true,
          // The text lives inside the tool-result block's own content.
          result: block?.type === 'tool-result' ? extractText(block.content) : '',
        },
      ];
    }
    case 'turn/start': {
      const data = event.data as { turn?: unknown };
      return [
        { type: 'turn.start', sessionId, turn: Number(data.turn ?? 0), startedAt: event.time },
      ];
    }
    case 'turn/end': {
      const { turn, reason } = event.data;
      const stepKey: StepKey = { turn, step: 0 };
      if (reason.kind === 'error') {
        return [{ type: 'message.error', sessionId, step: stepKey, message: reason.error.message }];
      }
      if (reason.kind === 'aborted') {
        return [{ type: 'message.error', sessionId, step: stepKey, message: '已取消' }];
      }
      // Completed turn — surfaced so the shell can notify and time it.
      return [{ type: 'session.done', sessionId, turn, endedAt: event.time }];
    }
    default:
      // step/start|end, turn/start, todo/write, request/*, session/end-seed …
      return [];
  }
}

// Compaction events are plugin-merged into SessionEventMap (dsh-compaction),
// so they are handled by raw type guard outside the typed switch.
function mapCompactionNotice(sessionId: string, event: SessionEvent): string | null {
  const rawType = event.type as string;
  if (rawType === 'compaction/start') return '正在压缩上下文…';
  if (rawType === 'compaction/end' || rawType === 'compaction/summary') return '上下文已压缩';
  return null;
}

// dsh-commands logs a `command/run` + `command/done` lifecycle pair per
// executed slash command (also absent from SessionEventMap) — raw guard.
function mapCommandEvent(sessionId: string, event: SessionEvent): DesktopEvent[] | null {
  const rawType = event.type as string;
  const data = (event as { data?: unknown }).data as Record<string, unknown> | undefined;
  if (data === undefined || typeof data !== 'object') return null;
  if (rawType === 'command/run') {
    return [
      {
        type: 'command.run',
        sessionId,
        commandId: String(data.commandId ?? ''),
        name: String(data.name ?? ''),
        args: typeof data.args === 'string' ? data.args : '',
      },
    ];
  }
  if (rawType === 'command/done') {
    return [
      {
        type: 'command.done',
        sessionId,
        commandId: String(data.commandId ?? ''),
        ok: data.kind === 'success',
        result: typeof data.text === 'string' ? data.text : '',
      },
    ];
  }
  return null;
}

// ── block extraction helpers ────────────────────────────────────────────────

export function extractText(blocks: readonly ContentBlock[]): string {
  return blocks
    .filter((block) => block.type === 'text')
    .map((block) => (block as { type: 'text'; text: string }).text)
    .join('');
}

export function extractReasoning(blocks: readonly ContentBlock[]): string {
  return blocks
    .filter((block) => block.type === 'reasoning')
    .map((block) => (block as { type: 'reasoning'; text: string }).text)
    .join('');
}

export function extractToolCalls(
  blocks: readonly ContentBlock[],
): { callId: string; name: string; arguments: string }[] {
  return blocks
    .filter((block) => block.type === 'tool-call')
    .map((block) => {
      const call = block as { type: 'tool-call'; id: string; name: string; arguments: string };
      return { callId: call.id, name: call.name, arguments: call.arguments };
    });
}

export function extractUserText(message: UserMessage): string {
  return extractText(message.content);
}

export function extractAssistantText(message: AssistantMessage): string {
  return extractText(message.content);
}

// ── usage normalization ──────────────────────────────────────────────────────

/** Pick the numeric usage fields from a raw sessionStats/tokenUsage projection. */
function normalizeUsage(
  key: string,
  value: unknown,
): { turns?: number; steps?: number; llmMs?: number; toolMs?: number; ttftMs?: number; ttftSteps?: number; decodeMs?: number; decodeTokens?: number; uncachedInputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number } | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const pick = (...names: string[]): number | undefined => {
    for (const name of names) {
      const n = v[name];
      if (typeof n === 'number' && Number.isFinite(n)) return n;
    }
    return undefined;
  };
  if (key === 'sessionStats') {
    return {
      turns: pick('turns'),
      steps: pick('steps'),
      llmMs: pick('llmMs'),
      toolMs: pick('toolMs'),
      ttftMs: pick('ttftMs'),
      ttftSteps: pick('ttftSteps'),
      decodeMs: pick('decodeMs'),
      decodeTokens: pick('decodeTokens'),
    };
  }
  if (key === 'tokenUsage') {
    return {
      uncachedInputTokens: pick('uncachedInputTokens'),
      outputTokens: pick('outputTokens'),
      cacheReadTokens: pick('cacheReadTokens'),
      cacheWriteTokens: pick('cacheWriteTokens'),
    };
  }
  return null;
}

/** Pick a context projection part (contextPressure / contextBreakdown / permissions). */
function normalizeContext(
  key: string,
  value: unknown,
): { pressure?: { pressureTokens?: number; projectedTokens?: number; contextWindow?: number }; breakdown?: { systemTokens?: number; toolsTokens?: number; messageTokens?: number }; permissions?: { options?: { value: string; name: string }[]; currentValue?: string } } | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const num = (name: string): number | undefined => {
    const n = v[name];
    return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
  };
  if (key === 'contextPressure') {
    return {
      pressure: {
        pressureTokens: num('pressureTokens'),
        projectedTokens: num('projectedTokens'),
        contextWindow: num('contextWindow'),
      },
    };
  }
  if (key === 'contextBreakdown') {
    return {
      breakdown: {
        systemTokens: num('systemTokens'),
        toolsTokens: num('toolsTokens'),
        messageTokens: num('messageTokens'),
      },
    };
  }
  if (key === 'permissions') {
    const options = Array.isArray(v.options)
      ? (v.options as { value?: unknown; name?: unknown }[])
          .filter((o) => typeof o?.value === 'string' && typeof o?.name === 'string')
          .map((o) => ({ value: o.value as string, name: o.name as string }))
      : undefined;
    return {
      permissions: {
        options,
        currentValue: typeof v.currentValue === 'string' ? v.currentValue : undefined,
      },
    };
  }
  return null;
}
