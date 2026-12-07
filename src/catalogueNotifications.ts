// Catalogue topbar Notifications bell, unread badge, popover drawer, and background sync.
import { openAuthModal } from "./authModal";
import {
  clearNotifications,
  createAvatar,
  currentAccount,
  fetchNotifications,
  formatRelativeTime,
  markNotificationsRead,
  onAccountChange,
  type CatalogueNotification,
} from "./catalogueApi";
import {
  BELL_ICON,
  COMMENT_ICON,
  FEED_ICON,
  HEART_FILLED_ICON,
  REPLY_ICON,
  SETTINGS_ICON,
  TRASH_ICON,
  USER_ICON,
} from "./icons";
import { showNote } from "./imageExport";
import {
  detectPushEnvironment,
  enableOsPushNotifications,
  formatNotificationSummary,
  hydrateNotificationsOnSession,
  maybeShowDesktopAlert,
} from "./pushNotifications";
import { openSettingsDialog } from "./settingsDialog";

interface NotifStoreState {
  items: CatalogueNotification[];
  unreadCount: number;
  loading: boolean;
  loadedOnce: boolean;
}

const state: NotifStoreState = {
  items: [],
  unreadCount: 0,
  loading: false,
  loadedOnce: false,
};

const listeners = new Set<() => void>();
let knownIds = new Set<string>();
let initializedPoller = false;
let pollTimer = 0;

function notifyStoreListeners(): void {
  window.vividDesktop?.setUnreadCount(currentAccount() ? state.unreadCount : 0);
  for (const fn of listeners) fn();
}

export async function refreshCatalogueNotifications(quiet = false): Promise<void> {
  if (!currentAccount()) {
    state.items = [];
    state.unreadCount = 0;
    state.loading = false;
    state.loadedOnce = false;
    knownIds.clear();
    notifyStoreListeners();
    return;
  }

  if (!quiet && !state.loadedOnce) {
    state.loading = true;
    notifyStoreListeners();
  }

  try {
    const res = await fetchNotifications();
    const hadSnapshot = state.loadedOnce;
    for (const item of res.notifications) {
      if (hadSnapshot && !knownIds.has(item.id) && !item.read) {
        void maybeShowDesktopAlert(item);
      }
      knownIds.add(item.id);
    }
    state.items = res.notifications;
    state.unreadCount = res.unreadCount;
    state.loadedOnce = true;
  } catch {
    // Offline or transient network error
  } finally {
    state.loading = false;
    notifyStoreListeners();
  }
}

export function initCatalogueNotificationPoller(): void {
  if (initializedPoller) return;
  initializedPoller = true;

  onAccountChange((user) => {
    knownIds.clear();
    state.loadedOnce = false;
    if (user) {
      void hydrateNotificationsOnSession();
      void refreshCatalogueNotifications();
    } else {
      state.items = [];
      state.unreadCount = 0;
      notifyStoreListeners();
    }
  });

  if (currentAccount()) {
    void hydrateNotificationsOnSession();
    void refreshCatalogueNotifications();
  }

  pollTimer = window.setInterval(() => {
    if (currentAccount()) {
      void refreshCatalogueNotifications(true);
    }
  }, 20_000);
  void pollTimer;

  window.addEventListener("focus", () => {
    if (currentAccount()) void refreshCatalogueNotifications(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && currentAccount()) {
      void refreshCatalogueNotifications(true);
    }
  });
}

function kindMeta(kind: CatalogueNotification["kind"]): { icon: string; cls: string } {
  if (kind === "like") return { icon: HEART_FILLED_ICON, cls: "is-like" };
  if (kind === "reply") return { icon: REPLY_ICON, cls: "is-reply" };
  if (kind === "comment") return { icon: COMMENT_ICON, cls: "is-comment" };
  if (kind === "follow") return { icon: USER_ICON, cls: "is-follow" };
  return { icon: FEED_ICON, cls: "is-post" };
}

export interface CatalogueNotifBarOptions {
  onOpenPost: (postId: string) => void;
  onOpenProfile: (handle: string) => void;
}

