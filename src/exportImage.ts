// Turning a drawing into a file: PNG, JPEG, WebP, GIF, Video, PSD, or ZIP.
import { getSettings } from "./appSettings";
import { preferredVideoFormat } from "./exportVideo";
import { canvasPng, fileName } from "./imageExport";

export type ImageType = "png" | "jpeg" | "webp";
export type ExportType = ImageType | "gif" | "video" | "psd" | "zip";

export const IMAGE_TYPES: Record<ImageType, { label: string; extension: string }> = {
  png: { label: "PNG", extension: ".png" },
  jpeg: { label: "JPEG", extension: ".jpg" },
  webp: { label: "WebP", extension: ".webp" },
};

export const EXPORT_TYPES: Record<
  ExportType,
  { label: string; extension: string; mime: string; description: string }
> = {
  png: { label: "PNG", extension: ".png", mime: "image/png", description: "PNG image" },
  jpeg: { label: "JPEG", extension: ".jpg", mime: "image/jpeg", description: "JPEG image" },
  webp: { label: "WebP", extension: ".webp", mime: "image/webp", description: "WebP image" },
  gif: { label: "GIF", extension: ".gif", mime: "image/gif", description: "Animated GIF" },
  video: {
    label: "Video",
    extension: ".webm",
    mime: "video/webm",
    description: "Video file",
  },
  psd: {
    label: "PSD",
    extension: ".psd",
    mime: "image/vnd.adobe.photoshop",
    description: "Photoshop / Krita document",
  },
  zip: {
    label: "ZIP",
    extension: ".zip",
    mime: "application/zip",
    description: "ZIP archive",
  },
};

export interface ExportOptions {
  type: ExportType;
  transparent: boolean;
  /** Super-resolution: twice as wide and as tall. */
  double: boolean;
  gray: boolean;
}

/** The largest picture, in pixels, that doubling may make. */
const MAX_DOUBLED = 8192 * 8192;
const QUALITY = 0.95;

export const canDouble = (width: number, height: number) =>
  width * height * 4 <= MAX_DOUBLED && Math.max(width, height) * 2 <= 16384;

declare global {
  interface Window {
    showSaveFilePicker?: (options?: {
      id?: string;
      suggestedName?: string;
      types?: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<FileSystemFileHandle>;
  }
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve));

/** How much a pixel `x` pixels away counts, by the sharp "Lanczos 3" measure. */
function lanczos(x: number): number {
  if (x === 0) return 1;
  if (Math.abs(x) >= 3) return 0;
  const at = Math.PI * x;
  return (3 * Math.sin(at) * Math.sin(at / 3)) / (at * at);
}

// Doubling only ever asks for points a quarter or three quarters of the way between
// two pixels, so the weights of the six nearest are worked out once for each.
const WEIGHTS = [0.75, 0.25].map((fraction) => {
  const raw = [-2, -1, 0, 1, 2, 3].map((k) => lanczos(fraction - k));
  const total = raw.reduce((sum, weight) => sum + weight, 0);
  return raw.map((weight) => weight / total);
});

/** The picture at twice the size, enlarged so that edges stay sharp. */
export async function doubleSize(source: ImageData): Promise<ImageData> {
  const { width, height, data } = source;
  const wide = width * 2;
  const result = new ImageData(wide, height * 2);
  const out = result.data;
  const clamp = (value: number, max: number) => (value < 0 ? 0 : value > max ? max : value);

  /** Rows already widened, as colour times opacity so clear pixels don't tint others. */
  const rows = new Map<number, Float32Array>();
  const widened = (y: number): Float32Array => {
    let row = rows.get(y);
    if (row) return row;
    row = new Float32Array(wide * 4);
    for (let x = 0; x < wide; x++) {
      const weights = WEIGHTS[x & 1];
      const base = (x >> 1) - (x & 1 ? 0 : 1);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < 6; k++) {
        const i = (y * width + clamp(base + k - 2, width - 1)) * 4;
        const alpha = data[i + 3] * weights[k];
        r += data[i] * alpha;
        g += data[i + 1] * alpha;
        b += data[i + 2] * alpha;
        a += alpha;
      }
      row[x * 4] = r;
      row[x * 4 + 1] = g;
      row[x * 4 + 2] = b;
      row[x * 4 + 3] = a;
    }
    rows.set(y, row);
    // Only the last few are ever needed again.
    if (rows.size > 8) rows.delete(rows.keys().next().value!);
    return row;
  };

  for (let y = 0; y < height * 2; y++) {
    const [w0, w1, w2, w3, w4, w5] = WEIGHTS[y & 1];
    const base = (y >> 1) - (y & 1 ? 0 : 1);
    const [a, b, c, d, e, f] = [-2, -1, 0, 1, 2, 3].map((k) =>
      widened(clamp(base + k, height - 1)),
    );
    for (let i = y * wide * 4, n = 0; n < wide * 4; n += 4, i += 4) {
      const mix = (j: number) =>
        a[j] * w0 + b[j] * w1 + c[j] * w2 + d[j] * w3 + e[j] * w4 + f[j] * w5;
      const alpha = mix(n + 3);
      if (alpha <= 0) continue;
      out[i] = mix(n) / alpha;
      out[i + 1] = mix(n + 1) / alpha;
      out[i + 2] = mix(n + 2) / alpha;
      out[i + 3] = alpha;
    }
    if (y % 256 === 255) await pause(); // lets the screen keep up
  }
  return result;
}

