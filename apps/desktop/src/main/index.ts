import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, shell, Tray } from 'electron';
import { basename, extname, join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { EVENT_PUSH_CHANNEL, IpcChannels, defineIpcHandlers } from '@dsh-desktop/protocol';
import type {
  ConnectionStatus,
  DesktopEventEnvelope,
  ImageAttachment,
  IpcContract,
  IpcHandlerRegistration,
} from '@dsh-desktop/protocol';
import { createClientRuntime } from '@dsh-desktop/client-runtime';

/**
 * App shell (docs/DESIGN.md §4.3): owns windows, tray, notifications,
 * single-instance and the typed IPC host. The connection layer lives in
 * `client-runtime`; the shell only adapts it to Electron surfaces.
 */

const BASE_URL = process.env['DSH_WEB_URL'] ?? 'http://127.0.0.1:3080';

let connectionStatus: ConnectionStatus = { state: 'disconnected', detail: 'not started' };
let mainWindow: BrowserWindow | undefined;
let tray: Tray | undefined;
let isQuitting = false;

/** Client system prefs (main-process behaviors); mirrored from the local store. */
const systemPrefs: Record<string, unknown> = {
  minimizeToTray: true,
  notifyApproval: true,
  notifySessionDone: true,
  autoLaunch: false,
};

function applySystemPrefs(): void {
  // Only call setLoginItemSettings when enabling — calling it to disable on an
  // unsigned dev build raises "Operation not permitted" on macOS.
  if (systemPrefs.autoLaunch === true) {
    app.setLoginItemSettings({ openAtLogin: true });
  }
}

async function loadSystemPrefs(): Promise<void> {
  const store = getLocalStore();
  for (const key of Object.keys(systemPrefs)) {
    const value = await store.get(key);
    if (value !== undefined) systemPrefs[key] = value;
  }
  applySystemPrefs();
}

const runtime = createClientRuntime(
  { baseUrl: BASE_URL },
  {
    onStatus: (status) => {
      connectionStatus = status;
    },
    onEvent: (envelope) => {
      broadcast(envelope);
      maybeNotify(envelope);
    },
  },
);

function broadcast(envelope: DesktopEventEnvelope): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(EVENT_PUSH_CHANNEL, envelope);
  }
}

/** Native notification for events that matter while the window is unfocused. */
function maybeNotify(envelope: DesktopEventEnvelope): void {
  const event = envelope.payload;
  const focused = BrowserWindow.getFocusedWindow() !== null;
  if (focused || Notification.isSupported() === false) return;
  if (event.type === 'approval.pending' && systemPrefs.notifyApproval !== false) {
    new Notification({
      title: '工具审批请求',
      body: `${event.toolName}${event.reason ? ` — ${event.reason}` : ''}`,
    }).show();
  }
  if (event.type === 'session.done' && systemPrefs.notifySessionDone !== false) {
    new Notification({
      title: '会话完成',
      body: '模型回复已完成，可以查看结果',
    }).show();
  }
}

/** App icon (dev/runtime): generated asset under apps/desktop/build. */
const APP_ICON_PATH = join(import.meta.dirname, '../../build/icon-512.png');

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 860,
    minHeight: 600,
    title: 'DSH Desktop',
    icon: APP_ICON_PATH,
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = undefined;
  });
  // Minimize-to-tray: closing hides the window instead of quitting.
  win.on('close', (event) => {
    if (!isQuitting && systemPrefs.minimizeToTray !== false) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('ready-to-show', () => win.show());

  // Surface renderer problems in the terminal for easier debugging.
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error(`[renderer] did-fail-load ${errorCode}: ${errorDescription}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[renderer] process gone: ${details.reason} (${details.exitCode})`);
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }
  return win;
}

function focusMainWindow(): void {
  if (mainWindow === undefined) {
    mainWindow = createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function createTray(): void {
  const iconPath = join(import.meta.dirname, '../../build/icon-32.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon.isEmpty() ? nativeImage.createFromDataURL(TRAY_FALLBACK_ICON) : icon);
  tray.setToolTip('DSH Desktop');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示窗口', click: focusMainWindow },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() },
    ]),
  );
}

