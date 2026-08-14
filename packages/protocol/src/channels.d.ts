/**
 * IPC channel names — the single source of truth.
 *
 * Conventions (see docs/DESIGN.md §5):
 * - `*:action` channels are renderer→main invoke (request/response), defined in `IpcContract`.
 * - `event:push` is the ONLY main→renderer downlink; its payload is an `Envelope` carrying a
 *   `DesktopEvent` with a monotonically increasing `seq` (used for dedupe after reconnect).
 */
export declare const IpcChannels: {
    readonly connectionStatus: "connection:status";
    readonly connectionSnapshot: "connection:snapshot";
    readonly sessionList: "session:list";
    readonly sessionCreate: "session:create";
    readonly sessionRename: "session:rename";
    readonly sessionDelete: "session:delete";
    readonly messageSend: "message:send";
    readonly messageCancel: "message:cancel";
    readonly approvalList: "approval:list";
    readonly approvalRespond: "approval:respond";
    readonly fsList: "fs:list";
    readonly hostOpenPath: "host:openPath";
    readonly hostPickDirectory: "host:pickDirectory";
    readonly goalList: "goal:list";
    readonly agentList: "agent:list";
    readonly settingsGet: "settings:get";
    readonly settingsSet: "settings:set";
    readonly modelList: "model:list";
    readonly modelSelect: "model:select";
};
export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels];
/** The single main→renderer downlink channel. */
export declare const EVENT_PUSH_CHANNEL: "event:push";
//# sourceMappingURL=channels.d.ts.map