// Client API & Snapshot Sync for Vivid's Real-Time Collab Mode.
import {
  THUMB_WIDTH,
  composeFrame,
  encode,
  fitted,
  saveFrame,
  type StoredLayer,
} from "./animationStore";
import {
  addAnimation,
  addFullDrawing,
  isDrawing,
  isTransparent,
  loadItems,
  newId,
  saveItems,
  setDrawingCollab,
  type CollabMeta,
  type Drawing,
  type SavedLayer,
} from "./drawings";
import { behindColor } from "./exportSaved";
import { packageDrawingForRemix, type VividRemixBundle } from "./remixBundle";

export interface CollabRoomInfo {
  id: string;
  code: string;
  ownerId: string;
  ownerHandle: string;
  title: string;
  width: number;
  height: number;
  background: string;
  isAnimation: boolean;
  codeEnabled: boolean;
  isOwner?: boolean;
  role?: "owner" | "editor";
  createdAt: number;
  updatedAt: number;
}

export interface CollabMember {
  userId: string;
  handle: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  role: "owner" | "editor";
  colorIndex: number;
  cursorColor: string;
  joinedAt: number;
}

export interface ActiveEditor {
  userId: string;
  handle: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  colorIndex: number;
  cursorColor: string;
  role: "owner" | "editor";
}

export interface CollabNoteData {
  id: string;
  x: number;
  y: number;
  text: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorAvatarUrl: string | null;
  authorColor: string;
  createdAt: number;
  updatedAt: number;
}

export interface CollabChatMessageData {
  id: string;
  userId: string;
  handle: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  cursorColor: string;
  body: string;
  cursorX: number | null;
  cursorY: number | null;
  createdAt: number;
}

async function collabJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const msg =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Collab request failed (${response.status})`;
    throw new Error(msg);
  }
  return payload as T;
}

/** Auto-formats 16 uppercase alphanumeric characters as XXXX-XXXX-XXXX-XXXX. */
export function formatCollabCodeInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
  return clean.match(/.{1,4}/g)?.join("-") ?? "";
}

async function unpackSnapshotResponse(response: Response): Promise<VividRemixBundle> {
  if (!response.ok) {
    let msg = `Could not download Collab artwork (${response.status})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) msg = payload.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const enc = response.headers.get("X-Vivid-Snapshot-Encoding") ?? "";
  const ct = response.headers.get("Content-Type") ?? "";
  const isGzip = enc === "gzip" || ct.includes("gzip");
  let text: string;
  if (isGzip && response.body && typeof DecompressionStream === "function") {
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    text = await new Response(stream).text();
  } else {
    text = await response.text();
  }
  const parsed = JSON.parse(text) as Partial<VividRemixBundle>;
  if (!parsed || parsed.format !== "vivid-remix-v1") {
    throw new Error("Invalid Collab snapshot payload.");
  }
  return parsed as VividRemixBundle;
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob | null> {
  if (!dataUrl) return null;
  const res = await fetch(dataUrl);
  return res.blob();
}

