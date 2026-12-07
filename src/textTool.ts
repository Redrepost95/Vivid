// The text tool: click to make a box, type into it, and move, turn or restyle it later.
// Each box is its own layer, so it stays editable.
import { openContextMenu } from "./contextMenu";
import { loadFont } from "./fonts";
import { hint } from "./hotkeys";
import {
  COPY_ICON,
  DUPLICATE_ICON,
  FLIP_HORIZONTAL_ICON,
  FLIP_VERTICAL_ICON,
  PASTE_ICON,
  TRASH_ICON,
} from "./icons";
import type { Layer, LayerStack, TextState } from "./layerStack";
import {
  boxCorners,
  layOutText,
  positionAt,
  toCanvasPoint,
  toLocalPoint,
  type Box,
  type TextData,
  type TextStyle,
} from "./textRender";
import { saveToolSettings, type ToolSettings } from "./toolSettings";
import type { Point } from "./warpRender";

const SVG = "http://www.w3.org/2000/svg";
const GRAB = 11;
const ROTATE_STALK = 30;
/** How far the pointer moves before a press inside the box counts as moving it. */
const DRAG_START = 4;
const SNAP_ANGLE = 15;
const COPY_OFFSET = 24;

/** The last box copied. Kept between drawings. */
let clipboard: TextData | null = null;

export interface TextToolOptions {
  getStack: () => LayerStack;
  settings: ToolSettings;
  toScreen: (point: Point) => Point;
  /** From screen pixels on the stage to the page, for placing the menu. */
  toPage: (point: Point) => Point;
  /** Runs when a box is picked, dropped or restyled. */
  onState: () => void;
  /** Brings up the sidebar's text settings. */
  showSettings: () => void;
}

export interface TextDrag {
  move: (canvas: Point, screen: Point, snap: boolean) => void;
  done: () => void;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function createTextTool(options: TextToolOptions) {
  const { getStack, settings, toScreen, onState } = options;

  const overlay = document.createElementNS(SVG, "svg");
  overlay.classList.add("transform-overlay");
  // Typing goes into a textbox that can't be seen; the words are drawn on the canvas.
  const input = document.createElement("textarea");
  input.className = "text-input";
  input.wrap = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "Text");

  /** The box being worked on, and how things were before. */
  let editing: { layer: Layer; before: TextState; isNew: boolean } | null = null;
  let active = false;

  const data = (): TextData | undefined => editing?.layer.text;

  /** Redraws once the font has arrived, if the box still wants it. */
  const withFont = (layer: Layer) => {
    const wanted = layer.text;
    if (!wanted) return;
    loadFont(wanted.font, wanted.content)
      .then(() => {
        if (!getStack().layers().includes(layer) || layer.text?.font !== wanted.font) return;
        getStack().setText(layer, layer.text);
        draw();
      })
      .catch(console.error); // an ordinary font is used until it can be downloaded
  };

  const set = (next: TextData) => {
    if (!editing) return;
    const fontChanged = editing.layer.text?.font !== next.font;
    getStack().setText(editing.layer, next);
    if (fontChanged) withFont(editing.layer);
    draw();
  };

  /** Lets go of the box, keeping what was typed. An empty new box vanishes. */
  const commit = () => {
    if (!editing) return;
    const { layer, before, isNew } = editing;
    editing = null;
    input.blur();
    const stack = getStack();
    if (!layer.text || !stack.layers().includes(layer)) {
      // Gone already, by undo or deletion.
    } else if (layer.text.content.trim() === "") {
      if (isNew) stack.dropTextLayer(before);
      else stack.removeLayer(layer);
    } else if (isNew || JSON.stringify(before.text) !== JSON.stringify(layer.text)) {
      stack.recordText(layer, before);
    }
    draw();
    onState();
  };

  const focus = (position?: number) => {
    input.focus({ preventScroll: true });
    if (position !== undefined) input.setSelectionRange(position, position);
    draw();
  };

  const open = (layer: Layer, before: TextState, isNew: boolean) => {
    editing = { layer, before, isNew };
    input.value = layer.text!.content;
    getStack().select(layer.id);
    withFont(layer);
    onState();
  };

