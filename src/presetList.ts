import { PRESETS, type Preset, type SizeOption } from "./presets";

export interface PresetList {
  element: HTMLElement;
  /** Removes the highlight, for when the size is changed by hand. */
  clearSelection: () => void;
}

function span(className: string, text = ""): HTMLSpanElement {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
}

function button(className: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  return element;
}

const resolution = (option: SizeOption) => `${option.width} x ${option.height}`;

/** Shapes the small dashed rectangle to match a size. */
function shapeIcon(icon: HTMLElement, { width, height }: SizeOption): void {
  const scale = 22 / Math.max(width, height);
  icon.style.width = `${Math.max(4, Math.round(width * scale))}px`;
  icon.style.height = `${Math.max(4, Math.round(height * scale))}px`;
}

export function createPresetList(
  onPick: (option: SizeOption) => void,
  presets: Preset[] = PRESETS,
): PresetList {
  const element = document.createElement("div");
  element.className = "presets";

  const clearSelection = () => {
    element.querySelector(".preset.is-selected")?.classList.remove("is-selected");
  };

  const createRow = (preset: Preset): HTMLElement => {
    let current = preset.options[preset.defaultIndex];

    const row = document.createElement("div");
    row.className = "preset";

    const apply = button("preset-apply");
    const slot = span("preset-icon-slot");
    const icon = span("preset-icon");
    slot.append(icon);
    const name = span("preset-name");
    apply.append(slot, name);
    row.append(apply);

    const pick = () => {
      clearSelection();
      row.classList.add("is-selected");
      onPick(current);
    };
    apply.addEventListener("click", pick);

    if (preset.options.length === 1) {
      name.textContent = current.label;
      shapeIcon(icon, current);
      apply.append(span("preset-size", resolution(current)));
      return row;
    }

    const trigger = button("preset-dropdown");
    const list = document.createElement("div");
    list.className = "preset-options";
    list.popover = "auto";
    trigger.popoverTargetElement = list;

    const items = preset.options.map((option) => {
      const item = button("preset-option");
      item.append(span("", option.label), span("", resolution(option)));
      item.addEventListener("click", () => {
        list.hidePopover();
        show(option);
        pick();
      });
      return item;
    });
    list.append(...items);

    const show = (option: SizeOption) => {
      current = option;
      name.textContent = option.label;
      trigger.textContent = resolution(option);
      shapeIcon(icon, option);
      items.forEach((item, i) => item.classList.toggle("is-selected", preset.options[i] === option));
    };
    show(current);

    // Place the list next to its trigger, above it if there is no room below.
    list.addEventListener("toggle", () => {
      if (!list.matches(":popover-open")) return;
      const anchor = trigger.getBoundingClientRect();
      const below = anchor.bottom + list.offsetHeight <= window.innerHeight - 8;
      const top = below ? anchor.bottom : Math.max(8, anchor.top - list.offsetHeight);
      const left = Math.max(
        8,
        Math.min(anchor.right - list.offsetWidth, window.innerWidth - list.offsetWidth - 8),
      );
      list.style.top = `${top}px`;
      list.style.left = `${left}px`;
    });

    row.append(trigger, list);
    return row;
  };

  element.append(...presets.map(createRow));
  return { element, clearSelection };
}
