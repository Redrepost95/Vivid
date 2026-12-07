// The lists brushes are chosen from: the current one and favorites in the tool panel,
// and the library of every brush, which opens beside it.
import { drawSample } from "./brushEngine";
import { BRUSH_GROUPS, BRUSHES, brushById, findBrush, type Brush } from "./brushes";
import { hint } from "./hotkeys";
import { favouriteBrushes } from "./saved";
import type { ToolSettings } from "./toolSettings";

const SAMPLE_WIDTH = 200;
const SAMPLE_HEIGHT = 34;

export interface BrushListOptions {
  settings: ToolSettings;
  onPick: (id: string) => void;
  onFavourite: (id: string) => void;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = "",
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  made.className = className;
  made.textContent = text;
  return made;
}

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const made = element("button", className, text);
  made.type = "button";
  made.addEventListener("click", onClick);
  return made;
}

/** A picture of the brush's stroke, painted only when first scrolled into view. */
function createSamples() {
  const waiting = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const canvas = entry.target as HTMLCanvasElement;
      waiting.unobserve(canvas);
      const brush = brushById(canvas.dataset.brush!);
      drawSample(canvas, brush, brush.size);
    }
  });
  return (brush: Brush) => {
    const canvas = element("canvas", "brush-sample");
    canvas.width = SAMPLE_WIDTH;
    canvas.height = SAMPLE_HEIGHT;
    canvas.dataset.brush = brush.id;
    waiting.observe(canvas);
    return canvas;
  };
}

function star(brush: Brush, favourite: boolean, onClick: () => void): HTMLButtonElement {
  const made = button("brush-star", favourite ? "★" : "☆", onClick);
  made.title = favourite ? "Remove from favorites" : "Add to favorites";
  made.setAttribute("aria-label", `${made.title}: ${brush.name}`);
  made.setAttribute("aria-pressed", String(favourite));
  return made;
}

/** The brush in hand and the favorites, for the tool panel. */
export function createBrushSummary(
  options: BrushListOptions & { onOpenLibrary: () => void },
): { element: HTMLElement; refresh: () => void } {
  const { settings, onPick, onFavourite, onOpenLibrary } = options;
  const sample = createSamples();
  const body = element("div", "brush-summary");
  const current = element("div", "brush-current");
  const list = element("ul", "brush-favourites");
  const open = button("button", "All brushes", onOpenLibrary);
  open.title = `Brush library (${hint("brushLibrary")})`;
  body.append(current, list, open);

  /** Rows are kept, so their samples are only painted once. */
  const rows = new Map<string, HTMLLIElement>();
  const row = (brush: Brush) => {
    let item = rows.get(brush.id);
    if (!item) {
      item = element("li", "");
      const choice = button("brush-row", "", () => onPick(brush.id));
      choice.append(element("kbd", ""), element("span", "", brush.name), sample(brush));
      item.append(choice);
      rows.set(brush.id, item);
    }
    return item;
  };

  let shown = "";
  return {
    element: body,
    refresh: () => {
      const favourites = favouriteBrushes().filter(findBrush);
      const brush = brushById(settings.brushId);
      const favourite = favourites.includes(brush.id);

      const state = `${brush.id} ${favourite}`;
      if (state !== shown) {
        shown = state;
        const name = element("span", "", brush.name);
        const head = element("div", "brush-current-head");
        head.append(name, star(brush, favourite, () => onFavourite(brush.id)));
        const picture = button("brush-current-sample", "", onOpenLibrary);
        picture.title = open.title;
        picture.setAttribute("aria-label", "Brush library");
        picture.append(sample(brush));
        current.replaceChildren(head, picture);
      }

      const items = favourites.map((id, index) => {
        const item = row(brushById(id));
        const choice = item.querySelector("button")!;
        choice.setAttribute("aria-pressed", String(id === brush.id));
        choice.querySelector("kbd")!.textContent = index < 9 ? String(index + 1) : "";
        return item;
      });
      if (!items.length) {
        items.push(element("li", "brush-none", "Star a brush to keep it here."));
      }
      // Only rearranged when it changes, which keeps the scroll position.
      const same =
        items.length === list.children.length &&
        items.every((item, i) => list.children[i] === item);
      if (!same) list.replaceChildren(...items);
    },
  };
}

