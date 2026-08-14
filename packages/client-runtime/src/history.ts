/**
 * Fold `session.history` event entries into renderer-ready `ChatItem[]`.
 * Tool results are merged into their matching `tool/call` item by callId.
 */
import type { HistoryEntry } from '@deepseek-ai/dsh-host-apiproxy/api';
import type { ChatItem } from '@dsh-desktop/protocol';
import { extractReasoning, extractText, extractToolCalls } from './events.js';

export function foldHistory(
  entries: readonly HistoryEntry[],
  sessionId: string,
): ChatItem[] {
  const items: ChatItem[] = [];
  const toolIndex = new Map<string, number>();

  for (const { event } of entries) {
    const rawType = event.type as string;
    // dsh-commands lifecycle pair — plugin-merged, absent from SessionEventMap.
    if (rawType === 'command/run' || rawType === 'command/done') {
      const data = (event as { data?: unknown }).data as Record<string, unknown> | undefined;
      const commandId = String(data?.commandId ?? '');
      if (rawType === 'command/run') {
        if (!items.some((item) => item.kind === 'command' && item.commandId === commandId)) {
          items.push({
            kind: 'command',
            itemId: `command:${commandId}`,
            sessionId,
            commandId,
            name: String(data?.name ?? ''),
            args: typeof data?.args === 'string' ? data.args : '',
            state: 'running',
          });
        }
      } else {
        const idx = items.findIndex(
          (item) => item.kind === 'command' && item.commandId === commandId,
        );
        const prev = items[idx];
        if (idx !== -1 && prev !== undefined && prev.kind === 'command') {
          items[idx] = {
            ...prev,
            state: 'done',
            ok: data?.kind === 'success',
            result: typeof data?.text === 'string' ? data.text : '',
          };
        }
      }
      continue;
    }
    switch (event.type) {
      case 'user/message': {
        const message = event.data;
        // Filter injected context the same way as the live mapper (events.ts).
        if (message.source.kind !== 'user') break;
        items.push({
          kind: 'user',
          itemId: message.id,
          sessionId,
          text: extractText(message.content),
          time: event.time,
        });
        break;
      }
      case 'assistant/message': {
        const { turn, step, message } = event.data;
        items.push({
          kind: 'assistant',
          itemId: message.id,
          sessionId,
          step: { turn, step },
          text: extractText(message.content),
          reasoning: extractReasoning(message.content),
          toolCalls: extractToolCalls(message.content),
          done: true,
          time: event.time,
        });
        break;
      }
      case 'tool/call': {
        const { turn, step, callId, name, arguments: raw } = event.data;
        const item: ChatItem = {
          kind: 'tool',
          itemId: `tool:${callId}`,
          sessionId,
          step: { turn, step },
          callId,
          name,
          arguments: raw,
          result: '',
          ok: false,
        };
        toolIndex.set(callId, items.length);
        items.push(item);
        break;
      }
      case 'tool/result': {
        const message = event.data.message;
        const callId = message.source.kind === 'tool' ? message.source.callId : '';
        const idx = toolIndex.get(callId);
        if (idx === undefined) break;
        const prev = items[idx];
        if (!prev || prev.kind !== 'tool') break;
        const block = message.content[0];
        items[idx] = {
          ...prev,
          ok: block?.isError !== true,
          result: block?.type === 'tool-result' ? extractText(block.content) : '',
        };
        break;
      }
      default:
        break;
    }
  }

  return items;
}
