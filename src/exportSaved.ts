// Shared export runners used by the canvas editor, inspect viewer, and dashboard menu.
import { composeFrame, createCanvas, loadFrame, piecesOf, type Piece } from "./animationStore";
import { isTransparent, type Drawing } from "./drawings";
import { openExportDialog } from "./exportDialog";
import { exportAnimatedGif } from "./exportGif";
import { renderExport, saveAs, type ExportOptions } from "./exportImage";
import { exportPsd, exportZip, safeArchiveName, type ExportLayer } from "./exportLayers";
import { exportVideo } from "./exportVideo";
import { canvasPng, showNote } from "./imageExport";
import { drawText } from "./textRender";

export interface AnimationExportSource {
  frames: { id: string; hold: number }[];
  fps: number;
  background?: string;
  framePieces: (id: string) => Promise<Piece[]>;
  frameLayers: (id: string) => Promise<(ExportLayer & { reference?: boolean })[]>;
  beforeExport?: () => void;
}

export interface ArtworkExportTarget {
  name: string;
  width: number;
  height: number;
  background: string;
  options: ExportOptions;
  /** The current picture with no solid backdrop (see-through background if any). */
  picture: () => Promise<HTMLCanvasElement> | HTMLCanvasElement;
  layers: () => Promise<ExportLayer[]> | ExportLayer[];
  animation?: AnimationExportSource;
}

export function behindColor(background = "white"): string {
  return isTransparent(background) || background === "white" ? "#ffffff" : background;
}

export function flattenCanvas(
  base: HTMLCanvasElement,
  width: number,
  height: number,
  fill?: string,
): HTMLCanvasElement {
  if (!fill) return base;
  const copy = createCanvas(width, height);
  copy.context.fillStyle = fill;
  copy.context.fillRect(0, 0, width, height);
  copy.context.drawImage(base, 0, 0, width, height);
  return copy.canvas;
}

async function canvasPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Uint8Array(await (await canvasPng(canvas)).arrayBuffer());
}

function layerFilename(index: number, name: string): string {
  return `${String(index + 1).padStart(2, "0")}_${safeArchiveName(name, `Layer_${index + 1}`)}.png`;
}

/** Runs the chosen export (flat image, PSD, ZIP, GIF, or Video) and saves it to disk. */
export function runArtworkExport({
  name,
  width,
  height,
  background,
  options,
  picture,
  layers,
  animation,
}: ArtworkExportTarget): void {
  const behind = behindColor(background);

  const make = async (): Promise<Blob> => {
    if (options.type === "psd") {
      const bg = options.transparent ? undefined : behind;
      const layerList = await layers();
      const merged = flattenCanvas(await picture(), width, height, bg);
      return exportPsd(width, height, merged, layerList, bg);
    }

    if (options.type === "zip") {
      const entries: { name: string; data: Uint8Array }[] = [];
      if (animation) {
        animation.beforeExport?.();
        const { frames, background: animBg, frameLayers } = animation;
        const pad = Math.max(3, String(frames.length).length);
        for (let i = 0; i < frames.length; i++) {
          const folder = `frame_${String(i + 1).padStart(pad, "0")}`;
          const list = await frameLayers(frames[i].id);
          const rendered = await composeFrame(
            list.map((layer) => ({
              visible: layer.visible,
              opacity: layer.opacity,
              blend: layer.blend,
              clipped: layer.clipped,
              reference: layer.reference,
              source: layer.canvas,
            })),
            width,
            height,
            { background: animBg },
          );
          entries.push({ name: `${folder}.png`, data: await canvasPngBytes(rendered) });
          for (let j = 0; j < list.length; j++) {
            entries.push({
              name: `${folder}/${layerFilename(j, list[j].name)}`,
              data: await canvasPngBytes(list[j].canvas),
            });
          }
        }
      } else {
        const list = await layers();
        for (let j = 0; j < list.length; j++) {
          entries.push({
            name: layerFilename(j, list[j].name),
            data: await canvasPngBytes(list[j].canvas),
          });
        }
        entries.push({
          name: "composite.png",
          data: await canvasPngBytes(
            flattenCanvas(await picture(), width, height, isTransparent(background) ? undefined : behind),
          ),
        });
      }
      return exportZip(entries);
    }

    if (options.type === "gif") {
      if (!animation) throw new Error("Only animations can export as GIF");
      animation.beforeExport?.();
      const { frames, fps, background: animBg, framePieces } = animation;
      const gifBg = options.transparent ? undefined : animBg ?? "#ffffff";
      const gifFrames = [];
      for (const frame of frames) {
        const rendered = await composeFrame(await framePieces(frame.id), width, height, {
          background: gifBg,
        });
        gifFrames.push({ canvas: rendered, delayCs: (frame.hold * 100) / fps });
      }
      return exportAnimatedGif(width, height, options.transparent, gifFrames);
    }

    if (options.type === "video") {
      if (!animation) throw new Error("Only animations can export as video");
      animation.beforeExport?.();
      const { frames, fps, background: animBg, framePieces } = animation;
      const videoBg = animBg ?? "#ffffff";
      return exportVideo({
        width,
        height,
        frameCount: frames.length,
        renderFrame: async (index) =>
          composeFrame(await framePieces(frames[index].id), width, height, {
            background: videoBg,
          }),
        delayMs: (index) => (frames[index].hold * 1000) / fps,
        background: videoBg,
        onProgress: (current, total) => {
          if (current === 1 || current === total || current % 10 === 0) {
            showNote(`Recording video… (${current}/${total})`);
          }
        },
      });
    }

    return renderExport(await picture(), behind, options);
  };

  saveAs(name, options.type, make, () => showNote("Saving…")).then(
    (file) => file && showNote(`Saved ${file}`),
    (error) => {
      console.error(error);
      showNote(`Couldn't export: ${error instanceof Error ? error.message : error}`);
    },
  );
}

