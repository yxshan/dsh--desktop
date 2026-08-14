/**
 * feature-markdown: full markdown rendering via markdown-it — headings, lists
 * (incl. task checkboxes), tables, blockquotes, links (external open), inline
 * code, code fences with highlight.js + copy button, diff-line coloring, and
 * clickable file references.
 */
import hljs from 'highlight.js';
import MarkdownIt from 'markdown-it';
import { Fragment, memo, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Token } from 'markdown-it';

export interface MarkdownTextProps {
  text: string;
  /** Called when a file reference is clicked (e.g. host.openPath). */
  onOpenPath?: (path: string) => void;
  /** Called when an http(s) link is clicked (e.g. shell.openExternal). */
  onOpenLink?: (url: string) => void;
}

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  typographer: false,
});

// ── code highlighting ────────────────────────────────────────────────────────

function highlight(lang: string, code: string): { html: string; language: string } {
  try {
    if (lang && hljs.getLanguage(lang)) {
      return { html: hljs.highlight(code, { language: lang }).value, language: lang };
    }
    const auto = hljs.highlightAuto(code, [
      'typescript',
      'javascript',
      'python',
      'bash',
      'json',
      'css',
      'shell',
    ]);
    return { html: auto.value, language: auto.language ?? '' };
  } catch {
    return { html: escapeHtml(code), language: '' };
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function isDiff(content: string): boolean {
  return content.split('\n').some((line) => /^[+-](?![-+])/.test(line));
}

// ── file references ──────────────────────────────────────────────────────────

const FILE_REF_RE = /(?:\/[\w.\-/]+\.[A-Za-z0-9]+|\b[\w.-]+(?:\/[\w.-]+)+\.[A-Za-z0-9]+)/g;

function renderFileRefs(text: string, onOpenPath?: (p: string) => void): ReactNode[] {
  if (!onOpenPath) return [text];
  const nodes: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = FILE_REF_RE.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const path = match[0];
    nodes.push(
      <span
        key={key++}
        className="file-ref"
        title={path}
        onClick={(event) => {
          event.stopPropagation();
          onOpenPath(path);
        }}
      >
        {path}
      </span>,
    );
    last = FILE_REF_RE.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

// ── token → React renderer ───────────────────────────────────────────────────

interface RenderProps {
  onOpenPath?: (p: string) => void;
  onOpenLink?: (url: string) => void;
  /** True while rendering inside a link — file references are suppressed there. */
  inLink?: boolean;
}

/** Mutable counter so sibling lists keep unique React keys across recursion. */
interface KeyCounter {
  v: number;
}

function renderOpen(t: Token, children: ReactNode[], key: string, props: RenderProps): ReactNode {
  switch (t.type) {
    case 'paragraph_open':
      return (
        <p className="markdown-paragraph" key={key}>
          {children}
        </p>
      );
    case 'heading_open': {
      const tag = (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(t.tag) ? t.tag : 'h2') as
        | 'h1'
        | 'h2'
        | 'h3'
        | 'h4'
        | 'h5'
        | 'h6';
      const Heading = tag;
      return (
        <Heading className="md-heading" key={key}>
          {children}
        </Heading>
      );
    }
    case 'bullet_list_open':
      return (
        <ul className="md-list" key={key}>
          {children}
        </ul>
      );
    case 'ordered_list_open': {
      const start = t.attrGet('start');
      return (
        <ol className="md-list" key={key} start={start === null ? undefined : Number(start)}>
          {children}
        </ol>
      );
    }
    case 'blockquote_open':
      return (
        <blockquote className="md-quote" key={key}>
          {children}
        </blockquote>
      );
    case 'table_open':
      return (
        <table className="md-table" key={key}>
          {children}
        </table>
      );
    case 'thead_open':
      return <thead key={key}>{children}</thead>;
    case 'tbody_open':
      return <tbody key={key}>{children}</tbody>;
    case 'tr_open':
      return <tr key={key}>{children}</tr>;
    case 'th_open':
      return <th key={key}>{children}</th>;
    case 'td_open':
      return <td key={key}>{children}</td>;
    case 'em_open':
      return <em key={key}>{children}</em>;
    case 'strong_open':
      return <strong key={key}>{children}</strong>;
    case 's_open':
      return <s key={key}>{children}</s>;
    case 'link_open': {
      const href = String(t.attrGet('href') ?? '');
      return (
        <a
          className="md-link"
          href={href}
          key={key}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            props.onOpenLink?.(href);
          }}
        >
          {children}
        </a>
      );
    }
    default:
      return (
        <Fragment key={key}>{children}</Fragment>
      );
  }
}

/**
 * Render a token range into React nodes. Handles markdown-it's open/close
 * token pairing generically; leaf types (inline/text/code/fence/hr/image…)
 * render directly.
 */
function renderRange(
  tokens: readonly Token[],
  start: number,
  props: RenderProps,
  counter: KeyCounter,
): { nodes: ReactNode[]; next: number } {
  const nodes: ReactNode[] = [];
  let i = start;
  const key = (): string => `md-${counter.v++}`;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t === undefined) break;
    if (t.type.endsWith('_close')) return { nodes, next: i };
    if (t.type === 'link_open') {
      // Children of a link must not be file-reference matched (URLs contain
      // dotted segments that look like paths).
      const inner = renderRange(tokens, i + 1, { ...props, inLink: true }, counter);
      nodes.push(renderOpen(t, inner.nodes, key(), props));
      i = inner.next + 1;
      continue;
    }
    if (t.type.endsWith('_open')) {
      if (t.type === 'list_item_open') {
        // Task-list detection: the item's leading inline text begins with a
        // checkbox marker — strip it and render a checkbox row.
        const inlineToken = tokens[i + 1];
        const inlineChildren =
          inlineToken !== undefined && inlineToken.type === 'inline'
            ? (inlineToken.children ?? [])
            : [];
        const first = inlineChildren[0];
        const marker =
          first !== undefined && first.type === 'text'
            ? /^\[([ xX])\]\s+/.exec(String(first.content))
            : null;
        if (marker !== null) {
          const checked = (marker[1] ?? ' ').toLowerCase() === 'x';
          const adjusted: Token[] = [...tokens];
          const stripped: Token[] = inlineChildren.map((child, idx) =>
            idx === 0 ? { ...child, content: String(child.content).replace(/^\[([ xX])\]\s+/, '') } : child,
          ) as Token[];
          adjusted[i + 1] = { ...inlineToken, children: stripped } as Token;
          const inner = renderRange(adjusted, i + 1, props, counter);
          nodes.push(
            <li
              className={checked ? 'md-task checked' : 'md-task'}
              key={key()}
            >
              <span className="md-task-check">{checked ? '☑' : '☐'}</span>
              <span className="md-task-text">{inner.nodes}</span>
            </li>,
          );
          i = inner.next + 1;
          continue;
        }
        const inner = renderRange(tokens, i + 1, props, counter);
        nodes.push(
          <li key={key()}>{inner.nodes}</li>,
        );
        i = inner.next + 1;
        continue;
      }
      const inner = renderRange(tokens, i + 1, props, counter);
      nodes.push(renderOpen(t, inner.nodes, key(), props));
      i = inner.next + 1;
      continue;
    }
    switch (t.type) {
      case 'inline':
        nodes.push(
          <Fragment key={key()}>{renderRange(t.children ?? [], 0, props, counter).nodes}</Fragment>,
        );
        break;
      case 'text':
        nodes.push(
          <Fragment key={key()}>
            {renderFileRefs(String(t.content), props.inLink ? undefined : props.onOpenPath)}
          </Fragment>,
        );
        break;
      case 'code_inline':
        nodes.push(
          <code className="inline-code" key={key()}>
            {String(t.content)}
          </code>,
        );
        break;
      case 'fence':
        nodes.push(
          <CodeBlock key={key()} lang={(t.info ?? '').trim()} content={String(t.content)} />,
        );
        break;
      case 'code_block':
        nodes.push(<CodeBlock key={key()} lang="" content={String(t.content)} />);
        break;
      case 'hr':
        nodes.push(<hr className="md-hr" key={key()} />);
        break;
      case 'image': {
        const src = String(t.attrGet('src') ?? '');
        const isRemote = /^https?:/i.test(src);
        nodes.push(
          <img
            className="md-image"
            key={key()}
            src={src}
            alt={String(t.content)}
            loading="lazy"
            title={isRemote ? '点击在浏览器中打开' : undefined}
            onClick={(event) => {
              event.stopPropagation();
              if (isRemote) {
                event.preventDefault();
                props.onOpenLink?.(src);
              }
            }}
          />,
        );
        break;
      }
      case 'softbreak':
      case 'hardbreak':
        nodes.push(<br key={key()} />);
        break;
      case 'html_block':
      case 'html_inline':
        nodes.push(<Fragment key={key()}>{t.content}</Fragment>);
        break;
      default:
        if (t.content) nodes.push(<Fragment key={key()}>{t.content}</Fragment>);
    }
    i += 1;
  }
  return { nodes, next: tokens.length };
}

