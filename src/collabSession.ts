// Zero-latency WebSocket client engine for Vivid Collab Mode:
// - Binary frames for 60fps interpolated colored cursors, live stroke point streaming,
//   simplified lasso outlines, and tight dirty-rect WebP/PNG layer pixel commits.
// - Remote patch tracking so local Undo/Redo never erases another collaborator's newer paint.
// - Persistent Spatial Notes & Chat relay backed by Cloudflare Durable Object SQLite.
import { createStroke, type Rect, type Stroke, type StrokePoint } from "./brushEngine";
import { brushById, ERASER_BRUSH } from "./brushes";
import type { CollabChatMessageData, CollabNoteData } from "./collabApi";
import type { BlendMode } from "./layerBlend";
import type { TextData } from "./textRender";

const TOOL_INDEX: readonly string[] = [
  "brush",
  "eraser",
  "smudge",
  "blur",
  "liquify",
  "fill",
  "text",
  "lasso",
  "transform",
  "eyedropper",
  "note",
];

export type CollabConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error"
  | "kicked"
  | "deleted";

export interface PeerIdentity {
  clientId: string;
  userId: string;
  handle: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  colorIndex: number;
  cursorColor: string;
  role: "owner" | "editor";
  slot: number;
  tool: string;
  activeLayerId: string;
  activeFrameId: string;
  editingTextLayerId: string;
}

export interface RemoteLiveStroke {
  stroke: Stroke;
  wetCanvas: HTMLCanvasElement;
  wetCtx: CanvasRenderingContext2D;
  layerId: string;
  frameId: string;
  opacity: number;
  erasing: boolean;
  mode: GlobalCompositeOperation;
  previewCanvas: HTMLCanvasElement;
  previewCtx: CanvasRenderingContext2D;
  dirtyUnion: Rect | null;
}

export interface RemotePeerState extends PeerIdentity {
  cursorX: number;
  cursorY: number;
  targetX: number;
  targetY: number;
  cursorVisible: boolean;
  brushSize: number;
  lassoPoints: number[];
  liveStroke: RemoteLiveStroke | null;
  lastSeen: number;
}

export interface RemoteRasterPatch {
  seq: number;
  actorId: string;
  layerId: string;
  frameId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Exact pixels in `(x, y, width, height)` painted by a remote peer, for non-clobbering local Undo. */
  after: ImageData;
  /** Which pixels in `after` actually changed relative to before that peer's patch (1 = modified). */
  changedMask: Uint8Array;
}

export interface CollabCallbacks {
  width: number;
  height: number;
  roomId: string;
  onStatus: (state: CollabConnectionState, detail?: string) => void;
  onPeersChanged: (self: PeerIdentity | null, peers: RemotePeerState[]) => void;
  onOverlayFrame: () => void;
  onRemoteLiveStroke: (peer: RemotePeerState) => void;
  onRemoteRasterPatch: (meta: {
    seq: number;
    actorId: string;
    layerId: string;
    frameId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }, bitmap: ImageBitmap) => Promise<void> | void;
  onRemoteOp: (kind: string, payload: Record<string, unknown>, actorId: string, seq: number) => void;
  onNotesLoaded: (notes: CollabNoteData[]) => void;
  onNoteAdded: (note: CollabNoteData) => void;
  onNoteMoved: (id: string, x: number, y: number, updatedAt: number) => void;
  onNoteUpdated: (id: string, text: string, updatedAt: number) => void;
  onNoteDeleted: (id: string) => void;
  onChatHistory: (messages: CollabChatMessageData[]) => void;
  onChatMessage: (message: CollabChatMessageData) => void;
  onMembersChanged: () => void;
  onErrorNotice: (message: string) => void;
}

const MAX_RECENT_PATCHES = 120;

export class CollabSession {
  readonly clientId = crypto.randomUUID().slice(0, 16);
  self: PeerIdentity | null = null;
  readonly peersBySlot = new Map<number, RemotePeerState>();
  serverSeq = 0;

  private ws: WebSocket | null = null;
  private disposed = false;
  private reconnectTimer = 0;
  private reconnectAttempt = 0;
  private pingTimer = 0;
  private rafHandle = 0;

  // Outbound rAF delta queues (zero-lag cursor & stroke streaming)
  private pendingCursor: {
    x: number;
    y: number;
    visible: boolean;
    tool: string;
    brushSize: number;
  } | null = null;
  private pendingStrokePoints: StrokePoint[] = [];
  private localStrokeActive = false;

