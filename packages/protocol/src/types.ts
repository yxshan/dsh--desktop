/**
 * Wire types shared by both processes. Skeletons per docs/DESIGN.md §5;
 * refined as each milestone lands (M1 connection, M2 chat, M3 full-featured).
 */

// ── connection ──────────────────────────────────────────────────────────────

export type ConnectionState = 'disconnected' | 'connecting' | 'ready';

export interface ConnectionStatus {
  state: ConnectionState;
  /** Present once a handshake succeeded (state === 'ready'). */
  host?: HostDescription;
  /** Human-readable detail for the bootstrap page (e.g. probe failure reason). */
  detail?: string;
}

export interface HostDescription {
  /** dsh web version from `host.describe`; asserted against client-supported range (§9.2). */
  version: string;
  platform: string;
  /** Capability flags used for feature toggling (docs/DESIGN.md §9.3). */
  capabilities: readonly string[];
  webUrl: string;
  /** Effective model route from `host.describe` (fallback when the catalog is busy). */
  provider?: string;
  model?: string;
}

// ── sessions ────────────────────────────────────────────────────────────────

export type TodoStatus = 'pending' | 'in_progress' | 'completed';

export interface TodoItem {
  content: string;
  status: TodoStatus;
}

/**
 * Aligned with the official wire `SessionSummary` (dsh-host-apiproxy).
 * `title` comes from the list projection baseline and is absent when untitled.
 */
export interface SessionSummary {
  sessionId: string;
  /** Epoch ms — the later of creation / last human-authored prompt. */
  updatedAt: number;
  title?: string;
  /** True while no turn has run; clients hide blank sessions from lists. */
  blank: boolean;
  running: boolean;
  /** Seeded from the list projection baseline (sessionStats/tokenUsage). */
  usage?: UsageStats;
  /** Seeded from the `todos` projection baseline (todo_write tool). */
  todos?: readonly TodoItem[];
  /** Seeded from the `permissions` projection baseline (sandbox presets). */
  permissions?: SessionPermissions;
}

// ── chat ────────────────────────────────────────────────────────────────────

/** Uniquely identifies one model step within a session (turn + step). */
export interface StepKey {
  turn: number;
  step: number;
}

export type ChatItem =
  | {
      kind: 'user';
      itemId: string;
      sessionId: string;
      text: string;
      time: number;
    }
  | {
      kind: 'assistant';
      itemId: string;
      sessionId: string;
      step: StepKey;
      text: string;
      reasoning: string;
      toolCalls: { callId: string; name: string; arguments: string }[];
      done: boolean;
      error?: string;
      time: number;
    }
  | {
      kind: 'tool';
      itemId: string;
      sessionId: string;
      step: StepKey;
      callId: string;
      name: string;
      arguments: string;
      result: string;
      ok: boolean;
    }
  | {
      kind: 'command';
      itemId: string;
      sessionId: string;
      commandId: string;
      name: string;
      args: string;
      state: 'running' | 'done';
      ok?: boolean;
      result?: string;
    };

export interface ChatHistoryView {
  items: readonly ChatItem[];
  hasMore: boolean;
  /** Oldest loaded event seq — pass as `beforeSeq` to page further. */
  oldestSeq?: number;
}

// ── commands (host slash-command registry, e.g. /compact) ───────────────────

/** Settled command outcome, mirroring the official `commands.execute` result. */
export type CommandResult =
  | { kind: 'success'; text?: string; sourceEventSeq?: number }
  | { kind: 'error'; text: string };

export interface CommandExecuteView {
  /** False when the line is not a registered command (syntax or unknown name). */
  matched: boolean;
  /** Present when matched (admitted to the host executor). */
  result?: CommandResult;
  /** Host lifecycle pairing id, when matched. */
  commandId?: string;
}

// ── workspaces ──────────────────────────────────────────────────────────────

export interface WorkspaceView {
  workspaceId: string;
  /** Canonical directory path (host-side realpath canon). */
  path: string;
  title: string;
  /** Sessions accounted under this workspace, in manual order. */
  sessionIds: readonly string[];
  createdAt: string;
  updatedAt: string;
}

