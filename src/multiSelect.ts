// Ticking several drawings and folders at once, and the bar saying what can be done
// with them.
import type { Item } from "./drawings";
import { isDrawing } from "./drawings";
import { hint } from "./hotkeys";

let active = false;
const chosen = new Set<string>();
let showBar: () => void = () => {};

export const selecting = () => active;
export const isSelected = (id: string) => chosen.has(id);
export const selectedIds = () => [...chosen];

/** Starts or stops selecting. Nothing is ticked to begin with. */
export function setSelecting(on: boolean): void {
  active = on;
  chosen.clear();
}

/** Makes the tiles and the bar show what is ticked. */
function reflect(): void {
  for (const tile of document.querySelectorAll<HTMLElement>(".gallery > li")) {
    const on = chosen.has(tile.dataset.id!);
    tile.classList.toggle("is-selected", on);
    tile.setAttribute("aria-selected", String(on));
  }
  showBar();
}

export function toggleSelected(id: string): void {
  if (!chosen.delete(id)) chosen.add(id);
  reflect();
}

export function select(id: string): void {
  chosen.add(id);
  reflect();
}

/** Ticks everything listed, or unticks it all if it already is. */
export function selectAll(ids: string[]): void {
  if (ids.every((id) => chosen.has(id))) chosen.clear();
  else ids.forEach((id) => chosen.add(id));
  reflect();
}

export interface SelectionBarOptions {
  /** What is on screen. */
  items: Item[];
  /** Whether a folder is being viewed, so things can be moved out of it. */
  inFolder: boolean;
  onNewFolder: () => void;
  onMoveOut: () => void;
  onDelete: () => void;
  onDone: () => void;
}

export function createSelectionBar(options: SelectionBarOptions): HTMLElement {
  const { items, inFolder, onNewFolder, onMoveOut, onDelete, onDone } = options;
  // Anything gone since it was ticked is forgotten.
  const present = new Set(items.map((item) => item.id));
  for (const id of chosen) if (!present.has(id)) chosen.delete(id);

  const bar = document.createElement("div");
  bar.className = "selection-bar";
  const count = document.createElement("strong");
  const advice = document.createElement("span");
  advice.textContent = inFolder
    ? "Drag ticked drawings onto Back to move them out"
    : "Drag ticked drawings onto a folder to move them in";

  const button = (label: string, shortcut: string, action: () => void) => {
    const made = document.createElement("button");
    made.type = "button";
    made.className = "button";
    made.textContent = label;
    made.title = `${label} (${shortcut})`;
    made.addEventListener("click", action);
    return made;
  };
  const all = button("Select all", hint("selectAll"), () =>
    selectAll(items.map((item) => item.id)),
  );
  const folder = button("New folder with these", hint("newFolder"), onNewFolder);
  const out = button("Move out", hint("moveOut"), onMoveOut);
  out.hidden = !inFolder;
  out.dataset.drop = "";
  const remove = button("Delete", hint("remove"), onDelete);
  const done = button("Done", hint("leaveFolder"), onDone);
  bar.append(count, advice, all, folder, out, remove, done);

  showBar = () => {
    const drawings = items.filter(isDrawing).filter((item) => chosen.has(item.id)).length;
    count.textContent = `${chosen.size} selected`;
    folder.disabled = out.disabled = drawings === 0;
    remove.disabled = chosen.size === 0;
    all.textContent = items.length && chosen.size === items.length ? "Select none" : "Select all";
    all.disabled = items.length === 0;
  };
  showBar();
  return bar;
}
