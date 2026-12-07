// Only one topbar panel is open at a time, since they would overlap.
let closeOpenMenu: (() => void) | null = null;

export interface ToolbarMenu {
  element: HTMLElement;
  close: () => void;
}

/** A topbar icon button that shows and hides `panel` each time it is clicked. */
export function createToolbarMenu(label: string, icon: string, panel: HTMLElement): ToolbarMenu {
  const element = document.createElement("div");
  element.className = "toolbar-menu";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;

  panel.classList.add("toolbar-panel");

  const setOpen = (open: boolean) => {
    panel.hidden = !open;
    button.setAttribute("aria-pressed", String(open));
  };
  const close = () => setOpen(false);
  close();

  button.addEventListener("click", () => {
    const open = panel.hidden === true;
    if (open) {
      closeOpenMenu?.();
      closeOpenMenu = close;
    }
    setOpen(open);
  });

  element.append(button, panel);
  return { element, close };
}