async function decodeUrl(url: string, width: number, height: number): Promise<HTMLCanvasElement> {
  const { canvas, context } = createCanvas(width, height);
  if (!url) return canvas;
  const image = new Image();
  image.src = url;
  await image.decode();
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

/** Decodes every saved layer of a still drawing so inspect/dashboard exports keep all layers. */
export async function drawingLayersOf(drawing: Drawing): Promise<ExportLayer[]> {
  const { width, height } = drawing;
  if (!drawing.layers?.length) {
    return [
      {
        name: "Layer 1",
        visible: true,
        opacity: 100,
        canvas: await decodeUrl(drawing.image, width, height),
      },
    ];
  }
  return Promise.all(
    drawing.layers.map(async (saved) => {
      let canvas: HTMLCanvasElement;
      if (saved.image) canvas = await decodeUrl(saved.image, width, height);
      else if (saved.text) {
        const created = createCanvas(width, height);
        drawText(created.context, saved.text);
        canvas = created.canvas;
      } else {
        canvas = createCanvas(width, height).canvas;
      }
      return {
        name: saved.name,
        visible: saved.visible,
        opacity: saved.opacity,
        blend: saved.blend,
        clipped: saved.clipped,
        canvas,
      };
    }),
  );
}

async function compositeLayerList(
  layers: ExportLayer[],
  width: number,
  height: number,
): Promise<HTMLCanvasElement> {
  return composeFrame(
    layers.map((layer) => ({
      visible: layer.visible,
      opacity: layer.opacity,
      blend: layer.blend,
      clipped: layer.clipped,
      source: layer.canvas,
    })),
    width,
    height,
  );
}

/** Opens the studio Export popup for a saved drawing or animation (e.g. from Inspect or Dashboard). */
export function openSavedDrawingExport(
  drawing: Drawing,
  frameIndex = 0,
  mode?: "image" | "video",
): void {
  const { width, height, animation } = drawing;
  const background = drawing.background ?? "white";
  const transparent = isTransparent(background);

  if (!animation) {
    let cachedLayers: Promise<ExportLayer[]> | null = null;
    const layers = () => (cachedLayers ??= drawingLayersOf(drawing));
    openExportDialog({
      width,
      height,
      transparent,
      title: mode === "image" ? "Export image" : undefined,
      onSave: (options) =>
        runArtworkExport({
          name: drawing.name,
          width,
          height,
          background,
          options,
          layers,
          picture: async () => compositeLayerList(await layers(), width, height),
        }),
    });
    return;
  }

  const safeIndex = Math.min(Math.max(0, frameIndex), animation.frames.length - 1);
  const selectedId = animation.frames[safeIndex]?.id ?? animation.frames[0]?.id;
  const animBg = transparent ? undefined : behindColor(background);

  const frameLayers = async (id: string) => {
    const record = await loadFrame(drawing.id, id);
    if (!record) return [];
    return Promise.all(
      record.layers.map(async (layer) => {
        const { canvas, context } = createCanvas(width, height);
        if (layer.blob) {
          const bmp = await createImageBitmap(layer.blob);
          context.drawImage(bmp, 0, 0, width, height);
          bmp.close();
        } else if (layer.text) {
          drawText(context, layer.text);
        }
        return {
          name: layer.name,
          visible: layer.visible,
          opacity: layer.opacity,
          blend: layer.blend,
          clipped: layer.clipped,
          reference: layer.reference,
          canvas,
        };
      }),
    );
  };

  const framePieces = async (id: string) => {
    const record = await loadFrame(drawing.id, id);
    return record ? piecesOf(record) : [];
  };

  const formats =
    mode === "image"
      ? (["png", "jpeg", "webp", "psd"] as const)
      : mode === "video"
        ? (["video", "gif", "zip"] as const)
        : undefined;

  openExportDialog({
    width,
    height,
    transparent,
    animated: mode !== "image",
    formats: formats ? [...formats] : undefined,
    initialType: mode === "video" ? "video" : undefined,
    title: mode === "image" ? "Export image" : mode === "video" ? "Export video" : undefined,
    selectedFrame: { index: safeIndex, total: animation.frames.length },
    onSave: (options) =>
      runArtworkExport({
        name: drawing.name,
        width,
        height,
        background,
        options,
        layers: () => (selectedId ? frameLayers(selectedId) : []),
        picture: async () =>
          composeFrame(selectedId ? await framePieces(selectedId) : [], width, height),
        animation: {
          frames: animation.frames,
          fps: animation.fps,
          background: animBg,
          framePieces,
          frameLayers,
        },
      }),
  });
}
