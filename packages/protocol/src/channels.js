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
    // sessions
    sessionList: 'session:list',
    sessionCreate: 'session:create',
    sessionRename: 'session:rename',
    sessionDelete: 'session:delete',
    // messages
    messageSend: 'message:send',
    messageCancel: 'message:cancel',
    // approvals
    approvalList: 'approval:list',
    approvalRespond: 'approval:respond',
    // workspace / host
    fsList: 'fs:list',
    hostOpenPath: 'host:openPath',
    hostPickDirectory: 'host:pickDirectory',
    // goals / agents / settings / models
    goalList: 'goal:list',
    agentList: 'agent:list',
    settingsGet: 'settings:get',
    settingsSet: 'settings:set',
    modelList: 'model:list',
    modelSelect: 'model:select',
};
/** The single main→renderer downlink channel. */
export const EVENT_PUSH_CHANNEL = 'event:push';
//# sourceMappingURL=channels.js.map