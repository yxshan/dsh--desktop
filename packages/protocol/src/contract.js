/**
 * The full IPC contract: one entry per channel, with its request/response types.
 * Main implements it; renderer consumes it through `createIpcInvoker`.
 * Single source of truth — any drift between processes is a compile error.
 */
import { IpcChannels } from './channels.js';
//# sourceMappingURL=contract.js.map