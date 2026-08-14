/**
 * Shared chat chrome dependencies (host actions used by node renderers).
 */
import { createIpcInvoker } from '@dsh-desktop/protocol';
import type { IpcContract } from '@dsh-desktop/protocol';

const ipc = createIpcInvoker<IpcContract>(window.dshDesktop);

export const openPath = (path: string): void => {
  void ipc.call('host:openPath', { path }).catch(() => undefined);
};

export const openLink = (url: string): void => {
  void ipc.call('link:open', { url }).catch(() => undefined);
};
