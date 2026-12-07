// Drawing assistants: Symmetry mirror, Straight Line Ruler, and Kaleidoscope.
import type { Rect, StrokePoint } from "./brushEngine";

export type AssistMode = "off" | "symmetry" | "ruler" | "kaleidoscope";

export interface Point {
  x: number;
  y: number;
}

export interface AssistTransform {
  /** Applies this symmetry/kaleidoscope transform to a layer/scratch context in canvas space. */
  apply: (context: CanvasRenderingContext2D) => void;
  /** Maps a dirty rectangle in primary stroke space into where it lands on canvas. */
  forwardRect: (rect: Rect) => Rect | null;
  /** Maps a dirty rectangle on canvas back into the primary stroke's canvas space. */
  inverseRect: (rect: Rect) => Rect | null;
}

const SVG = "http://www.w3.org/2000/svg";
const HIT_RADIUS = 18;
export const MIN_KALEIDOSCOPE_LINES = 1;
export const MAX_KALEIDOSCOPE_LINES = 16;

function svg<T extends SVGElement>(tag: string, className?: string): T {
  const element = document.createElementNS(SVG, tag) as T;
  if (className) element.setAttribute("class", className);
  return element;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function normalizeAssistAngle(degrees: number): number {
  const norm = 180 - ((((180 - degrees) % 360) + 360) % 360);
  return Object.is(norm, -0) ? 0 : Math.round(norm * 10) / 10;
}

export function createAssist(canvasWidth: number, canvasHeight: number) {
  let mode: AssistMode = "off";
  let pivot: Point = { x: canvasWidth / 2, y: canvasHeight / 2 };
  let angle = 0;
  let lines = 4;
  let placed = false;

  const overlay = svg<SVGSVGElement>("svg", "assist-overlay");
  overlay.toggleAttribute("hidden", true);
  const guidesGroup = svg<SVGGElement>("g");
  const pivotGroup = svg<SVGGElement>("g", "assist-pivot");

  const hitCircle = svg<SVGCircleElement>("circle", "assist-pivot-hit");
  hitCircle.setAttribute("r", String(HIT_RADIUS));
  const ringCircle = svg<SVGCircleElement>("circle", "assist-pivot-ring");
  ringCircle.setAttribute("r", "7");
  const dotCircle = svg<SVGCircleElement>("circle", "assist-pivot-dot");
  dotCircle.setAttribute("r", "2.2");
  const cross = svg<SVGPathElement>("path", "assist-pivot-cross");
  cross.setAttribute("d", "M-11 0h4M7 0h4M0 -11v4M0 7v4");
  pivotGroup.append(hitCircle, ringCircle, cross, dotCircle);
  overlay.append(guidesGroup, pivotGroup);

  let lastScreenPivot: Point | null = null;
  let lastToScreen: ((p: Point) => Point) | null = null;
  let lastStageSize = { width: 0, height: 0 };
  const listeners = new Set<() => void>();

  const notify = () => {
    redraw();
    listeners.forEach((fn) => fn());
  };

  /** Directions (in canvas coordinates) of every guide line passing through `pivot`. */
  const guideDirections = (): Point[] => {
    const rad = (angle * Math.PI) / 180;
    if (mode === "ruler") return [{ x: Math.cos(rad), y: Math.sin(rad) }];
    if (mode === "symmetry") return [{ x: Math.sin(rad), y: -Math.cos(rad) }];
    if (mode === "kaleidoscope") {
      const dirs: Point[] = [];
      for (let i = 0; i < lines; i++) {
        const theta = rad + (i * Math.PI) / lines;
        dirs.push({ x: Math.sin(theta), y: -Math.cos(theta) });
      }
      return dirs;
    }
    return [];
  };

  const redraw = () => {
    overlay.toggleAttribute("hidden", mode === "off");
    if (mode === "off" || !lastToScreen) {
      lastScreenPivot = null;
      return;
    }
    const { width: sw, height: sh } = lastStageSize;
    if (!sw || !sh) return;

    const sp = lastToScreen(pivot);
    lastScreenPivot = sp;
    pivotGroup.setAttribute("transform", `translate(${sp.x} ${sp.y})`);

    const reach = Math.hypot(canvasWidth, canvasHeight) + Math.max(sw, sh) * 2 + 500;
    const screenReach = Math.hypot(sw, sh) + 200;
    const dirs = guideDirections();

    const nodes: SVGElement[] = [];
    for (let i = 0; i < dirs.length; i++) {
      const dir = dirs[i];
      const p1 = lastToScreen({ x: pivot.x - dir.x * reach, y: pivot.y - dir.y * reach });
      const p2 = lastToScreen({ x: pivot.x + dir.x * reach, y: pivot.y + dir.y * reach });
      const vx = p2.x - p1.x;
      const vy = p2.y - p1.y;
      const vlen = Math.hypot(vx, vy) || 1;
      const ux = vx / vlen;
      const uy = vy / vlen;
      const x1 = sp.x - ux * screenReach;
      const y1 = sp.y - uy * screenReach;
      const x2 = sp.x + ux * screenReach;
      const y2 = sp.y + uy * screenReach;

      const back = svg<SVGLineElement>("line", "assist-line-back");
      back.setAttribute("x1", String(x1));
      back.setAttribute("y1", String(y1));
      back.setAttribute("x2", String(x2));
      back.setAttribute("y2", String(y2));

      const front = svg<SVGLineElement>(
        "line",
        mode === "symmetry" ? "assist-line is-symmetry" : "assist-line",
      );
      front.setAttribute("x1", String(x1));
      front.setAttribute("y1", String(y1));
      front.setAttribute("x2", String(x2));
      front.setAttribute("y2", String(y2));
      nodes.push(back, front);

      if (mode === "ruler") {
        // Subtle graduated tick marks perpendicular to the straight ruler rail.
        const nx = -uy;
        const ny = ux;
        const tickPath: string[] = [];
        for (let d = -240; d <= 240; d += 24) {
          if (Math.abs(d) < 16) continue;
          const len = d % 48 === 0 ? 6 : 3.5;
          const cx = sp.x + ux * d;
          const cy = sp.y + uy * d;
          tickPath.push(`M${cx} ${cy}l${nx * len} ${ny * len}`);
        }
        const ticksBack = svg<SVGPathElement>("path", "assist-line-back assist-ticks");
        ticksBack.setAttribute("d", tickPath.join(""));
        const ticks = svg<SVGPathElement>("path", "assist-line assist-ticks");
        ticks.setAttribute("d", tickPath.join(""));
        nodes.push(ticksBack, ticks);
      }
    }
    guidesGroup.replaceChildren(...nodes);
  };

  const makeMatrixTransform = (a: number, b: number, c: number, d: number): AssistTransform => {
    const px = pivot.x;
    const py = pivot.y;
    const rectFrom = (rect: Rect, inverse: boolean): Rect | null => {
      const m = inverse
        ? (x: number, y: number) => ({
            x: px + a * (x - px) + b * (y - py),
            y: py + c * (x - px) + d * (y - py),
          })
        : (x: number, y: number) => ({
            x: px + a * (x - px) + c * (y - py),
            y: py + b * (x - px) + d * (y - py),
          });
      const corners = [
        m(rect.x, rect.y),
        m(rect.x + rect.width, rect.y),
        m(rect.x, rect.y + rect.height),
        m(rect.x + rect.width, rect.y + rect.height),
      ];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const pt of corners) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
      const x = Math.max(0, Math.floor(minX) - 1);
      const y = Math.max(0, Math.floor(minY) - 1);
      const right = Math.min(canvasWidth, Math.ceil(maxX) + 1);
      const bottom = Math.min(canvasHeight, Math.ceil(maxY) + 1);
      return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
    };

    return {
      apply: (ctx) => {
        ctx.translate(px, py);
        ctx.transform(a, b, c, d, 0, 0);
        ctx.translate(-px, -py);
      },
      forwardRect: (rect) => rectFrom(rect, false),
      inverseRect: (rect) => rectFrom(rect, true),
    };
  };

  const identity: AssistTransform = makeMatrixTransform(1, 0, 0, 1);

  return {
    overlay,
    mode: () => mode,
    isOff: () => mode === "off",
    pivot: () => ({ ...pivot }),
    angle: () => angle,
    lines: () => lines,
    setMode: (next: AssistMode, centerOnScreen?: () => Point) => {
      const toggled = mode === next ? "off" : next;
      const turningOn = mode === "off" && toggled !== "off";
      mode = toggled;
      if (turningOn && !placed && centerOnScreen) {
        pivot = centerOnScreen();
        placed = true;
      }
      notify();
    },
    centerPivot: (point: Point) => {
      pivot = { x: point.x, y: point.y };
      placed = true;
      notify();
    },
    movePivot: (point: Point) => {
      pivot = {
        x: clamp(point.x, -canvasWidth, canvasWidth * 2),
        y: clamp(point.y, -canvasHeight, canvasHeight * 2),
      };
      placed = true;
      notify();
    },
    setAngle: (degrees: number) => {
      if (!Number.isFinite(degrees)) return;
      angle = normalizeAssistAngle(degrees);
      notify();
    },
    rotateBy: (delta: number) => {
      angle = normalizeAssistAngle(angle + delta);
      notify();
    },
    setLines: (count: number) => {
      if (!Number.isFinite(count)) return;
      lines = Math.round(clamp(count, MIN_KALEIDOSCOPE_LINES, MAX_KALEIDOSCOPE_LINES));
      notify();
    },
    /** Projects pointer points directly onto the Straight Ruler line when active. */
    constrain: (point: StrokePoint): StrokePoint => {
      if (mode !== "ruler") return point;
      const rad = (angle * Math.PI) / 180;
      const dx = Math.cos(rad);
      const dy = Math.sin(rad);
      const t = (point.x - pivot.x) * dx + (point.y - pivot.y) * dy;
      return { x: pivot.x + t * dx, y: pivot.y + t * dy, pressure: point.pressure };
    },
    /** All symmetry/kaleidoscope arms to stamp onto a layer during a stroke. */
    transforms: (): AssistTransform[] => {
      if (mode === "off" || mode === "ruler") return [identity];
      const rad = (angle * Math.PI) / 180;
      if (mode === "symmetry") {
        const c2 = Math.cos(2 * rad);
        const s2 = Math.sin(2 * rad);
        return [identity, makeMatrixTransform(-c2, -s2, -s2, c2)];
      }
      const list: AssistTransform[] = [];
      for (let j = 0; j < lines; j++) {
        const theta = (2 * Math.PI * j) / lines;
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        list.push(makeMatrixTransform(ct, st, -st, ct));

        const phi = rad + (Math.PI * j) / lines;
        const c2 = Math.cos(2 * phi);
        const s2 = Math.sin(2 * phi);
        list.push(makeMatrixTransform(-c2, -s2, -s2, c2));
      }
      return list;
    },
    hitPivot: (stagePoint: Point) => {
      if (mode === "off" || !lastScreenPivot) return false;
      return Math.hypot(stagePoint.x - lastScreenPivot.x, stagePoint.y - lastScreenPivot.y) <= HIT_RADIUS;
    },
    draw: (toScreen: (p: Point) => Point, stageWidth: number, stageHeight: number) => {
      lastToScreen = toScreen;
      lastStageSize = { width: stageWidth, height: stageHeight };
      redraw();
    },
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type Assist = ReturnType<typeof createAssist>;
