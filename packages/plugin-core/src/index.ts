/**
 * Lightweight plugin core (DSH-style contribution points, no Cordis).
 *
 * Plugins declare declarative contributions (commands / keybindings /
 * settings / panels / status items) and an `activate(ctx)` hook. The host
 * validates, installs, and drives the lifecycle; plugins never import each
 * other — they communicate through `FeatureContext` (typed IPC + events +
 * settings) only.
 */
import type { ComponentType, ReactNode } from 'react';
import type { IpcContract, IpcInvoker, DesktopEventEnvelope } from '@dsh-desktop/protocol';

// ── contribution points ──────────────────────────────────────────────────────

export interface CommandDef {
  /** Unique id, conventionally `namespace.action` (e.g. `theme.toggle`). */
  id: string;
  /** Human title shown in the command palette. */
  title: string;
  /** Extra search terms for the palette. */
  keywords?: string;
  run(ctx: FeatureContext): void | Promise<void>;
}

export interface KeybindingDef {
  /** Command id this accelerator triggers. */
  commandId: string;
  /** Electron accelerator syntax, e.g. `CmdOrCtrl+K`. */
  accelerator: string;
  /** Optional gate — e.g. only when a session is selected. */
  when?: (ctx: FeatureContext) => boolean;
}

export type SettingKind = 'select' | 'toggle' | 'text' | 'textarea';

export interface SettingSchema {
  /** Namespaced key, e.g. `theme.mode`; persisted in the local store. */
  key: string;
  label: string;
  kind: SettingKind;
  options?: { value: string; label: string }[];
  default: unknown;
}

export interface StatusItem {
  id: string;
  order?: number;
  render(ctx: FeatureContext): ReactNode;
}

export type PanelSlot = 'sidebar' | 'chat-extra' | 'overlay' | 'header-actions';

export interface PanelContribution {
  id: string;
  slot: PanelSlot;
  order?: number;
  Component: ComponentType<{ ctx: FeatureContext }>;
}

// ── context / plugin / host ──────────────────────────────────────────────────

/** Read-only shell facts a feature can react to. */
export interface ShellState {
  selectedSessionId?: string;
  sessionCount: number;
  connectionState: string;
  currentModel?: { provider: string; model: string };
}

export interface FeatureContext {
  readonly ipc: IpcInvoker<IpcContract>;
  /** Subscribe to normalized host events (same stream the chat uses). */
  onEvent(listener: (envelope: DesktopEventEnvelope) => void): () => void;
  /** Push a one-line transient notice for a session (rendered in the chat notice strip). */
  notify(sessionId: string, text: string): void;
  getSetting<T>(key: string): T;
  setSetting(key: string, value: unknown): Promise<void>;
  /** Subscribe to local setting changes (key) — e.g. the theme plugin reapplies. */
  onSettingChange(listener: (key: string) => void): () => void;
  getState(): ShellState;
  runCommand(id: string): Promise<void>;
  /** All registered commands (for the palette / slash suggestions). */
  getCommands(): CommandDef[];
}

export interface DshDesktopPlugin {
  id: string;
  version: string;
  contributes?: {
    commands?: CommandDef[];
    keybindings?: KeybindingDef[];
    settings?: SettingSchema[];
    statusItems?: StatusItem[];
    panels?: PanelContribution[];
  };
  activate(ctx: FeatureContext): void | Promise<void>;
  deactivate?(): void;
}

export interface PluginHost {
  readonly ctx: FeatureContext;
  install(plugin: DshDesktopPlugin): void;
  activateAll(): Promise<void>;
  getCommands(): CommandDef[];
  getKeybindings(): KeybindingDef[];
  getSettingsSchema(): SettingSchema[];
  getStatusItems(): StatusItem[];
  getPanels(slot: PanelSlot): PanelContribution[];
  /** Installed plugins (id/version/contribution summary) — for inventory views. */
  getInstalled(): { id: string; version: string; contributes: { commands: number; keybindings: number; settings: number; statusItems: number; panels: number } }[];
  getSetting<T>(key: string): T;
  runCommand(id: string): Promise<void>;
  /** Notify React subscribers on settings/command/state changes. */
  subscribe(listener: () => void): () => void;
}

