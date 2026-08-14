/**
 * Wire types shared by both processes. Skeletons per docs/DESIGN.md §5;
 * refined as each milestone lands (M1 connection, M2 chat, M3 full-featured).
 */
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
}
/** Streamed message delta (batched by main before crossing IPC, DESIGN §5). */
export interface MessageDelta {
    sessionId: string;
    /** Running message id on the host side. */
    messageId?: string;
    /** Append-only text chunk. */
    text: string;
    /** True when the stream is finished (final frame for this message). */
    done: boolean;
}
export interface ApprovalRequest {
    id: string;
    sessionId: string;
    tool: string;
    args: Record<string, unknown>;
    /** Workspace path the tool would run in (for context display). */
    workspace: string;
}
export interface ApprovalRespondInput {
    id: string;
    allow: boolean;
    /** Optional note forwarded to the host. */
    note?: string;
}
export interface Envelope<T> {
    seq: number;
    payload: T;
}
export type DesktopEvent = {
    type: 'connection.status';
    status: ConnectionStatus;
} | {
    type: 'session.created';
    session: SessionSummary;
} | {
    type: 'session.updated';
    session: SessionSummary;
} | {
    type: 'session.deleted';
    sessionId: string;
} | {
    type: 'message.delta';
    delta: MessageDelta;
} | {
    type: 'approval.pending';
    request: ApprovalRequest;
} | {
    type: 'approval.resolved';
    id: string;
} | {
    type: 'goal.updated';
    goalId: string;
    state: string;
} | {
    type: 'agent.updated';
    agentId: string;
    state: string;
};
/** Payload carried by `event:push`. */
export type DesktopEventEnvelope = Envelope<DesktopEvent>;
export interface ConnectionSnapshot {
    sessions: readonly SessionSummary[];
    goals: readonly {
        id: string;
        state: string;
    }[];
    agents: readonly {
        id: string;
        state: string;
    }[];
}
//# sourceMappingURL=types.d.ts.map