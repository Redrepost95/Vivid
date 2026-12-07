// The lasso tool and the dotted outline that shows what is selected.
import type { Selection, SelectionMode } from "./selection";
import type { Point } from "./warpRender";

const SVG = "http://www.w3.org/2000/svg";
/** Shorter drags than this, in canvas pixels, count as a click. */
const CLICK_SIZE = 3;

export interface LassoOptions {
  selection: Selection;
  mode: () => SelectionMode;
  /** Runs after the selection changes, with how to put it back or redo it. */
  onChange: (undo: () => void, redo: () => void) => void;
  /** Optional Collab callback reporting simplified selection polygon coordinates. */
  onOutline?: (points: number[]) => void;
}

function decimatePoints(points: Point[], maxVerts = 96): number[] {
  if (points.length === 0) return [];
  const step = Math.max(1, Math.ceil(points.length / maxVerts));
  const out: number[] = [];
  for (let i = 0; i < points.length; i += step) {
    out.push(points[i].x, points[i].y);
  }
  return out;
}

function pathToPoints(path: string, maxVerts = 110): number[] {
  if (!path) return [];
  const parts = path.split("Z").filter(Boolean);
  const out: number[] = [];
  const perPart = Math.max(8, Math.floor(maxVerts / Math.max(1, parts.length)));
  for (let p = 0; p < parts.length; p++) {
    const nums = parts[p].match(/-?\d+(?:\.\d+)?/g);
    if (!nums || nums.length < 6) continue;
    const totalVerts = Math.floor(nums.length / 2);
    const step = Math.max(1, Math.ceil(totalVerts / perPart));
    if (out.length > 0) out.push(Number.NaN, Number.NaN);
    for (let i = 0; i < totalVerts; i += step) {
      out.push(Number(nums[i * 2]), Number(nums[i * 2 + 1]));
    }
  }
  return out;
}

export function createLasso({ selection, mode, onChange, onOutline }: LassoOptions) {
  const overlay = document.createElementNS(SVG, "svg");
  overlay.classList.add("transform-overlay");
  /** Everything in here is in canvas pixels. */
  const group = document.createElementNS(SVG, "g");
  const path = (className: string) => {
    const element = document.createElementNS(SVG, "path");
    element.setAttribute("class", className);
    group.append(element);
    return element;
  };
  const ants = [path("ants-back"), path("ants")];
  const drawing = [path("ants-back"), path("ants")];
  overlay.append(group);

  let hidden = false;
  let lastEmitted = "";
  const emitSelectionOutline = () => {
    if (!onOutline) return;
    const outline = selection.outline();
    if (outline === lastEmitted) return;
    lastEmitted = outline;
    onOutline(outline ? pathToPoints(outline) : []);
  };
  const show = () => {
    const outline = hidden ? "" : selection.outline();
    for (const element of ants) element.setAttribute("d", outline);
    emitSelectionOutline();
  };

  /** Applies a change to the selection and reports it for undo. */
  const change = (apply: () => boolean) => {
    const before = selection.state();
    if (!apply()) return;
    const after = selection.state();
    if (!before && !after) return;
    show();
    onChange(
      () => {
        selection.restore(before);
        show();
      },
      () => {
        selection.restore(after);
        show();
      },
    );
  };

  const deselect = () =>
    change(() => {
      if (!selection.active()) return false;
      selection.restore(null);
      return true;
    });

  return {
    overlay,
    show,
    deselect,
    selectAll: () => change(() => selection.selectAll()),
    /** `matrix` maps canvas pixels to the screen. */
    setView: (matrix: string) => group.setAttribute("transform", matrix),
    /** Out of the way while something else is showing its own frame. */
    setHidden: (value: boolean) => {
      hidden = value;
      show();
    },
    /** Starts a loop. Shift adds and Alt subtracts, whatever the setting. */
    begin: (start: Point, keys: { shift: boolean; alt: boolean }) => {
      const chosen: SelectionMode = keys.shift ? "add" : keys.alt ? "subtract" : mode();
      const loop = [start];
      let reach = 0;
      let lastLiveSend = 0;
      const trace = () => {
        const d = `M${loop.map((p) => `${p.x} ${p.y}`).join("L")}`;
        for (const element of drawing) element.setAttribute("d", d);
      };
      return {
        move: (point: Point) => {
          loop.push(point);
          reach = Math.max(reach, Math.hypot(point.x - start.x, point.y - start.y));
          trace();
          if (onOutline && performance.now() - lastLiveSend > 50 && loop.length >= 3) {
            lastLiveSend = performance.now();
            onOutline(decimatePoints(loop));
          }
        },
        done: () => {
          for (const element of drawing) element.setAttribute("d", "");
          if (reach >= CLICK_SIZE && loop.length > 2) change(() => selection.apply(loop, chosen));
          // A plain click in "set" mode asks for nothing to be selected.
          else if (chosen === "set") deselect();
          lastEmitted = "";
          emitSelectionOutline();
        },
      };
    },
  };
}

export type Lasso = ReturnType<typeof createLasso>;
