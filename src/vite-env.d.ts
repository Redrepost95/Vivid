/// <reference types="vite/client" />

declare const __VIVID_BUILD_ID__: string;
declare const __VIVID_BUILT_AT__: number;

interface VividDesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  readonly appVersion: string;
  showNotification: (payload: {
    title: string;
    body: string;
    route?: string;
  }) => Promise<boolean>;
  setUnreadCount: (count: number) => void;
  openExternal: (url: string) => Promise<boolean>;
  checkUpdates: () => Promise<{ ok: boolean }>;
  focusWindow: () => void;
  onNavigateRoute: (handler: (route: string) => void) => () => void;
  onCheckUpdatesMenu: (handler: () => void) => () => void;
}

interface Window {
  vividDesktop?: VividDesktopBridge;
}
