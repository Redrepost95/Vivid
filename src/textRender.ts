// How a text box is laid out and drawn, and where its caret and clicks fall.
// "Local" coordinates start at the box's anchor, before rotating and flipping.
import type { Point } from "./warpRender";

export type TextAlign = "left" | "center" | "right";

/** Everything about how text looks, apart from what it says and where it is. */
export interface TextStyle {
  font: string;
  size: number;
  colour: string;
  strokeColour: string;
  /** 0 for no outline. */
  strokeWidth: number;
  /** In vertical text these mean top, middle and bottom. */
  align: TextAlign;
  vertical: boolean;
  padX: number;
  padY: number;
  charSpacing: number;
  lineSpacing: number;
}

export interface TextData extends TextStyle {
  content: string;
  /**
   * The point that stays put as text is typed: along the top edge, at the left, middle
   * or right to match the alignment. Vertical text uses the top right.
   */
  x: number;
  y: number;
  /** Degrees clockwise, about the anchor. */
  angle: number;
  flipX: boolean;
  flipY: boolean;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Glyph {
  text: string;
  x: number;
  y: number;
}

export interface Layout {
  box: Box;
  /** What to draw: whole lines when horizontal, single characters when vertical. */
  glyphs: Glyph[];
  /** The caret for each position in the content, as a line from top to bottom of it. */
  carets: { from: Point; to: Point }[];
}

export const fontSpec = ({ font, size }: TextStyle) => `${size}px "${font}", sans-serif`;

let measurer: CanvasRenderingContext2D | null = null;

function measuring(data: TextData): CanvasRenderingContext2D {
  measurer ??= document.createElement("canvas").getContext("2d")!;
  measurer.font = fontSpec(data);
  measurer.letterSpacing = `${data.charSpacing}px`;
  return measurer;
}

const SHARE = { left: 0, center: 0.5, right: 1 };

export function layOutText(data: TextData): Layout {
  const { size, vertical, padX, padY, charSpacing, lineSpacing, align } = data;
  const context = measuring(data);
  const lines = data.content.split("\n").map((line) => Array.from(line));
  const glyphs: Glyph[] = [];
  const carets: Layout["carets"] = [];
  /** An empty box still needs somewhere to put the caret. */
  const least = size * 0.5;
  const share = SHARE[align];
  /** Distance between one line (or column) and the next. */
  const step = size * 1.2 + lineSpacing;

  if (vertical) {
    const advance = size + charSpacing;
    const lengths = lines.map((line) => Math.max(0, line.length * advance - charSpacing));
    const content = Math.max(least, ...lengths);
    const width = (lines.length - 1) * step + size * 1.2 + padX * 2;
    const box = { x: -width, y: 0, width, height: content + padY * 2 };
    lines.forEach((line, column) => {
      // Columns run from right to left.
      const middle = -padX - size * 0.6 - column * step;
      const top = padY + (content - lengths[column]) * share;
      line.forEach((text, i) => glyphs.push({ text, x: middle, y: top + i * advance + size / 2 }));
      let position = 0;
      for (let i = 0; i <= line.length; i++) {
        const y = top + position * advance;
        const caret = { from: { x: middle - size / 2, y }, to: { x: middle + size / 2, y } };
        // Characters made of two code units take two places in a textbox's counting.
        for (let unit = 0; unit < (line[i]?.length ?? 1); unit++) carets.push(caret);
        position++;
      }
    });
    return { box, glyphs, carets };
  }

  const widthOf = (line: string[]) =>
    line.length ? context.measureText(line.join("")).width - charSpacing : 0;
  const widths = lines.map(widthOf);
  const content = Math.max(least, ...widths);
  const width = content + padX * 2;
  const height = (lines.length - 1) * step + size * 1.2 + padY * 2;
  const box = { x: -width * share, y: 0, width, height };
  lines.forEach((line, row) => {
    const left = box.x + padX + (content - widths[row]) * share;
    const middle = padY + size * 0.6 + row * step;
    glyphs.push({ text: line.join(""), x: left, y: middle });
    for (let i = 0; i <= line.length; i++) {
      const x = left + (i ? context.measureText(line.slice(0, i).join("")).width : 0);
      const caret = { from: { x, y: middle - size * 0.6 }, to: { x, y: middle + size * 0.6 } };
      for (let unit = 0; unit < (line[i]?.length ?? 1); unit++) carets.push(caret);
    }
  });
  return { box, glyphs, carets };
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** From local coordinates to canvas pixels, including any flip about the box's middle. */
export function toCanvasPoint(data: TextData, box: Box, local: Point, flip = true): Point {
  let { x, y } = local;
  if (flip && data.flipX) x = box.x * 2 + box.width - x;
  if (flip && data.flipY) y = box.y * 2 + box.height - y;
  const cos = Math.cos(radians(data.angle));
  const sin = Math.sin(radians(data.angle));
  return { x: data.x + x * cos - y * sin, y: data.y + x * sin + y * cos };
}

/** The reverse of `toCanvasPoint`. */
export function toLocalPoint(data: TextData, box: Box, point: Point): Point {
  const cos = Math.cos(radians(data.angle));
  const sin = Math.sin(radians(data.angle));
  const dx = point.x - data.x;
  const dy = point.y - data.y;
  let x = dx * cos + dy * sin;
  let y = dy * cos - dx * sin;
  if (data.flipX) x = box.x * 2 + box.width - x;
  if (data.flipY) y = box.y * 2 + box.height - y;
  return { x, y };
}

export const boxCorners = (data: TextData, box: Box): Point[] =>
  [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height },
    { x: box.x, y: box.y + box.height },
  ].map((corner) => toCanvasPoint(data, box, corner, false));

/** The content position nearest to a canvas point. */
export function positionAt(data: TextData, point: Point): number {
  const { box, carets } = layOutText(data);
  const local = toLocalPoint(data, box, point);
  let best = 0;
  let nearest = Infinity;
  carets.forEach(({ from, to }, i) => {
    // Being on the right line matters far more than the distance along it.
    const along = data.vertical ? local.y - from.y : local.x - from.x;
    const across = data.vertical ? local.x - (from.x + to.x) / 2 : local.y - (from.y + to.y) / 2;
    const distance = Math.abs(along) + Math.abs(across) * 100;
    if (distance < nearest) {
      nearest = distance;
      best = i;
    }
  });
  return best;
}

export function drawText(context: CanvasRenderingContext2D, data: TextData): void {
  const { box, glyphs } = layOutText(data);
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  context.save();
  context.translate(data.x, data.y);
  context.rotate(radians(data.angle));
  context.translate(centre.x, centre.y);
  context.scale(data.flipX ? -1 : 1, data.flipY ? -1 : 1);
  context.translate(-centre.x, -centre.y);

  context.font = fontSpec(data);
  context.letterSpacing = data.vertical ? "0px" : `${data.charSpacing}px`;
  context.textBaseline = "middle";
  context.textAlign = data.vertical ? "center" : "left";
  context.lineJoin = "round";
  // The whole outline goes down first, so it never covers a neighbouring letter.
  if (data.strokeWidth > 0) {
    context.strokeStyle = data.strokeColour;
    context.lineWidth = data.strokeWidth * 2;
    for (const { text, x, y } of glyphs) context.strokeText(text, x, y);
  }
  context.fillStyle = data.colour;
  for (const { text, x, y } of glyphs) context.fillText(text, x, y);
  context.restore();
}
