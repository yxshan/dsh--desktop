/**
 * ChatView: the conversation scroll container (GUI ChatView equivalent).
 * Owns the empty-state hero, the streaming message list, the pinned
 * "Deep diving..." thinking card, and the jump-to-bottom button.
 */
import { memo } from 'react';
import type { Ref } from 'react';
import type { ChatItem } from '@dsh-desktop/protocol';
import type { DoneMeta } from './chrome/MessageActions.js';
import { MessageNode } from './MessageNode.js';
import logoUrl from '../assets/logo.png';

export interface ChatViewProps {
  sessionId: string;
  items: readonly ChatItem[];
  hasMore: boolean;
  /** Finished turns (turn → startedAt/endedAt) for this session. */
  turnRecords: Record<number, DoneMeta> | undefined;
  jumpVisible: boolean;
  onLoadMore: () => void;
  onCopy: (text: string) => void;
  onRegenerate: (userText: string) => void;
  onMessagesScroll: () => void;
  onJumpToBottom: () => void;
  listRef: Ref<HTMLDivElement>;
}

export const ChatView = memo(function ChatView({
  sessionId,
  items,
  hasMore,
  turnRecords,
  jumpVisible,
  onLoadMore,
  onCopy,
  onRegenerate,
  onMessagesScroll,
  onJumpToBottom,
  listRef,
}: ChatViewProps) {
  return (
    <div className="messages" ref={listRef} onScroll={onMessagesScroll}>
      {hasMore && (
        <button className="load-more" onClick={onLoadMore}>
          加载更早消息
        </button>
      )}
      {items.length === 0 ? (
        <div className="hero">
          <img className="hero-logo" src={logoUrl} alt="DSH Desktop" />
          <div className="hero-title">DeepSeek Harness</div>
          <div className="hero-sub">开始新的对话，或从历史会话继续</div>
          <div className="hero-hints">
            <span>
              <kbd>⌘K</kbd> 命令面板
            </span>
            <span>
              <kbd>⌘P</kbd> 搜索会话
            </span>
            <span>
              <kbd>/</kbd> 命令与技能
            </span>
            <span>
              <kbd>⌘N</kbd> 新会话
            </span>
          </div>
        </div>
      ) : (
        items.map((item, index) => (
          <MessageNode
            key={item.itemId}
            item={item}
            index={index}
            items={items}
            turnRecords={turnRecords}
            onCopy={onCopy}
            onRegenerate={onRegenerate}
          />
        ))
      )}
      {jumpVisible && (
        <button className="jump-bottom" onClick={onJumpToBottom} title="跳到最新">
          ↓ 最新
        </button>
      )}
    </div>
  );
});
