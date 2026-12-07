// Every keyboard shortcut in one place. The key handlers, tooltips, menus and the
// shortcut sheet all read from this list.
//
// A key is written as modifiers then the key, e.g. "ctrl+shift+z". Symbols typed with
// Shift ("{", "?", "<") are written as themselves. Keys the browser keeps for itself,
// such as Ctrl+N, Ctrl+T and Ctrl+W, can't be used.

interface Hotkey {
  keys: string[];
  label: string;
  group: string;
  /** Also works while typing into a text box on the canvas. */
  typing?: boolean;
}

const ARROWS = ["arrowleft", "arrowright", "arrowup", "arrowdown"];

const group = <K extends string>(name: string, entries: Record<K, Omit<Hotkey, "group">>) =>
  Object.fromEntries(
    Object.entries(entries).map(([id, entry]) => [id, { ...(entry as object), group: name }]),
  ) as Record<K, Hotkey>;

const key = (label: string, ...keys: string[]) => ({ label, keys });
const typingKey = (label: string, ...keys: string[]) => ({ label, keys, typing: true });

export const HOTKEYS = {
  ...group("Everywhere", {
    help: key("Show this list", "?", "f1"),
    settings: key("Open Settings", "ctrl+,"),
    back: key("Go back", "alt+arrowleft"),
  }),
  ...group("Dashboard and folders", {
    newDrawing: key("New drawing", "n"),
    newFolder: key("New folder", "shift+n"),
    importProject: key("Import a project from a picture", "ctrl+o"),
    newAnimation: key("New animation", "a"),
    importVideo: key("Import a video or GIF to animate over", "v"),
    info: key("Show info", "i"),
    select: key("Select an item (Enter opens it)", ...ARROWS),
    rename: key("Rename", "f2"),
    remove: key("Delete", "delete"),
    options: key("Open its ⋮ menu", "m"),
    moveEarlier: key("Move it earlier", "ctrl+arrowleft"),
    moveLater: key("Move it later", "ctrl+arrowright"),
    cut: key("Cut a drawing", "ctrl+x"),
    paste: key("Paste it into this folder", "ctrl+v"),
    moveOut: key("Move it out of the folder", "ctrl+arrowup"),
    leaveFolder: key("Leave the folder", "escape", "backspace"),
    selectMode: key("Select several (again to stop)", "s"),
    selectAll: key("Select everything", "ctrl+a"),
    toggleSelected: key("Tick or untick (while selecting)", "space"),
    copyImage: key("Copy the picture", "ctrl+c"),
    saveImage: key("Save the picture as a file", "ctrl+s"),
  }),
  ...group("Inspect view", {
    viewPrevious: key("Previous drawing", "arrowleft"),
    viewNext: key("Next drawing", "arrowright"),
    viewEdit: key("Open the canvas", "e", "enter"),
    viewRename: key("Rename", "f2"),
    viewDelete: key("Delete", "delete"),
    viewLeave: key("Back to the folder", "escape"),
    viewTimelapse: key("Watch the timelapse, or play an animation", "p"),
  }),
  ...group("Timelapse", {
    lapsePlay: key("Play or pause", "space", "k"),
    lapseRestart: key("Back to the start", "home", "r"),
    lapseBack: key("One step back", "arrowleft"),
    lapseForward: key("One step forward", "arrowright"),
    lapseSlower: key("Slower", "[", "arrowdown"),
    lapseFaster: key("Faster", "]", "arrowup"),
    lapseSave: key("Save the artwork at this point", "ctrl+s"),
    lapseLeave: key("Back to the drawing", "escape"),
  }),
  ...group("Tools", {
    toolBrush: key("Brush", "b"),
    toolEraser: key("Eraser", "e"),
    toolSmudge: key("Smudge", "s"),
    toolBlur: key("Blur", "r"),
    toolLiquify: key("Liquify pen", "l"),
    toolLasso: key("Lasso", "q"),
    toolTransform: key("Transform", "t"),
    toolText: key("Text", "x"),
    toolFill: key("Fill", "g"),
    toolPicker: key("Eyedropper", "i"),
  }),
  ...group("Tool settings", {
    libraryClose: key("Close the brush library", "escape"),
    option: key(
      "Favorite brush, or lasso, liquify or transform mode",
      "1", "2", "3", "4", "5", "6", "7", "8", "9",
    ),
    brushLibrary: key("Brush library", "v"),
    brushFavourite: key("Favorite or unfavorite the brush", "f"),
    brushPrevious: key("Previous brush", "pageup"),
    brushNext: key("Next brush", "pagedown"),
    sizeDown: key("Smaller", "["),
    sizeUp: key("Bigger", "]"),
    sizeDownBig: key("Much smaller", "{"),
    sizeUpBig: key("Much bigger", "}"),
    amountDown: key("Less opacity, strength or tolerance", ","),
    amountUp: key("More opacity, strength or tolerance", "."),
    smoothingDown: key("Less smoothing", ";"),
    smoothingUp: key("More smoothing", "'"),
    pressure: key("Pen pressure on or off", "p"),
    black: key("Black", "d"),
    white: key("White", "shift+d"),
    typeColour: key("Type a colour", "c"),
    saveColour: key("Save the colour as a preset", "shift+c"),
  }),
  ...group("Canvas", {
    deselect: key("Deselect", "ctrl+d"),
    undo: key("Undo", "ctrl+z"),
    redo: key("Redo", "ctrl+y", "ctrl+shift+z"),
    save: key("Save now", "ctrl+s"),
    exportImage: key("Export the drawing", "ctrl+shift+x"),
    toolPanel: key("Show or hide tool settings", "f4"),
    layersPanel: key("Show or hide layers", "f7"),
    bothPanels: key("Show or hide both sidebars", "tab"),
  }),
  ...group("View", {
    zoomIn: key("Zoom in", "=", "+", "ctrl+=", "ctrl++"),
    zoomOut: key("Zoom out", "-", "ctrl+-"),
    zoomFit: key("Fit to the window", "0", "ctrl+0"),
    zoomActual: key("Zoom to 100%", "shift+0"),
    rotateLeft: key("Rotate view left", "shift+arrowleft"),
    rotateRight: key("Rotate view right", "shift+arrowright"),
    rotateReset: key("Turn view upright", "shift+arrowup"),
  }),
  ...group("Layers", {
    copyLayer: key("Copy the layer (or the selected part)", "ctrl+c"),
    pasteLayer: key("Paste as a new layer", "ctrl+v"),
    layerNew: key("New layer", "shift+n"),
    layerDelete: key("Delete layer", "shift+delete"),
    mergeDown: key("Merge down", "ctrl+e"),
    mergeUp: key("Merge up", "ctrl+shift+e"),
    layerAbove: key("Select the layer above", "alt+]"),
    layerBelow: key("Select the layer below", "alt+["),
    layerRaise: key("Move layer up", "ctrl+]"),
    layerLower: key("Move layer down", "ctrl+["),
    layerHide: key("Hide or show layer", "h"),
    layerFainter: key("Less layer opacity", "<"),
    layerStronger: key("More layer opacity", ">"),
    mirrorH: key("Mirror horizontally", "shift+h"),
    mirrorV: key("Mirror vertically", "shift+v"),
    effects: key("Effects (FX)", "shift+e"),
    background: key("Next background", "shift+b"),
  }),
  ...group("Animation", {
    framePlay: key("Play or stop", "enter", "k"),
    framePrevious: key("Previous frame", "arrowleft"),
    frameNext: key("Next frame", "arrowright"),
    frameFirst: key("First frame", "home"),
    frameNew: key("New frame", "n"),
    frameDuplicate: key("Duplicate frame", "ctrl+j"),
    frameCopy: key("Copy frames", "ctrl+alt+c"),
    framePaste: key("Paste frames", "ctrl+alt+v"),
    frameDelete: key("Delete frame", "ctrl+delete"),
    onionSkin: key("Onion skin on or off", "o"),
  }),
  ...group("Transform", {
    confirm: key("Confirm", "enter"),
    cancel: key("Cancel", "escape"),
    nudge: key("Move by 1 pixel (Scale mode)", ...ARROWS),
    nudgeBig: key("Move by 10 pixels (Scale mode)", ...ARROWS.map((arrow) => `ctrl+${arrow}`)),
    repeat: key("Repeat on or off", "shift+r"),
    target: key("Current layer or canvas", "shift+t"),
    frame: key("Frame around object on or off", "shift+f"),
  }),
  ...group("Text box", {
    textLeft: typingKey("Align left", "alt+l"),
    textCentre: typingKey("Align middle", "alt+c"),
    textRight: typingKey("Align right", "alt+r"),
    textVertical: typingKey("Horizontal or vertical", "alt+v"),
    textBigger: typingKey("Bigger text", "alt+="),
    textSmaller: typingKey("Smaller text", "alt+-"),
    textFont: typingKey("Choose a font", "alt+f"),
    textFavourite: typingKey("Favorite or unfavorite the font", "alt+shift+f"),
    textDuplicate: typingKey("Duplicate box", "alt+d"),
    textCopy: typingKey("Copy box", "alt+shift+c"),
    textPaste: typingKey("Paste box", "alt+shift+v"),
    textDelete: typingKey("Delete box", "alt+delete"),
    textFlipH: typingKey("Flip horizontally", "alt+h"),
    textFlipV: typingKey("Flip vertically", "alt+j"),
  }),
};

