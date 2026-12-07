// The pictures brushes paint with: dab tips, paper grain and fill patterns. Each is made
// once, as opacity only, and kept.
import type { Grain, Pattern, Tip } from "./brushTypes";
import { STAMPS } from "./stamps";

const TIP_SIZE = 128;
/** Stamps are pictures, so they are kept bigger to stay crisp. */
const STAMP_SIZE = 256;
const GRAIN_SIZE = 256;
/** How thick the line of an outlined stamp is, in stamp pixels. */
const OUTLINE = 7;

export function createCanvas(width: number, height = width) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  // Kept in ordinary memory, like the layers, so copying between them is quick.
  return canvas.getContext("2d", { willReadFrequently: true })!;
}

/** Small repeatable random numbers, so that redrawing a stroke gives the same one. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function disc(context: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
}

function radial(context: CanvasRenderingContext2D, stops: [number, number][]) {
  const middle = TIP_SIZE / 2;
  const fade = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
  for (const [at, alpha] of stops) fade.addColorStop(at, `rgb(0 0 0 / ${alpha * 100}%)`);
  context.fillStyle = fade;
  context.fillRect(0, 0, TIP_SIZE, TIP_SIZE);
}

/** Leaves only the edge of a silhouette. */
function outlined(filled: HTMLCanvasElement): HTMLCanvasElement {
  // What is still covered after sliding the shape every which way is its inside.
  const inside = createCanvas(filled.width);
  inside.drawImage(filled, 0, 0);
  inside.globalCompositeOperation = "destination-in";
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    inside.drawImage(filled, Math.cos(angle) * OUTLINE, Math.sin(angle) * OUTLINE);
  }
  const edge = createCanvas(filled.width);
  edge.drawImage(filled, 0, 0);
  edge.globalCompositeOperation = "destination-out";
  edge.drawImage(inside.canvas, 0, 0);
  return edge.canvas;
}

function stampShape(name: string): HTMLCanvasElement {
  const context = createCanvas(STAMP_SIZE);
  context.scale(STAMP_SIZE / 100, STAMP_SIZE / 100);
  context.fillStyle = context.strokeStyle = "#000";
  STAMPS[name]?.(context);
  return context.canvas;
}

function drawTip(tip: Exclude<Tip, { shape: "stamp" }>): HTMLCanvasElement {
  const context = createCanvas(TIP_SIZE);
  const middle = TIP_SIZE / 2;
  const random = seeded(7);
  /** A random spot inside the circle, leaving room for something of this radius. */
  const spot = (radius: number): [number, number] => {
    const angle = random() * Math.PI * 2;
    const out = Math.sqrt(random()) * (middle - radius);
    return [middle + Math.cos(angle) * out, middle + Math.sin(angle) * out];
  };
  context.fillStyle = "#000";

  if (tip.shape === "soft") {
    radial(context, [
      [0, 1],
      [Math.min(0.97, tip.core), 1],
      [1, 0],
    ]);
  } else if (tip.shape === "gauss") {
    radial(context, [
      [0, 1],
      [0.25, 0.78],
      [0.5, 0.37],
      [0.75, 0.11],
      [1, 0],
    ]);
  } else if (tip.shape === "spray") {
    const radius = (tip.dot * TIP_SIZE) / 2;
    for (let i = 0; i < tip.dots; i++) {
      context.globalAlpha = 0.4 + random() * 0.6;
      disc(context, ...spot(radius), radius * (0.5 + random() * 0.5));
    }
  } else if (tip.shape === "cloud") {
    const radius = (tip.puff * TIP_SIZE) / 2;
    for (let i = 0; i < tip.puffs; i++) {
      const [x, y] = spot(radius);
      const fade = context.createRadialGradient(x, y, 0, x, y, radius);
      fade.addColorStop(0, "rgb(0 0 0 / 90%)");
      fade.addColorStop(0.6, "rgb(0 0 0 / 55%)");
      fade.addColorStop(1, "rgb(0 0 0 / 0%)");
      context.fillStyle = fade;
      disc(context, x, y, radius);
    }
  } else if (tip.shape === "bristle") {
    // The hairs sit in a narrow upright band, which is turned to cross the stroke.
    const span = TIP_SIZE - 8;
    for (let i = 0; i < tip.hairs; i++) {
      let across = random();
      if (tip.set === "middle") across = (across + random() + random()) / 3;
      else if (tip.set === "side") across *= across;
      else if (tip.set === "clumps") across = (Math.floor(across * 6) + 0.2 + random() * 0.6) / 6;
      const y = 4 + across * span;
      let x = middle + (random() - 0.5) * 18;
      if (tip.set === "curve") x += (across * 2 - 1) ** 2 * 36 - 18;
      context.globalAlpha = 0.25 + random() * 0.75;
      disc(context, x, y, (1.5 + random() * 3.5) * (tip.thick ?? 1));
    }
  } else if (tip.shape === "rails") {
    // Evenly spaced dots across, which draw out into parallel lines.
    const radius = (tip.thick * TIP_SIZE) / 2;
    for (let i = 0; i < tip.count; i++) {
      const at = tip.count > 1 ? i / (tip.count - 1) : 0.5;
      const size = tip.uneven ? 0.4 + random() * 1.2 : 1;
      disc(context, middle, radius * 2 + at * (TIP_SIZE - radius * 4), radius * size);
    }
  } else {
    const along = TIP_SIZE * Math.max(0.1, Math.min(1, tip.ratio)) * 0.7;
    context.fillRect(middle - along / 2, TIP_SIZE * 0.05, along, TIP_SIZE * 0.9);
  }
  return context.canvas;
}