  // Track remote patches per layer to prevent local Undo from erasing collaborators' newer work
  private recentRemotePatches: RemoteRasterPatch[] = [];

  constructor(private readonly cb: CollabCallbacks) {
    this.connect();
    this.startLoop();
  }

  peers(): RemotePeerState[] {
    return [...this.peersBySlot.values()];
  }

  private uniqueUsersCountLabel(): RemotePeerState[] {
    return this.peers();
  }

  private emitPeers(): void {
    this.cb.onPeersChanged(this.self, this.uniqueUsersCountLabel());
  }

  private connect(): void {
    if (this.disposed) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${location.host}/api/collab/${encodeURIComponent(
      this.cb.roomId,
    )}/ws?clientId=${encodeURIComponent(this.clientId)}`;

    this.cb.onStatus(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    ws.addEventListener("open", () => {
      if (this.ws !== ws || this.disposed) return;
      this.reconnectAttempt = 0;
      this.cb.onStatus("connected");
      window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send("ping");
      }, 25_000);
    });

    ws.addEventListener("message", (event) => {
      if (this.ws !== ws || this.disposed) return;
      if (typeof event.data === "string") {
        if (event.data === "pong") return;
        this.handleText(event.data);
      } else if (event.data instanceof ArrayBuffer) {
        this.handleBinary(event.data);
      }
    });

    ws.addEventListener("close", (event) => {
      window.clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      this.ws = null;
      this.peersBySlot.clear();
      this.emitPeers();

      if (this.disposed) return;
      if (event.code === 4003) {
        this.cb.onStatus("kicked", event.reason || "Removed from Collab room");
        return;
      }
      if (event.code === 4004) {
        this.cb.onStatus("deleted", "The owner deleted this artwork");
        return;
      }
      const delay = Math.min(8000, 400 * Math.pow(1.6, this.reconnectAttempt++));
      this.cb.onStatus("reconnecting", "Reconnecting live sync…");
      this.reconnectTimer = window.setTimeout(() => this.connect(), delay);
    });
  }

  private handleText(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const t = String(msg.t ?? "");

    if (t === "hello") {
      this.self = msg.self as PeerIdentity;
      this.serverSeq = Number(msg.seq) || 0;
      this.peersBySlot.clear();
      for (const p of (msg.peers as PeerIdentity[]) ?? []) {
        this.upsertPeer(p);
      }
      this.cb.onNotesLoaded((msg.notes as CollabNoteData[]) ?? []);
      this.cb.onChatHistory((msg.messages as CollabChatMessageData[]) ?? []);
      this.emitPeers();
      this.cb.onOverlayFrame();
      return;
    }

    if (t === "peer_join" || t === "peer_presence") {
      this.upsertPeer(msg.peer as PeerIdentity);
      this.emitPeers();
      this.cb.onOverlayFrame();
      return;
    }

    if (t === "peer_leave") {
      const cid = String(msg.clientId ?? "");
      for (const [slot, peer] of this.peersBySlot) {
        if (peer.clientId === cid) this.peersBySlot.delete(slot);
      }
      this.emitPeers();
      this.cb.onOverlayFrame();
      return;
    }

    if (t === "peer_leave_user") {
      const uid = String(msg.userId ?? "");
      for (const [slot, peer] of this.peersBySlot) {
        if (peer.userId === uid) this.peersBySlot.delete(slot);
      }
      this.emitPeers();
      this.cb.onOverlayFrame();
      return;
    }

    if (t === "op") {
      const seq = Number(msg.seq) || 0;
      if (seq > this.serverSeq) this.serverSeq = seq;
      this.cb.onRemoteOp(
        String(msg.kind ?? ""),
        (msg.payload as Record<string, unknown>) ?? {},
        String(msg.actorId ?? ""),
        seq,
      );
      return;
    }

    if (t === "op_ack") {
      const seq = Number(msg.seq) || 0;
      if (seq > this.serverSeq) this.serverSeq = seq;
      return;
    }

    if (t === "note_added") {
      this.cb.onNoteAdded(msg.note as CollabNoteData);
      return;
    }
    if (t === "note_moved") {
      this.cb.onNoteMoved(
        String(msg.id ?? ""),
        Number(msg.x) || 0,
        Number(msg.y) || 0,
        Number(msg.updatedAt) || Date.now(),
      );
      return;
    }
    if (t === "note_updated") {
      this.cb.onNoteUpdated(
        String(msg.id ?? ""),
        String(msg.text ?? ""),
        Number(msg.updatedAt) || Date.now(),
      );
      return;
    }
    if (t === "note_deleted") {
      this.cb.onNoteDeleted(String(msg.id ?? ""));
      return;
    }

    if (t === "chat_msg") {
      this.cb.onChatMessage(msg.message as CollabChatMessageData);
      return;
    }

    if (t === "members_changed") {
      this.cb.onMembersChanged();
      return;
    }

    if (t === "kicked") {
      this.cb.onStatus("kicked", String(msg.reason ?? "Removed from collaboration"));
      return;
    }
    if (t === "room_deleted") {
      this.cb.onStatus("deleted", "Artwork was deleted by the owner");
      return;
    }
    if (t === "error") {
      this.cb.onErrorNotice(String(msg.message ?? "Collab action failed"));
    }
  }

  private upsertPeer(p: PeerIdentity): void {
    const existing = this.peersBySlot.get(p.slot);
    if (existing) {
      Object.assign(existing, p);
      existing.lastSeen = performance.now();
    } else {
      this.peersBySlot.set(p.slot, {
        ...p,
        cursorX: -1,
        cursorY: -1,
        targetX: -1,
        targetY: -1,
        cursorVisible: false,
        brushSize: 12,
        lassoPoints: [],
        liveStroke: null,
        lastSeen: performance.now(),
      });
    }
  }

  private handleBinary(buf: ArrayBuffer): void {
    if (buf.byteLength < 3) return;
    const view = new Uint8Array(buf);
    const opcode = view[0];
    const slot = view[1];
    const peer = this.peersBySlot.get(slot);

    // 0x01: Cursor update [u8 0x01, u8 slot, f32 x, f32 y, u8 vis, u8 toolIdx, f32 brushSize]
    if (opcode === 0x01 && buf.byteLength >= 16) {
      if (!peer) return;
      const dv = new DataView(buf);
      const x = dv.getFloat32(2, true);
      const y = dv.getFloat32(6, true);
      const vis = view[10] === 1;
      const toolIdx = view[11];
      const brushSize = dv.getFloat32(12, true);
      if (peer.cursorX < 0 || !peer.cursorVisible) {
        peer.cursorX = x;
        peer.cursorY = y;
      }
      peer.targetX = x;
      peer.targetY = y;
      peer.cursorVisible = vis;
      peer.tool = TOOL_INDEX[toolIdx] ?? peer.tool;
      peer.brushSize = brushSize;
      peer.lastSeen = performance.now();
      return;
    }

    // 0x02: Live Stroke Stream [u8 0x02, u8 slot, u8 subKind, ...payload]
    if (opcode === 0x02 && buf.byteLength >= 4) {
      if (!peer) return;
      const subKind = view[2];
      if (subKind === 1) {
        // begin: utf8 json
        try {
          const meta = JSON.parse(new TextDecoder().decode(view.subarray(3))) as {
            brushId: string;
            colour: string;
            size: number;
            opacity: number;
            erasing: boolean;
            blend?: GlobalCompositeOperation;
            layerId: string;
            frameId: string;
            point: StrokePoint;
          };
          const brush = meta.erasing ? ERASER_BRUSH : brushById(meta.brushId);
          const wetCanvas = document.createElement("canvas");
          wetCanvas.width = this.cb.width;
          wetCanvas.height = this.cb.height;
          const wetCtx = wetCanvas.getContext("2d", { willReadFrequently: true })!;
          const previewCanvas = document.createElement("canvas");
          previewCanvas.width = this.cb.width;
          previewCanvas.height = this.cb.height;
          const previewCtx = previewCanvas.getContext("2d")!;
          const stroke = createStroke(wetCtx, {
            brush,
            colour: meta.colour,
            size: meta.size,
          });
          stroke.add(meta.point);
          const live: RemoteLiveStroke = {
            stroke,
            wetCanvas,
            wetCtx,
            layerId: meta.layerId,
            frameId: meta.frameId,
            opacity: meta.opacity,
            erasing: meta.erasing,
            mode: meta.blend ?? (brush.blend ?? "source-over"),
            previewCanvas,
            previewCtx,
            dirtyUnion: null,
          };
          this.renderPeerLiveArea(live, stroke.takeDirty());
          peer.liveStroke = live;
          this.cb.onRemoteLiveStroke(peer);
        } catch {
          // ignore malformed begin
        }
        return;
      }

      if (subKind === 2 && peer.liveStroke) {
        // points: flat Float32 [x, y, p, ...] starting at byte 3
        const dv = new DataView(buf, 3);
        const count = Math.floor(dv.byteLength / 12);
        for (let i = 0; i < count; i++) {
          const base = i * 12;
          peer.liveStroke.stroke.add({
            x: dv.getFloat32(base, true),
            y: dv.getFloat32(base + 4, true),
            pressure: dv.getFloat32(base + 8, true),
          });
        }
        this.renderPeerLiveArea(peer.liveStroke, peer.liveStroke.stroke.takeDirty());
        this.cb.onRemoteLiveStroke(peer);
        return;
      }

      if (subKind === 3 || subKind === 4) {
        // end / cancel: clear transient stroke overlay cleanly
        peer.liveStroke = null;
        this.cb.onRemoteLiveStroke(peer);
      }
      return;
    }

    // 0x03: Lasso selection polygon [u8 0x03, u8 slot, f32 x0, f32 y0, ...]
    if (opcode === 0x03) {
      if (!peer) return;
      const dv = new DataView(buf, 2);
      const count = Math.floor(dv.byteLength / 4);
      const pts: number[] = new Array(count);
      for (let i = 0; i < count; i++) {
        pts[i] = dv.getFloat32(i * 4, true);
      }
      peer.lassoPoints = pts;
      this.cb.onOverlayFrame();
      return;
    }

    // 0x04: Dirty-rect binary raster patch [u8 0x04, u8 slot, u16 hLen, headerJson, ...imgBytes]
    if (opcode === 0x04 && buf.byteLength >= 6) {
      const dv = new DataView(buf);
      const hLen = dv.getUint16(2, true);
      if (4 + hLen > buf.byteLength) return;
      let meta: {
        seq: number;
        actorId: string;
        layerId: string;
        frameId: string;
        x: number;
        y: number;
        width: number;
        height: number;
      };
      try {
        meta = JSON.parse(new TextDecoder().decode(view.subarray(4, 4 + hLen)));
      } catch {
        return;
      }
      if (peer) {
        peer.liveStroke = null;
        this.cb.onRemoteLiveStroke(peer);
      }
      if (meta.seq > this.serverSeq) this.serverSeq = meta.seq;
      const imgBlob = new Blob([buf.slice(4 + hLen)]);
      void createImageBitmap(imgBlob)
        .then((bmp) => this.cb.onRemoteRasterPatch(meta, bmp))
        .catch(console.error);
    }
  }

  private renderPeerLiveArea(live: RemoteLiveStroke, area: Rect | null): void {
    if (!area || area.width <= 0 || area.height <= 0) return;
    const developed = live.stroke.developed(area);
    const { x, y, width, height } = area;
    const ctx = live.previewCtx;
    ctx.save();
    ctx.clearRect(x, y, width, height);
    ctx.globalAlpha = live.opacity;
    ctx.drawImage(developed, x, y, width, height, x, y, width, height);
    ctx.restore();
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;

      // Flush outbound cursor delta if queued
      if (this.pendingCursor && this.ws?.readyState === WebSocket.OPEN) {
        const c = this.pendingCursor;
        this.pendingCursor = null;
        const buf = new ArrayBuffer(15);
        const view = new Uint8Array(buf);
        const dv = new DataView(buf);
        view[0] = 0x01;
        dv.setFloat32(1, c.x, true);
        dv.setFloat32(5, c.y, true);
        view[9] = c.visible ? 1 : 0;
        const tIdx = TOOL_INDEX.indexOf(c.tool);
        view[10] = tIdx >= 0 ? tIdx : 0;
        dv.setFloat32(11, c.brushSize, true);
        this.ws.send(buf);
      }

      // Flush outbound stroke point batch at 60fps
      if (this.pendingStrokePoints.length > 0 && this.localStrokeActive && this.ws?.readyState === WebSocket.OPEN) {
        const pts = this.pendingStrokePoints;
        this.pendingStrokePoints = [];
        const out = new Uint8Array(2 + pts.length * 12);
        out[0] = 0x02;
        out[1] = 2; // points
        const dv = new DataView(out.buffer);
        for (let i = 0; i < pts.length; i++) {
          const base = 2 + i * 12;
          dv.setFloat32(base, pts[i].x, true);
          dv.setFloat32(base + 4, pts[i].y, true);
          dv.setFloat32(base + 8, pts[i].pressure, true);
        }
        this.ws.send(out);
      }

      // Smoothly interpolate all visible remote cursors
      let overlayDirty = false;
      for (const peer of this.peersBySlot.values()) {
        if (!peer.cursorVisible || peer.targetX < 0) continue;
        const dx = peer.targetX - peer.cursorX;
        const dy = peer.targetY - peer.cursorY;
        if (Math.abs(dx) > 0.25 || Math.abs(dy) > 0.25) {
          peer.cursorX += dx * 0.45;
          peer.cursorY += dy * 0.45;
          overlayDirty = true;
        }
      }
      if (overlayDirty) this.cb.onOverlayFrame();

      this.rafHandle = window.requestAnimationFrame(tick);
    };
    this.rafHandle = window.requestAnimationFrame(tick);
  }

  // ---- Outbound Realtime Signals ----

  sendCursor(x: number, y: number, visible: boolean, tool: string, brushSize: number): void {
    this.pendingCursor = { x, y, visible, tool, brushSize };
  }

  sendPresence(patch: {
    tool?: string;
    activeLayerId?: string;
    activeFrameId?: string;
    editingTextLayerId?: string;
  }): void {
    if (this.self) Object.assign(this.self, patch);
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: "presence", ...patch }));
  }

  sendStrokeBegin(meta: {
    brushId: string;
    colour: string;
    size: number;
    opacity: number;
    erasing: boolean;
    blend?: GlobalCompositeOperation;
    layerId: string;
    frameId: string;
    point: StrokePoint;
  }): void {
    this.localStrokeActive = true;
    this.pendingStrokePoints = [];
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const jsonBytes = new TextEncoder().encode(JSON.stringify(meta));
    const out = new Uint8Array(2 + jsonBytes.length);
    out[0] = 0x02;
    out[1] = 1; // begin
    out.set(jsonBytes, 2);
    this.ws.send(out);
  }

  sendStrokePoint(point: StrokePoint): void {
    if (!this.localStrokeActive) return;
    this.pendingStrokePoints.push(point);
  }

  sendStrokeEnd(cancelled = false): void {
    this.localStrokeActive = false;
    this.pendingStrokePoints = [];
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(new Uint8Array([0x02, cancelled ? 4 : 3]));
  }

  sendLassoOutline(points: number[]): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const clamped = points.slice(0, 256); // compact up to 128 vertices
    const out = new Uint8Array(1 + clamped.length * 4);
    out[0] = 0x03;
    const dv = new DataView(out.buffer);
    for (let i = 0; i < clamped.length; i++) {
      dv.setFloat32(1 + i * 4, clamped[i], true);
    }
    this.ws.send(out);
  }

  async sendRasterPatch(
    layerCanvas: HTMLCanvasElement,
    layerId: string,
    frameId: string,
    area: Rect,
  ): Promise<void> {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const x = Math.max(0, Math.floor(area.x));
    const y = Math.max(0, Math.floor(area.y));
    const right = Math.min(this.cb.width, Math.ceil(area.x + area.width));
    const bottom = Math.min(this.cb.height, Math.ceil(area.y + area.height));
    const w = right - x;
    const h = bottom - y;
    if (w <= 0 || h <= 0) return;

    const crop = document.createElement("canvas");
    crop.width = w;
    crop.height = h;
    crop.getContext("2d")!.drawImage(layerCanvas, x, y, w, h, 0, 0, w, h);

    const blob = await new Promise<Blob>((resolve, reject) => {
      crop.toBlob(
        (b) => {
          if (b) return resolve(b);
          crop.toBlob(
            (png) => (png ? resolve(png) : reject(new Error("Patch encode failed"))),
            "image/png",
          );
        },
        "image/webp",
        0.95,
      );
    });
    if (this.disposed || this.ws?.readyState !== WebSocket.OPEN) return;

    const payloadBytes = new Uint8Array(await blob.arrayBuffer());
    const headerJson = new TextEncoder().encode(
      JSON.stringify({
        opId: crypto.randomUUID().slice(0, 10),
        layerId,
        frameId,
        x,
        y,
        width: w,
        height: h,
      }),
    );
    const out = new Uint8Array(3 + headerJson.length + payloadBytes.length);
    const dv = new DataView(out.buffer);
    out[0] = 0x04;
    dv.setUint16(1, headerJson.length, true);
    out.set(headerJson, 3);
    out.set(payloadBytes, 3 + headerJson.length);
    this.ws.send(out);
  }

  sendOp(kind: string, payload: Record<string, unknown>): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        t: "op",
        opId: crypto.randomUUID().slice(0, 10),
        kind,
        payload,
      }),
    );
  }

  // ---- Conflict-Safe Local Undo Preservation ----

  /** Records the exact pixel delta applied by a remote patch so local Undo never erases it. */
  recordRemotePatchDelta(
    seq: number,
    actorId: string,
    layerId: string,
    frameId: string,
    x: number,
    y: number,
    width: number,
    height: number,
    before: ImageData,
    after: ImageData,
  ): void {
    const mask = new Uint8Array(width * height);
    const bd = before.data;
    const ad = after.data;
    for (let i = 0; i < mask.length; i++) {
      const k = i * 4;
      if (
        bd[k] !== ad[k] ||
        bd[k + 1] !== ad[k + 1] ||
        bd[k + 2] !== ad[k + 2] ||
        bd[k + 3] !== ad[k + 3]
      ) {
        mask[i] = 1;
      }
    }
    this.recentRemotePatches.push({
      seq,
      actorId,
      layerId,
      frameId,
      x,
      y,
      width,
      height,
      after,
      changedMask: mask,
    });
    if (this.recentRemotePatches.length > MAX_RECENT_PATCHES) {
      this.recentRemotePatches.shift();
    }
  }

  /**
   * Restores local `beforePixels` in `area` while re-applying any newer overlapping remote
   * pixel edits made by collaborators after `afterSeq`, so local Undo never hurts peers' work!
   */
  restorePreservingPeerEdits(
    ctx: CanvasRenderingContext2D,
    layerId: string,
    frameId: string,
    area: Rect,
    beforePixels: ImageData,
    afterSeq: number,
  ): void {
    ctx.putImageData(beforePixels, area.x, area.y);
    const overlapping = this.recentRemotePatches.filter(
      (p) =>
        p.seq > afterSeq &&
        p.layerId === layerId &&
        p.frameId === frameId &&
        p.x < area.x + area.width &&
        p.x + p.width > area.x &&
        p.y < area.y + area.height &&
        p.y + p.height > area.y,
    );
    if (!overlapping.length) return;

    const current = ctx.getImageData(area.x, area.y, area.width, area.height);
    const cd = current.data;
    for (const patch of overlapping) {
      const ix0 = Math.max(area.x, patch.x);
      const iy0 = Math.max(area.y, patch.y);
      const ix1 = Math.min(area.x + area.width, patch.x + patch.width);
      const iy1 = Math.min(area.y + area.height, patch.y + patch.height);
      const pd = patch.after.data;
      for (let py = iy0; py < iy1; py++) {
        for (let px = ix0; px < ix1; px++) {
          const pIdx = (py - patch.y) * patch.width + (px - patch.x);
          if (!patch.changedMask[pIdx]) continue;
          const cIdx = ((py - area.y) * area.width + (px - area.x)) * 4;
          const srcIdx = pIdx * 4;
          cd[cIdx] = pd[srcIdx];
          cd[cIdx + 1] = pd[srcIdx + 1];
          cd[cIdx + 2] = pd[srcIdx + 2];
          cd[cIdx + 3] = pd[srcIdx + 3];
        }
      }
    }
    ctx.putImageData(current, area.x, area.y);
  }

  // ---- Spatial Notes (Creator-Only Edit/Move/Delete) & Chat ----

  createNote(x: number, y: number, text: string): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: "note_create", x, y, text }));
  }

  moveNote(id: string, x: number, y: number): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: "note_move", id, x, y }));
  }

  editNote(id: string, text: string): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: "note_edit", id, text }));
  }

  deleteNote(id: string): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: "note_delete", id }));
  }

  sendChatMessage(body: string, cursorX?: number, cursorY?: number): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        t: "chat_send",
        body,
        ...(typeof cursorX === "number" && typeof cursorY === "number"
          ? { cursorX, cursorY }
          : {}),
      }),
    );
  }

  notifySnapshotSaved(updatedAt = Date.now()): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: "snapshot_saved", updatedAt }));
  }

  sendTextLayerOp(layerId: string, frameId: string, text: TextData | undefined, name: string, blend?: BlendMode): void {
    this.sendOp("text_set", { layerId, frameId, text, name, blend });
  }

  dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.rafHandle);
    window.clearTimeout(this.reconnectTimer);
    window.clearInterval(this.pingTimer);
    if (this.ws) {
      try {
        this.ws.close(1000, "Closed editor");
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.peersBySlot.clear();
  }
}
