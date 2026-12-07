// The tools that work on the active layer: strokes, smudge, blur, liquify, fill and
// the eyedropper.
import { getSettings } from "./appSettings";
import type { Assist, AssistTransform } from "./assist";
import { createStroke, type Rect, type Stroke, type StrokePoint } from "./brushEngine";
import { brushById, ERASER_BRUSH } from "./brushes";
import { createEffect, type Effect } from "./effects";
import { findFillRegion } from "./floodFill";
import { pixelStep } from "./history";
import { enforceAlphaLock, lockAlphaFromCanvas } from "./layerBlend";
import type { Layer, LayerStack } from "./layerStack";
import { createLiquifySession, createWarp, type LiquifySession } from "./liquify";
import type { Selection } from "./selection";
import { drawShape, shapeDirtyBounds, type ShapeRenderOptions } from "./shapeBrush";
import type { ToolSettings } from "./toolSettings";

/** How often holding the liquify pen still applies it again, in milliseconds. */
const LIQUIFY_REPEAT = 40;

export interface PaintCollabStream {
  begin: (meta: {
    brushId: string;
    colour: string;
    size: number;
    opacity: number;
    erasing: boolean;
    blend?: GlobalCompositeOperation;
    layerId: string;
    point: StrokePoint;
  }) => void;
  point: (point: StrokePoint) => void;
  end: (cancelled?: boolean) => void;
}

