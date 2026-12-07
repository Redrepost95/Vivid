import { hint } from "./hotkeys";
import { INFO_ICON } from "./icons";
import { createToolbarMenu } from "./toolbarMenu";

export interface Info {
  name: string;
  storageBytes: number;
  artworks: number;
}

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

/** An info button that shows and hides a panel of details each time it is clicked. */
export function createInfoToggle(info: Info): HTMLElement {
  const panel = document.createElement("dl");
  panel.className = "info-panel";
  const rows = [
    ["Name", info.name],
    ["Storage", formatBytes(info.storageBytes)],
    ["Artworks", String(info.artworks)],
  ];
  for (const [label, value] of rows) {
    const term = document.createElement("dt");
    term.textContent = `${label}:`;
    const detail = document.createElement("dd");
    detail.textContent = value;
    panel.append(term, detail);
  }

  const menu = createToolbarMenu("Info", INFO_ICON, panel);
  menu.element.querySelector("button")!.title = `Info (${hint("info")})`;
  return menu.element;
}
