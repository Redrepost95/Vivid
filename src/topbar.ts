// Top bar across Vivid screens: optional Back button, File/View/Edit/Window/Help menus
// (with unified mobile menu fallback on narrow screens), centered title, and action icons.
import { createAvatar, currentAccount, onAccountChange } from "./catalogueApi";
import { subscribeSaveStatus } from "./crashRecovery";
import { hint } from "./hotkeys";
import {
  BACK_ICON,
  DASHBOARD_ICON,
  FEED_ICON,
  MENU_ICON,
  SETTINGS_ICON,
  USER_ICON,
} from "./icons";
import {
  MENU_NAMES,
  showMenuDropdown,
  type MenuBuilders,
  type MenuEntryItem,
  type MenuName,
} from "./menubar";
import { openSettingsDialog } from "./settingsDialog";

export interface TopbarOptions {
  title: string;
  actions: HTMLElement[];
  /** Shows a back button when set. */
  onBack?: () => void;
  /** Dynamic menu item providers for File, View, Edit, Window, Help. */
  menus?: MenuBuilders;
  /** Compact studio switcher between local Dashboard and public Catalogue. */
  workspaceSwitch?: {
    active: "dashboard" | "catalogue";
    onDashboard: () => void;
    onCatalogue: () => void;
  };
  /** Click handler for the topbar account button (opens Profile or Account modal). */
  onAccountClick?: () => void;
  /** Live collaborator presence + chat/settings bar inside the editor topbar. */
  collabBar?: HTMLElement;
  /** Displays subtle Saving / Saved recovery status indicator in the topbar. */
  saveStatus?: boolean;
}

