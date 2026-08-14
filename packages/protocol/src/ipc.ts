/**
 * Typed wrappers over the raw bridge. Main registers handlers with
 * `defineIpcHandlers`; renderer calls through `createIpcInvoker`. Both share
 * `IpcContract`, so channel names and payload shapes cannot drift.
 *
 * `RequestOf`/`ResponseOf` use conditional types instead of direct indexing
 * (`C[K]['request']`) so they stay deferrable while `K` is generic.
 */
import type { IpcContract } from './contract.js';
import type { DesktopEventEnvelope } from './types.js';

type RequestOf<C extends IpcContract, K extends keyof C & string> = C[K] extends {
  request: infer R;
}
  ? R
  : never;

type ResponseOf<C extends IpcContract, K extends keyof C & string> = C[K] extends {
  response: infer S;
}
  ? S
  : never;

/** The minimal raw bridge the preload script must expose (contextBridge). */
export interface IpcBridge {
  invoke(channel: string, request: unknown): Promise<unknown>;
  onEvent(listener: (envelope: DesktopEventEnvelope) => void): () => void;
}

export type IpcInvoker<C extends IpcContract> = {
  call<K extends keyof C & string>(
    channel: K,
    request: RequestOf<C, K>,
  ): Promise<ResponseOf<C, K>>;
  onEvent(listener: (envelope: DesktopEventEnvelope) => void): () => void;
};

export function createIpcInvoker<C extends IpcContract = IpcContract>(
  bridge: IpcBridge,
): IpcInvoker<C> {
  return {
    call<K extends keyof C & string>(channel: K, request: RequestOf<C, K>): Promise<ResponseOf<C, K>> {
      return bridge.invoke(channel, request) as Promise<ResponseOf<C, K>>;
    },
    onEvent(listener) {
      return bridge.onEvent(listener);
    },
  };
}

export type IpcHandler<C extends IpcContract, K extends keyof C & string> = (
  request: RequestOf<C, K>,
) => ResponseOf<C, K> | Promise<ResponseOf<C, K>>;

/**
 * A registration carries a handler that accepts `never`: the app shell casts
 * the raw wire payload at the boundary (`request as never`). Type safety for
 * the handler itself is enforced at the `handle(...)` call site.
 */
export interface IpcHandlerRegistration<C extends IpcContract> {
  channel: keyof C & string;
  handler: (request: never) => unknown;
}

/**
 * Returns a typed registrar for the main process. Registration is validated
 * against the contract at compile time; the returned plain objects are wired
 * to `ipcMain.handle` by the app shell (thin, untyped glue).
 */
export function defineIpcHandlers<C extends IpcContract = IpcContract>() {
  return {
    handle<K extends keyof C & string>(
      channel: K,
      handler: IpcHandler<C, K>,
    ): IpcHandlerRegistration<C> {
      return { channel, handler: handler as IpcHandlerRegistration<C>['handler'] };
    },
  };
}
