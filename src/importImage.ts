// Starting a project from a picture on the PC: the drawing takes the picture's size and
// name, with the picture as its first layer.
import { addPictureDrawing } from "./drawings";

/** Longer sides than this are shrunk, as every layer is held in memory at full size. */
const MAX_SIDE = 8192;

/** Opens the file window and resolves to the pictures chosen. */
export function pickImages(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none";
    let done = false;
    const settle = (files: File[]) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => settle([...(input.files ?? [])]));
    input.addEventListener("cancel", () => settle([]));
    document.body.append(input);
    input.click();
  });
}

export interface Imported {
  /** Set if the picture was too big and had to be shrunk. */
  shrunk: boolean;
}

async function decodePicture(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return {
      source: bmp,
      width: bmp.width,
      height: bmp.height,
      close: () => bmp.close(),
    };
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
      return {
        source: img,
        width: img.naturalWidth || img.width || 1024,
        height: img.naturalHeight || img.height || 1024,
        close: () => URL.revokeObjectURL(url),
      };
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  }
}

/** Makes a drawing from a picture file. Throws if it isn't a picture. */
export async function importImage(
  file: File,
  folderId?: string,
  customName?: string,
): Promise<Imported> {
  // Respects the way round a camera says a photo should be, falling back to <img> for SVGs/etc.
  const picture = await decodePicture(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingQuality = "high";
  context.drawImage(picture.source, 0, 0, width, height);
  picture.close();

  const { data } = context.getImageData(0, 0, width, height);
  let seeThrough = false;
  for (let i = 3; i < data.length && !seeThrough; i += 4) seeThrough = data[i] < 255;

  const fallbackName = file.name.replace(/\.[^.]+$/, "").trim() || "Untitled";
  addPictureDrawing({
    name: (customName?.trim() || fallbackName).slice(0, 60),
    width,
    height,
    image: canvas.toDataURL("image/png"),
    // A see-through picture keeps its gaps, shown over a checkerboard.
    background: seeThrough ? "light" : "white",
    folderId,
  });
  return { shrunk: scale < 1 };
}
