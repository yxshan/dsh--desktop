/**
 * ChatNodeSeat equivalent: routes one ChatItem to its node renderer.
 * The assistant action row appears only on the LAST assistant message of its
 * turn, and only once that turn has actually finished streaming.
 */
import { memo } from 'react';
import type { ChatItem } from '@dsh-desktop/protocol';
import type { DoneMeta } from './chrome/MessageActions.js';
import { AssistantNode } from './nodes/AssistantNode.js';
import { CommandNode } from './nodes/CommandNode.js';
import { ToolNode } from './nodes/ToolNode.js';
import { UserNode } from './nodes/UserNode.js';

/** Nearest user prompt before `index` in a message list (for regenerate). */
function previousUserText(items: readonly ChatItem[], index: number): string | undefined {
  for (let i = index - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item !== undefined && item.kind === 'user' && item.text.trim() !== '') return item.text;
  }
  return undefined;
}

export const MessageNode = memo(function MessageNode({
  item,
  index,
  items,
  turnRecords,
  onCopy,
  onRegenerate,
}: {
  item: ChatItem;
  index: number;
  items: readonly ChatItem[];
  turnRecords: Record<number, DoneMeta> | undefined;
  onCopy: (text: string) => void;
  onRegenerate: (userText: string) => void;
}) {
  switch (item.kind) {
    case 'user':
      return <UserNode item={item} onCopy={onCopy} />;
    case 'assistant': {
      // Last assistant message of THIS turn? (a turn = one full reply)
      let isTurnLast = true;
      for (let j = index + 1; j < items.length; j += 1) {
        const next = items[j];
        if (next !== undefined && next.kind === 'assistant') {
          isTurnLast = next.step.turn !== item.step.turn;
          break;
        }
      }
      // Regenerate + done-meta only after the turn has ACTUALLY finished
      // (its turn/end was observed); copy stays on every message (GUI style).
      const turnDone = turnRecords?.[item.step.turn] !== undefined;
      const showTurnActions = isTurnLast && turnDone;
      return (
        <AssistantNode
          item={item}
          showTurnActions={showTurnActions}
          doneMeta={showTurnActions ? turnRecords?.[item.step.turn] : undefined}
          onCopy={onCopy}
          onRegenerate={
            showTurnActions
              ? () => {
                  const prev = previousUserText(items, index);
                  if (prev) onRegenerate(prev);
                }
              : undefined
          }
        />
      );
    }
    case 'tool':
      return (
        <div className="message message-tool">
          <div className="toolcalls">
            <ToolNode
              name={item.name}
              args={item.arguments}
              result={item.result || undefined}
              ok={item.ok}
              running={item.result === ''}
            />
          </div>
        </div>
      );
    case 'command':
      return (
        <div className="message message-command">
          <CommandNode
            name={item.name}
            args={item.args}
            state={item.state}
            ok={item.ok}
            result={item.result}
          />
        </div>
      );
  }
});
