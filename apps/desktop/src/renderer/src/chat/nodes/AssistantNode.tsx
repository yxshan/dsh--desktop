/**
 * Assistant message node: markdown bubble (collapsible when very long), tool
 * call cards, and the GUI-style action row (copy / regenerate / done-meta)
 * shown only when this step concludes its turn.
 */
import { memo, useState } from 'react';
import type { ChatItem } from '@dsh-desktop/protocol';
import { MarkdownText } from '@dsh-desktop/feature-markdown';
import type { DoneMeta } from '../chrome/MessageActions.js';
import { MessageActions } from '../chrome/MessageActions.js';
import { openLink, openPath } from '../context.js';
import { ToolNode } from './ToolNode.js';

export const AssistantNode = memo(function AssistantNode({
  item,
  showTurnActions,
  doneMeta,
  onCopy,
  onRegenerate,
}: {
  item: Extract<ChatItem, { kind: 'assistant' }>;
  /** Show regenerate + done-meta (turn has actually finished). */
  showTurnActions: boolean;
  doneMeta?: DoneMeta | undefined;
  onCopy: (text: string) => void;
  onRegenerate?: () => void;
}) {
  const hasText = item.text.trim() !== '';
  return (
    <div className="message message-assistant" data-time-hover-root>
      {hasText && (
        <div className="message-bubble">
          {item.text.length > 2500 ? (
            <LongMessage text={item.text} />
          ) : (
            <MarkdownText text={item.text} onOpenPath={openPath} onOpenLink={openLink} />
          )}
          {item.error && <div className="error">⚠ {item.error}</div>}
        </div>
      )}
      {item.toolCalls.length > 0 && (
        <div className="toolcalls">
          {item.toolCalls.map((call) => (
            <ToolNode key={call.callId} name={call.name} args={call.arguments} />
          ))}
        </div>
      )}
      {/* Actions float at the message's top-right, visible on hover (GUI
          style). Copy only once this step has finished streaming. */}
      <MessageActions
        text={item.text}
        onCopy={item.done ? onCopy : undefined}
        onRegenerate={onRegenerate}
        doneMeta={doneMeta}
      />
    </div>
  );
});

/** Long assistant replies: collapsed with a fade + 展开全文 button. */
function LongMessage({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className={expanded ? 'long-msg expanded' : 'long-msg'}>
      <MarkdownText text={text} onOpenPath={openPath} onOpenLink={openLink} />
      {!expanded && (
        <button className="long-msg-more" onClick={() => setExpanded(true)}>
          展开全文（{text.length.toLocaleString()} 字符）
        </button>
      )}
    </div>
  );
}