export type HotkeyId = keyof typeof HOTKEYS;

/** Things done with the mouse or by holding a key, listed on the shortcut sheet. */
export const GESTURES: [string, string][] = [
  ["Scroll wheel", "Zoom"],
  ["Middle-drag or Space+drag", "Pan"],
  ["Shift + middle or Space drag", "Rotate view (Ctrl snaps)"],
  ["Double middle-click", "Turn view upright"],
  ["Hold right button", "Quick eyedropper (let go to take it)"],
  ["Right-click a preset colour", "Remove it"],
  ["Alt+click", "Pick up a colour with any paint tool"],
  ["Shift / Alt + lasso", "Add to or take from the selection"],
  ["Enter / Shift+Enter", "Apply text / new line"],
  ["Right-click an item", "Rename or delete"],
  ["Shift / Ctrl + click a frame", "Tick several frames"],
  ["Drag a frame", "Move it along the timeline"],
];

/** Typed with Shift on most keyboards, so Shift isn't written separately. */
const SHIFTED = ["?", "{", "}", "<", ">", "+"];

function comboOf(event: KeyboardEvent): string {
  // Digits go by the physical key, since Shift changes what they type.
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
  const name = digit ?? (event.key === " " ? "space" : event.key.toLowerCase());
  let combo = "";
  if (event.ctrlKey || event.metaKey) combo += "ctrl+";
  if (event.altKey) combo += "alt+";
  if (event.shiftKey && !SHIFTED.includes(name)) combo += "shift+";
  return combo + name;
}