export interface PluginHostOptions {
  ipc: IpcInvoker<IpcContract>;
  onEvent(listener: (envelope: DesktopEventEnvelope) => void): () => void;
  getState(): ShellState;
  loadSetting(key: string): Promise<unknown>;
  saveSetting(key: string, value: unknown): Promise<void>;
  notify(sessionId: string, text: string): void;
}

export function createPluginHost(options: PluginHostOptions): PluginHost {
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[plugin-core] subscriber threw:', error);
      }
    }
  };

  const plugins: DshDesktopPlugin[] = [];
  const commands = new Map<string, CommandDef>();
  const keybindings: KeybindingDef[] = [];
  const settingsSchema = new Map<string, SettingSchema>();
  const statusItems: StatusItem[] = [];
  const panels: PanelContribution[] = [];
  const settings = new Map<string, unknown>();
  const settingListeners = new Set<(key: string) => void>();
  const active = new Map<string, DshDesktopPlugin>();

  const ctx: FeatureContext = {
    ipc: options.ipc,
    onEvent: options.onEvent,
    notify: options.notify,
    getSetting<T>(key: string): T {
      return (settings.get(key) as T | undefined) ?? (settingsSchema.get(key)?.default as T);
    },
    async setSetting(key, value) {
      settings.set(key, value);
      await options.saveSetting(key, value);
      for (const listener of [...settingListeners]) {
        try {
          listener(key);
        } catch (error) {
          console.error('[plugin-core] setting listener threw:', error);
        }
      }
      notify();
    },
    onSettingChange(listener) {
      settingListeners.add(listener);
      return () => settingListeners.delete(listener);
    },
    getState: options.getState,
    async runCommand(id) {
      await host.runCommand(id);
    },
    getCommands: () => [...commands.values()],
  };

  const host: PluginHost = {
    ctx,
    install(plugin) {
      if (plugins.some((p) => p.id === plugin.id)) {
        throw new Error(`plugin-core: duplicate plugin id ${plugin.id}`);
      }
      plugins.push(plugin);
      const c = plugin.contributes;
      if (c?.commands) {
        for (const cmd of c.commands) {
          if (commands.has(cmd.id)) throw new Error(`plugin-core: duplicate command ${cmd.id}`);
          commands.set(cmd.id, cmd);
        }
      }
      if (c?.keybindings) keybindings.push(...c.keybindings);
      if (c?.settings) {
        for (const s of c.settings) {
          if (settingsSchema.has(s.key)) {
            throw new Error(`plugin-core: duplicate setting ${s.key}`);
          }
          settingsSchema.set(s.key, s);
        }
      }
      if (c?.statusItems) statusItems.push(...c.statusItems);
      if (c?.panels) panels.push(...c.panels);
    },
    async activateAll() {
      for (const plugin of plugins) {
        if (active.has(plugin.id)) continue;
        await plugin.activate(ctx);
        active.set(plugin.id, plugin);
        // Load persisted settings for this plugin's declared keys.
        for (const [key, schema] of settingsSchema) {
          if (settings.has(key)) continue;
          try {
            const persisted = await options.loadSetting(key);
            settings.set(key, persisted ?? schema.default);
          } catch {
            settings.set(key, schema.default);
          }
        }
      }
      notify();
    },
    getCommands: () => [...commands.values()],
    getKeybindings: () => [...keybindings],
    getSettingsSchema: () => [...settingsSchema.values()],
    getStatusItems: () =>
      [...statusItems].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    getPanels(slot) {
      return panels
        .filter((p) => p.slot === slot)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    },
    getInstalled() {
      return plugins.map((plugin) => {
        const c = plugin.contributes;
        return {
          id: plugin.id,
          version: plugin.version,
          contributes: {
            commands: c?.commands?.length ?? 0,
            keybindings: c?.keybindings?.length ?? 0,
            settings: c?.settings?.length ?? 0,
            statusItems: c?.statusItems?.length ?? 0,
            panels: c?.panels?.length ?? 0,
          },
        };
      });
    },
    getSetting<T>(key: string): T {
      return ctx.getSetting<T>(key);
    },
    async runCommand(id) {
      const command = commands.get(id);
      if (!command) throw new Error(`plugin-core: unknown command ${id}`);
      await command.run(ctx);
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return host;
}
