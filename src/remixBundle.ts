// Full-fidelity Vivid Remix packaging, unpacking, and importing:
// preserves exact canvas dimensions, background, every layer's pixels, blend modes,
// opacity, visibility, alpha lock, clipping masks, text layers, and animation timelines.
import {
  THUMB_WIDTH,
  composeFrame,
  createCanvas,
  encode,
  fitted,
  loadFrame,
  saveFrame,
  type StoredLayer,
} from "./animationStore";
import { slidesOfPost, type CataloguePost } from "./catalogueApi";
import {
  addAnimation,
  addFullDrawing,
  isDrawing,
  isTransparent,
  loadItems,
  newId,
  setDrawingContent,
  type Drawing,
  type SavedLayer,
} from "./drawings";
import { behindColor } from "./exportSaved";
import { canvasPng, fileName, showNote } from "./imageExport";
import { drawLayersComposite, type BlendMode } from "./layerBlend";
import type { TextData } from "./textRender";

const MAX_REMIX_BYTES = 20 * 1024 * 1024; // 20 MiB

export interface RemixLayerData {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  image: string;
  text?: TextData;
  reference?: boolean;
  backgroundLayer?: boolean;
  blend?: BlendMode;
  alphaLock?: boolean;
  clipped?: boolean;
}

export interface RemixFrameData {
  id: string;
  hold: number;
  activeLayer: string;
  layers: RemixLayerData[];
}

