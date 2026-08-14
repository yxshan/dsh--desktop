/**
 * DesktopClientRuntime — the narrow face the app shell depends on
 * (docs/DESIGN.md §4.3). Owns the DesktopConnection + ConnectionController,
 * publishes connection status, exposes snapshots, and fans normalized
 * `DesktopEvent` envelopes out to subscribers. M2 adds the chat domain
 * methods (send/cancel/history) and approval responding.
 */
import { DesktopConnection } from './desktop-connection.js';
import { ConnectionController } from './controller.js';
import { mapHostFrame, mapMuxFrame } from './events.js';
import { foldHistory } from './history.js';
import type { HostDescription as OfficialHostDescription } from '@deepseek-ai/dsh-client-connection/client';
import type { SessionSummary as OfficialSessionSummary } from '@deepseek-ai/dsh-host-apiproxy/api';
import type {
  ClientResponse,
  PromptContentPart,
  RpcId,
} from '@deepseek-ai/dsh-host-apiproxy/api';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type {
  ApprovalRespondInput,
  ChatHistoryView,
  CommandExecuteView,
  CommandResult,
  ConnectionSnapshot,
  ConnectionStatus,
  DesktopEvent,
  DesktopEventEnvelope,
  HostDescription,
  QuestionRespondInput,
  SessionModelsView,
  SessionSummary,
  SettingsNamespaceView,
  SettingsView,
  SkillView,
  SubagentView,
  TodoStatus,
  UsageStats,
  WorkspaceView,
} from '@dsh-desktop/protocol';
import type { SubagentListEntry } from '@deepseek-ai/dsh-host-apiproxy/api';

export interface ClientRuntimeOptions {
  /** dsh web base URL, e.g. `http://127.0.0.1:3080`. */
  baseUrl: string;
  /** Max wait for both downlinks to open before the handshake proceeds. */
  streamOpenTimeoutMs?: number;
}

export interface RuntimeSinks {
  onStatus(status: ConnectionStatus): void;
  onEvent(envelope: DesktopEventEnvelope): void;
}

export class DesktopClientRuntime {
  private connection: DesktopConnection | undefined;
  private controller: ConnectionController | undefined;
  private seq = 0;
  private host: HostDescription | undefined;
  private currentStatus: ConnectionStatus = { state: 'disconnected', detail: 'not started' };
  private readonly listeners = new Set<(envelope: DesktopEventEnvelope) => void>();

  constructor(
    private readonly options: ClientRuntimeOptions,
    private readonly sinks: RuntimeSinks,
  ) {}

  get status(): ConnectionStatus {
    return this.currentStatus;
  }

  /** Subscribe to normalized desktop events; returns the unsubscribe fn. */
  subscribe(listener: (envelope: DesktopEventEnvelope) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    if (this.connection) return;

    const connection = new DesktopConnection({ baseUrl: this.options.baseUrl });
    this.connection = connection;

    const controller = new ConnectionController(
      connection,
      {
        onMuxEnvelope: (envelope) => {
          for (const event of mapMuxFrame(envelope.payload, envelope.rpcId)) this.emit(event);
        },
        onHostEnvelope: (envelope) => {
          for (const event of mapHostFrame(envelope.payload)) this.emit(event);
        },
        onConnected: (description) => {
          this.host = mapHostDescription(description, this.options.baseUrl);
          this.publish({ state: 'ready', host: this.host });
        },
        onStateChange: (state) => {
          if (state === 'reconnecting') {
            this.host = undefined;
            this.publish({
              state: 'disconnected',
              detail: `无法连接 ${this.options.baseUrl}，正在重试…`,
            });
          }
        },
      },
      { streamOpenTimeoutMs: this.options.streamOpenTimeoutMs },
    );

    this.controller = controller;
    this.publish({ state: 'connecting', detail: `正在连接 ${this.options.baseUrl}…` });
    controller.start();
  }

  async snapshot(): Promise<ConnectionSnapshot> {
    const api = this.connection;
    if (!api) return { sessions: [], workspaces: [], archivedSessionIds: [], goals: [], agents: [] };
    try {
      const res = await api.sessions.list({});
      const ws = await api.workspace.list({});
      const sessions = res.result.ok ? res.result.value.items.map(mapSession) : [];
      return {
        sessions,
        workspaces: ws.result.ok ? ws.result.value.items : [],
        archivedSessionIds: ws.result.ok ? ws.result.value.archivedSessionIds : [],
        goals: [],
        agents: [],
      };
    } catch (error) {
      console.error('[client-runtime] snapshot failed:', error);
      return { sessions: [], workspaces: [], archivedSessionIds: [], goals: [], agents: [] };
    }
  }

