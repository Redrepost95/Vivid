// Imports an entire folder from disk into Vivid as its own Vivid folder containing
// every supported image (as a drawing) and video / animated GIF (as an animation).
import { fitted } from "./animationStore";
import { addFolder, deleteItem } from "./drawings";
import { showNote } from "./imageExport";
import { importImage } from "./importImage";
import { extractFrames, MAX_FRAMES, openSource } from "./videoImport";

const COMFORTABLE_VIDEO_SIDE = 1920;

const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "avif",
  "bmp",
  "ico",
  "svg",
  "tif",
  "tiff",
]);

const VIDEO_EXTS = new Set([
  "mp4",
  "mov",
  "m4v",
  "webm",
  "mkv",
  "avi",
  "ogv",
  "ogg",
  "3gp",
]);

const JUNK_FILES = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);

type MediaKind = "image" | "gif" | "video";

interface DiscoveredFile {
  file: File;
  relativePath: string;
  kind: MediaKind;
}

function classifyMedia(file: File): MediaKind | null {
  const base = file.name.toLowerCase();
  if (!base || base.startsWith("._") || base.startsWith(".") || JUNK_FILES.has(base)) {
    return null;
  }
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1) : "";
  const mime = file.type.toLowerCase();

  if (ext === "gif" || mime === "image/gif") return "gif";
  if (VIDEO_EXTS.has(ext) || mime.startsWith("video/")) return "video";
  if (IMAGE_EXTS.has(ext) || mime.startsWith("image/")) return "image";
  return null;
}

type DirectoryIterable = FileSystemDirectoryHandle & {
  values?: () => AsyncIterable<FileSystemHandle>;
};

async function collectFromDirectoryHandle(
  handle: FileSystemDirectoryHandle,
  prefix = "",
): Promise<DiscoveredFile[]> {
  const results: DiscoveredFile[] = [];
  const iterable = (handle as DirectoryIterable).values?.();
  if (!iterable) return results;

  for await (const entry of iterable) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === "file") {
      const file = await (entry as FileSystemFileHandle).getFile();
      const kind = classifyMedia(file);
      if (kind) results.push({ file, relativePath: rel, kind });
    } else if (entry.kind === "directory" && !entry.name.startsWith(".")) {
      const nested = await collectFromDirectoryHandle(entry as FileSystemDirectoryHandle, rel);
      results.push(...nested);
    }
  }
  return results;
}

function pickFolderFallback(): Promise<{ folderName: string; files: DiscoveredFile[] } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("webkitdirectory", "");
    input.setAttribute("directory", "");
    input.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none";
    let settled = false;
    const finish = (list: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      if (!list.length) return resolve(null);
      const firstRel = list[0].webkitRelativePath || "";
      const rootName = firstRel.split("/")[0]?.trim() || "Imported Folder";
      const files: DiscoveredFile[] = [];
      for (const file of list) {
        const kind = classifyMedia(file);
        if (!kind) continue;
        const rel = file.webkitRelativePath || file.name;
        files.push({ file, relativePath: rel, kind });
      }
      resolve({ folderName: rootName, files });
    };
    input.addEventListener("change", () => finish([...(input.files ?? [])]));
    input.addEventListener("cancel", () => finish([]));
    document.body.append(input);
    input.click();
  });
}

async function pickFolderFromDisk(): Promise<{
  folderName: string;
  files: DiscoveredFile[];
} | null> {
  if (window.showDirectoryPicker) {
    try {
      const dir = await window.showDirectoryPicker({
        id: "vivid-folder-import",
        mode: "read",
      });
      showNote(`Scanning "${dir.name}"…`);
      const files = await collectFromDirectoryHandle(dir);
      document.querySelector(".note-toast")?.remove();
      return { folderName: dir.name.slice(0, 60) || "Imported Folder", files };
    } catch (err) {
      document.querySelector(".note-toast")?.remove();
      if (err instanceof DOMException && (err.name === "AbortError" || err.name === "NotAllowedError")) {
        if (err.name === "AbortError") return null;
      }
      // Fall through cleanly if browser blocks showDirectoryPicker on this context
    }
  }
  return pickFolderFallback();
}

