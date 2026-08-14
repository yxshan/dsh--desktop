/**
 * Minimal connect/pump/reconnect controller, semantics-aligned with the
 * official `ConnectionController` (not exported from dsh-client-connection's
 * client entry, so we keep a small equivalent here):
 *
 * - one generation at a time; every failed/ended generation → `reconnecting`
 *   with jittered exponential backoff
 * - handshake = both WebSocket downlinks open (or stream-open timeout) +
 *   `host.describe` succeeded → `onConnected(description)`
 * - sink exceptions are logged and isolated — a broken consumer never drags
 *   down the connection layer
 */
import type {
  ConnectionConfig,
  ConnectionSinks,
} from '@deepseek-ai/dsh-client-connection/client';
import type { HostFrame, MuxFrame, RpcRequest } from '@deepseek-ai/dsh-host-apiproxy/api';
import type { IApiClient } from '@deepseek-ai/dsh-host-apiproxy/client';

const DEFAULT_BACKOFF_BASE_MS = 1_000;
const DEFAULT_BACKOFF_FACTOR = 2;
const DEFAULT_BACKOFF_MAX_MS = 30_000;
const DEFAULT_STREAM_OPEN_TIMEOUT_MS = 15_000;

export class ConnectionController {
  private running = false;
  private generationAbort: AbortController | undefined;
  private lastState: 'connected' | 'reconnecting' | undefined;

  constructor(
    private readonly api: IApiClient,
    private readonly sinks: ConnectionSinks = {},
    private readonly config: ConnectionConfig = {},
  ) {}

  /** Idempotent: begin the connect/pump/reconnect loop. */
  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  /** Stop the loop and abort the current generation's streams. */
  stop(): void {
    this.running = false;
    this.generationAbort?.abort();
  }

  private async loop(): Promise<void> {
    let attempt = 0;
    while (this.running) {
      const abort = new AbortController();
      this.generationAbort = abort;
      try {
        await this.runGeneration(abort.signal);
        if (!this.running) return;
        this.emitState('reconnecting');
      } catch (error) {
        if (!this.running) return;
        console.error('[client-runtime] connection generation failed:', error);
        this.emitState('reconnecting');
      }
      attempt += 1;
      await sleep(this.backoffDelay(attempt), abort.signal);
      if (!this.running) return;
    }
  }

  private async runGeneration(signal: AbortSignal): Promise<void> {
    let openCount = 0;
    let handshakeResolved = false;
    let resolveHandshake: () => void = () => undefined;
    const handshake = new Promise<void>((resolve) => {
      resolveHandshake = resolve;
    });
    const markOpened = (): void => {
      openCount += 1;
      if (openCount >= 2 && !handshakeResolved) {
        handshakeResolved = true;
        resolveHandshake();
      }
    };
    const openTimeoutMs = this.config.streamOpenTimeoutMs ?? DEFAULT_STREAM_OPEN_TIMEOUT_MS;
    const timeout = new Promise<void>((resolve) => {
      setTimeout(() => {
        if (!handshakeResolved) {
          handshakeResolved = true;
          resolveHandshake();
        }
      }, openTimeoutMs);
    });

    const muxTask = this.pumpMux(this.api.events.mux({}, signal, markOpened));
    const hostTask = this.pumpHost(this.api.events.host({}, signal, markOpened));

    await Promise.race([handshake, timeout]);
    const describe = await this.api.host.describe({}, signal);
    if (!describe.result.ok) {
      throw new Error(`host.describe failed: ${describe.result.error.code}`);
    }
    this.emitState('connected');
    this.sinks.onConnected?.(describe.result.value);

    // Generation ends when either stream ends (server closed / aborted).
    await Promise.allSettled([muxTask, hostTask]);
  }

  private async pumpMux(stream: AsyncIterable<RpcRequest<MuxFrame>>): Promise<void> {
    for await (const envelope of stream) {
      this.callSink(() => this.sinks.onMuxEnvelope?.(envelope));
    }
  }

  private async pumpHost(stream: AsyncIterable<RpcRequest<HostFrame>>): Promise<void> {
    for await (const envelope of stream) {
      this.callSink(() => this.sinks.onHostEnvelope?.(envelope));
    }
  }

  private callSink(fn: () => void): void {
    try {
      fn();
    } catch (error) {
      console.error('[client-runtime] connection sink threw:', error);
    }
  }

  private emitState(state: 'connected' | 'reconnecting'): void {
    if (state === this.lastState) return;
    this.lastState = state;
    this.sinks.onStateChange?.(state);
  }

  private backoffDelay(attempt: number): number {
    const base = this.config.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    const factor = this.config.backoffFactor ?? DEFAULT_BACKOFF_FACTOR;
    const max = this.config.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
    const cap = Math.min(base * Math.pow(factor, attempt - 1), max);
    // Jittered: actual delay is cap/2..cap (official controller behavior).
    return cap / 2 + Math.random() * (cap / 2);
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    const timer = setTimeout(onAbort, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