type Filter = "all" | "favourites" | Brush["group"];

/** Every brush, sorted into groups and searchable. */
export function createBrushLibrary(options: BrushListOptions & { onClose: () => void }) {
  const { settings, onPick, onFavourite, onClose } = options;
  const sample = createSamples();

  const panel = element("div", "brush-library");
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Brush library");

  const header = element("header", "");
  const title = element("h2", "", `Brushes (${BRUSHES.length})`);
  const search = element("input", "");
  search.type = "search";
  search.placeholder = "Search brushes";
  search.setAttribute("aria-label", "Search brushes");
  const close = button("brush-library-close", "✕", onClose);
  close.title = `Close (${hint("libraryClose")})`;
  close.setAttribute("aria-label", "Close the brush library");
  header.append(title, close, search);

  const filters = element("nav", "");
  const list = element("ul", "");
  const body = element("div", "brush-library-body");
  body.append(filters, list);
  panel.append(header, body);

  let filter: Filter = "all";
  const FILTERS: { id: Filter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "favourites", label: "Favorites" },
    ...BRUSH_GROUPS,
  ];
  const filterButtons = FILTERS.map(({ id, label }) => {
    const made = button("", label, () => {
      filter = id;
      search.value = "";
      fill();
      list.scrollTop = 0;
    });
    filters.append(made);
    return { id, button: made };
  });

  const rows = new Map<string, HTMLLIElement>();
  const row = (brush: Brush) => {
    let item = rows.get(brush.id);
    if (!item) {
      item = element("li", "");
      const choice = button("brush-row", "", () => onPick(brush.id));
      const name = element("span", "", brush.name);
      choice.append(name, element("output", ""), sample(brush));
      item.append(choice, star(brush, false, () => onFavourite(brush.id)));
      rows.set(brush.id, item);
    }
    return item;
  };

  function fill(): void {
    const favourites = favouriteBrushes().filter(findBrush);
    const wanted = search.value.trim().toLowerCase();
    // A search looks through everything.
    const pool = wanted
      ? BRUSHES
      : filter === "all"
        ? BRUSHES
        : filter === "favourites"
          ? favourites.map(brushById)
          : BRUSHES.filter((brush) => brush.group === filter);
    const matches = pool.filter((brush) => brush.name.toLowerCase().includes(wanted));

    for (const entry of filterButtons) {
      entry.button.setAttribute("aria-pressed", String(!wanted && entry.id === filter));
    }
    const items = matches.map((brush) => {
      const item = row(brush);
      const [choice, favouriteButton] = item.querySelectorAll("button");
      const chosen = brush.id === settings.brushId;
      choice.setAttribute("aria-pressed", String(chosen));
      const size = chosen
        ? settings.brush.size
        : (settings.brushMemory[brush.id]?.size ?? brush.size);
      choice.querySelector("output")!.value = `${size} px`;
      const favourite = favourites.includes(brush.id);
      favouriteButton.textContent = favourite ? "★" : "☆";
      favouriteButton.title = favourite ? "Remove from favorites" : "Add to favorites";
      favouriteButton.setAttribute("aria-label", `${favouriteButton.title}: ${brush.name}`);
      favouriteButton.setAttribute("aria-pressed", String(favourite));
      return item;
    });
    if (!items.length) {
      const empty = filter === "favourites" && !wanted ? "No favorites yet." : "No brushes found.";
      items.push(element("li", "brush-none", empty));
    }
    const same =
      items.length === list.children.length && items.every((item, i) => list.children[i] === item);
    if (!same) list.replaceChildren(...items);
  }

  search.addEventListener("input", () => {
    fill();
    list.scrollTop = 0;
  });
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onClose();
  });

  return {
    element: panel,
    isOpen: () => !panel.hidden,
    show: (shown: boolean) => {
      if (shown === !panel.hidden) return;
      panel.hidden = !shown;
      if (!shown) {
        // Or the keyboard would stay in a box that can't be seen.
        (document.activeElement as HTMLElement | null)?.blur();
        return;
      }
      fill();
      list.querySelector('.brush-row[aria-pressed="true"]')?.scrollIntoView({ block: "center" });
    },
    refresh: () => {
      if (!panel.hidden) fill();
    },
  };
}