  const edit = (layer: Layer) => {
    if (editing?.layer === layer) return;
    commit();
    open(layer, getStack().textState(layer), false);
  };

  /** Makes a new box with the given words and styling. */
  const create = (text: TextData) => {
    commit();
    const before = getStack().textState();
    const layer = getStack().addTextLayer(text);
    if (!layer) return;
    open(layer, before, true);
  };

  /** A new empty box with its first line centred on the pointer. */
  const createAt = (point: Point) => {
    const style = settings.text;
    const half = style.padY + style.size * 0.6;
    create({
      ...style,
      content: "",
      x: point.x - (style.align === "left" ? style.padX : 0),
      y: point.y - (style.vertical ? style.padY : half),
      angle: 0,
      flipX: false,
      flipY: false,
    });
    focus(0);
  };

  input.addEventListener("input", () => {
    const current = data();
    if (!current) return;
    set({ ...current, content: input.value });
    withFont(editing!.layer); // new characters may need another part of the font
  });
  input.addEventListener("keydown", (event) => {
    // Enter applies; Shift+Enter starts a new line. Typing input methods keep their Enter.
    if ((event.key === "Enter" && !event.shiftKey && !event.isComposing) || event.key === "Escape") {
      event.preventDefault();
      commit();
    }
  });
  const redraw = () => draw();
  input.addEventListener("keyup", redraw);
  input.addEventListener("select", redraw);
  input.addEventListener("focus", redraw);
  input.addEventListener("blur", redraw);

  // ---- The box and its handles ----

  const handles = (text: TextData, box: Box) => {
    const corners = boxCorners(text, box).map(toScreen);
    const centre = { x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 };
    /** A spot `gap` screen pixels outward from a point on the box's edge. */
    const out = (from: Point, gap: number) => {
      const length = distance(from, centre) || 1;
      return {
        x: from.x + ((from.x - centre.x) / length) * gap,
        y: from.y + ((from.y - centre.y) / length) * gap,
      };
    };
    const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const top = middle(corners[0], corners[1]);
    const bottom = middle(corners[2], corners[3]);
    return {
      corners,
      centre,
      top,
      rotate: out(top, ROTATE_STALK),
      lines: out(bottom, 18),
      pencil: out(corners[3], 20),
      menu: out(corners[2], 20),
    };
  };

  const element = (name: string, attributes: Record<string, string | number>) => {
    const node = document.createElementNS(SVG, name);
    for (const [attribute, value] of Object.entries(attributes)) {
      node.setAttribute(attribute, String(value));
    }
    overlay.append(node);
  };
  const path = (d: string, className: string) => element("path", { d, class: className });
  const outline = (points: Point[]) => `M${points.map((p) => `${p.x} ${p.y}`).join("L")}Z`;

  const knob = ({ x, y }: Point, glyph: string) => {
    element("circle", { cx: x, cy: y, r: 10, class: "transform-knob" });
    element("path", { d: glyph, class: "transform-glyph", transform: `translate(${x} ${y})` });
  };

  function draw(): void {
    overlay.replaceChildren();
    const text = data();
    if (!active || !text) return;
    const layout = layOutText(text);
    const screen = (local: Point) => toScreen(toCanvasPoint(text, layout.box, local));

    // The selected words.
    const { selectionStart: from, selectionEnd: to } = input;
    const focused = document.activeElement === input;
    if (focused && from !== to) {
      for (let i = from; i < to; i++) {
        const a = layout.carets[i];
        const b = layout.carets[i + 1];
        const sameLine = text.vertical ? a.from.x === b.from.x : a.from.y === b.from.y;
        if (sameLine) {
          path(outline([a.from, b.from, b.to, a.to].map(screen)), "text-selection");
        }
      }
    }

    const shapes = handles(text, layout.box);
    const box = outline(shapes.corners);
    path(box, "text-frame-back");
    path(box, "text-frame");

    if (focused) {
      const caret = layout.carets[input.selectionDirection === "backward" ? from : to];
      if (caret) {
        const a = screen(caret.from);
        const b = screen(caret.to);
        path(`M${a.x} ${a.y}L${b.x} ${b.y}`, "text-caret-back");
        path(`M${a.x} ${a.y}L${b.x} ${b.y}`, "text-caret");
      }
    }

    path(`M${shapes.top.x} ${shapes.top.y}L${shapes.rotate.x} ${shapes.rotate.y}`, "transform-line");
    knob(shapes.rotate, "M4 -2a4.5 4.5 0 1 0 0 4M5 -6v4h-4");
    knob(shapes.lines, "M0 -6v12M-3 -3l3-3 3 3M-3 3l3 3 3-3");
    knob(shapes.pencil, "M-5 5l1-3 6-6 2 2-6 6z");
    knob(shapes.menu, "M0 -5.5v2.5M0 -1.25v2.5M0 3v2.5");
  }

