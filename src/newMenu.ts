import { hint } from "./hotkeys";
import {
  ANIMATION_ICON,
  COLLAB_ICON,
  FOLDER_ICON,
  IMPORT_ICON,
  PENCIL_ICON,
  PLUS_ICON,
  VIDEO_ICON,
} from "./icons";
import { createToolbarMenu } from "./toolbarMenu";

export interface NewMenuActions {
  onNewDrawing: () => void;
  /** Left out where folders can't be made, which disables the option. */
  onNewFolder?: () => void;
  onImport: () => void;
  onNewAnimation: () => void;
  onImportVideo: () => void;
  onImportFolder?: () => void;
  onJoinCollab?: () => void;
}

/** The plus button and its dropdown. */
export function createNewMenu({
  onNewDrawing,
  onNewFolder,
  onImport,
  onNewAnimation,
  onImportVideo,
  onImportFolder,
  onJoinCollab,
}: NewMenuActions): HTMLElement {
  const panel = document.createElement("div");
  panel.className = "new-panel";
  const menu = createToolbarMenu("New", PLUS_ICON, panel);

  const addItem = (
    label: string,
    icon: string,
    shortcut: string,
    action?: () => void,
    tone?: "accent" | "collab",
  ) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `menu-item${tone ? ` is-${tone}` : ""}`;
    button.innerHTML = icon;
    button.append(label);
    if (shortcut) {
      const key = document.createElement("kbd");
      key.textContent = shortcut;
      button.append(key);
    }
    button.disabled = !action;
    button.addEventListener("click", () => {
      menu.close();
      action?.();
    });
    panel.append(button);
  };

  addItem("New folder", FOLDER_ICON, hint("newFolder"), onNewFolder);
  addItem("New Drawing", PENCIL_ICON, hint("newDrawing"), onNewDrawing);
  addItem("New Animation", ANIMATION_ICON, hint("newAnimation"), onNewAnimation);
  addItem("Import project", IMPORT_ICON, hint("importProject"), onImport);
  addItem("Import Video", VIDEO_ICON, hint("importVideo"), onImportVideo);
  if (onImportFolder) addItem("Import Folder", FOLDER_ICON, "", onImportFolder);
  if (onJoinCollab) {
    const sep = document.createElement("div");
    sep.className = "menu-sep";
    sep.setAttribute("role", "separator");
    panel.append(sep);
    addItem("Join Collab by Code…", COLLAB_ICON, "", onJoinCollab, "collab");
  }

  return menu.element;
}
