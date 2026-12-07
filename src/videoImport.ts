// Chopping a video or GIF into the frames of a new animation, to draw over. Each frame
// gets the picture on a locked-to-trace "Video" layer with an empty layer above it.
import {
  composeFrame,
  createCanvas,
  deleteAnimation,
  encode,
  fitted,
  saveFrame,
  THUMB_WIDTH,
} from "./animationStore";
import { addAnimation, newId } from "./drawings";
import { decodeGif } from "./gifDecode";

/** The most frames one import may make. */
export const MAX_FRAMES = 900;

export interface VideoSource {
  width: number;
  height: number;
  /** Seconds. */
  duration: number;
  /** A sensible frame rate to suggest. */
  fps: number;
  /** Whether parts can be see-through, as in some GIFs. */
  gif: boolean;
  /** The picture showing at a moment. Only good until the next call. */
  frameAt: (seconds: number, signal?: AbortSignal) => Promise<CanvasImageSource>;
  close: () => void;
}

/** Waits for an event, giving up if the file turns out to be unreadable or cancelled. */
function when(
  video: HTMLVideoElement,
  event: string,
  signal?: AbortSignal,
  timeoutMs = 30_000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const done = new AbortController();
    const timer = window.setTimeout(() => {
      done.abort();
      reject(new Error("The video stopped responding"));
    }, timeoutMs);
    const finish = (settle: () => void) => () => {
      window.clearTimeout(timer);
      done.abort();
      settle();
    };
    video.addEventListener(event, finish(resolve), { signal: done.signal });
    video.addEventListener(
      "error",
      finish(() => reject(new Error("This browser can't play that kind of video (try MP4 or MOV)"))),
      { signal: done.signal },
    );
    signal?.addEventListener(
      "abort",
      finish(() => reject(new DOMException("Aborted", "AbortError"))),
      { signal: done.signal },
    );
  });
}

async function openVideo(file: File): Promise<VideoSource> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");
  video.preload = "auto";
  // WebKit/iOS Safari requires the <video> in the live document to decode & seek frames cleanly.
  video.style.cssText = "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none";
  document.body.append(video);

  const url = URL.createObjectURL(file);
  const close = () => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  };
  try {
    const meta = when(video, "loadedmetadata");
    video.src = url;
    video.load();
    await meta;
    // Some recordings don't say how long they are until asked for their end.
    if (video.duration === Infinity) {
      const sought = when(video, "seeked");
      video.currentTime = 1e9;
      await sought;
    }
    if (!video.videoWidth || !Number.isFinite(video.duration) || video.duration <= 0) {
      throw new Error("There is no picture in that file");
    }
    // Kick iOS Safari hardware decoder cleanly without blocking the Import modal on lazy preload.
    if (video.readyState < 2) {
      try {
        await video.play();
        video.pause();
      } catch {
        // Seek inside frameAt() decodes lazily after user confirms Import.
      }
    }
  } catch (error) {
    close();
    throw error;
  }
  return {
    width: video.videoWidth,
    height: video.videoHeight,
    duration: video.duration,
    fps: 12,
    gif: false,
    close,
    frameAt: async (seconds, signal) => {
      const at = Math.max(0, Math.min(seconds, Math.max(0, video.duration - 0.001)));
      if (Math.abs(video.currentTime - at) > 1e-4) {
        const sought = when(video, "seeked", signal);
        video.currentTime = at;
        await sought;
      }
      if (video.readyState < 2) await when(video, "canplay", signal);
      // Let iOS Safari / Chromium commit the newly sought video frame texture before drawImage.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return video;
    },
  };
}

