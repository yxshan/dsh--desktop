/**
 * Renderer-side chat store reducer: folds `DesktopEvent`s into a session's
 * `ChatItem[]`. Streaming merge keys on the step (turn:step); assembled
 * assistant messages and tool results replace their placeholders.
 */
import type { ChatItem, DesktopEvent, StepKey } from '@dsh-desktop/protocol';

function stepKey(step: StepKey): string {
  return `${step.turn}:${step.step}`;
}

export function applyChatEvent(
  items: ChatItem[],
  event: DesktopEvent,
  sessionId: string,
): ChatItem[] {
  switch (event.type) {
    case 'message.user': {
      if (event.sessionId !== sessionId) return items;
      if (items.some((item) => item.itemId === event.itemId)) return items;
      return [...items, { kind: 'user', itemId: event.itemId, sessionId, text: event.text, time: event.time }];
    }
    case 'message.delta': {
      if (event.sessionId !== sessionId) return items;
      const key = stepKey(event.step);
      const idx = items.findIndex(
        (item) => item.kind === 'assistant' && stepKey(item.step) === key,
      );
      if (idx === -1) {
        return [
          ...items,
          {
            kind: 'assistant',
            itemId: `step:${key}`,
            sessionId,
            step: event.step,
            text: event.kind === 'text' ? event.text : '',
            reasoning: event.kind === 'reasoning' ? event.text : '',
            toolCalls: [],
            done: false,
            time: event.time,
          },
        ];
      }
      const prev = items[idx];
      if (!prev || prev.kind !== 'assistant') return items;
      const next: ChatItem = {
        ...prev,
        text: event.kind === 'text' ? prev.text + event.text : prev.text,
        reasoning: event.kind === 'reasoning' ? prev.reasoning + event.text : prev.reasoning,
      };
      const copy = [...items];
      copy[idx] = next;
      return copy;
    }
    case 'message.assistant': {
      if (event.sessionId !== sessionId) return items;
      const key = stepKey(event.step);
      const idx = items.findIndex(
        (item) => item.kind === 'assistant' && stepKey(item.step) === key,
      );
      const final: ChatItem = {
        kind: 'assistant',
        itemId: event.itemId,
        sessionId,
        step: event.step,
        text: event.text,
        reasoning: event.reasoning,
        toolCalls: event.toolCalls,
        done: true,
        time: event.time,
      };
      if (idx === -1) return [...items, final];
      const copy = [...items];
      copy[idx] = final;
      return copy;
    }
    case 'message.error': {
      if (event.sessionId !== sessionId) return items;
      const key = stepKey(event.step);
      const idx = items.findIndex(
        (item) => item.kind === 'assistant' && stepKey(item.step) === key,
      );
      if (idx === -1) return items;
      const prev = items[idx];
      if (!prev || prev.kind !== 'assistant') return items;
      const copy = [...items];
      copy[idx] = { ...prev, done: true, error: event.message };
      return copy;
    }
    case 'tool.call': {
      if (event.sessionId !== sessionId) return items;
      if (items.some((item) => item.kind === 'tool' && item.callId === event.callId)) return items;
      return [
        ...items,
        {
          kind: 'tool',
          itemId: `tool:${event.callId}`,
          sessionId,
          step: event.step,
          callId: event.callId,
          name: event.name,
          arguments: event.arguments,
          result: '',
          ok: false,
        },
      ];
    }
    case 'tool.result': {
      if (event.sessionId !== sessionId) return items;
      const idx = items.findIndex(
        (item) => item.kind === 'tool' && item.callId === event.callId,
      );
      if (idx === -1) return items;
      const prev = items[idx];
      if (!prev || prev.kind !== 'tool') return items;
      const copy = [...items];
      copy[idx] = { ...prev, ok: event.ok, result: event.result };
      return copy;
    }
    case 'command.run': {
      if (event.sessionId !== sessionId) return items;
      if (items.some((item) => item.kind === 'command' && item.commandId === event.commandId)) {
        return items;
      }
      return [
        ...items,
        {
          kind: 'command',
          itemId: `command:${event.commandId}`,
          sessionId,
          commandId: event.commandId,
          name: event.name,
          args: event.args,
          state: 'running',
        },
      ];
    }
    case 'command.done': {
      if (event.sessionId !== sessionId) return items;
      return items.map((item) =>
        item.kind === 'command' && item.commandId === event.commandId
          ? { ...item, state: 'done', ok: event.ok, result: event.result }
          : item,
      );
    }
    default:
      return items;
  }
}
