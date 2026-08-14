/**
 * GUI-style command execution card (like bash tool rows): one line with the
 * command line + status; click to expand the settled result text.
 */
import { memo, useState } from 'react';

export const CommandNode = memo(function CommandNode({
  name,
  args,
  state,
  ok,
  result,
}: {
  name: string;
  args: string;
  state: 'running' | 'done';
  ok?: boolean;
  result?: string;
}) {
  const [open, setOpen] = useState(false);
  const statusText = state === 'running' ? '执行中' : ok === true ? '完成' : '失败';
  return (
    <div
      className={state === 'done' && ok !== true ? 'command-card command-card-err' : 'command-card'}
    >
      <button
        className="command-card-head"
        onClick={() => setOpen((v) => !v)}
        title={open ? '收起' : '展开结果'}
      >
        <span className="tool-card-chevron">{open ? '▾' : '▸'}</span>
        <code className="command-card-line">
          /{name}
          {args.trim() !== '' ? ` ${args.trim()}` : ''}
        </code>
        <span
          className={`command-card-status ${
            state === 'running' ? 'running' : ok === true ? 'done' : 'failed'
          }`}
        >
          {statusText}
        </span>
      </button>
      {open && result !== undefined && result !== '' && (
        <div className="command-card-body">
          <pre className={ok === true ? 'tool-ok' : 'tool-err'}>{result}</pre>
        </div>
      )}
    </div>
  );
});
