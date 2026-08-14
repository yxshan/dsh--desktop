import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createIpcInvoker } from '@dsh-desktop/protocol';
import type {
  ApprovalRequest,
  ChatItem,
  ConnectionStatus,
  GoalView,
  ImageAttachment,
  IpcContract,
  JobView,
  QuestionView,
  SessionModelsView,
  SessionPermissions,
  SessionSummary,
  SettingsNamespaceView,
  SettingsView,
  SubagentView,
  TodoItem,
  UsageStats,
  WorkspaceView,
} from '@dsh-desktop/protocol';
import { createPluginHost } from '@dsh-desktop/plugin-core';
import type { DshDesktopPlugin, PluginHost, SettingSchema } from '@dsh-desktop/plugin-core';
import { commandsPlugin, closePalette, customCommandsAsDefs, SlashCommandMenu } from '@dsh-desktop/feature-commands';
import type { SlashMenuHandle } from '@dsh-desktop/feature-commands';
import { matchAccelerator, shortcutsPlugin } from '@dsh-desktop/feature-shortcuts';
import { themePlugin } from '@dsh-desktop/feature-theme';
import { statusbarPlugin, StatusBar } from '@dsh-desktop/feature-statusbar';
import { contextPlugin } from '@dsh-desktop/feature-context';
import { planModePlugin, isPlanMode } from '@dsh-desktop/feature-plan-mode';
import { applyChatEvent } from './chat';
import { ChatView } from './chat/ChatView.js';
import { MessageNode } from './chat/MessageNode.js';
import logoUrl from './assets/logo.png';

const ipc = createIpcInvoker<IpcContract>(window.dshDesktop);

/** Host image attachment limit (matches the imageLimits projection baseline). */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Map the code-font setting to a CSS font stack. */
function codeFontValue(choice: string | undefined): string {
  switch (choice) {
    case 'cascadia':
      return "'Cascadia Code', 'Fira Code', ui-monospace, monospace";
    case 'jetbrains':
      return "'JetBrains Mono', ui-monospace, monospace";
    case 'fira':
      return "'Fira Code', ui-monospace, monospace";
    default:
      return "ui-monospace, 'SF Mono', Menlo, monospace";
  }
}

function bytesToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const INITIAL_STATUS: ConnectionStatus = { state: 'connecting', detail: '连接中…' };

/** Settings panel left-nav categories (right pane shows the active one). */
const SETTINGS_TABS = [
  { id: 'appearance', label: '外观' },
  { id: 'launch', label: '启动与窗口' },
  { id: 'notify', label: '通知' },
  { id: 'data', label: '客户端数据' },
  { id: 'plugins', label: '插件' },
  { id: 'host', label: 'dsh web' },
] as const;
type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

function settingsForTab(schema: readonly SettingSchema[], tab: SettingsTabId): SettingSchema[] {
  switch (tab) {
    case 'appearance':
      return schema.filter(
        (s) =>
          s.key.startsWith('theme.') ||
          [
            'app.baseFontSize',
            'app.lineHeight',
            'app.messageDensity',
            'app.codeFont',
            'app.uiScale',
          ].includes(s.key),
      );
    case 'launch':
      return schema.filter((s) =>
        ['app.resumeLastSession', 'app.minimizeToTray', 'app.autoLaunch'].includes(s.key),
      );
    case 'notify':
      return schema.filter((s) => s.key.startsWith('app.notify'));
    default:
      return [];
  }
}