const brightness = (data: Uint8ClampedArray, i: number) =>
  Math.round(data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722);

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** One labelled, check-summed block of a PNG file. */
function chunk(type: string, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(body.length + 8, crc32(out, 4, body.length + 8));
  return out;
}

/**
 * A true 8-bit grayscale PNG, with 8 bits of opacity too if asked. The browser can only
 * write colour ones, so this writes the file itself.
 */
export async function grayPng(image: ImageData, withAlpha: boolean): Promise<Blob> {
  const { width, height, data } = image;
  const channels = withAlpha ? 2 : 1;
  const stride = width * channels;
  const raw = new Uint8Array((stride + 1) * height);
  let above = new Uint8Array(stride);
  let line = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      line[x * channels] = brightness(data, i);
      if (withAlpha) line[x * channels + 1] = data[i + 3];
    }
    // Each byte is stored as its difference from a guess based on its neighbours
    // (PNG's "Paeth" filter), which compresses far better.
    const start = y * (stride + 1);
    raw[start] = 4;
    for (let n = 0; n < stride; n++) {
      const left = n >= channels ? line[n - channels] : 0;
      const up = above[n];
      const corner = n >= channels ? above[n - channels] : 0;
      const guess = left + up - corner;
      const dl = Math.abs(guess - left);
      const du = Math.abs(guess - up);
      const dc = Math.abs(guess - corner);
      const predicted = dl <= du && dl <= dc ? left : du <= dc ? up : corner;
      raw[start + 1 + n] = line[n] - predicted;
    }
    [above, line] = [line, above];
    if (y % 512 === 511) await pause();
  }

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bits per channel
  header[9] = withAlpha ? 4 : 0; // grayscale, with or without opacity

  const packed = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"));
  const body = new Uint8Array(await new Response(packed).arrayBuffer());
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Blob(
    [signature, chunk("IHDR", header), chunk("IDAT", body), chunk("IEND", new Uint8Array(0))],
    { type: "image/png" },
  );
}

/**
 * Makes the file's contents. `picture` holds the layers on a see-through canvas, and
 * `background` the colour to put behind them when it isn't to stay see-through.
 */
