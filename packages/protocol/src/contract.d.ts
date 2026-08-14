/**
 * The full IPC contract: one entry per channel, with its request/response types.
 * Main implements it; renderer consumes it through `createIpcInvoker`.
 * Single source of truth — any drift between processes is a compile error.
 */
import { IpcChannels } from './channels.js';
import type { ApprovalRequest, ApprovalRespondInput, ConnectionSnapshot, ConnectionStatus, SessionSummary } from './types.js';
export interface FsEntry {
    name: string;
    isDirectory: boolean;
}
export interface GoalView {
    id: string;
    state: string;
}
export interface AgentView {
    id: string;
    state: string;
}
export interface ModelView {
    id: string;
    label: string;
}
export interface IpcContract {
    [IpcChannels.connectionStatus]: {
        request: void;
        response: ConnectionStatus;
    };
    [IpcChannels.connectionSnapshot]: {
        request: void;
        response: ConnectionSnapshot;
    };
    [IpcChannels.sessionList]: {
        request: {
            search?: string;
        };
        response: readonly SessionSummary[];
    };
    [IpcChannels.sessionCreate]: {
        request: {
            title?: string;
        };
        response: SessionSummary;
    };
    [IpcChannels.sessionRename]: {
        request: {
            id: string;
            title: string;
        };
        response: SessionSummary;
    };
    [IpcChannels.sessionDelete]: {
        request: {
            id: string;
        };
        response: void;
    };
    [IpcChannels.messageSend]: {
        request: {
            sessionId: string;
            text: string;
        };
        response: {
            messageId: string;
        };
    };
    [IpcChannels.messageCancel]: {
        request: {
            sessionId: string;
            messageId: string;
        };
        response: void;
    };
    [IpcChannels.approvalList]: {
        request: void;
        response: readonly ApprovalRequest[];
    };
    [IpcChannels.approvalRespond]: {
        request: ApprovalRespondInput;
        response: void;
    };
    [IpcChannels.fsList]: {
        request: {
            path: string;
        };
        response: readonly FsEntry[];
    };
    [IpcChannels.hostOpenPath]: {
        request: {
            path: string;
        };
        response: void;
    };
    [IpcChannels.hostPickDirectory]: {
        request: void;
        response: {
            path: string;
        } | null;
    };
    [IpcChannels.goalList]: {
        request: void;
        response: readonly GoalView[];
    };
    [IpcChannels.agentList]: {
        request: void;
        response: readonly AgentView[];
    };
    [IpcChannels.settingsGet]: {
        request: {
            key: string;
        };
        response: unknown;
    };
    [IpcChannels.settingsSet]: {
        request: {
            key: string;
            value: unknown;
        };
        response: void;
    };
    [IpcChannels.modelList]: {
        request: void;
        response: readonly ModelView[];
    };
    [IpcChannels.modelSelect]: {
        request: {
            id: string;
        };
        response: void;
    };
}
//# sourceMappingURL=contract.d.ts.map