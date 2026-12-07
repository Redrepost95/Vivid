import { getSettings } from "./appSettings";
import { createAvatar, currentAccount } from "./catalogueApi";
import { fetchRoomsPresence, type ActiveEditor } from "./collabApi";
import { openItemMenu } from "./contextMenu";
import { isSelected, select, selectedIds, selecting, toggleSelected } from "./multiSelect";
import { formatDuration } from "./drawingTime";
import {
  isDrawing,
  isFolder,
  isTransparent,
  type Drawing,
  type Folder,
  type Item,
} from "./drawings";
import { KEBAB_ICON, PLUS_ICON } from "./icons";
import { enableHoldToReorder, type ReorderHandlers } from "./reorder";

/** How many drawings a folder shows on its icon. */
const FOLDER_PREVIEWS = 3;

export interface DashboardOptions extends ReorderHandlers {
  items: Item[];
  /** The folder being viewed, or undefined for the dashboard itself. */
  folderId?: string;
  onOpenFolder: (folderId: string) => void;
  onOpenDrawing: (drawingId: string) => void;
  /** Opens Inspect view explicitly from context menu even when Quick Edit is active. */
  onInspectDrawing?: (drawingId: string) => void;
  onRename: (item: Item) => void;
  onDelete: (item: Item) => void;
  onCollab?: (drawing: Drawing) => void;
  onRoomsRemoved?: (drawingIds: string[]) => void;
}

export function dashboardTitle(name: string, count: number): string {
  return count > 0 ? `${name} (${count})` : name;
}

