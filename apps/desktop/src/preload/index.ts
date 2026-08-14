import { contextBridge, ipcRenderer } from 'electron';
import { EVENT_PUSH_CHANNEL } from '@dsh-desktop/protocol';
import type { DesktopEventEnvelope, IpcBridge } from '@dsh-desktop/protocol';

/**
 * Exposes the minimal raw bridge (docs/DESIGN.md §5): a typed invoker is
 * constructed on the renderer side from `@dsh-desktop/protocol`.
 */
const bridge: IpcBridge = {
  invoke(channel, request) {
    return ipcRenderer.invoke(channel, request);
  },
  onEvent(listener) {
    const handler = (_event: Electron.IpcRendererEvent, envelope: DesktopEventEnvelope): void =>
      listener(envelope);
    ipcRenderer.on(EVENT_PUSH_CHANNEL, handler);
    return () => {
      ipcRenderer.removeListener(EVENT_PUSH_CHANNEL, handler);
    };
  },
};

contextBridge.exposeInMainWorld('dshDesktop', bridge);