/** Writes/updates a local Dashboard Drawing or Animation preserving exact layer & frame IDs for live sync. */
export async function applyCollabBundleToLibrary(
  bundle: VividRemixBundle,
  meta: CollabMeta,
  existingDrawingId?: string,
): Promise<string> {
  const existing = existingDrawingId
    ? loadItems().filter(isDrawing).find((d) => d.id === existingDrawingId)
    : loadItems().filter(isDrawing).find((d) => d.collab?.roomId === meta.roomId);

  const background = bundle.background || "white";
  const name = (bundle.name || existing?.name || "Collab Artwork").slice(0, 60);

  if (bundle.animation && bundle.animation.frames.length > 0) {
    const drawingId = existing?.id ?? newId();
    const thumbSize = fitted(bundle.width, bundle.height, THUMB_WIDTH);
    const fill = isTransparent(background) ? undefined : behindColor(background);

    for (const frame of bundle.animation.frames) {
      const storedLayers: StoredLayer[] = await Promise.all(
        frame.layers.map(async (l) => ({
          id: l.id,
          name: l.name,
          visible: l.visible,
          opacity: l.opacity,
          ...(l.text ? { text: { ...l.text } } : {}),
          ...(l.reference ? { reference: true } : {}),
          ...(l.backgroundLayer ? { backgroundLayer: true } : {}),
          ...(l.blend ? { blend: l.blend } : {}),
          ...(l.alphaLock ? { alphaLock: true } : {}),
          ...(l.clipped ? { clipped: true } : {}),
          blob: await dataUrlToBlob(l.image),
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
          id: frame.id,
          layers: storedLayers,
          activeLayer: frame.activeLayer || storedLayers[storedLayers.length - 1]?.id || "",
          thumb,
        },
        false,
      );
    }

    const animInfo = {
      fps: bundle.animation.fps,
      current: existing?.animation?.current &&
        bundle.animation.frames.some((f) => f.id === existing.animation?.current)
        ? existing.animation.current
        : bundle.animation.current || bundle.animation.frames[0].id,
      frames: bundle.animation.frames.map((f) => ({ id: f.id, hold: f.hold })),
    };

    if (existing) {
      await saveItems(
        loadItems().map((item) =>
          item.id === drawingId
            ? {
                ...item,
                name,
                width: bundle.width,
                height: bundle.height,
                background,
                image: bundle.image,
                animation: animInfo,
                collab: meta,
                updatedAt: Date.now(),
              }
            : item,
        ),
      );
      return drawingId;
    }

    addAnimation({
      id: drawingId,
      name,
      width: bundle.width,
      height: bundle.height,
      background,
      image: bundle.image,
      animation: animInfo,
    });
    await setDrawingCollab(drawingId, meta);
    return drawingId;
  }

  const layers: SavedLayer[] = (bundle.layers ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    visible: l.visible,
    opacity: l.opacity,
    image: l.image || "",
    ...(l.text ? { text: { ...l.text } } : {}),
    ...(l.reference ? { reference: true } : {}),
    ...(l.backgroundLayer ? { backgroundLayer: true } : {}),
    ...(l.blend ? { blend: l.blend } : {}),
    ...(l.alphaLock ? { alphaLock: true } : {}),
    ...(l.clipped ? { clipped: true } : {}),
  }));
  const activeLayer = bundle.activeLayer || layers[layers.length - 1]?.id || newId();

  if (existing) {
    await saveItems(
      loadItems().map((item) =>
        item.id === existing.id
          ? {
              ...item,
              name,
              width: bundle.width,
              height: bundle.height,
              background,
              image: bundle.image,
              layers,
              activeLayer,
              collab: meta,
              updatedAt: Date.now(),
            }
          : item,
      ),
    );
    return existing.id;
  }

  const drawingId = addFullDrawing({
    name,
    width: bundle.width,
    height: bundle.height,
    background,
    image: bundle.image,
    layers,
    activeLayer,
  });
  await setDrawingCollab(drawingId, meta);
  return drawingId;
}

export async function fetchCollabSnapshot(roomId: string): Promise<VividRemixBundle> {
  const response = await fetch(`/api/collab/${encodeURIComponent(roomId)}/snapshot`, {
    credentials: "same-origin",
  });
  return unpackSnapshotResponse(response);
}

export async function uploadCollabSnapshot(roomId: string, drawing: Drawing): Promise<void> {
  const packaged = await packageDrawingForRemix(drawing);
  const form = new FormData();
  form.set("snapshotEncoding", packaged.encoding);
  form.set(
    "snapshot",
    new File(
      [packaged.blob],
      packaged.encoding === "gzip" ? "snapshot.vivid.gz" : "snapshot.vivid.json",
      { type: packaged.encoding === "gzip" ? "application/gzip" : "application/json" },
    ),
  );
  await collabJson<{ ok: boolean }>(`/api/collab/${encodeURIComponent(roomId)}/snapshot`, {
    method: "PUT",
    body: form,
  });
}

