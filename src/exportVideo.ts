// Records frame sequences as .mp4 or .webm video using MediaRecorder.

export interface VideoFormat {
  mime: string;
  baseMime: string;
  extension: ".mp4" | ".webm";
  label: string;
}

const CANDIDATES: VideoFormat[] = [
  { mime: "video/mp4;codecs=avc1.42E01E", baseMime: "video/mp4", extension: ".mp4", label: "MP4" },
  { mime: "video/mp4;codecs=avc1", baseMime: "video/mp4", extension: ".mp4", label: "MP4" },
  { mime: "video/mp4", baseMime: "video/mp4", extension: ".mp4", label: "MP4" },
  { mime: "video/webm;codecs=vp9", baseMime: "video/webm", extension: ".webm", label: "WebM" },
  { mime: "video/webm;codecs=vp8", baseMime: "video/webm", extension: ".webm", label: "WebM" },
  { mime: "video/webm", baseMime: "video/webm", extension: ".webm", label: "WebM" },
];

const FALLBACK: VideoFormat = { mime: "video/webm", baseMime: "video/webm", extension: ".webm", label: "WebM" };

export function videoExportSupported(): boolean {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function"
  );
}

/** Picks the best video format this browser can record (MP4 if supported, otherwise WebM). */
export function preferredVideoFormat(): VideoFormat {
  if (typeof MediaRecorder === "undefined") return FALLBACK;
  return CANDIDATES.find((item) => MediaRecorder.isTypeSupported(item.mime)) ?? FALLBACK;
}

export interface VideoExportOptions {
  width: number;
  height: number;
  frameCount: number;
  /** Returns the picture for frame `index`, painted cleanly at `width × height`. */
  renderFrame: (index: number) => Promise<HTMLCanvasElement> | HTMLCanvasElement;
  /** Duration to show frame `index`, in milliseconds. */
  delayMs: (index: number) => number;
  /** Background colour painted behind transparent frames (defaults to white). */
  background?: string;
  onProgress?: (current: number, total: number) => void;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(16, ms)));

/** Encodes a sequence of frames to a video Blob (MP4 or WebM). */
export async function exportVideo({
  width,
  height,
  frameCount,
  renderFrame,
  delayMs,
  background = "#ffffff",
  onProgress,
}: VideoExportOptions): Promise<Blob> {
  if (!videoExportSupported()) {
    throw new Error("This browser can't record video files directly. Try GIF instead.");
  }
  if (frameCount <= 0) throw new Error("There are no frames to export.");

  const format = preferredVideoFormat();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;

  let manual = true;
  let stream: MediaStream;
  try {
    stream = canvas.captureStream(0);
  } catch {
    manual = false;
    stream = canvas.captureStream(30);
  }
  const track = stream.getVideoTracks()[0] as
    | (CanvasCaptureMediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  if (manual && !track?.requestFrame) {
    stream.getTracks().forEach((t) => t.stop());
    manual = false;
    stream = canvas.captureStream(30);
  }

  const paint = (picture: HTMLCanvasElement) => {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    context.drawImage(picture, 0, 0, width, height);
    if (manual) track?.requestFrame?.();
  };

  // Seed frame 0 before starting so the encoder never records a blank first frame.
  let currentPicture = await renderFrame(0);
  paint(currentPicture);

  const chunks: BlobPart[] = [];
  const bps = Math.min(12_000_000, Math.max(1_500_000, Math.round(width * height * 4)));
  const recorderOptions: MediaRecorderOptions = MediaRecorder.isTypeSupported(format.mime)
    ? { mimeType: format.mime, videoBitsPerSecond: bps }
    : { videoBitsPerSecond: bps };
  const recorder = new MediaRecorder(stream, recorderOptions);
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error("Couldn't record the video"));
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const baseType = (recorder.mimeType || format.baseMime).split(";")[0].trim() || format.baseMime;
      const blob = new Blob(chunks, { type: baseType });
      if (!blob.size) reject(new Error("The recorded video was empty"));
      else resolve(blob);
    };
  });

  const holdWithPulses = async (ms: number, nextPromise: Promise<HTMLCanvasElement> | null) => {
    const end = performance.now() + Math.max(40, ms);
    while (true) {
      const left = end - performance.now();
      if (left <= 0) break;
      await wait(Math.min(40, left));
      if (manual) track?.requestFrame?.();
    }
    return nextPromise ? await nextPromise : null;
  };

  recorder.start(100);
  // Give Chromium's video encoder a moment to attach its sink on cold start.
  await wait(80);
  paint(currentPicture);

  try {
    for (let i = 0; i < frameCount; i++) {
      onProgress?.(i + 1, frameCount);
      const nextPromise = i + 1 < frameCount ? Promise.resolve(renderFrame(i + 1)) : null;
      const next = await holdWithPulses(delayMs(i), nextPromise);
      if (next) {
        currentPicture = next;
        paint(currentPicture);
      }
    }
    if (manual) track?.requestFrame?.();
    if (recorder.state === "recording") recorder.requestData();
    await wait(100);
  } finally {
    if (recorder.state !== "inactive") recorder.stop();
  }

  return stopped;
}