export function createTopbar({
  title,
  actions,
  onBack,
  menus,
  workspaceSwitch,
  onAccountClick,
  collabBar,
  saveStatus,
}: TopbarOptions): HTMLElement {
  const topbar = document.createElement("header");
  topbar.className = "topbar";

  const menubar = document.createElement("nav");
  menubar.className = "menubar";
  if (onBack) {
    const back = document.createElement("button");
    back.type = "button";
    back.className = "menubar-item back-button";
    back.innerHTML = BACK_ICON;
    back.append("Back");
    back.title = `Back (${hint("back")})`;
    back.dataset.drop = ""; // dropping a drawing here moves it out of the folder
    back.addEventListener("click", onBack);
    menubar.append(back);
  }

  let openName: MenuName | null = null;
  let activeCloser: (() => void) | null = null;
  const menuButtons = new Map<MenuName, HTMLButtonElement>();

  const openMenu = (name: MenuName) => {
    const btn = menuButtons.get(name);
    if (!btn || !menus) return;
    if (openName === name) {
      activeCloser?.();
      return;
    }
    openName = name;
    for (const [n, el] of menuButtons) el.setAttribute("aria-expanded", String(n === name));
    const idx = MENU_NAMES.indexOf(name);
    activeCloser = showMenuDropdown(
      btn,
      menus[name](),
      (dir) => {
        const nextName = MENU_NAMES[(idx + dir + MENU_NAMES.length) % MENU_NAMES.length];
        openMenu(nextName);
        menuButtons.get(nextName)?.focus();
      },
      () => {
        openName = null;
        activeCloser = null;
        for (const el of menuButtons.values()) el.setAttribute("aria-expanded", "false");
      },
    );
  };

  for (const label of MENU_NAMES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "menubar-item menubar-desktop";
    button.textContent = label;
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => {
      if (menus) openMenu(label);
    });
    button.addEventListener("pointerenter", () => {
      if (menus && openName && openName !== label) openMenu(label);
    });
    menuButtons.set(label, button);
    menubar.append(button);
  }

  // On narrow screens, collapse the 5 text menus into one unified menu picker.
  if (menus) {
    const mobileBtn = document.createElement("button");
    mobileBtn.type = "button";
    mobileBtn.className = "menubar-item menubar-mobile";
    mobileBtn.title = "Menu";
    mobileBtn.setAttribute("aria-label", "Menu");
    mobileBtn.setAttribute("aria-haspopup", "menu");
    mobileBtn.setAttribute("aria-expanded", "false");
    mobileBtn.innerHTML = MENU_ICON;
    let currentCategory: MenuName = "File";

    const showUnified = () => {
      const entries: MenuEntryItem[] = [
        ...MENU_NAMES.map((name) => ({
          label: name,
          checked: name === currentCategory,
          action: () => {
            currentCategory = name;
            showUnified();
          },
        })),
        { type: "separator" },
        ...menus[currentCategory](),
        { type: "separator" },
        {
          label: "Settings…",
          shortcut: hint("settings"),
          action: () => openSettingsDialog(),
        },
      ];
      mobileBtn.setAttribute("aria-expanded", "true");
      showMenuDropdown(mobileBtn, entries, undefined, () => {
        mobileBtn.setAttribute("aria-expanded", "false");
      });
    };

    mobileBtn.addEventListener("click", showUnified);
    menubar.append(mobileBtn);
  }

  const center = document.createElement("div");
  center.className = "topbar-center";

  if (workspaceSwitch) {
    const switcher = document.createElement("div");
    switcher.className = "workspace-switch";
    switcher.setAttribute("role", "tablist");
    switcher.setAttribute("aria-label", "Workspace");

    const mkTab = (id: "dashboard" | "catalogue", label: string, icon: string, fn: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "workspace-tab";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(workspaceSwitch.active === id));
      b.classList.toggle("is-active", workspaceSwitch.active === id);
      b.title = label;
      b.innerHTML = `${icon}<span>${label}</span>`;
      b.addEventListener("click", fn);
      return b;
    };

    switcher.append(
      mkTab("dashboard", "Dashboard", DASHBOARD_ICON, workspaceSwitch.onDashboard),
      mkTab("catalogue", "Catalogue", FEED_ICON, workspaceSwitch.onCatalogue),
    );
    center.append(switcher);
  } else {
    const heading = document.createElement("h1");
    heading.className = "topbar-title";
    heading.textContent = title;
    center.append(heading);
  }

  const extraRight: HTMLElement[] = [];
  if (onAccountClick) {
    const accountBtn = document.createElement("button");
    accountBtn.type = "button";
    accountBtn.className = "icon-button topbar-account-btn";
    const syncAccount = () => {
      const user = currentAccount();
      accountBtn.replaceChildren();
      if (user) {
        accountBtn.classList.add("is-signed-in");
        accountBtn.title = `${user.displayName} (@${user.handle})`;
        accountBtn.setAttribute("aria-label", `Profile @${user.handle}`);
        accountBtn.append(createAvatar(user, "is-xs"));
      } else {
        accountBtn.classList.remove("is-signed-in");
        accountBtn.title = "Log in or create account";
        accountBtn.setAttribute("aria-label", "Account");
        accountBtn.innerHTML = USER_ICON;
      }
    };
    syncAccount();
    const unsub = onAccountChange(() => {
      if (!accountBtn.isConnected) return unsub();
      syncAccount();
    });
    accountBtn.addEventListener("click", onAccountClick);
    extraRight.push(accountBtn);
  }

  const savePill = saveStatus ? document.createElement("span") : null;
  if (savePill) {
    savePill.className = "topbar-save-pill";
    savePill.setAttribute("aria-live", "polite");
    let fadeTimer = 0;
    let wasConnected = false;
    const unsubSave = subscribeSaveStatus((status) => {
      if (savePill.isConnected) wasConnected = true;
      else if (wasConnected) {
        unsubSave();
        return;
      }
      window.clearTimeout(fadeTimer);
      savePill.classList.remove("is-saving", "is-saved", "is-error");
      if (status === "saving") {
        savePill.textContent = "Saving…";
        savePill.classList.add("is-saving");
      } else if (status === "saved") {
        savePill.textContent = "Saved";
        savePill.classList.add("is-saved");
        fadeTimer = window.setTimeout(() => {
          savePill.classList.remove("is-saved");
          savePill.textContent = "Synced";
        }, 2000);
      } else if (status === "error") {
        savePill.textContent = "Save Err";
        savePill.classList.add("is-error");
      } else {
        savePill.textContent = "Synced";
      }
    });
  }

  const settingsButton = document.createElement("button");
  settingsButton.type = "button";
  settingsButton.className = "icon-button topbar-settings-btn";
  settingsButton.title = `Settings (${hint("settings")})`;
  settingsButton.setAttribute("aria-label", "Settings");
  settingsButton.innerHTML = SETTINGS_ICON;
  settingsButton.addEventListener("click", () => openSettingsDialog());

  const toolbar = document.createElement("div");
  toolbar.className = "topbar-actions";
  toolbar.append(
    ...(savePill ? [savePill] : []),
    ...(collabBar ? [collabBar] : []),
    ...actions,
    ...extraRight,
    settingsButton,
  );

  topbar.append(menubar, center, toolbar);
  return topbar;
}