export async function openFolderImport(
  onDone: (folderId: string) => void,
  showProblem: (message: string, error: unknown) => void,
): Promise<void> {
  let picked: { folderName: string; files: DiscoveredFile[] } | null;
  try {
    picked = await pickFolderFromDisk();
  } catch (err) {
    showProblem("Couldn't open that folder.", err);
    return;
  }
  if (!picked) return;

  const { folderName, files } = picked;
  files.sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: "base" }),
  );

  if (!files.length) {
    showNote(`No supported images or videos found in "${folderName}"`);
    return;
  }

  const folderId = addFolder(folderName.slice(0, 60));

  const dialog = document.createElement("dialog");
  dialog.className = "modal";
  dialog.setAttribute("aria-label", `Importing ${folderName}`);

  const heading = document.createElement("h2");
  heading.className = "modal-title";
  heading.textContent = `Importing "${folderName}"`;

  const body = document.createElement("div");
  body.className = "text-field video-form";
  const bar = document.createElement("progress");
  bar.max = files.length;
  bar.value = 0;
  const status = document.createElement("p");
  status.className = "note";
  status.textContent = `Preparing ${files.length} ${files.length === 1 ? "file" : "files"}…`;
  body.append(bar, status);

  const footer = document.createElement("footer");
  footer.className = "modal-footer";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "button";
  cancel.textContent = "Cancel";
  footer.append(cancel);
  dialog.append(heading, body, footer);

  const stop = new AbortController();
  cancel.addEventListener("click", () => stop.abort());
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    stop.abort();
  });

  document.body.append(dialog);
  dialog.showModal();

  let importedImages = 0;
  let importedAnimations = 0;
  const skipped: string[] = [];

  try {
    for (let i = 0; i < files.length; i++) {
      if (stop.signal.aborted) break;
      const item = files[i];
      const baseName = item.file.name.replace(/\.[^.]+$/, "").trim().slice(0, 60) || "Untitled";
      bar.value = i;
      status.textContent = `File ${i + 1} of ${files.length}: ${item.file.name}`;

      try {
        if (item.kind === "image") {
          await importImage(item.file, folderId, baseName);
          importedImages++;
        } else {
          const source = await openSource(item.file);
          try {
            const rawFrames = Math.max(1, Math.round(source.duration * source.fps));
            // Single-frame GIFs import faster and cleaner as still drawings.
            if (item.kind === "gif" && rawFrames <= 1) {
              await importImage(item.file, folderId, baseName);
              importedImages++;
            } else {
              const safeFps =
                rawFrames > MAX_FRAMES
                  ? Math.max(1, Math.floor(MAX_FRAMES / Math.max(1, source.duration)))
                  : Math.min(60, Math.max(1, source.fps));
              const frames = Math.min(MAX_FRAMES, Math.max(1, Math.round(source.duration * safeFps)));
              const longest = Math.max(source.width, source.height);
              const size = fitted(
                source.width,
                source.height,
                Math.min(longest, COMFORTABLE_VIDEO_SIDE),
              );
              const animId = await extractFrames(
                source,
                {
                  name: baseName,
                  folderId,
                  fps: safeFps,
                  width: size.width,
                  height: size.height,
                  start: 0,
                  frames,
                },
                stop.signal,
                (frameDone) => {
                  status.textContent = `File ${i + 1} of ${files.length}: ${item.file.name} (frame ${frameDone}/${frames})`;
                },
              );
              if (animId) importedAnimations++;
            }
          } finally {
            source.close();
          }
        }
      } catch (err) {
        if (stop.signal.aborted) break;
        console.warn("Skipped unsupported/corrupt folder media:", item.relativePath, err);
        skipped.push(item.file.name);
      }
      bar.value = i + 1;
    }
  } finally {
    dialog.close();
    dialog.remove();
  }

  const totalCreated = importedImages + importedAnimations;
  if (totalCreated === 0) {
    deleteItem(folderId, false);
    if (stop.signal.aborted) showNote("Folder import cancelled");
    else showNote(`Couldn't decode any files from "${folderName}"`);
    return;
  }

  const parts: string[] = [];
  if (importedImages) parts.push(`${importedImages} ${importedImages === 1 ? "image" : "images"}`);
  if (importedAnimations) {
    parts.push(`${importedAnimations} ${importedAnimations === 1 ? "animation" : "animations"}`);
  }
  const skippedText = skipped.length ? ` (${skipped.length} skipped)` : "";
  const cancelText = stop.signal.aborted ? " · Stopped early" : "";
  showNote(`Imported "${folderName}": ${parts.join(", ")}${skippedText}${cancelText}`);
  onDone(folderId);
}
