/**
 * GUI-style message action chrome (mirrors the official MessageIconActions):
 * a 28×28 icon copy button that is always visible on settled messages (copy →
 * check with tooltip feedback), an optional regenerate text action, and the
 * turn completion meta (finished-at · duration) which — exactly like the GUI —
 * is hidden until the message row is hovered (`data-time-hover-root`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatClock, formatDuration } from '../format.js';

export interface DoneMeta {
  startedAt: number;
  endedAt: number;
  /** False when no turn start was observed (e.g. pure tool turns) — hide time. */
  valid: boolean;
}

export function MessageActions({
  text,
  onCopy,
  onRegenerate,
  doneMeta,
  children,
}: {
  text: string;
  onCopy?: (text: string) => void;
  onRegenerate?: () => void;
  doneMeta?: DoneMeta | undefined;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = useCallback(() => {
    if (copied) return;
    onCopy?.(text);
    setCopied(true);
    if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1000);
  }, [copied, onCopy, text]);

  return (
    <div className="msg-actions">
      {onCopy !== undefined && (
        <button
          className="msg-action-icon"
          title={copied ? '已复制' : '复制消息'}
          aria-label={copied ? '已复制' : '复制消息'}
          onClick={(event) => {
            event.stopPropagation();
            copy();
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </button>
      )}
      {onRegenerate !== undefined && (
        <button
          className="msg-action-btn"
          title="重新生成（取回上一条提问）"
          onClick={(event) => {
            event.stopPropagation();
            onRegenerate();
          }}
        >
          重新生成
        </button>
      )}
      {children}
      {doneMeta !== undefined && doneMeta.valid && doneMeta.endedAt >= doneMeta.startedAt && (
        <span className="msg-done-meta" title="完成时刻 · 耗时">
          完成于 {formatClock(doneMeta.endedAt)} · 耗时 {formatDuration(doneMeta.endedAt - doneMeta.startedAt)}
        </span>
      )}
    </div>
  );
}

function CopyIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.5 4.5v-1a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon(): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
