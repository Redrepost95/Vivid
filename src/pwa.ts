// Progressive Web App installer coordinator: captures native OS install prompts
// and launches the custom Vivid Studio Installer across desktop, Android, and iOS.
import { CLOSE_ICON, INSTALL_ICON } from "./icons";
import {
  detectInstallerPlatform,
  openInstallerModal,
  type BeforeInstallPromptEvent,
} from "./installerModal";

const DISMISS_KEY = "vivid.installDismissed";
let activeOpenInstaller: (() => void) | null = null;

export function openAppInstaller(): void {
  activeOpenInstaller?.();
}

export function setupPwa() {
  let deferred: BeforeInstallPromptEvent | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((fn) => fn());

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });

  const openInstaller = () => {
    openInstallerModal({
      getDeferredPrompt: () => deferred,
      consumeDeferredPrompt: () => {
        const p = deferred;
        deferred = null;
        notify();
        return p;
      },
      onInstalled: notify,
    });
  };
  activeOpenInstaller = openInstaller;

  /** Compact topbar icon button to launch the custom Vivid Studio Installer (hidden once installed). */
  const createTopbarButton = (): HTMLElement | null => {
    const { isStandalone } = detectInstallerPlatform();
    if (isStandalone) return null;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-button install-topbar-btn";
    button.title = "Install Vivid Studio…";
    button.setAttribute("aria-label", "Install Vivid Studio");
    button.innerHTML = INSTALL_ICON;
    button.addEventListener("click", openInstaller);
    return button;
  };

  /** Slim mobile-only banner (hidden on PC desktop so the gallery stays clean). */
  const createDashboardBanner = (): HTMLElement | null => {
    const plat = detectInstallerPlatform();
    const mobileLike = plat.isIos || plat.isAndroid;
    if (plat.isStandalone || !mobileLike) return null;
    if (localStorage.getItem(DISMISS_KEY) === "1" && !deferred) return null;

    const bar = document.createElement("div");
    bar.className = "install-banner";

    const icon = document.createElement("img");
    icon.src = "/icon-192.png";
    icon.alt = "";
    icon.width = 24;
    icon.height = 24;

    const copy = document.createElement("div");
    copy.className = "install-banner-text";
    const strong = document.createElement("strong");
    strong.textContent = "Install Vivid Studio";
    const sub = document.createElement("span");
    sub.textContent = "Fullscreen app · silent auto-updates built in";
    copy.append(strong, sub);

    const cta = document.createElement("button");
    cta.type = "button";
    cta.className = "button install-cta";
    cta.textContent = "Install";
    cta.addEventListener("click", openInstaller);

    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "install-dismiss";
    dismiss.title = "Dismiss";
    dismiss.setAttribute("aria-label", "Dismiss install prompt");
    dismiss.innerHTML = CLOSE_ICON;
    dismiss.addEventListener("click", () => {
      localStorage.setItem(DISMISS_KEY, "1");
      bar.remove();
    });

    bar.append(icon, copy, cta, dismiss);
    return bar;
  };

  const onChange = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return {
    createTopbarButton,
    createDashboardBanner,
    openInstaller,
    isStandalone: () => detectInstallerPlatform().isStandalone,
    canPrompt: () => Boolean(deferred),
    onChange,
  };
}

export type PwaController = ReturnType<typeof setupPwa>;
