// Shape Brush geometry & Canvas2D path rendering: turns Brush/Eraser drags into crisp geometric pieces.
import type { Rect } from "./brushEngine";

export type ShapeKind =
  | "default"
  | "square"
  | "rectangle"
  | "rounded-rect"
  | "circle"
  | "ellipse"
  | "triangle"
  | "diamond"
  | "polygon"
  | "star"
  | "heart"
  | "arrow"
  | "line";

export type ShapeFillMode = "fill" | "outline" | "both";

export interface ShapeSettings {
  kind: ShapeKind;
  fillMode: ShapeFillMode;
  fromCenter: boolean;
  lineWidth: number;
  outlineColor: string;
  cornerRadius: number;
  sides: number;
  starPoints: number;
  starInner: number;
}

export interface ShapeRenderOptions {
  kind: Exclude<ShapeKind, "default">;
  fillMode: ShapeFillMode;
  fromCenter: boolean;
  lineWidth: number;
  fillColor: string;
  outlineColor: string;
  cornerRadius: number;
  sides: number;
  starPoints: number;
  starInner: number;
  erasing?: boolean;
  shift?: boolean;
}

const sIcon = (inner: string): string =>
  `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${inner}</svg>`;

export const SHAPE_LIST: { kind: ShapeKind; label: string; icon: string }[] = [
  { kind: "default", label: "Brush (Default)", icon: sIcon(`<path d="M2.5 11.5c2-4 3.5-5.5 5-2s3 2 6-5" />`) },
  { kind: "square", label: "Square", icon: sIcon(`<rect x="3" y="3" width="10" height="10" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "rectangle", label: "Rectangle", icon: sIcon(`<rect x="2" y="4" width="12" height="8" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "rounded-rect", label: "Rounded", icon: sIcon(`<rect x="2.5" y="3.5" width="11" height="9" rx="2.5" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "circle", label: "Circle", icon: sIcon(`<circle cx="8" cy="8" r="5" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "ellipse", label: "Oval", icon: sIcon(`<ellipse cx="8" cy="8" rx="6" ry="4" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "triangle", label: "Triangle", icon: sIcon(`<path d="M8 2.5L13.5 13H2.5z" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "diamond", label: "Diamond", icon: sIcon(`<path d="M8 2L13.5 8 8 14 2.5 8z" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "polygon", label: "Polygon", icon: sIcon(`<path d="M8 2L13 5v6l-5 3-5-3V5z" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "star", label: "Star", icon: sIcon(`<path d="M8 2l1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3 4.3 13.3l.8-4.1L2 6.3l4.2-.5z" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "heart", label: "Heart", icon: sIcon(`<path d="M8 13.5S2.2 9.6 2.2 5.8A3 3 0 018 4.4a3 3 0 015.8 1.4C13.8 9.6 8 13.5 8 13.5z" fill="currentColor" fill-opacity="0.22" />`) },
  { kind: "arrow", label: "Arrow", icon: sIcon(`<path d="M2.5 12L13 3.5M8.5 3H13v4.5" />`) },
  { kind: "line", label: "Line", icon: sIcon(`<path d="M2.5 13L13.5 3" stroke-width="1.8" />`) },
];

export interface Pt {
  x: number;
  y: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function snapEndpoint(start: Pt, end: Pt): Pt {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return end;
  const step = Math.PI / 12; // 15-degree snap when Shift is held
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: start.x + Math.cos(angle) * len, y: start.y + Math.sin(angle) * len };
}

/** Normalized signed drag box `(x, y, w, h)` honoring 1:1 lock, fromCenter, and Shift snap. */
export function computeShapeBox(
  start: Pt,
  end: Pt,
  kind: Exclude<ShapeKind, "default">,
  fromCenter: boolean,
  shift = false,
): { x: number; y: number; w: number; h: number; x1: number; y1: number; x2: number; y2: number } {
  const isVector = kind === "line" || kind === "arrow";
  const actualEnd = isVector && shift ? snapEndpoint(start, end) : end;

  if (isVector) {
    const x1 = fromCenter ? start.x * 2 - actualEnd.x : start.x;
    const y1 = fromCenter ? start.y * 2 - actualEnd.y : start.y;
    const x2 = actualEnd.x;
    const y2 = actualEnd.y;
    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    return { x: left, y: top, w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), x1, y1, x2, y2 };
  }

  let dx = actualEnd.x - start.x;
  let dy = actualEnd.y - start.y;
  const lockedSquare =
    kind === "square" ||
    kind === "circle" ||
    (shift && (kind === "rectangle" || kind === "rounded-rect" || kind === "ellipse" || kind === "diamond" || kind === "polygon" || kind === "star" || kind === "heart" || kind === "triangle"));

  if (lockedSquare) {
    const mag = kind === "circle" && fromCenter ? Math.hypot(dx, dy) : Math.max(Math.abs(dx), Math.abs(dy));
    dx = (dx < 0 ? -1 : 1) * mag;
    dy = (dy < 0 ? -1 : 1) * mag;
  }

  let x0 = fromCenter ? start.x - dx : start.x;
  let y0 = fromCenter ? start.y - dy : start.y;
  const x1 = start.x + dx;
  const y1 = start.y + dy;
  const left = Math.min(x0, x1);
  const top = Math.min(y0, y1);
  const w = Math.abs(x1 - x0);
  const h = Math.abs(y1 - y0);
  return { x: left, y: top, w, h, x1: x0, y1: y0, x2: x1, y2: y1 };
}

/** Conservative dirty canvas bounds (covering fill, outline stroke, arrows, and subpixel AA). */
export function shapeDirtyBounds(
  start: Pt,
  end: Pt,
  options: Pick<ShapeRenderOptions, "kind" | "fromCenter" | "lineWidth" | "fillMode" | "shift">,
  canvasWidth: number,
  canvasHeight: number,
): Rect | null {
  const box = computeShapeBox(start, end, options.kind, options.fromCenter, options.shift);
  if (Math.max(box.w, box.h) < 1) return null;
  const padBase = Math.max(4, Math.ceil(options.lineWidth * 1.2) + 6);
  const extraHead = options.kind === "arrow" ? Math.max(18, Math.ceil(Math.hypot(box.w, box.h) * 0.25)) : 0;
  const pad = padBase + extraHead;
  const x = Math.max(0, Math.floor(box.x - pad));
  const y = Math.max(0, Math.floor(box.y - pad));
  const right = Math.min(canvasWidth, Math.ceil(box.x + box.w + pad));
  const bottom = Math.min(canvasHeight, Math.ceil(box.y + box.h + pad));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

function traceClosedPolygon(ctx: CanvasRenderingContext2D, points: Pt[]): void {
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
}

/** Traces and fills/strokes the selected geometric shape cleanly onto `context`. */
export function drawShape(
  context: CanvasRenderingContext2D,
  start: Pt,
  end: Pt,
  options: ShapeRenderOptions,
): boolean {
  const { kind, fillMode, fromCenter, lineWidth, fillColor, outlineColor, erasing, shift } = options;
  const box = computeShapeBox(start, end, kind, fromCenter, shift);
  if (kind === "line" || kind === "arrow") {
    if (Math.hypot(box.x2 - box.x1, box.y2 - box.y1) < 1.5) return false;
  } else if (box.w < 1.5 && box.h < 1.5) {
    return false;
  }

  context.save();
  context.lineCap = "round";
  context.lineJoin = kind === "rounded-rect" || kind === "circle" || kind === "ellipse" || kind === "heart" || kind === "line" ? "round" : "miter";
  context.miterLimit = 6;

  const paintFill = fillMode === "fill" || fillMode === "both";
  const paintStroke = fillMode === "outline" || fillMode === "both" || kind === "line";
  const primaryColor = fillColor;
  const strokeCol = fillMode === "both" && !erasing ? outlineColor : primaryColor;
  const strokeW = Math.max(1, lineWidth);

  if (kind === "line") {
    context.beginPath();
    context.moveTo(box.x1, box.y1);
    context.lineTo(box.x2, box.y2);
    context.strokeStyle = primaryColor;
    context.lineWidth = strokeW;
    context.stroke();
    context.restore();
    return true;
  }

  if (kind === "arrow") {
    const dx = box.x2 - box.x1;
    const dy = box.y2 - box.y1;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const shaftHalf = clamp(Math.max(strokeW * 0.45, len * 0.04), 2, Math.max(3, len * 0.14));
    const headLen = clamp(len * 0.34, shaftHalf * 2.6, Math.max(24, strokeW * 3.5));
    const headHalf = clamp(headLen * 0.72, shaftHalf * 1.9, len * 0.45);
    const neckX = box.x2 - ux * headLen;
    const neckY = box.y2 - uy * headLen;

    traceClosedPolygon(context, [
      { x: box.x1 + nx * shaftHalf, y: box.y1 + ny * shaftHalf },
      { x: neckX + nx * shaftHalf, y: neckY + ny * shaftHalf },
      { x: neckX + nx * headHalf, y: neckY + ny * headHalf },
      { x: box.x2, y: box.y2 },
      { x: neckX - nx * headHalf, y: neckY - ny * headHalf },
      { x: neckX - nx * shaftHalf, y: neckY - ny * shaftHalf },
      { x: box.x1 - nx * shaftHalf, y: box.y1 - ny * shaftHalf },
    ]);
    if (paintFill) {
      context.fillStyle = primaryColor;
      context.fill();
    }
    if (paintStroke) {
      context.strokeStyle = strokeCol;
      context.lineWidth = Math.max(1, strokeW * 0.65);
      context.stroke();
    }
    context.restore();
    return true;
  }

  const { x, y, w, h } = box;
  const cx = x + w / 2;
  const cy = y + h / 2;

  if (kind === "square" || kind === "rectangle") {
    context.beginPath();
    context.rect(x, y, w, h);
  } else if (kind === "rounded-rect") {
    const maxR = Math.min(w, h) * 0.5;
    const rad = clamp((options.cornerRadius / 100) * Math.min(w, h), 0, maxR);
    context.beginPath();
    context.roundRect(x, y, w, h, rad);
  } else if (kind === "circle" || kind === "ellipse") {
    context.beginPath();
    context.ellipse(cx, cy, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
  } else if (kind === "triangle") {
    const pointingUp = box.y2 >= box.y1;
    const apexY = pointingUp ? y : y + h;
    const baseY = pointingUp ? y + h : y;
    traceClosedPolygon(context, [
      { x: cx, y: apexY },
      { x: x + w, y: baseY },
      { x: x, y: baseY },
    ]);
  } else if (kind === "diamond") {
    traceClosedPolygon(context, [
      { x: cx, y },
      { x: x + w, y: cy },
      { x: cx, y: y + h },
      { x, y: cy },
    ]);
  } else if (kind === "polygon") {
    const sides = clamp(Math.round(options.sides), 3, 12);
    const pts: Pt[] = [];
    for (let i = 0; i < sides; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / sides;
      pts.push({ x: cx + Math.cos(a) * (w / 2), y: cy + Math.sin(a) * (h / 2) });
    }
    traceClosedPolygon(context, pts);
  } else if (kind === "star") {
    const count = clamp(Math.round(options.starPoints), 4, 12);
    const inner = clamp(options.starInner / 100, 0.15, 0.85);
    const pts: Pt[] = [];
    for (let i = 0; i < count * 2; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / count;
      const rScale = i % 2 === 0 ? 1 : inner;
      pts.push({ x: cx + Math.cos(a) * (w / 2) * rScale, y: cy + Math.sin(a) * (h / 2) * rScale });
    }
    traceClosedPolygon(context, pts);
  } else if (kind === "heart") {
    const topY = y + h * 0.32;
    const bottomY = y + h;
    context.beginPath();
    context.moveTo(cx, bottomY);
    context.bezierCurveTo(x - w * 0.05, y + h * 0.72, x, y + h * 0.48, x, topY);
    context.bezierCurveTo(x, y, cx, y, cx, y + h * 0.25);
    context.bezierCurveTo(cx, y, x + w, y, x + w, topY);
    context.bezierCurveTo(x + w, y + h * 0.48, x + w * 1.05, y + h * 0.72, cx, bottomY);
    context.closePath();
  }

  if (paintFill) {
    context.fillStyle = primaryColor;
    context.fill();
  }
  if (paintStroke) {
    context.strokeStyle = strokeCol;
    context.lineWidth = strokeW;
    context.stroke();
  }
  context.restore();
  return true;
}
