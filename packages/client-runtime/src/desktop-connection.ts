/**
 * DesktopConnection — the single adapter point to the official wire protocol.
 *
 * Extends the official `AbstractApiClient` (dsh-host-apiproxy/client), which
 * owns every protocol invariant: rpcId minting, four-quadrant envelope
 * wrap/unwrap, zod parsing, and the payload-direct IApiClient domain methods.
 * This subclass only supplies platform transport:
 *
 * - `resolveBase()`  → the configured dsh web base URL (official default reads
 *   `location.origin`, which is meaningless in the Electron main process).
 * - `doFetch()`      → global fetch (Node ≥18 / Electron ≥31).
 * - `openMux/openHost` → WebSocket downlink carriers (official browser carrier
 *   uses the WHATWG `WebSocket` global, absent in Electron 31's Node 20; we
 *   implement the identical pump with the `ws` package).
 * - `rpc`            → the generic unary caller `ctx.remote` consumes
 *   (`connection.rpc.call('/api', endpoint, { args }, signal)`); mirrors the
 *   official `createWebConnectionRpc`.
 *
 * Everything else — domain methods, stream framing via the shipped zod
 * schemas, envelope validation — is the official implementation.
 */
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import type { z } from 'zod';
import { AbstractApiClient } from '@deepseek-ai/dsh-host-apiproxy/client';
import {
  RpcId,
  serverRequestSchema,
  serverResponseSchema,
} from '@deepseek-ai/dsh-host-apiproxy/api';
import {
  hostFrameSchema,
  muxFrameSchema,
} from '@deepseek-ai/dsh-host-apiproxy/api/events.schema';
import type {
  ApiProxy,
  HostFrame,
  MuxFrame,
  RpcRequest,
  RpcResult,
  ServerRequest,
} from '@deepseek-ai/dsh-host-apiproxy/api';
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client';

export interface DesktopConnectionOptions {
  /** e.g. `http://127.0.0.1:3080` (trailing slashes tolerated). */
  baseUrl: string;
  /** Per-call default timeout for unary RPCs. */
  timeoutMs?: number;
}

type MuxPayload = Parameters<ApiProxy['events']['mux']>[0]['payload'];
type HostPayload = Parameters<ApiProxy['events']['host']>[0]['payload'];

export class DesktopConnection extends AbstractApiClient {
  readonly baseUrl: string;
  readonly rpc: ClientConnectionRpc;

  constructor(options: DesktopConnectionOptions) {
    super(options.timeoutMs);
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.rpc = this.createRpc();
  }

  protected override resolveBase(): string {
    return this.baseUrl;
  }

  protected override doFetch(input: URL, init?: RequestInit): Promise<Response> {
    return fetch(input, init);
  }

  protected override openMux(
    _payload: MuxPayload,
    signal: AbortSignal,
    onOpen?: () => void,
  ): AsyncIterable<RpcRequest<MuxFrame>> {
    return this.readWebSocket('/api/events.mux', signal, muxFrameSchema, onOpen);
  }

  protected override openHost(
    _payload: HostPayload,
    signal: AbortSignal,
    onOpen?: () => void,
  ): AsyncIterable<RpcRequest<HostFrame>> {
    return this.readWebSocket('/api/events.host', signal, hostFrameSchema, onOpen);
  }

  /**
   * WebSocket downlink pump, faithful to the official browser carrier
   * (`WebApiClient.readWebSocket`) but over the `ws` package: same inbox/wake
   * pull model, same envelope+frame zod validation, same sink tap.
   */
  private async *readWebSocket<F extends MuxFrame | HostFrame>(
    path: string,
    signal: AbortSignal,
    frameSchema: z.ZodType<F>,
    onOpen?: () => void,
  ): AsyncGenerator<RpcRequest<F>> {
    const url = new URL(path, this.resolveBase());
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);

    type InboxItem =
      | { kind: 'frame'; envelope: RpcRequest<F> }
      | { kind: 'end' };
    const inbox: InboxItem[] = [];
    let wake: (() => void) | undefined;

    const enqueue = (item: InboxItem): void => {
      inbox.push(item);
      wake?.();
      wake = undefined;
    };

    const handleOpen = (): void => {
      onOpen?.();
    };

    const handleMessage = (data: Buffer): void => {
      let full: ServerRequest;
      let frame: F;
      try {
        const text = typeof data === 'string' ? data : data.toString();
        full = serverRequestSchema.parse(JSON.parse(text));
        frame = frameSchema.parse(full.payload);
      } catch (error) {
        console.error(`[client-runtime] dropping malformed WebSocket frame on ${path}:`, error);
        return;
      }
      this.onEnvelope(full);
      enqueue({ kind: 'frame', envelope: { rpcId: full.rpcId, payload: frame } });
    };

    const handleClose = (): void => {
      enqueue({ kind: 'end' });
    };

    const handleAbort = (): void => {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    };

    socket.on('open', handleOpen);
    socket.on('message', handleMessage);
    socket.on('close', handleClose);
    signal.addEventListener('abort', handleAbort, { once: true });
    if (signal.aborted) handleAbort();

    try {
      while (true) {
        while (inbox.length > 0) {
          const item = inbox.shift();
          if (item === undefined) continue;
          if (item.kind === 'end') return;
          yield item.envelope;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    } finally {
      signal.removeEventListener('abort', handleAbort);
      socket.off('open', handleOpen);
      socket.off('message', handleMessage);
      socket.off('close', handleClose);
      handleAbort();
    }
  }

  /** Generic unary RPC caller (mirror of the official `createWebConnectionRpc`). */
  private createRpc(): ClientConnectionRpc {
    const baseUrl = this.baseUrl;
    return {
      call: async (channel, endpoint, payload, signal) => {
        const rpcId = RpcId(randomUUID());
        const message = { type: 'client-request', rpcId, method: endpoint, payload };
        const response = await fetch(new URL(`${channel}/${endpoint}`, baseUrl), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(message),
          ...(signal === undefined ? {} : { signal }),
        });
        if (!response.ok) {
          throw new Error(`transport failure for ${channel}/${endpoint}: HTTP ${response.status}`);
        }
        const full = serverResponseSchema.parse(await response.json());
        if (full.rpcId !== rpcId) {
          throw new Error(`rpcId mismatch for ${endpoint}: sent ${rpcId}, got ${full.rpcId}`);
        }
        return full.result as RpcResult<unknown>;
      },
    };
  }
}
