import type { IpcBridge } from '@dsh-desktop/protocol';

declare global {
  interface Window {
    /** Exposed by src/preload/index.ts; shape is the protocol `IpcBridge`. */
    dshDesktop: IpcBridge;
  }
}

export {};