// ── components ───────────────────────────────────────────────────────────────

function CodeBlock({ lang, content }: { lang: string; content: string }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const lineCount = content.split('\n').length;
  // Collapse long blocks (UX): show a "展开" affordance beyond ~24 lines.
  const long = lineCount > 24;
  const visible = long && !expanded;

  const copy = (): void => {
    void navigator.clipboard
      .writeText(content)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  const diff = lang === 'diff' || isDiff(content);
  let body: ReactNode;
  if (diff) {
    const lines = content.replace(/\n$/, '').split('\n');
    body = (
      <code>
        {lines.map((line, i) => {
          const cls = line.startsWith('+')
            ? 'diff-add'
            : line.startsWith('-')
              ? 'diff-del'
              : line.startsWith('@@')
                ? 'diff-meta'
                : '';
          return (
            <div key={i} className={cls}>
              {line || ' '}
            </div>
          );
        })}
      </code>
    );
  } else {
    const { html } = highlight(lang, content);
    body = <code dangerouslySetInnerHTML={{ __html: html }} />;
  }

  return (
    <div className="code-block-wrap">
      <div className="code-block-head">
        <span className="code-block-lang">
          {lang || 'text'}
          {long ? ` · ${lineCount} 行` : ''}
        </span>
        <div className="code-block-actions">
          {long && (
            <button className="code-copy" onClick={() => setExpanded((v) => !v)}>
              {visible ? `展开全文（${lineCount} 行）` : '收起'}
            </button>
          )}
          <button className="code-copy" onClick={copy}>
            {copied ? '已复制 ✓' : '复制'}
          </button>
        </div>
      </div>
      <pre className={visible ? 'code-block code-block-collapsed' : 'code-block'} data-language={lang}>
        {body}
      </pre>
    </div>
  );
}

export const MarkdownText = memo(function MarkdownText({
  text,
  onOpenPath,
  onOpenLink,
}: MarkdownTextProps) {
  const tokens = useMemo(() => md.parse(text, {}), [text]);
  const nodes = useMemo(
    () => renderRange(tokens, 0, { onOpenPath, onOpenLink }, { v: 0 }).nodes,
    [tokens, onOpenPath, onOpenLink],
  );
  return <div className="markdown-text">{nodes}</div>;
});
