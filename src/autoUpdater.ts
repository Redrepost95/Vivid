// Zero-download silent Auto-Updater: polls live /version.json and /sw.js,
// waits safely if the user is mid-stroke in Canvas/modals, and reloads cleanly once idle.
import { showNote } from "./imageExport";

export interface BuildInfo {
  buildId: string;
  builtAt: number;
  isDev: boolean;
}

export type UpdateStatus = "up-to-date" | "checking" | "pending" | "applying";

export interface AutoUpdateState {
  currentBuildId: string;
  latestBuildId: string | null;
  status: UpdateStatus;
  lastCheckedAt: number | null;
  serviceWorkerReady: boolean;
}

const POLL_INTERVAL_MS = 4 * 60 * 1000;
const RELOAD_GUARD_KEY = "vivid.autoAppliedBuild";

const state: AutoUpdateState = {
  currentBuildId: typeof __VIVID_BUILD_ID__ !== "undefined" ? __VIVID_BUILD_ID__ : "dev",
  latestBuildId: null,
  status: "up-to-date",
  lastCheckedAt: null,
  serviceWorkerReady: false,
};

const listeners = new Set<(s: AutoUpdateState) => void>();
let swReg: ServiceWorkerRegistration | null = null;
let initialized = false;
let pendingBar: HTMLElement | null = null;
let applying = false;

export function getBuildInfo(): BuildInfo {
  const buildId = typeof __VIVID_BUILD_ID__ !== "undefined" ? __VIVID_BUILD_ID__ : "dev";
  const builtAt = typeof __VIVID_BUILT_AT__ !== "undefined" ? __VIVID_BUILT_AT__ : Date.now();
  return { buildId, builtAt, isDev: buildId === "dev" };
}

export function getUpdateState(): AutoUpdateState {
  return { ...state };
}

export function subscribeUpdateState(listener: (s: AutoUpdateState) => void): () => void {
  listeners.add(listener);
  listener(getUpdateState());
  return () => listeners.delete(listener);
}

function notify(): void {
  const snap = getUpdateState();
  for (const fn of listeners) fn(snap);
}

function isSafeToReloadAutomatically(): boolean {
  if (document.querySelector("dialog[open]")) return false;
  const h = location.hash;
  if (h.startsWith("#edit/") || h.startsWith("#view/") || h.startsWith("#timelapse/")) {
    return false;
  }
  return true;
}

function removePendingBanner(): void {
  pendingBar?.remove();
  pendingBar = null;
}

export async function applyPendingUpdateNow(): Promise<void> {
  if (applying) return;
  applying = true;
  state.status = "applying";
  notify();
  removePendingBanner();

  const targetBuild = state.latestBuildId ?? `sw-${Date.now()}`;
  try {
    sessionStorage.setItem(RELOAD_GUARD_KEY, targetBuild);
  } catch {
    // Ignore restricted sessionStorage
  }

  showNote("Updating Vivid to latest build…");
  if ("caches" in window) {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {
      // Non-fatal
    }
  }
  if (swReg?.waiting) {
    swReg.waiting.postMessage({ type: "SKIP_WAITING" });
  }
  window.setTimeout(() => location.reload(), 650);
}

function showPendingBanner(): void {
  if (pendingBar && pendingBar.isConnected) return;
  const bar = document.createElement("div");
  bar.className = "auto-update-pill";
  bar.setAttribute("role", "status");

  const dot = document.createElement("span");
  dot.className = "auto-update-dot";

  const txt = document.createElement("span");
  txt.className = "auto-update-text";
  txt.textContent = "Vivid update ready — applies when you exit canvas";

  const applyBtn = document.createElement("button");
  applyBtn.type = "button";
  applyBtn.className = "button auto-update-btn";
  applyBtn.textContent = "Update Now";
  applyBtn.addEventListener("click", () => void applyPendingUpdateNow());

  bar.append(dot, txt, applyBtn);
  document.body.append(bar);
  pendingBar = bar;
}

function handleUpdateReady(remoteBuildId: string | null): void {
  if (applying) return;
  const buildKey = remoteBuildId || "sw-update";
  try {
    if (sessionStorage.getItem(RELOAD_GUARD_KEY) === buildKey) return;
  } catch {
    // Ignore
  }

  state.latestBuildId = remoteBuildId ?? state.latestBuildId;
  state.status = "pending";
  notify();

  if (isSafeToReloadAutomatically()) {
    void applyPendingUpdateNow();
  } else {
    showPendingBanner();
  }
}

export async function ensureServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  if (swReg) return swReg;
  try {
    swReg = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
    state.serviceWorkerReady = Boolean(swReg.active || swReg.waiting || swReg.installing);
    notify();

    swReg.addEventListener("updatefound", () => {
      const worker = swReg?.installing;
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) {
          worker.postMessage({ type: "SKIP_WAITING" });
        }
      });
    });

    if (swReg.waiting && navigator.serviceWorker.controller) {
      swReg.waiting.postMessage({ type: "SKIP_WAITING" });
    }
    return swReg;
  } catch {
    return null;
  }
}

export async function checkForUpdatesNow(interactive = false): Promise<{
  updated: boolean;
  buildId: string;
}> {
  const { buildId, isDev } = getBuildInfo();
  if (state.status !== "applying" && state.status !== "pending") {
    state.status = "checking";
    notify();
  }

  try {
    const reg = await ensureServiceWorkerRegistration();
    await reg?.update().catch(() => {});

    if (isDev) {
      state.lastCheckedAt = Date.now();
      if (state.status === "checking") state.status = "up-to-date";
      notify();
      if (interactive) showNote("Running live dev build (auto-updated via HMR)");
      return { updated: false, buildId };
    }

    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
    state.lastCheckedAt = Date.now();
    if (res.ok) {
      const data = (await res.json()) as { buildId?: string };
      if (data.buildId && data.buildId !== buildId) {
        state.latestBuildId = data.buildId;
        handleUpdateReady(data.buildId);
        return { updated: true, buildId: data.buildId };
      }
    }

    if (state.status === "checking") state.status = "up-to-date";
    notify();
    if (interactive) showNote(`Vivid is up to date (${buildId.slice(0, 16)})`);
    return { updated: false, buildId };
  } catch {
    if (state.status === "checking") state.status = "up-to-date";
    notify();
    if (interactive) showNote("Could not check for updates while offline");
    return { updated: false, buildId };
  }
}

export function initAutoUpdater(): void {
  if (initialized) return;
  initialized = true;

  const hadController = "serviceWorker" in navigator && Boolean(navigator.serviceWorker.controller);
  void ensureServiceWorkerRegistration();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || getBuildInfo().isDev) return;
      handleUpdateReady(state.latestBuildId);
    });
  }

  const checkIfIdleApply = () => {
    if (state.status === "pending" && isSafeToReloadAutomatically()) {
      void applyPendingUpdateNow();
    }
  };

  window.addEventListener("hashchange", checkIfIdleApply);
  window.addEventListener("focus", () => {
    checkIfIdleApply();
    void checkForUpdatesNow(false);
  });
  window.addEventListener("online", () => void checkForUpdatesNow(false));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkIfIdleApply();
      void checkForUpdatesNow(false);
    }
  });

  window.setTimeout(() => void checkForUpdatesNow(false), 3000);
  window.setInterval(() => void checkForUpdatesNow(false), POLL_INTERVAL_MS);
}
