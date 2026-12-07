// The transform tool: handles over the canvas, a live preview, then Confirm or Cancel.
import type { Layer, LayerStack } from "./layerStack";
import type { Selection, SelectionState } from "./selection";
import type { ToolSettings } from "./toolSettings";
import {
  add,
  centreOf,
  evenMesh,
  frameCorners,
  inside,
  meshGrid,
  placedCorners,
  quadGrid,
  rotatePoint,
  subtract,
  times,
  type Placement,
} from "./transformShapes";
import { renderWarp, type Frame, type Grid, type Point } from "./warpRender";

/** How close, in screen pixels, a press has to be to grab a handle. */
const GRAB = 10;
const ROTATE_STALK = 32;
/** Previews are drawn at no more than about this many pixels, to stay quick. */
const PREVIEW_PIXELS = 500_000;
const SNAP_ANGLE = 15;
const SVG = "http://www.w3.org/2000/svg";

interface Session {
  frame: Frame;
  /** The layers being transformed and their pixels beforehand. */
  targets: {
    layer: Layer;
    before: ImageData;
    /** The pixels that move: everything, or just what was selected. */
    moving: ImageData;
    /** With a selection, what stays behind. */
    rest: HTMLCanvasElement | null;
  }[];
  /** The selection beforehand, which moves along with its contents. */
  selected: SelectionState;
  /** What the session was built from, to notice when it is out of date. */
  key: string;
  placement: Placement;
  quad: Point[];
  mesh: Point[][];
}

export interface TransformOptions {
  getStack: () => LayerStack;
  selection: Selection;
  settings: ToolSettings;
  /** From canvas pixels to screen pixels on the stage. */
  toScreen: (point: Point) => Point;
  /** Runs when there is something new to confirm or no longer is. */
  onState: () => void;
}

/** A drag in progress: given where the pointer is now, on the canvas and the screen. */
export type TransformDrag = (canvas: Point, screen: Point, snap: boolean) => void;

const middle = (a: Point, b: Point) => times(add(a, b), 0.5);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The smallest rectangle holding everything painted, or the whole canvas if blank. */
function paintedFrame(images: ImageData[], width: number, height: number): Frame {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (const { data } of images) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { x: 0, y: 0, width, height };
  // A little room around the edge keeps it smooth when turned.
  return { x: minX - 2, y: minY - 2, width: maxX - minX + 5, height: maxY - minY + 5 };
}

/** The selection's mask as a picture, so it can be warped like one. */
function maskImage(alpha: Uint8Array, width: number, height: number): ImageData {
  const image = new ImageData(width, height);
  for (let i = 0; i < alpha.length; i++) image.data[i * 4 + 3] = alpha[i];
  return image;
}

/** Splits pixels into the selected share and the rest. */
function split(before: ImageData, alpha: Uint8Array) {
  const { width, height } = before;
  const moving = new ImageData(new Uint8ClampedArray(before.data), width, height);
  const stays = new ImageData(new Uint8ClampedArray(before.data), width, height);
  for (let i = 0; i < alpha.length; i++) {
    const a = before.data[i * 4 + 3];
    moving.data[i * 4 + 3] = Math.round((a * alpha[i]) / 255);
    stays.data[i * 4 + 3] = Math.round((a * (255 - alpha[i])) / 255);
  }
  const rest = document.createElement("canvas");
  rest.width = width;
  rest.height = height;
  rest.getContext("2d")!.putImageData(stays, 0, 0);
  return { moving, rest };
}