function createdTimestamp(drawing: Drawing): number {
  if (drawing.createdAt) return drawing.createdAt;
  const head = drawing.id.split("-")[0];
  const parsed = Number.parseInt(head, 36);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function createDashboard(options: DashboardOptions): HTMLElement {
  const { items, folderId, onOpenFolder } = options;
  const appSettings = getSettings();
  const drawings = items.filter(isDrawing);
  // Folders are listed first, and only on the dashboard itself since they don't nest.
  const folders = folderId ? [] : items.filter(isFolder);
  const visible = drawings.filter((drawing) => drawing.folderId === folderId);
  if (appSettings.general.gallerySort !== "custom") {
    const mode = appSettings.general.gallerySort;
    visible.sort((a, b) => {
      if (mode === "name-asc") return a.name.localeCompare(b.name);
      if (mode === "name-desc") return b.name.localeCompare(a.name);
      if (mode === "largest") return b.width * b.height - a.width * a.height;
      if (mode === "created") return createdTimestamp(b) - createdTimestamp(a);
      const bUpd = b.updatedAt ?? createdTimestamp(b);
      const aUpd = a.updatedAt ?? createdTimestamp(a);
      return bUpd - aUpd;
    });
  }

  const dashboard = document.createElement("main");
  dashboard.className = "dashboard";

  if (folders.length === 0 && visible.length === 0) {
    const empty = document.createElement("p");
    empty.className = "dashboard-empty";
    empty.textContent = folderId ? "This folder is empty" : "No drawings yet";
    dashboard.append(empty);
    return dashboard;
  }

  const gallery = document.createElement("ul");
  gallery.className = "gallery";
  const withMenu = (tile: HTMLLIElement, item: Item) => {
    addTileMenu(tile, item, options);
    return tile;
  };
  gallery.append(
    ...folders.map((folder) => {
      const contents = drawings.filter((drawing) => drawing.folderId === folder.id);
      return withMenu(createFolderTile(folder, contents, onOpenFolder), folder);
    }),
    ...visible.map((drawing) =>
      withMenu(createArtworkTile(drawing, options.onOpenDrawing), drawing),
    ),
  );
  const ticking = selecting();
  if (ticking) {
    gallery.classList.add("is-selecting");
    for (const tile of gallery.children as HTMLCollectionOf<HTMLLIElement>) {
      const tick = document.createElement("i");
      tick.className = "tile-tick";
      tile.append(tick);
      tile.classList.toggle("is-selected", isSelected(tile.dataset.id!));
      tile.setAttribute("aria-selected", String(isSelected(tile.dataset.id!)));
    }
  }
  enableHoldToReorder(gallery, {
    ...options,
    groupOf: ticking
      ? (id) => {
          select(id); // dragging an unticked one ticks it
          const chosen = new Set(selectedIds());
          return visible.filter((drawing) => chosen.has(drawing.id)).map((drawing) => drawing.id);
        }
      : undefined,
  });
  dashboard.append(gallery);

  const collabDrawings = visible.filter((d) => Boolean(d.collab));
  if (collabDrawings.length > 0 && currentAccount()) {
    const uniqueRoomIds = Array.from(new Set(collabDrawings.map((d) => d.collab!.roomId)));
    let inFlight = false;
    const syncPresence = async () => {
      if (inFlight || !dashboard.isConnected || !currentAccount()) return;
      inFlight = true;
      try {
        const { activeByRoom, removedRoomIds } = await fetchRoomsPresence(uniqueRoomIds);
        if (!dashboard.isConnected) return;
        for (const bar of dashboard.querySelectorAll<HTMLElement>(".tile-collab-editors[data-room]")) {
          const roomId = bar.dataset.room!;
          renderTilePresence(bar, activeByRoom[roomId] ?? []);
        }
        if (removedRoomIds.length > 0) {
          const removedSet = new Set(removedRoomIds);
          const goneDrawingIds = collabDrawings
            .filter((d) => d.collab!.role !== "owner" && removedSet.has(d.collab!.roomId))
            .map((d) => d.id);
          if (goneDrawingIds.length > 0) options.onRoomsRemoved?.(goneDrawingIds);
        }
      } catch {
        // Offline or transient network error — leave last known presence untouched.
      } finally {
        inFlight = false;
      }
    };
    queueMicrotask(() => void syncPresence());
    const poll = window.setInterval(() => {
      if (!dashboard.isConnected) {
        window.clearInterval(poll);
        return;
      }
      if (!document.hidden) void syncPresence();
    }, 4500);
  }

  return dashboard;
}

const MAX_TILE_EDITORS = 3;

function renderTilePresence(container: HTMLElement, editors: ActiveEditor[]): void {
  if (!editors.length) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }
  container.hidden = false;
  container.replaceChildren();
  const shown = editors.slice(0, MAX_TILE_EDITORS);
  for (const editor of shown) {
    const wrap = document.createElement("span");
    wrap.className = "tile-collab-avatar";
    wrap.style.borderColor = editor.cursorColor;
    wrap.title = `${editor.displayName} (@${editor.handle})`;
    wrap.append(createAvatar(editor, "is-xs"));
    container.append(wrap);
  }
  if (editors.length > MAX_TILE_EDITORS) {
    const extra = editors.length - MAX_TILE_EDITORS;
    const more = document.createElement("span");
    more.className = "tile-collab-more";
    more.title = editors
      .slice(MAX_TILE_EDITORS)
      .map((e) => `@${e.handle}`)
      .join(", ");
    const countText = document.createElement("span");
    countText.textContent = String(extra);
    const plus = document.createElement("span");
    plus.className = "tile-collab-plus";
    plus.innerHTML = PLUS_ICON;
    more.append(countText, plus);
    container.append(more);
  }
}

/** The ⋮ button and right-click both offer Inspect (for drawings), Rename, Copy, Export, and Delete. */
function addTileMenu(
  tile: HTMLLIElement,
  item: Item,
  { onOpenDrawing, onInspectDrawing, onRename, onDelete, onCollab }: DashboardOptions,
) {
  const open = (x: number, y: number) =>
    openItemMenu(
      x,
      y,
      () => onRename(item),
      () => onDelete(item),
      isDrawing(item) ? item : undefined,
      isDrawing(item)
        ? {
            onInspect: () => (onInspectDrawing ?? onOpenDrawing)(item.id),
            onCollab: onCollab ? () => onCollab(item) : undefined,
          }
        : undefined,
    );

  const kebab = tile.querySelector<HTMLButtonElement>(".tile-menu")!;
  kebab.addEventListener("click", (event) => {
    event.stopPropagation(); // not also a click on the folder
    const { left, bottom } = kebab.getBoundingClientRect();
    open(left, bottom);
  });

  tile.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    // A long press on touch screens is for dragging, not this menu.
    if ((event as PointerEvent).pointerType === "touch") return;
    if (document.body.classList.contains("is-reordering")) return;
    open(event.clientX, event.clientY);
  });
}

function createImage(drawing: Drawing): HTMLImageElement {
  const image = document.createElement("img");
  image.src = drawing.image;
  image.alt = drawing.name;
  image.draggable = false;
  if (isTransparent(drawing.background)) image.className = `bg-${drawing.background}`;
  return image;
}

