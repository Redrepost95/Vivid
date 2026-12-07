// Undo and redo.
import { getSettings } from "./appSettings";
import type { Rect } from "./brushEngine";

export interface Step {
  undo: () => void;
  redo: () => void;
  /** Roughly how much memory remembering it takes. */
  bytes: number;
  /** The only part of the picture it changes, if that is known. */
  area?: Rect;
}

let nextSeq = 0;
let nextUndo = 0;
export const nextEditSeq = () => ++nextSeq;
export const nextUndoOrder = () => ++nextUndo;

export interface History {
  /** Remembers something that has just been done. */
  push: (step: Step) => void;
  /** Both return the step taken back or redone, if there was one. */
  undo: () => Step | undefined;
  redo: () => Step | undefined;
  canUndo: () => boolean;
  canRedo: () => boolean;
  /** Ordering stamps for coordinating per-frame and timeline undo. */
  undoSeq: () => number;
  redoOrder: () => number;
}

/** A change to the pixels inside `area`. Only that rectangle is kept. */
export function pixelStep(
  context: CanvasRenderingContext2D,
  area: Rect,
  before: ImageData,
  after = context.getImageData(area.x, area.y, area.width, area.height),
): Step {
  return {
    area,
    undo: () => context.putImageData(before, area.x, area.y),
    redo: () => context.putImageData(after, area.x, area.y),
    bytes: before.data.length + after.data.length,
  };
}

export function createHistory(): History {
  type Entry = { step: Step; seq: number; undoneAt: number };
  const done: Entry[] = [];
  const undone: Entry[] = [];
  const bytes = () => done.reduce((sum, entry) => sum + entry.step.bytes, 0);

  return {
    push: (step) => {
      done.push({ step, seq: nextEditSeq(), undoneAt: 0 });
      undone.length = 0;
      const { maxUndoSteps, maxUndoMemoryMb } = getSettings().performance;
      const maxBytes = maxUndoMemoryMb * 1024 * 1024;
      // Old steps are forgotten first, but the latest can always be undone.
      while (done.length > 1 && (done.length > maxUndoSteps || bytes() > maxBytes)) done.shift();
    },
    undo: () => {
      const entry = done.pop();
      entry?.step.undo();
      if (entry) {
        entry.undoneAt = nextUndoOrder();
        undone.push(entry);
      }
      return entry?.step;
    },
    redo: () => {
      const entry = undone.pop();
      entry?.step.redo();
      if (entry) done.push(entry);
      return entry?.step;
    },
    canUndo: () => done.length > 0,
    canRedo: () => undone.length > 0,
    undoSeq: () => (done.length ? done[done.length - 1].seq : 0),
    redoOrder: () => (undone.length ? undone[undone.length - 1].undoneAt : 0),
  };
}
