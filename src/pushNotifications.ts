// OS-level notification & Web Push integration for iOS Home Screen PWAs,
// Android Chrome, and Windows Desktop browsers.
import { getSettings, updateSettings } from "./appSettings";
import {
  currentAccount,
  fetchServerNotificationPrefs,
  fetchVapidPublicKey,
  removePushSubscription,
  savePushSubscription,
  sendTestPushNotification,
  updateServerNotificationPrefs,
  type CatalogueNotification,
  type NotificationKind,
  type ServerNotificationPrefs,
} from "./catalogueApi";
import { showNote } from "./imageExport";

export interface PushEnvironment {
  platform: "ios" | "android" | "windows" | "desktop";
  isIos: boolean;
  isAndroid: boolean;
  isWindows: boolean;
  isStandalone: boolean;
  requiresIosInstall: boolean;
  supportsNotificationApi: boolean;
  supportsPush: boolean;
  permission: NotificationPermission | "unsupported";
}

export function detectPushEnvironment(): PushEnvironment {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const touchMac =
    typeof navigator !== "undefined" &&
    /Macintosh/.test(ua) &&
    (navigator.maxTouchPoints ?? 0) > 1;
  const isIos = /iPhone|iPad|iPod/.test(ua) || touchMac;
  const isAndroid = /Android/.test(ua);
  const isWindows = /Windows/.test(ua);
  const isStandalone =
    (typeof navigator !== "undefined" &&
      Boolean((navigator as { standalone?: boolean }).standalone)) ||
    Boolean(window.matchMedia?.("(display-mode: standalone)").matches);

  const supportsNotificationApi =
    typeof window !== "undefined" && "Notification" in window;
  const supportsPush =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    supportsNotificationApi;

  const platform: PushEnvironment["platform"] = isIos
    ? "ios"
    : isAndroid
      ? "android"
      : isWindows
        ? "windows"
        : "desktop";

  return {
    platform,
    isIos,
    isAndroid,
    isWindows,
    isStandalone,
    requiresIosInstall: isIos && !isStandalone,
    supportsNotificationApi,
    supportsPush,
    permission: supportsNotificationApi ? Notification.permission : "unsupported",
  };
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const clean = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const raw = atob(clean + pad);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

async function ensureServiceWorkerReady(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    await navigator.serviceWorker.register("/sw.js");
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

export async function subscribeBrowserPushIfPermitted(): Promise<boolean> {
  const env = detectPushEnvironment();
  if (!currentAccount()) return false;
  if (!env.supportsPush || Notification.permission !== "granted") return false;

  const reg = await ensureServiceWorkerReady();
  if (!reg) return false;

  const vapidKey = await fetchVapidPublicKey();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    });
  }
  await savePushSubscription(sub.toJSON(), env.platform);
  return true;
}

export async function enableOsPushNotifications(): Promise<{
  ok: boolean;
  message: string;
}> {
  const env = detectPushEnvironment();

  if (env.requiresIosInstall) {
    return {
      ok: false,
      message:
        "On iPhone/iPad, tap Share → Add to Home Screen, open Vivid from your Home Screen icon, then turn on Notifications in Settings.",
    };
  }

  if (window.vividDesktop?.isDesktop) {
    updateSettings((d) => {
      d.notifications.osPushEnabled = true;
    });
    if (currentAccount()) {
      await updateServerNotificationPrefs({ pushEnabled: true }).catch(() => {});
    }
    return { ok: true, message: "Vivid Desktop notifications enabled" };
  }

  if (!env.supportsNotificationApi) {
    return {
      ok: false,
      message: "This browser does not support desktop or push notifications.",
    };
  }

  let perm = Notification.permission;
  if (perm === "default") {
    perm = await Notification.requestPermission();
  }
  if (perm !== "granted") {
    updateSettings((d) => {
      d.notifications.osPushEnabled = false;
    });
    return {
      ok: false,
      message:
        perm === "denied"
          ? "Notifications are blocked by your browser. Allow notifications in site settings to enable alerts."
          : "Notification permission was not granted.",
    };
  }

  updateSettings((d) => {
    d.notifications.osPushEnabled = true;
  });

  if (currentAccount()) {
    await updateServerNotificationPrefs({ pushEnabled: true }).catch(() => {});
    try {
      await subscribeBrowserPushIfPermitted();
    } catch {
      // Desktop Notification fallback stays active even if push service isn't reachable.
    }
  }

  const label = env.isIos
    ? "iOS push notifications enabled"
    : env.isAndroid
      ? "Android push notifications enabled"
      : env.isWindows
        ? "Windows desktop notifications enabled"
        : "Desktop notifications enabled";
  return { ok: true, message: label };
}

export async function disableOsPushNotifications(): Promise<void> {
  updateSettings((d) => {
    d.notifications.osPushEnabled = false;
  });

  if ("serviceWorker" in navigator) {
    const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
    const sub = await reg?.pushManager?.getSubscription().catch(() => null);
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => false);
      if (currentAccount()) {
        await removePushSubscription(endpoint).catch(() => {});
      }
    } else if (currentAccount()) {
      await removePushSubscription().catch(() => {});
    }
  }

  if (currentAccount()) {
    await updateServerNotificationPrefs({ pushEnabled: false }).catch(() => {});
  }
}

export async function syncNotificationPrefsToServer(
  patch: Partial<ServerNotificationPrefs>,
): Promise<void> {
  if (!currentAccount()) return;
  await updateServerNotificationPrefs(patch).catch(() => {});
}

