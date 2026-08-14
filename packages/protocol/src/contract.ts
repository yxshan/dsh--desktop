/**
 * The full IPC contract: one entry per channel, with its request/response types.
 * Main implements it; renderer consumes it through `createIpcInvoker`.
 * Single source of truth — any drift between processes is a compile error.
 *
 * NOTE: there is no session delete channel — the v1 API has no session delete
 * method (only workspace.delete / workspace.archiveSession); removal surfaces
 * later (M3 workspace panel).
 */
import { IpcChannels } from './channels.js';
import type {
  ApprovalRespondInput,
  ChatHistoryView,
  CommandExecuteView,
  SkillView,
  ConnectionSnapshot,
  ConnectionStatus,
  ImageAttachment,
  QuestionRespondInput,
  SessionModelsView,
  SessionSummary,
  SettingsNamespaceView,
  SettingsView,
  SubagentView,
  WorkspaceView,
} from './types.js';

export interface FsEntry {
  name: string;
  isDirectory: boolean;
}

/** One `session.search` hit (wire `SessionSearchItem` projection). */
export interface SessionSearchHit {
  sessionId: string;
  /** Plain-text excerpt around the strongest matching visible message. */
  snippet: string;
}

export interface IpcContract {
  [IpcChannels.connectionStatus]: { request: void; response: ConnectionStatus };
  [IpcChannels.connectionSnapshot]: { request: void; response: ConnectionSnapshot };
  [IpcChannels.connectionReconnect]: { request: void; response: { restarted: true } };

  [IpcChannels.sessionList]: { request: { search?: string }; response: readonly SessionSummary[] };
  [IpcChannels.sessionSearch]: {
    request: { query: string };
    response: readonly SessionSearchHit[];
  };
  [IpcChannels.sessionCreate]: {
    request: { cwd?: string };
    response: { sessionId: string };
  };
  [IpcChannels.sessionRename]: {
    request: { id: string; title: string };
    response: { title: string; seq: number };
  };
  [IpcChannels.sessionFork]: {
    request: { sessionId: string; atSeq?: number };
    response: { sessionId: string };
  };
  [IpcChannels.sessionCommand]: {
    request: { sessionId: string; line: string };
    response: CommandExecuteView;
  };

  [IpcChannels.messageSend]: {
    request: { sessionId: string; text: string; images?: readonly ImageAttachment[] };
    response: { accepted: true };
  };
  [IpcChannels.messageCancel]: {
    request: { sessionId: string };
    response: { accepted: true };
  };
  [IpcChannels.messageHistory]: {
    request: { sessionId: string; beforeSeq?: number };
    response: ChatHistoryView;
  };

  [IpcChannels.approvalRespond]: {
    request: ApprovalRespondInput;
    response: { accepted: true };
  };

  [IpcChannels.questionRespond]: {
    request: QuestionRespondInput;
    response: { accepted: true };
  };

  [IpcChannels.skillList]: {
    request: { sessionId: string };
    response: { skills: readonly SkillView[] };
  };

  [IpcChannels.imagePick]: {
    request: void;
    response: ImageAttachment | null;
  };

  [IpcChannels.storageGet]: {
    request: { key: string };
    response: unknown;
  };
  [IpcChannels.storageSet]: {
    request: { key: string; value: unknown };
    response: { saved: true };
  };
  [IpcChannels.storageClear]: {
    request: void;
    response: { cleared: true };
  };
  [IpcChannels.systemSyncPrefs]: {
    // Push client system prefs (auto-launch, tray, notifications) to main.
    request: { prefs: Record<string, unknown> };
    response: { applied: true };
  };

  [IpcChannels.fsList]: { request: { path: string }; response: readonly FsEntry[] };
  [IpcChannels.hostOpenPath]: { request: { path: string }; response: void };
  [IpcChannels.hostPickDirectory]: { request: void; response: { path: string } | null };
  [IpcChannels.linkOpen]: {
    // http(s) URLs only — main validates before shell.openExternal.
    request: { url: string };
    response: void;
  };

  [IpcChannels.goalCreate]: {
    request: { sessionId: string; objective: string };
    response: { id: string; revision: number };
  };
  [IpcChannels.subagentList]: {
    request: { parentSessionId: string };
    response: readonly SubagentView[];
  };
  [IpcChannels.subagentHistory]: {
    request: {
      parentSessionId: string;
      childSessionId: string;
      mode: 'one-shot' | 'continuable';
    };
    response: ChatHistoryView;
  };

  [IpcChannels.sessionModels]: {
    request: { sessionId: string };
    response: SessionModelsView;
  };
  [IpcChannels.sessionSelectModel]: {
    request: { sessionId: string; provider: string; model: string };
    response: { provider: string; model: string };
  };

  [IpcChannels.workspaceList]: {
    request: void;
    response: { items: readonly WorkspaceView[]; archivedSessionIds: readonly string[] };
  };
  [IpcChannels.workspaceCreate]: {
    request: { path: string };
    response: { workspace: WorkspaceView; created: boolean };
  };
  [IpcChannels.workspaceArchiveSession]: {
    request: { sessionId: string };
    response: { archivedSessionIds: readonly string[] };
  };

  [IpcChannels.settingsDescribe]: { request: void; response: SettingsView };
  [IpcChannels.settingsOpenDocument]: { request: void; response: { opened: true } };
  [IpcChannels.settingsMutate]: {
    request: {
      ns: string;
      ops: { op: 'set' | 'unset'; path: string[]; value?: unknown }[];
      expectedRevision?: number;
    };
    response: SettingsNamespaceView;
  };
}