  // ── M3 workspaces / goals / subagents / models ─────────────────────────────

  async listWorkspaces(): Promise<{
    items: WorkspaceView[];
    archivedSessionIds: string[];
  }> {
    const api = this.requireConnection();
    const res = await api.workspace.list({});
    if (!res.result.ok) throw new Error(`workspace.list failed: ${res.result.error.code}`);
    return {
      items: res.result.value.items,
      archivedSessionIds: res.result.value.archivedSessionIds,
    };
  }

  async createWorkspace(path: string): Promise<{ workspace: WorkspaceView; created: boolean }> {
    const api = this.requireConnection();
    const res = await api.workspace.create({ path });
    if (!res.result.ok) throw new Error(`workspace.create failed: ${res.result.error.code}`);
    return { workspace: res.result.value.workspace, created: res.result.value.created };
  }

  async archiveSession(sessionId: string): Promise<{ archivedSessionIds: string[] }> {
    const api = this.requireConnection();
    const res = await api.workspace.archiveSession({ sessionId: sessionId as SessionId });
    if (!res.result.ok) throw new Error(`workspace.archiveSession failed: ${res.result.error.code}`);
    return { archivedSessionIds: res.result.value.archivedSessionIds };
  }

  async createGoal(sessionId: string, objective: string): Promise<{ id: string; revision: number }> {
    const api = this.requireConnection();
    const res = await api.goals.create({ sessionId: sessionId as SessionId, objective });
    if (!res.result.ok) throw new Error(`goal.create failed: ${res.result.error.code}`);
    return { id: res.result.value.ref.id, revision: res.result.value.ref.revision };
  }

  async listSubagents(parentSessionId: string): Promise<SubagentView[]> {
    const api = this.requireConnection();
    const res = await api.subagents.list({ parentSessionId: parentSessionId as SessionId });
    if (!res.result.ok) throw new Error(`subagent.list failed: ${res.result.error.code}`);
    return res.result.value.entries.map(mapSubagent);
  }

  /** Read a child subagent's transcript (no Agent activation) — for the details view. */
  async subagentHistory(
    parentSessionId: string,
    childSessionId: string,
    mode: 'one-shot' | 'continuable',
  ): Promise<ChatHistoryView> {
    const api = this.requireConnection();
    const res = await api.subagents.history({
      parentSessionId: parentSessionId as SessionId,
      childSessionId: childSessionId as SessionId,
      mode,
      maxMessages: 200,
    });
    if (!res.result.ok) throw new Error(`subagent.history failed: ${res.result.error.code}`);
    return {
      items: foldHistory(res.result.value.events, childSessionId),
      hasMore: res.result.value.hasMore,
    };
  }

