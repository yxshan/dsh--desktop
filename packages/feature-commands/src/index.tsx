/**
 * feature-commands: the command palette (Cmd+K) and the slash-command
 * suggestion list. The palette's open state is owned by this package (a small
 * external store) so commands (`palette.open`) and keybindings can toggle it
 * without coupling to the shell.
 */
import {
  forwardRef,
  useImperativeHandle,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import type { SkillView } from '@dsh-desktop/protocol';
import type { CommandDef, DshDesktopPlugin, FeatureContext } from '@dsh-desktop/plugin-core';

// ── palette visibility store (package-private) ───────────────────────────────

let paletteOpen = false;
const openListeners = new Set<() => void>();
const notifyOpen = (): void => {
  for (const listener of [...openListeners]) listener();
};

export function openPalette(): void {
  if (!paletteOpen) {
    paletteOpen = true;
    notifyOpen();
  }
}
export function closePalette(): void {
  if (paletteOpen) {
    paletteOpen = false;
    notifyOpen();
  }
}
export function isPaletteOpen(): boolean {
  return paletteOpen;
}
function subscribeOpen(listener: () => void): () => void {
  openListeners.add(listener);
  return () => openListeners.delete(listener);
}

// ── palette panel (overlay slot) ─────────────────────────────────────────────

function PalettePanel({ ctx }: { ctx: FeatureContext }) {
  const open = useSyncExternalStore(subscribeOpen, isPaletteOpen);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = [...ctx.getCommands(), ...customCommandsAsDefs(ctx)];
    if (!q) return all;
    return all.filter(
      (c) =>
        c.id.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        (c.keywords ?? '').toLowerCase().includes(q),
    );
  }, [query, open, ctx]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => setActiveIndex(0), [query]);

  if (!open) return null;

  const run = (index: number): void => {
    const command = commands[index];
    if (!command) return;
    closePalette();
    void ctx.runCommand(command.id);
  };

  return (
    <div className="palette-overlay" onClick={closePalette}>
      <div className="palette" onClick={(event) => event.stopPropagation()}>
        <input
          ref={inputRef}
          className="palette-input"
          placeholder="输入命令…（↑↓ 选择，Enter 执行，Esc 关闭）"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActiveIndex((i) => Math.min(i + 1, commands.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex((i) => Math.max(i - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              run(activeIndex);
            } else if (event.key === 'Escape') {
              closePalette();
            }
          }}
        />
        <ul className="palette-list">
          {commands.length === 0 && <li className="palette-empty">无匹配命令</li>}
          {commands.map((command, index) => (
            <li
              key={command.id}
              className={index === activeIndex ? 'palette-item active' : 'palette-item'}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => run(index)}
            >
              <span className="palette-title">{command.title}</span>
              <code className="palette-id">{command.id}</code>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ── the plugin ───────────────────────────────────────────────────────────────

export const commandsPlugin: DshDesktopPlugin = {
  id: 'commands',
  version: '0.1.0',
  contributes: {
    commands: [
      {
        id: 'palette.open',
        title: '打开命令面板',
        keywords: 'cmd k 命令 palette',
        run: () => openPalette(),
      },
      {
        id: 'palette.close',
        title: '关闭命令面板',
        keywords: 'esc 关闭',
        run: () => closePalette(),
      },
    ],
    settings: [
      {
        key: 'commands.custom',
        label: '自定义命令（JSON 数组）',
        kind: 'textarea',
        default: '[]',
      },
    ],
    panels: [{ id: 'palette', slot: 'overlay', Component: PalettePanel }],
  },
  activate() {
    // no-op — the palette owns its state via the external store.
  },
};

// ── user-defined commands (commands.custom setting) ──────────────────────────

export interface CustomCommandConfig {
  name: string;
  title?: string;
  /** Sends this text to the current session (macro). */
  message?: string;
  /** Runs an existing command by id. */
  commandId?: string;
}

export function parseCustomCommands(raw: unknown): CustomCommandConfig[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is CustomCommandConfig => {
    if (typeof c !== 'object' || c === null) return false;
    const item = c as Record<string, unknown>;
    return (
      typeof item['name'] === 'string' &&
      item['name'] !== '' &&
      (typeof item['message'] === 'string' || typeof item['commandId'] === 'string')
    );
  });
}

/** Turn the configured custom commands into runnable CommandDefs. */
export function customCommandsAsDefs(ctx: FeatureContext): CommandDef[] {
  return parseCustomCommands(ctx.getSetting('commands.custom')).map((config) => ({
    id: `custom.${config.name}`,
    title: config.title ?? config.name,
    keywords: `自定义 ${config.name} custom`,
    run: async (runCtx) => {
      if (config.message !== undefined) {
        const sessionId = runCtx.getState().selectedSessionId;
        if (!sessionId) throw new Error('请先选择一个会话再执行自定义命令');
        await runCtx.ipc.call('message:send', { sessionId, text: config.message });
      } else if (config.commandId) {
        await runCtx.runCommand(config.commandId);
      }
    },
  }));
}

// ── slash command menu (grouped, collapsible — official-GUI style) ──────────

export interface SlashMenuHandle {
  /** Returns true when the key was consumed by the menu. */
  handleKey(event: KeyboardEvent): boolean;
}

export interface SlashCommandMenuProps {
  ctx: FeatureContext;
  /** The current composer text (starts with "/"). */
  query: string;
  onRunCommand: (commandId: string) => void;
  onInsertSkill: (skillName: string) => void;
}

interface MenuItem {
  kind: 'command' | 'skill';
  id: string;
  title: string;
  desc: string;
}

export const SlashCommandMenu = forwardRef<SlashMenuHandle, SlashCommandMenuProps>(
  function SlashCommandMenu({ ctx, query, onRunCommand, onInsertSkill }, ref) {
    const [skills, setSkills] = useState<SkillView[]>([]);
    const [loading, setLoading] = useState(false);
    const [groupsOpen, setGroupsOpen] = useState({ commands: true, skills: true });
    const [activeIndex, setActiveIndex] = useState(0);

    // Fetch skills for the current session when the menu opens.
    useEffect(() => {
      const sessionId = ctx.getState().selectedSessionId;
      if (!sessionId) return;
      let cancelled = false;
      let attempts = 0;
      const tryLoad = (): void => {
        if (cancelled || attempts >= 3) return;
        attempts += 1;
        setLoading(true);
        void ctx.ipc
          .call('skill:list', { sessionId })
          .then((res) => {
            if (!cancelled) setSkills([...res.skills]);
          })
          .catch(() => {
            if (!cancelled) setTimeout(tryLoad, 1200 * attempts);
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
      };
      tryLoad();
      return () => {
        cancelled = true;
      };
    }, [ctx]);

    const commands = useMemo(() => {
      const q = query.slice(1).trim().toLowerCase();
      const all = [...ctx.getCommands(), ...customCommandsAsDefs(ctx)];
      if (!q) return all;
      return all.filter(
        (c) =>
          c.id.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          (c.keywords ?? '').toLowerCase().includes(q),
      );
    }, [query, ctx]);

    const skillItems = useMemo(() => {
      const q = query.slice(1).trim().toLowerCase();
      if (!q) return skills;
      return skills.filter(
        (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
      );
    }, [query, skills]);

    const items = useMemo<MenuItem[]>(() => {
      const list: MenuItem[] = [];
      if (groupsOpen.commands) {
        for (const c of commands) list.push({ kind: 'command', id: c.id, title: c.title, desc: c.id });
      }
      if (groupsOpen.skills) {
        for (const s of skillItems) {
          list.push({ kind: 'skill', id: s.name, title: `/${s.name}`, desc: s.description });
        }
      }
      return list;
    }, [commands, skillItems, groupsOpen]);

    useEffect(() => setActiveIndex(0), [query, groupsOpen]);

    useImperativeHandle(
      ref,
      () => ({
        handleKey(event) {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
            return true;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((i) => Math.max(i - 1, 0));
            return true;
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            const item = items[activeIndex];
            if (item) {
              event.preventDefault();
              if (item.kind === 'command') onRunCommand(item.id);
              else onInsertSkill(item.id);
              return true;
            }
          }
          return false;
        },
      }),
      [items, activeIndex, onRunCommand, onInsertSkill],
    );

    const toggleGroup = (group: 'commands' | 'skills'): void => {
      setGroupsOpen((prev) => ({ ...prev, [group]: !prev[group] }));
    };

    let flatIndex = 0;
    const renderGroup = (
      key: 'commands' | 'skills',
      title: string,
      list: readonly { id: string; title: string; desc: string }[],
    ): ReactNode => {
      if (!groupsOpen[key] || list.length === 0) return null;
      return (
        <div key={key} className="slash-group">
          {list.map((item) => {
            const index = flatIndex++;
            const active = index === activeIndex;
            return (
              <div
                key={`${key}-${item.id}`}
                className={active ? 'slash-item-row active' : 'slash-item-row'}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() =>
                  key === 'commands' ? onRunCommand(item.id) : onInsertSkill(item.id)
                }
              >
                <span className="slash-item-title">{item.title}</span>
                <span className="slash-item-desc">{item.desc}</span>
              </div>
            );
          })}
        </div>
      );
    };

    const commandCount = commands.length;
    const skillCount = skillItems.length;

    return (
      <div className="slash-menu">
        <div className="slash-group-header" onClick={() => toggleGroup('commands')}>
          <span className="slash-chevron">{groupsOpen.commands ? '▾' : '▸'}</span>
          <span>命令（{commandCount}）</span>
        </div>
        {renderGroup(
          'commands',
          '命令',
          commands.map((c) => ({ id: c.id, title: c.title, desc: c.id })),
        )}

        <div className="slash-group-header" onClick={() => toggleGroup('skills')}>
          <span className="slash-chevron">{groupsOpen.skills ? '▾' : '▸'}</span>
          <span>技能（{skillCount}）{loading ? '…' : ''}</span>
        </div>
        {renderGroup(
          'skills',
          '技能',
          skillItems.map((s) => ({ id: s.name, title: s.name, desc: s.description })),
        )}

        {items.length === 0 && (
          <div className="slash-empty">
            {loading ? '技能加载中…' : '无匹配项'}
          </div>
        )}
      </div>
    );
  },
);
