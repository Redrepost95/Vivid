// Keyboard shortcuts for the dashboard and folders. Item actions apply to the one with
// keyboard focus, or failing that the one under the pointer.
import { copyDrawing, saveDrawingImage } from "./contextMenu";
import { isDrawing, moveDrawing, reorderItems, type Drawing, type Item } from "./drawings";
import { bindHotkeys } from "./hotkeys";
import { selectAll, selectedIds, selecting, toggleSelected } from "./multiSelect";

/** A drawing waiting to be pasted elsewhere. */
let cutId: string | null = null;

export interface DashboardKeyOptions {
  items: Item[];
  folderId?: string;
  onNewDrawing: () => void;
  onNewFolder?: () => void;
  onImport: () => void;
  onNewAnimation: () => void;
  onImportVideo: () => void;
  onInfo: () => void;
  onLeave?: () => void;
  onRename: (item: Item) => void;
  onDelete: (item: Item) => void;
  /** Redraws after something moved. */
  onChanged: () => void;
  /** Selecting several: turning it on or off, and acting on what is ticked. */
  onSelectMode: () => void;
  selection: { newFolder: () => void; moveOut: () => void; remove: () => void };
}

const tiles = () => [...document.querySelectorAll<HTMLElement>(".gallery > li")];

const target = () =>
  (document.activeElement?.closest<HTMLElement>(".gallery > li") ??
    document.querySelector<HTMLElement>(".gallery > li:hover")) ||
  null;

const focusTile = (id: string) =>
  tiles()
    .find((tile) => tile.dataset.id === id)
    ?.focus();

export function bindDashboardKeys(options: DashboardKeyOptions, signal: AbortSignal): void {
  const { items, folderId, onChanged } = options;
  tiles().forEach((tile) => tile.classList.toggle("is-cut", tile.dataset.id === cutId));

  /** Runs an action on the chosen item, if there is one. */
  const onItem = (action: (item: Item, tile: HTMLElement) => void | false) => () => {
    const tile = target();
    const item = tile && items.find((entry) => entry.id === tile.dataset.id);
    return item ? action(item, tile) : false;
  };

  const select = (event: KeyboardEvent) => {
    const all = tiles();
    if (!all.length) return false;
    const index = all.indexOf(target()!);
    if (index < 0) {
      all[0].focus();
      return;
    }
    const columns = all.filter((tile) => tile.offsetTop === all[0].offsetTop).length;
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
    };
    all[index + steps[event.key]]?.focus();
  };

  /** Swaps an item with its neighbour of the same kind. */
  const shift = (by: number) =>
    onItem((item, tile) => {
      const group = tiles().filter((other) => other.dataset.kind === tile.dataset.kind);
      const index = group.indexOf(tile);
      if (!group[index + by]) return false;
      const ids = tiles().map((other) => other.dataset.id!);
      const a = ids.indexOf(item.id);
      const b = ids.indexOf(group[index + by].dataset.id!);
      [ids[a], ids[b]] = [ids[b], ids[a]];
      reorderItems(ids);
      onChanged();
      focusTile(item.id);
    });

  const { selection } = options;
  /** While selecting, a shortcut acts on everything ticked. */
  const ticked =
    (action: () => void, otherwise: (event: KeyboardEvent) => void | false) =>
    (event: KeyboardEvent) =>
      selecting() && selectedIds().length ? action() : otherwise(event);
  const onDrawing = (action: (drawing: Drawing) => void) =>
    onItem((item) => (isDrawing(item) ? action(item) : false));

  bindHotkeys(
    {
      selectMode: options.onSelectMode,
      selectAll: () => {
        if (!selecting()) return false;
        selectAll(tiles().map((tile) => tile.dataset.id!));
      },
      toggleSelected: () => {
        const tile = target();
        if (!selecting() || !tile) return false;
        toggleSelected(tile.dataset.id!);
      },
      copyImage: onDrawing(copyDrawing),
      saveImage: onDrawing(saveDrawingImage),
      newDrawing: options.onNewDrawing,
      importProject: options.onImport,
      newAnimation: options.onNewAnimation,
      importVideo: options.onImportVideo,
      newFolder: ticked(selection.newFolder, () =>
        options.onNewFolder ? options.onNewFolder() : false,
      ),
      info: options.onInfo,
      select,
      rename: onItem((item) => options.onRename(item)),
      remove: ticked(selection.remove, onItem((item) => options.onDelete(item))),
      options: onItem((_item, tile) => tile.querySelector<HTMLElement>(".tile-menu")!.click()),
      moveEarlier: shift(-1),
      moveLater: shift(1),
      cut: onItem((item, tile) => {
        if (tile.dataset.kind !== "drawing") return false;
        cutId = item.id;
        tiles().forEach((other) => other.classList.toggle("is-cut", other === tile));
      }),
      paste: () => {
        if (!cutId) return false;
        const id = cutId;
        cutId = null;
        moveDrawing(id, folderId);
        onChanged();
        focusTile(id);
      },
      moveOut: ticked(
        () => (folderId ? selection.moveOut() : undefined),
        onItem((item) => {
          if (!folderId) return false;
          moveDrawing(item.id);
          onChanged();
        }),
      ),
      leaveFolder: () => {
        if (selecting()) return options.onSelectMode();
        return options.onLeave ? options.onLeave() : false;
      },
    },
    signal,
  );
}
