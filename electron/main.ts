// Vivid Desktop Shell (Electron Main Process)
// Wraps Vivid's live app (with bundled offline fallback), manages window bounds,
// system tray, safe external links, and native OS desktop notifications.
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  shell,
  Tray,
} from "electron";
import fs from "node:fs";
import path from "node:path";

const ONLINE_URL = "https://vivid.redrepost84.workers.dev";
const DEV_URL = process.env.VIVID_DEV_URL?.trim() || "";
const ENTRY_URL = DEV_URL || ONLINE_URL;

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let loadedOfflineFallback = false;

function resolveAsset(...segments: string[]): string {
  if (app.isPackaged) {
    const resPath = path.join(process.resourcesPath, ...segments);
    if (fs.existsSync(resPath)) return resPath;
  }
  return path.join(__dirname, "../..", ...segments);
}

function getAppIcon(): Electron.NativeImage {
  const icoPath = resolveAsset("electron", "assets", "icon.ico");
  const pngPath = resolveAsset("public", "icon-192.png");
  const picked = fs.existsSync(icoPath) ? icoPath : pngPath;
  return fs.existsSync(picked) ? nativeImage.createFromPath(picked) : nativeImage.createEmpty();
}

function getWindowStatePath(): string {
  return path.join(app.getPath("userData"), "window-state.json");
}

function readWindowState(): WindowState {
  const fallback: WindowState = { width: 1360, height: 860, maximized: false };
  try {
    const parsed = JSON.parse(fs.readFileSync(getWindowStatePath(), "utf8")) as Partial<WindowState>;
    const width = typeof parsed.width === "number" ? Math.max(760, parsed.width) : fallback.width;
    const height = typeof parsed.height === "number" ? Math.max(540, parsed.height) : fallback.height;
    const out: WindowState = { width, height, maximized: Boolean(parsed.maximized) };
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      const display = screen.getDisplayMatching({ x: parsed.x, y: parsed.y, width, height });
      const area = display.workArea;
      if (
        parsed.x >= area.x - 100 &&
        parsed.y >= area.y - 40 &&
        parsed.x < area.x + area.width - 80 &&
        parsed.y < area.y + area.height - 80
      ) {
        out.x = parsed.x;
        out.y = parsed.y;
      }
    }
    return out;
  } catch {
    return fallback;
  }
}

function saveWindowState(win: BrowserWindow): void {
  try {
    const maximized = win.isMaximized();
    const bounds = maximized ? win.getNormalBounds() : win.getBounds();
    const state: WindowState = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized,
    };
    fs.writeFileSync(getWindowStatePath(), JSON.stringify(state));
  } catch {
    // Non-fatal
  }
}

function isAllowedOriginUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === "file:") return true;
    if (u.origin === ONLINE_URL) return true;
    if (DEV_URL && u.origin === new URL(DEV_URL).origin) return true;
    if (
      (u.hostname === "localhost" || u.hostname === "127.0.0.1") &&
      (u.protocol === "http:" || u.protocol === "https:")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isAllowedIpcSender(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? event.sender.getURL();
  return Boolean(url && isAllowedOriginUrl(url));
}

function focusMainWindow(route?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (route) {
    mainWindow.webContents.send("vivid:navigate", route);
  }
}

function buildAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "Vivid",
      submenu: [
        { label: "Dashboard", click: () => focusMainWindow("") },
        { label: "Art Catalogue", click: () => focusMainWindow("catalogue") },
        { type: "separator" },
        {
          label: "Check for App Updates",
          click: () => mainWindow?.webContents.send("vivid:menu-check-updates"),
        },
        {
          label: "Reconnect Online Server",
          click: () => {
            loadedOfflineFallback = false;
            void mainWindow?.loadURL(ENTRY_URL);
          },
        },
        { type: "separator" },
        { role: "quit", label: "Exit Vivid" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createTray(): void {
  if (tray) return;
  const icon = getAppIcon();
  tray = new Tray(icon.isEmpty() ? icon : icon.resize({ width: 16, height: 16 }));
  tray.setToolTip("Vivid");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Vivid", click: () => focusMainWindow() },
      { label: "Art Catalogue", click: () => focusMainWindow("catalogue") },
      {
        label: "Check for Updates",
        click: () => {
          focusMainWindow();
          mainWindow?.webContents.send("vivid:menu-check-updates");
        },
      },
      { type: "separator" },
      { label: "Quit Vivid", click: () => app.quit() },
    ]),
  );
  tray.on("click", () => focusMainWindow());
  tray.on("double-click", () => focusMainWindow());
}