export function App() {
  const [status, setStatus] = useState<ConnectionStatus>(INITIAL_STATUS);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceView[]>([]);
  const [archivedIds, setArchivedIds] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<Record<string, ChatItem[]>>({});
  const [approvals, setApprovals] = useState<Record<string, ApprovalRequest>>({});
  const [goals, setGoals] = useState<Record<string, GoalView>>({});
  const [subagents, setSubagents] = useState<SubagentView[]>([]);
  const [subagentsOpen, setSubagentsOpen] = useState(false);
  const [transcripts, setTranscripts] = useState<Record<string, ChatItem[]>>({});
  const [openTranscriptId, setOpenTranscriptId] = useState<string | null>(null);
  const [usage, setUsage] = useState<Record<string, UsageStats>>({});
  const [notices, setNotices] = useState<Record<string, { id: number; text: string }[]>>({});
  const noticeSeqRef = useRef(0);
  // ↑/↓ input history (B2): most recent first.
  const inputHistoryRef = useRef<string[]>([]);
  const historyIndexRef = useRef(-1);
  const [jobs, setJobs] = useState<Record<string, JobView[]>>({});
  const [models, setModels] = useState<SessionModelsView | undefined>(undefined);
  const [settings, setSettings] = useState<SettingsView | undefined>(undefined);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('appearance');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [questions, setQuestions] = useState<Record<string, QuestionView>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [historyCursors, setHistoryCursors] = useState<
    Record<string, { hasMore: boolean; oldestSeq?: number }>
  >({});
  const [wsPath, setWsPath] = useState('');
  const [todos, setTodos] = useState<Record<string, TodoItem[]>>({});
  const [tasksOpen, setTasksOpen] = useState(false);
  // UX batch: context pressure banner, session search, jump-to-bottom.
  const [pressure, setPressure] = useState<
    Record<string, { pressureTokens?: number; projectedTokens?: number; contextWindow?: number }>
  >({});
  const [permissions, setPermissions] = useState<Record<string, SessionPermissions>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    { sessionId: string; snippet: string; title?: string }[]
  >([]);
  const [jumpVisible, setJumpVisible] = useState(false);
  // Per-session finished turns (turn → startedAt/endedAt) for the done-meta row.
  const [turnRecords, setTurnRecords] = useState<
    Record<string, Record<number, { startedAt: number; endedAt: number; valid: boolean }>>
  >({});
  const pendingTurnStartRef = useRef<Record<string, { turn: number; startedAt: number }>>({});
  // Fallback anchor: first streamed delta of the turn (turn/start may be
  // missed when events are not replayed, e.g. history reloads).
  const turnActivityStartRef = useRef<Record<string, { turn: number; at: number }>>({});
  const [hostTick, setHostTick] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(true);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hostRef = useRef<PluginHost | undefined>(undefined);

  // Shell actions exposed to the app plugin's commands.
  const actionsRef = useRef<{ newSession: () => Promise<void>; openSearch: () => void }>({
    newSession: async () => undefined,
    openSearch: () => undefined,
  });

  // Latest shell facts the plugin context exposes.
  const stateRef = useRef({
    selectedSessionId: undefined as string | undefined,
    sessionCount: 0,
    connectionState: 'connecting',
    currentModel: undefined as { provider: string; model: string } | undefined,
  });
  stateRef.current = {
    selectedSessionId: selectedId,
    sessionCount: sessions.length,
    connectionState: status.state,
    currentModel: models?.current,
  };

  // ── plugin host (created once) ─────────────────────────────────────────────
  const appPlugin: DshDesktopPlugin = useMemo(
    () => ({
      id: 'app',
      version: '0.1.0',
      contributes: {
        commands: [
          {
            id: 'session.new',
            title: '新建会话',
            keywords: 'new session 新会话 清空',
            run: () => actionsRef.current.newSession(),
          },
          {
            id: 'session.search',
            title: '搜索会话（Cmd+P）',
            keywords: 'search 搜索 session 会话 历史',
            run: () => actionsRef.current.openSearch(),
          },
        ],
        settings: [
          {
            key: 'app.baseFontSize',
            label: '系统基础字体大小',
            kind: 'select',
            options: [
              { value: '14', label: '小（14px）' },
              { value: '15', label: '15px' },
              { value: '16', label: '默认（16px）' },
              { value: '17', label: '17px' },
              { value: '18', label: '大（18px）' },
            ],
            default: '16',
          },
          {
            key: 'app.lineHeight',
            label: '消息行距',
            kind: 'select',
            options: [
              { value: '1.5', label: '紧凑（1.5）' },
              { value: '1.7', label: '默认（1.7）' },
              { value: '1.9', label: '宽松（1.9）' },
            ],
            default: '1.7',
          },
          {
            key: 'app.messageDensity',
            label: '消息密度',
            kind: 'select',
            options: [
              { value: 'comfortable', label: '舒适' },
              { value: 'compact', label: '紧凑' },
            ],
            default: 'comfortable',
          },
          {
            key: 'app.codeFont',
            label: '代码字体',
            kind: 'select',
            options: [
              { value: 'mono', label: '系统等宽（Menlo）' },
              { value: 'cascadia', label: 'Cascadia Code' },
              { value: 'jetbrains', label: 'JetBrains Mono' },
              { value: 'fira', label: 'Fira Code' },
            ],
            default: 'mono',
          },
          {
            key: 'app.uiScale',
            label: '界面缩放',
            kind: 'select',
            options: [
              { value: '90', label: '90%' },
              { value: '100', label: '100%' },
              { value: '110', label: '110%' },
            ],
            default: '100',
          },
          {
            key: 'app.resumeLastSession',
            label: '启动时恢复上次会话',
            kind: 'toggle',
            default: true,
          },
          {
            key: 'app.notifyApproval',
            label: '审批请求通知（窗口未聚焦时）',
            kind: 'toggle',
            default: true,
          },
          {
            key: 'app.notifySessionDone',
            label: '会话完成通知（窗口未聚焦时）',
            kind: 'toggle',
            default: true,
          },
          {
            key: 'app.minimizeToTray',
            label: '关闭窗口时最小化到托盘',
            kind: 'toggle',
            default: true,
          },
          {
            key: 'app.autoLaunch',
            label: '开机自启',
            kind: 'toggle',
            default: false,
          },
        ],
      },
      activate() {
        // app-level commands are shell-bound via actionsRef.
      },
    }),
    [],
  );

  if (hostRef.current === undefined) {
    const host = createPluginHost({
      ipc,
      onEvent: (listener) => ipc.onEvent(listener),
      getState: () => stateRef.current,
      loadSetting: async (key) => {
        const value = await ipc.call('storage:get', { key });
        return value as unknown;
      },
      saveSetting: async (key, value) => {
        await ipc.call('storage:set', { key, value });
        // Mirror main-process system prefs so tray/notification/launch
        // behaviors apply immediately.
        if (key.startsWith('app.')) {
          const prefKey = key.slice('app.'.length);
          if (
            prefKey === 'autoLaunch' ||
            prefKey === 'minimizeToTray' ||
            prefKey === 'notifyApproval' ||
            prefKey === 'notifySessionDone'
          ) {
            void ipc.call('system:syncPrefs', { prefs: { [prefKey]: value } });
          }
        }
      },
      notify: (sessionId, text) => {
        setNotices((prev) => {
          const list = [...(prev[sessionId] ?? []), { id: ++noticeSeqRef.current, text }];
          return { ...prev, [sessionId]: list.slice(-3) };
        });
      },
    });
    host.install(appPlugin);
    host.install(commandsPlugin);
    host.install(shortcutsPlugin);
    host.install(themePlugin);
    host.install(statusbarPlugin);
    host.install(contextPlugin);
    host.install(planModePlugin);
    hostRef.current = host;
  }
  const host = hostRef.current;

  useEffect(() => {
    void host.activateAll().then(() => setHostTick((t) => t + 1));
    const unsubscribe = host.subscribe(() => setHostTick((t) => t + 1));
    return unsubscribe;
  }, [host]);

  // ── initial load + event subscription ─────────────────────────────────────
  useEffect(() => {
    let alive = true;

    void ipc
      .call('connection:status', undefined)
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    void ipc
      .call('connection:snapshot', undefined)
      .then((s) => {
        if (!alive) return;
        setSessions([...s.sessions]);
        setWorkspaces([...s.workspaces]);
        setArchivedIds([...s.archivedSessionIds]);
        setSelectedId((prev) => {
          if (prev) return prev;
          // Resume the last used session if it still exists (opt-out via
          // the app.resumeLastSession setting).
          void (async () => {
            const resume = await ipc.call('storage:get', { key: 'app.resumeLastSession' });
            if (resume === false) return;
            const stored = await ipc.call('storage:get', { key: 'app.lastSessionId' });
            if (typeof stored === 'string' && s.sessions.some((x) => x.sessionId === stored)) {
              setSelectedId(stored);
            }
          })();
          return s.sessions[0]?.sessionId;
        });
        setUsage((prev) => {
          const next = { ...prev };
          for (const session of s.sessions) {
            if (session.usage) next[session.sessionId] = { ...(next[session.sessionId] ?? {}), ...session.usage };
          }
          return next;
        });
        setTodos((prev) => {
          const next = { ...prev };
          for (const session of s.sessions) {
            if (session.todos) next[session.sessionId] = [...session.todos];
          }
          return next;
        });
        setPermissions((prev) => {
          const next = { ...prev };
          for (const session of s.sessions) {
            if (session.permissions) next[session.sessionId] = session.permissions;
          }
          return next;
        });
      })
      .catch(() => undefined);
    void ipc
      .call('workspace:list', undefined)
      .then((w) => {
        if (!alive) return;
        setWorkspaces([...w.items]);
        setArchivedIds([...w.archivedSessionIds]);
      })
      .catch(() => undefined);

    const unsubscribe = ipc.onEvent((envelope) => {
      if (!alive) return;
      const event = envelope.payload;
      switch (event.type) {
        case 'connection.status':
          setStatus(event.status);
          if (event.status.state === 'ready') {
            // The mount-time fetch may have run before the handshake
            // completed — reload everything now that the connection is up.
            void ipc
              .call('connection:snapshot', undefined)
              .then((s) => {
                if (!alive) return;
                setSessions([...s.sessions]);
                setWorkspaces([...s.workspaces]);
                setArchivedIds([...s.archivedSessionIds]);
                setSelectedId((prev) => {
          if (prev) return prev;
          // Resume the last used session if it still exists (opt-out via
          // the app.resumeLastSession setting).
          void (async () => {
            const resume = await ipc.call('storage:get', { key: 'app.resumeLastSession' });
            if (resume === false) return;
            const stored = await ipc.call('storage:get', { key: 'app.lastSessionId' });
            if (typeof stored === 'string' && s.sessions.some((x) => x.sessionId === stored)) {
              setSelectedId(stored);
            }
          })();
          return s.sessions[0]?.sessionId;
        });
              })
              .catch(() => undefined);
            void ipc
              .call('workspace:list', undefined)
              .then((w) => {
                if (!alive) return;
                setWorkspaces([...w.items]);
                setArchivedIds([...w.archivedSessionIds]);
              })
              .catch(() => undefined);
          }
          break;
        case 'session.created':
          setSessions((prev) => [event.session, ...prev]);
          break;
        case 'session.updated':
          setSessions((prev) =>
            prev.map((s) =>
              s.sessionId === event.session.sessionId ? { ...s, ...event.session } : s,
            ),
          );
          break;
        case 'session.deleted':
          setSessions((prev) => prev.filter((s) => s.sessionId !== event.sessionId));
          break;
        case 'workspace.changed':
          setWorkspaces((prev) => {
            const idx = prev.findIndex((w) => w.workspaceId === event.workspace.workspaceId);
            if (idx === -1) return [...prev, event.workspace];
            const copy = [...prev];
            copy[idx] = event.workspace;
            return copy;
          });
          break;
        case 'workspace.removed':
          setWorkspaces((prev) => prev.filter((w) => w.workspaceId !== event.workspaceId));
          break;
        case 'workspace.archived':
          setArchivedIds([...event.archivedSessionIds]);
          break;
        case 'session.jobs':
          setJobs((prev) => ({ ...prev, [event.sessionId]: [...event.jobs] }));
          break;
        case 'session.notice':
          setNotices((prev) => {
            const list = [...(prev[event.sessionId] ?? []), { id: ++noticeSeqRef.current, text: event.text }];
            return { ...prev, [event.sessionId]: list.slice(-3) };
          });
          if (event.text === '上下文已压缩') {
            // The host replaced the surface — reload history to reflect it.
            setTimeout(() => {
              if (!alive) return;
              void ipc
                .call('message:history', { sessionId: event.sessionId })
                .then((view) => {
                  if (!alive) return;
                  setMessages((prev) => ({ ...prev, [event.sessionId]: [...view.items] }));
                })
                .catch(() => undefined);
            }, 800);
          }
          break;
        case 'turn.start':
          pendingTurnStartRef.current[event.sessionId] = {
            turn: event.turn,
            startedAt: event.startedAt,
          };
          break;
        case 'session.done': {
          const pending = pendingTurnStartRef.current[event.sessionId];
          const activity = turnActivityStartRef.current[event.sessionId];
          // TEMP DEBUG: track why elapsed sometimes reads 0s.
          console.log(
            '[turn-done]',
            JSON.stringify({
              turn: event.turn,
              endedAt: event.endedAt,
              pending,
              activity,
            }),
          );
          setTurnRecords((prev) => {
            const sessionTurns = { ...(prev[event.sessionId] ?? {}) };
            const startedAt =
              pending !== undefined && pending.turn === event.turn
                ? pending.startedAt
                : activity !== undefined && activity.turn === event.turn
                  ? activity.at
                  : undefined;
            // No observed start (host never broadcasts turn/start; a pure tool
            // turn has no delta either) — never fabricate a 0s duration.
            sessionTurns[event.turn] =
              startedAt === undefined
                ? { startedAt: event.endedAt, endedAt: event.endedAt, valid: false }
                : { startedAt, endedAt: event.endedAt, valid: true };
            return { ...prev, [event.sessionId]: sessionTurns };
          });
          delete pendingTurnStartRef.current[event.sessionId];
          delete turnActivityStartRef.current[event.sessionId];
          break;
        }
        case 'message.delta':
          // First streamed delta of a turn anchors the elapsed time when the
          // turn/start event was not observed.
          if (turnActivityStartRef.current[event.sessionId]?.turn !== event.step.turn) {
            turnActivityStartRef.current[event.sessionId] = {
              turn: event.step.turn,
              at: Date.now(),
            };
          }
          setMessages((prev) => ({
            ...prev,
            [event.sessionId]: applyChatEvent(
              prev[event.sessionId] ?? [],
              event,
              event.sessionId,
            ),
          }));
          break;
        case 'usage.updated':
          setUsage((prev) => ({
            ...prev,
            [event.sessionId]: { ...(prev[event.sessionId] ?? {}), ...event.usage },
          }));
          break;
        case 'context.updated':
          // Merge per-projection parts: a pressure-only or breakdown-only
          // update must not wipe the permissions baseline (and vice versa).
          setPressure((prev) => ({
            ...prev,
            [event.sessionId]: {
              ...(prev[event.sessionId] ?? {}),
              ...(event.info.pressure ?? {}),
            },
          }));
          setPermissions((prev) => ({
            ...prev,
            [event.sessionId]: {
              ...(prev[event.sessionId] ?? {}),
              ...(event.info.permissions ?? {}),
            },
          }));
          break;
        case 'projection.updated':
          if (event.key === 'goal' && event.value !== null && event.value !== undefined) {
            setGoals((prev) => ({
              ...prev,
              [event.sessionId]: event.value as GoalView,
            }));
          }
          if (event.key === 'title') {
            // Live title projection (string | null) → update the session row.
            const title = typeof event.value === 'string' ? event.value : undefined;
            setSessions((prev) =>
              prev.map((s) => (s.sessionId === event.sessionId ? { ...s, title } : s)),
            );
          }
          if (event.key === 'todos') {
            // todo_write projection: whole list or null (turn reset).
            setTodos((prev) => {
              const next = { ...prev };
              if (Array.isArray(event.value)) {
                next[event.sessionId] = event.value as TodoItem[];
              } else {
                delete next[event.sessionId];
              }
              return next;
            });
          }
          break;
        case 'approval.pending': {
          const request: ApprovalRequest = {
            id: event.approvalId,
            sessionId: event.sessionId,
            toolName: event.toolName,
            reason: event.reason,
            rpcId: event.rpcId,
          };
          setApprovals((prev) => ({ ...prev, [event.approvalId]: request }));
          break;
        }
        case 'approval.resolved':
          setApprovals((prev) => {
            const next = { ...prev };
            delete next[event.approvalId];
            return next;
          });
          break;
        case 'question.pending':
          setQuestions((prev) => ({
            ...prev,
            [event.rpcId]: {
              rpcId: event.rpcId,
              sessionId: event.sessionId,
              questions: event.questions,
            },
          }));
          break;
        case 'question.resolved':
          setQuestions((prev) => {
            const next = { ...prev };
            delete next[event.rpcId];
            return next;
          });
          break;
        default:
          setMessages((prev) => {
            const sessionId = (event as { sessionId?: string }).sessionId;
            if (!sessionId) return prev;
            return {
              ...prev,
              [sessionId]: applyChatEvent(prev[sessionId] ?? [], event, sessionId),
            };
          });
      }
    });

    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  const loadModelsForSession = useCallback((sessionId: string | undefined) => {
    if (!sessionId) return () => undefined;
    let cancelled = false;
    let attempts = 0;
    const tryLoad = (): void => {
      if (cancelled || attempts >= 4) return;
      attempts += 1;
      void ipc
        .call('session:models', { sessionId })
        .then((view) => {
          if (!cancelled) setModels(view);
        })
        .catch(() => {
          // agent-busy is transient — retry with backoff.
          if (!cancelled) setTimeout(tryLoad, 1500 * attempts);
        });
    };
    tryLoad();
    return () => {
      cancelled = true;
    };
  }, []);

  // ── per-selection loads ───────────────────────────────────────────────────
  useEffect(() => {
    if (!selectedId) return;
    let alive = true;
    void ipc
      .call('message:history', { sessionId: selectedId })
      .then((view) => {
        if (!alive) return;
        setMessages((prev) => ({ ...prev, [selectedId]: [...view.items] }));
        setHistoryCursors((prev) => ({
          ...prev,
          [selectedId]: { hasMore: view.hasMore, oldestSeq: view.oldestSeq },
        }));
      })
      .catch(() => undefined);
    void ipc
      .call('subagent:list', { parentSessionId: selectedId })
      .then((entries) => alive && setSubagents([...entries]))
      .catch(() => undefined);
    const cancelModels = loadModelsForSession(selectedId);
    // The host rejects `session.models` with `agent-busy` while the session's
    // agent is running — loadModelsForSession retries with backoff.
    return () => {
      alive = false;
      cancelModels();
    };
  }, [selectedId, loadModelsForSession]);

  // ── actions ───────────────────────────────────────────────────────────────

  const newSession = useCallback(async () => {
    try {
      const { sessionId } = await ipc.call('session:create', {});
      setSelectedId(sessionId);
      setMessages((prev) => ({ ...prev, [sessionId]: [] }));
    } catch (error) {
      console.error('create session failed:', error);
    }
  }, []);

  // Bind the app plugin's shell actions.
  useEffect(() => {
    actionsRef.current.newSession = () => newSession();
    actionsRef.current.openSearch = () => {
      setSearchOpen(true);
      setSearchQuery('');
      setSearchResults([]);
    };
  }, [newSession]);

  // Persist the selected session for next launch (resume).
  useEffect(() => {
    if (!selectedId) return;
    void ipc.call('storage:set', { key: 'app.lastSessionId', value: selectedId }).catch(() => undefined);
  }, [selectedId]);

  // ── global keybindings (from feature-shortcuts) ───────────────────────────
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      for (const binding of host.getKeybindings()) {
        if (!matchAccelerator(binding.accelerator, event)) continue;
        if (binding.when && !binding.when(host.ctx)) continue;
        event.preventDefault();
        void host.runCommand(binding.commandId);
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [host]);

  const createWorkspace = useCallback(async () => {
    const path = wsPath.trim();
    if (!path) return;
    try {
      await ipc.call('workspace:create', { path });
      setWsPath('');
    } catch (error) {
      console.error('create workspace failed:', error);
    }
  }, [wsPath]);

  const archiveSession = useCallback(async (sessionId: string) => {
    try {
      const { archivedSessionIds } = await ipc.call('workspace:archiveSession', { sessionId });
      setArchivedIds([...archivedSessionIds]);
    } catch (error) {
      console.error('archive failed:', error);
    }
  }, []);

  const forkSession = useCallback(async (sessionId: string) => {
    try {
      const { sessionId: forkId } = await ipc.call('session:fork', { sessionId });
      setSelectedId(forkId);
      setMessages((prev) => ({ ...prev, [forkId]: [] }));
    } catch (error) {
      console.error('fork failed:', error);
    }
  }, []);

  const pushNotice = useCallback((sessionId: string, text: string) => {
    setNotices((prev) => {
      const list = [...(prev[sessionId] ?? []), { id: ++noticeSeqRef.current, text }];
      return { ...prev, [sessionId]: list.slice(-3) };
    });
  }, []);

  /** Expand / collapse a subagent row and lazily load its transcript (E). */
  const loadSubagentTranscript = useCallback(
    async (agent: SubagentView) => {
      if (!selectedId) return;
      if (agent.mode !== 'continuable' && agent.mode !== 'one-shot') return;
      if (transcripts[agent.id]) {
        setOpenTranscriptId((prev) => (prev === agent.id ? null : agent.id));
        return;
      }
      try {
        const view = await ipc.call('subagent:history', {
          parentSessionId: selectedId,
          childSessionId: agent.id,
          mode: agent.mode,
        });
        setTranscripts((prev) => ({ ...prev, [agent.id]: [...view.items] }));
        setOpenTranscriptId(agent.id);
      } catch (error) {
        console.error('subagent history failed:', error);
        pushNotice(selectedId, '子代理对话加载失败');
      }
    },
    [selectedId, transcripts, pushNotice],
  );

  // ── UX batch actions ───────────────────────────────────────────────────────

  const copyMessage = useCallback((text: string) => {
    void navigator.clipboard.writeText(text).catch(() => undefined);
  }, []);

  /** Regenerate = put the prior user prompt back into the composer (no auto-send). */
  const regenerate = useCallback((userText: string) => {
    setInput(userText);
    historyIndexRef.current = -1;
    setTimeout(() => textareaRef.current?.focus(), 0);
  }, []);

  const reconnect = useCallback(() => {
    void ipc.call('connection:reconnect', undefined).catch(() => undefined);
  }, []);

  // Cmd+P session search (debounced, via the existing session.search RPC).
  const runSearch = useCallback((query: string) => {
    const q = query.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    void ipc
      .call('session:search', { query: q })
      .then((items) => {
        setSearchResults(
          items.map((it) => {
            const session = sessions.find((s) => s.sessionId === it.sessionId);
            return { sessionId: it.sessionId, snippet: it.snippet, title: session?.title };
          }),
        );
      })
      .catch(() => undefined);
  }, [sessions]);

  const onSearchInput = useCallback(
    (query: string) => {
      setSearchQuery(query);
      if (searchTimerRef.current !== undefined) clearTimeout(searchTimerRef.current);
      searchTimerRef.current = setTimeout(() => runSearch(query), 220);
    },
    [runSearch],
  );

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    setSearchQuery('');
    setSearchResults([]);
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    if (searchTimerRef.current !== undefined) clearTimeout(searchTimerRef.current);
  }, []);

  const selectSearchResult = useCallback(
    (sessionId: string) => {
      setSelectedId(sessionId);
      closeSearch();
    },
    [closeSearch],
  );

  // Permission preset switcher (host `/permission <preset>` command).
  const selectedPermissions = useMemo(
    () => (selectedId ? permissions[selectedId] : undefined),
    [permissions, selectedId],
  );

  const createGoal = useCallback(
    async (objective: string) => {
      const trimmed = objective.trim();
      if (!trimmed || !selectedId) return;
      try {
        await ipc.call('goal:create', { sessionId: selectedId, objective: trimmed });
      } catch (error) {
        console.error('create goal failed:', error);
        pushNotice(selectedId, '创建目标失败（连接或传输错误）');
      }
    },
    [selectedId, pushNotice],
  );

  /**
   * Execute a slash-command line against the host command registry (the same
   * `commands.execute` RPC the official GUI uses). Results surface as notices;
   * a compaction that replaced the surface triggers a history reload.
   */
  const runCommand = useCallback(
    async (sessionId: string, line: string) => {
      try {
        const view = await ipc.call('session:command', { sessionId, line });
        if (!view.matched) {
          pushNotice(sessionId, `未知命令：${line}`);
          return;
        }
        // Outcomes render as command cards in the conversation (command/run +
        // command/done events), so no notice-tray duplicate here.
        if (view.result?.kind === 'success' && view.result.sourceEventSeq !== undefined) {
          // The host replaced the surface (e.g. compaction) — reload history.
          setTimeout(() => {
            void ipc
              .call('message:history', { sessionId })
              .then((view2) => {
                setMessages((prev) => ({ ...prev, [sessionId]: [...view2.items] }));
              })
              .catch(() => undefined);
          }, 800);
        }
      } catch (error) {
        console.error('command failed:', error);
        pushNotice(sessionId, '命令执行失败（连接或传输错误）');
      }
    },
    [pushNotice],
  );

  // Permission preset switcher (host `/permission <preset>` command).
  const switchPermission = useCallback(
    (value: string) => {
      if (!selectedId) return;
      void runCommand(selectedId, `/permission ${value}`);
    },
    [selectedId, runCommand],
  );

  // Data maintenance (settings panel).
  const resetLocalSettings = useCallback(async () => {
    if (!window.confirm('确定重置所有本地设置？此操作不可撤销。')) return;
    try {
      await ipc.call('storage:clear', undefined);
      setSettingsOpen(false);
      // Re-mount the renderer so every setting falls back to its default.
      window.location.reload();
    } catch (error) {
      console.error('reset local settings failed:', error);
      pushNotice(selectedId ?? '', '重置失败');
    }
  }, [pushNotice, selectedId]);

  const clearLocalData = useCallback(async () => {
    try {
      // Only runtime caches (session resume), never user preferences.
      await ipc.call('storage:set', { key: 'app.lastSessionId', value: undefined });
      pushNotice(selectedId ?? '', '本地缓存已清空（下次启动不再恢复上次会话）');
    } catch (error) {
      console.error('clear local data failed:', error);
    }
  }, [pushNotice, selectedId]);

  const send = useCallback(async () => {
    const text = input.trim();
    if ((!text && attachments.length === 0) || !selectedId || sending) return;
    setInput('');
    // `/`-prefixed drafts are adjudicated against the host command registry
    // (official GUI behavior); unmatched lines fall back to the model so
    // skills / typos still reach the conversation.
    if (text.startsWith('/') && attachments.length === 0) {
      await runCommand(selectedId, text);
      return;
    }
    // Remember the sent text for ↑ history (dedupe, newest first, cap 50).
    inputHistoryRef.current = [text, ...inputHistoryRef.current.filter((t) => t !== text)].slice(0, 50);
    historyIndexRef.current = -1;
    setSending(true);
    const images = attachments.length > 0 ? attachments : undefined;
    try {
      await ipc.call('message:send', { sessionId: selectedId, text, images });
      setAttachments([]);
    } catch (error) {
      console.error('send failed:', error);
      setInput(text);
    } finally {
      setSending(false);
    }
  }, [input, selectedId, sending, attachments, runCommand]);

  const pickImage = useCallback(async () => {
    try {
      const attachment = await ipc.call('image:pick', undefined);
      if (attachment) setAttachments((prev) => [...prev, attachment]);
    } catch (error) {
      console.error('pick image failed:', error);
    }
  }, []);

  // Paste / drop images from the clipboard or the filesystem (B1).
  const addImageFiles = useCallback(
    (files: readonly File[]) => {
      if (!selectedId || files.length === 0) return;
      void (async () => {
        const accepted: ImageAttachment[] = [];
        for (const file of files) {
          if (file.size > MAX_IMAGE_BYTES) {
            pushNotice(selectedId, `图片过大（超过 5MB）：${file.name}`);
            continue;
          }
          try {
            const buffer = await file.arrayBuffer();
            accepted.push({
              mediaType: file.type || 'image/png',
              name: file.name || '粘贴的图片',
              data: bytesToBase64(buffer),
            });
          } catch (error) {
            console.error('read pasted image failed:', error);
          }
        }
        if (accepted.length > 0) setAttachments((prev) => [...prev, ...accepted]);
      })();
    },
    [selectedId, pushNotice],
  );

  const loadMoreHistory = useCallback(async () => {
    if (!selectedId) return;
    const cursor = historyCursors[selectedId];
    if (!cursor?.hasMore || cursor.oldestSeq === undefined) return;
    // Anchor the reader position before prepending older messages: keep the
    // visible top row stable (GUI pagingAnchor approach, simplified).
    const el = listRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    try {
      const view = await ipc.call('message:history', {
        sessionId: selectedId,
        beforeSeq: cursor.oldestSeq,
      });
      setMessages((prev) => ({
        ...prev,
        [selectedId]: [...view.items, ...(prev[selectedId] ?? [])],
      }));
      setHistoryCursors((prev) => ({
        ...prev,
        [selectedId]: { hasMore: view.hasMore, oldestSeq: view.oldestSeq },
      }));
      requestAnimationFrame(() => {
        const el2 = listRef.current;
        if (el2 !== null && el2.scrollHeight > prevHeight) {
          el2.scrollTop += el2.scrollHeight - prevHeight;
        }
      });
    } catch (error) {
      console.error('load more history failed:', error);
    }
  }, [selectedId, historyCursors]);

  const startRename = useCallback((session: SessionSummary) => {
    setRenamingId(session.sessionId);
    setRenameText(session.title ?? '');
  }, []);

  const commitRename = useCallback(async () => {
    if (!renamingId) return;
    const title = renameText.trim();
    // Empty titles are rejected by the host (`title-invalid`) — keep the
    // editor open instead of failing silently.
    if (title === '') return;
    try {
      await ipc.call('session:rename', { id: renamingId, title });
      setSessions((prev) =>
        prev.map((s) => (s.sessionId === renamingId ? { ...s, title } : s)),
      );
      setRenamingId(null);
    } catch (error) {
      console.error('rename failed:', error);
      // Stay in edit mode so the user can correct the title.
    }
  }, [renamingId, renameText]);

  const respondQuestion = useCallback(
    async (view: QuestionView, answers: { id: string; selected: string[]; custom?: string }[]) => {
      try {
        await ipc.call('question:respond', {
          sessionId: view.sessionId,
          rpcId: view.rpcId,
          answers,
        });
        setQuestions((prev) => {
          const next = { ...prev };
          delete next[view.rpcId];
          return next;
        });
      } catch (error) {
        console.error('question respond failed:', error);
      }
    },
    [],
  );

  const cancel = useCallback(async () => {
    if (!selectedId) return;
    try {
      await ipc.call('message:cancel', { sessionId: selectedId });
    } catch (error) {
      console.error('cancel failed:', error);
    }
  }, [selectedId]);

  const respond = useCallback(async (approval: ApprovalRequest, allow: boolean) => {
    try {
      await ipc.call('approval:respond', {
        sessionId: approval.sessionId,
        approvalId: approval.id,
        rpcId: approval.rpcId,
        allow,
      });
    } catch (error) {
      console.error('approval respond failed:', error);
    }
  }, []);

  const selectModel = useCallback(
    async (provider: string, model: string) => {
      if (!selectedId) return;
      try {
        await ipc.call('session:selectModel', { sessionId: selectedId, provider, model });
        setModels((prev) => (prev ? { ...prev, current: { provider, model } } : prev));
      } catch (error) {
        console.error('select model failed:', error);
      }
    },
    [selectedId],
  );

  const openSettings = useCallback(async () => {
    setSettingsOpen((prev) => !prev);
    if (settings === undefined) {
      try {
        setSettings(await ipc.call('settings:describe', undefined));
      } catch (error) {
        console.error('settings:describe failed:', error);
      }
    }
  }, [settings]);

  const openSettingsDocument = useCallback(async () => {
    try {
      await ipc.call('settings:openDocument', undefined);
    } catch (error) {
      console.error('settings:openDocument failed:', error);
    }
  }, []);

  // ── derived ───────────────────────────────────────────────────────────────

  const selected = useMemo(
    () => sessions.find((s) => s.sessionId === selectedId),
    [sessions, selectedId],
  );
  const selectedMessages = useMemo(
    () => (selectedId ? messages[selectedId] ?? [] : []),
    [messages, selectedId],
  );
  // One global thinking card pinned at the bottom of the whole reply while
  // reasoning streams; it disappears when the final summary lands (all
  // assistant steps settled).
  const thinkingText = useMemo(
    () =>
      selectedMessages
        .filter((m) => m.kind === 'assistant' && !m.done)
        .map((m) => (m.kind === 'assistant' ? m.reasoning : ''))
        .join('\n'),
    [selectedMessages],
  );
  const thinkingVisible = thinkingText.trim() !== '';
  const sessionApprovals = useMemo(
    () => Object.values(approvals).filter((a) => a.sessionId === selectedId),
    [approvals, selectedId],
  );
  const sessionQuestions = useMemo(
    () => Object.values(questions).filter((q) => q.sessionId === selectedId),
    [questions, selectedId],
  );
  const selectedGoal = useMemo(
    () => (selectedId ? goals[selectedId] : undefined),
    [goals, selectedId],
  );
  const selectedJobs = useMemo(
    () => (selectedId ? jobs[selectedId] ?? [] : []),
    [jobs, selectedId],
  );

  // Slash command menu (grouped, collapsible).
  const slashMenuOpen = input.startsWith('/') && Boolean(selectedId);
  const slashMenuRef = useRef<SlashMenuHandle | null>(null);

  const runSlashCommand = useCallback(
    (commandId: string) => {
      setInput('');
      void host.runCommand(commandId);
    },
    [host],
  );

  const insertSkill = useCallback((skillName: string) => {
    setInput(`/${skillName} `);
  }, []);
  const workspaceFilter = useMemo(() => {
    if (!selectedId) return undefined;
    return workspaces.find((w) => w.sessionIds.includes(selectedId));
  }, [workspaces, selectedId]);

  // Sidebar session grouping: by workspace, then ungrouped, then archived.
  const sessionGroups = useMemo(() => {
    const byWs: { ws: WorkspaceView; sessions: SessionSummary[] }[] = [];
    const ungrouped: SessionSummary[] = [];
    const archived: SessionSummary[] = [];
    const used = new Set<string>();
    for (const ws of workspaces) {
      const list = ws.sessionIds
        .map((id) => sessions.find((s) => s.sessionId === id))
        .filter((s): s is SessionSummary => s !== undefined && !archivedIds.includes(s.sessionId));
      list.forEach((s) => used.add(s.sessionId));
      if (list.length > 0) byWs.push({ ws, sessions: list });
    }
    for (const s of sessions) {
      if (archivedIds.includes(s.sessionId)) archived.push(s);
      else if (!used.has(s.sessionId)) ungrouped.push(s);
    }
    return { byWs, ungrouped, archived };
  }, [sessions, workspaces, archivedIds]);

  const [sidebarGroupsOpen, setSidebarGroupsOpen] = useState<Record<string, boolean>>({});
  const toggleSidebarGroup = useCallback((key: string) => {
    setSidebarGroupsOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);
  const sidebarGroupOpen = useCallback(
    (key: string): boolean => sidebarGroupsOpen[key] ?? true,
    [sidebarGroupsOpen],
  );

  // Context pressure banner (UX: proactive compaction suggestion).
  const selectedPressure = useMemo(
    () => (selectedId ? pressure[selectedId] : undefined),
    [pressure, selectedId],
  );
  const pressureRatio =
    selectedPressure && selectedPressure.contextWindow
      ? (selectedPressure.pressureTokens ?? 0) / selectedPressure.contextWindow
      : 0;
  const pressureWarning = pressureRatio >= 0.8;

  // Auto-scroll to the bottom only while the user is already near the bottom
  // (UX: reading history must not be yanked back by new deltas).
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (nearBottomRef.current) {
      el.scrollTo({ top: el.scrollHeight });
    }
  }, [selectedMessages]);

  const onMessagesScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
    nearBottomRef.current = nearBottom;
    setJumpVisible(!nearBottom);
  }, []);

  const jumpToBottom = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight });
    nearBottomRef.current = true;
    setJumpVisible(false);
  }, []);

  // ── render ────────────────────────────────────────────────────────────────

  return (
    <main
      className="shell"
      style={
        {
          '--app-font-size': `${host.ctx.getSetting<string>('app.baseFontSize') || '16'}px`,
          '--font-size-base': `${host.ctx.getSetting<string>('app.baseFontSize') || '16'}px`,
          '--app-line-height': host.ctx.getSetting<string>('app.lineHeight') || '1.7',
          '--font-mono': codeFontValue(host.ctx.getSetting<string>('app.codeFont')),
          '--msg-gap': host.ctx.getSetting<string>('app.messageDensity') === 'compact' ? '8px' : '14px',
          '--msg-pad': host.ctx.getSetting<string>('app.messageDensity') === 'compact' ? '12px' : '20px',
          zoom: `${host.ctx.getSetting<string>('app.uiScale') || '100'}%`,
        } as CSSProperties
      }
    >
      <header>
        <img className="app-logo" src={logoUrl} alt="DSH Desktop" />
        <h1>DSH Desktop</h1>
        <span className={`badge badge-${status.state}`}>{status.state}</span>
        {status.state === 'ready' && status.host && (
          <span className="muted">· dsh web {status.host.version}</span>
        )}
        <span className="header-spacer" />
        <button onClick={() => void openSettings()}>⚙ 设置</button>
      </header>

      {settingsOpen && settings && (
        <div className="settings-overlay" onClick={() => setSettingsOpen(false)}>
          <div className="settings-panel" onClick={(event) => event.stopPropagation()}>
            <div className="settings-head">
              <span className="settings-title">
                <img className="settings-logo" src={logoUrl} alt="" />
                设置
              </span>
              <div>
                {settings.hasDocument && (
                  <button onClick={() => void openSettingsDocument()}>打开配置文件</button>
                )}
                <button onClick={() => setSettingsOpen(false)}>关闭</button>
              </div>
            </div>
            <div className="settings-body">
              <nav className="settings-nav">
                {SETTINGS_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    className={
                      settingsTab === tab.id ? 'settings-nav-item active' : 'settings-nav-item'
                    }
                    onClick={() => setSettingsTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </nav>
              <div className="settings-content">
                {(settingsTab === 'appearance' ||
                  settingsTab === 'launch' ||
                  settingsTab === 'notify') && (
                  <>
                    <div className="panel-title">
                      {SETTINGS_TABS.find((t) => t.id === settingsTab)?.label}
                    </div>
                    {settingsForTab(host.getSettingsSchema(), settingsTab).map((schema) => (
                      <SettingRow
                        key={schema.key}
                        schema={schema}
                        getSetting={(key) => host.getSetting(key)}
                        setSetting={(key, value) => host.ctx.setSetting(key, value)}
                      />
                    ))}
                    {settingsForTab(host.getSettingsSchema(), settingsTab).length === 0 && (
                      <p className="muted">该分类暂无设置项</p>
                    )}
                  </>
                )}
                {settingsTab === 'data' && (
                  <>
                    <div className="panel-title">客户端数据</div>
                    <div className="settings-data-actions">
                      <button
                        title="清除所有本地设置（主题、快捷键、界面偏好），回到默认"
                        onClick={() => void resetLocalSettings()}
                      >
                        重置本地设置
                      </button>
                      <button
                        title="清空本地缓存的会话状态，不影响会话数据本身"
                        onClick={() => void clearLocalData()}
                      >
                        清空本地缓存
                      </button>
                    </div>
                    <p className="muted settings-data-hint">
                      本地设置与偏好保存在本机（userData 目录），不影响 dsh web 宿主与会话数据。
                    </p>
                  </>
                )}
                {settingsTab === 'plugins' && (
                  <>
                    <div className="panel-title">已安装插件（{host.getInstalled().length}）</div>
                    {host.getInstalled().map((plugin) => (
                      <div key={plugin.id} className="plugin-row">
                        <span className="plugin-name">{plugin.id}</span>
                        <span className="plugin-meta">
                          v{plugin.version} · 命令 {plugin.contributes.commands} · 快捷键{' '}
                          {plugin.contributes.keybindings} · 设置 {plugin.contributes.settings} ·
                          面板 {plugin.contributes.panels} · 状态 {plugin.contributes.statusItems}
                        </span>
                      </div>
                    ))}
                  </>
                )}
                {settingsTab === 'host' && (
                  <>
                    <div className="panel-title">dsh web 设置</div>
                    {settings.namespaces.map((ns) => (
                      <details key={ns.ns} className="settings-ns">
                        <summary>
                          <code>{ns.ns}</code>
                          <span className="session-meta">
                            {ns.applies === 'live' ? '即时生效' : '重启生效'}
                            {ns.secrets.length > 0 &&
                              ` · ${ns.secrets.filter((s) => s.set).length}/${ns.secrets.length} 密钥已配置`}
                          </span>
                        </summary>
                        <NamespaceEditor
                          ns={ns}
                          writable={settings.writable}
                          onSaved={async () => {
                            const view = await ipc.call('settings:describe', undefined);
                            setSettings(view);
                          }}
                        />
                      </details>
                    ))}
                    {settings.namespaces.length === 0 && (
                      <p className="muted">没有注册的设置命名空间</p>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="layout">
        <aside className="sidebar">
          <button className="primary" onClick={() => void newSession()}>
            + 新会话
          </button>

          <div className="panel">
            <div className="panel-title">工作区（{workspaces.length}）</div>
            <div className="ws-create">
              <input
                placeholder="目录路径"
                value={wsPath}
                onChange={(event) => setWsPath(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void createWorkspace();
                }}
              />
              <button onClick={() => void createWorkspace()}>添加</button>
            </div>
            <ul className="ws-list">
              {workspaces.map((ws) => (
                <li key={ws.workspaceId}>
                  <span className="ws-title" title={ws.path}>
                    {ws.title}
                  </span>
                  <span className="session-meta">{ws.sessionIds.length}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="panel panel-sessions">
            <div className="panel-title">会话（{sessions.length}）</div>
            <div className="sidebar-session-scroll">
            {sessions.length === 0 && <p className="muted">（无会话）</p>}
            {sessionGroups.byWs.map(({ ws, sessions: list }) => (
              <SidebarSessionGroup
                key={ws.workspaceId}
                title={`${ws.title}（${list.length}）`}
                open={sidebarGroupOpen(`ws:${ws.workspaceId}`)}
                onToggle={() => toggleSidebarGroup(`ws:${ws.workspaceId}`)}
              >
                {list.map((session) => (
                  <SessionRow
                    key={session.sessionId}
                    session={session}
                    selectedId={selectedId}
                    renamingId={renamingId}
                    renameText={renameText}
                    onSelect={setSelectedId}
                    onStartRename={startRename}
                    onRenameChange={setRenameText}
                    onCommitRename={commitRename}
                    onCancelRename={() => setRenamingId(null)}
                    onFork={forkSession}
                    onArchive={archiveSession}
                    showActions
                  />
                ))}
              </SidebarSessionGroup>
            ))}
            {sessionGroups.ungrouped.length > 0 && (
              <SidebarSessionGroup
                key="ungrouped"
                title={`其他（${sessionGroups.ungrouped.length}）`}
                open={sidebarGroupOpen('ungrouped')}
                onToggle={() => toggleSidebarGroup('ungrouped')}
              >
                {sessionGroups.ungrouped.map((session) => (
                  <SessionRow
                    key={session.sessionId}
                    session={session}
                    selectedId={selectedId}
                    renamingId={renamingId}
                    renameText={renameText}
                    onSelect={setSelectedId}
                    onStartRename={startRename}
                    onRenameChange={setRenameText}
                    onCommitRename={commitRename}
                    onCancelRename={() => setRenamingId(null)}
                    onFork={forkSession}
                    onArchive={archiveSession}
                    showActions
                  />
                ))}
              </SidebarSessionGroup>
            )}
            {sessionGroups.archived.length > 0 && (
              <SidebarSessionGroup
                key="archived"
                title={`已归档（${sessionGroups.archived.length}）`}
                open={sidebarGroupOpen('archived')}
                onToggle={() => toggleSidebarGroup('archived')}
              >
                {sessionGroups.archived.map((session) => (
                  <SessionRow
                    key={session.sessionId}
                    session={session}
                    selectedId={selectedId}
                    renamingId={renamingId}
                    renameText={renameText}
                    onSelect={setSelectedId}
                    onStartRename={startRename}
                    onRenameChange={setRenameText}
                    onCommitRename={commitRename}
                    onCancelRename={() => setRenamingId(null)}
                    onFork={forkSession}
                    onArchive={archiveSession}
                    showActions={false}
                  />
                ))}
              </SidebarSessionGroup>
            )}
            </div>
          </div>
        </aside>

        <section className="chat">
          {!selected ? (
            <p className="muted placeholder">
              {status.state === 'ready'
                ? '选择或新建一个会话'
                : status.detail ?? status.state}
            </p>
          ) : (
            <>
              {status.state === 'disconnected' && (
                <div className="conn-banner">
                  <span>连接已断开{status.detail ? `：${status.detail}` : ''}</span>
                  <button onClick={reconnect}>重连</button>
                </div>
              )}
              <div className="chat-header">
                <span className="chat-title">
                  {selected.title ?? selected.sessionId.slice(0, 12)}
                  {workspaceFilter ? ` · ${workspaceFilter.title}` : ''}
                </span>
                <div className="chat-header-right">
                  {host.getPanels('header-actions').map((panel) => (
                    <panel.Component key={panel.id} ctx={host.ctx} />
                  ))}
                  <button
                    className={`subagent-toggle${subagentsOpen ? ' active' : ''}`}
                    onClick={() => setSubagentsOpen((prev) => !prev)}
                    title="子代理（可收纳）"
                  >
                    子代理{subagents.length > 0 ? ` ${subagents.length}` : ''}
                    <span className="chevron">{subagentsOpen ? '▾' : '▸'}</span>
                  </button>
                  {models && models.models.length > 0 ? (
                  <select
                    className="model-select"
                    // Options carry `provider::model` composite values; match
                    // the current selection against the same format so the
                    // dropdown always displays the active model.
                    value={`${models.current.provider}::${models.current.model}`}
                    onChange={(event) => {
                      const [provider, ...rest] = event.target.value.split('::');
                      if (provider === undefined) return;
                      const model = rest.join('::');
                      void selectModel(provider, model);
                    }}
                  >
                    {(() => {
                      const current = `${models.current.provider}::${models.current.model}`;
                      const hasCurrent = models.models.some(
                        (m) => `${m.provider}::${m.model}` === current,
                      );
                      const options = hasCurrent
                        ? models.models
                        : [
                            {
                              provider: models.current.provider,
                              model: models.current.model,
                              providerName: models.current.provider,
                              modelName: models.current.model,
                            },
                            ...models.models,
                          ];
                      return options.map((m) => (
                        <option key={`${m.provider}::${m.model}`} value={`${m.provider}::${m.model}`}>
                          {m.providerName} / {m.modelName}
                        </option>
                      ));
                    })()}
                  </select>
                ) : (
                  <select
                    className="model-select"
                    value="current"
                    onChange={(event) => {
                      if (event.target.value === 'reload') {
                        void loadModelsForSession(selectedId);
                      }
                    }}
                  >
                    <option value="current">
                      {status.host
                        ? `${status.host.provider ?? ''}/${status.host.model ?? ''}`
                        : '模型（目录未加载）'}
                    </option>
                    <option value="reload">刷新模型目录…</option>
                  </select>
                )}
                </div>

                {subagentsOpen && (
                  <div className="subagent-dropdown">
                    <div className="subagent-dropdown-title">子代理（{subagents.length}）</div>
                    {subagents.length === 0 ? (
                      <p className="muted subagent-dropdown-empty">暂无子代理</p>
                    ) : (
                      subagents.map((agent) => (
                        <div key={agent.id} className="subagent-entry">
                          <div className="subagent-row" title={agent.id}>
                            <span className="subagent-row-label">
                              {agent.label ?? agent.id.slice(0, 12)}
                            </span>
                            <span
                              className={agent.activity === 'running' ? 'dot' : 'subagent-idle'}
                              title={agent.activity}
                            />
                            <button
                              className="subagent-view"
                              title={openTranscriptId === agent.id ? '收起对话' : '查看对话'}
                              onClick={() => void loadSubagentTranscript(agent)}
                            >
                              {openTranscriptId === agent.id ? '▾' : '对话'}
                            </button>
                          </div>
                          {openTranscriptId === agent.id && (
                            <div className="subagent-transcript">
                              {(transcripts[agent.id] ?? []).length === 0 ? (
                                <p className="muted">（暂无消息）</p>
                              ) : (
                                (transcripts[agent.id] ?? []).map((item, index) => (
                                  <MessageNode
                                    key={item.itemId}
                                    item={item}
                                    index={index}
                                    items={transcripts[agent.id] ?? []}
                                    turnRecords={undefined}
                                    onCopy={copyMessage}
                                    onRegenerate={() => undefined}
                                  />
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              <ChatView
                sessionId={selected.sessionId}
                items={selectedMessages}
                hasMore={historyCursors[selected.sessionId]?.hasMore === true}
                turnRecords={turnRecords[selected.sessionId]}
                jumpVisible={jumpVisible}
                onLoadMore={() => void loadMoreHistory()}
                onCopy={copyMessage}
                onRegenerate={regenerate}
                onMessagesScroll={onMessagesScroll}
                onJumpToBottom={jumpToBottom}
                listRef={listRef}
              />

              {sessionApprovals.map((approval) => (
                <div key={approval.id} className="approval">
                  <div>
                    <strong>工具审批</strong> {approval.toolName}
                    {approval.reason ? ` — ${approval.reason}` : ''}
                  </div>
                  <div className="approval-actions">
                    <button onClick={() => void respond(approval, true)}>允许一次</button>
                    <button onClick={() => void respond(approval, false)}>拒绝</button>
                  </div>
                </div>
              ))}

              {sessionQuestions.map((view) => (
                <QuestionCard key={view.rpcId} view={view} onRespond={respondQuestion} />
              ))}

              <TasksPanel
                goal={selectedGoal}
                todos={selectedId ? todos[selectedId] : undefined}
                jobs={selectedJobs}
                open={tasksOpen}
                onToggle={() => setTasksOpen((v) => !v)}
                onCreateGoal={createGoal}
              />

              {pressureWarning && (
                <div className="pressure-banner">
                  <span>
                    ⚠ 上下文压力 {Math.round(pressureRatio * 100)}%（接近上限，建议压缩）
                  </span>
                  <button onClick={() => void runCommand(selected.sessionId, '/compact')}>
                    立即压缩
                  </button>
                </div>
              )}

              <div
                className="composer"
                onDragOver={(event) => {
                  if ([...event.dataTransfer.items].some((it) => it.kind === 'file')) {
                    event.preventDefault();
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const files = [...(event.dataTransfer?.files ?? [])].filter((f) =>
                    f.type.startsWith('image/'),
                  );
                  addImageFiles(files);
                }}
              >
                {attachments.length > 0 && (
                  <div className="attachments">
                    {attachments.map((att, index) => (
                      <div key={`${att.name}-${index}`} className="attachment-thumb" title={att.name}>
                        <img
                          src={`data:${att.mediaType};base64,${att.data}`}
                          alt={att.name}
                          loading="lazy"
                        />
                        <span className="attachment-name">{att.name}</span>
                        <button
                          className="attachment-remove"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((_, i) => i !== index))
                          }
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {slashMenuOpen && (
                  <SlashCommandMenu
                    ref={slashMenuRef}
                    ctx={host.ctx}
                    query={input}
                    onRunCommand={runSlashCommand}
                    onInsertSkill={insertSkill}
                  />
                )}
                <textarea
                  ref={textareaRef}
                  value={input}
                  placeholder={isPlanMode(host.ctx) ? '计划模式：描述你的计划…（/ 打开命令）' : '输入消息…（/ 打开命令，可粘贴/拖入图片）'}
                  onChange={(event) => {
                    setInput(event.target.value);
                    if (historyIndexRef.current !== -1) historyIndexRef.current = -1;
                  }}
                  onPaste={(event) => {
                    const files = [...(event.clipboardData?.items ?? [])]
                      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
                      .map((it) => it.getAsFile())
                      .filter((f): f is File => f !== null);
                    if (files.length > 0) {
                      event.preventDefault();
                      addImageFiles(files);
                    }
                  }}
                  onKeyDown={(event) => {
                    // IME composition (Chinese/Japanese input): let the input
                    // method handle keys — Enter confirms candidates and must
                    // NOT send the message.
                    if (event.nativeEvent.isComposing) return;
                    if (slashMenuOpen && slashMenuRef.current?.handleKey(event.nativeEvent)) {
                      return;
                    }
                    // ↑/↓ input history (B2).
                    if (event.key === 'ArrowUp' && !event.shiftKey) {
                      const history = inputHistoryRef.current;
                      if (history.length > 0 && (input === '' || historyIndexRef.current !== -1)) {
                        event.preventDefault();
                        const idx =
                          historyIndexRef.current === -1
                            ? 0
                            : Math.min(historyIndexRef.current + 1, history.length - 1);
                        historyIndexRef.current = idx;
                        setInput(history[idx] ?? '');
                        return;
                      }
                    }
                    if (event.key === 'ArrowDown' && historyIndexRef.current !== -1) {
                      event.preventDefault();
                      const next = historyIndexRef.current - 1;
                      if (next < 0) {
                        historyIndexRef.current = -1;
                        setInput('');
                      } else {
                        historyIndexRef.current = next;
                        setInput(inputHistoryRef.current[next] ?? '');
                      }
                      return;
                    }
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                />
                <div className="composer-actions">
                  <select
                    className="permission-select"
                    value={selectedPermissions?.currentValue ?? ''}
                    onChange={(event) => switchPermission(event.target.value)}
                    title="执行命令的权限预设（切换即对当前会话生效）"
                  >
                    {!selectedPermissions?.currentValue && (
                      <option value="" disabled>
                        权限…
                      </option>
                    )}
                    {(selectedPermissions?.options ?? []).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                  <div className="composer-hints">
                    <span>/ 命令与技能</span>
                    <span>↑ 历史</span>
                    <span>⇧⏎ 换行</span>
                    <span>Ctrl/Cmd+V 粘贴图片</span>
                  </div>
                  <div className="composer-actions-right">
                    <button title="添加图片" onClick={() => void pickImage()}>
                      📎
                    </button>
                    {selected.running && (
                      <button onClick={() => void cancel()}>停止</button>
                    )}
                    <button
                      className="primary"
                      disabled={(!input.trim() && attachments.length === 0) || sending}
                      onClick={() => void send()}
                    >
                      发送
                    </button>
                  </div>
                </div>
              </div>

              {(notices[selected.sessionId] ?? []).length > 0 && (
                <div className="notice-strip">
                  {(notices[selected.sessionId] ?? []).map((notice) => (
                    <span key={notice.id} className="notice-item">
                      {notice.text}
                    </span>
                  ))}
                </div>
              )}
              <UsageBar usage={usage[selected.sessionId]} />
            </>
          )}
        </section>
      </div>

      {/* plugin overlay panels (e.g. the command palette) */}
      {host.getPanels('overlay').map((panel) => (
        <panel.Component key={panel.id} ctx={host.ctx} />
      ))}

      {/* session search (Cmd+P) */}
      {searchOpen && (
        <div className="palette-overlay" onClick={closeSearch}>
          <div className="search-panel" onClick={(event) => event.stopPropagation()}>
            <input
              className="search-input"
              placeholder="搜索会话内容…（Esc 关闭）"
              value={searchQuery}
              autoFocus
              onChange={(event) => onSearchInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  closeSearch();
                } else if (event.key === 'Enter' && searchResults.length > 0) {
                  event.preventDefault();
                  const first = searchResults[0];
                  if (first) selectSearchResult(first.sessionId);
                }
              }}
            />
            <ul className="search-results">
              {searchQuery.trim() === '' && (
                <li className="search-empty muted">输入关键词搜索历史会话</li>
              )}
              {searchQuery.trim() !== '' && searchResults.length === 0 && (
                <li className="search-empty muted">无匹配结果</li>
              )}
              {searchResults.map((hit) => (
                <li key={hit.sessionId}>
                  <button
                    className="search-hit"
                    onClick={() => selectSearchResult(hit.sessionId)}
                    title={hit.sessionId}
                  >
                    <span className="search-hit-title">
                      {hit.title ?? hit.sessionId.slice(0, 12)}
                    </span>
                    <span className="search-hit-snippet">{hit.snippet}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* status bar (feature-statusbar) */}
      <StatusBar ctx={host.ctx} items={host.getStatusItems()} />
    </main>
  );
}

function SidebarSessionGroup({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="sidebar-group">
      <button className="sidebar-group-head" onClick={onToggle} title={open ? '收起' : '展开'}>
        <span className="sidebar-group-chevron">{open ? '▾' : '▸'}</span>
        <span className="sidebar-group-title">{title}</span>
      </button>
      {open && <ul className="sidebar-group-list">{children}</ul>}
    </div>
  );
}

function SessionRow({
  session,
  selectedId,
  renamingId,
  renameText,
  onSelect,
  onStartRename,
  onRenameChange,
  onCommitRename,
  onCancelRename,
  onFork,
  onArchive,
  showActions,
}: {
  session: SessionSummary;
  selectedId: string | undefined;
  renamingId: string | null;
  renameText: string;
  onSelect: (id: string) => void;
  onStartRename: (session: SessionSummary) => void;
  onRenameChange: (text: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onFork: (sessionId: string) => void;
  onArchive: (sessionId: string) => void;
  showActions: boolean;
}) {
  const isRenaming = renamingId === session.sessionId;
  return (
    <li className={session.sessionId === selectedId ? 'session-row active' : 'session-row'}>
      <button
        className="session-select"
        onClick={() => onSelect(session.sessionId)}
        onDoubleClick={() => onStartRename(session)}
        title={session.sessionId}
      >
        {isRenaming ? (
          <input
            className="rename-input"
            value={renameText}
            autoFocus
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => onRenameChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void onCommitRename();
              if (event.key === 'Escape') onCancelRename();
            }}
            onBlur={() => void onCommitRename()}
          />
        ) : (
          <>
            <span className="session-title">
              {session.title ?? session.sessionId.slice(0, 12)}
            </span>
            {session.running && <span className="dot" title="running" />}
          </>
        )}
      </button>
      {showActions && (
        <>
          <button
            className="archive"
            title="分叉（基于该会话创建新会话）"
            onClick={() => void onFork(session.sessionId)}
          >
            ⑂
          </button>
          <button
            className="archive"
            title="归档"
            onClick={() => void onArchive(session.sessionId)}
          >
            ⤓
          </button>
        </>
      )}
    </li>
  );
}

function QuestionCard({
  view,
  onRespond,
}: {
  view: QuestionView;
  onRespond: (view: QuestionView, answers: { id: string; selected: string[]; custom?: string }[]) => void;
}) {
  const [selection, setSelection] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});

  const toggle = (questionId: string, label: string, multi: boolean): void => {
    setSelection((prev) => {
      const current = prev[questionId] ?? [];
      if (multi) {
        return {
          ...prev,
          [questionId]: current.includes(label)
            ? current.filter((l) => l !== label)
            : [...current, label],
        };
      }
      return { ...prev, [questionId]: current.includes(label) ? [] : [label] };
    });
  };

  const submit = (): void => {
    onRespond(
      view,
      view.questions.map((q) => ({
        id: q.id,
        selected: selection[q.id] ?? [],
        custom: custom[q.id]?.trim() || undefined,
      })),
    );
  };

  const multiCount = view.questions.filter((q) => q.multiSelect === true).length;
  const unanswered = view.questions.filter((q) => (selection[q.id] ?? []).length === 0).length;

  return (
    <div className="question-card">
      <div className="question-head">
        <span className="question-eyebrow">需要你回答</span>
        {view.questions.length > 1 && (
          <span className="question-progress">
            {view.questions.length - unanswered}/{view.questions.length}
          </span>
        )}
      </div>
      {view.questions.map((q, qi) => {
        const multi = q.multiSelect === true;
        const selected = selection[q.id] ?? [];
        const hasOptions = (q.options ?? []).length > 0;
        return (
          <div key={q.id} className="question-item">
            {q.header && <div className="question-header">{q.header}</div>}
            <div className="question-text">{q.question}</div>
            {q.detail && <div className="question-detail">{q.detail}</div>}
            {multi && hasOptions && (
              <div className="question-hint">可多选</div>
            )}
            {hasOptions ? (
              <div className="question-options">
                {q.options!.map((option, oi) => {
                  const active = selected.includes(option.label);
                  return (
                    <button
                      key={option.label}
                      className={active ? 'question-option active' : 'question-option'}
                      onClick={() => toggle(q.id, option.label, multi)}
                    >
                      {multi ? (
                        <span className={active ? 'q-check checked' : 'q-check'}>
                          {active ? '✓' : ''}
                        </span>
                      ) : (
                        <span className={active ? 'q-number checked' : 'q-number'}>
                          {active ? '✓' : oi + 1}
                        </span>
                      )}
                      <span className="q-option-copy">
                        <span className="q-option-label">{option.label}</span>
                        {option.description && (
                          <span className="q-option-desc">{option.description}</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            {!hasOptions && qi === view.questions.length - 1 && (
              <textarea
                className="question-custom"
                placeholder="输入回答…"
                rows={2}
                value={custom[q.id] ?? ''}
                onChange={(event) =>
                  setCustom((prev) => ({ ...prev, [q.id]: event.target.value }))
                }
              />
            )}
            {hasOptions && (
              <input
                className="question-custom-inline"
                placeholder="其他（可选）…"
                value={custom[q.id] ?? ''}
                onChange={(event) =>
                  setCustom((prev) => ({ ...prev, [q.id]: event.target.value }))
                }
              />
            )}
          </div>
        );
      })}
      <div className="question-actions">
        <button
          className="primary"
          onClick={submit}
          disabled={unanswered > 0 && multiCount === 0}
          title={unanswered > 0 && multiCount === 0 ? '还有未回答的问题' : undefined}
        >
          提交回答
        </button>
      </div>
    </div>
  );
}

// ── usage formatting (sessionStats/tokenUsage, mirrors the official GUI) ──

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.round(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function UsageBar({ usage }: { usage: UsageStats | undefined }) {
  if (!usage || (usage.turns === undefined && usage.steps === undefined && usage.llmMs === undefined && usage.uncachedInputTokens === undefined)) {
    return null;
  }
  const parts: string[] = [];
  if (usage.turns !== undefined || usage.steps !== undefined) {
    parts.push(`${usage.turns ?? 0} 轮 · ${usage.steps ?? 0} 步`);
  }
  if (usage.llmMs !== undefined || usage.toolMs !== undefined) {
    parts.push(
      `${usage.llmMs !== undefined ? `LLM ${formatDuration(usage.llmMs)}` : 'LLM —'}` +
        ` · 工具 ${usage.toolMs !== undefined ? formatDuration(usage.toolMs) : '—'}`,
    );
  }
  if (
    usage.ttftMs !== undefined &&
    usage.ttftSteps !== undefined &&
    usage.ttftSteps > 0 &&
    usage.decodeMs !== undefined &&
    usage.decodeMs > 0 &&
    usage.decodeTokens !== undefined
  ) {
    const ttftAvg = usage.ttftMs / usage.ttftSteps / 1000;
    const tokPerSec = usage.decodeTokens / (usage.decodeMs / 1000);
    parts.push(`首 token 平均 ${ttftAvg.toFixed(1)}s · ${tokPerSec.toFixed(0)} tok/s`);
  }
  const cacheRead = usage.cacheReadTokens ?? 0;
  const uncached = usage.uncachedInputTokens ?? 0;
  if (cacheRead > 0 || uncached > 0) {
    parts.push(`缓存命中 ${Math.round((cacheRead / (cacheRead + uncached)) * 100)}%`);
  }
  if (usage.uncachedInputTokens !== undefined || usage.cacheReadTokens !== undefined) {
    const total = (usage.uncachedInputTokens ?? 0) + (usage.cacheReadTokens ?? 0);
    parts.push(
      `输入 ${formatTokens(total)} · 输出 ${formatTokens(usage.outputTokens ?? 0)}`,
    );
  }
  if (parts.length === 0) return null;
  return (
    <div className="usage-bar">
      {parts.map((part, index) => (
        <span key={index} className="usage-item">
          {part}
        </span>
      ))}
    </div>
  );
}

// ── restored components (TasksPanel / SettingRow / NamespaceEditor) ─────────

/**
 * Collapsible task dock above the composer (GUI GoalBar-style): one line with
 * the goal / todos / jobs summary; expanded shows the goal, an inline goal
 * creator, the todo checklist, and background jobs.
 */
function TasksPanel({
  goal,
  todos,
  jobs,
  open,
  onToggle,
  onCreateGoal,
}: {
  goal: GoalView | undefined;
  todos: readonly TodoItem[] | undefined;
  jobs: readonly JobView[];
  open: boolean;
  onToggle: () => void;
  onCreateGoal: (objective: string) => Promise<void>;
}) {
  const [goalText, setGoalText] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const list = todos ?? [];
  const done = list.filter((t) => t.status === 'completed').length;
  const runningJobs = jobs.filter((j) => j.status === 'running').length;
  const goalActive = goal !== undefined && goal.state !== 'completed' && goal.state !== 'failed';

  useEffect(() => {
    if (!open) return;
    const live = jobs.some((j) => j.status === 'running' || j.status === 'stopping');
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open, jobs]);

  const jobDuration = (job: JobView): string => {
    const end =
      job.status === 'running' || job.status === 'stopping' ? now : (job.finishedAt ?? job.startedAt);
    const totalSec = Math.round(Math.max(0, end - job.startedAt) / 1000);
    if (totalSec >= 3600) return `${Math.floor(totalSec / 3600)}h ${Math.floor((totalSec % 3600) / 60)}m`;
    if (totalSec >= 60) return `${Math.floor(totalSec / 60)}m ${totalSec % 60}s`;
    return `${totalSec}s`;
  };

  const summaryParts: string[] = [];
  if (goal) {
    summaryParts.push(goalActive ? `目标：${goal.objective}` : `目标（${goal.state}）`);
  } else {
    summaryParts.push('无目标');
  }
  if (list.length > 0) summaryParts.push(`待办 ${done}/${list.length}`);
  if (jobs.length > 0) {
    summaryParts.push(runningJobs > 0 ? `${runningJobs} 个任务运行中` : `${jobs.length} 个后台任务`);
  }

  const submitGoal = (): void => {
    if (!goalText.trim()) return;
    void onCreateGoal(goalText.trim()).then(() => setGoalText(''));
  };

  return (
    <div className="tasks">
      <button className="tasks-bar" onClick={onToggle} title={open ? '收起' : '展开'}>
        <span className="tasks-chevron">{open ? '▾' : '▸'}</span>
        <span className="tasks-label">任务</span>
        <span className="tasks-summary">{summaryParts.join(' · ')}</span>
      </button>
      {open && (
        <div className="tasks-body">
          {goal && (
            <div className="tasks-section">
              <div className="tasks-section-title">目标</div>
              <div className="goal-objective">{goal.objective}</div>
              <div className="session-meta">
                状态: {goal.state}
                {goal.maxGoalRounds !== undefined
                  ? ` · 轮次 ${goal.completedRounds ?? 0}/${goal.maxGoalRounds}`
                  : ''}
              </div>
            </div>
          )}
          <div className="tasks-section">
            <div className="tasks-section-title">{goal ? '更新目标' : '设置目标'}</div>
            <div className="tasks-goal-create">
              <input
                placeholder="输入目标，Enter 创建…"
                value={goalText}
                onChange={(event) => setGoalText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') submitGoal();
                }}
              />
              <button className="primary" disabled={!goalText.trim()} onClick={submitGoal}>
                创建
              </button>
            </div>
          </div>
          {list.length > 0 && (
            <div className="tasks-section">
              <div className="tasks-section-title">待办（{done}/{list.length}）</div>
              <ul className="todo-list">
                {list.map((t) => (
                  <li key={t.content} className={`todo-item todo-${t.status}`}>
                    <span className="todo-check">
                      {t.status === 'completed' ? '☑' : t.status === 'in_progress' ? '◐' : '☐'}
                    </span>
                    <span className="todo-content">{t.content}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {jobs.length > 0 && (
            <div className="tasks-section">
              <div className="tasks-section-title">后台任务（{jobs.length}）</div>
              {jobs.map((job) => (
                <div key={job.id} className="job">
                  <span className="job-label">
                    <code>{job.kind}</code> {job.label}
                  </span>
                  <span className={`job-status job-${job.status}`}>
                    {job.status}
                    {job.detail ? ` · ${job.detail}` : ''}
                  </span>
                  <span
                    className="job-duration"
                    title={
                      job.status === 'running' || job.status === 'stopping'
                        ? `已运行 ${jobDuration(job)}`
                        : `耗时 ${jobDuration(job)}`
                    }
                  >
                    {jobDuration(job)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** One settings row: label + control (select / toggle / text / textarea). */
function SettingRow({
  schema,
  getSetting,
  setSetting,
}: {
  schema: SettingSchema;
  getSetting: (key: string) => unknown;
  setSetting: (key: string, value: unknown) => Promise<void>;
}) {
  return (
    <div className="local-setting">
      <span className="local-setting-label">{schema.label}</span>
      {schema.kind === 'select' && (
        <select
          className="model-select"
          value={String(getSetting(schema.key))}
          onChange={(event) => void setSetting(schema.key, event.target.value)}
        >
          {(schema.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
      {schema.kind === 'toggle' && (
        <input
          type="checkbox"
          checked={Boolean(getSetting(schema.key))}
          onChange={(event) => void setSetting(schema.key, event.target.checked)}
        />
      )}
      {schema.kind === 'text' && (
        <input
          className="question-custom"
          value={String(getSetting(schema.key))}
          onChange={(event) => void setSetting(schema.key, event.target.value)}
        />
      )}
      {schema.kind === 'textarea' && (
        <textarea
          className="setting-textarea"
          rows={3}
          value={String(getSetting(schema.key))}
          onChange={(event) => void setSetting(schema.key, event.target.value)}
        />
      )}
    </div>
  );
}

/**
 * Inline editor for one dsh-web settings namespace: renders scalar leaves of
 * the resolved value as inputs; saving sends path-addressed `set` ops via
 * `settings.mutate` (arrays and nested objects stay read-only).
 */
function NamespaceEditor({
  ns,
  writable,
  onSaved,
}: {
  ns: SettingsNamespaceView;
  writable: boolean;
  onSaved: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const leaves = useMemo(() => {
    const out: { path: string[]; value: unknown }[] = [];
    const walk = (value: unknown, prefix: string[]): void => {
      if (value === null || typeof value !== 'object') {
        out.push({ path: prefix, value });
        return;
      }
      if (Array.isArray(value)) return; // arrays are read-only here
      for (const [k, v] of Object.entries(value)) walk(v, [...prefix, k]);
    };
    walk(ns.value, []);
    return out;
  }, [ns.value]);

  const startEdit = (): void => {
    const initial: Record<string, string> = {};
    for (const leaf of leaves) initial[leaf.path.join('.')] = String(leaf.value ?? '');
    setDraft(initial);
    setError(undefined);
    setEditing(true);
  };

  const save = async (): Promise<void> => {
    setSaving(true);
    setError(undefined);
    try {
      const ops = leaves.flatMap((leaf) => {
        const key = leaf.path.join('.');
        const raw = draft[key] ?? '';
        const prev = leaf.value;
        if (prev === null || prev === undefined) return [];
        if (String(prev) === raw) return [];
        let value: unknown = raw;
        if (typeof prev === 'number' && raw.trim() !== '') value = Number(raw);
        if (typeof prev === 'boolean') value = raw === 'true';
        return [{ op: 'set' as const, path: leaf.path, value }];
      });
      if (ops.length === 0) {
        setEditing(false);
        return;
      }
      await ipc.call('settings:mutate', { ns: ns.ns, ops, expectedRevision: ns.revision });
      setEditing(false);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ns-editor">
      {!editing ? (
        <>
          <pre className="ns-value">{JSON.stringify(ns.value, null, 2)}</pre>
          <div className="ns-actions">
            {writable && (
              <button className="ns-edit-btn" onClick={startEdit}>
                编辑
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="ns-fields">
            {leaves.map((leaf) => {
              const key = leaf.path.join('.');
              return (
                <label key={key} className="ns-field">
                  <code>{key}</code>
                  <input
                    value={draft[key] ?? ''}
                    onChange={(event) => setDraft((prev) => ({ ...prev, [key]: event.target.value }))}
                  />
                </label>
              );
            })}
          </div>
          {error && <div className="error">⚠ {error}</div>}
          <div className="ns-actions">
            <button className="ns-edit-btn" onClick={() => setEditing(false)} disabled={saving}>
              取消
            </button>
            <button className="primary" onClick={() => void save()} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