  /** Which visible text layer is under a canvas point, topmost first. */
  const textAt = (point: Point) =>
    [...getStack().layers()].reverse().find((layer) => {
      if (!layer.text || !layer.visible) return false;
      const { box } = layOutText(layer.text);
      const local = toLocalPoint(layer.text, box, point);
      return (
        local.x >= box.x &&
        local.x <= box.x + box.width &&
        local.y >= box.y &&
        local.y <= box.y + box.height
      );
    });

  const hit = (screen: Point) => {
    const text = data();
    if (!text) return null;
    const shapes = handles(text, layOutText(text).box);
    return (
      (["rotate", "lines", "pencil", "menu"] as const).find(
        (name) => distance(shapes[name], screen) <= GRAB,
      ) ?? null
    );
  };

  // ---- Menu ----

  const remove = () => {
    if (!editing) return;
    const { layer, before, isNew } = editing;
    editing = null;
    input.blur();
    if (isNew) getStack().dropTextLayer(before);
    else getStack().removeLayer(layer);
    draw();
    onState();
  };

  const copyOf = (text: TextData): TextData => ({
    ...text,
    x: text.x + COPY_OFFSET,
    y: text.y + COPY_OFFSET,
  });

  const duplicate = () => {
    const text = data();
    if (text) create(copyOf(text));
  };
  const copy = () => {
    const text = data();
    if (!text) return;
    clipboard = { ...text };
    // The words also go to the PC's clipboard, for pasting elsewhere.
    navigator.clipboard?.writeText(clipboard.content).catch(() => {});
  };
  const paste = () => {
    if (!clipboard) return;
    clipboard = copyOf(clipboard);
    create({ ...clipboard });
  };
  const flip = (axis: "horizontal" | "vertical") => {
    const text = data();
    if (!text) return;
    set(
      axis === "horizontal" ? { ...text, flipX: !text.flipX } : { ...text, flipY: !text.flipY },
    );
  };

  const openMenu = (at: Point) => {
    const text = data();
    if (!text) return;
    const { x, y } = options.toPage(at);
    openContextMenu(x, y, [
      { label: "Duplicate", icon: DUPLICATE_ICON, action: duplicate, hint: hint("textDuplicate") },
      { label: "Copy", icon: COPY_ICON, action: copy, hint: hint("textCopy") },
      {
        label: "Paste",
        icon: PASTE_ICON,
        disabled: !clipboard,
        action: paste,
        hint: hint("textPaste"),
      },
      { label: "Delete", icon: TRASH_ICON, action: remove, hint: hint("textDelete") },
      {
        label: "Flip horizontal",
        icon: FLIP_HORIZONTAL_ICON,
        action: () => flip("horizontal"),
        hint: hint("textFlipH"),
      },
      {
        label: "Flip vertical",
        icon: FLIP_VERTICAL_ICON,
        action: () => flip("vertical"),
        hint: hint("textFlipV"),
      },
    ]);
  };

  // ---- Pointer ----

