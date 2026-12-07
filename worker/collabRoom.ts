// Cloudflare Durable Object coordinating a live Vivid Collaboration room:
// zero-latency WebSocket Hibernation relay (binary cursors/strokes/raster patches),
// authoritative spatial notes (creator-only edits), persistent chat + cursor bubbles, and presence.
import { DurableObject } from "cloudflare:workers";

export const COLLAB_PALETTE = [
  "#2f8cf0",
  "#f43f5e",
  "#10b981",
  "#f59e0b",
  "#a855f7",
  "#06b6d4",
  "#ec4899",
  "#84cc16",
] as const;

export function colorForIndex(index: number): string {
  const safe = Math.abs(Math.trunc(index)) % COLLAB_PALETTE.length;
  return COLLAB_PALETTE[safe];
}

export interface PeerAttachment {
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
  cursorX: number;
  cursorY: number;
}

export interface CollabNote {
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

export interface CollabChatMessage {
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

interface NoteRow {
  [key: string]: SqlStorageValue;
  id: string;
  x: number;
  y: number;
  text: string;
  author_id: string;
  author_handle: string;
  author_name: string;
  author_avatar_url: string | null;
  author_color: string;
  created_at: number;
  updated_at: number;
}

interface MessageRow {
  [key: string]: SqlStorageValue;
  id: string;
  user_id: string;
  handle: string;
  display_name: string;
  avatar_color: string;
  avatar_url: string | null;
  cursor_color: string;
  body: string;
  cursor_x: number | null;
  cursor_y: number | null;
  created_at: number;
}

export class CollabRoom extends DurableObject<Env> {
  private seq = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          k TEXT PRIMARY KEY,
          v TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS collab_notes (
          id TEXT PRIMARY KEY,
          x REAL NOT NULL,
          y REAL NOT NULL,
          text TEXT NOT NULL,
          author_id TEXT NOT NULL,
          author_handle TEXT NOT NULL,
          author_name TEXT NOT NULL,
          author_avatar_url TEXT,
          author_color TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS collab_messages (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          handle TEXT NOT NULL,
          display_name TEXT NOT NULL,
          avatar_color TEXT NOT NULL,
          avatar_url TEXT,
          cursor_color TEXT NOT NULL,
          body TEXT NOT NULL,
          cursor_x REAL,
          cursor_y REAL,
          created_at INTEGER NOT NULL
        );
      `);
      const seqRow = this.ctx.storage.sql
        .exec<{ v: string }>("SELECT v FROM room_meta WHERE k = 'seq'")
        .toArray()[0];
      if (seqRow) this.seq = Number(seqRow.v) || 0;
    });
  }

  private bumpSeq(): number {
    this.seq += 1;
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO room_meta (k, v) VALUES ('seq', ?)",
      String(this.seq),
    );
    return this.seq;
  }

  private allocateSlot(): number {
    const used = new Set<number>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as PeerAttachment | null;
      if (att) used.add(att.slot);
    }
    for (let s = 1; s < 255; s++) {
      if (!used.has(s)) return s;
    }
    return 1 + Math.floor(Math.random() * 250);
  }

  private allNotes(): CollabNote[] {
    return this.ctx.storage.sql
      .exec<NoteRow>("SELECT * FROM collab_notes ORDER BY created_at ASC LIMIT 300")
      .toArray()
      .map((r) => ({
        id: r.id,
        x: r.x,
        y: r.y,
        text: r.text,
        authorId: r.author_id,
        authorHandle: r.author_handle,
        authorName: r.author_name,
        authorAvatarUrl: r.author_avatar_url,
        authorColor: r.author_color,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  private recentMessages(): CollabChatMessage[] {
    return this.ctx.storage.sql
      .exec<MessageRow>(
        "SELECT * FROM (SELECT * FROM collab_messages ORDER BY created_at DESC LIMIT 120) ORDER BY created_at ASC",
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        userId: r.user_id,
        handle: r.handle,
        displayName: r.display_name,
        avatarColor: r.avatar_color,
        avatarUrl: r.avatar_url,
        cursorColor: r.cursor_color,
        body: r.body,
        cursorX: r.cursor_x,
        cursorY: r.cursor_y,
        createdAt: r.created_at,
      }));
  }

  private activePeers(): PeerAttachment[] {
    const out: PeerAttachment[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as PeerAttachment | null;
      if (att) out.push(att);
    }
    return out;
  }

  /** Deduplicated active user list for Dashboard cards & Topbar avatars. */
  async getActiveEditors(): Promise<
    {
      userId: string;
      handle: string;
      displayName: string;
      avatarColor: string;
      avatarUrl: string | null;
      colorIndex: number;
      cursorColor: string;
      role: "owner" | "editor";
    }[]
  > {
    const seen = new Map<string, PeerAttachment>();
    for (const peer of this.activePeers()) {
      if (!seen.has(peer.userId)) seen.set(peer.userId, peer);
    }
    return [...seen.values()].map((p) => ({
      userId: p.userId,
      handle: p.handle,
      displayName: p.displayName,
      avatarColor: p.avatarColor,
      avatarUrl: p.avatarUrl,
      colorIndex: p.colorIndex,
      cursorColor: p.cursorColor,
      role: p.role,
    }));
  }

  async getInitialRoomData(): Promise<{
    notes: CollabNote[];
    messages: CollabChatMessage[];
    seq: number;
  }> {
    return {
      notes: this.allNotes(),
      messages: this.recentMessages(),
      seq: this.seq,
    };
  }

  async kickUser(userId: string, reason = "Removed by artwork owner"): Promise<void> {
    const notice = JSON.stringify({ t: "kicked", reason });
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as PeerAttachment | null;
      if (att?.userId === userId) {
        try {
          ws.send(notice);
          ws.close(4003, reason);
        } catch {
          // ignore
        }
      }
    }
    this.broadcastText({ t: "peer_leave_user", userId });
  }

  async closeRoomDeleted(): Promise<void> {
    const notice = JSON.stringify({ t: "room_deleted" });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(notice);
        ws.close(4004, "Artwork deleted by owner");
      } catch {
        // ignore
      }
    }
  }

  async notifyMembersUpdated(): Promise<void> {
    this.broadcastText({ t: "members_changed" });
  }

  private broadcastText(payload: unknown, except?: WebSocket): void {
    const encoded = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try {
        ws.send(encoded);
      } catch {
        // Closed socket will clean up on webSocketClose
      }
    }
  }

  private broadcastBinary(data: ArrayBuffer | Uint8Array, except?: WebSocket): void {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try {
        ws.send(data);
      } catch {
        // ignore
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    // Peer identity passed authoritatively by the Worker after cookie + D1 membership verification
    const peerHeader = request.headers.get("X-Vivid-Peer");
    if (!peerHeader) return new Response("Missing peer identity", { status: 401 });

    let identity: {
      clientId: string;
      userId: string;
      handle: string;
      displayName: string;
      avatarColor: string;
      avatarUrl: string | null;
      colorIndex: number;
      role: "owner" | "editor";
    };
    try {
      identity = JSON.parse(decodeURIComponent(peerHeader));
    } catch {
      return new Response("Invalid peer identity", { status: 400 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const slot = this.allocateSlot();
    const attachment: PeerAttachment = {
      ...identity,
      cursorColor: colorForIndex(identity.colorIndex),
      slot,
      tool: "brush",
      activeLayerId: "",
      activeFrameId: "",
      editingTextLayerId: "",
      cursorX: -1,
      cursorY: -1,
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    // Send initial hydrated room state immediately to the newly connected client
    server.send(
      JSON.stringify({
        t: "hello",
        self: attachment,
        peers: this.activePeers().filter((p) => p.clientId !== attachment.clientId),
        notes: this.allNotes(),
        messages: this.recentMessages(),
        seq: this.seq,
      }),
    );

    // Announce new connection to peers immediately
    this.broadcastText({ t: "peer_join", peer: attachment }, server);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as PeerAttachment | null;
    if (!att) return;

    // ---- Ultra-Fast Binary Relay Path (Cursors, Live Strokes, Lasso, Dirty-Rect Pixel Commits) ----
    if (message instanceof ArrayBuffer) {
      if (message.byteLength < 2) return;
      const view = new Uint8Array(message);
      const opcode = view[0];

      // 0x04 = Dirty-rect raster commit: [0x04, u16 headerLen, headerUtf8..., binaryPayload...]
      if (opcode === 0x04 && message.byteLength >= 4) {
        const dv = new DataView(message);
        const hLen = dv.getUint16(1, true);
        if (3 + hLen > message.byteLength) return;
        const decoder = new TextDecoder();
        let meta: Record<string, unknown>;
        try {
          meta = JSON.parse(decoder.decode(view.subarray(3, 3 + hLen)));
        } catch {
          return;
        }
        const seq = this.bumpSeq();
        const serverMeta = {
          ...meta,
          seq,
          actorId: att.userId,
          slot: att.slot,
        };
        const newHeader = new TextEncoder().encode(JSON.stringify(serverMeta));
        const body = view.subarray(3 + hLen);
        const out = new Uint8Array(4 + newHeader.length + body.length);
        const outDv = new DataView(out.buffer);
        out[0] = 0x04;
        out[1] = att.slot;
        outDv.setUint16(2, newHeader.length, true);
        out.set(newHeader, 4);
        out.set(body, 4 + newHeader.length);
        this.broadcastBinary(out, ws);
        if (meta.opId) {
          ws.send(JSON.stringify({ t: "op_ack", opId: meta.opId, seq }));
        }
        return;
      }

      // 0x01 (cursor), 0x02 (stroke points), 0x03 (lasso polygon):
      // Prepend authoritative 1-byte slot cleanly & relay with zero JSON overhead!
      const out = new Uint8Array(message.byteLength + 1);
      out[0] = opcode;
      out[1] = att.slot;
      out.set(view.subarray(1), 2);
      if (opcode === 0x01 && view.byteLength >= 9) {
        const dv = new DataView(message);
        att.cursorX = dv.getFloat32(1, true);
        att.cursorY = dv.getFloat32(5, true);
      }
      this.broadcastBinary(out, ws);
      return;
    }

    // ---- JSON Control, Structural Ops, Creator-Only Notes, Chat & Cursor Bubbles ----
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(msg.t ?? "");

    if (type === "presence") {
      if (typeof msg.tool === "string") att.tool = msg.tool.slice(0, 24);
      if (typeof msg.activeLayerId === "string") att.activeLayerId = msg.activeLayerId;
      if (typeof msg.activeFrameId === "string") att.activeFrameId = msg.activeFrameId;
      if (typeof msg.editingTextLayerId === "string") {
        att.editingTextLayerId = msg.editingTextLayerId;
      }
      ws.serializeAttachment(att);
      this.broadcastText({ t: "peer_presence", peer: att }, ws);
      return;
    }

    if (type === "op") {
      const seq = this.bumpSeq();
      this.broadcastText(
        {
          t: "op",
          seq,
          actorId: att.userId,
          clientId: att.clientId,
          slot: att.slot,
          kind: msg.kind,
          payload: msg.payload,
        },
        ws,
      );
      if (msg.opId) {
        ws.send(JSON.stringify({ t: "op_ack", opId: msg.opId, seq }));
      }
      return;
    }

    if (type === "note_create") {
      const x = Number(msg.x);
      const y = Number(msg.y);
      const text = String(msg.text ?? "").trim().slice(0, 400);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !text) return;
      const now = Date.now();
      const id =
        typeof msg.id === "string" && msg.id.length <= 40
          ? msg.id
          : crypto.randomUUID().slice(0, 12);
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO collab_notes
          (id, x, y, text, author_id, author_handle, author_name, author_avatar_url, author_color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        x,
        y,
        text,
        att.userId,
        att.handle,
        att.displayName,
        att.avatarUrl,
        att.cursorColor,
        now,
        now,
      );
      const note: CollabNote = {
        id,
        x,
        y,
        text,
        authorId: att.userId,
        authorHandle: att.handle,
        authorName: att.displayName,
        authorAvatarUrl: att.avatarUrl,
        authorColor: att.cursorColor,
        createdAt: now,
        updatedAt: now,
      };
      this.broadcastText({ t: "note_added", note });
      return;
    }

    if (type === "note_move") {
      const id = String(msg.id ?? "");
      const x = Number(msg.x);
      const y = Number(msg.y);
      if (!id || !Number.isFinite(x) || !Number.isFinite(y)) return;
      const existing = this.ctx.storage.sql
        .exec<{ author_id: string }>("SELECT author_id FROM collab_notes WHERE id = ?", id)
        .toArray()[0];
      if (!existing) return;
      if (existing.author_id !== att.userId) {
        ws.send(JSON.stringify({ t: "error", message: "Only the note creator can move this note." }));
        return;
      }
      const now = Date.now();
      this.ctx.storage.sql.exec(
        "UPDATE collab_notes SET x = ?, y = ?, updated_at = ? WHERE id = ?",
        x,
        y,
        now,
        id,
      );
      this.broadcastText({ t: "note_moved", id, x, y, updatedAt: now }, ws);
      return;
    }

    if (type === "note_edit") {
      const id = String(msg.id ?? "");
      const text = String(msg.text ?? "").trim().slice(0, 400);
      if (!id || !text) return;
      const existing = this.ctx.storage.sql
        .exec<{ author_id: string }>("SELECT author_id FROM collab_notes WHERE id = ?", id)
        .toArray()[0];
      if (!existing) return;
      if (existing.author_id !== att.userId) {
        ws.send(JSON.stringify({ t: "error", message: "Only the note creator can edit this note." }));
        return;
      }
      const now = Date.now();
      this.ctx.storage.sql.exec(
        "UPDATE collab_notes SET text = ?, updated_at = ? WHERE id = ?",
        text,
        now,
        id,
      );
      this.broadcastText({ t: "note_updated", id, text, updatedAt: now });
      return;
    }

    if (type === "note_delete") {
      const id = String(msg.id ?? "");
      if (!id) return;
      const existing = this.ctx.storage.sql
        .exec<{ author_id: string }>("SELECT author_id FROM collab_notes WHERE id = ?", id)
        .toArray()[0];
      if (!existing) return;
      if (existing.author_id !== att.userId) {
        ws.send(JSON.stringify({ t: "error", message: "Only the note creator can delete this note." }));
        return;
      }
      this.ctx.storage.sql.exec("DELETE FROM collab_notes WHERE id = ?", id);
      this.broadcastText({ t: "note_deleted", id });
      return;
    }

    if (type === "chat_send") {
      const body = String(msg.body ?? "").trim().slice(0, 320);
      if (!body) return;
      const now = Date.now();
      const id = crypto.randomUUID().slice(0, 12);
      const cursorX = Number.isFinite(Number(msg.cursorX)) ? Number(msg.cursorX) : att.cursorX;
      const cursorY = Number.isFinite(Number(msg.cursorY)) ? Number(msg.cursorY) : att.cursorY;
      this.ctx.storage.sql.exec(
        `INSERT INTO collab_messages
          (id, user_id, handle, display_name, avatar_color, avatar_url, cursor_color, body, cursor_x, cursor_y, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        att.userId,
        att.handle,
        att.displayName,
        att.avatarColor,
        att.avatarUrl,
        att.cursorColor,
        body,
        cursorX >= 0 ? cursorX : null,
        cursorY >= 0 ? cursorY : null,
        now,
      );
      // Keep last 200 chat messages cleanly pruned
      this.ctx.storage.sql.exec(
        `DELETE FROM collab_messages WHERE id NOT IN (SELECT id FROM collab_messages ORDER BY created_at DESC LIMIT 200)`,
      );
      const chatMessage: CollabChatMessage = {
        id,
        userId: att.userId,
        handle: att.handle,
        displayName: att.displayName,
        avatarColor: att.avatarColor,
        avatarUrl: att.avatarUrl,
        cursorColor: att.cursorColor,
        body,
        cursorX: cursorX >= 0 ? cursorX : null,
        cursorY: cursorY >= 0 ? cursorY : null,
        createdAt: now,
      };
      this.broadcastText({ t: "chat_msg", message: chatMessage });
      return;
    }

    if (type === "snapshot_saved") {
      this.broadcastText(
        { t: "snapshot_saved", updatedAt: Number(msg.updatedAt) || Date.now(), actorId: att.userId },
        ws,
      );
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as PeerAttachment | null;
    if (att) {
      this.broadcastText({ t: "peer_leave", clientId: att.clientId, userId: att.userId }, ws);
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as PeerAttachment | null;
    if (att) {
      this.broadcastText({ t: "peer_leave", clientId: att.clientId, userId: att.userId }, ws);
    }
  }
}
