import type { Drawing } from "./drawings";
import { openSavedDrawingExport } from "./exportSaved";
import { hint } from "./hotkeys";
import {
  COLLAB_ICON,
  COPY_ICON,
  EYE_ICON,
  PENCIL_ICON,
  SAVE_IMAGE_ICON,
  TRASH_ICON,
  VIDEO_ICON,
} from "./icons";
import { copyImage, showNote } from "./imageExport";

export interface MenuEntry {
  label: string;
  icon: string;
  action: () => void;
  disabled?: boolean;
  /** The shortcut that does the same. */
  hint?: string;
  /** Render a subtle hairline separator before this item. */
  separatorBefore?: boolean;
  /** Visual emphasis for primary/accent, Collab blue, or destructive items. */
  tone?: "accent" | "danger" | "collab";
}

export interface ItemMenuActions {
  onInspect?: () => void;
  onExportImage?: () => void;
  onExportVideo?: () => void;
  onCollab?: () => void;
}

export function copyDrawing(drawing: Drawing): void {
  copyImage(drawing).then(
    () => showNote(`Copied "${drawing.name}"`),
    (error) => {
      console.error(error);
      showNote("The browser wouldn't let Vivid copy the picture");
    },
  );
}

export function saveDrawingImage(drawing: Drawing): void {
  openSavedDrawingExport(drawing, 0, "image");
}

/** The menu shared by drawings and folders. Drawings can also be inspected, copied and exported. */
export function openItemMenu(
  x: number,
  y: number,
  onRename: () => void,
  onDelete: () => void,
  drawing?: Drawing,
  actions?: ItemMenuActions,
) {
  const inspect: MenuEntry[] =
    drawing && actions?.onInspect
      ? [{ label: "Inspect", icon: EYE_ICON, action: actions.onInspect }]
      : [];
  const picture: MenuEntry[] = drawing
    ? [
        {
          label: "Copy",
          icon: COPY_ICON,
          action: () => copyDrawing(drawing),
          hint: hint("copyImage"),
        },
        {
          label: "Export image",
          icon: SAVE_IMAGE_ICON,
          action: () =>
            actions?.onExportImage ? actions.onExportImage() : saveDrawingImage(drawing),
          hint: hint("saveImage"),
        },
        ...(drawing.animation
          ? [
              {
                label: "Export video",
                icon: VIDEO_ICON,
                action: () =>
                  actions?.onExportVideo
                    ? actions.onExportVideo()
                    : openSavedDrawingExport(drawing, 0, "video"),
              },
            ]
          : []),
      ]
    : [];
  const collabEntry: MenuEntry[] =
    drawing && actions?.onCollab
      ? [
          {
            label: "Collab mode",
            icon: COLLAB_ICON,
            action: actions.onCollab,
            separatorBefore: true,
            tone: "collab",
          },
        ]
      : [];
  const removeLabel =
    drawing?.collab && drawing.collab.role !== "owner" ? "Leave Collab" : "Delete";
  openContextMenu(x, y, [
    ...inspect,
    { label: "Rename", icon: PENCIL_ICON, action: onRename, hint: hint("rename") },
    ...picture,
    ...collabEntry,
    { label: removeLabel, icon: TRASH_ICON, action: onDelete, hint: hint("remove") },
  ]);
}

/** A menu at the pointer. Clicking elsewhere or pressing Escape closes it. */
export function openContextMenu(x: number, y: number, entries: MenuEntry[]): void {
  const menu = document.createElement("div");
  menu.className = "context-menu new-panel";
  menu.popover = "auto";
  menu.addEventListener("contextmenu", (event) => event.preventDefault());
  menu.addEventListener("toggle", () => {
    if (!menu.matches(":popover-open")) menu.remove();
  });

  for (const { label, icon, action, disabled, hint: shortcut, separatorBefore, tone } of entries) {
    if (separatorBefore) {
      const sep = document.createElement("div");
      sep.className = "menu-sep";
      sep.setAttribute("role", "separator");
      menu.append(sep);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = `menu-item${tone ? ` is-${tone}` : ""}`;
    button.innerHTML = icon;
    button.append(label);
    button.disabled = disabled ?? false;
    if (shortcut) {
      const key = document.createElement("kbd");
      key.textContent = shortcut;
      button.append(key);
    }
    button.addEventListener("click", () => {
      menu.remove();
      action();
    });
    menu.append(button);
  }

  document.body.append(menu);
  menu.showPopover();
  // Keep it cleanly inside any phone or desktop screen edges.
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
}
