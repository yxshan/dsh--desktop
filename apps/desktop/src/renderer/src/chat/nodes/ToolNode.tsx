/**
 * GUI-style collapsible tool card, variant-aware (mirrors the official
 * toolRowModel / deriveSummary): bash shows its command, read/write/show its
 * path, search/web their query or URL; everything else falls back to the
 * first line of the raw arguments. One line by default, click to expand the
 * full arguments / result.
 */
import { memo, useMemo, useState } from 'react';

/** Per-tool summary derivation (loose JSON arg parse, mirroring the GUI). */
function toolSummary(name: string, argsRaw: string): string {
  let parsed: Record<string, unknown> | undefined;
  try {
    const value: unknown = JSON.parse(argsRaw);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      parsed = value as Record<string, unknown>;
    }
  } catch {
    parsed = undefined;
  }
  const firstStr = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const v = parsed?.[key];
      if (typeof v === 'string' && v.trim() !== '') return v.trim();
    }
    return undefined;
  };
  const firstLine = (s: string): string => s.trim().split('\n')[0]?.trim() ?? s;
  switch (name) {
    case 'bash':
      return firstStr('command') ?? firstLine(argsRaw);
    case 'read':
      return firstStr('path') ?? firstLine(argsRaw);
    case 'write':
    case 'edit':
    case 'str_replace_editor':
      return firstStr('path', 'file_path') ?? firstLine(argsRaw);
    case 'search':
      return firstStr('path', 'query', 'glob') ?? firstLine(argsRaw);
    case 'web':
    case 'web_search':
      return firstStr('url', 'query') ?? firstLine(argsRaw);
    case 'todo_write':
      return '更新待办清单';
    case 'goal':
      return firstStr('objective', 'message') ?? firstLine(argsRaw);
    default:
      return (
        firstStr('path', 'file_path', 'query', 'command', 'url', 'message', 'prompt', 'content') ??
        firstLine(argsRaw)
      );
  }
}

export const ToolNode = memo(function ToolNode({
  name,
  args,
  result,
  ok,
  running,
}: {
  name: string;
  args: string;
  result?: string;
  ok?: boolean;
  running?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const summary = useMemo(() => toolSummary(name, args), [name, args]);
  const statusText = running ? '执行中' : ok === undefined ? '' : ok ? '完成' : '失败';
  return (
    <div className={ok === false ? 'tool-card tool-card-err' : 'tool-card'}>
      <button
        className="tool-card-head"
        onClick={() => setOpen((v) => !v)}
        title={open ? '收起' : '展开全文'}
      >
        <span className="tool-card-chevron">{open ? '▾' : '▸'}</span>
        <code className="tool-card-name">{name}</code>
        <span className="tool-card-summary">{summary}</span>
        {statusText && (
          <span className={`tool-card-status ${ok === false ? 'failed' : ok ? 'done' : 'running'}`}>
            {statusText}
          </span>
        )}
      </button>
      {open && (
        <div className="tool-card-body">
          {args && <pre className="tool-card-args">{args}</pre>}
          {result !== undefined && result !== '' && (
            <pre className={ok === false ? 'tool-err' : 'tool-ok'}>{result}</pre>
          )}
        </div>
      )}
    </div>
  );
});
