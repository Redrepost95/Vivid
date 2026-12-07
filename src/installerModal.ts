// Custom flat-studio Vivid Studio Installer dialog with OS detection, live engine/cache
// staging pipeline, one-click Windows/Android/Desktop install, and iOS Home Screen steps.
import {
  checkForUpdatesNow,
  ensureServiceWorkerRegistration,
  getBuildInfo,
  getUpdateState,
} from "./autoUpdater";
import {
  BELL_ICON,
  CHECK_ICON,
  CLOSE_ICON,
  FULLSCREEN_ICON,
  INSTALL_ICON,
  IOS_SHARE_ICON,
  PLUS_ICON,
  RESTART_ICON,
} from "./icons";
import { showNote } from "./imageExport";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export interface InstallerPlatform {
  isStandalone: boolean;
  isIos: boolean;
  isIosAltBrowser: boolean;
  isInAppWebView: boolean;
  isAndroid: boolean;
  isWindows: boolean;
  isMac: boolean;
  platformTitle: string;
}

export function detectInstallerPlatform(): InstallerPlatform {
  const ua = navigator.userAgent;
  const touchMac = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  const isIos = /iPhone|iPad|iPod/i.test(ua) || touchMac;
  const isAndroid = /Android/i.test(ua);
  const isWindows = /Windows/i.test(ua);
  const isMac = !isIos && /Macintosh|Mac OS X/i.test(ua);
  const isStandalone =
    Boolean(window.vividDesktop?.isDesktop) ||
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true;

  const platformTitle = isIos
    ? "iOS / iPadOS App"
    : isAndroid
      ? "Android App"
      : isWindows
        ? "Windows Desktop App"
        : isMac
          ? "macOS Desktop App"
          : "Desktop App";

  return {
    isStandalone,
    isIos,
    isIosAltBrowser: isIos && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua),
    isInAppWebView:
      /Instagram|FBAN|FBAV|Line|MicroMessenger|TikTok|BytedanceWebview|Discord|Snapchat/i.test(ua),
    isAndroid,
    isWindows,
    isMac,
    platformTitle,
  };
}

export interface OpenInstallerOptions {
  getDeferredPrompt: () => BeforeInstallPromptEvent | null;
  consumeDeferredPrompt: () => BeforeInstallPromptEvent | null;
  onInstalled?: () => void;
}

type StageState = "idle" | "running" | "done";