/** Fallback tray glyph (16×16) if the on-disk icon is missing. */
const TRAY_FALLBACK_ICON =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAZ0lEQVR4nO3O2QkAIBADUXu1A/sH7UD3SFyFBPI9rzXtt/Ux5+5lYRrEG4ZCsvEUAhUPIdBxN6IUwIqbEaUAdvyIEEAAAcoBNxDb+BMAJsIUfwLAQLjiaEQojkKk4hkILOyF0MIaawtPivVgh4CCywAAAABJRU5ErkJggg==';

/**
 * Auto-update (docs/DESIGN.md §9.3): dormant unless the app is packaged and
 * `DSH_UPDATE_FEED_URL` points at a real generic feed. Dynamic import keeps
 * electron-updater out of the dev bundle.
 */
function setupAutoUpdater(): void {
  if (!app.isPackaged) return;
  const feedUrl = process.env['DSH_UPDATE_FEED_URL'];
  if (!feedUrl) return;
  void import('electron-updater')
    .then(({ autoUpdater }) => {
      autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
      autoUpdater.checkForUpdatesAndNotify().catch((error) => {
        console.error('[dsh-desktop] update check failed:', error);
      });
    })
    .catch((error) => {
      console.error('[dsh-desktop] electron-updater load failed:', error);
    });
}

/**
 * Native image picker: shows an open dialog, reads the chosen file and
 * returns base64 image bytes (the wire `data` slot of a prompt image block).
 */
async function pickImage(): Promise<ImageAttachment | null> {
  const result = await dialog.showOpenDialog({
    title: '选择图片',
    properties: ['openFile'],
    filters: [
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] },
    ],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0]!;
  const buffer = await readFile(filePath);
  const mediaType =
    (extname(filePath) === '.png' ? 'image/png' : extname(filePath) === '.gif' ? 'image/gif' : extname(filePath) === '.webp' ? 'image/webp' : 'image/jpeg');
  return {
    mediaType,
    name: basename(filePath),
    data: buffer.toString('base64'),
  };
}

/**
 * Local settings store: a JSON file under the app's userData dir, backed by a
 * process cache. All client-side plugin settings persist here (theme, keybinds,
 * window state …) — never on the dsh web host.
 */
class LocalStore {
  private cache: Record<string, unknown> = {};
  private file: string | undefined;
  private loaded = false;

  constructor(private readonly dir: string) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.file = join(this.dir, 'local-settings.json');
    try {
      this.cache = JSON.parse(await readFile(this.file, 'utf8')) as Record<string, unknown>;
    } catch {
      this.cache = {};
    }
    this.loaded = true;
  }

  async get(key: string): Promise<unknown> {
    await this.ensureLoaded();
    return this.cache[key];
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.ensureLoaded();
    this.cache[key] = value;
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.file!, JSON.stringify(this.cache, null, 2));
  }

  /** Wipe all local settings (data-maintenance "reset to defaults"). */
  async clear(): Promise<void> {
    this.cache = {};
    this.loaded = true;
    try {
      await writeFile(this.file!, '{}');
    } catch {
      // File may not exist yet — nothing to clear.
    }
  }
}

const handlers = defineIpcHandlers<IpcContract>();