// ── goals / agents / subagents ──────────────────────────────────────────────

/** Defensive projection of the `goal` session-projection value. */
export interface GoalView {
  id?: string;
  objective: string;
  state: string;
  maxGoalRounds?: number;
  completedRounds?: number;
  updatedAt?: number;
}

export interface SubagentView {
  id: string;
  label?: string;
  mode: 'one-shot' | 'continuable';
  activity: 'running' | 'inactive';
  hasChildren: boolean;
}

// ── models ──────────────────────────────────────────────────────────────────

export interface ModelView {
  /** Provider route id. */
  provider: string;
  /** Provider-owned model id. */
  model: string;
  /** Provider display name. */
  providerName: string;
  /** Model display name. */
  modelName: string;
}

export interface SessionModelsView {
  current: { provider: string; model: string; reasoningEffort?: string };
  routable: boolean;
  models: readonly ModelView[];
}

// ── jobs / settings ─────────────────────────────────────────────────────────

export interface JobView {
  id: string;
  kind: string;
  label: string;
  status: 'running' | 'stopping' | 'completed' | 'killed' | 'failed';
  detail?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface SettingsNamespaceView {
  ns: string;
  applies: 'live' | 'restart';
  /** Schema-declared secret slots (values never ride the wire). */
  secrets: readonly { path: readonly string[]; set: boolean }[];
  /** Redacted resolved value. */
  value: unknown;
  revision: number;
}

export interface SettingsView {
  writable: boolean;
  hasDocument: boolean;
  namespaces: readonly SettingsNamespaceView[];
}

// ── user questions ──────────────────────────────────────────────────────────

export interface QuestionOption {
  label: string;
  description?: string;
}

export interface QuestionItem {
  id: string;
  question: string;
  detail?: string;
  header?: string;
  options?: readonly QuestionOption[];
  multiSelect?: boolean;
}

export interface QuestionView {
  /** rpcId of the `question/requested` frame — echoed in the response. */
  rpcId: string;
  sessionId: string;
  questions: readonly QuestionItem[];
}

export interface QuestionAnswerInput {
  id: string;
  /** Selected option labels (strings, per the wire contract). */
  selected: readonly string[];
  /** Optional free-text "Other" answer. */
  custom?: string;
}

export interface QuestionRespondInput {
  sessionId: string;
  rpcId: string;
  answers: readonly QuestionAnswerInput[];
}

// ── attachments ─────────────────────────────────────────────────────────────

export interface ImageAttachment {
  mediaType: string;
  name: string;
  /** base64-encoded image bytes (the wire `data` slot). */
  data: string;
}

// ── session usage (sessionStats / tokenUsage projections) ───────────────────

export interface UsageStats {
  turns?: number;
  steps?: number;
  llmMs?: number;
  toolMs?: number;
  ttftMs?: number;
  ttftSteps?: number;
  decodeMs?: number;
  decodeTokens?: number;
  uncachedInputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

// ── context projections (contextPressure / contextBreakdown / permissions) ──

export interface ContextPressure {
  pressureTokens?: number;
  projectedTokens?: number;
  contextWindow?: number;
}

export interface ContextBreakdown {
  systemTokens?: number;
  toolsTokens?: number;
  messageTokens?: number;
}

export interface PermissionOption {
  value: string;
  name: string;
}

export interface SessionPermissions {
  options?: readonly PermissionOption[];
  currentValue?: string;
}

export interface ContextInfo {
  sessionId: string;
  pressure?: ContextPressure;
  breakdown?: ContextBreakdown;
  permissions?: SessionPermissions;
}

// ── skills ──────────────────────────────────────────────────────────────────

export interface SkillView {
  /** Kebab-case id — referenced as `/name` in the composer. */
  name: string;
  description: string;
  whenToUse?: string;
  /** False = user-only skill (invocable here, absent from the model catalog). */
  modelInvocable: boolean;
}

// ── messages ────────────────────────────────────────────────────────────────

/** Streamed message delta (batched by main before crossing IPC, DESIGN §5). */
export interface MessageDelta {
  sessionId: string;
  step: StepKey;
  kind: 'text' | 'reasoning';
  text: string;
}

// ── approvals ───────────────────────────────────────────────────────────────

export interface ApprovalRequest {
  /** Core audit correlation id (`approvalId`). */
  id: string;
  sessionId: string;
  toolName: string;
  reason?: string;
  /** rpcId of the `approval/requested` frame — echoed in the response. */
  rpcId: string;
}

export interface ApprovalRespondInput {
  sessionId: string;
  approvalId: string;
  rpcId: string;
  allow: boolean;
}

// ── events (main→renderer downlink) ─────────────────────────────────────────

export interface Envelope<T> {
  seq: number;
  payload: T;
}

export type DesktopEvent =
  | { type: 'connection.status'; status: ConnectionStatus }
  | { type: 'session.created'; session: SessionSummary }
  | { type: 'session.updated'; session: SessionSummary }
  | { type: 'session.deleted'; sessionId: string }
  | { type: 'message.user'; sessionId: string; itemId: string; text: string; time: number }
  | {
      type: 'message.delta';
      sessionId: string;
      step: StepKey;
      kind: 'text' | 'reasoning';
      text: string;
      time: number;
    }
  | {
      type: 'message.assistant';
      sessionId: string;
      step: StepKey;
      itemId: string;
      text: string;
      reasoning: string;
      toolCalls: { callId: string; name: string; arguments: string }[];
      time: number;
    }
  | { type: 'message.error'; sessionId: string; step: StepKey; message: string }
  | {
      type: 'tool.call';
      sessionId: string;
      step: StepKey;
      callId: string;
      name: string;
      arguments: string;
    }
  | {
      type: 'tool.result';
      sessionId: string;
      step: StepKey;
      callId: string;
      ok: boolean;
      result: string;
    }
  | {
      type: 'approval.pending';
      sessionId: string;
      approvalId: string;
      toolName: string;
      reason?: string;
      rpcId: string;
    }
  | { type: 'approval.resolved'; sessionId: string; approvalId: string; outcome: string }
  | { type: 'workspace.changed'; workspace: WorkspaceView }
  | { type: 'workspace.removed'; workspaceId: string }
  | { type: 'workspace.archived'; archivedSessionIds: readonly string[] }
  | { type: 'session.jobs'; sessionId: string; jobs: readonly JobView[] }
  | {
      type: 'question.pending';
      sessionId: string;
      rpcId: string;
      questions: readonly QuestionItem[];
    }
  | { type: 'question.resolved'; sessionId: string; rpcId: string }
  | { type: 'usage.updated'; sessionId: string; usage: UsageStats }
  | { type: 'context.updated'; sessionId: string; info: ContextInfo }
  | { type: 'session.notice'; sessionId: string; text: string }
  | { type: 'turn.start'; sessionId: string; turn: number; startedAt: number }
  | { type: 'session.done'; sessionId: string; turn: number; endedAt: number }
  | {
      type: 'command.run';
      sessionId: string;
      commandId: string;
      name: string;
      args: string;
    }
  | {
      type: 'command.done';
      sessionId: string;
      commandId: string;
      ok: boolean;
      result: string;
    }
  | {
      type: 'projection.updated';
      sessionId: string;
      key: string;
      value: unknown;
      seq: number;
    }
  | { type: 'goal.updated'; goalId: string; state: string }
  | { type: 'agent.updated'; agentId: string; state: string };

/** Payload carried by `event:push`. */
export type DesktopEventEnvelope = Envelope<DesktopEvent>;

// ── snapshot (crash recovery / reconnect alignment) ─────────────────────────

export interface ConnectionSnapshot {
  sessions: readonly SessionSummary[];
  workspaces: readonly WorkspaceView[];
  archivedSessionIds: readonly string[];
  goals: readonly GoalView[];
  agents: readonly SubagentView[];
}