export async function enableCollabForDrawing(
  drawing: Drawing,
): Promise<{ room: CollabRoomInfo; members: CollabMember[] }> {
  // Ensure drawing has initialized layers before packaging
  const packaged = await packageDrawingForRemix(drawing);
  const form = new FormData();
  form.set("snapshotEncoding", packaged.encoding);
  form.set(
    "snapshot",
    new File(
      [packaged.blob],
      packaged.encoding === "gzip" ? "snapshot.vivid.gz" : "snapshot.vivid.json",
      { type: packaged.encoding === "gzip" ? "application/gzip" : "application/json" },
    ),
  );
  form.set("title", drawing.name);
  form.set("width", String(drawing.width));
  form.set("height", String(drawing.height));
  form.set("background", drawing.background ?? "white");
  form.set("isAnimation", drawing.animation ? "1" : "0");

  const res = await collabJson<{ room: CollabRoomInfo; members: CollabMember[] }>(
    "/api/collab/create",
    { method: "POST", body: form },
  );

  await setDrawingCollab(drawing.id, {
    roomId: res.room.id,
    ownerId: res.room.ownerId,
    ownerHandle: res.room.ownerHandle,
    role: "owner",
  });
  return res;
}

export async function joinCollabWithCode(
  code: string,
): Promise<{ drawingId: string; room: CollabRoomInfo; members: CollabMember[]; alreadyJoined: boolean }> {
  const { room, members } = await collabJson<{ room: CollabRoomInfo; members: CollabMember[] }>(
    "/api/collab/join",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    },
  );
  const already = loadItems().filter(isDrawing).find((d) => d.collab?.roomId === room.id);
  const bundle = await fetchCollabSnapshot(room.id);
  const drawingId = await applyCollabBundleToLibrary(
    bundle,
    {
      roomId: room.id,
      ownerId: room.ownerId,
      ownerHandle: room.ownerHandle,
      role: room.role ?? "editor",
    },
    already?.id,
  );
  return { drawingId, room, members, alreadyJoined: Boolean(already) };
}

export async function fetchCollabRoomDetails(roomId: string): Promise<{
  room: CollabRoomInfo;
  members: CollabMember[];
  activeEditors: ActiveEditor[];
}> {
  return collabJson(`/api/collab/${encodeURIComponent(roomId)}`);
}

export async function fetchRoomsPresence(roomIds: string[]): Promise<{
  activeByRoom: Record<string, ActiveEditor[]>;
  removedRoomIds: string[];
}> {
  if (!roomIds.length) return { activeByRoom: {}, removedRoomIds: [] };
  const qs = new URLSearchParams({ rooms: roomIds.join(",") });
  return collabJson(`/api/collab/presence?${qs.toString()}`);
}

export async function regenerateCollabCode(roomId: string): Promise<string> {
  const { code } = await collabJson<{ code: string }>(
    `/api/collab/${encodeURIComponent(roomId)}/code`,
    { method: "POST" },
  );
  return code;
}

export async function updateCollabSettings(
  roomId: string,
  patch: { title?: string; codeEnabled?: boolean },
): Promise<{ title: string; codeEnabled: boolean }> {
  return collabJson(`/api/collab/${encodeURIComponent(roomId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function removeCollabMember(
  roomId: string,
  userId: string,
): Promise<CollabMember[]> {
  const { members } = await collabJson<{ members: CollabMember[] }>(
    `/api/collab/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}`,
    { method: "DELETE" },
  );
  return members;
}

export async function leaveCollabRoom(roomId: string): Promise<void> {
  await collabJson<{ ok: boolean }>(`/api/collab/${encodeURIComponent(roomId)}/leave`, {
    method: "POST",
  });
}

export async function deleteCollabRoom(roomId: string): Promise<void> {
  await collabJson<{ ok: boolean }>(`/api/collab/${encodeURIComponent(roomId)}`, {
    method: "DELETE",
  });
}