const registrations: IpcHandlerRegistration<IpcContract>[] = [
  handlers.handle(IpcChannels.connectionStatus, () => connectionStatus),
  handlers.handle(IpcChannels.connectionSnapshot, () => runtime.snapshot()),
  handlers.handle(IpcChannels.connectionReconnect, () => runtime.reconnect()),

  handlers.handle(IpcChannels.sessionList, () => runtime.snapshot().then((s) => s.sessions)),
  handlers.handle(IpcChannels.sessionSearch, (request) => runtime.searchSessions(request.query)),
  handlers.handle(IpcChannels.sessionCreate, (request) => runtime.createSession(request.cwd)),
  handlers.handle(IpcChannels.sessionRename, (request) =>
    runtime.renameSession(request.id, request.title),
  ),
  handlers.handle(IpcChannels.sessionFork, (request) =>
    runtime.forkSession(request.sessionId, request.atSeq),
  ),
  handlers.handle(IpcChannels.sessionCommand, (request) =>
    runtime.executeCommand(request.sessionId, request.line),
  ),

  handlers.handle(IpcChannels.messageSend, (request) =>
    runtime.sendMessage(request.sessionId, request.text, request.images),
  ),
  handlers.handle(IpcChannels.messageCancel, (request) => runtime.cancelMessage(request.sessionId)),
  handlers.handle(IpcChannels.messageHistory, (request) =>
    runtime.fetchHistory(request.sessionId, request.beforeSeq),
  ),

  handlers.handle(IpcChannels.approvalRespond, (request) => runtime.respondApproval(request)),
  handlers.handle(IpcChannels.questionRespond, (request) => runtime.respondQuestion(request)),
  handlers.handle(IpcChannels.imagePick, () => pickImage()),
  handlers.handle(IpcChannels.linkOpen, async (request) => {
    // http(s) only — never hand arbitrary schemes to the OS opener.
    if (/^https?:\/\//i.test(request.url)) {
      await shell.openExternal(request.url);
    }
  }),

  handlers.handle(IpcChannels.workspaceList, () => runtime.listWorkspaces()),
  handlers.handle(IpcChannels.workspaceCreate, (request) => runtime.createWorkspace(request.path)),
  handlers.handle(IpcChannels.workspaceArchiveSession, (request) =>
    runtime.archiveSession(request.sessionId),
  ),

  handlers.handle(IpcChannels.goalCreate, (request) =>
    runtime.createGoal(request.sessionId, request.objective),
  ),
  handlers.handle(IpcChannels.subagentList, (request) =>
    runtime.listSubagents(request.parentSessionId),
  ),
  handlers.handle(IpcChannels.subagentHistory, (request) =>
    runtime.subagentHistory(request.parentSessionId, request.childSessionId, request.mode),
  ),
  handlers.handle(IpcChannels.skillList, async (request) => ({
    skills: await runtime.listSkills(request.sessionId),
  })),

  handlers.handle(IpcChannels.sessionModels, (request) => runtime.sessionModels(request.sessionId)),
  handlers.handle(IpcChannels.sessionSelectModel, (request) =>
    runtime.selectModel(request.sessionId, request.provider, request.model),
  ),

  handlers.handle(IpcChannels.settingsDescribe, () => runtime.describeSettings()),
  handlers.handle(IpcChannels.settingsOpenDocument, () => runtime.openSettingsDocument()),
  handlers.handle(IpcChannels.settingsMutate, (request) =>
    runtime.settingsMutate(request.ns, request.ops, request.expectedRevision),
  ),
];

// ── local store wiring ───────────────────────────────────────────────────────

let localStore: LocalStore | undefined;

function getLocalStore(): LocalStore {
  if (localStore === undefined) {
    localStore = new LocalStore(app.getPath('userData'));
  }
  return localStore;
}

registrations.push(
  handlers.handle(IpcChannels.storageGet, (request) => getLocalStore().get(request.key)),
  handlers.handle(IpcChannels.storageSet, async (request) => {
    await getLocalStore().set(request.key, request.value);
    return { saved: true as const };
  }),
  handlers.handle(IpcChannels.storageClear, async () => {
    await getLocalStore().clear();
    return { cleared: true as const };
  }),
  handlers.handle(IpcChannels.systemSyncPrefs, (request) => {
    for (const key of Object.keys(systemPrefs)) {
      if (request.prefs[key] !== undefined) systemPrefs[key] = request.prefs[key];
    }
    applySystemPrefs();
    return { applied: true as const };
  }),
);

// ── single instance ─────────────────────────────────────────────────────────

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', focusMainWindow);

  void app.whenReady().then(() => {
    for (const registration of registrations) {
      ipcMain.handle(registration.channel, (_event, request: unknown) =>
        registration.handler(request as never),
      );
    }
    void loadSystemPrefs().then(() => {
      runtime.start();
      // Custom dock icon in dev (packaged apps use the bundled .icns).
      if (process.platform === 'darwin') {
        const dockIcon = nativeImage.createFromPath(APP_ICON_PATH);
        if (!dockIcon.isEmpty()) app.dock?.setIcon(dockIcon);
      }
      createWindow();
      createTray();
      setupAutoUpdater();
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  runtime.stop();
});