function createMainWindow(): void {
  const state = readWindowState();
  const icon = getAppIcon();

  mainWindow = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 760,
    minHeight: 540,
    title: "Vivid",
    backgroundColor: "#1e1e1e",
    icon: icon.isEmpty() ? undefined : icon,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  if (state.maximized) mainWindow.maximize();

  mainWindow.once("ready-to-show", () => {
    if (process.env.VIVID_SMOKE_TEST !== "1") {
      mainWindow?.show();
    }
  });

  if (process.env.VIVID_SMOKE_TEST === "1") {
    mainWindow.webContents.once("did-finish-load", () => {
      setTimeout(() => {
        void mainWindow?.webContents
          .executeJavaScript(
            `JSON.stringify({
              title: document.title,
              url: location.href,
              isDesktop: Boolean(window.vividDesktop?.isDesktop),
              platform: window.vividDesktop?.platform,
              installBtnCount: document.querySelectorAll('.install-topbar-btn').length,
              galleryCount: document.querySelectorAll('.card').length
            })`,
          )
          .then((res) => {
            console.log("ELECTRON_SMOKE_OK", res);
            app.exit(0);
          })
          .catch((err) => {
            console.error("ELECTRON_SMOKE_FAIL", err);
            app.exit(1);
          });
      }, 1000);
    });
  }

  mainWindow.on("close", () => {
    if (mainWindow && !mainWindow.isDestroyed()) saveWindowState(mainWindow);
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedOriginUrl(url)) {
      return { action: "allow" };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedOriginUrl(url) && /^https?:\/\//i.test(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  mainWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, _errorDesc, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || loadedOfflineFallback) return;
      if (validatedURL.startsWith(ENTRY_URL)) {
        const offlineHtml = resolveAsset("dist", "client", "index.html");
        if (fs.existsSync(offlineHtml)) {
          loadedOfflineFallback = true;
          void mainWindow?.loadFile(offlineHtml);
        }
      }
    },
  );

  loadedOfflineFallback = false;
  void mainWindow.loadURL(ENTRY_URL);
}

// Ensure taskbar, notifications, and app menu consistently display Vivid
app.setName("Vivid");

// Single instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.setAppUserModelId("com.vivid.app");
  process.env.VIVID_APP_VERSION = app.getVersion();

  app.on("second-instance", () => focusMainWindow());

  void app.whenReady().then(() => {
    buildAppMenu();
    createTray();
    createMainWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}

// IPC handlers (strict origin check)
ipcMain.handle(
  "vivid:notify",
  (event, payload: { title?: string; body?: string; route?: string }) => {
    if (!isAllowedIpcSender(event) || !Notification.isSupported()) return false;
    const icon = getAppIcon();
    const toast = new Notification({
      title: String(payload?.title || "Vivid").slice(0, 100),
      body: String(payload?.body || "").slice(0, 240),
      icon: icon.isEmpty() ? undefined : icon,
    });
    toast.on("click", () => {
      focusMainWindow(typeof payload?.route === "string" ? payload.route : undefined);
    });
    toast.show();
    return true;
  },
);

ipcMain.on("vivid:unread-count", (event, count: unknown) => {
  if (!isAllowedIpcSender(event)) return;
  const n = typeof count === "number" && Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  tray?.setToolTip(n > 0 ? `Vivid (${n} unread)` : "Vivid");
});

ipcMain.handle("vivid:open-external", (event, rawUrl: unknown) => {
  if (!isAllowedIpcSender(event) || typeof rawUrl !== "string") return false;
  if (/^https?:\/\//i.test(rawUrl)) {
    void shell.openExternal(rawUrl);
    return true;
  }
  return false;
});

ipcMain.handle("vivid:check-updates", (event) => {
  if (!isAllowedIpcSender(event)) return { ok: false };
  mainWindow?.webContents.send("vivid:menu-check-updates");
  return { ok: true };
});

ipcMain.on("vivid:focus-window", (event) => {
  if (!isAllowedIpcSender(event)) return;
  focusMainWindow();
});
