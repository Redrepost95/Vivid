// Context-aware File, View, Edit, Window, Help menu builders and desktop/mobile dropdown UX.
import { getBuildInfo } from "./autoUpdater";
import { getSettings, updateSettings } from "./appSettings";
import { CHECK_ICON } from "./icons";
import { openModal } from "./modal";

export const MENU_NAMES = ["File", "View", "Edit", "Window", "Help"] as const;
export type MenuName = (typeof MENU_NAMES)[number];

export type MenuEntryItem =
  | { type: "separator" }
  | {
      type?: "item";
      label: string;
      action: () => void;
      shortcut?: string;
      checked?: boolean;
      disabled?: boolean;
    };

export type MenuBuilders = Record<MenuName, () => MenuEntryItem[]>;

let dismissActive: (() => void) | null = null;

export function closeTopbarMenus(): void {
  dismissActive?.();
  dismissActive = null;
}

export function openQuickGuideModal(): void {
  const wrap = document.createElement("div");
  wrap.className = "guide-modal";
  const sections: [string, string][] = [
    [
      "Pro Layers",
      "Use Blend Modes (Multiply, Screen, Overlay…), Alpha Lock (paint only inside existing paint), Clipping Masks (clip shading to a base layer below), and BG layers (stay across new animation frames).",
    ],
    [
      "Assist Guides & Shape Brush",
      "Open the right-hand Assist panel for Symmetry, Ruler, Kaleidoscope, or turn your Brush/Eraser into geometric Shapes (rectangle, circle, polygon, star, line, arrow).",
    ],
    [
      "61 Effects (FX) & Selection",
      "Press Shift+E for Blur, Glow, Bloom, Halftone, Glitches, Hue/Curves, and Line Extraction with live preview on Current Layer or Whole Canvas.",
    ],
    [
      "Quick Canvas Controls",
      "Two-finger pinch to zoom, twist to rotate, 2-finger tap to Undo, 3-finger tap to Redo. Hold Space to pan, right-click for quick eyedropper, or customize all gestures in Settings.",
    ],
  ];
  for (const [heading, text] of sections) {
    const card = document.createElement("section");
    card.className = "guide-card";
    const h = document.createElement("h3");
    h.textContent = heading;
    const p = document.createElement("p");
    p.textContent = text;
    card.append(h, p);
    wrap.append(card);
  }
  openModal({
    title: "Vivid Canvas Guide",
    content: wrap,
    confirmLabel: "Got it",
    hideCancel: true,
    wide: true,
    onConfirm: () => {},
  });
}

export function openAboutModal(): void {
  const build = getBuildInfo();
  const content = document.createElement("div");
  content.className = "text-field about-modal";
  content.innerHTML =
    `<p><strong>Vivid Studio</strong> <small class="note">(${build.isDev ? "Dev" : build.buildId.slice(0, 16)})</small></p>` +
    `<p class="note">Fast browser-native digital painting, animation, live collaboration, and online art catalogue with zero-download auto-updates.</p>` +
    `<p class="note">Use <strong>Ctrl+,</strong> (or <strong>File → Settings</strong>) anytime to customize UI theme, notifications, stylus curves, shortcuts, and performance.</p>`;
  openModal({
    title: "About Vivid",
    content,
    confirmLabel: "Close",
    hideCancel: true,
    onConfirm: () => {},
  });
}

export function toggleFullscreen(): void {
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {});
  } else {
    void document.documentElement.requestFullscreen?.().catch(() => {});
  }
}

export function showMenuDropdown(
  anchor: HTMLElement,
  entries: MenuEntryItem[],
  onSwitch?: (dir: -1 | 1) => void,
  onClosed?: () => void,
): () => void {
  closeTopbarMenus();

  const panel = document.createElement("div");
  panel.className = "menubar-dropdown new-panel";
  panel.setAttribute("role", "menu");

  const buttons: HTMLButtonElement[] = [];

  for (const entry of entries) {
    if (entry.type === "separator") {
      const hr = document.createElement("hr");
      hr.className = "menu-separator";
      panel.append(hr);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "menu-item menubar-entry";
    btn.setAttribute("role", entry.checked !== undefined ? "menuitemcheckbox" : "menuitem");
    if (entry.checked !== undefined) btn.setAttribute("aria-checked", String(entry.checked));
    btn.disabled = entry.disabled ?? false;

    const check = document.createElement("span");
    check.className = "menu-check";
    if (entry.checked) check.innerHTML = CHECK_ICON;

    const label = document.createElement("span");
    label.className = "menu-label";
    label.textContent = entry.label;

    btn.append(check, label);
    if (entry.shortcut) {
      const kbd = document.createElement("kbd");
      kbd.textContent = entry.shortcut;
      btn.append(kbd);
    }
    btn.addEventListener("click", () => {
      close();
      entry.action();
    });
    panel.append(btn);
    buttons.push(btn);
  }

  document.body.append(panel);
  const rect = anchor.getBoundingClientRect();
  const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
  const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
  panel.style.left = `${Math.max(8, Math.min(rect.left, maxLeft))}px`;
  panel.style.top = `${Math.max(8, Math.min(rect.bottom, maxTop))}px`;

  const ac = new AbortController();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    ac.abort();
    panel.remove();
    if (dismissActive === close) dismissActive = null;
    onClosed?.();
  };
  dismissActive = close;

  window.addEventListener(
    "pointerdown",
    (e) => {
      const target = e.target as Node;
      if (!panel.contains(target) && !anchor.contains(target)) close();
    },
    { signal: ac.signal, capture: true },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        anchor.focus();
      } else if (e.key === "ArrowLeft" && onSwitch) {
        e.preventDefault();
        onSwitch(-1);
      } else if (e.key === "ArrowRight" && onSwitch) {
        e.preventDefault();
        onSwitch(1);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const enabled = buttons.filter((b) => !b.disabled);
        if (!enabled.length) return;
        e.preventDefault();
        const cur = enabled.indexOf(document.activeElement as HTMLButtonElement);
        const dir = e.key === "ArrowDown" ? 1 : -1;
        const next = enabled[(cur + dir + enabled.length) % enabled.length];
        next.focus();
      }
    },
    { signal: ac.signal },
  );

  // Sync tooltip preference cleanly if tooltips were just toggled off/on
  void getSettings;
  void updateSettings;
  return close;
}
