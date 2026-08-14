/**
 * User message node: bubble + copy action (GUI MessageIconActions style).
 */
import { memo } from 'react';
import type { ChatItem } from '@dsh-desktop/protocol';
import { MarkdownText } from '@dsh-desktop/feature-markdown';
import { MessageActions } from '../chrome/MessageActions.js';
import { openLink, openPath } from '../context.js';

export const UserNode = memo(function UserNode({
  item,
  onCopy,
}: {
  item: Extract<ChatItem, { kind: 'user' }>;
  onCopy: (text: string) => void;
}) {
  return (
    <div className="message message-user" data-time-hover-root>
      <div className="message-bubble">
        <MarkdownText text={item.text} onOpenPath={openPath} onOpenLink={openLink} />
      </div>
      <MessageActions text={item.text} onCopy={onCopy} />
    </div>
  );
});