  async listSkills(sessionId: string): Promise<SkillView[]> {
    const api = this.requireConnection();
    const res = await api.skills.list({ sessionId: sessionId as SessionId });
    if (!res.result.ok) throw new Error(`skill.list failed: ${res.result.error.code}`);
    return res.result.value.skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      whenToUse: skill.whenToUse,
      modelInvocable: skill.modelInvocable,
    }));
  }

  async sessionModels(sessionId: string): Promise<SessionModelsView> {
    const api = this.requireConnection();
    const res = await api.sessions.models({ sessionId: sessionId as SessionId });
    if (!res.result.ok) throw new Error(`session.models failed: ${res.result.error.code}`);
    const value = res.result.value;
    const models = value.groups.flatMap((group) =>
      group.models.map((model) => ({
        provider: group.id,
        model: model.id,
        providerName: group.name,
        modelName: model.name,
      })),
    );
    return { current: value.current, routable: value.routable, models };
  }

  async selectModel(
    sessionId: string,
    provider: string,
    model: string,
  ): Promise<{ provider: string; model: string }> {
    const api = this.requireConnection();
    const res = await api.sessions.selectModel({ sessionId: sessionId as SessionId, provider, model });
    if (!res.result.ok) throw new Error(`session.selectModel failed: ${res.result.error.code}`);
    return { provider: res.result.value.selected.provider, model: res.result.value.selected.model };
  }

  // ── M4 settings ────────────────────────────────────────────────────────────

  async describeSettings(): Promise<SettingsView> {
    const api = this.requireConnection();
    const res = await api.settings.describe({});
    if (!res.result.ok) throw new Error(`settings.describe failed: ${res.result.error.code}`);
    const value = res.result.value;
    return {
      writable: value.writable,
      hasDocument: value.hasDocument,
      namespaces: value.namespaces.map((ns) => ({
        ns: ns.ns,
        applies: ns.applies,
        secrets: ns.secrets.map((secret) => ({ path: secret.path, set: secret.set })),
        value: ns.value,
        revision: ns.revision,
      })),
    };
  }

  async openSettingsDocument(): Promise<{ opened: true }> {
    const api = this.requireConnection();
    const res = await api.settings.openDocument({}, new AbortController().signal);
    if (!res.result.ok) throw new Error(`settings.openDocument failed: ${res.result.error.code}`);
    return { opened: true };
  }

  /** Apply path-addressed edits to one settings namespace's user section. */
  async settingsMutate(
    ns: string,
    ops: { op: 'set' | 'unset'; path: string[]; value?: unknown }[],
    expectedRevision?: number,
  ): Promise<SettingsNamespaceView> {
    const api = this.requireConnection();
    const res = await api.settings.mutate({
      ns,
      ops: ops as { op: 'set'; path: string[]; value: unknown }[],
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
    });
    if (!res.result.ok) throw new Error(`settings.mutate failed: ${res.result.error.code}`);
    const view = res.result.value;
    return {
      ns: view.ns,
      applies: view.applies,
      secrets: view.secrets.map((secret) => ({ path: secret.path, set: secret.set })),
      value: view.value,
      revision: view.revision,
    };
  }

  // ── M2 chat domain ─────────────────────────────────────────────────────────

  async createSession(cwd?: string): Promise<{ sessionId: string }> {
    const api = this.requireConnection();
    const res = await api.sessions.create(cwd === undefined ? {} : { cwd });
    if (!res.result.ok) throw new Error(`session.create failed: ${res.result.error.code}`);
    return { sessionId: res.result.value.sessionId };
  }

  /** Search the user/assistant message surface across persisted sessions. */
  async searchSessions(query: string): Promise<{ sessionId: string; snippet: string }[]> {
    const api = this.requireConnection();
    const res = await api.sessions.search({ query });
    if (!res.result.ok) throw new Error(`session.search failed: ${res.result.error.code}`);
    return res.result.value.items.map((item) => ({
      sessionId: item.sessionId,
      snippet: item.snippet,
    }));
  }

  /** Restart the connection loop immediately (manual reconnect from the UI). */
  reconnect(): { restarted: true } {
    this.controller?.stop();
    this.controller?.start();
    return { restarted: true };
  }

  async renameSession(id: string, title: string): Promise<{ title: string; seq: number }> {
    const api = this.requireConnection();
    const res = await api.sessions.rename({ sessionId: id as SessionId, title });
    if (!res.result.ok) throw new Error(`session.rename failed: ${res.result.error.code}`);
    return { title: res.result.value.title, seq: res.result.value.seq };
  }

  async forkSession(sessionId: string, atSeq?: number): Promise<{ sessionId: string }> {
    const api = this.requireConnection();
    const res = await api.sessions.fork({
      sessionId: sessionId as SessionId,
      ...(atSeq === undefined ? {} : { atSeq }),
    });
    if (!res.result.ok) throw new Error(`session.fork failed: ${res.result.error.code}`);
    return { sessionId: res.result.value.sessionId };
  }

  async sendMessage(
    sessionId: string,
    text: string,
    images?: readonly { mediaType: string; name: string; data: string }[],
  ): Promise<{ accepted: true }> {
    const api = this.requireConnection();
    const content: PromptContentPart[] = [];
    if (text.trim() !== '' || (images === undefined || images.length === 0)) {
      content.push({ type: 'text', text });
    }
    if (images !== undefined) {
      for (const image of images) {
        // mediaType is a plain string over IPC; the wire type is the
        // ImageMediaType union — cast at the boundary.
        content.push({
          type: 'image',
          mediaType: image.mediaType,
          data: image.data,
          name: image.name,
        } as PromptContentPart);
      }
    }
    const res = await api.sessions.prompt({
      sessionId: sessionId as SessionId,
      mode: 'queue',
      content,
    });
    if (!res.result.ok) throw new Error(`session.prompt failed: ${res.result.error.code}`);
    return { accepted: true };
  }

  async cancelMessage(sessionId: string): Promise<{ accepted: true }> {
    const api = this.requireConnection();
    const res = await api.sessions.cancel({ sessionId: sessionId as SessionId });
    if (!res.result.ok) throw new Error(`session.cancel failed: ${res.result.error.code}`);
    return { accepted: true };
  }

  /**
   * Execute one slash-command line against the session's agent — the same
   * `commands.execute` gateway RPC the official GUI uses for `/`-prefixed
   * input. This is a pure admission call: the host durably logs the command
   * lifecycle (`command/run` / `command/done`) and the outcome is returned
   * here, never sent to the model as a prompt.
   */
  async executeCommand(sessionId: string, line: string): Promise<CommandExecuteView> {
    const connection = this.requireConnection();
    const res = await connection.rpc.call('/api', 'commands/execute', {
      args: { agentId: sessionId, line },
    });
    if (!res.ok) throw new Error(`commands.execute failed: ${res.error.code}: ${res.error.message}`);
    // The gateway result is `undefined` for syntax/name admission misses.
    const value = res.value as { commandId: string; result: CommandResult } | undefined;
    if (value === undefined) return { matched: false };
    return { matched: true, commandId: value.commandId, result: value.result };
  }

  async fetchHistory(sessionId: string, beforeSeq?: number): Promise<ChatHistoryView> {
    const api = this.requireConnection();
    try {
      const res = await api.sessions.history({
        sessionId: sessionId as SessionId,
        maxMessages: 50,
        ...(beforeSeq === undefined ? {} : { beforeSeq }),
      });
      if (!res.result.ok) return { items: [], hasMore: false };
      const events = res.result.value.events;
      const oldestSeq = events.reduce<number | undefined>(
        (min, entry) => (min === undefined || entry.event.seq < min ? entry.event.seq : min),
        undefined,
      );
      return {
        items: foldHistory(events, sessionId),
        hasMore: res.result.value.hasMore,
        oldestSeq,
      };
    } catch (error) {
      console.error('[client-runtime] history failed:', error);
      return { items: [], hasMore: false };
    }
  }

  async respondQuestion(input: QuestionRespondInput): Promise<{ accepted: true }> {
    const api = this.requireConnection();
    const message: ClientResponse = {
      type: 'client-response',
      rpcId: input.rpcId as RpcId,
      result: {
        ok: true,
        value: {
          sessionId: input.sessionId,
          answer: { answers: input.answers },
        },
      },
    };
    const receipt = await api.respond(message);
    if (!receipt.accepted) {
      throw new Error(`question respond not accepted: ${receipt.reason}`);
    }
    return { accepted: true };
  }

  async respondApproval(input: ApprovalRespondInput): Promise<{ accepted: true }> {
    const api = this.requireConnection();
    const message: ClientResponse = {
      type: 'client-response',
      rpcId: input.rpcId as RpcId,
      result: {
        ok: true,
        value: {
          sessionId: input.sessionId,
          approvalId: input.approvalId,
          outcome: input.allow ? 'allowed-once' : 'rejected',
        },
      },
    };
    const receipt = await api.respond(message);
    if (!receipt.accepted) {
      throw new Error(`approval respond not accepted: ${receipt.reason}`);
    }
    return { accepted: true };
  }

  // ── lifecycle ──────────────────────────────────────────────────────────────

  stop(): void {
    this.controller?.stop();
    this.controller = undefined;
    this.connection = undefined;
    this.host = undefined;
    this.publish({ state: 'disconnected', detail: '已停止' });
  }

  private requireConnection(): DesktopConnection {
    const api = this.connection;
    if (!api) throw new Error('client-runtime: not connected');
    return api;
  }

  private publish(status: ConnectionStatus): void {
    this.currentStatus = status;
    this.sinks.onStatus(status);
    // Also flow through the unified event channel so subscribers see it with
    // a consistent seq (renderer renders status from `connection.status`).
    this.emit({ type: 'connection.status', status });
  }

  private emit(event: DesktopEvent): void {
    const envelope: DesktopEventEnvelope = { seq: ++this.seq, payload: event };
    for (const listener of [...this.listeners]) {
      try {
        listener(envelope);
      } catch (error) {
        console.error('[client-runtime] event listener threw:', error);
      }
    }
    this.sinks.onEvent(envelope);
  }
}