export function createTransform(options: TransformOptions) {
  const { getStack, selection, settings, toScreen, onState } = options;
  const overlay = document.createElementNS(SVG, "svg");
  overlay.classList.add("transform-overlay");

  let session: Session | null = null;
  let active = false;
  /** Changed but not yet confirmed. */
  let pending = false;
  let queued = 0;
  /** Whether copies are being made. Off again for each new transform. */
  let repeating = false;
  /** Whether a handle or number has been changed, as opposed to only repeating. */
  let moved = false;

  const copies = () => {
    const { repeatX, repeatY } = settings.transform;
    return repeating ? { x: repeatX, y: repeatY } : { x: 1, y: 1 };
  };

  /** The area the handles start around: room for every copy, centred on the original. */
  const spread = ({ frame }: Session): Frame => {
    const { x, y } = copies();
    return {
      x: frame.x - (frame.width * (x - 1)) / 2,
      y: frame.y - (frame.height * (y - 1)) / 2,
      width: frame.width * x,
      height: frame.height * y,
    };
  };

  const key = () => {
    const stack = getStack();
    const { target, aroundObject } = settings.transform;
    const layers = target === "canvas" ? stack.layers() : [stack.active()!];
    return [
      target,
      aroundObject,
      selection.version(),
      ...layers.map((layer) => `${layer.id}:${layer.version}`),
    ].join();
  };

  /** Lays the perspective corners and mesh points evenly over the area. */
  const layOut = (current: Session) => {
    const { divisionX, divisionY } = settings.transform;
    current.quad = frameCorners(spread(current));
    current.mesh = evenMesh(spread(current), divisionX, divisionY);
  };

  /** Puts the shapes back to leaving everything where it is. */
  const resetShapes = (current: Session) => {
    current.placement = { x: 0, y: 0, scale: 1, angle: 0 };
    layOut(current);
  };

  const begin = () => {
    session = null;
    repeating = moved = false;
    const stack = getStack();
    const current = stack.ready() ? stack.active() : undefined;
    const { target, aroundObject } = settings.transform;
    if (!current || (target === "layer" && !current.visible)) return;
    const { width, height } = stack;
    const layers = target === "canvas" ? stack.layers() : [current];
    const selected = selection.state();
    const targets = layers.map((layer) => {
      const before = layer.context.getImageData(0, 0, width, height);
      const parts = selected ? split(before, selected) : { moving: before, rest: null };
      return { layer, before, ...parts };
    });
    // With a selection the frame goes round it; otherwise round what is painted.
    const outlines = selected
      ? [maskImage(selected, width, height)]
      : targets.map(({ before }) => before);
    const frame =
      selected || aroundObject
        ? paintedFrame(outlines, width, height)
        : { x: 0, y: 0, width, height };
    session = {
      frame,
      targets,
      selected,
      key: key(),
      placement: { x: 0, y: 0, scale: 1, angle: 0 },
      quad: [],
      mesh: [],
    };
    resetShapes(session);
  };

  const shape = (current: Session): Grid => {
    const { mode, smoothness } = settings.transform;
    if (mode === "mesh") return meshGrid(current.mesh, smoothness / 100);
    return quadGrid(
      mode === "scale" ? placedCorners(spread(current), current.placement) : current.quad,
    );
  };

  /** Redraws the target layers through the current shape. `full` is the real thing. */
  const apply = (full: boolean) => {
    if (!session) return;
    const { width, height } = getStack();
    const { interpolation } = settings.transform;
    const scale = full ? 1 : Math.min(1, Math.sqrt(PREVIEW_PIXELS / (width * height)));
    const grid = shape(session);
    // The slower filters wait for Confirm; the preview only keeps hard pixels hard.
    const filter = full ? interpolation : interpolation === "nearest" ? "nearest" : "bilinear";

    for (const { layer, moving, rest } of session.targets) {
      const { context } = layer;
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      const result = context.createImageData(w, h);
      renderWarp(moving, session.frame, grid, result, scale, filter, copies());
      if (full && !rest) {
        context.putImageData(result, 0, 0);
        continue;
      }
      const warped = document.createElement("canvas");
      warped.width = w;
      warped.height = h;
      warped.getContext("2d")!.putImageData(result, 0, 0);
      context.clearRect(0, 0, width, height);
      if (rest) context.drawImage(rest, 0, 0);
      context.imageSmoothingEnabled = interpolation !== "nearest";
      context.drawImage(warped, 0, 0, width, height);
      context.imageSmoothingEnabled = true;
    }
  };

  const restore = () => {
    for (const { layer, before } of session?.targets ?? []) layer.context.putImageData(before, 0, 0);
  };

  const preview = () => {
    // Many pointer moves arrive between frames. One redraw is queued at a time, and it
    // uses wherever things have got to, so the picture keeps up during a long drag.
    queued ||= window.setTimeout(() => {
      queued = 0;
      apply(false);
    }, 16);
  };

  /** Call after any change to the shape. */
  const changed = () => {
    if (!pending) {
      getStack().save(); // so nothing half-done can end up saved
      pending = true;
    }
    preview();
    draw();
    onState();
  };

  const settle = () => {
    window.clearTimeout(queued);
    queued = 0;
    pending = false;
  };

  const cancel = () => {
    if (!pending) return;
    settle();
    restore();
    repeating = moved = false;
    if (session) resetShapes(session);
    draw();
    onState();
  };

  /** Call after turning repeat on or off, or changing how many copies there are. */
  const repeatChanged = () => {
    if (!session) return;
    layOut(session);
    if (repeating || moved) changed();
    else if (pending) cancel();
    else {
      draw();
      onState();
    }
  };

  const confirm = () => {
    if (!pending || !session) return;
    settle();
    apply(true);
    const { width, height } = getStack();
    const done = session.targets.map(({ layer, before }) => ({
      layer,
      before,
      after: layer.context.getImageData(0, 0, width, height),
      text: layer.text,
    }));
    // A transformed text layer becomes ordinary paint; undo gives the words back.
    for (const { layer } of done) layer.text = undefined;
    // The selection goes where its contents went.
    const selectedBefore = session.selected;
    let selectedAfter: SelectionState = null;
    if (selectedBefore) {
      const warped = new ImageData(width, height);
      const source = maskImage(selectedBefore, width, height);
      renderWarp(source, session.frame, shape(session), warped, 1, "bilinear", copies());
      selectedAfter = new Uint8Array(width * height);
      for (let i = 0; i < selectedAfter.length; i++) selectedAfter[i] = warped.data[i * 4 + 3];
      if (!selectedAfter.some((value) => value > 0)) selectedAfter = null;
      selection.restore(selectedAfter);
    }
    const put = (side: "before" | "after") => () => {
      for (const change of done) {
        change.layer.context.putImageData(change[side], 0, 0);
        change.layer.text = side === "before" ? change.text : undefined;
      }
      if (selectedBefore) {
        selection.restore(side === "before" ? selectedBefore : selectedAfter);
      }
    };
    session = null;
    getStack().painted(
      done.map(({ layer }) => layer),
      { undo: put("before"), redo: put("after"), bytes: done.length * width * height * 8 },
    );
    sync();
    onState();
  };

  // ---- Handles ----

  /** The handles in screen pixels, for the current mode. */
  const handles = (current: Session) => {
    const { mode } = settings.transform;
    if (mode === "mesh") {
      const points = current.mesh.map((row) => row.map(toScreen));
      const bottom = points[points.length - 1];
      const lowest = middle(bottom[0], bottom[bottom.length - 1]);
      return { points, move: { x: lowest.x, y: lowest.y + ROTATE_STALK } };
    }
    const corners = (
      mode === "scale" ? placedCorners(spread(current), current.placement) : current.quad
    ).map(toScreen);
    const edges = corners.map((corner, i) => middle(corner, corners[(i + 1) % 4]));
    // The rotate handle stands out from the middle of the top edge.
    const centre = middle(corners[0], corners[2]);
    const out = subtract(edges[0], centre);
    const length = Math.hypot(out.x, out.y) || 1;
    const rotate = add(edges[0], times(out, ROTATE_STALK / length));
    return { corners, edges, rotate };
  };

  const element = (name: string, attributes: Record<string, string | number>) => {
    const node = document.createElementNS(SVG, name);
    for (const [attribute, value] of Object.entries(attributes)) {
      node.setAttribute(attribute, String(value));
    }
    overlay.append(node);
    return node;
  };
  const line = (points: Point[], closed = false) => {
    const d = `M${points.map((p) => `${p.x} ${p.y}`).join("L")}${closed ? "Z" : ""}`;
    element("path", { d, class: "transform-line-back" });
    element("path", { d, class: "transform-line" });
  };
  const dot = (p: Point, name = "transform-dot") =>
    element("circle", { cx: p.x, cy: p.y, r: name === "transform-knob" ? 9 : 5, class: name });

  function draw(): void {
    overlay.replaceChildren();
    if (!active || !session) return;
    const { mode } = settings.transform;
    const shapes = handles(session);
    if (shapes.points) {
      for (const row of shapes.points) line(row);
      for (let i = 0; i < shapes.points[0].length; i++) line(shapes.points.map((row) => row[i]));
      shapes.points.flat().forEach((p) => dot(p));
      dot(shapes.move!, "transform-knob");
      const { x, y } = shapes.move!;
      element("path", { d: `M${x - 5} ${y}h10M${x} ${y - 5}v10`, class: "transform-glyph" });
      return;
    }
    const { corners, edges, rotate } = shapes;
    line(corners!, true);
    corners!.forEach((p) => dot(p));
    if (mode === "perspective") {
      edges!.forEach((p) => dot(p));
    } else {
      line([edges![0], rotate!]);
      dot(rotate!, "transform-knob");
      const { x, y } = rotate!;
      element("path", { d: `M${x + 4} ${y - 2}a4.5 4.5 0 1 0 0 4M${x + 5} ${y - 6}v4h-4`, class: "transform-glyph" });
    }
  }

  /** What a press at a screen point would take hold of. */
  const hit = (current: Session, screen: Point) => {
    const { mode } = settings.transform;
    const shapes = handles(current);
    const near = (p: Point) => distance(p, screen) <= GRAB;
    if (shapes.points) {
      if (near(shapes.move!)) return { kind: "move" as const };
      for (let j = 0; j < shapes.points.length; j++) {
        const i = shapes.points[j].findIndex(near);
        if (i >= 0) return { kind: "vertex" as const, i, j };
      }
      const rows = shapes.points;
      const outline = [
        ...rows[0],
        ...rows.map((row) => row[row.length - 1]),
        ...[...rows[rows.length - 1]].reverse(),
        ...rows.map((row) => row[0]).reverse(),
      ];
      return inside(screen, outline) ? { kind: "move" as const } : null;
    }
    const { corners, edges, rotate } = shapes;
    if (mode === "scale" && near(rotate!)) return { kind: "rotate" as const };
    const corner = corners!.findIndex(near);
    if (corner >= 0) return { kind: "corner" as const, i: corner };
    if (mode === "perspective") {
      const edge = edges!.findIndex(near);
      if (edge >= 0) return { kind: "edge" as const, i: edge };
    }
    return inside(screen, corners!) ? { kind: "move" as const } : null;
  };

  const pointerDown = (start: Point, screen: Point): TransformDrag | null => {
    if (!session) return null;
    const current = session;
    const target = hit(current, screen);
    if (!target) return null;
    const { mode, perspective } = settings.transform;
    const placement = { ...current.placement };
    const quad = current.quad.map((p) => ({ ...p }));
    const mesh = current.mesh.map((row) => row.map((p) => ({ ...p })));
    const pivot = add(centreOf(current.frame), placement);
    const bearing = (p: Point) => (Math.atan2(p.y - pivot.y, p.x - pivot.x) * 180) / Math.PI;

    // Everything is measured from where the drag began, so nothing drifts.
    return (now, _screen, snap) => {
      const delta = subtract(now, start);
      moved = true;
      if (target.kind === "vertex") {
        current.mesh[target.j][target.i] = add(mesh[target.j][target.i], delta);
      } else if (target.kind === "move") {
        if (mode === "scale") {
          current.placement = { ...placement, x: placement.x + delta.x, y: placement.y + delta.y };
        } else if (mode === "perspective") {
          current.quad = quad.map((p) => add(p, delta));
        } else {
          current.mesh = mesh.map((row) => row.map((p) => add(p, delta)));
        }
      } else if (target.kind === "rotate") {
        let angle = placement.angle + bearing(now) - bearing(start);
        if (snap) angle = Math.round(angle / SNAP_ANGLE) * SNAP_ANGLE;
        current.placement = { ...placement, angle: ((((angle + 180) % 360) + 360) % 360) - 180 };
      } else if (mode === "scale") {
        const ratio = distance(now, pivot) / (distance(start, pivot) || 1);
        current.placement = { ...placement, scale: Math.max(0.01, placement.scale * ratio) };
      } else if (target.kind === "edge") {
        const a = target.i;
        const b = (target.i + 1) % 4;
        let shift = delta;
        if (!perspective) {
          // Stretch only: keep the part of the movement square to the edge.
          const along = subtract(quad[b], quad[a]);
          const normal = rotatePoint(times(along, 1 / (Math.hypot(along.x, along.y) || 1)), 90);
          shift = times(normal, delta.x * normal.x + delta.y * normal.y);
        }
        current.quad = quad.map((p, i) => (i === a || i === b ? add(p, shift) : p));
      } else if (target.kind === "corner") {
        const i = target.i;
        if (perspective) {
          current.quad = quad.map((p, n) => (n === i ? add(p, delta) : p));
          return changed();
        }
        // Resize from the opposite corner, keeping the sides pointing the same ways.
        const fixed = (i + 2) % 4;
        const next = (i + 1) % 4;
        const previous = (i + 3) % 4;
        const u = subtract(quad[next], quad[fixed]);
        const v = subtract(quad[previous], quad[fixed]);
        const d = subtract(add(quad[i], delta), quad[fixed]);
        const det = u.x * v.y - u.y * v.x;
        if (Math.abs(det) < 1e-6) return;
        const alongU = times(u, (d.x * v.y - d.y * v.x) / det);
        const alongV = times(v, (u.x * d.y - u.y * d.x) / det);
        const result = [...quad];
        result[next] = add(quad[fixed], alongU);
        result[previous] = add(quad[fixed], alongV);
        result[i] = add(result[next], alongV);
        current.quad = result;
      }
      changed();
    };
  };

  /** Rebuilds for the current layer and settings, unless there are unconfirmed changes. */
  function sync(): void {
    if (!active || pending) return;
    const stack = getStack();
    if (!stack.ready() || !stack.active()) return;
    if (!session || session.key !== key()) begin();
    draw();
  }

  return {
    overlay,
    pending: () => pending,
    activate: () => {
      if (active) return;
      active = true;
      sync();
      onState();
    },
    deactivate: () => {
      if (!active) return;
      cancel();
      active = false;
      session = null;
      draw();
    },
    sync,
    draw,
    confirm,
    cancel,
    pointerDown,
    cursor: (screen: Point) => {
      const target = session && hit(session, screen);
      if (!target) return "default";
      return target.kind === "move" ? "move" : "pointer";
    },
    /** The move, size and angle used by the Scale mode's number controls. */
    placement: (): Placement => session?.placement ?? { x: 0, y: 0, scale: 1, angle: 0 },
    place: (values: Partial<Placement>) => {
      if (!session) return;
      session.placement = { ...session.placement, ...values };
      moved = true;
      changed();
    },
    repeating: () => repeating,
    /**
     * Repeating lays the shapes out afresh. In Scale mode nothing is lost by that, but
     * bent corners or mesh points would be, so there it has to be chosen first.
     */
    canRepeat: () => session !== null && (settings.transform.mode === "scale" || !moved),
    setRepeating: (on: boolean) => {
      repeating = on;
      repeatChanged();
    },
    setCopies: (x: number, y: number) => {
      settings.transform.repeatX = x;
      settings.transform.repeatY = y;
      repeatChanged();
    },
    /** Call after changing a setting that affects the result. */
    update: (rebuild: boolean) => {
      if (rebuild) {
        // A new mode, target or frame starts over; these are locked while pending.
        session = null;
        sync();
      } else if (pending) {
        preview();
        draw();
      } else {
        draw();
      }
      onState();
    },
  };
}

export type Transform = ReturnType<typeof createTransform>;
