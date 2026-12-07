// Secure Electron ContextBridge API exposed cleanly as `window.vividDesktop`
import { contextBridge, ipcRenderer } from "electron";

export interface DesktopNotificationPayload {
  title: string;
  body: string;
  route?: string;
}

contextBridge.exposeInMainWorld("vividDesktop", {
  isDesktop: true as const,
  platform: process.platform,
  appVersion: process.env.VIVID_APP_VERSION ?? "0.1.0",
  showNotification: (payload: DesktopNotificationPayload): Promise<boolean> =>
    ipcRenderer.invoke("vivid:notify", payload),
  setUnreadCount: (count: number): void => {
    ipcRenderer.send("vivid:unread-count", count);
  },
  openExternal: (url: string): Promise<boolean> =>
    ipcRenderer.invoke("vivid:open-external", url),
  checkUpdates: (): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke("vivid:check-updates"),
  focusWindow: (): void => {
    ipcRenderer.send("vivid:focus-window");
  },
  onNavigateRoute: (handler: (route: string) => void): (() => void) => {
    const listener = (_event: unknown, route: string) => handler(route);
    ipcRenderer.on("vivid:navigate", listener);
    return () => ipcRenderer.removeListener("vivid:navigate", listener);
  },
  onCheckUpdatesMenu: (handler: () => void): (() => void) => {
    const listener = () => handler();
    ipcRenderer.on("vivid:menu-check-updates", listener);
    return () => ipcRenderer.removeListener("vivid:menu-check-updates", listener);
  },
});