function mapHostDescription(
  description: OfficialHostDescription,
  baseUrl: string,
): HostDescription {
  return {
    version: description.version,
    platform: process.platform,
    capabilities: description.canOpenPath ? ['openPath'] : [],
    webUrl: baseUrl,
    provider: description.provider,
    model: description.model,
  };
}

function mapSession(summary: OfficialSessionSummary): SessionSummary {
  // The installed SessionProjectionMap types don't declare `title` / `todos` /
  // `permissions` (the dsh-session-projection / dsh-tool-todo / dsh-user-approval
  // augmentations aren't imported here) — read them loosely. The projection
  // values are `string | null` and `TodoItem[] | null` / preset objects: null
  // means "nothing yet", never a literal value.
  const values = summary.projections?.values as Record<string, unknown> | undefined;
  const title = typeof values?.title === 'string' ? values.title : undefined;
  const todosRaw = values?.todos;
  const todos = Array.isArray(todosRaw)
    ? (todosRaw as { content?: unknown; status?: unknown }[])
        .filter(
          (t) =>
            typeof t?.content === 'string' &&
            (t.status === 'pending' || t.status === 'in_progress' || t.status === 'completed'),
        )
        .map((t) => ({ content: t.content as string, status: t.status as TodoStatus }))
    : undefined;
  const permissions = normalizePermissions(values?.permissions);
  return {
    sessionId: summary.sessionId,
    updatedAt: summary.updatedAt,
    title,
    blank: summary.blank,
    running: summary.running,
    usage: extractUsage(values),
    todos,
    permissions,
  };
}