const tips = new Map<string, HTMLCanvasElement>();

export function tipShape(tip: Tip): HTMLCanvasElement {
  const key = JSON.stringify(tip);
  let made = tips.get(key);
  if (!made) {
    if (tip.shape === "stamp") {
      made = stampShape(tip.name);
      if (tip.outline) made = outlined(made);
    } else made = drawTip(tip);
    tips.set(key, made);
  }
  return made;
}

const grains = new Map<string, HTMLCanvasElement>();

export function grainTile({ holes, floor, cell }: Grain): HTMLCanvasElement {
  const key = `${holes} ${floor} ${cell}`;
  const made = grains.get(key);
  if (made) return made;

  const context = createCanvas(GRAIN_SIZE);
  const noise = context.createImageData(GRAIN_SIZE, GRAIN_SIZE);
  const random = seeded(11);
  for (let y = 0; y < GRAIN_SIZE; y += cell) {
    for (let x = 0; x < GRAIN_SIZE; x += cell) {
      const alpha = random() < holes ? 0 : (floor + random() * (1 - floor)) * 255;
      for (let dy = 0; dy < cell && y + dy < GRAIN_SIZE; dy++) {
        for (let dx = 0; dx < cell && x + dx < GRAIN_SIZE; dx++) {
          noise.data[((y + dy) * GRAIN_SIZE + x + dx) * 4 + 3] = alpha;
        }
      }
    }
  }
  context.putImageData(noise, 0, 0);
  grains.set(key, context.canvas);
  return context.canvas;
}

const patterns = new Map<string, HTMLCanvasElement>();

/** One repeat of a pattern, opaque where paint is to be kept. */
export function patternTile({ kind, cell, share, level = 0.5 }: Pattern, size: number) {
  const side = Math.max(3, Math.round(cell ?? size * (share ?? 0.25)));
  const key = `${kind} ${side} ${level}`;
  const made = patterns.get(key);
  if (made) return made;

  const context = createCanvas(side);
  context.fillStyle = context.strokeStyle = "#000";
  const all = () => context.fillRect(0, 0, side, side);
  const diagonals = (width: number) => {
    context.lineWidth = width;
    for (const shift of [-side, 0, side]) {
      context.beginPath();
      context.moveTo(shift, side);
      context.lineTo(shift + side, 0);
      context.stroke();
    }
  };
  if (kind === "stripes-v") context.fillRect(0, 0, side * level, side);
  else if (kind === "stripes-h") context.fillRect(0, 0, side, side * level);
  else if (kind === "diagonal" || kind === "mesh-lines") diagonals(side * level * 0.7);
  else if (kind === "mesh-dots") disc(context, side / 2, side / 2, side * 0.65 * Math.sqrt(level));
  else if (kind === "checker") {
    context.fillRect(0, 0, side / 2, side / 2);
    context.fillRect(side / 2, side / 2, side / 2, side / 2);
  } else if (kind === "houndstooth") {
    const q = side / 4;
    context.fillRect(0, 0, q * 2, q * 2);
    for (const [x, y] of [
      [2, 0],
      [3, 1],
      [0, 2],
      [1, 3],
    ]) {
      context.fillRect(x * q, y * q, q, q);
    }
  } else {
    all();
    context.globalCompositeOperation = "destination-out";
    if (kind === "dots") disc(context, side / 2, side / 2, side * 0.24);
    else {
      context.fillRect(side * 0.42, side * 0.18, side * 0.16, side * 0.64);
      context.fillRect(side * 0.18, side * 0.42, side * 0.64, side * 0.16);
    }
  }
  patterns.set(key, context.canvas);
  return context.canvas;
}
