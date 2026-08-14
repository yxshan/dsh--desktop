/**
 * Unit tests for the renderer chat reducer (streaming merge logic).
 * Pure functions only — CI-runnable without a live dsh web.
 * Run with: node --test src/renderer/src/chat.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChatEvent } from './chat.js';
import type { ChatItem, DesktopEvent } from '@dsh-desktop/protocol';

const SESSION = 's1';

function delta(text: string, turn = 1, step = 1): DesktopEvent {
  return { type: 'message.delta', sessionId: SESSION, step: { turn, step }, kind: 'text', text };
}

test('deltas accumulate into a streaming assistant placeholder', () => {
  let items: ChatItem[] = [];
  items = applyChatEvent(items, delta('你'), SESSION);
  items = applyChatEvent(items, delta('好'), SESSION);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'assistant');
  if (items[0]?.kind === 'assistant') {
    assert.equal(items[0].text, '你好');
    assert.equal(items[0].done, false);
  }
});

test('assistant/message replaces the placeholder with the final message', () => {
  let items: ChatItem[] = [];
  items = applyChatEvent(items, delta('…'), SESSION);
  items = applyChatEvent(items, {
    type: 'message.assistant',
    sessionId: SESSION,
    step: { turn: 1, step: 1 },
    itemId: 'final-id',
    text: '完成',
    reasoning: '',
    toolCalls: [],
  }, SESSION);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'assistant');
  if (items[0]?.kind === 'assistant') {
    assert.equal(items[0].done, true);
    assert.equal(items[0].itemId, 'final-id');
    assert.equal(items[0].text, '完成');
  }
});

test('user messages dedupe by itemId', () => {
  let items: ChatItem[] = [];
  const user: DesktopEvent = {
    type: 'message.user',
    sessionId: SESSION,
    itemId: 'u1',
    text: 'hi',
  };
  items = applyChatEvent(items, user, SESSION);
  items = applyChatEvent(items, user, SESSION);
  assert.equal(items.length, 1);
});

test('tool result merges into the tool call by callId', () => {
  let items: ChatItem[] = [];
  items = applyChatEvent(
    items,
    {
      type: 'tool.call',
      sessionId: SESSION,
      step: { turn: 1, step: 1 },
      callId: 'c1',
      name: 'bash',
      arguments: '{}',
    },
    SESSION,
  );
  items = applyChatEvent(
    items,
    {
      type: 'tool.result',
      sessionId: SESSION,
      step: { turn: 1, step: 1 },
      callId: 'c1',
      ok: true,
      result: 'ok',
    },
    SESSION,
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'tool');
  if (items[0]?.kind === 'tool') {
    assert.equal(items[0].result, 'ok');
    assert.equal(items[0].ok, true);
  }
});

test('events for other sessions do not mutate the list', () => {
  const items: ChatItem[] = [];
  const next = applyChatEvent(items, delta('x'), 'other-session');
  assert.equal(next, items);
});

test('message.error marks the streaming placeholder failed', () => {
  let items: ChatItem[] = [];
  items = applyChatEvent(items, delta('部分'), SESSION);
  items = applyChatEvent(
    items,
    { type: 'message.error', sessionId: SESSION, step: { turn: 1, step: 1 }, message: '失败' },
    SESSION,
  );
  assert.equal(items[0]?.kind, 'assistant');
  if (items[0]?.kind === 'assistant') {
    assert.equal(items[0].done, true);
    assert.equal(items[0].error, '失败');
  }
});

test('command.run inserts a running command card; command.done settles it', () => {
  let items: ChatItem[] = [];
  items = applyChatEvent(
    items,
    {
      type: 'command.run',
      sessionId: SESSION,
      commandId: 'cmd-9',
      name: 'permission',
      args: 'read-only',
    },
    SESSION,
  );
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'command');
  if (items[0]?.kind === 'command') {
    assert.equal(items[0].state, 'running');
  }

  items = applyChatEvent(
    items,
    {
      type: 'command.done',
      sessionId: SESSION,
      commandId: 'cmd-9',
      ok: true,
      result: 'preset read-only',
    },
    SESSION,
  );
  assert.equal(items[0]?.kind, 'command');
  if (items[0]?.kind === 'command') {
    assert.equal(items[0].state, 'done');
    assert.equal(items[0].ok, true);
    assert.equal(items[0].result, 'preset read-only');
  }

  // Duplicate command.run is ignored.
  const again = applyChatEvent(
    items,
    {
      type: 'command.run',
      sessionId: SESSION,
      commandId: 'cmd-9',
      name: 'permission',
      args: 'read-only',
    },
    SESSION,
  );
  assert.equal(again.length, 1);
});
