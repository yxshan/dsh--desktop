/**
 * Unit tests for the downlink frame → DesktopEvent mapping and history
 * folding. Pure functions only — no live dsh web needed, CI-runnable.
 * Run with: node --test src/mapping.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractText, mapHostFrame, mapMuxFrame } from './events.js';
import { foldHistory } from './history.js';
import type { SessionEvent } from '@deepseek-ai/dsh-session/types';

function sessionEvent<T extends SessionEvent['type']>(
  type: T,
  data: Extract<SessionEvent, { type: T }>['data'],
  seq = 1,
): SessionEvent {
  return { type, seq, time: 0, data } as SessionEvent;
}

test('mapHostFrame: session-added → session.created (blank)', () => {
  const events = mapHostFrame({ type: 'host/session-added', sessionId: 's1', blank: true });
  assert.equal(events.length, 1);
  assert.equal(events[0]?.type, 'session.created');
  if (events[0]?.type === 'session.created') {
    assert.equal(events[0].session.sessionId, 's1');
    assert.equal(events[0].session.blank, true);
  }
});

test('mapHostFrame: session-removed → session.deleted', () => {
  const events = mapHostFrame({ type: 'host/session-removed', sessionId: 's1' });
  assert.equal(events[0]?.type, 'session.deleted');
});

test('mapHostFrame: workspace-changed → workspace.changed', () => {
  const events = mapHostFrame({
    type: 'host/workspace-changed',
    workspace: {
      workspaceId: 'w1',
      path: '/tmp',
      title: 'tmp',
      sessionIds: ['s1'],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  });
  assert.equal(events[0]?.type, 'workspace.changed');
});

test('mapMuxFrame: approval/requested carries rpcId', () => {
  const events = mapMuxFrame(
    { type: 'approval/requested', sessionId: 's1', approvalId: 'a1', toolName: 'bash' },
    'rpc-abc',
  );
  assert.equal(events[0]?.type, 'approval.pending');
  if (events[0]?.type === 'approval.pending') {
    assert.equal(events[0].rpcId, 'rpc-abc');
    assert.equal(events[0].toolName, 'bash');
  }
});

test('mapMuxFrame: question/requested carries questions + rpcId', () => {
  const events = mapMuxFrame(
    {
      type: 'question/requested',
      sessionId: 's1',
      questions: [
        { id: 'q1', question: '继续吗？', options: [{ label: '继续' }, { label: '停止' }] },
      ],
    },
    'rpc-q1',
  );
  assert.equal(events[0]?.type, 'question.pending');
  if (events[0]?.type === 'question.pending') {
    assert.equal(events[0].rpcId, 'rpc-q1');
    assert.equal(events[0].questions.length, 1);
    assert.equal(events[0].questions[0]?.question, '继续吗？');
  }
});

test('mapMuxFrame: question/resolved reports rpcId', () => {
  const events = mapMuxFrame(
    { type: 'question/resolved', sessionId: 's1', questionRpcId: 'rpc-q1', outcome: 'answered' },
    'x',
  );
  assert.equal(events[0]?.type, 'question.resolved');
  if (events[0]?.type === 'question.resolved') {
    assert.equal(events[0].rpcId, 'rpc-q1');
  }
});

test('mapMuxFrame: text-delta → message.delta text', () => {
  const events = mapMuxFrame(
    {
      type: 'session/event',
      sessionId: 's1',
      event: sessionEvent('assistant/chunk', {
        turn: 1,
        step: 1,
        chunk: { type: 'text-delta', index: 0, text: '你好' },
      }),
    },
    'rpc-1',
  );
  assert.equal(events[0]?.type, 'message.delta');
  if (events[0]?.type === 'message.delta') {
    assert.equal(events[0].kind, 'text');
    assert.equal(events[0].text, '你好');
    assert.deepEqual(events[0].step, { turn: 1, step: 1 });
  }
});

test('mapMuxFrame: user/message filters injected context', () => {
  const userEvent = sessionEvent('user/message', {
    id: 'm1',
    role: 'user',
    content: [{ type: 'text', text: 'hello' }],
    source: { kind: 'user' },
  });
  const contextEvent = sessionEvent('user/message', {
    id: 'm2',
    role: 'user',
    content: [{ type: 'text', text: 'system context' }],
    source: { kind: 'plugin', plugin: 'x' },
  });
  assert.equal(mapMuxFrame({ type: 'session/event', sessionId: 's1', event: userEvent }, 'r')[0]?.type, 'message.user');
  assert.equal(
    mapMuxFrame({ type: 'session/event', sessionId: 's1', event: contextEvent }, 'r').length,
    0,
  );
});

test('extractText concatenates text blocks only', () => {
  assert.equal(
    extractText([
      { type: 'text', text: 'a' },
      { type: 'reasoning', text: 'hidden' },
      { type: 'text', text: 'b' },
    ]),
    'ab',
  );
});

test('foldHistory merges tool results into their call', () => {
  const items = foldHistory(
    [
      { event: sessionEvent('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: '{}' }, 1) },
      {
        event: sessionEvent(
          'tool/result',
          {
            turn: 1,
            step: 1,
            message: {
              id: 'r1',
              role: 'user',
              content: [
                {
                  type: 'tool-result',
                  toolCallId: 'c1',
                  content: [{ type: 'text', text: 'done' }],
                },
              ],
              source: { kind: 'tool', callId: 'c1' },
            },
          },
          2,
        ),
      },
    ],
    's1',
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'tool');
  if (items[0]?.kind === 'tool') {
    assert.equal(items[0].result, 'done');
    assert.equal(items[0].ok, true);
  }
});

test('mapMuxFrame: command/run + command/done → command cards (raw guard)', () => {
  const run = mapMuxFrame(
    {
      type: 'session/event',
      sessionId: 's1',
      event: sessionEvent('user/message', {
        id: 'm1',
        role: 'user',
        content: [{ type: 'text', text: 'x' }],
        source: { kind: 'user' },
      }),
    },
    'rpc-1',
  );
  assert.equal(run.length, 1);

  // command/run is plugin-merged, so build the raw event by cast.
  const rawRun = {
    type: 'command/run',
    seq: 10,
    time: 0,
    data: { commandId: 'cmd-1', name: 'permission', args: 'read-only' },
  } as unknown as SessionEvent;
  const events = mapMuxFrame({ type: 'session/event', sessionId: 's1', event: rawRun }, 'rpc-1');
  assert.equal(events.length, 1);
  assert.equal(events[0]?.type, 'command.run');
  if (events[0]?.type === 'command.run') {
    assert.equal(events[0].commandId, 'cmd-1');
    assert.equal(events[0].name, 'permission');
    assert.equal(events[0].args, 'read-only');
  }

  const rawDone = {
    type: 'command/done',
    seq: 11,
    time: 0,
    data: { commandId: 'cmd-1', kind: 'success', text: 'preset read-only' },
  } as unknown as SessionEvent;
  const done = mapMuxFrame({ type: 'session/event', sessionId: 's1', event: rawDone }, 'rpc-1');
  assert.equal(done.length, 1);
  assert.equal(done[0]?.type, 'command.done');
  if (done[0]?.type === 'command.done') {
    assert.equal(done[0].ok, true);
    assert.equal(done[0].result, 'preset read-only');
  }

  // foldHistory renders the pair as one settled command item.
  const items = foldHistory(
    [
      { event: rawRun, seq: 10 },
      { event: rawDone, seq: 11 },
    ],
    's1',
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'command');
  if (items[0]?.kind === 'command') {
    assert.equal(items[0].name, 'permission');
    assert.equal(items[0].state, 'done');
    assert.equal(items[0].ok, true);
    assert.equal(items[0].result, 'preset read-only');
  }
});