export async function renderExport(
  picture: HTMLCanvasElement,
  background: string,
  { type, transparent, double, gray }: ExportOptions,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const seeThrough = transparent && type !== "jpeg";
  if (!seeThrough) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(picture, 0, 0);

  let image: ImageData | null = null;
  if (double || gray) {
    image = context.getImageData(0, 0, canvas.width, canvas.height);
    if (double) image = await doubleSize(image);
    if (gray && type === "png") return grayPng(image, seeThrough);
    if (gray) {
      const { data } = image;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = data[i + 1] = data[i + 2] = brightness(data, i);
      }
    }
    canvas.width = image.width;
    canvas.height = image.height;
    context.putImageData(image, 0, 0);
  }

  const imageType = type as ImageType;
  if (imageType === "png") return canvasPng(canvas);
  return new Promise((resolve, reject) => {
    const mime = `image/${imageType}`;
    canvas.toBlob(
      (blob) => {
        // A browser that can't write this type quietly hands back a PNG instead.
        if (blob?.type === mime) resolve(blob);
        else reject(new Error(`This browser can't save ${IMAGE_TYPES[imageType].label} files`));
      },
      mime,
      getSettings().export.lossyQuality / 100 || QUALITY,
    );
  });
}

const GALLERY_MEDIA = new Set<ExportType>(["png", "jpeg", "webp", "gif", "video"]);

const isMobileMedia = () =>
  window.matchMedia("(pointer: coarse)").matches ||
  /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

function downloadBlob(blob: Blob, suggestedName: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = suggestedName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Studio fallback modal so iOS Photos Share Sheet runs inside a fresh user tap when encoding delayed. */
function openMobileSaveSheet(
  blob: Blob,
  file: File,
  suggestedName: string,
  mime: string,
  canShare: boolean,
): Promise<string | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const dialog = document.createElement("dialog");
    dialog.className = "modal";
    dialog.setAttribute("aria-label", "Save to Photos");

    const title = document.createElement("h2");
    title.className = "modal-title";
    title.textContent = mime.startsWith("video/") ? "Save Video to Photos" : "Save Image to Photos";

    const body = document.createElement("div");
    body.className = "mobile-save-body";

    const stage = document.createElement("div");
    stage.className = "mobile-save-stage";
    if (mime.startsWith("video/")) {
      const video = document.createElement("video");
      video.src = url;
      video.controls = true;
      video.playsInline = true;
      video.muted = true;
      video.loop = true;
      video.autoplay = true;
      stage.append(video);
    } else {
      const img = document.createElement("img");
      img.src = url;
      img.alt = suggestedName;
      stage.append(img);
    }

    const hint = document.createElement("p");
    hint.className = "note";
    hint.textContent = canShare
      ? mime.startsWith("video/")
        ? 'Tap "Save to Photos" below, then choose "Save Video" in the Share menu.'
        : 'Tap "Save to Photos" below (choose "Save Image"), or press and hold the image.'
      : mime.startsWith("video/")
        ? "Download the file below, or open it from Downloads and tap Save Video."
        : 'Press and hold the image above and tap "Save to Photos", or download the file below.';
    body.append(stage, hint);

    const footer = document.createElement("footer");
    footer.className = "modal-footer mobile-save-actions";

    let done = false;
    const finish = (result: string | null) => {
      if (done) return;
      done = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve(result);
    };

    if (canShare) {
      const shareBtn = document.createElement("button");
      shareBtn.type = "button";
      shareBtn.className = "button install-cta";
      shareBtn.textContent = "Save to Photos";
      shareBtn.addEventListener("click", () => {
        navigator.share({ files: [file], title: suggestedName }).then(
          () => finish(suggestedName),
          (error) => {
            if ((error as Error)?.name === "AbortError") return finish(null);
            // If native share failed cleanly, fall back to direct download.
            downloadBlob(blob, suggestedName);
            finish(suggestedName);
          },
        );
      });
      footer.append(shareBtn);
    }

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "button";
    dlBtn.textContent = "Download";
    dlBtn.addEventListener("click", () => {
      downloadBlob(blob, suggestedName);
      finish(suggestedName);
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "button";
    closeBtn.textContent = "Cancel";
    closeBtn.addEventListener("click", () => finish(null));

    footer.append(dlBtn, closeBtn);
    dialog.append(title, body, footer);
    dialog.addEventListener("close", () => finish(null));
    document.body.append(dialog);
    dialog.showModal();
  });
}