export async function hydrateNotificationsOnSession(): Promise<void> {
  if (!currentAccount()) return;
  try {
    const prefs = await fetchServerNotificationPrefs();
    updateSettings((d) => {
      d.notifications.notifyLikes = prefs.notifyLikes;
      d.notifications.notifyComments = prefs.notifyComments;
      d.notifications.notifyReplies = prefs.notifyReplies;
      d.notifications.notifyFollows = prefs.notifyFollows;
      d.notifications.notifyFollowingPosts = prefs.notifyFollowingPosts;
    });
  } catch {
    // Non-fatal offline
  }

  if (getSettings().notifications.osPushEnabled) {
    await subscribeBrowserPushIfPermitted().catch(() => false);
  }
}

export async function triggerTestOsNotification(): Promise<void> {
  if (window.vividDesktop?.isDesktop) {
    await window.vividDesktop.showNotification({
      title: "Vivid Desktop Notification",
      body: "Likes, comments, replies, follows, and followed artist posts will notify you here.",
      route: "catalogue",
    });
    showNote("Desktop notification displayed");
    return;
  }

  const env = detectPushEnvironment();
  if (!env.supportsNotificationApi || Notification.permission !== "granted") {
    const res = await enableOsPushNotifications();
    showNote(res.message);
    if (!res.ok) return;
  }

  if (currentAccount()) {
    await subscribeBrowserPushIfPermitted().catch(() => false);
    const res = await sendTestPushNotification().catch(() => null);
    if (res && res.sent > 0) {
      showNote("Test push sent to your device");
      return;
    }
  }

  const title = "Vivid Desktop Notification";
  const options: NotificationOptions = {
    body: "Likes, comments, replies, follows, and followed artist posts will notify you here.",
    icon: "/icon-192.png",
    tag: "vivid-test-local",
  };
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => null);
  if (reg) {
    await reg.showNotification(title, options);
  } else {
    new Notification(title, options);
  }
  showNote("Test notification displayed");
}

function isKindEnabledLocally(kind: NotificationKind): boolean {
  const n = getSettings().notifications;
  if (kind === "like") return n.notifyLikes;
  if (kind === "comment") return n.notifyComments;
  if (kind === "reply") return n.notifyReplies;
  if (kind === "follow") return n.notifyFollows;
  return n.notifyFollowingPosts;
}

const shownDesktopIds = new Set<string>();

export function formatNotificationSummary(item: CatalogueNotification): {
  headline: string;
  body: string;
  url: string;
} {
  const who = `${item.actor.displayName} (@${item.actor.handle})`;
  const title = item.postTitle ? `"${item.postTitle}"` : "your artwork";
  const url =
    item.kind === "follow"
      ? `/#profile/${encodeURIComponent(item.actor.handle)}`
      : item.postId
        ? `/#catalogue/post/${encodeURIComponent(item.postId)}`
        : "/#catalogue";

  if (item.kind === "like") {
    return { headline: `${who} liked ${title}`, body: "", url };
  }
  if (item.kind === "comment") {
    return {
      headline: `${who} commented on ${title}`,
      body: item.previewText,
      url,
    };
  }
  if (item.kind === "reply") {
    return {
      headline: `${who} replied to your comment on ${title}`,
      body: item.previewText,
      url,
    };
  }
  if (item.kind === "follow") {
    return {
      headline: `${who} followed you`,
      body: "View their artist profile in Vivid.",
      url,
    };
  }
  return {
    headline: `${who} posted new artwork`,
    body: item.postTitle ?? "New post in Catalogue",
    url,
  };
}

/**
 * Fallback Windows/Desktop notification when polling observes a new unread alert
 * while Vivid is open in a background tab (uses matching `tag` to prevent duplicates with Web Push).
 */
export async function maybeShowDesktopAlert(item: CatalogueNotification): Promise<void> {
  if (shownDesktopIds.has(item.id) || item.read) return;
  shownDesktopIds.add(item.id);
  if (shownDesktopIds.size > 200) {
    const first = shownDesktopIds.values().next().value;
    if (first) shownDesktopIds.delete(first);
  }

  const s = getSettings().notifications;
  if (!s.osPushEnabled || !isKindEnabledLocally(item.kind)) return;

  const summary = formatNotificationSummary(item);
  if (window.vividDesktop?.isDesktop) {
    if (!document.hasFocus() || document.visibilityState === "hidden") {
      await window.vividDesktop.showNotification({
        title: summary.headline,
        body: summary.body,
        route: summary.url.replace(/^\/#?/, ""),
      });
    }
    return;
  }

  if (!("Notification" in window) || Notification.permission !== "granted") return;

  // Avoid popping an OS toast when the user is actively looking at the Vivid Catalogue tab.
  if (document.visibilityState === "visible") return;

  const tag = `vivid-${item.kind}-${item.postId ?? item.actor.id}`;
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => null);
  if (reg) {
    await reg
      .showNotification(summary.headline, {
        body: summary.body,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag,
        data: { url: summary.url },
      })
      .catch(() => {});
  } else {
    const n = new Notification(summary.headline, {
      body: summary.body,
      icon: "/icon-192.png",
      tag,
    });
    n.onclick = () => {
      window.focus();
      location.hash = summary.url.replace(/^\/#?/, "");
      n.close();
    };
  }
}
