// Turns pointer positions into paint. A stroke is drawn at full strength onto its own
// layer, so crossing itself doesn't darken; opacity is applied when it is merged down.
//
// There are three ways of painting: a line of varying width, a flat nib, and a tip
// stamped over and over along the path. Soft edges, glows, shadows, hollow middles,
// patterns and paper grain are added on top.
import type { Brush, Taper } from "./brushTypes";
import { createCanvas, disc, grainTile, patternTile, seeded, tipShape } from "./tips";

export interface StrokePoint {
  x: number;
  y: number;
  /** 0 to 1. Always 1 unless a pen is being used. */
  pressure: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Stroke {
  add: (point: StrokePoint) => void;
  /** Call once the pointer is let go: shapes the far end of the stroke. */
  finish: () => void;
  /** The part of the canvas painted so far, or null if all of it was off the canvas. */
  bounds: () => Rect | null;
  /** The part painted since this was last asked. */
  takeDirty: () => Rect | null;
  /** The stroke as it should look, with all its effects, ready within `area`. */
  developed: (area: Rect) => HTMLCanvasElement;
  /** For strokes that join up: the middle, to be cleared from the layer. */
  hollow: () => HTMLCanvasElement | null;
}

export interface StrokeOptions {
  brush: Brush;
  /** "#rrggbb" */
  colour: string;
  size: number;
  /** What is beneath the stroke, for brushes that mix with it. */
  under?: CanvasRenderingContext2D | null;
  /** Fixes the randomness, so that two strokes can be made to match. */
  seed?: number;
}

/** How many differently coloured copies of a tip a stroke keeps to hand. */
const MAX_INKS = 24;

// Spare canvases shared by whichever stroke needs them: one to put the effects together
// on (0), one for a stroke's middle (1). Kept per size, so previews don't disturb the
// drawing's own.
const spares = new Map<string, CanvasRenderingContext2D>();

function spare(n: number, width: number, height: number): CanvasRenderingContext2D {
  const key = `${n} ${width}x${height}`;
  let found = spares.get(key);
  if (!found) {
    // Only a drawing's worth and a preview's worth are worth holding on to.
    if (spares.size >= 4) spares.clear();
    spares.set(key, (found = createCanvas(width, height)));
  }
  return found;
}

type RGB = [number, number, number];

const toRGB = (hex: string): RGB => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

const toHex = (colour: RGB) =>
  `#${colour.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

const blend = (from: RGB, to: RGB, amount: number): RGB => [
  from[0] + (to[0] - from[0]) * amount,
  from[1] + (to[1] - from[1]) * amount,
  from[2] + (to[2] - from[2]) * amount,
];

/** The same colour with its hue turned by some degrees. */
function turnHue([r, g, b]: RGB, degrees: number): RGB {
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  const keep = (1 - cos) / 3;
  const slide = Math.sqrt(1 / 3) * sin;
  const clamp = (value: number) => Math.min(255, Math.max(0, value));
  return [
    clamp(r * (cos + keep) + g * (keep - slide) + b * (keep + slide)),
    clamp(r * (keep + slide) + g * (cos + keep) + b * (keep - slide)),
    clamp(r * (keep - slide) + g * (keep + slide) + b * (cos + keep)),
  ];
}

/** The average colour of the few pixels around a point, and how solid they are. */
function sample(context: CanvasRenderingContext2D, x: number, y: number) {
  const { data } = context.getImageData(Math.round(x) - 2, Math.round(y) - 2, 5, 5);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    r += data[i] * alpha;
    g += data[i + 1] * alpha;
    b += data[i + 2] * alpha;
    a += alpha;
  }
  if (!a) return null;
  return { colour: [r / a, g / a, b / a] as RGB, cover: a / (255 * (data.length / 4)) };
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };
const nothing = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });

/** The brush that paints the middle of a brush that has one. */
function innerBrush(from: Brush): Brush {
  const share = from.inner!.width;
  const { dabs, start, end } = from;
  // Lengths are counted in widths, so a narrower stroke needs more of them to match.
  const longer = (taper?: Taper) => taper && { ...taper, length: taper.length / share };
  return {
    ...from,
    inner: undefined,
    soft: undefined,
    grain: undefined,
    pattern: undefined,
    glow: undefined,
    shadow: undefined,
    start: longer(start),
    end: longer(end),
    fadeIn: from.fadeIn && from.fadeIn / share,
    dabs: dabs && {
      ...dabs,
      spacing: dabs.spacing / share,
      scatter: dabs.scatter && dabs.scatter / share,
      flow: 1,
      mix: undefined,
    },
  };
}

export function createStroke(
  context: CanvasRenderingContext2D,
  { brush, colour, size, under, seed = Math.floor(Math.random() * 1e9) }: StrokeOptions,
): Stroke {
  const { dabs, nib, soft, start, end } = brush;
  const blur = soft ? Math.min(12, Math.max(0.5, size * soft)) : 0;
  const glow = brush.glow ? Math.min(40, Math.max(1, size * brush.glow)) : 0;
  const shadow = brush.shadow ? Math.max(1, size * brush.shadow.offset) : 0;
  /** How far the effects reach beyond the paint itself. */
  const spread = Math.ceil(Math.max(blur, glow) * 3 + shadow);

  const repeating = (tile: HTMLCanvasElement) => context.createPattern(tile, "repeat")!;
  const texture = brush.grain ? repeating(grainTile(brush.grain)) : null;
  const fill = brush.pattern ? repeating(patternTile(brush.pattern, size)) : null;
  const stitches = brush.inner?.dashed
    ? repeating(patternTile({ kind: "checker", share: 0.3 }, size))
    : null;
  const hatching = brush.shadow?.hatched
    ? repeating(patternTile({ kind: "diagonal", share: 0.22, level: 0.5 }, size))
    : null;

  const own = toRGB(colour);
  const nibAngle = ((nib ?? 0) * Math.PI) / 180;
  const nibX = Math.cos(nibAngle) / 2;
  const nibY = Math.sin(nibAngle) / 2;

  const shapes = dabs ? [tipShape(dabs.tip)] : [];
  if (dabs?.alternate) shapes.push(tipShape(dabs.alternate));
  /** Copies of the tips in the colours lately painted with. */
  const inks = new Map<string, HTMLCanvasElement>();
  const inked = (which: number, [r, g, b]: RGB): HTMLCanvasElement => {
    // Colours a hair apart share a copy.
    const near = (value: number) => Math.min(255, Math.round(value / 4) * 4);
    const wanted = `rgb(${near(r)} ${near(g)} ${near(b)})`;
    const key = `${which} ${wanted}`;
    let made = inks.get(key);
    if (made) return made;
    const shape = shapes[which];
    // The oldest copy's canvas is reused once there are enough.
    const oldest = inks.size >= MAX_INKS ? inks.keys().next().value! : null;
    if (oldest) {
      made = inks.get(oldest)!;
      inks.delete(oldest);
    }
    if (!made || made.width !== shape.width) made = createCanvas(shape.width).canvas;
    const into = made.getContext("2d")!;
    into.globalCompositeOperation = "copy";
    into.drawImage(shape, 0, 0);
    into.globalCompositeOperation = "source-in";
    into.fillStyle = wanted;
    into.fillRect(0, 0, made.width, made.height);
    inks.set(key, made);
    return made;
  };

  /** Everything the pointer reported, kept in case the stroke needs drawing again. */
  const points: StrokePoint[] = [];
  let random = seeded(seed);
  let load = own;
  let count = 0;
  let travelled = 0;
  let untilNext = 0;
  /** The whole length, once the stroke is over. */
  let length = Infinity;
  const total = nothing();
  let recent = nothing();

  // The middle is a stroke of its own, kept apart until the two are put together.
  let middle: Stroke | null = null;
  let middleCanvas: HTMLCanvasElement | null = null;
  if (brush.inner) {
    const into = spare(1, context.canvas.width, context.canvas.height);
    into.clearRect(0, 0, into.canvas.width, into.canvas.height);
    middleCanvas = into.canvas;
    middle = createStroke(into, {
      brush: innerBrush(brush),
      colour: toHex(blend(own, [255, 255, 255], brush.inner.tone)),
      size: size * brush.inner.width,
      seed,
    });
  }

  const cover = (x: number, y: number, radius: number) => {
    const reach = radius + spread + 2;
    for (const box of [total, recent]) {
      box.minX = Math.min(box.minX, x - reach);
      box.minY = Math.min(box.minY, y - reach);
      box.maxX = Math.max(box.maxX, x + reach);
      box.maxY = Math.max(box.maxY, y + reach);
    }
  };

  /** How a taper scales the width `distance` along from its end. */
  const tapered = (taper: Taper | undefined, distance: number) => {
    if (!taper) return 1;
    // A short stroke tapers over what it has.
    const over = Math.min(taper.length * size, length / 2);
    const t = over > 0 ? Math.min(1, distance / over) : 1;
    return taper.width + (1 - taper.width) * t * (2 - t);
  };
  const widthAt = (pressure: number, along: number) =>
    Math.max(0.5, size * pressure * tapered(start, along) * tapered(end, length - along));

  const stamp = (x: number, y: number, width: number, along: number, heading: number) => {
    const { flow, scatter, turn, mix, fleck = 1, vary = 0, zigzag, hue, shade } = dabs!;
    const index = count++;
    if (mix && under) {
      const found = sample(under, x, y);
      if (found) load = blend(load, found.colour, mix.pickup * found.cover);
      load = blend(load, own, mix.recover);
    }
    let paint = load;
    if (hue) paint = turnHue(paint, (hue * along) / size || 0);
    if (shade) {
      const by = (Math.floor(random() * 5) / 4 - 0.5) * shade;
      paint = blend(paint, by > 0 ? [255, 255, 255] : [0, 0, 0], Math.abs(by));
    }
    const ink = inked(index % shapes.length, paint);

    if (scatter) {
      x += (random() - 0.5) * 2 * scatter * width;
      y += (random() - 0.5) * 2 * scatter * width;
    }
    if (zigzag) {
      const side = index % 2 ? zigzag : -zigzag;
      x -= Math.sin(heading) * side * width;
      y += Math.cos(heading) * side * width;
    }
    if (dabs!.snap) {
      x = (Math.floor(x / width) + 0.5) * width;
      y = (Math.floor(y / width) + 0.5) * width;
    }
    const fade = brush.fadeIn ? Math.min(1, along / (brush.fadeIn * size) + 0.05) : 1;
    const angle =
      (turn === "follow" ? heading : turn === "random" ? random() * Math.PI * 2 : 0) +
      ((dabs!.angle ?? 0) * Math.PI) / 180;
    const across = width * fleck * (vary ? 1 - vary * random() : 1);
    context.globalAlpha = flow * fade * (vary ? 1 - vary * 0.5 * random() : 1);
    if (angle) {
      context.save();
      context.translate(x, y);
      context.rotate(angle);
      context.drawImage(ink, -across / 2, -across / 2, across, across);
      context.restore();
    } else {
      context.drawImage(ink, x - across / 2, y - across / 2, across, across);
    }
    context.globalAlpha = 1;
    cover(x, y, across * 0.75);
  };

  /** A round mark where the pointer first touches down. */
  const dot = (point: StrokePoint, width: number) => {
    context.fillStyle = context.strokeStyle = colour;
    if (nib !== undefined) {
      context.lineWidth = Math.max(0.5, width * 0.18);
      context.lineCap = "round";
      context.beginPath();
      context.moveTo(point.x - nibX * width, point.y - nibY * width);
      context.lineTo(point.x + nibX * width, point.y + nibY * width);
      context.stroke();
    } else disc(context, point.x, point.y, width / 2);
    cover(point.x, point.y, width / 2);
  };

  const segment = (from: StrokePoint, to: StrokePoint) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return;
    const before = travelled;
    travelled += distance;
    const at = (n: number) => {
      const t = n / distance;
      return {
        x: from.x + dx * t,
        y: from.y + dy * t,
        pressure: from.pressure + (to.pressure - from.pressure) * t,
      };
    };

    if (dabs) {
      // Dabs are evenly spaced however fast the pointer moves.
      const heading = Math.atan2(dy, dx);
      let along = untilNext;
      while (along <= distance) {
        const point = at(along);
        const width = widthAt(point.pressure, before + along);
        stamp(point.x, point.y, width, before + along, heading);
        along += Math.max(1, width * dabs.spacing);
      }
      untilNext = along - distance;
      return;
    }

    // A changing width is drawn as a run of short pieces.
    const varies = start || end || from.pressure !== to.pressure;
    const width = widthAt(to.pressure, travelled);
    const pieces = varies ? Math.ceil(distance / Math.max(1.5, Math.min(width, size) * 0.35)) : 1;
    context.strokeStyle = context.fillStyle = colour;
    context.lineCap = "round";
    for (let i = 0; i < pieces; i++) {
      const a = at((distance * i) / pieces);
      const b = at((distance * (i + 1)) / pieces);
      const wide = widthAt(
        (a.pressure + b.pressure) / 2,
        before + (distance * (i + 0.5)) / pieces,
      );
      context.lineWidth = nib === undefined ? wide : Math.max(0.5, wide * 0.18);
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
      if (nib !== undefined) {
        context.beginPath();
        context.moveTo(a.x + nibX * wide, a.y + nibY * wide);
        context.lineTo(b.x + nibX * wide, b.y + nibY * wide);
        context.lineTo(b.x - nibX * wide, b.y - nibY * wide);
        context.lineTo(a.x - nibX * wide, a.y - nibY * wide);
        context.closePath();
        context.fill();
        // Closes the hairline gap that would show between neighbouring pieces.
        context.lineWidth = 1;
        context.stroke();
      }
      cover(a.x, a.y, wide / 2);
      cover(b.x, b.y, wide / 2);
    }
  };

  const first = (point: StrokePoint) => {
    const width = widthAt(point.pressure, 0);
    if (!dabs) return dot(point, width);
    // A tip that faces its direction of travel has to wait until there is one.
    if (dabs.turn === "follow") untilNext = 0;
    else {
      stamp(point.x, point.y, width, 0, 0);
      untilNext = Math.max(1, width * dabs.spacing);
    }
  };

  /** The box as whole pixels on the canvas. */
  const onCanvas = ({ minX, minY, maxX, maxY }: Box): Rect | null => {
    const x = Math.max(0, Math.floor(minX));
    const y = Math.max(0, Math.floor(minY));
    const width = Math.min(context.canvas.width, Math.ceil(maxX)) - x;
    const height = Math.min(context.canvas.height, Math.ceil(maxY)) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  };

  return {
    add: (point) => {
      middle?.add(point);
      const from = points[points.length - 1];
      points.push(point);
      if (from) segment(from, point);
      else first(point);
    },
    finish: () => {
      middle?.finish();
      if (!points.length) return;
      // A click without movement leaves a full-sized mark.
      if (travelled === 0) {
        const [point] = points;
        const width = Math.max(0.5, size * point.pressure);
        const painted = onCanvas(total);
        if (painted) context.clearRect(painted.x, painted.y, painted.width, painted.height);
        if (dabs) stamp(point.x, point.y, width, Infinity, 0);
        else dot(point, width);
        return;
      }
      if (!end) return;
      // Where the stroke ends is only known now, so draw it over again, tapered.
      const painted = onCanvas(total);
      if (painted) {
        context.clearRect(painted.x, painted.y, painted.width, painted.height);
        recent = { ...total };
      }
      length = travelled;
      travelled = 0;
      count = 0;
      random = seeded(seed);
      load = own;
      first(points[0]);
      for (let i = 1; i < points.length; i++) segment(points[i - 1], points[i]);
    },
    bounds: () => onCanvas(total),
    takeDirty: () => {
      const area = onCanvas(recent);
      recent = nothing();
      return area;
    },
    hollow: () => (brush.connect ? middleCanvas : null),
    developed: (area) => {
      if (!blur && !texture && !fill && !glow && !shadow && !middle) return context.canvas;
      const { x, y, width, height } = area;
      const into = spare(0, context.canvas.width, context.canvas.height);
      into.save();
      into.beginPath();
      into.rect(x, y, width, height);
      into.clip();
      into.clearRect(x, y, width, height);
      // Effects need a margin of surroundings, or the edges of the area would show.
      const copy = (from: HTMLCanvasElement, offset = 0) => {
        const left = x - spread;
        const top = y - spread;
        const wide = width + spread * 2;
        const high = height + spread * 2;
        into.drawImage(from, left, top, wide, high, left + offset, top + offset, wide, high);
      };
      const keepOnly = (pattern: CanvasPattern) => {
        into.globalCompositeOperation = "destination-in";
        into.fillStyle = pattern;
        into.fillRect(x, y, width, height);
        into.globalCompositeOperation = "source-over";
      };

      if (glow) {
        into.filter = `blur(${glow}px)`;
        copy(context.canvas);
        copy(context.canvas); // twice over, or a glow comes out faint
        into.filter = "none";
      }
      if (shadow) {
        into.globalAlpha = hatching ? 1 : 0.45;
        copy(context.canvas, shadow);
        into.globalAlpha = 1;
        if (hatching) keepOnly(hatching);
      }
      if (blur) into.filter = `blur(${blur}px)`;
      copy(context.canvas);
      into.filter = "none";
      if (middleCanvas) {
        // Take the middle out, then put it back as solid as it should be.
        into.globalCompositeOperation = "destination-out";
        copy(middleCanvas);
        into.globalCompositeOperation = "source-over";
        if (stitches) keepOnly(stitches);
        if (brush.inner!.alpha > 0) {
          into.globalAlpha = brush.inner!.alpha;
          copy(middleCanvas);
          into.globalAlpha = 1;
        }
      }
      if (fill) keepOnly(fill);
      if (texture) keepOnly(texture);
      into.restore();
      return into.canvas;
    },
  };
}

/** A wavy line showing what a brush looks like. */
export function drawSample(
  target: HTMLCanvasElement,
  brush: Brush,
  size: number,
  colour = "#dddddd",
): void {
  const { width, height } = target;
  const wet = createCanvas(width, height);
  const { dabs } = brush;
  // Pictures and specks need more room than lines to be made out; wide-flung ones less.
  const small = (dabs?.fleck ?? 1) < 0.6 && dabs?.scatter !== undefined;
  const most = small
    ? 0.85
    : dabs?.tip.shape === "stamp"
      ? dabs.scatter
        ? 0.45
        : 0.72
      : dabs?.tip.shape === "spray"
        ? 0.7
        : brush.glow
          ? 0.3
          : 0.5;
  const shown = Math.min(height * most, Math.max(1.5, size));
  const stroke = createStroke(wet, {
    brush,
    // A middle taken towards white wouldn't show against a pale line.
    colour: brush.inner?.tone ? "#8c8c8c" : colour,
    size: shown,
    seed: 5,
  });
  const from = Math.max(height * 0.4, shown / 2);
  const span = width - from * 2;
  const wave = shown > height * 0.6 ? 0.08 : 0.18;
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    stroke.add({
      x: from + span * t,
      y: height / 2 - Math.sin(t * Math.PI * 2) * height * wave,
      pressure: 1,
    });
  }
  stroke.finish();
  const context = target.getContext("2d")!;
  context.clearRect(0, 0, width, height);
  context.globalAlpha = brush.strength;
  context.drawImage(stroke.developed({ x: 0, y: 0, width, height }), 0, 0);
  context.globalAlpha = 1;
}