async function deliverMobileExport(
  blob: Blob,
  suggestedName: string,
  mime: string,
  quickShare: boolean,
): Promise<string | null> {
  const file = new File([blob], suggestedName, { type: mime });
  let canShare = false;
  try {
    canShare =
      typeof navigator.share === "function" &&
      typeof navigator.canShare === "function" &&
      navigator.canShare({ files: [file] });
  } catch {
    canShare = false;
  }

  if (quickShare && canShare) {
    try {
      await navigator.share({ files: [file], title: suggestedName });
      return suggestedName;
    } catch (error) {
      if ((error as Error)?.name === "AbortError") return null;
      // NotAllowedError (transient user activation expired while encoding) -> show tap sheet.
    }
  }
  return openMobileSaveSheet(blob, file, suggestedName, mime, canShare);
}

function resolvedFileDetails(
  blob: Blob,
  name: string,
  type: ExportType,
  extension: string,
  mime: string,
) {
  const cleanMime = (blob.type || mime).split(";")[0].trim() || mime;
  const actualExt =
    type === "video"
      ? cleanMime.includes("mp4")
        ? ".mp4"
        : cleanMime.includes("webm")
          ? ".webm"
          : extension
      : extension;
  return { cleanMime, finalName: `${fileName(name)}${actualExt}` };
}

/**
 * Asks where to save, then writes what `make` returns. Resolves to the file's name, or
 * null if the user backed out. Must be called straight from a click or key press.
 */
export async function saveAs(
  name: string,
  type: ExportType,
  make: () => Promise<Blob>,
  onWorking: () => void,
): Promise<string | null> {
  const video = type === "video" ? preferredVideoFormat() : null;
  const { extension, mime, description } = video
    ? { extension: video.extension, mime: video.baseMime, description: `${video.label} video` }
    : EXPORT_TYPES[type];
  const suggestedName = `${fileName(name)}${extension}`;

  const fallbackSave = (blob: Blob) => {
    const { cleanMime, finalName } = resolvedFileDetails(blob, name, type, extension, mime);
    if (isMobileMedia() && GALLERY_MEDIA.has(type)) {
      const quickShare = type === "png" || type === "jpeg" || type === "webp";
      return deliverMobileExport(blob, finalName, cleanMime, quickShare);
    }
    downloadBlob(blob, finalName);
    return Promise.resolve(finalName);
  };

  if (!window.showSaveFilePicker) {
    // No desktop save picker here: on phones/tablets route images/GIFs/videos to Photos/Share.
    onWorking();
    const blob = await make();
    if (!blob.size) throw new Error("The saved file was empty");
    return fallbackSave(blob);
  }

  let file: FileSystemFileHandle | null = null;
  const askedAt = performance.now();
  try {
    file = await window.showSaveFilePicker({
      id: "vivid-export",
      suggestedName,
      types: [{ description, accept: { [mime]: [extension] } }],
    });
  } catch (error) {
    // A real Cancel click takes human time; an instant AbortError or security error means
    // the browser pane blocked the native picker, so fall back to downloading directly.
    if ((error as Error).name === "AbortError" && performance.now() - askedAt >= 150) return null;
  }
  onWorking();
  const blob = await make();
  if (!blob.size) throw new Error("The saved file was empty");
  const { finalName } = resolvedFileDetails(blob, name, type, extension, mime);
  if (!file) return fallbackSave(blob);
  try {
    const writer = await file.createWritable();
    await writer.write(blob);
    await writer.close();
    return file.name;
  } catch {
    downloadBlob(blob, finalName);
    return finalName;
  }
}
