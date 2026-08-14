/**
 * IPC channel names — the single source of truth.
 *
 * Conventions (see docs/DESIGN.md §5):
 * - `*:action` channels are renderer→main invoke (request/response), defined in `IpcContract`.
 * - `event:push` is the ONLY main→renderer downlink; its payload is an `Envelope` carrying a
 *   `DesktopEvent` with a monotonically increasing `seq` (used for dedupe after reconnect).
 */
export const IpcChannels = {
  // connection
  connectionStatus: 'connection:status',
  connectionSnapshot: 'connection:snapshot',
  connectionReconnect: 'connection:reconnect',

  // sessions
  sessionList: 'session:list',
  sessionSearch: 'session:search',
  sessionCreate: 'session:create',
  sessionRename: 'session:rename',
  sessionFork: 'session:fork',
  sessionCommand: 'session:command',

  // messages
  messageSend: 'message:send',
  messageCancel: 'message:cancel',
  messageHistory: 'message:history',

  // approvals
  approvalRespond: 'approval:respond',

  // user questions
  questionRespond: 'question:respond',

  // skills
  skillList: 'skill:list',

  // attachments
  imagePick: 'image:pick',

  // local storage (client-side settings, persisted in main)
  storageGet: 'storage:get',
  storageSet: 'storage:set',
  storageClear: 'storage:clear',

  // client system preferences (main-process behaviors)
  systemSyncPrefs: 'system:syncPrefs',

  // workspace / host
  fsList: 'fs:list',
  hostOpenPath: 'host:openPath',
  hostPickDirectory: 'host:pickDirectory',
  linkOpen: 'link:open',

  // goals / agents / settings / models
  goalCreate: 'goal:create',
  subagentList: 'subagent:list',
  subagentHistory: 'subagent:history',
  settingsDescribe: 'settings:describe',
  settingsOpenDocument: 'settings:openDocument',
  settingsMutate: 'settings:mutate',
  sessionModels: 'session:models',
  sessionSelectModel: 'session:selectModel',

  // workspaces
  workspaceList: 'workspace:list',
  workspaceCreate: 'workspace:create',
  workspaceArchiveSession: 'workspace:archiveSession',
} as const;

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels];

/** The single main→renderer downlink channel. */
export const EVENT_PUSH_CHANNEL = 'event:push' as const;
