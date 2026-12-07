// The popup listing every shortcut.
import { GESTURES, HOTKEYS, keyName } from "./hotkeys";
import { openModal } from "./modal";

/** The shortcuts for one action, tidied where there are many. */
function keysText(keys: string[]): string {
  const names = keys.map(keyName);
  if (names.length > 3) return `${names[0]} … ${names[names.length - 1]}`;
  return names.join("  or  ");
}

export function openShortcutSheet(): void {
  // The columns grow as tall as they need; the box around them does the scrolling.
  const content = document.createElement("div");
  content.className = "shortcuts";
  const columns = document.createElement("div");
  columns.className = "shortcut-columns";
  content.append(columns);

  const addSection = (title: string, rows: [string, string][]) => {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.textContent = title;
    const list = document.createElement("dl");
    for (const [keys, label] of rows) {
      const term = document.createElement("dt");
      term.textContent = keys;
      const detail = document.createElement("dd");
      detail.textContent = label;
      list.append(detail, term);
    }
    section.append(heading, list);
    columns.append(section);
  };

  const groups = new Map<string, [string, string][]>();
  for (const { group, keys, label } of Object.values(HOTKEYS)) {
    const rows = groups.get(group) ?? [];
    rows.push([keysText(keys), label]);
    groups.set(group, rows);
  }
  for (const [title, rows] of groups) addSection(title, rows);
  addSection("Mouse and held keys", GESTURES);

  openModal({
    title: "Keyboard shortcuts",
    content,
    confirmLabel: "Close",
    hideCancel: true,
    wide: true,
    onConfirm: () => {},
  });
}