export const isTyping = (target: EventTarget | null) =>
  (target as HTMLElement | null)?.matches?.(
    'input[type="text"], input[type="search"], input[type="number"], textarea, select',
  ) ?? false;

/** Returning false means "not mine just now", so the key can go to something else. */
type Handler = (event: KeyboardEvent) => void | false;

/** Listens for the listed shortcuts until `signal` aborts. Earlier entries go first. */
export function bindHotkeys(
  handlers: Partial<Record<HotkeyId, Handler>>,
  signal: AbortSignal,
): void {
  window.addEventListener(
    "keydown",
    (event) => {
      // Popups and menus have the keyboard to themselves.
      if (event.defaultPrevented) return;
      if (document.querySelector("dialog[open], .context-menu, .preset-options:popover-open")) {
        return;
      }
      const target = event.target as HTMLElement;
      // Sliders keep their arrows, and buttons their Enter.
      if (target.matches?.('input[type="range"]') && event.key.startsWith("Arrow")) return;
      if ((event.key === "Enter" || event.key === " ") && target.matches?.("button, li[tabindex]")) {
        return;
      }

      const pressed = comboOf(event);
      const typing = isTyping(target);
      for (const [id, handler] of Object.entries(handlers) as [HotkeyId, Handler][]) {
        const hotkey = HOTKEYS[id];
        if (!hotkey.keys.includes(pressed)) continue;
        if (typing && !(hotkey.typing && target.classList.contains("text-input"))) continue;
        if (handler(event) !== false) {
          event.preventDefault();
          return;
        }
      }
    },
    { signal },
  );
}

const NAMES: Record<string, string> = {
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  delete: "Del",
  home: "Home",
  space: "Space",
  pageup: "Page Up",
  pagedown: "Page Down",
  escape: "Esc",
  "{": "Shift+[",
  "}": "Shift+]",
  "<": "Shift+,",
  ">": "Shift+.",
};

export function keyName(combo: string): string {
  // A "+" key would be lost by splitting on it.
  const parts = combo.endsWith("++") ? [...combo.slice(0, -2).split("+"), "+"] : combo.split("+");
  return (combo === "+" ? ["+"] : parts)
    .map((part) => NAMES[part] ?? part.charAt(0).toUpperCase() + part.slice(1))
    .join("+");
}

/** How to show a shortcut next to a button or menu item. */
export const hint = (id: HotkeyId) => keyName(HOTKEYS[id].keys[0]);