  const pointerDown = (start: Point, startScreen: Point): TextDrag | null => {
    const handle = hit(startScreen);
    const current = data();

    if (handle && current) {
      const nothing = () => {};
      if (handle === "pencil") {
        return {
          move: nothing,
          done: () => {
            options.showSettings();
            focus();
          },
        };
      }
      // Opened once the click is completely over, or that click would close it again.
      if (handle === "menu") {
        return { move: nothing, done: () => window.setTimeout(() => openMenu(startScreen), 0) };
      }

      const original = { ...current };
      const { box } = layOutText(original);
      if (handle === "rotate") {
        const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const centre = toCanvasPoint(original, box, middle, false);
        const bearing = (p: Point) => (Math.atan2(p.y - centre.y, p.x - centre.x) * 180) / Math.PI;
        return {
          move: (now, _screen, snap) => {
            let angle = original.angle + bearing(now) - bearing(start);
            if (snap) angle = Math.round(angle / SNAP_ANGLE) * SNAP_ANGLE;
            // The box turns about its middle, so the anchor circles round it.
            const cos = Math.cos(radians(angle));
            const sin = Math.sin(radians(angle));
            set({
              ...data()!,
              angle,
              x: centre.x - (middle.x * cos - middle.y * sin),
              y: centre.y - (middle.x * sin + middle.y * cos),
            });
          },
          done: nothing,
        };
      }

      // Pulling down adds new lines to type on; pushing back up removes empty ones.
      const lineHeight = original.size * 1.2 + original.lineSpacing;
      const downward = (p: Point) =>
        -(p.x - start.x) * Math.sin(radians(original.angle)) +
        (p.y - start.y) * Math.cos(radians(original.angle));
      const trailing = /\n*$/.exec(original.content)![0].length;
      const words = original.content.slice(0, original.content.length - trailing);
      return {
        move: (now) => {
          const extra = Math.max(0, trailing + Math.round(downward(now) / Math.max(1, lineHeight)));
          input.value = words + "\n".repeat(extra);
          set({ ...data()!, content: input.value });
        },
        done: () => focus(input.value.length),
      };
    }

    const found = textAt(start);
    // Pressing away from the box being edited just lets go of it.
    if (!found) {
      if (editing) commit();
      else createAt(start);
      return null;
    }

    const already = editing?.layer === found;
    edit(found);
    const original = { ...found.text! };
    let moving = false;
    return {
      move: (now, screen) => {
        moving ||= distance(screen, startScreen) > DRAG_START;
        if (!moving) return;
        set({ ...data()!, x: original.x + now.x - start.x, y: original.y + now.y - start.y });
      },
      done: () => {
        if (moving && !already) return focus();
        if (!moving) focus(positionAt(data()!, start));
        else focus();
      },
    };
  };

  return {
    overlay,
    input,
    draw,
    commit,
    duplicate,
    copy,
    paste,
    remove,
    flip,
    pointerDown,
    editing: () => editing !== null,
    cursor: (screen: Point, canvas: Point) => {
      const handle = hit(screen);
      if (handle) return handle === "lines" ? "ns-resize" : "pointer";
      return textAt(canvas) ? "text" : "crosshair";
    },
    activate: () => {
      active = true;
      draw();
    },
    deactivate: () => {
      if (!active) return;
      commit();
      active = false;
      draw();
      getStack().selectPaintLayer();
    },
    /** Drops the box if undo or the layer panel took its layer away. */
    sync: () => {
      if (!editing) return;
      const stack = getStack();
      const box = editing;
      const gone = () => !stack.layers().includes(box.layer) || stack.active() !== box.layer;
      if (gone()) {
        // Picked another layer: finish with this one once the current change is done.
        queueMicrotask(() => {
          if (editing === box && gone()) commit();
        });
      }
      draw();
    },
    /** What the sidebar shows: the box in hand, or how the next one will look. */
    style: (): TextStyle => data() ?? settings.text,
    /** Restyles the box in hand, and remembers it for the next one. */
    restyle: (change: Partial<TextStyle>) => {
      Object.assign(settings.text, change);
      saveToolSettings(settings);
      const current = data();
      if (current) {
        const next = { ...current, ...change };
        // Changing alignment or direction moves the anchor; the box itself stays put.
        if (next.align !== current.align || next.vertical !== current.vertical) {
          const before = layOutText(current).box;
          const after = layOutText(next).box;
          const cos = Math.cos(radians(current.angle));
          const sin = Math.sin(radians(current.angle));
          const dx = before.x - after.x;
          const dy = before.y - after.y;
          next.x = current.x + dx * cos - dy * sin;
          next.y = current.y + dx * sin + dy * cos;
        }
        set(next);
      }
      onState();
    },
  };
}

export type TextTool = ReturnType<typeof createTextTool>;