/** Extract the permissions projection baseline (`options` + `currentValue`). */
function normalizePermissions(
  raw: unknown,
): { options: { value: string; name: string }[]; currentValue?: string } | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const v = raw as Record<string, unknown>;
  const options = Array.isArray(v.options)
    ? (v.options as { value?: unknown; name?: unknown }[])
        .filter((o) => typeof o?.value === 'string' && typeof o?.name === 'string')
        .map((o) => ({ value: o.value as string, name: o.name as string }))
    : undefined;
  if (!options || options.length === 0) return undefined;
  return {
    options,
    currentValue: typeof v.currentValue === 'string' ? v.currentValue : undefined,
  };
}

function extractUsage(
  values: { sessionStats?: unknown; tokenUsage?: unknown } | undefined,
): UsageStats | undefined {
  if (!values) return undefined;
  const stats = values.sessionStats as Record<string, unknown> | undefined;
  const tokens = values.tokenUsage as Record<string, unknown> | undefined;
  const usage: UsageStats = {};
  if (stats) {
    for (const key of [
      'turns',
      'steps',
      'llmMs',
      'toolMs',
      'ttftMs',
      'ttftSteps',
      'decodeMs',
      'decodeTokens',
    ] as const) {
      const n = stats[key];
      if (typeof n === 'number' && Number.isFinite(n)) usage[key] = n;
    }
  }
  if (tokens) {
    for (const key of [
      'uncachedInputTokens',
      'outputTokens',
      'cacheReadTokens',
      'cacheWriteTokens',
    ] as const) {
      const n = tokens[key];
      if (typeof n === 'number' && Number.isFinite(n)) usage[key] = n;
    }
  }
  return Object.keys(usage).length > 0 ? usage : undefined;
}

function mapSubagent(entry: SubagentListEntry): SubagentView {
  if (entry.kind === 'diagnostic') {
    return {
      id: entry.id,
      mode: 'one-shot',
      activity: 'inactive',
      hasChildren: false,
      label: `[diagnostic: ${entry.reason}]`,
    };
  }
  return {
    id: entry.id,
    label: 'label' in entry ? entry.label : undefined,
    mode: entry.mode,
    activity: entry.activity,
    hasChildren: entry.hasChildren,
  };
}
