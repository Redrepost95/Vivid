// Starting a new, empty animation.
import { saveFrame } from "./animationStore";
import { addAnimation, blankImage, newId } from "./drawings";
import type { NewDrawing } from "./newDrawingDialog";

/** Resolves to the new animation's id once its first frame is stored. */
export async function createAnimation(
  { name, width, height, fps, background }: NewDrawing,
  folderId?: string,
): Promise<string> {
  const id = newId();
  const frame = newId();
  const layer = newId();
  await saveFrame(
    {
      drawing: id,
      id: frame,
      layers: [{ id: layer, name: "Layer 1", visible: true, opacity: 100, blob: null }],
      activeLayer: layer,
      thumb: null,
    },
    false,
  );
  return addAnimation({
    id,
    name,
    width,
    height,
    folderId,
    background: background ?? "white",
    image: blankImage(width, height),
    animation: { fps, frames: [{ id: frame, hold: 1 }], current: frame },
  });
}