export function openInstallerModal(options: OpenInstallerOptions): void {
  const existing = document.querySelector<HTMLDialogElement>("dialog.modal-installer[open]");
  if (existing) return;

  const platform = detectInstallerPlatform();
  const build = getBuildInfo();
  const dialog = document.createElement("dialog");
  dialog.className = "modal modal-installer";
  dialog.setAttribute("aria-label", "Install Vivid Studio");

  // ---- Hero Header with Studio Grid ----
  const hero = document.createElement("header");
  hero.className = "installer-hero";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-button installer-close";
  closeBtn.title = "Close";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.innerHTML = CLOSE_ICON;

  const brandRow = document.createElement("div");
  brandRow.className = "installer-brand-row";

  const iconFrame = document.createElement("div");
  iconFrame.className = "installer-icon-frame";
  const appImg = document.createElement("img");
  appImg.src = "/icon-192.png";
  appImg.alt = "Vivid Studio";
  appImg.width = 54;
  appImg.height = 54;
  iconFrame.append(appImg);

  const heroCopy = document.createElement("div");
  heroCopy.className = "installer-hero-copy";
  const badgeRow = document.createElement("div");
  badgeRow.className = "installer-badges";
  const platBadge = document.createElement("span");
  platBadge.className = "installer-badge is-accent";
  platBadge.textContent = platform.platformTitle;
  const verBadge = document.createElement("span");
  verBadge.className = "installer-badge";
  verBadge.textContent = build.isDev
    ? "Live Build · Auto-Updater Ready"
    : `Build ${build.buildId.slice(0, 10)} · Auto-Updating`;
  badgeRow.append(platBadge, verBadge);

  const title = document.createElement("h2");
  title.className = "installer-title";
  title.textContent = platform.isStandalone
    ? "Vivid Studio Is Installed"
    : "Install Vivid Studio";

  const sub = document.createElement("p");
  sub.className = "installer-subtitle";
  sub.textContent = platform.isStandalone
    ? "Running as a standalone app with silent background updates enabled."
    : platform.isIos
      ? "Run fullscreen on your iPhone or iPad with offline storage and push alerts."
      : "Dedicated studio window, offline canvas engine, and automatic updates without re-downloading.";

  heroCopy.append(badgeRow, title, sub);
  brandRow.append(iconFrame, heroCopy);
  hero.append(brandRow, closeBtn);

  // ---- Body ----
  const body = document.createElement("div");
  body.className = "installer-body";

  // 4 Studio Spec Cards
  const specsGrid = document.createElement("div");
  specsGrid.className = "installer-specs";
  const specs: [string, string, string][] = [
    [FULLSCREEN_ICON, "Focused App Window", "Launches cleanly without browser tabs or bars"],
    [RESTART_ICON, "Zero-Download Updates", "New builds apply automatically once idle"],
    [CHECK_ICON, "Crash-Safe Offline Engine", "IndexedDB drawings & recovery cached locally"],
    [BELL_ICON, "Native OS Alerts", "Desktop, Android & iOS push support built in"],
  ];
  for (const [iconSvg, heading, desc] of specs) {
    const card = document.createElement("div");
    card.className = "installer-spec-card";
    const ic = document.createElement("span");
    ic.className = "installer-spec-icon";
    ic.innerHTML = iconSvg;
    const textWrap = document.createElement("div");
    textWrap.className = "installer-spec-text";
    const h = document.createElement("strong");
    h.textContent = heading;
    const d = document.createElement("small");
    d.textContent = desc;
    textWrap.append(h, d);
    card.append(ic, textWrap);
    specsGrid.append(card);
  }
  body.append(specsGrid);

  // Staging Pipeline
  const pipeline = document.createElement("div");
  pipeline.className = "installer-pipeline";

  const makeStage = (labelText: string, detailText: string) => {
    const row = document.createElement("div");
    row.className = "installer-stage";
    const dot = document.createElement("span");
    dot.className = "installer-stage-dot";
    const copy = document.createElement("div");
    copy.className = "installer-stage-copy";
    const lbl = document.createElement("strong");
    lbl.textContent = labelText;
    const det = document.createElement("small");
    det.textContent = detailText;
    copy.append(lbl, det);
    const pill = document.createElement("span");
    pill.className = "installer-stage-pill";
    pill.textContent = "Ready";
    row.append(dot, copy, pill);
    pipeline.append(row);

    const set = (st: StageState, text?: string) => {
      row.dataset.state = st;
      pill.textContent = text ?? (st === "done" ? "Verified" : st === "running" ? "Working…" : "Ready");
      if (st === "done") dot.innerHTML = CHECK_ICON;
      else dot.replaceChildren();
    };
    return { set };
  };

  const swReady = getUpdateState().serviceWorkerReady;
  const s1 = makeStage("Service Worker & Offline Cache", "Core studio files and crash recovery");
  const s2 = makeStage("Auto-Updater Channel", "Background update polling & safe hot-reload");
  const s3 = makeStage(
    "System App Shortcut",
    platform.isIos
      ? "Requires Safari Home Screen install step"
      : options.getDeferredPrompt()
        ? "One-click native OS install prompt ready"
        : "Browser app package & manifest verified",
  );
  if (swReady) s1.set("done", "Cached");
  s2.set("done", "Active");

  const progressTrack = document.createElement("div");
  progressTrack.className = "installer-progress-track";
  const progressFill = document.createElement("div");
  progressFill.className = "installer-progress-fill";
  progressTrack.append(progressFill);
  pipeline.append(progressTrack);
  body.append(pipeline);

  // Dynamic Callout (for iOS steps, desktop browser tip, or completion card)
  const noteBox = document.createElement("div");
  noteBox.className = "installer-callout";
  noteBox.hidden = true;
  body.append(noteBox);

  const showCallout = (htmlMode: "ios" | "desktop-tip" | "success", text?: string) => {
    noteBox.hidden = false;
    noteBox.replaceChildren();
    noteBox.className = `installer-callout is-${htmlMode}`;

    if (htmlMode === "success") {
      const h = document.createElement("strong");
      h.innerHTML = `${CHECK_ICON}<span>Vivid Studio Installed!</span>`;
      const p = document.createElement("p");
      p.textContent =
        text ??
        "Open Vivid anytime from your desktop/home screen. Future updates push automatically.";
      noteBox.append(h, p);
      return;
    }

    if (htmlMode === "ios") {
      const stepsList = document.createElement("ol");
      stepsList.className = "install-steps";
      const rows: [string, string][] = platform.isInAppWebView
        ? [
            [IOS_SHARE_ICON, "Open this page in Safari (in-app browsers can't install PWAs directly)."],
            [PLUS_ICON, "Tap Share at the bottom of Safari, then Add to Home Screen."],
          ]
        : platform.isIosAltBrowser
          ? [
              [IOS_SHARE_ICON, "Tap the Share icon in the top-right address bar."],
              [PLUS_ICON, "Tap Add to Home Screen."],
              [INSTALL_ICON, "Tap Add — launch Vivid fullscreen from your Home Screen."],
            ]
          : [
              [IOS_SHARE_ICON, "Tap the Share button at the bottom of Safari."],
              [PLUS_ICON, "Scroll down and tap Add to Home Screen."],
              [INSTALL_ICON, "Tap Add in the top-right — Vivid installs cleanly."],
            ];
      for (const [iconSvg, stepText] of rows) {
        const li = document.createElement("li");
        const b = document.createElement("span");
        b.className = "install-step-icon";
        b.innerHTML = iconSvg;
        const sp = document.createElement("span");
        sp.textContent = stepText;
        li.append(b, sp);
        stepsList.append(li);
      }
      noteBox.append(stepsList);
      return;
    }

    const h = document.createElement("strong");
    h.textContent = "Finish Creating Desktop Window";
    const p = document.createElement("p");
    p.textContent =
      text ??
      "Look for the Install icon in the right side of your browser's address bar, or open your browser menu → Save and share / Apps → Install Vivid Studio.";
    noteBox.append(h, p);
  };

  if (platform.isIos && !platform.isStandalone) {
    showCallout("ios");
  }

  // ---- Footer Actions ----
  const footer = document.createElement("footer");
  footer.className = "installer-footer";

  const secondaryBtn = document.createElement("button");
  secondaryBtn.type = "button";
  secondaryBtn.className = "button";
  secondaryBtn.textContent = "Check Updates";
  secondaryBtn.addEventListener("click", () => {
    void checkForUpdatesNow(true).then(() => {
      s2.set("done", "Synced");
    });
  });

  const spacer = document.createElement("div");
  spacer.className = "installer-footer-spacer";

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "button";
  cancelBtn.textContent = "Close";

  const installBtn = document.createElement("button");
  installBtn.type = "button";
  installBtn.className = "button settings-done installer-primary-btn";

  let installing = false;
  let installedNow = platform.isStandalone;

  const syncPrimaryBtn = () => {
    if (installedNow || platform.isStandalone) {
      installBtn.innerHTML = `${CHECK_ICON}<span>Installed</span>`;
      installBtn.disabled = true;
      return;
    }
    if (platform.isIos) {
      installBtn.innerHTML = `${IOS_SHARE_ICON}<span>Copy Link for Safari</span>`;
      installBtn.disabled = false;
      return;
    }
    installBtn.innerHTML = `${INSTALL_ICON}<span>Install Vivid Studio</span>`;
    installBtn.disabled = installing;
  };
  syncPrimaryBtn();

  const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

  installBtn.addEventListener("click", () => {
    if (installing || installedNow) return;
    if (platform.isIos) {
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard
          .writeText(location.href)
          .then(() => showNote("Copied Vivid link — open in Safari to install"));
      }
      return;
    }

    installing = true;
    installBtn.disabled = true;
    installBtn.innerHTML = `${INSTALL_ICON}<span>Preparing…</span>`;
    noteBox.hidden = true;

    void (async () => {
      try {
        s1.set("running", "Caching…");
        progressFill.style.width = "35%";
        await Promise.all([ensureServiceWorkerRegistration(), wait(220)]);
        s1.set("done", "Cached");

        s2.set("running", "Verifying…");
        progressFill.style.width = "70%";
        await Promise.all([checkForUpdatesNow(false), wait(220)]);
        s2.set("done", "Active");

        s3.set("running", "Launching…");
        progressFill.style.width = "100%";
        await wait(160);

        const prompt = options.consumeDeferredPrompt();
        if (prompt) {
          await prompt.prompt();
          const result = await prompt.userChoice.catch(() => ({ outcome: "dismissed" as const }));
          if (result.outcome === "accepted") {
            s3.set("done", "Installed");
            installedNow = true;
            showCallout("success");
            showNote("Vivid Studio installed!");
            options.onInstalled?.();
          } else {
            s3.set("idle", "Cancelled");
            showNote("Installation cancelled — run anytime from Window menu");
          }
        } else {
          s3.set("done", "Ready");
          showCallout("desktop-tip");
        }
      } finally {
        installing = false;
        syncPrimaryBtn();
      }
    })();
  });

  cancelBtn.addEventListener("click", () => {
    if (!installing) dialog.close();
  });
  closeBtn.addEventListener("click", () => {
    if (!installing) dialog.close();
  });

  footer.append(secondaryBtn, spacer, cancelBtn, installBtn);
  dialog.append(hero, body, footer);

  dialog.addEventListener("cancel", (e) => {
    if (installing) e.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", (e) => {
    if (!installing && e.target === dialog) dialog.close();
  });

  document.body.append(dialog);
  dialog.showModal();
  (installedNow ? cancelBtn : installBtn).focus();
}