export interface VividRemixBundle {
  format: "vivid-remix-v1";
  name: string;
  width: number;
  height: number;
  background: string;
  image: string;
  layers?: RemixLayerData[];
  activeLayer?: string;
  animation?: {
    fps: number;
    current: string;
    frames: RemixFrameData[];
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not encode layer"));
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob | null> {
  if (!dataUrl) return null;
  const res = await fetch(dataUrl);
  return res.blob();
}

async function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();
  return img;
}

function cloneSavedLayer(layer: SavedLayer): RemixLayerData {
  return {
    id: layer.id,
    name: layer.name,
    visible: layer.visible,
    opacity: layer.opacity,
    image: layer.image || "",
    ...(layer.text ? { text: { ...layer.text } } : {}),
    ...(layer.reference ? { reference: true } : {}),
    ...(layer.backgroundLayer ? { backgroundLayer: true } : {}),
    ...(layer.blend && layer.blend !== "normal" ? { blend: layer.blend } : {}),
    ...(layer.alphaLock ? { alphaLock: true } : {}),
    ...(layer.clipped ? { clipped: true } : {}),
  };
}

/** Packages a local drawing or animation (all layers, masks, blend modes, frames) for remixing. */
export async function packageDrawingForRemix(
  drawing: Drawing,
): Promise<{ blob: Blob; encoding: "gzip" | "identity"; byteSize: number }> {
  const background = drawing.background ?? "white";
  let bundle: VividRemixBundle;

  if (drawing.animation) {
    const frames: RemixFrameData[] = [];
    for (const entry of drawing.animation.frames) {
      const rec = await loadFrame(drawing.id, entry.id);
      const layers: RemixLayerData[] = [];
      if (rec) {
        for (const layer of rec.layers) {
          const image = layer.blob ? await blobToDataUrl(layer.blob) : "";
          layers.push({
            id: layer.id,
            name: layer.name,
            visible: layer.visible,
            opacity: layer.opacity,
            image,
            ...(layer.text ? { text: { ...layer.text } } : {}),
            ...(layer.reference ? { reference: true } : {}),
            ...(layer.backgroundLayer ? { backgroundLayer: true } : {}),
            ...(layer.blend && layer.blend !== "normal" ? { blend: layer.blend } : {}),
            ...(layer.alphaLock ? { alphaLock: true } : {}),
            ...(layer.clipped ? { clipped: true } : {}),
          });
        }
      }
      if (layers.length === 0) {
        layers.push({ id: newId(), name: "Layer 1", visible: true, opacity: 100, image: "" });
      }
      frames.push({
        id: entry.id,
        hold: entry.hold,
        activeLayer: rec?.activeLayer ?? layers[0].id,
        layers,
      });
    }
    bundle = {
      format: "vivid-remix-v1",
      name: drawing.name,
      width: drawing.width,
      height: drawing.height,
      background,
      image: drawing.image,
      animation: {
        fps: drawing.animation.fps,
        current: drawing.animation.current,
        frames,
      },
    };
  } else {
    const layers: RemixLayerData[] =
      drawing.layers && drawing.layers.length > 0
        ? drawing.layers.map(cloneSavedLayer)
        : [
            {
              id: newId(),
              name: "Layer 1",
              visible: true,
              opacity: 100,
              image: drawing.image.startsWith("data:image/svg+xml") ? "" : drawing.image,
            },
          ];
    bundle = {
      format: "vivid-remix-v1",
      name: drawing.name,
      width: drawing.width,
      height: drawing.height,
      background,
      image: drawing.image,
      layers,
      activeLayer: drawing.activeLayer ?? layers[layers.length - 1]?.id ?? layers[0].id,
    };
  }

  const jsonText = JSON.stringify(bundle);
  let blob: Blob;
  let encoding: "gzip" | "identity" = "identity";

  if (typeof CompressionStream === "function") {
    try {
      const rawStream = new Blob([jsonText]).stream();
      const compressed = rawStream.pipeThrough(new CompressionStream("gzip"));
      blob = await new Response(compressed).blob();
      blob = new Blob([blob], { type: "application/gzip" });
      encoding = "gzip";
    } catch {
      blob = new Blob([jsonText], { type: "application/json" });
      encoding = "identity";
    }
  } else {
    blob = new Blob([jsonText], { type: "application/json" });
  }

  if (blob.size > MAX_REMIX_BYTES) {
    throw new Error(
      `Project file (${(blob.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 20 MB remix limit. Turn off Allow Remixing to post as an image/GIF only.`,
    );
  }
  return { blob, encoding, byteSize: blob.size };
}

/** Downloads and unpacks a creator-approved remix bundle from the Catalogue API. */
export async function fetchRemixBundle(postId: string, slideIndex = 0): Promise<VividRemixBundle> {
  const response = await fetch(
    `/api/posts/${encodeURIComponent(postId)}/remix?slide=${Math.max(0, slideIndex)}`,
    {
      credentials: "same-origin",
    },
  );
  if (!response.ok) {
    let msg = `Could not download remix (${response.status})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) msg = payload.error;
    } catch {
      // ignore non-JSON error
    }
    throw new Error(msg);
  }

  const encHeader = response.headers.get("X-Vivid-Remix-Encoding") ?? "";
  const contentType = response.headers.get("Content-Type") ?? "";
  const isGzip = encHeader === "gzip" || contentType.includes("gzip");

  let text: string;
  if (isGzip && response.body && typeof DecompressionStream === "function") {
    const decompressed = response.body.pipeThrough(new DecompressionStream("gzip"));
    text = await new Response(decompressed).text();
  } else {
    text = await response.text();
  }

  const parsed = JSON.parse(text) as Partial<VividRemixBundle>;
  if (
    !parsed ||
    parsed.format !== "vivid-remix-v1" ||
    !Number.isFinite(parsed.width) ||
    !Number.isFinite(parsed.height)
  ) {
    throw new Error("Invalid Vivid remix project file.");
  }
  return parsed as VividRemixBundle;
}

function remapLayerIds(layers: RemixLayerData[], oldActive?: string) {
  const idMap = new Map<string, string>();
  const remapped: SavedLayer[] = layers.map((layer) => {
    const id = newId();
    idMap.set(layer.id, id);
    return {
      id,
      name: layer.name || "Layer",
      visible: layer.visible ?? true,
      opacity: typeof layer.opacity === "number" ? layer.opacity : 100,
      image: layer.image || "",
      ...(layer.text ? { text: { ...layer.text } } : {}),
      ...(layer.reference ? { reference: true } : {}),
      ...(layer.backgroundLayer ? { backgroundLayer: true } : {}),
      ...(layer.blend ? { blend: layer.blend } : {}),
      ...(layer.alphaLock ? { alphaLock: true } : {}),
      ...(layer.clipped ? { clipped: true } : {}),
    };
  });
  const activeLayer =
    (oldActive && idMap.get(oldActive)) ?? remapped[remapped.length - 1]?.id ?? remapped[0]?.id ?? newId();
  return { layers: remapped, activeLayer };
}

/** Creates a brand-new editable drawing or animation in the user's Dashboard from a remix bundle. */
export async function importRemixAsNewDrawing(
  bundle: VividRemixBundle,
  name: string,
): Promise<{ drawingId: string; layerCount: number; frameCount: number }> {
  const cleanName = name.trim().slice(0, 60) || `${bundle.name || "Artwork"} (Remix)`;
  const background = bundle.background || "white";

  if (bundle.animation && bundle.animation.frames.length > 0) {
    const drawingId = newId();
    const frameIdMap = new Map<string, string>();
    const timelineFrames: { id: string; hold: number }[] = [];
    const thumbSize = fitted(bundle.width, bundle.height, THUMB_WIDTH);
    const fill = isTransparent(background) ? undefined : behindColor(background);
    let maxLayers = 1;

    for (const frame of bundle.animation.frames) {
      const nextFrameId = newId();
      frameIdMap.set(frame.id, nextFrameId);
      timelineFrames.push({ id: nextFrameId, hold: Math.max(1, Math.round(frame.hold || 1)) });

      const { layers: mapped, activeLayer } = remapLayerIds(frame.layers, frame.activeLayer);
      maxLayers = Math.max(maxLayers, mapped.length);
      const storedLayers: StoredLayer[] = await Promise.all(
        mapped.map(async (layer) => ({
          id: layer.id,
          name: layer.name,
          visible: layer.visible,
          opacity: layer.opacity,
          ...(layer.text ? { text: layer.text } : {}),
          ...(layer.reference ? { reference: true } : {}),
          ...(layer.backgroundLayer ? { backgroundLayer: true } : {}),
          ...(layer.blend ? { blend: layer.blend } : {}),
          ...(layer.alphaLock ? { alphaLock: true } : {}),
          ...(layer.clipped ? { clipped: true } : {}),
          blob: await dataUrlToBlob(layer.image),
        })),
      );

      const thumbCanvas = await composeFrame(
        storedLayers.map((l) => ({ ...l, source: l.blob })),
        thumbSize.width,
        thumbSize.height,
        { background: fill },
      );
      const thumb = await encode(thumbCanvas, "image/png");
      await saveFrame(
        {
          drawing: drawingId,
          id: nextFrameId,
          layers: storedLayers,
          activeLayer,
          thumb,
        },
        false,
      );
    }

    const currentFrame = frameIdMap.get(bundle.animation.current) ?? timelineFrames[0].id;
    addAnimation({
      id: drawingId,
      name: cleanName,
      width: bundle.width,
      height: bundle.height,
      background,
      image: bundle.image,
      animation: {
        fps: bundle.animation.fps,
        current: currentFrame,
        frames: timelineFrames,
      },
    });
    return { drawingId, layerCount: maxLayers, frameCount: timelineFrames.length };
  }

  const rawLayers =
    bundle.layers && bundle.layers.length > 0
      ? bundle.layers
      : [{ id: newId(), name: "Layer 1", visible: true, opacity: 100, image: bundle.image }];
  const { layers, activeLayer } = remapLayerIds(rawLayers, bundle.activeLayer);
  const drawingId = addFullDrawing({
    name: cleanName,
    width: bundle.width,
    height: bundle.height,
    background,
    image: bundle.image,
    layers,
    activeLayer,
  });
  return { drawingId, layerCount: layers.length, frameCount: 0 };
}

async function fitLayerImageToCanvas(
  dataUrl: string,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Promise<string> {
  if (!dataUrl || (srcW === dstW && srcH === dstH)) return dataUrl;
  const img = await loadHtmlImage(dataUrl);
  const { canvas, context } = createCanvas(dstW, dstH);
  const scale = Math.min(dstW / srcW, dstH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (dstW - drawW) / 2;
  const dy = (dstH - drawH) / 2;
  context.drawImage(img, dx, dy, drawW, drawH);
  return canvas.toDataURL("image/png");
}

function fitTextToCanvas(
  text: TextData,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): TextData {
  if (srcW === dstW && srcH === dstH) return { ...text };
  const scale = Math.min(dstW / srcW, dstH / srcH);
  const offsetX = (dstW - srcW * scale) / 2;
  const offsetY = (dstH - srcH * scale) / 2;
  return {
    ...text,
    x: Math.round(text.x * scale + offsetX),
    y: Math.round(text.y * scale + offsetY),
    size: Math.max(8, Math.round(text.size * scale)),
    strokeWidth: Math.round(text.strokeWidth * scale),
  };
}

/** Appends every layer from a remix bundle (with blend modes, alpha lock, clipping, opacity, text) into an existing drawing. */
export async function importRemixLayersIntoDrawing(
  bundle: VividRemixBundle,
  targetDrawingId: string,
): Promise<{ drawingId: string; addedLayers: number }> {
  const target = loadItems().filter(isDrawing).find((d) => d.id === targetDrawingId);
  if (!target) throw new Error("Target drawing not found.");
  if (target.animation) throw new Error("Cannot merge layers into an animation timeline.");

  const srcLayers: RemixLayerData[] =
    bundle.layers && bundle.layers.length > 0
      ? bundle.layers
      : bundle.animation?.frames[0]?.layers ?? [
          { id: newId(), name: bundle.name || "Remix", visible: true, opacity: 100, image: bundle.image },
        ];

  const existingLayers: SavedLayer[] =
    target.layers && target.layers.length > 0
      ? target.layers.map((l) => ({ ...l }))
      : !target.image.startsWith("data:image/svg+xml")
        ? [{ id: newId(), name: "Layer 1", visible: true, opacity: 100, image: target.image }]
        : [];

  const importedLayers: SavedLayer[] = [];
  for (const layer of srcLayers) {
    const fittedImg = await fitLayerImageToCanvas(
      layer.image,
      bundle.width,
      bundle.height,
      target.width,
      target.height,
    );
    importedLayers.push({
      id: newId(),
      name: layer.name || "Remix Layer",
      visible: layer.visible ?? true,
      opacity: typeof layer.opacity === "number" ? layer.opacity : 100,
      image: fittedImg,
      ...(layer.text
        ? { text: fitTextToCanvas(layer.text, bundle.width, bundle.height, target.width, target.height) }
        : {}),
      ...(layer.reference ? { reference: true } : {}),
      ...(layer.backgroundLayer ? { backgroundLayer: true } : {}),
      ...(layer.blend ? { blend: layer.blend } : {}),
      ...(layer.alphaLock ? { alphaLock: true } : {}),
      ...(layer.clipped ? { clipped: true } : {}),
    });
  }

  if (importedLayers[0]) delete importedLayers[0].clipped;
  const combined = [...existingLayers, ...importedLayers];
  const bg = target.background ?? "white";

  // Render updated flattened thumbnail for Dashboard / Inspect
  const loaded = await Promise.all(
    combined.map(async (layer) => {
      if (!layer.visible || !layer.image) return null;
      const blob = await dataUrlToBlob(layer.image);
      return blob ? createImageBitmap(blob) : null;
    }),
  );
  const { canvas, context } = createCanvas(target.width, target.height);
  if (!isTransparent(bg)) {
    context.fillStyle = behindColor(bg);
    context.fillRect(0, 0, target.width, target.height);
  }
  drawLayersComposite(
    context,
    combined.map((layer, i) => ({
      visible: layer.visible,
      opacity: layer.opacity,
      blend: layer.blend,
      clipped: layer.clipped,
      source: loaded[i],
    })),
    target.width,
    target.height,
  );
  for (const bmp of loaded) bmp?.close();

  setDrawingContent(target.id, {
    image: canvas.toDataURL("image/png"),
    layers: combined,
    background: bg,
    activeLayer: importedLayers[importedLayers.length - 1]?.id ?? combined[combined.length - 1].id,
  });

  return { drawingId: target.id, addedLayers: importedLayers.length };
}

/** Downloads a creator-consented Catalogue post's slide artwork file to the user's device. */
export async function savePostArtworkFile(post: CataloguePost, slideIndex = 0): Promise<void> {
  if (!post.allowSave) {
    throw new Error("The creator has not enabled saving on this post.");
  }
  const slides = slidesOfPost(post);
  const slide = slides[slideIndex] ?? slides[0];
  const response = await fetch(
    `/api/posts/${encodeURIComponent(post.id)}/download?slide=${slide.index}`,
    {
      credentials: "same-origin",
    },
  );
  if (!response.ok) {
    let msg = "Could not download artwork.";
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) msg = payload.error;
    } catch {
      // ignore non-JSON
    }
    throw new Error(msg);
  }
  const blob = await response.blob();
  const mime = blob.type || "";
  const ext =
    mime === "image/gif" || slide.mediaType === "gif"
      ? "gif"
      : mime === "image/webp"
        ? "webp"
        : mime === "image/jpeg"
          ? "jpg"
          : mime === "video/webm"
            ? "webm"
            : mime === "video/mp4"
              ? "mp4"
              : "png";
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const label = slide.name || post.title;
  link.download = `${fileName(label)}.${ext}`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  showNote(`Saved "${label}"`);
}

/** Copies a creator-consented Catalogue post's slide image to the clipboard as PNG (gesture-safe). */
export function copyPostArtworkImage(post: CataloguePost, slideIndex = 0): Promise<void> {
  if (!post.allowCopy) {
    return Promise.reject(new Error("The creator has not enabled copying on this post."));
  }
  const slides = slidesOfPost(post);
  const slide = slides[slideIndex] ?? slides[0];
  const pngPromise = (async () => {
    const response = await fetch(
      `/api/posts/${encodeURIComponent(post.id)}/copy?slide=${slide.index}`,
      {
        credentials: "same-origin",
      },
    );
    if (!response.ok) {
      let msg = "Could not fetch artwork image.";
      try {
        const payload = (await response.json()) as { error?: string };
        if (payload?.error) msg = payload.error;
      } catch {
        // ignore non-JSON
      }
      throw new Error(msg);
    }
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    const { canvas, context } = createCanvas(bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvasPng(canvas);
  })();
  return navigator.clipboard.write([new ClipboardItem({ "image/png": pngPromise })]);
}
