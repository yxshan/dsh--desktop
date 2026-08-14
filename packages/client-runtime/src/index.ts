/**
 * Main-process connection layer (docs/DESIGN.md §4).
 *
 * M1: real connection stack — official `AbstractApiClient` subclass
 * (`DesktopConnection`) + minimal connect/reconnect controller + status /
 * snapshot / event fan-out.
 * M2: chat domain methods (send/cancel/history), approval responding, and
 * mux-frame → DesktopEvent mapping.
 * Minimal Cordis assembly and the official `ctx.remote` mounting remain
 * deferred (remote namespaces + forwarded host events), per the scope notes
 * in docs/DESIGN.md.
 */
export { DesktopConnection } from './desktop-connection.js';
export type { DesktopConnectionOptions } from './desktop-connection.js';
export { ConnectionController } from './controller.js';
export { DesktopClientRuntime } from './runtime.js';
export type { ClientRuntimeOptions, RuntimeSinks } from './runtime.js';
export { foldHistory } from './history.js';
export {
  extractText,
  extractReasoning,
  extractToolCalls,
  mapHostFrame,
  mapMuxFrame,
} from './events.js';

import type { ClientRuntimeOptions, RuntimeSinks } from './runtime.js';
import { DesktopClientRuntime } from './runtime.js';

/** Factory matching the narrow `ClientRuntime` face the app shell depends on. */
export function createClientRuntime(
  options: ClientRuntimeOptions,
  sinks: RuntimeSinks,
): DesktopClientRuntime {
  return new DesktopClientRuntime(options, sinks);
}