async function openGif(file: File): Promise<VideoSource> {
  const buffer = await file.arrayBuffer();
  if ("ImageDecoder" in window) {
    try {
      const decoder = new ImageDecoder({ data: buffer, type: "image/gif" });
      await decoder.tracks.ready;
      await decoder.completed;
      const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
      if (!count) {
        decoder.close();
        throw new Error("There is no picture in that file");
      }

      /** When each of the GIF's frames comes up, in seconds. */
      const starts: number[] = [];
      let duration = 0;
      let width = 0;
      let height = 0;
      for (let i = 0; i < count; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        starts.push(duration);
        duration += (image.duration || 100_000) / 1e6;
        width = image.displayWidth;
        height = image.displayHeight;
        image.close();
      }

      let held: { index: number; image: VideoFrame } | null = null;
      return {
        width,
        height,
        duration,
        fps: Math.min(60, Math.max(1, Math.round(count / duration))),
        gif: true,
        close: () => {
          held?.image.close();
          decoder.close();
        },
        frameAt: async (seconds) => {
          let index = 0;
          while (index + 1 < count && starts[index + 1] <= seconds + 1e-4) index++;
          if (held?.index !== index) {
            const { image } = await decoder.decode({ frameIndex: index });
            held?.image.close();
            held = { index, image };
          }
          return held.image;
        },
      };
    } catch {
      // Fall back cleanly to pure-JS decoder below if browser ImageDecoder rejects/unsupported.
    }
  }
  const gif = decodeGif(new Uint8Array(buffer));
  return {
    width: gif.width,
    height: gif.height,
    duration: gif.duration,
    fps: gif.fps,
    gif: true,
    close: gif.close,
    frameAt: async (seconds) => gif.frameAt(seconds),
  };
}

export const openSource = (file: File) =>
  file.type === "image/gif" || /\.gif$/i.test(file.name) ? openGif(file) : openVideo(file);

export interface Extraction {
  name: string;
  folderId?: string;
  fps: number;
  width: number;
  height: number;
  /** Seconds. */
  start: number;
  frames: number;
}

/** Makes the animation. Resolves to its id, or null if it was cancelled. */
export async function extractFrames(
  source: VideoSource,
  { name, folderId, fps, width, height, start, frames }: Extraction,
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<string | null> {
  const id = newId();
  const picture = createCanvas(width, height);
  picture.context.imageSmoothingQuality = "high";
  const small = fitted(width, height, THUMB_WIDTH);
  const timeline: { id: string; hold: number }[] = [];
  let cover = "";
  let seeThrough = false;

  try {
    for (let n = 0; n < frames; n++) {
      if (signal.aborted) {
        deleteAnimation(id);
        return null;
      }
      const image = await source.frameAt(start + n / fps + 0.001, signal);
      if (signal.aborted) {
        deleteAnimation(id);
        return null;
      }
      picture.context.clearRect(0, 0, width, height);
      picture.context.drawImage(image, 0, 0, width, height);
      if (source.gif && !seeThrough && n < 5) {
        const { data } = picture.context.getImageData(0, 0, width, height);
        for (let i = 3; i < data.length && !seeThrough; i += 4) seeThrough = data[i] < 255;
      }
      if (n === 0) {
        cover =
          source.gif && seeThrough
            ? picture.canvas.toDataURL("image/png")
            : picture.canvas.toDataURL("image/jpeg", 0.9);
      }
      // Video frames are photographs, which JPEG keeps far smaller.
      const blob = await (source.gif
        ? encode(picture.canvas)
        : encode(picture.canvas, "image/jpeg", 0.92));
      const thumb = await encode(
        await composeFrame(
          [{ visible: true, opacity: 100, source: picture.canvas }],
          small.width,
          small.height,
        ),
      );
      const frame = newId();
      const video = newId();
      const drawOn = newId();
      await saveFrame(
        {
          drawing: id,
          id: frame,
          layers: [
            { id: video, name: "Video", visible: true, opacity: 100, reference: true, blob },
            { id: drawOn, name: "Layer 1", visible: true, opacity: 100, blob: null },
          ],
          activeLayer: drawOn,
          thumb,
        },
        false,
      );
      timeline.push({ id: frame, hold: 1 });
      onProgress(n + 1);
    }
  } catch (error) {
    deleteAnimation(id);
    if (signal.aborted) return null;
    throw error;
  }

  return addAnimation({
    id,
    name,
    width,
    height,
    folderId,
    background: seeThrough ? "light" : "white",
    image: cover,
    animation: { fps, frames: timeline, current: timeline[0].id },
  });
}