function createTile(
  kind: "drawing" | "folder",
  item: Item,
  picture: HTMLElement,
  detail: string,
): HTMLLIElement {
  const tile = document.createElement("li");
  tile.className = "artwork";
  tile.dataset.id = item.id;
  tile.dataset.kind = kind;

  const preview = document.createElement("div");
  preview.className = "artwork-preview";
  preview.append(picture);

  const name = document.createElement("span");
  name.className = "artwork-name";
  name.textContent = item.name;

  const info = document.createElement("span");
  info.className = "artwork-size";
  info.textContent = detail;

  const kebab = document.createElement("button");
  kebab.type = "button";
  kebab.className = "tile-menu";
  kebab.title = "Options";
  kebab.setAttribute("aria-label", `Options for ${item.name}`);
  kebab.innerHTML = KEBAB_ICON;

  const text = document.createElement("div");
  text.className = "artwork-text";
  text.append(name, info);

  const caption = document.createElement("div");
  caption.className = "artwork-caption";
  caption.append(text, kebab);

  tile.append(preview, caption);
  return tile;
}

/** Makes a tile open on click or Enter. While selecting, those tick it instead. */
function openable(tile: HTMLLIElement, open: () => void): HTMLLIElement {
  tile.tabIndex = 0;
  const act = () => (selecting() ? toggleSelected(tile.dataset.id!) : open());
  tile.addEventListener("click", (event) => {
    // The ⋮ button has a job of its own.
    if (!(event.target as Element).closest("button")) act();
  });
  tile.addEventListener("keydown", (event) => {
    // Enter on the ⋮ button inside belongs to that button.
    if (event.target !== tile) return;
    if (event.key === "Enter" || (event.key === " " && selecting())) {
      event.preventDefault();
      act();
    }
  });
  return tile;
}

function createArtworkTile(drawing: Drawing, onOpen: (drawingId: string) => void): HTMLLIElement {
  const s = getSettings().general;
  const count = drawing.animation?.frames.length;
  const parts: string[] = [];
  if (s.showCardSizes) parts.push(`${drawing.width} × ${drawing.height}`);
  if (count) parts.push(`${count} ${count === 1 ? "frame" : "frames"}`);
  if (s.showTimeBadges && (drawing.timeMs ?? 0) >= 60_000) {
    parts.push(formatDuration(drawing.timeMs!));
  }
  const tile = createTile("drawing", drawing, createImage(drawing), parts.join(" · "));
  const preview = tile.querySelector(".artwork-preview");
  if (preview && (drawing.collab || (drawing.animation && s.showAnimBadges))) {
    const badges = document.createElement("div");
    badges.className = "tile-badges-tl";
    if (drawing.collab) {
      const collabBadge = document.createElement("span");
      collabBadge.className = "tile-collab-badge";
      collabBadge.textContent = "COLLAB";
      badges.append(collabBadge);
    }
    if (drawing.animation && s.showAnimBadges) {
      const animBadge = document.createElement("span");
      animBadge.className = "tile-anim-badge";
      animBadge.textContent = "ANIM";
      badges.append(animBadge);
    }
    preview.append(badges);
  }
  if (preview && drawing.collab) {
    const editorsBar = document.createElement("div");
    editorsBar.className = "tile-collab-editors";
    editorsBar.dataset.room = drawing.collab.roomId;
    editorsBar.hidden = true;
    preview.append(editorsBar);
  }
  return openable(tile, () => onOpen(drawing.id));
}

function createFolderTile(
  folder: Folder,
  contents: Drawing[],
  onOpen: (folderId: string) => void,
): HTMLLIElement {
  const shape = document.createElement("div");
  shape.className = "folder-shape";
  const thumbs = document.createElement("div");
  const shown = contents.slice(0, FOLDER_PREVIEWS);
  thumbs.className = `folder-thumbs count-${shown.length}`;
  thumbs.append(...shown.map(createImage));
  shape.append(thumbs);

  const count = `${contents.length} ${contents.length === 1 ? "drawing" : "drawings"}`;
  const tile = createTile("folder", folder, shape, count);
  tile.dataset.drop = folder.id; // drawings can be dragged onto it
  return openable(tile, () => onOpen(folder.id));
}