export function createPainter(
  getStack: () => LayerStack,
  settings: ToolSettings,
  selection: Selection,
  assist?: Assist,
  onLivePaint?: (layer: Layer) => void,
  collabStream?: PaintCollabStream,
) {
  let scratch: { wet: CanvasRenderingContext2D; before: CanvasRenderingContext2D } | null = null;
  let symScratch: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null = null;
  /** `wet` holds the stroke in progress; `before` the layer as it was when it began. */
  const buffers = () => {
    if (scratch) return scratch;
    const { width, height } = getStack();
    const context = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      return canvas.getContext("2d", { willReadFrequently: true })!;
    };
    scratch = { wet: context(), before: context() };
    return scratch;
  };
  const symBuffer = (w: number, h: number) => {
    if (!symScratch) {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      symScratch = { canvas, context: canvas.getContext("2d", { willReadFrequently: true })! };
    } else {
      if (symScratch.canvas.width < w) symScratch.canvas.width = w;
      if (symScratch.canvas.height < h) symScratch.canvas.height = h;
    }
    return symScratch;
  };

  let stroke: Stroke | null = null;
  let streaming = false;
  /** A smudge or blur in progress. */
  let effect: Effect | null = null;
  /** A liquify stroke in progress, and the warp it adds to, which outlasts it. */
  let warp: ReturnType<typeof createWarp> | null = null;
  let liquid: { session: LiquifySession; layer: Layer; version: number } | null = null;
  let repeat = 0;
  let shapeDrag: {
    start: StrokePoint;
    current: StrokePoint;
    shift: boolean;
    options: ShapeRenderOptions;
    lastBounds: Rect | null;
  } | null = null;
  let shapeFrame = 0;
  let layer: Layer | null = null;
  /** Where the smoothed line has got to, and where the pointer really is. */
  let smoothed: StrokePoint = { x: 0, y: 0, pressure: 1 };
  let raw = smoothed;
  let opacity = 1;
  let smoothing = 0;
  let usePressure = true;
  let erasing = false;
  /** How the stroke goes onto the layer. */
  let mode: GlobalCompositeOperation = "source-over";

  /** The layer that can be painted on now, if any. */
  const target = () => {
    const stack = getStack();
    const active = stack.ready() ? stack.active() : undefined;
    // Text layers are drawn from their words; reference layers stay intact for tracing over.
    return active?.visible && !active.text && !active.reference ? active : null;
  };

  const intersectRect = (a: Rect, b: Rect): Rect | null => {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const right = Math.min(a.x + a.width, b.x + b.width);
    const bottom = Math.min(a.y + a.height, b.y + b.height);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
  };

  const clampArea = (area: Rect): Rect | null => {
    const { width, height } = getStack();
    const x = Math.max(0, Math.floor(area.x));
    const y = Math.max(0, Math.floor(area.y));
    const right = Math.min(width, Math.ceil(area.x + area.width));
    const bottom = Math.min(height, Math.ceil(area.y + area.height));
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
  };

  const applyAlphaLock = (area: Rect | null | undefined) => {
    if (!area || !layer?.alphaLock) return;
    const bounded = clampArea(area);
    if (bounded) lockAlphaFromCanvas(layer.context, buffers().before.canvas, bounded);
  };

  /** Rebuilds part of the layer from how it was plus the stroke so far (across any Assist arms). */
  const show = (area: Rect | null): Rect | null => {
    if (!area || !layer || !stroke) return null;
    const { before } = buffers();
    const arms: AssistTransform[] = assist ? assist.transforms() : [];

    if (arms.length <= 1) {
      const { x, y, width, height } = area;
      const { context } = layer;
      context.save();
      context.clearRect(x, y, width, height);
      context.drawImage(before.canvas, x, y, width, height, x, y, width, height);
      // Only the paint inside the selection lands.
      const land = (from: HTMLCanvasElement) => {
        const part = selection.active() ? selection.cut(from, area) : from;
        context.drawImage(part, x, y, width, height, x, y, width, height);
      };
      const joining = stroke.hollow();
      if (joining) {
        // Clears away earlier outlines inside this one, so the two run together.
        context.globalCompositeOperation = "destination-out";
        land(joining);
      }
      context.globalAlpha = opacity;
      context.globalCompositeOperation = erasing ? "destination-out" : mode;
      land(stroke.developed(area));
      context.restore();
      applyAlphaLock(area);
      onLivePaint?.(layer);
      return area;
    }

    const total = stroke.bounds();
    if (!total) return null;
    const targets: Rect[] = [];
    let dirtyUnion: Rect | null = null;
    for (const arm of arms) {
      const mapped = arm.forwardRect(area);
      if (!mapped) continue;
      targets.push(mapped);
      dirtyUnion = unionRect(dirtyUnion, mapped);
    }

    const { context } = layer;
    const joining = stroke.hollow();
    for (const rect of targets) {
      const { x, y, width, height } = rect;
      context.save();
      context.beginPath();
      context.rect(x, y, width, height);
      context.clip();
      context.clearRect(x, y, width, height);
      context.drawImage(before.canvas, x, y, width, height, x, y, width, height);

      if (joining) {
        context.globalCompositeOperation = "destination-out";
        for (const arm of arms) {
          const srcRect = arm.inverseRect(rect);
          const clipped = srcRect && intersectRect(srcRect, total);
          if (!clipped) continue;
          context.save();
          arm.apply(context);
          context.drawImage(
            joining,
            clipped.x,
            clipped.y,
            clipped.width,
            clipped.height,
            clipped.x,
            clipped.y,
            clipped.width,
            clipped.height,
          );
          context.restore();
        }
      }

      // Composite overlapping symmetry/kaleidoscope arms into one wet buffer so
      // strokes with opacity < 1 don't double-darken where arms meet.
      const scratchSym = symBuffer(width, height);
      const sc = scratchSym.context;
      sc.save();
      sc.beginPath();
      sc.rect(0, 0, width, height);
      sc.clip();
      sc.clearRect(0, 0, width, height);
      sc.translate(-x, -y);
      for (const arm of arms) {
        const srcRect = arm.inverseRect(rect);
        const clipped = srcRect && intersectRect(srcRect, total);
        if (!clipped) continue;
        const developed = stroke.developed(clipped);
        sc.save();
        arm.apply(sc);
        sc.drawImage(
          developed,
          clipped.x,
          clipped.y,
          clipped.width,
          clipped.height,
          clipped.x,
          clipped.y,
          clipped.width,
          clipped.height,
        );
        sc.restore();
      }
      sc.restore();

      context.globalAlpha = opacity;
      context.globalCompositeOperation = erasing ? "destination-out" : mode;
      context.drawImage(scratchSym.canvas, 0, 0, width, height, x, y, width, height);
      context.restore();

      if (selection.active()) selection.limit(context, before, rect);
      applyAlphaLock(rect);
    }
    if (dirtyUnion) onLivePaint?.(layer);
    return dirtyUnion;
  };

  // A mouse can report several positions per screen frame. Painting them is quick;
  // updating the layer isn't, so that happens once per frame for all of them.
  const PROGRESS_EVERY = 50;
  let waiting: Rect | null = null;
  let frame = 0;
  let progressArea: Rect | null = null;
  let progressAt = 0;
  let capturedLive = false;

  const unionRect = (a: Rect | null, b: Rect | null | undefined): Rect | null => {
    if (!b || b.width <= 0 || b.height <= 0) return a;
    if (!a) return b;
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const right = Math.max(a.x + a.width, b.x + b.width);
    const bottom = Math.max(a.y + a.height, b.y + b.height);
    return { x, y, width: right - x, height: bottom - y };
  };

  const resetProgress = () => {
    progressArea = null;
    progressAt = performance.now();
    capturedLive = false;
  };

  const flushProgress = () => {
    if (!progressArea) return;
    getStack().captureProgress(progressArea);
    progressArea = null;
    progressAt = performance.now();
    capturedLive = true;
  };

  const markProgress = (area: Rect | null | undefined) => {
    if (!area || !layer) return;
    progressArea = unionRect(progressArea, area);
    if (progressArea && performance.now() - progressAt >= PROGRESS_EVERY) {
      flushProgress();
    }
  };

  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    const area = waiting;
    waiting = null;
    if (!area || !layer) return;
    let changedArea: Rect | null = area;
    if (stroke) changedArea = show(area);
    else {
      if (selection.active()) selection.limit(layer.context, buffers().before, area);
      applyAlphaLock(area);
      onLivePaint?.(layer);
    }
    markProgress(changedArea);
  };
  const queue = (area: Rect | null) => {
    if (!area) return;
    waiting = unionRect(waiting, area);
    frame ||= requestAnimationFrame(flush);
  };

  const constrainPoint = (point: StrokePoint) => (assist ? assist.constrain(point) : point);

  const add = (point: StrokePoint) => {
    const actual = usePressure ? point : { ...point, pressure: 1 };
    stroke!.add(actual);
    queue(stroke!.takeDirty());
    if (streaming) collabStream?.point(actual);
  };

  /** Remembers the active layer as it is now, to undo back to. */
  const snapshot = () => {
    const { before } = buffers();
    before.globalCompositeOperation = "copy"; // replaces in one pass
    before.drawImage(layer!.canvas, 0, 0);
    before.globalCompositeOperation = "source-over";
  };

  /** Hands the finished change over to undo and saving. */
  const finish = (area: Rect | null, recordPicture = true) => {
    if (!area || !layer) return;
    const before = buffers().before.getImageData(area.x, area.y, area.width, area.height);
    getStack().painted(layer, pixelStep(layer.context, area, before), recordPicture);
  };

  const expandByAssist = (area: Rect | null): Rect | null => {
    if (!area || !assist) return area;
    const arms = assist.transforms();
    if (arms.length <= 1) return area;
    let all: Rect | null = null;
    for (const arm of arms) all = unionRect(all, arm.forwardRect(area));
    return all;
  };

  const finishRecorded = (area: Rect | null) => {
    const live = capturedLive;
    if (live) flushProgress();
    resetProgress();
    finish(area, !live);
  };

  // The warp is redrawn at most once per screen frame, however much happened since.
  let warpFrame = 0;
  // Points inside the selection's edge or alpha-locked pixels can tug outside.
  const keepInside = (area: Rect | null | undefined) => {
    if (!area || !layer) return;
    if (selection.active()) selection.limit(layer.context, buffers().before, area);
    applyAlphaLock(area);
    onLivePaint?.(layer);
  };
  const drawWarp = () => {
    cancelAnimationFrame(warpFrame);
    warpFrame = 0;
    const area = warp?.draw();
    keepInside(area);
    markProgress(area);
  };
  const warpSoon = () => {
    warpFrame ||= requestAnimationFrame(drawWarp);
  };

  const beginLiquify = (point: StrokePoint) => {
    const active = layer!;
    // A new warp starts if something else has changed the layer since the last one.
    if (liquid?.layer !== active || liquid.version !== active.version) {
      const session = createLiquifySession(active.context);
      liquid = { session, layer: active, version: active.version };
    }
    const { mode, size, strength } = settings.liquify;
    snapshot();
    warp = createWarp(liquid.session, active.context, {
      mode,
      size,
      strength: strength / 100,
      mask: selection.state(),
    });
    warp.add(point);
    warpSoon();
    if (mode !== "push") {
      repeat = window.setInterval(() => {
        warp?.repeat();
        warpSoon();
      }, LIQUIFY_REPEAT);
    }
  };

  const endLiquify = () => {
    window.clearInterval(repeat);
    drawWarp(); // whatever hasn't been shown yet
    const sharp = warp!.sharpen();
    keepInside(sharp);
    progressArea = unionRect(progressArea, sharp);
    const live = capturedLive;
    if (live) flushProgress();
    resetProgress();
    const change = warp!.finish();
    warp = null;
    const current = liquid!;
    if (!change || !layer) return;
    const { area } = change;
    const before = buffers().before.getImageData(area.x, area.y, area.width, area.height);
    const pixels = pixelStep(current.layer.context, area, before);
    // Undo has to take the warp back along with the pixels.
    const along = (apply: () => void, warpBack: () => void) => () => {
      apply();
      warpBack();
      current.version = current.layer.version;
    };
    getStack().painted(
      current.layer,
      {
        area,
        undo: along(pixels.undo, change.restore),
        redo: along(pixels.redo, change.reapply),
        bytes: pixels.bytes + change.bytes,
      },
      !live,
    );
    current.version = current.layer.version;
  };

  /** Smudge and blur work on the layer itself, so what strays outside is put back. */
  const addEffect = (point: StrokePoint) => {
    effect!.add(point);
    const area = effect!.takeDirty();
    if (selection.active() || layer?.alphaLock) queue(area);
    else {
      if (area && layer) onLivePaint?.(layer);
      markProgress(area);
    }
  };

  const busy = () => stroke !== null || effect !== null || warp !== null || shapeDrag !== null;

  const restoreArea = (area: Rect) => {
    const { before } = buffers();
    const { x, y, width, height } = area;
    layer!.context.clearRect(x, y, width, height);
    layer!.context.drawImage(before.canvas, x, y, width, height, x, y, width, height);
  };

  /** Redraws the scaled geometric shape in progress onto `layer.context` cleanly. */
  const renderShapeLayer = (): Rect | null => {
    if (!shapeDrag || !layer) return null;
    if (shapeDrag.lastBounds) restoreArea(shapeDrag.lastBounds);

    const { start, current, shift, options } = shapeDrag;
    const { width: canvasW, height: canvasH } = getStack();
    const rawBounds = shapeDirtyBounds(start, current, { ...options, shift }, canvasW, canvasH);
    if (!rawBounds) {
      shapeDrag.lastBounds = null;
      return null;
    }

    const { wet, before } = buffers();
    wet.clearRect(rawBounds.x, rawBounds.y, rawBounds.width, rawBounds.height);
    if (!drawShape(wet, start, current, { ...options, shift })) {
      shapeDrag.lastBounds = null;
      return null;
    }

    const arms: AssistTransform[] = assist ? assist.transforms() : [];
    const { context } = layer;
    let totalDirty: Rect | null = null;

    if (arms.length <= 1) {
      const { x, y, width, height } = rawBounds;
      context.save();
      context.globalAlpha = opacity;
      context.globalCompositeOperation = erasing ? "destination-out" : mode;
      const part = selection.active() ? selection.cut(wet.canvas, rawBounds) : wet.canvas;
      context.drawImage(part, x, y, width, height, x, y, width, height);
      context.restore();
      totalDirty = rawBounds;
    } else {
      for (const arm of arms) {
        const mapped = arm.forwardRect(rawBounds);
        if (!mapped) continue;
        totalDirty = unionRect(totalDirty, mapped);
        const { x, y, width, height } = mapped;
        const scratchSym = symBuffer(width, height);
        const sc = scratchSym.context;
        sc.save();
        sc.beginPath();
        sc.rect(0, 0, width, height);
        sc.clip();
        sc.clearRect(0, 0, width, height);
        sc.translate(-x, -y);
        for (const each of arms) {
          const srcRect = each.inverseRect(mapped);
          const clipped = srcRect && intersectRect(srcRect, rawBounds);
          if (!clipped) continue;
          sc.save();
          each.apply(sc);
          sc.drawImage(
            wet.canvas,
            clipped.x,
            clipped.y,
            clipped.width,
            clipped.height,
            clipped.x,
            clipped.y,
            clipped.width,
            clipped.height,
          );
          sc.restore();
        }
        sc.restore();

        context.save();
        context.beginPath();
        context.rect(x, y, width, height);
        context.clip();
        context.clearRect(x, y, width, height);
        context.drawImage(before.canvas, x, y, width, height, x, y, width, height);
        context.globalAlpha = opacity;
        context.globalCompositeOperation = erasing ? "destination-out" : mode;
        context.drawImage(scratchSym.canvas, 0, 0, width, height, x, y, width, height);
        context.restore();
        if (selection.active()) selection.limit(context, before, mapped);
      }
    }
    applyAlphaLock(totalDirty);
    if (totalDirty) onLivePaint?.(layer);
    shapeDrag.lastBounds = totalDirty;
    if (totalDirty) markProgress(totalDirty);
    return totalDirty;
  };

  const shapeSoon = () => {
    shapeFrame ||= requestAnimationFrame(() => {
      shapeFrame = 0;
      renderShapeLayer();
    });
  };

  return {
    busy,
    begin: (point: StrokePoint) => {
      if (busy()) return;
      layer = target();
      if (!layer) return;
      resetProgress();
      const { tool, shape: s } = settings;
      if ((tool === "brush" || tool === "eraser") && s.kind !== "default") {
        erasing = tool === "eraser";
        const own = erasing ? settings.eraser : settings.brush;
        const brush = erasing ? ERASER_BRUSH : brushById(settings.brushId);
        opacity = (own.opacity / 100) * brush.strength;
        mode = erasing ? "source-over" : (brush.blend ?? "source-over");
        const { wet } = buffers();
        const { width, height } = getStack();
        wet.clearRect(0, 0, width, height);
        snapshot();
        shapeDrag = {
          start: point,
          current: point,
          shift: false,
          lastBounds: null,
          options: {
            kind: s.kind,
            fillMode: s.fillMode,
            fromCenter: s.fromCenter,
            lineWidth: s.lineWidth,
            fillColor: erasing ? "#000000" : settings.colour,
            outlineColor: s.outlineColor,
            cornerRadius: s.cornerRadius,
            sides: s.sides,
            starPoints: s.starPoints,
            starInner: s.starInner,
            erasing,
          },
        };
        return;
      }
      const targetPoint = constrainPoint(point);
      if (tool === "liquify") return beginLiquify(targetPoint);
      if (tool === "smudge" || tool === "blur") {
        const { size, strength } = settings[tool];
        snapshot();
        effect = createEffect(layer.context, { kind: tool, size, strength: strength / 100 });
        addEffect(targetPoint);
        return;
      }
      erasing = tool === "eraser";
      const own = erasing ? settings.eraser : settings.brush;
      const brush = erasing ? ERASER_BRUSH : brushById(settings.brushId);
      opacity = (own.opacity / 100) * brush.strength;
      mode = brush.blend ?? "source-over";
      smoothing = own.smoothing + getSettings().brush.smoothingBoost;
      usePressure = own.pressure;

      const { wet } = buffers();
      const { width, height } = getStack();
      wet.clearRect(0, 0, width, height);
      snapshot();

      stroke = createStroke(wet, {
        brush,
        colour: settings.colour,
        size: own.size,
        under: buffers().before,
      });
      const firstPoint = usePressure ? targetPoint : { ...targetPoint, pressure: 1 };
      smoothed = raw = targetPoint;
      add(targetPoint);
      streaming = true;
      collabStream?.begin({
        brushId: erasing ? "eraser" : settings.brushId,
        colour: settings.colour,
        size: own.size,
        opacity,
        erasing,
        blend: erasing ? undefined : brush.blend,
        layerId: layer.id,
        point: firstPoint,
      });
    },
    extend: (point: StrokePoint, shift = false) => {
      if (shapeDrag) {
        shapeDrag.current = point;
        shapeDrag.shift = shift;
        shapeSoon();
        return;
      }
      const targetPoint = constrainPoint(point);
      if (effect) addEffect(targetPoint);
      if (warp) {
        warp.add(targetPoint);
        warpSoon();
      }
      if (!stroke) return;
      raw = targetPoint;
      const follow = 1 / (1 + smoothing * 0.5);
      smoothed = constrainPoint({
        x: smoothed.x + (targetPoint.x - smoothed.x) * follow,
        y: smoothed.y + (targetPoint.y - smoothed.y) * follow,
        pressure: targetPoint.pressure,
      });
      add(smoothed);
    },
    end: () => {
      if (shapeDrag) {
        cancelAnimationFrame(shapeFrame);
        shapeFrame = 0;
        const prevBounds = shapeDrag.lastBounds;
        const finalBounds = renderShapeLayer();
        const dirty = unionRect(prevBounds, finalBounds);
        shapeDrag = null;
        if (finalBounds && dirty) finishRecorded(dirty);
        else resetProgress();
        return;
      }
      if (warp) return endLiquify();
      if (effect) {
        flush();
        const area = effect.bounds();
        effect = null;
        finishRecorded(area);
        return;
      }
      if (!stroke) return;
      // Smoothing trails behind the pointer, so finish where it was let go.
      if (smoothing > 0) add({ ...raw, pressure: smoothed.pressure });
      if (streaming) {
        collabStream?.end(false);
        streaming = false;
      }
      stroke.finish();
      queue(stroke.takeDirty());
      flush();
      const area = expandByAssist(stroke.bounds());
      stroke = null;
      finishRecorded(area);
    },
    /** Cancels a stroke/effect in progress without adding an undo step or recording. */
    cancel: () => {
      if (streaming) {
        collabStream?.end(true);
        streaming = false;
      }
      cancelAnimationFrame(frame);
      frame = 0;
      waiting = null;
      cancelAnimationFrame(shapeFrame);
      shapeFrame = 0;
      cancelAnimationFrame(warpFrame);
      warpFrame = 0;
      window.clearInterval(repeat);

      let bounds: Rect | null = null;
      if (shapeDrag) bounds = shapeDrag.lastBounds;
      else if (stroke) bounds = expandByAssist(stroke.bounds());
      else if (effect) bounds = effect.bounds();
      else if (warp) {
        const change = warp.finish();
        if (change) {
          change.restore();
          bounds = change.area;
        }
      }
      if (bounds && layer) {
        restoreArea(bounds);
        onLivePaint?.(layer);
      }
      shapeDrag = null;
      stroke = null;
      effect = null;
      warp = null;
      resetProgress();
    },
    /** Finds the area from everything visible, and fills it on the active layer. */
    fill: (x: number, y: number) => {
      const active = target();
      if (!active || busy() || !selection.includes({ x, y })) return;
      const stack = getStack();
      const region = findFillRegion(
        stack.composite().context,
        x,
        y,
        settings.colour,
        settings.tolerance,
      );
      if (!region) return;
      const { area } = region;
      const before = active.context.getImageData(area.x, area.y, area.width, area.height);
      layer = active;
      if (selection.active()) snapshot();
      region.paint(active.context);
      if (selection.active()) selection.limit(active.context, buffers().before, area);
      if (active.alphaLock) enforceAlphaLock(active.context, before, area);
      onLivePaint?.(active);
      stack.painted(active, pixelStep(active.context, area, before));
    },
    /** The colour seen at a canvas position (all layers or current layer only per settings). */
    colourAt: (x: number, y: number) => {
      if (getSettings().brush.eyedropperSource === "layer") {
        const active = getStack().active();
        if (!active) return null;
        const { width, height } = getStack();
        const px = Math.floor(x);
        const py = Math.floor(y);
        if (px < 0 || py < 0 || px >= width || py >= height) return null;
        const d = active.context.getImageData(px, py, 1, 1).data;
        if (d[3] === 0) return null;
        return (
          "#" +
          [d[0], d[1], d[2]].map((c) => c.toString(16).padStart(2, "0")).join("")
        );
      }
      return getStack().colourAt(x, y);
    },
  };
}