export function createCatalogueNotificationsControl(
  options: CatalogueNotifBarOptions,
): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "topbar-notif-wrap";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "icon-button topbar-notif-btn";
  btn.title = "Catalogue Notifications";
  btn.setAttribute("aria-label", "Notifications");
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");

  const iconEl = document.createElement("span");
  iconEl.className = "topbar-notif-icon";
  iconEl.innerHTML = BELL_ICON;

  const badge = document.createElement("span");
  badge.className = "topbar-notif-badge";
  badge.hidden = true;

  btn.append(iconEl, badge);
  wrap.append(btn);

  let panel: HTMLElement | null = null;
  let onOutside: ((e: PointerEvent) => void) | null = null;

  const syncBadge = () => {
    const count = currentAccount() ? state.unreadCount : 0;
    badge.hidden = count <= 0;
    badge.textContent = count > 99 ? "99+" : String(count);
    btn.classList.toggle("has-unread", count > 0);
  };

  const closePanel = () => {
    if (!panel) return;
    panel.remove();
    panel = null;
    btn.setAttribute("aria-expanded", "false");
    if (onOutside) {
      document.removeEventListener("pointerdown", onOutside, true);
      onOutside = null;
    }
  };

  const renderPanelBody = (host: HTMLElement) => {
    host.replaceChildren();

    const head = document.createElement("div");
    head.className = "cat-notif-head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "cat-notif-title-wrap";
    const title = document.createElement("strong");
    title.textContent = "Notifications";
    titleWrap.append(title);
    if (state.unreadCount > 0) {
      const pill = document.createElement("span");
      pill.className = "cat-notif-count-pill";
      pill.textContent = `${state.unreadCount} new`;
      titleWrap.append(pill);
    }

    const headActions = document.createElement("div");
    headActions.className = "cat-notif-head-actions";

    if (currentAccount() && state.unreadCount > 0) {
      const markBtn = document.createElement("button");
      markBtn.type = "button";
      markBtn.className = "cat-notif-text-btn";
      markBtn.textContent = "Mark all read";
      markBtn.addEventListener("click", () => {
        state.items = state.items.map((n) => ({ ...n, read: true }));
        state.unreadCount = 0;
        notifyStoreListeners();
        void markNotificationsRead().catch(() => {});
      });
      headActions.append(markBtn);
    }

    if (currentAccount() && state.items.length > 0) {
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "cat-icon-btn";
      clearBtn.title = "Clear all notifications";
      clearBtn.setAttribute("aria-label", "Clear all notifications");
      clearBtn.innerHTML = TRASH_ICON;
      clearBtn.addEventListener("click", () => {
        state.items = [];
        state.unreadCount = 0;
        notifyStoreListeners();
        void clearNotifications().catch(() => {});
      });
      headActions.append(clearBtn);
    }

    const gearBtn = document.createElement("button");
    gearBtn.type = "button";
    gearBtn.className = "cat-icon-btn";
    gearBtn.title = "Notification Settings";
    gearBtn.setAttribute("aria-label", "Notification Settings");
    gearBtn.innerHTML = SETTINGS_ICON;
    gearBtn.addEventListener("click", () => {
      closePanel();
      openSettingsDialog("notifications");
    });
    headActions.append(gearBtn);

    head.append(titleWrap, headActions);
    host.append(head);

    const me = currentAccount();
    if (!me) {
      const box = document.createElement("div");
      box.className = "cat-notif-empty";
      const p = document.createElement("p");
      p.textContent =
        "Sign in to see likes, comments, replies, follows, and new posts from artists you follow.";
      const loginBtn = document.createElement("button");
      loginBtn.type = "button";
      loginBtn.className = "button settings-done";
      loginBtn.textContent = "Log In / Create Account";
      loginBtn.addEventListener("click", () => {
        closePanel();
        openAuthModal();
      });
      box.append(p, loginBtn);
      host.append(box);
      return;
    }

    const env = detectPushEnvironment();
    if (env.supportsNotificationApi && env.permission === "default") {
      const banner = document.createElement("div");
      banner.className = "cat-notif-push-banner";
      const copy = document.createElement("span");
      copy.textContent = env.requiresIosInstall
        ? "Add Vivid to your Home Screen for iOS background alerts."
        : env.isAndroid
          ? "Turn on Android notifications when away from Vivid."
          : "Turn on Windows desktop alerts for likes, replies & followed art.";
      const enableBtn = document.createElement("button");
      enableBtn.type = "button";
      enableBtn.className = "button settings-done cat-notif-enable-btn";
      enableBtn.textContent = env.requiresIosInstall ? "How" : "Enable";
      enableBtn.addEventListener("click", () => {
        if (env.requiresIosInstall) {
          closePanel();
          openSettingsDialog("notifications");
          return;
        }
        void enableOsPushNotifications().then((res) => {
          showNote(res.message);
          if (panel) renderPanelBody(panel);
        });
      });
      banner.append(copy, enableBtn);
      host.append(banner);
    }

    const list = document.createElement("div");
    list.className = "cat-notif-list";

    if (state.loading && state.items.length === 0) {
      const p = document.createElement("p");
      p.className = "note cat-notif-empty";
      p.textContent = "Loading notifications…";
      list.append(p);
      host.append(list);
      return;
    }

    if (state.items.length === 0) {
      const p = document.createElement("p");
      p.className = "note cat-notif-empty";
      p.textContent =
        "No notifications yet. Likes, comments, replies, new followers, and posts from followed artists show up here.";
      list.append(p);
      host.append(list);
      return;
    }

    for (const item of state.items) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `cat-notif-item${item.read ? "" : " is-unread"}`;

      const avWrap = document.createElement("span");
      avWrap.className = "cat-notif-av-wrap";
      avWrap.append(createAvatar(item.actor, "is-sm"));
      const km = kindMeta(item.kind);
      const badgeIcon = document.createElement("span");
      badgeIcon.className = `cat-notif-kind ${km.cls}`;
      badgeIcon.innerHTML = km.icon;
      avWrap.append(badgeIcon);

      const copy = document.createElement("span");
      copy.className = "cat-notif-copy";
      const summary = formatNotificationSummary(item);

      const headline = document.createElement("span");
      headline.className = "cat-notif-headline";
      headline.textContent = summary.headline;
      copy.append(headline);

      if (summary.body && item.kind !== "follow") {
        const preview = document.createElement("span");
        preview.className = "cat-notif-preview";
        preview.textContent = summary.body;
        copy.append(preview);
      }

      const timeEl = document.createElement("small");
      timeEl.className = "cat-notif-time";
      timeEl.textContent = formatRelativeTime(item.createdAt);
      copy.append(timeEl);

      row.append(avWrap, copy);

      if (item.postThumbUrl) {
        const thumb = document.createElement("img");
        thumb.className = "cat-notif-thumb";
        thumb.src = item.postThumbUrl;
        thumb.alt = item.postTitle ?? "Artwork";
        thumb.loading = "lazy";
        row.append(thumb);
      }

      row.addEventListener("click", () => {
        if (!item.read) {
          item.read = true;
          state.unreadCount = Math.max(0, state.unreadCount - 1);
          notifyStoreListeners();
          void markNotificationsRead(item.id).catch(() => {});
        }
        closePanel();
        if (item.kind === "follow" || !item.postId) {
          options.onOpenProfile(item.actor.handle);
        } else {
          options.onOpenPost(item.postId);
        }
      });

      list.append(row);
    }

    host.append(list);
  };

  const openPanel = () => {
    if (panel) {
      closePanel();
      return;
    }
    panel = document.createElement("div");
    panel.className = "cat-notif-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Catalogue notifications");
    wrap.append(panel);
    btn.setAttribute("aria-expanded", "true");
    renderPanelBody(panel);
    if (currentAccount()) {
      void refreshCatalogueNotifications(true);
    }

    onOutside = (e: PointerEvent) => {
      if (!wrap.contains(e.target as Node)) closePanel();
    };
    window.setTimeout(() => {
      if (onOutside) document.addEventListener("pointerdown", onOutside, true);
    }, 0);
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    openPanel();
  });

  const handleStoreUpdate = () => {
    if (!wrap.isConnected) {
      listeners.delete(handleStoreUpdate);
      closePanel();
      return;
    }
    syncBadge();
    if (panel) renderPanelBody(panel);
  };

  listeners.add(handleStoreUpdate);
  syncBadge();
  return wrap;
}
