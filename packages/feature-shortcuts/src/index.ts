/**
 * feature-shortcuts: maps accelerators to commands. The shell owns the
 * keydown listener; this plugin only declares the bindings (and exports a
 * matcher helper the shell uses).
 */
import type { DshDesktopPlugin, KeybindingDef } from '@dsh-desktop/plugin-core';

export const SHORTCUTS: KeybindingDef[] = [
  { commandId: 'palette.open', accelerator: 'CmdOrCtrl+K' },
  { commandId: 'session.new', accelerator: 'CmdOrCtrl+N' },
  { commandId: 'session.search', accelerator: 'CmdOrCtrl+P' },
  { commandId: 'theme.toggle', accelerator: 'CmdOrCtrl+Shift+L' },
  { commandId: 'palette.close', accelerator: 'Escape' },
];

/**
 * Match an Electron-style accelerator against a KeyboardEvent.
 * Supports: CmdOrCtrl / Cmd / Ctrl / Shift / Alt + single key.
 */
export function matchAccelerator(accelerator: string, event: KeyboardEvent): boolean {
  const parts = accelerator.split('+');
  const key = parts[parts.length - 1]!;
  const mods = new Set(parts.slice(0, -1));
  const has = (m: string): boolean =>
    mods.has(m) ||
    (m === 'CmdOrCtrl' && mods.has('Cmd')) ||
    (m === 'CmdOrCtrl' && mods.has('Ctrl'));

  if ((has('CmdOrCtrl') && !(event.metaKey || event.ctrlKey)) || (!has('CmdOrCtrl') && (event.metaKey || event.ctrlKey))) {
    return false;
  }
  if (has('Shift') !== event.shiftKey) return false;
  if (has('Alt') !== event.altKey) return false;
  if (key === 'Escape') return event.key === 'Escape';
  if (key.length === 1) return event.key.toLowerCase() === key.toLowerCase();
  return event.key === key;
}

export const shortcutsPlugin: DshDesktopPlugin = {
  id: 'shortcuts',
  version: '0.1.0',
  contributes: { keybindings: SHORTCUTS },
  activate() {
    // Bindings are consumed by the shell's global keydown listener.
  },
};
