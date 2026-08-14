/**
 * M1/M2 smoke test: exercises the real protocol against a running dsh web.
 * Requires `dsh web` on 127.0.0.1:3080 (override via DSH_WEB_URL).
 *
 *   pnpm --filter @dsh-desktop/client-runtime build && pnpm --filter @dsh-desktop/client-runtime smoke
 *
 * Default run is read-only: handshake, downlink frames, session snapshot.
 * Set SMOKE_SEND=1 to additionally create a session and send one minimal
 * message (「只回复两个字：收到」) to exercise the streaming pipeline —
 * this runs one real agent turn and leaves a session behind.
 */
import { createClientRuntime } from './index.js';

const baseUrl = process.env['DSH_WEB_URL'] ?? 'http://127.0.0.1:3080';
const sendTest = process.env['SMOKE_SEND'] === '1';

let assistantEvents = 0;
let deltaEvents = 0;

const runtime = createClientRuntime(
  { baseUrl },
  {
    onStatus: (status) => console.log('[status]', JSON.stringify(status)),
    onEvent: (envelope) => {
      const event = envelope.payload;
      if (event.type === 'message.delta') deltaEvents += 1;
      if (event.type === 'message.assistant') assistantEvents += 1;
      if (
        event.type !== 'message.delta' &&
        event.type !== 'connection.status'
      ) {
        console.log('[event]', JSON.stringify(event));
      }
    },
  },
);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForReady(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (runtime.status.state === 'ready') return true;
    if (runtime.status.state === 'disconnected' && Date.now() > deadline - 5_000) return false;
    await sleep(200);
  }
  return runtime.status.state === 'ready';
}

async function main(): Promise<void> {
  console.log(`[smoke] connecting to ${baseUrl} …`);
  runtime.start();

  const ready = await waitForReady(20_000);
  if (!ready) {
    console.error(`[smoke] FAIL: not ready after 20s (status=${runtime.status.state})`);
    process.exit(1);
  }

  console.log('[smoke] host:', JSON.stringify(runtime.status.host));

  // Let the downlink streams pump frames for a moment; every received frame
  // is logged by the onEvent sink above.
  await sleep(2_000);

  const snapshot = await runtime.snapshot();
  console.log(`[smoke] snapshot sessions: ${snapshot.sessions.length}`);
  for (const session of snapshot.sessions.slice(0, 3)) {
    console.log(
      `[smoke]   - ${session.sessionId} blank=${session.blank} running=${session.running}`,
    );
  }

  // ── M3 read-only surfaces ────────────────────────────────────────────────
  const workspaces = await runtime.listWorkspaces();
  console.log(`[smoke] workspaces: ${workspaces.items.length} (archived: ${workspaces.archivedSessionIds.length})`);
  for (const ws of workspaces.items.slice(0, 3)) {
    console.log(`[smoke]   - ${ws.title} (${ws.sessionIds.length} sessions) @ ${ws.path}`);
  }

  const first = snapshot.sessions[0];
  if (first) {
    const subagents = await runtime.listSubagents(first.sessionId);
    console.log(`[smoke] subagents of ${first.sessionId.slice(0, 12)}: ${subagents.length}`);
    const models = await runtime.sessionModels(first.sessionId);
    console.log(
      `[smoke] models: current=${models.current.provider}/${models.current.model} routable=${models.routable} catalog=${models.models.length}`,
    );
  }

  const settings = await runtime.describeSettings();
  console.log(
    `[smoke] settings: writable=${settings.writable} hasDocument=${settings.hasDocument} namespaces=${settings.namespaces.length}`,
  );

  if (sendTest) {
    console.log('[smoke] SMOKE_SEND=1: creating session and sending message …');
    const { sessionId } = await runtime.createSession();
    console.log(`[smoke] created session ${sessionId}`);
    await runtime.sendMessage(sessionId, '只回复两个字：收到');
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && assistantEvents === 0) await sleep(500);
    console.log(`[smoke] streaming: delta events=${deltaEvents}, assistant events=${assistantEvents}`);
    if (assistantEvents === 0) {
      console.error('[smoke] FAIL: no assistant message within 60s');
      process.exit(1);
    }
    const history = await runtime.fetchHistory(sessionId);
    console.log(`[smoke] history items: ${history.items.length}`);
  }

  runtime.stop();
  console.log('[smoke] PASS');
  process.exit(0);
}

void main().catch((error) => {
  console.error('[smoke] FAIL:', error);
  process.exit(1);
});
