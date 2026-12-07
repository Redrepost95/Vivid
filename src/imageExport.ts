// Getting a picture out of Vivid: onto the clipboard, or into a file.
import { getSettings } from "./appSettings";
import type { Drawing } from "./drawings";

/** A drawing's picture as a PNG at its full size. */
export async function pngOf(drawing: Drawing): Promise<Blob> {
  const image = new Image();
  image.src = drawing.image;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = drawing.width;
  canvas.height = drawing.height;
  canvas.getContext("2d")!.drawImage(image, 0, 0, drawing.width, drawing.height);
  return canvasPng(canvas);
}

export const canvasPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the picture"))),
      "image/png",
    );
  });

/** A name that is safe to use for a file. */
export const fileName = (name: string) =>
  name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "") || "drawing";

/** Hands a picture to the browser to save as a file. */
export function savePng(blob: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${fileName(name)}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Puts a drawing's picture on the clipboard, to paste into other apps. */
export function copyImage(drawing: Drawing): Promise<void> {
  // The picture is handed over as a promise, so the browser still sees the click.
  return navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(drawing) })]);
}

/** A short note at the bottom of the window that goes away by itself. */
export function showNote(text: string): void {
  if (!getSettings().touch.showToasts) return;
  document.querySelector(".note-toast")?.remove();
  const note = document.createElement("div");
  note.className = "note-toast";
  note.setAttribute("role", "status");
  note.textContent = text;
  document.body.append(note);
  window.setTimeout(() => note.remove(), 1800);
}
