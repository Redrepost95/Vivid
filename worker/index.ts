// Vivid Cloudflare Worker API: Accounts, Social Art Catalogue feed, search,
// profiles, likes, comments, follows, KV-backed media streaming, and Real-Time Collab rooms.
import { colorForIndex, CollabRoom } from "./collabRoom";
import {
  buildSessionCookie,
  createSession,
  deleteSession,
  getSessionUser,
  hashPassword,
  isValidHandle,
  isValidHexColor,
  normalizeHandle,
  toPublicUser,
  verifyPassword,
  type PublicUser,
  type UserRow,
} from "./auth";
import {
  getOrCreateVapidKeys,
  sendWebPushNotification,
  type PushSubscriptionRow,
  type WebPushPayload,
} from "./webPush";

export { CollabRoom };

const MAX_MEDIA_BYTES = 12 * 1024 * 1024; // 12 MiB
const MAX_AVATAR_BYTES = 1.5 * 1024 * 1024; // 1.5 MiB
const MAX_REMIX_BYTES = 20 * 1024 * 1024; // 20 MiB
const MAX_SNAPSHOT_BYTES = 24 * 1024 * 1024; // 24 MiB
const COLLAB_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateCollabCode(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let raw = "";
  for (let i = 0; i < 16; i++) {
    raw += COLLAB_ALPHABET[bytes[i] % COLLAB_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

function normalizeCollabCode(input: string): string | null {
  const clean = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length !== 16) return null;
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}`;
}

interface CollabRoomRow {
  id: string;
  code: string;
  owner_id: string;
  title: string;
  width: number;
  height: number;
  background: string;
  is_animation: number;
  snapshot_key: string;
  code_enabled: number;
  created_at: number;
  updated_at: number;
}

interface CollabMemberRow {
  room_id: string;
  user_id: string;
  role: string;
  color_index: number;
  joined_at: number;
  handle: string;
  display_name: string;
  avatar_color: string;
  avatar_key: string | null;
}

async function queryRoomMembers(env: Env, roomId: string) {
  const { results } = await env.DB.prepare(
    `SELECT
       m.room_id, m.user_id, m.role, m.color_index, m.joined_at,
       u.handle, u.display_name, u.avatar_color, u.avatar_key
     FROM collab_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.room_id = ?
     ORDER BY (CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END), m.joined_at ASC`,
  )
    .bind(roomId)
    .all<CollabMemberRow>();
  return results.map((m) => ({
    userId: m.user_id,
    handle: m.handle,
    displayName: m.display_name,
    avatarColor: m.avatar_color,
    avatarUrl: m.avatar_key ? `/api/media/${encodeURIComponent(m.avatar_key)}` : null,
    role: (m.role === "owner" ? "owner" : "editor") as "owner" | "editor",
    colorIndex: m.color_index,
    cursorColor: colorForIndex(m.color_index),
    joinedAt: m.joined_at,
  }));
}

async function pickAutoColorIndex(env: Env, roomId: string): Promise<number> {
  const { results } = await env.DB.prepare(
    "SELECT color_index FROM collab_members WHERE room_id = ?",
  )
    .bind(roomId)
    .all<{ color_index: number }>();
  const used = new Set(results.map((r) => r.color_index));
  for (let i = 0; i < 8; i++) {
    if (!used.has(i)) return i;
  }
  return results.length % 8;
}
const MAX_POST_SLIDES = 10;
const ALLOWED_AGE_RATINGS = new Set(["all", "13+", "16+", "18+"]);

function normalizePostTagsCsv(raw: string): string {
  return [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map((t) => t.replace(/^#+/, "").toLowerCase().replace(/[^a-z0-9_-]/g, ""))
        .filter((t) => t.length >= 2 && t.length <= 24),
    ),
  ]
    .slice(0, 15)
    .join(",");
}

function normalizeSpoilerFields(input: {
  ageRating?: string;
  isGore?: boolean;
  hasSpoiler?: boolean;
  spoilerText?: string;
}): { ageRating: AgeRating; isGore: number; spoilerText: string; hasSpoiler: number } {
  const rawAgeRating = String(input.ageRating ?? "all");
  const ageRating: AgeRating = ALLOWED_AGE_RATINGS.has(rawAgeRating)
    ? (rawAgeRating as AgeRating)
    : "all";
  const isGore = input.isGore ? 1 : 0;
  const spoilerText = String(input.spoilerText ?? "").trim().slice(0, 200);
  const hasSpoiler =
    input.hasSpoiler || ageRating !== "all" || isGore === 1 || spoilerText.length > 0 ? 1 : 0;
  return { ageRating, isGore, spoilerText, hasSpoiler };
}
const ALLOWED_MEDIA_TYPES = new Set([
  "image/png",
  "image/webp",
  "image/jpeg",
  "image/gif",
  "video/webm",
  "video/mp4",
]);
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/webp", "image/jpeg"]);
const ALLOWED_REMIX_TYPES = new Set([
  "",
  "application/json",
  "application/gzip",
  "application/x-gzip",
  "application/octet-stream",
]);

const AVATAR_PALETTE = ["#2f8cf0", "#06b6d4", "#8b5cf6", "#10b981", "#f43f5e", "#f59e0b"];

type AgeRating = "all" | "13+" | "16+" | "18+";

interface StoredSlideMeta {
  mediaKey: string;
  posterKey: string | null;
  mediaType: "image" | "gif" | "video";
  width: number;
  height: number;
  layerCount: number;
  fps: number | null;
  name: string;
  remixKey: string | null;
}

interface PostRow {
  id: string;
  user_id: string;
  title: string;
  caption: string;
  tags: string;
  media_key: string;
  poster_key: string | null;
  media_type: string;
  width: number;
  height: number;
  layer_count: number;
  fps: number | null;
  allow_save: number;
  allow_copy: number;
  allow_remix: number;
  remix_key: string | null;
  remix_count: number;
  age_rating: string | null;
  is_gore: number | null;
  has_spoiler: number | null;
  spoiler_text: string | null;
  slides_json: string | null;
  like_count: number;
  comment_count: number;
  created_at: number;
  edited_at: number | null;
  author_handle: string;
  author_display_name: string;
  author_avatar_color: string;
  author_avatar_key: string | null;
  liked_by_me: number;
  following_author: number;
}

interface CommentRow {
  id: string;
  post_id: string;
  user_id: string;
  parent_id: string | null;
  reply_to_handle: string | null;
  body: string;
  created_at: number;
  author_handle: string;
  author_display_name: string;
  author_avatar_color: string;
  author_avatar_key: string | null;
}

type NotificationKind = "like" | "comment" | "reply" | "follow" | "following_post";

interface NotificationPrefs {
  pushEnabled: boolean;
  notifyLikes: boolean;
  notifyComments: boolean;
  notifyReplies: boolean;
  notifyFollows: boolean;
  notifyFollowingPosts: boolean;
}

interface NotificationRow {
  id: string;
  recipient_id: string;
  actor_id: string;
  kind: NotificationKind;
  post_id: string | null;
  comment_id: string | null;
  preview_text: string;
  is_read: number;
  created_at: number;
  actor_handle: string;
  actor_display_name: string;
  actor_avatar_color: string;
  actor_avatar_key: string | null;
  post_title: string | null;
  post_media_key: string | null;
  post_poster_key: string | null;
  post_has_spoiler: number | null;
  post_age_rating: string | null;
  post_is_gore: number | null;
}

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function errorJson(message: string, status = 400): Response {
  return json({ error: message }, status);
}

function escapeLike(input: string): string {
  return input.replace(/[%_\\]/g, "\\$&");
}

function parseStoredSlides(row: {
  title?: string;
  media_key: string;
  poster_key: string | null;
  media_type: string;
  width?: number;
  height?: number;
  layer_count?: number;
  fps?: number | null;
  remix_key?: string | null;
  slides_json?: string | null;
}): StoredSlideMeta[] {
  if (row.slides_json) {
    try {
      const parsed = JSON.parse(row.slides_json) as StoredSlideMeta[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((s, idx) => ({
          mediaKey: String(s.mediaKey),
          posterKey: s.posterKey ? String(s.posterKey) : null,
          mediaType:
            s.mediaType === "gif" || s.mediaType === "video" ? s.mediaType : "image",
          width: Number(s.width) || 1024,
          height: Number(s.height) || 1024,
          layerCount: Number(s.layerCount) || 1,
          fps: typeof s.fps === "number" && s.fps > 0 ? s.fps : null,
          name: String(s.name || row.title || `Artwork ${idx + 1}`),
          remixKey: s.remixKey ? String(s.remixKey) : null,
        }));
      }
    } catch {
      // Fallback to top-level media columns below
    }
  }
  return [
    {
      mediaKey: row.media_key,
      posterKey: row.poster_key,
      mediaType:
        row.media_type === "gif" || row.media_type === "video" ? row.media_type : "image",
      width: row.width ?? 1024,
      height: row.height ?? 1024,
      layerCount: row.layer_count ?? 1,
      fps: row.fps ?? null,
      name: row.title ?? "Artwork",
      remixKey: row.remix_key ?? null,
    },
  ];
}

function hydratePost(row: PostRow) {
  const ageRating: AgeRating =
    row.age_rating && ALLOWED_AGE_RATINGS.has(row.age_rating)
      ? (row.age_rating as AgeRating)
      : "all";
  const isGore = Boolean(row.is_gore);
  const spoilerText = (row.spoiler_text ?? "").trim();
  const hasSpoiler = Boolean(
    row.has_spoiler || ageRating !== "all" || isGore || spoilerText.length > 0,
  );
  const rawSlides = parseStoredSlides(row);
  const allowRemixFlag = Boolean(row.allow_remix);
  const slides = rawSlides.map((s, index) => ({
    index,
    mediaUrl: `/api/media/${encodeURIComponent(s.mediaKey)}`,
    posterUrl: s.posterKey ? `/api/media/${encodeURIComponent(s.posterKey)}` : null,
    mediaType: s.mediaType,
    width: s.width,
    height: s.height,
    layerCount: s.layerCount,
    fps: s.fps,
    name: s.name,
    allowRemix: allowRemixFlag && Boolean(s.remixKey),
  }));
  const first = slides[0];

  return {
    id: row.id,
    title: row.title,
    caption: row.caption,
    tags: row.tags ? row.tags.split(",").filter(Boolean) : [],
    mediaUrl: first.mediaUrl,
    posterUrl: first.posterUrl,
    mediaType: first.mediaType,
    width: first.width,
    height: first.height,
    layerCount: first.layerCount,
    fps: first.fps,
    allowSave: Boolean(row.allow_save),
    allowCopy: Boolean(row.allow_copy),
    allowRemix: allowRemixFlag && slides.some((s) => s.allowRemix),
    hasRemixBundle: rawSlides.some((s) => Boolean(s.remixKey)),
    remixCount: row.remix_count ?? 0,
    ageRating,
    isGore,
    hasSpoiler,
    spoilerText,
    slides,
    likeCount: row.like_count,
    commentCount: row.comment_count,
    createdAt: row.created_at,
    editedAt: row.edited_at ?? null,
    liked: Boolean(row.liked_by_me),
    author: {
      id: row.user_id,
      handle: row.author_handle,
      displayName: row.author_display_name,
      avatarColor: row.author_avatar_color,
      avatarUrl: row.author_avatar_key
        ? `/api/media/${encodeURIComponent(row.author_avatar_key)}`
        : null,
      following: Boolean(row.following_author),
    },
  };
}

function hydrateComment(row: CommentRow) {
  return {
    id: row.id,
    postId: row.post_id,
    parentId: row.parent_id ?? null,
    replyToHandle: row.reply_to_handle ?? null,
    body: row.body,
    createdAt: row.created_at,
    author: {
      id: row.user_id,
      handle: row.author_handle,
      displayName: row.author_display_name,
      avatarColor: row.author_avatar_color,
      avatarUrl: row.author_avatar_key
        ? `/api/media/${encodeURIComponent(row.author_avatar_key)}`
        : null,
    },
  };
}

function hydrateNotification(row: NotificationRow) {
  const spoiled = Boolean(
    row.post_has_spoiler ||
      (row.post_age_rating && row.post_age_rating !== "all") ||
      row.post_is_gore,
  );
  const thumbKey = spoiled ? null : (row.post_poster_key ?? row.post_media_key);
  return {
    id: row.id,
    kind: row.kind,
    postId: row.post_id,
    postTitle: row.post_title ?? null,
    postThumbUrl: thumbKey ? `/api/media/${encodeURIComponent(thumbKey)}` : null,
    commentId: row.comment_id ?? null,
    previewText: row.preview_text,
    read: Boolean(row.is_read),
    createdAt: row.created_at,
    actor: {
      id: row.actor_id,
      handle: row.actor_handle,
      displayName: row.actor_display_name,
      avatarColor: row.actor_avatar_color,
      avatarUrl: row.actor_avatar_key
        ? `/api/media/${encodeURIComponent(row.actor_avatar_key)}`
        : null,
    },
  };
}

const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  pushEnabled: true,
  notifyLikes: true,
  notifyComments: true,
  notifyReplies: true,
  notifyFollows: true,
  notifyFollowingPosts: true,
};

async function getUserNotificationPrefs(env: Env, userId: string): Promise<NotificationPrefs> {
  const row = await env.DB.prepare(
    `SELECT push_enabled, notify_likes, notify_comments, notify_replies, notify_follows, notify_following_posts
     FROM notification_prefs WHERE user_id = ?`,
  )
    .bind(userId)
    .first<{
      push_enabled: number;
      notify_likes: number;
      notify_comments: number;
      notify_replies: number;
      notify_follows: number;
      notify_following_posts: number;
    }>();
  if (!row) return { ...DEFAULT_NOTIFICATION_PREFS };
  return {
    pushEnabled: Boolean(row.push_enabled),
    notifyLikes: Boolean(row.notify_likes),
    notifyComments: Boolean(row.notify_comments),
    notifyReplies: Boolean(row.notify_replies),
    notifyFollows: Boolean(row.notify_follows),
    notifyFollowingPosts: Boolean(row.notify_following_posts),
  };
}

function isKindEnabled(prefs: NotificationPrefs, kind: NotificationKind): boolean {
  if (kind === "like") return prefs.notifyLikes;
  if (kind === "comment") return prefs.notifyComments;
  if (kind === "reply") return prefs.notifyReplies;
  if (kind === "follow") return prefs.notifyFollows;
  return prefs.notifyFollowingPosts;
}

function buildPushPayload(opts: {
  id: string;
  actor: PublicUser;
  kind: NotificationKind;
  postId?: string | null;
  postTitle?: string | null;
  previewText?: string;
}): WebPushPayload {
  const who = `${opts.actor.displayName} (@${opts.actor.handle})`;
  const artTitle = opts.postTitle ? `"${opts.postTitle}"` : "your artwork";
  const url =
    opts.kind === "follow"
      ? `/#profile/${encodeURIComponent(opts.actor.handle)}`
      : opts.postId
        ? `/#catalogue/post/${encodeURIComponent(opts.postId)}`
        : "/#catalogue";

  let title = "Vivid Notification";
  let body = "";
  if (opts.kind === "like") {
    title = `${who} liked ${artTitle}`;
    body = "Tap to view in Catalogue.";
  } else if (opts.kind === "comment") {
    title = `${who} commented on ${artTitle}`;
    body = opts.previewText || "Tap to read comment.";
  } else if (opts.kind === "reply") {
    title = `${who} replied to your comment`;
    body = opts.previewText || `On ${artTitle}`;
  } else if (opts.kind === "follow") {
    title = `${who} started following you`;
    body = "Tap to view their artist profile.";
  } else {
    title = `${who} shared new art`;
    body = opts.postTitle ? `New post: ${opts.postTitle}` : "Tap to view in Catalogue.";
  }

  return {
    title,
    body,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: `vivid-${opts.kind}-${opts.postId ?? opts.actor.id}`,
    url,
    kind: opts.kind,
    notificationId: opts.id,
  };
}

async function dispatchNotification(
  env: Env,
  ctx: ExecutionContext,
  opts: {
    recipientId: string;
    actor: PublicUser;
    kind: NotificationKind;
    postId?: string | null;
    postTitle?: string | null;
    commentId?: string | null;
    previewText?: string;
  },
): Promise<void> {
  if (opts.recipientId === opts.actor.id) return;
  const prefs = await getUserNotificationPrefs(env, opts.recipientId);
  if (!isKindEnabled(prefs, opts.kind)) return;

  if (opts.kind === "like" || opts.kind === "follow") {
    await env.DB.prepare(
      `DELETE FROM notifications
       WHERE recipient_id = ? AND actor_id = ? AND kind = ? AND COALESCE(post_id, '') = ?`,
    )
      .bind(opts.recipientId, opts.actor.id, opts.kind, opts.postId ?? "")
      .run();
  }

  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  const now = Date.now();
  const preview = (opts.previewText ?? "").trim().slice(0, 160);
  await env.DB.prepare(
    `INSERT INTO notifications
       (id, recipient_id, actor_id, kind, post_id, comment_id, preview_text, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
  )
    .bind(
      id,
      opts.recipientId,
      opts.actor.id,
      opts.kind,
      opts.postId ?? null,
      opts.commentId ?? null,
      preview,
      now,
    )
    .run();

  if (!prefs.pushEnabled) return;

  const { results: subs } = await env.DB.prepare(
    "SELECT id, user_id, endpoint, p256dh, auth, platform FROM push_subscriptions WHERE user_id = ?",
  )
    .bind(opts.recipientId)
    .all<PushSubscriptionRow>();
  if (!subs.length) return;

  const payload = buildPushPayload({
    id,
    actor: opts.actor,
    kind: opts.kind,
    postId: opts.postId,
    postTitle: opts.postTitle,
    previewText: preview,
  });
  ctx.waitUntil(
    (async () => {
      const vapid = await getOrCreateVapidKeys(env);
      await Promise.allSettled(
        subs.map((sub) => sendWebPushNotification(env, sub, payload, vapid)),
      );
    })(),
  );
}

async function dispatchFollowingPostNotifications(
  env: Env,
  ctx: ExecutionContext,
  actor: PublicUser,
  postId: string,
  postTitle: string,
): Promise<void> {
  const { results: followers } = await env.DB.prepare(
    "SELECT follower_id FROM follows WHERE following_id = ?",
  )
    .bind(actor.id)
    .all<{ follower_id: string }>();
  if (!followers.length) return;
  await Promise.allSettled(
    followers.map((f) =>
      dispatchNotification(env, ctx, {
        recipientId: f.follower_id,
        actor,
        kind: "following_post",
        postId,
        postTitle,
        previewText: postTitle,
      }),
    ),
  );
}

async function readJsonBody<T>(request: Request): Promise<T | null> {
  const len = Number(request.headers.get("Content-Length") ?? "0");
  if (len > 128 * 1024) return null;
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

async function queryPostById(env: Env, postId: string, viewerId: string | null) {
  const row = await env.DB.prepare(
    `SELECT
       p.*,
       u.handle AS author_handle,
       u.display_name AS author_display_name,
       u.avatar_color AS author_avatar_color,
       u.avatar_key AS author_avatar_key,
       CASE WHEN l.user_id IS NOT NULL THEN 1 ELSE 0 END AS liked_by_me,
       CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END AS following_author
     FROM posts p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN likes l ON l.post_id = p.id AND l.user_id = ?
     LEFT JOIN follows f ON f.following_id = p.user_id AND f.follower_id = ?
     WHERE p.id = ?`,
  )
    .bind(viewerId ?? "", viewerId ?? "", postId)
    .first<PostRow>();
  return row ? hydratePost(row) : null;
}

async function queryComments(env: Env, postId: string) {
  const { results } = await env.DB.prepare(
    `SELECT
       c.id, c.post_id, c.user_id, c.parent_id, c.reply_to_handle, c.body, c.created_at,
       u.handle AS author_handle,
       u.display_name AS author_display_name,
       u.avatar_color AS author_avatar_color,
       u.avatar_key AS author_avatar_key
     FROM comments c
     JOIN users u ON u.id = c.user_id
     WHERE c.post_id = ?
     ORDER BY c.created_at ASC
     LIMIT 400`,
  )
    .bind(postId)
    .all<CommentRow>();
  return results.map(hydrateComment);
}

async function handleApi(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method === "GET" && path === "/api/health") {
    return json({ ok: true, service: "vivid", time: Date.now() });
  }

  // ---- Media streaming from KV ----
  if (method === "GET" && path.startsWith("/api/media/")) {
    const key = decodeURIComponent(path.slice("/api/media/".length));
    if (!key || key.length > 200 || key.includes("..")) return errorJson("Invalid media key", 400);
    const { value, metadata } = await env.MEDIA.getWithMetadata<{ contentType?: string }>(
      key,
      "stream",
    );
    if (!value) return errorJson("Media not found", 404);
    return new Response(value, {
      status: 200,
      headers: {
        "Content-Type": metadata?.contentType ?? "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // ---- Auth ----
  if (method === "GET" && path === "/api/auth/me") {
    const user = await getSessionUser(request, env);
    return json({ user });
  }

  if (method === "POST" && path === "/api/auth/signup") {
    const body = await readJsonBody<{
      handle?: string;
      displayName?: string;
      password?: string;
      bio?: string;
      avatarColor?: string;
    }>(request);
    if (!body) return errorJson("Invalid JSON body");
    const handle = normalizeHandle(body.handle ?? "");
    const displayName = (body.displayName ?? "").trim().slice(0, 40);
    const password = body.password ?? "";
    const bio = (body.bio ?? "").trim().slice(0, 180);
    const avatarColor =
      body.avatarColor && isValidHexColor(body.avatarColor)
        ? body.avatarColor
        : AVATAR_PALETTE[Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] % AVATAR_PALETTE.length)];

    if (!isValidHandle(handle)) {
      return errorJson("Handle must be 3–24 characters using letters, numbers, or underscores.");
    }
    if (displayName.length < 1) return errorJson("Display name is required.");
    if (password.length < 6 || password.length > 128) {
      return errorJson("Password must be at least 6 characters.");
    }

    const existing = await env.DB.prepare("SELECT id FROM users WHERE handle = ?")
      .bind(handle)
      .first<{ id: string }>();
    if (existing) return errorJson(`@${handle} is already taken.`, 409);

    const id = crypto.randomUUID();
    const passwordHash = await hashPassword(password);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO users (id, handle, display_name, bio, avatar_color, banner_color, password_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, handle, displayName, bio, avatarColor, "#1f2937", passwordHash, now)
      .run();

    const token = await createSession(env, id);
    const user: PublicUser = {
      id,
      handle,
      displayName,
      bio,
      avatarColor,
      avatarUrl: null,
      bannerColor: "#1f2937",
      createdAt: now,
    };
    return json({ user }, 201, { "Set-Cookie": buildSessionCookie(request, token) });
  }

  if (method === "POST" && path === "/api/auth/login") {
    const body = await readJsonBody<{ handle?: string; password?: string }>(request);
    if (!body) return errorJson("Invalid JSON body");
    const handle = normalizeHandle(body.handle ?? "");
    const password = body.password ?? "";
    if (!handle || !password) return errorJson("Handle and password are required.");

    const row = await env.DB.prepare(
      "SELECT id, handle, display_name, bio, avatar_color, avatar_key, banner_color, password_hash, created_at FROM users WHERE handle = ?",
    )
      .bind(handle)
      .first<UserRow>();

    if (!row || !row.password_hash || !(await verifyPassword(password, row.password_hash))) {
      return errorJson("Invalid handle or password.", 401);
    }

    const token = await createSession(env, row.id);
    return json({ user: toPublicUser(row) }, 200, {
      "Set-Cookie": buildSessionCookie(request, token),
    });
  }

  if (method === "POST" && path === "/api/auth/logout") {
    await deleteSession(request, env);
    return json({ ok: true }, 200, { "Set-Cookie": buildSessionCookie(request, null) });
  }

  if (method === "PATCH" && path === "/api/auth/profile") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);

    const contentType = request.headers.get("Content-Type") ?? "";
    let displayName = me.displayName;
    let bio = me.bio;
    let avatarColor = me.avatarColor;
    let bannerColor = me.bannerColor;
    let newAvatarKey: string | null | undefined;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const dn = form.get("displayName");
      const b = form.get("bio");
      const ac = form.get("avatarColor");
      const bc = form.get("bannerColor");
      if (typeof dn === "string" && dn.trim()) displayName = dn.trim().slice(0, 40);
      if (typeof b === "string") bio = b.trim().slice(0, 180);
      if (typeof ac === "string" && isValidHexColor(ac)) avatarColor = ac;
      if (typeof bc === "string" && isValidHexColor(bc)) bannerColor = bc;
      const avatarFile = form.get("avatar");
      if (avatarFile instanceof File && avatarFile.size > 0) {
        if (avatarFile.size > MAX_AVATAR_BYTES) return errorJson("Avatar image exceeds 1.5 MB.");
        if (!ALLOWED_IMAGE_TYPES.has(avatarFile.type)) {
          return errorJson("Avatar must be PNG, JPEG, or WebP.");
        }
        const key = `avatar-${me.id}-${crypto.randomUUID()}`;
        await env.MEDIA.put(key, avatarFile.stream(), {
          metadata: { contentType: avatarFile.type },
        });
        newAvatarKey = key;
      }
      if (form.get("removeAvatar") === "1") newAvatarKey = null;
    } else {
      const body = await readJsonBody<{
        displayName?: string;
        bio?: string;
        avatarColor?: string;
        bannerColor?: string;
      }>(request);
      if (!body) return errorJson("Invalid JSON body");
      if (typeof body.displayName === "string" && body.displayName.trim()) {
        displayName = body.displayName.trim().slice(0, 40);
      }
      if (typeof body.bio === "string") bio = body.bio.trim().slice(0, 180);
      if (typeof body.avatarColor === "string" && isValidHexColor(body.avatarColor)) {
        avatarColor = body.avatarColor;
      }
      if (typeof body.bannerColor === "string" && isValidHexColor(body.bannerColor)) {
        bannerColor = body.bannerColor;
      }
    }

    if (newAvatarKey !== undefined) {
      await env.DB.prepare(
        "UPDATE users SET display_name = ?, bio = ?, avatar_color = ?, banner_color = ?, avatar_key = ? WHERE id = ?",
      )
        .bind(displayName, bio, avatarColor, bannerColor, newAvatarKey, me.id)
        .run();
    } else {
      await env.DB.prepare(
        "UPDATE users SET display_name = ?, bio = ?, avatar_color = ?, banner_color = ? WHERE id = ?",
      )
        .bind(displayName, bio, avatarColor, bannerColor, me.id)
        .run();
    }

    const updated = await env.DB.prepare(
      "SELECT id, handle, display_name, bio, avatar_color, avatar_key, banner_color, created_at FROM users WHERE id = ?",
    )
      .bind(me.id)
      .first<UserRow>();
    return json({ user: updated ? toPublicUser(updated) : me });
  }

  // ---- Users: Search & Suggested ----
  if (method === "GET" && (path === "/api/users/search" || path === "/api/users/suggested")) {
    const me = await getSessionUser(request, env);
    const q = (url.searchParams.get("q") ?? "").trim().replace(/^@+/, "");
    const limit = Math.min(25, Math.max(1, Number(url.searchParams.get("limit") ?? "12") || 12));

    type DirRow = UserRow & {
      post_count: number;
      follower_count: number;
      is_following: number;
    };

    let rows: DirRow[];
    if (path === "/api/users/search" && q) {
      const pattern = `%${escapeLike(q)}%`;
      const res = await env.DB.prepare(
        `SELECT
           u.id, u.handle, u.display_name, u.bio, u.avatar_color, u.avatar_key, u.banner_color, u.created_at,
           (SELECT COUNT(*) FROM posts WHERE user_id = u.id) AS post_count,
           (SELECT COUNT(*) FROM follows WHERE following_id = u.id) AS follower_count,
           CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END AS is_following
         FROM users u
         LEFT JOIN follows f ON f.following_id = u.id AND f.follower_id = ?
         WHERE u.handle LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\'
         ORDER BY (CASE WHEN LOWER(u.handle) = LOWER(?) THEN 0 ELSE 1 END), post_count DESC, follower_count DESC
         LIMIT ?`,
      )
        .bind(me?.id ?? "", pattern, pattern, q, limit)
        .all<DirRow>();
      rows = res.results;
    } else {
      const res = await env.DB.prepare(
        `SELECT
           u.id, u.handle, u.display_name, u.bio, u.avatar_color, u.avatar_key, u.banner_color, u.created_at,
           (SELECT COUNT(*) FROM posts WHERE user_id = u.id) AS post_count,
           (SELECT COUNT(*) FROM follows WHERE following_id = u.id) AS follower_count,
           CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END AS is_following
         FROM users u
         LEFT JOIN follows f ON f.following_id = u.id AND f.follower_id = ?
         ORDER BY post_count DESC, follower_count DESC, u.created_at DESC
         LIMIT ?`,
      )
        .bind(me?.id ?? "", limit)
        .all<DirRow>();
      rows = res.results;
    }

    return json({
      users: rows.map((r) => ({
        ...toPublicUser(r),
        postCount: r.post_count,
        followerCount: r.follower_count,
        following: Boolean(r.is_following),
        isSelf: me?.id === r.id,
      })),
    });
  }

  // ---- User Profile & Follow & Profile Post History ----
  const userPostsMatch = /^\/api\/users\/([^/]+)\/posts$/.exec(path);
  if (method === "GET" && userPostsMatch) {
    const handle = normalizeHandle(decodeURIComponent(userPostsMatch[1]));
    const target = await env.DB.prepare("SELECT id FROM users WHERE handle = ?")
      .bind(handle)
      .first<{ id: string }>();
    if (!target) return errorJson("User not found.", 404);

    const me = await getSessionUser(request, env);
    const filter = url.searchParams.get("filter") ?? "posts";
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? "0") || 0);
    const limit = Math.min(30, Math.max(1, Number(url.searchParams.get("limit") ?? "20") || 20));

    let sql: string;
    let params: unknown[];
    if (filter === "likes") {
      sql = `SELECT
               p.*,
               u.handle AS author_handle,
               u.display_name AS author_display_name,
               u.avatar_color AS author_avatar_color,
               u.avatar_key AS author_avatar_key,
               CASE WHEN ml.user_id IS NOT NULL THEN 1 ELSE 0 END AS liked_by_me,
               CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END AS following_author
             FROM likes ul
             JOIN posts p ON p.id = ul.post_id
             JOIN users u ON u.id = p.user_id
             LEFT JOIN likes ml ON ml.post_id = p.id AND ml.user_id = ?
             LEFT JOIN follows f ON f.following_id = p.user_id AND f.follower_id = ?
             WHERE ul.user_id = ?
             ORDER BY ul.created_at DESC
             LIMIT ? OFFSET ?`;
      params = [me?.id ?? "", me?.id ?? "", target.id, limit + 1, offset];
    } else if (filter === "animations") {
      sql = `SELECT
               p.*,
               u.handle AS author_handle,
               u.display_name AS author_display_name,
               u.avatar_color AS author_avatar_color,
               u.avatar_key AS author_avatar_key,
               CASE WHEN ml.user_id IS NOT NULL THEN 1 ELSE 0 END AS liked_by_me,
               CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END AS following_author
             FROM posts p
             JOIN users u ON u.id = p.user_id
             LEFT JOIN likes ml ON ml.post_id = p.id AND ml.user_id = ?
             LEFT JOIN follows f ON f.following_id = p.user_id AND f.follower_id = ?
             WHERE p.user_id = ? AND (
               p.media_type IN ('gif', 'video')
               OR p.slides_json LIKE '%"mediaType":"gif"%'
               OR p.slides_json LIKE '%"mediaType":"video"%'
             )
             ORDER BY p.created_at DESC
             LIMIT ? OFFSET ?`;
      params = [me?.id ?? "", me?.id ?? "", target.id, limit + 1, offset];
    } else {
      sql = `SELECT
               p.*,
               u.handle AS author_handle,
               u.display_name AS author_display_name,
               u.avatar_color AS author_avatar_color,
               u.avatar_key AS author_avatar_key,
               CASE WHEN ml.user_id IS NOT NULL THEN 1 ELSE 0 END AS liked_by_me,
               CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END AS following_author
             FROM posts p
             JOIN users u ON u.id = p.user_id
             LEFT JOIN likes ml ON ml.post_id = p.id AND ml.user_id = ?
             LEFT JOIN follows f ON f.following_id = p.user_id AND f.follower_id = ?
             WHERE p.user_id = ?
             ORDER BY p.created_at DESC
             LIMIT ? OFFSET ?`;
      params = [me?.id ?? "", me?.id ?? "", target.id, limit + 1, offset];
    }

    const { results } = await env.DB.prepare(sql).bind(...params).all<PostRow>();
    const hasMore = results.length > limit;
    const slice = hasMore ? results.slice(0, limit) : results;
    return json({
      posts: slice.map(hydratePost),
      nextOffset: hasMore ? offset + limit : null,
    });
  }

  const followMatch = /^\/api\/users\/([^/]+)\/follow$/.exec(path);
  if (method === "POST" && followMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in to follow artists.", 401);
    const handle = normalizeHandle(decodeURIComponent(followMatch[1]));
    const target = await env.DB.prepare("SELECT id FROM users WHERE handle = ?")
      .bind(handle)
      .first<{ id: string }>();
    if (!target) return errorJson("User not found.", 404);
    if (target.id === me.id) return errorJson("You can't follow yourself.");

    const existing = await env.DB.prepare(
      "SELECT 1 AS ok FROM follows WHERE follower_id = ? AND following_id = ?",
    )
      .bind(me.id, target.id)
      .first();
    let following: boolean;
    if (existing) {
      await env.DB.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?")
        .bind(me.id, target.id)
        .run();
      following = false;
    } else {
      await env.DB.prepare(
        "INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)",
      )
        .bind(me.id, target.id, Date.now())
        .run();
      following = true;
      await dispatchNotification(env, ctx, {
        recipientId: target.id,
        actor: me,
        kind: "follow",
      });
    }
    const counts = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM follows WHERE following_id = ?",
    )
      .bind(target.id)
      .first<{ n: number }>();
    return json({ following, followerCount: counts?.n ?? 0 });
  }

  const profileMatch = /^\/api\/users\/([^/]+)$/.exec(path);
  if (method === "GET" && profileMatch) {
    const handle = normalizeHandle(decodeURIComponent(profileMatch[1]));
    const me = await getSessionUser(request, env);
    type ProfileRow = UserRow & {
      post_count: number;
      animation_count: number;
      like_given_count: number;
      follower_count: number;
      following_count: number;
      total_likes_received: number;
      is_following: number;
    };
    const row = await env.DB.prepare(
      `SELECT
         u.id, u.handle, u.display_name, u.bio, u.avatar_color, u.avatar_key, u.banner_color, u.created_at,
         (SELECT COUNT(*) FROM posts WHERE user_id = u.id) AS post_count,
         (SELECT COUNT(*) FROM posts WHERE user_id = u.id AND (media_type IN ('gif', 'video') OR slides_json LIKE '%"mediaType":"gif"%' OR slides_json LIKE '%"mediaType":"video"%')) AS animation_count,
         (SELECT COUNT(*) FROM likes WHERE user_id = u.id) AS like_given_count,
         (SELECT COUNT(*) FROM follows WHERE following_id = u.id) AS follower_count,
         (SELECT COUNT(*) FROM follows WHERE follower_id = u.id) AS following_count,
         COALESCE((SELECT SUM(like_count) FROM posts WHERE user_id = u.id), 0) AS total_likes_received,
         CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END AS is_following
       FROM users u
       LEFT JOIN follows f ON f.following_id = u.id AND f.follower_id = ?
       WHERE u.handle = ?`,
    )
      .bind(me?.id ?? "", handle)
      .first<ProfileRow>();
    if (!row) return errorJson("Profile not found.", 404);
    return json({
      profile: {
        ...toPublicUser(row),
        postCount: row.post_count,
        animationCount: row.animation_count,
        likedCount: row.like_given_count,
        followerCount: row.follower_count,
        followingCount: row.following_count,
        totalLikesReceived: row.total_likes_received,
        following: Boolean(row.is_following),
        isSelf: me?.id === row.id,
      },
    });
  }

  // ---- Posts Feed & Create ----
  if (method === "GET" && path === "/api/posts") {
    const me = await getSessionUser(request, env);
    const tab = url.searchParams.get("tab") ?? "for_you";
    const q = (url.searchParams.get("q") ?? "").trim();
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? "0") || 0);
    const limit = Math.min(30, Math.max(1, Number(url.searchParams.get("limit") ?? "20") || 20));

    if (tab === "following" && !me) {
      return json({ posts: [], nextOffset: null, requiresAuth: true });
    }

    const where: string[] = [];
    const params: unknown[] = [me?.id ?? "", me?.id ?? ""];

    if (tab === "following" && me) {
      where.push(
        "(p.user_id = ? OR EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = ? AND f2.following_id = p.user_id))",
      );
      params.push(me.id, me.id);
    }

    if (q) {
      const cleanQ = q.replace(/^[@#]+/, "");
      const pat = `%${escapeLike(cleanQ)}%`;
      where.push(
        "(p.title LIKE ? ESCAPE '\\' OR p.caption LIKE ? ESCAPE '\\' OR p.tags LIKE ? ESCAPE '\\' OR u.handle LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\')",
      );
      params.push(pat, pat, pat, pat, pat);
    }

    const whereClause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const orderClause =
      tab === "for_you"
        ? "ORDER BY ((p.like_count * 3 + p.comment_count * 4) + (p.created_at / 3600000.0) * 0.25) DESC, p.created_at DESC"
        : "ORDER BY p.created_at DESC, p.id DESC";

    const sql = `SELECT
       p.*,
       u.handle AS author_handle,
       u.display_name AS author_display_name,
       u.avatar_color AS author_avatar_color,
       u.avatar_key AS author_avatar_key,
       CASE WHEN l.user_id IS NOT NULL THEN 1 ELSE 0 END AS liked_by_me,
       CASE WHEN f.follower_id IS NOT NULL THEN 1 ELSE 0 END AS following_author
     FROM posts p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN likes l ON l.post_id = p.id AND l.user_id = ?
     LEFT JOIN follows f ON f.following_id = p.user_id AND f.follower_id = ?
     ${whereClause}
     ${orderClause}
     LIMIT ? OFFSET ?`;

    const { results } = await env.DB.prepare(sql)
      .bind(...params, limit + 1, offset)
      .all<PostRow>();
    const hasMore = results.length > limit;
    const slice = hasMore ? results.slice(0, limit) : results;

    return json({
      posts: slice.map(hydratePost),
      nextOffset: hasMore ? offset + limit : null,
    });
  }

  if (method === "POST" && path === "/api/posts") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in to publish artwork.", 401);

    const form = await request.formData();

    const title = String(form.get("title") ?? "Untitled").trim().slice(0, 80) || "Untitled";
    const caption = String(form.get("caption") ?? "").trim().slice(0, 600);
    const tags = normalizePostTagsCsv(String(form.get("tags") ?? ""));

    const rawAllowSave = form.get("allowSave");
    const allowSave = rawAllowSave === "1" || rawAllowSave === "true" ? 1 : 0;
    const rawAllowCopy = form.get("allowCopy");
    const allowCopy = rawAllowCopy === "1" || rawAllowCopy === "true" ? 1 : 0;

    const rawAllowRemix = form.get("allowRemix");
    const wantsRemix = rawAllowRemix === "1" || rawAllowRemix === "true";

    const rawGore = form.get("isGore");
    const rawSpoiler = form.get("hasSpoiler");
    const { ageRating, isGore, spoilerText, hasSpoiler } = normalizeSpoilerFields({
      ageRating: String(form.get("ageRating") ?? "all"),
      isGore: rawGore === "1" || rawGore === "true",
      hasSpoiler: rawSpoiler === "1" || rawSpoiler === "true",
      spoilerText: String(form.get("spoilerText") ?? ""),
    });

    const rawSlideCount = Number(form.get("slideCount") ?? "1");
    const slideCount = Number.isFinite(rawSlideCount)
      ? Math.min(MAX_POST_SLIDES, Math.max(1, Math.round(rawSlideCount)))
      : 1;

    interface PendingSlide {
      media: File;
      poster: File | null;
      mediaType: "image" | "gif" | "video";
      width: number;
      height: number;
      layerCount: number;
      fps: number | null;
      name: string;
      remixFile: File | null;
      remixEncoding: "gzip" | "identity";
    }

    const pendingSlides: PendingSlide[] = [];
    for (let i = 0; i < slideCount; i++) {
      const mediaEntry = form.get(`media_${i}`) ?? (i === 0 ? form.get("media") : null);
      if (!(mediaEntry instanceof File) || mediaEntry.size === 0) {
        return errorJson(`Slide ${i + 1} artwork file is required.`);
      }
      if (mediaEntry.size > MAX_MEDIA_BYTES) {
        return errorJson(`Slide ${i + 1} artwork file exceeds 12 MB limit.`);
      }
      if (!ALLOWED_MEDIA_TYPES.has(mediaEntry.type)) {
        return errorJson(
          `Slide ${i + 1} has unsupported format. Use PNG, WebP, JPEG, GIF, or WebM/MP4.`,
        );
      }

      const posterEntry = form.get(`poster_${i}`) ?? (i === 0 ? form.get("poster") : null);
      const validPoster =
        posterEntry instanceof File &&
        posterEntry.size > 0 &&
        posterEntry.size <= MAX_MEDIA_BYTES &&
        ALLOWED_IMAGE_TYPES.has(posterEntry.type)
          ? posterEntry
          : null;

      const w = Math.min(
        16384,
        Math.max(1, Math.round(Number(form.get(`width_${i}`) ?? form.get("width")) || 1024)),
      );
      const h = Math.min(
        16384,
        Math.max(1, Math.round(Number(form.get(`height_${i}`) ?? form.get("height")) || 1024)),
      );
      const layers = Math.min(
        100,
        Math.max(
          1,
          Math.round(Number(form.get(`layerCount_${i}`) ?? form.get("layerCount")) || 1),
        ),
      );
      const rawFps = Number(form.get(`fps_${i}`) ?? form.get("fps"));
      const fps = Number.isFinite(rawFps) && rawFps > 0 ? Math.min(60, Math.round(rawFps)) : null;
      const slideName =
        String(form.get(`name_${i}`) ?? (i === 0 ? title : `Slide ${i + 1}`))
          .trim()
          .slice(0, 80) || title;

      const mediaType: "image" | "gif" | "video" =
        mediaEntry.type === "image/gif"
          ? "gif"
          : mediaEntry.type.startsWith("video/")
            ? "video"
            : "image";

      let validRemix: File | null = null;
      const remixEncoding =
        (form.get(`remixEncoding_${i}`) ?? form.get("remixEncoding")) === "gzip"
          ? "gzip"
          : "identity";
      if (wantsRemix) {
        const remixEntry =
          form.get(`remixBundle_${i}`) ?? (i === 0 ? form.get("remixBundle") : null);
        if (!(remixEntry instanceof File) || remixEntry.size === 0) {
          return errorJson(
            `Remix project data for slide ${i + 1} is required when Allow Remixing is enabled.`,
          );
        }
        if (remixEntry.size > MAX_REMIX_BYTES) {
          return errorJson(`Slide ${i + 1} remix project file exceeds 20 MB limit.`);
        }
        if (!ALLOWED_REMIX_TYPES.has(remixEntry.type)) {
          return errorJson(`Slide ${i + 1} has an invalid remix project format.`);
        }
        validRemix = remixEntry;
      }

      pendingSlides.push({
        media: mediaEntry,
        poster: validPoster,
        mediaType,
        width: w,
        height: h,
        layerCount: layers,
        fps,
        name: slideName,
        remixFile: validRemix,
        remixEncoding,
      });
    }

    const postId = crypto.randomUUID().replace(/-/g, "").slice(0, 14);
    const slidesMeta: StoredSlideMeta[] = [];

    for (let i = 0; i < pendingSlides.length; i++) {
      const s = pendingSlides[i];
      const mediaKey = `post-${postId}-s${i}-${crypto.randomUUID()}`;
      await env.MEDIA.put(mediaKey, s.media.stream(), {
        metadata: { contentType: s.media.type },
      });

      let posterKey: string | null = null;
      if (s.poster) {
        posterKey = `poster-${postId}-s${i}-${crypto.randomUUID()}`;
        await env.MEDIA.put(posterKey, s.poster.stream(), {
          metadata: { contentType: s.poster.type },
        });
      }

      let remixKey: string | null = null;
      if (wantsRemix && s.remixFile) {
        remixKey = `remix-${postId}-s${i}-${crypto.randomUUID()}`;
        await env.MEDIA.put(remixKey, s.remixFile.stream(), {
          metadata: {
            contentType: s.remixEncoding === "gzip" ? "application/gzip" : "application/json",
            encoding: s.remixEncoding,
          },
        });
      }

      slidesMeta.push({
        mediaKey,
        posterKey,
        mediaType: s.mediaType,
        width: s.width,
        height: s.height,
        layerCount: s.layerCount,
        fps: s.fps,
        name: s.name,
        remixKey,
      });
    }

    const primary = slidesMeta[0];
    const hasAnyRemix = slidesMeta.some((s) => Boolean(s.remixKey));
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO posts
        (id, user_id, title, caption, tags, media_key, poster_key, media_type, width, height, layer_count, fps, allow_save, allow_copy, allow_remix, remix_key, age_rating, is_gore, has_spoiler, spoiler_text, slides_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        postId,
        me.id,
        title,
        caption,
        tags,
        primary.mediaKey,
        primary.posterKey,
        primary.mediaType,
        primary.width,
        primary.height,
        primary.layerCount,
        primary.fps,
        allowSave,
        allowCopy,
        hasAnyRemix ? 1 : 0,
        primary.remixKey,
        ageRating,
        isGore,
        hasSpoiler,
        spoilerText,
        JSON.stringify(slidesMeta),
        now,
      )
      .run();

    const post = await queryPostById(env, postId, me.id);
    ctx.waitUntil(dispatchFollowingPostNotifications(env, ctx, me, postId, title));
    return json({ post }, 201);
  }

  // ---- Single Post, Like, Comments, Delete ----
  const postLikeMatch = /^\/api\/posts\/([^/]+)\/like$/.exec(path);
  if (method === "POST" && postLikeMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in to like artwork.", 401);
    const postId = decodeURIComponent(postLikeMatch[1]);
    const exists = await env.DB.prepare("SELECT id, user_id, title FROM posts WHERE id = ?")
      .bind(postId)
      .first<{ id: string; user_id: string; title: string }>();
    if (!exists) return errorJson("Post not found.", 404);

    const has = await env.DB.prepare("SELECT 1 AS ok FROM likes WHERE post_id = ? AND user_id = ?")
      .bind(postId, me.id)
      .first();
    let liked: boolean;
    if (has) {
      await env.DB.prepare("DELETE FROM likes WHERE post_id = ? AND user_id = ?")
        .bind(postId, me.id)
        .run();
      liked = false;
    } else {
      await env.DB.prepare("INSERT OR IGNORE INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)")
        .bind(postId, me.id, Date.now())
        .run();
      liked = true;
      await dispatchNotification(env, ctx, {
        recipientId: exists.user_id,
        actor: me,
        kind: "like",
        postId,
        postTitle: exists.title,
      });
    }
    const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM likes WHERE post_id = ?")
      .bind(postId)
      .first<{ n: number }>();
    const likeCount = countRow?.n ?? 0;
    await env.DB.prepare("UPDATE posts SET like_count = ? WHERE id = ?")
      .bind(likeCount, postId)
      .run();
    return json({ liked, likeCount });
  }

  const postCommentsMatch = /^\/api\/posts\/([^/]+)\/comments$/.exec(path);
  if (postCommentsMatch) {
    const postId = decodeURIComponent(postCommentsMatch[1]);
    if (method === "GET") {
      const comments = await queryComments(env, postId);
      return json({ comments });
    }
    if (method === "POST") {
      const me = await getSessionUser(request, env);
      if (!me) return errorJson("Sign in to comment.", 401);
      const postRow = await env.DB.prepare("SELECT id, user_id, title FROM posts WHERE id = ?")
        .bind(postId)
        .first<{ id: string; user_id: string; title: string }>();
      if (!postRow) return errorJson("Post not found.", 404);

      const body = await readJsonBody<{ body?: string; parentId?: string | null }>(request);
      const text = (body?.body ?? "").trim().slice(0, 500);
      if (!text) return errorJson("Comment cannot be empty.");

      const requestedParentId =
        typeof body?.parentId === "string" ? body.parentId.trim() : "";
      let rootParentId: string | null = null;
      let replyToHandle: string | null = null;
      let parentAuthorId: string | null = null;

      if (requestedParentId) {
        const parent = await env.DB.prepare(
          `SELECT c.id, c.parent_id, c.user_id, u.handle AS author_handle
           FROM comments c
           JOIN users u ON u.id = c.user_id
           WHERE c.id = ? AND c.post_id = ?`,
        )
          .bind(requestedParentId, postId)
          .first<{
            id: string;
            parent_id: string | null;
            user_id: string;
            author_handle: string;
          }>();
        if (!parent) return errorJson("Parent comment not found.", 404);
        rootParentId = parent.parent_id ?? parent.id;
        replyToHandle = parent.author_handle;
        parentAuthorId = parent.user_id;
      }

      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 14);
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO comments (id, post_id, user_id, parent_id, reply_to_handle, body, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(id, postId, me.id, rootParentId, replyToHandle, text, now)
        .run();
      const cnt = await env.DB.prepare("SELECT COUNT(*) AS n FROM comments WHERE post_id = ?")
        .bind(postId)
        .first<{ n: number }>();
      const commentCount = cnt?.n ?? 0;
      await env.DB.prepare("UPDATE posts SET comment_count = ? WHERE id = ?")
        .bind(commentCount, postId)
        .run();

      if (parentAuthorId) {
        await dispatchNotification(env, ctx, {
          recipientId: parentAuthorId,
          actor: me,
          kind: "reply",
          postId,
          postTitle: postRow.title,
          commentId: id,
          previewText: text,
        });
        if (postRow.user_id !== parentAuthorId) {
          await dispatchNotification(env, ctx, {
            recipientId: postRow.user_id,
            actor: me,
            kind: "comment",
            postId,
            postTitle: postRow.title,
            commentId: id,
            previewText: text,
          });
        }
      } else {
        await dispatchNotification(env, ctx, {
          recipientId: postRow.user_id,
          actor: me,
          kind: "comment",
          postId,
          postTitle: postRow.title,
          commentId: id,
          previewText: text,
        });
      }

      return json(
        {
          comment: {
            id,
            postId,
            parentId: rootParentId,
            replyToHandle,
            body: text,
            createdAt: now,
            author: {
              id: me.id,
              handle: me.handle,
              displayName: me.displayName,
              avatarColor: me.avatarColor,
              avatarUrl: me.avatarUrl,
            },
          },
          commentCount,
        },
        201,
      );
    }
  }

  const delCommentMatch = /^\/api\/comments\/([^/]+)$/.exec(path);
  if (method === "DELETE" && delCommentMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const commentId = decodeURIComponent(delCommentMatch[1]);
    const row = await env.DB.prepare(
      `SELECT c.id, c.post_id, c.user_id, p.user_id AS post_author_id
       FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?`,
    )
      .bind(commentId)
      .first<{ id: string; post_id: string; user_id: string; post_author_id: string }>();
    if (!row) return errorJson("Comment not found.", 404);
    if (row.user_id !== me.id && row.post_author_id !== me.id) {
      return errorJson("Not allowed to delete this comment.", 403);
    }
    await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(commentId).run();
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS n FROM comments WHERE post_id = ?")
      .bind(row.post_id)
      .first<{ n: number }>();
    const commentCount = cnt?.n ?? 0;
    await env.DB.prepare("UPDATE posts SET comment_count = ? WHERE id = ?")
      .bind(commentCount, row.post_id)
      .run();
    return json({ ok: true, commentCount });
  }

  const postDownloadMatch = /^\/api\/posts\/([^/]+)\/download$/.exec(path);
  if (method === "GET" && postDownloadMatch) {
    const postId = decodeURIComponent(postDownloadMatch[1]);
    const slideIdx = Math.max(0, Math.round(Number(url.searchParams.get("slide") ?? "0") || 0));
    const row = await env.DB.prepare(
      "SELECT id, title, media_key, poster_key, media_type, allow_save, slides_json FROM posts WHERE id = ?",
    )
      .bind(postId)
      .first<{
        id: string;
        title: string;
        media_key: string;
        poster_key: string | null;
        media_type: string;
        allow_save: number;
        slides_json: string | null;
      }>();
    if (!row) return errorJson("Post not found.", 404);
    if (!row.allow_save) {
      return errorJson("The creator has not enabled saving on this post.", 403);
    }
    const slides = parseStoredSlides(row);
    const targetSlide = slides[slideIdx] ?? slides[0];
    const { value, metadata } = await env.MEDIA.getWithMetadata<{ contentType?: string }>(
      targetSlide.mediaKey,
      "stream",
    );
    if (!value) return errorJson("Artwork media not found.", 404);
    const mime = metadata?.contentType ?? "image/png";
    const ext =
      mime === "image/gif" || targetSlide.mediaType === "gif"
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
    const baseName =
      (targetSlide.name || row.title || "artwork")
        .replace(/[^a-zA-Z0-9._-]+/g, "_")
        .replace(/^_+|_+$/g, "") || "artwork";
    return new Response(value, {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Content-Disposition": `attachment; filename="${baseName}.${ext}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const postCopyMatch = /^\/api\/posts\/([^/]+)\/copy$/.exec(path);
  if (method === "GET" && postCopyMatch) {
    const postId = decodeURIComponent(postCopyMatch[1]);
    const slideIdx = Math.max(0, Math.round(Number(url.searchParams.get("slide") ?? "0") || 0));
    const row = await env.DB.prepare(
      "SELECT id, media_key, poster_key, media_type, allow_copy, slides_json FROM posts WHERE id = ?",
    )
      .bind(postId)
      .first<{
        id: string;
        media_key: string;
        poster_key: string | null;
        media_type: string;
        allow_copy: number;
        slides_json: string | null;
      }>();
    if (!row) return errorJson("Post not found.", 404);
    if (!row.allow_copy) {
      return errorJson("The creator has not enabled copying on this post.", 403);
    }
    const slides = parseStoredSlides(row);
    const targetSlide = slides[slideIdx] ?? slides[0];
    const copyKey =
      targetSlide.mediaType === "video" && targetSlide.posterKey
        ? targetSlide.posterKey
        : targetSlide.mediaKey;
    const { value, metadata } = await env.MEDIA.getWithMetadata<{ contentType?: string }>(
      copyKey,
      "stream",
    );
    if (!value) return errorJson("Artwork media not found.", 404);
    return new Response(value, {
      status: 200,
      headers: {
        "Content-Type": metadata?.contentType ?? "image/png",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const postRemixMatch = /^\/api\/posts\/([^/]+)\/remix$/.exec(path);
  if (method === "GET" && postRemixMatch) {
    const postId = decodeURIComponent(postRemixMatch[1]);
    const slideIdx = Math.max(0, Math.round(Number(url.searchParams.get("slide") ?? "0") || 0));
    const row = await env.DB.prepare(
      "SELECT id, media_key, poster_key, media_type, allow_remix, remix_key, slides_json FROM posts WHERE id = ?",
    )
      .bind(postId)
      .first<{
        id: string;
        media_key: string;
        poster_key: string | null;
        media_type: string;
        allow_remix: number;
        remix_key: string | null;
        slides_json: string | null;
      }>();
    if (!row) return errorJson("Post not found.", 404);
    const slides = parseStoredSlides(row);
    const targetSlide = slides[slideIdx] ?? slides[0];
    if (!row.allow_remix || !targetSlide.remixKey) {
      return errorJson("The creator has not enabled remixing on this artwork.", 403);
    }
    const { value, metadata } = await env.MEDIA.getWithMetadata<{
      contentType?: string;
      encoding?: string;
    }>(targetSlide.remixKey, "stream");
    if (!value) return errorJson("Remix project data not found.", 404);

    ctx.waitUntil(
      env.DB.prepare("UPDATE posts SET remix_count = remix_count + 1 WHERE id = ?")
        .bind(postId)
        .run(),
    );

    return new Response(value, {
      status: 200,
      headers: {
        "Content-Type": metadata?.contentType ?? "application/json",
        "X-Vivid-Remix-Encoding": metadata?.encoding ?? "identity",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const singlePostMatch = /^\/api\/posts\/([^/]+)$/.exec(path);
  if (singlePostMatch) {
    const postId = decodeURIComponent(singlePostMatch[1]);
    if (method === "GET") {
      const me = await getSessionUser(request, env);
      const post = await queryPostById(env, postId, me?.id ?? null);
      if (!post) return errorJson("Post not found.", 404);
      const comments = await queryComments(env, postId);
      return json({ post, comments });
    }
    if (method === "PATCH") {
      const me = await getSessionUser(request, env);
      if (!me) return errorJson("Sign in required.", 401);
      const row = await env.DB.prepare(
        `SELECT id, user_id, title, caption, tags, media_key, poster_key, media_type,
                allow_save, allow_copy, allow_remix, remix_key,
                age_rating, is_gore, has_spoiler, spoiler_text, slides_json
         FROM posts WHERE id = ?`,
      )
        .bind(postId)
        .first<{
          id: string;
          user_id: string;
          title: string;
          caption: string;
          tags: string;
          media_key: string;
          poster_key: string | null;
          media_type: string;
          allow_save: number;
          allow_copy: number;
          allow_remix: number;
          remix_key: string | null;
          age_rating: string | null;
          is_gore: number | null;
          has_spoiler: number | null;
          spoiler_text: string | null;
          slides_json: string | null;
        }>();
      if (!row) return errorJson("Post not found.", 404);
      if (row.user_id !== me.id) return errorJson("You can only edit your own posts.", 403);

      const body = await readJsonBody<{
        title?: string;
        caption?: string;
        tags?: string[] | string;
        allowSave?: boolean;
        allowCopy?: boolean;
        allowRemix?: boolean;
        ageRating?: string;
        isGore?: boolean;
        hasSpoiler?: boolean;
        spoilerText?: string;
      }>(request);
      if (!body) return errorJson("Invalid JSON body");

      const title =
        typeof body.title === "string" ? body.title.trim().slice(0, 80) : row.title;
      if (!title) return errorJson("Post title cannot be empty.");

      const caption =
        typeof body.caption === "string" ? body.caption.trim().slice(0, 600) : row.caption;
      const tags =
        Array.isArray(body.tags)
          ? normalizePostTagsCsv(body.tags.join(","))
          : typeof body.tags === "string"
            ? normalizePostTagsCsv(body.tags)
            : row.tags;

      const allowSave =
        typeof body.allowSave === "boolean" ? (body.allowSave ? 1 : 0) : row.allow_save;
      const allowCopy =
        typeof body.allowCopy === "boolean" ? (body.allowCopy ? 1 : 0) : row.allow_copy;

      const storedSlides = parseStoredSlides(row);
      const hasStoredRemix = storedSlides.some((s) => Boolean(s.remixKey));
      const allowRemix =
        typeof body.allowRemix === "boolean" ? (body.allowRemix ? 1 : 0) : row.allow_remix;
      if (allowRemix === 1 && !hasStoredRemix) {
        return errorJson(
          "Remix layers were not packaged when this post was published.",
          400,
        );
      }

      const { ageRating, isGore, spoilerText, hasSpoiler } = normalizeSpoilerFields({
        ageRating:
          typeof body.ageRating === "string" ? body.ageRating : (row.age_rating ?? "all"),
        isGore: typeof body.isGore === "boolean" ? body.isGore : Boolean(row.is_gore),
        hasSpoiler:
          typeof body.hasSpoiler === "boolean" ? body.hasSpoiler : Boolean(row.has_spoiler),
        spoilerText:
          typeof body.spoilerText === "string" ? body.spoilerText : (row.spoiler_text ?? ""),
      });

      const editedAt = Date.now();
      await env.DB.prepare(
        `UPDATE posts
         SET title = ?, caption = ?, tags = ?,
             allow_save = ?, allow_copy = ?, allow_remix = ?,
             age_rating = ?, is_gore = ?, has_spoiler = ?, spoiler_text = ?,
             edited_at = ?
         WHERE id = ?`,
      )
        .bind(
          title,
          caption,
          tags,
          allowSave,
          allowCopy,
          allowRemix,
          ageRating,
          isGore,
          hasSpoiler,
          spoilerText,
          editedAt,
          postId,
        )
        .run();

      const post = await queryPostById(env, postId, me.id);
      return json({ post });
    }
    if (method === "DELETE") {
      const me = await getSessionUser(request, env);
      if (!me) return errorJson("Sign in required.", 401);
      const row = await env.DB.prepare(
        "SELECT id, user_id, media_key, poster_key, media_type, remix_key, slides_json FROM posts WHERE id = ?",
      )
        .bind(postId)
        .first<{
          id: string;
          user_id: string;
          media_key: string;
          poster_key: string | null;
          media_type: string;
          remix_key: string | null;
          slides_json: string | null;
        }>();
      if (!row) return errorJson("Post not found.", 404);
      if (row.user_id !== me.id) return errorJson("You can only delete your own posts.", 403);
      const keys = new Set<string>([row.media_key]);
      if (row.poster_key) keys.add(row.poster_key);
      if (row.remix_key) keys.add(row.remix_key);
      for (const s of parseStoredSlides(row)) {
        if (s.mediaKey) keys.add(s.mediaKey);
        if (s.posterKey) keys.add(s.posterKey);
        if (s.remixKey) keys.add(s.remixKey);
      }
      await env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(postId).run();
      ctx.waitUntil(Promise.all([...keys].map((k) => env.MEDIA.delete(k))));
      return json({ ok: true });
    }
  }

  // ---- Real-Time Collab Mode API & WebSocket Routing ----
  if (method === "POST" && path === "/api/collab/create") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in to enable Collab mode.", 401);

    const form = await request.formData();
    const snapshot = form.get("snapshot");
    if (!(snapshot instanceof File) || snapshot.size === 0) {
      return errorJson("Artwork project data is required to start Collab mode.");
    }
    if (snapshot.size > MAX_SNAPSHOT_BYTES) {
      return errorJson("Project snapshot exceeds 24 MB Collab limit.");
    }
    const encoding = form.get("snapshotEncoding") === "gzip" ? "gzip" : "identity";
    const title = String(form.get("title") ?? "Untitled").trim().slice(0, 80) || "Untitled";
    const width = Math.min(8192, Math.max(1, Math.round(Number(form.get("width")) || 1024)));
    const height = Math.min(8192, Math.max(1, Math.round(Number(form.get("height")) || 1024)));
    const background = String(form.get("background") ?? "white").slice(0, 24);
    const isAnimation = form.get("isAnimation") === "1" ? 1 : 0;

    const roomId = crypto.randomUUID().replace(/-/g, "").slice(0, 14);
    let code = generateCollabCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const taken = await env.DB.prepare("SELECT id FROM collab_rooms WHERE code = ?")
        .bind(code)
        .first();
      if (!taken) break;
      code = generateCollabCode();
    }

    const snapshotKey = `collab-${roomId}-${crypto.randomUUID()}`;
    await env.MEDIA.put(snapshotKey, snapshot.stream(), {
      metadata: {
        contentType: encoding === "gzip" ? "application/gzip" : "application/json",
        encoding,
      },
    });

    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO collab_rooms
        (id, code, owner_id, title, width, height, background, is_animation, snapshot_key, code_enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
      .bind(roomId, code, me.id, title, width, height, background, isAnimation, snapshotKey, now, now)
      .run();

    await env.DB.prepare(
      `INSERT INTO collab_members (room_id, user_id, role, color_index, joined_at)
       VALUES (?, ?, 'owner', 0, ?)`,
    )
      .bind(roomId, me.id, now)
      .run();

    const members = await queryRoomMembers(env, roomId);
    return json(
      {
        room: {
          id: roomId,
          code,
          ownerId: me.id,
          ownerHandle: me.handle,
          title,
          width,
          height,
          background,
          isAnimation: Boolean(isAnimation),
          codeEnabled: true,
          createdAt: now,
          updatedAt: now,
        },
        members,
      },
      201,
    );
  }

  if (method === "POST" && path === "/api/collab/join") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in to join a Collab artwork.", 401);
    const body = await readJsonBody<{ code?: string }>(request);
    const formatted = normalizeCollabCode(body?.code ?? "");
    if (!formatted) {
      return errorJson("Enter a valid 16-character Collab code (XXXX-XXXX-XXXX-XXXX).");
    }

    const room = await env.DB.prepare(
      `SELECT r.*, u.handle AS owner_handle
       FROM collab_rooms r JOIN users u ON u.id = r.owner_id
       WHERE r.code = ?`,
    )
      .bind(formatted)
      .first<CollabRoomRow & { owner_handle: string }>();
    if (!room) return errorJson("No Collab artwork matches that code.", 404);

    const existingMember = await env.DB.prepare(
      "SELECT role, color_index FROM collab_members WHERE room_id = ? AND user_id = ?",
    )
      .bind(room.id, me.id)
      .first<{ role: string; color_index: number }>();

    if (!existingMember) {
      if (!room.code_enabled) {
        return errorJson("The owner has paused joining via code for this artwork.", 403);
      }
      const colorIndex = await pickAutoColorIndex(env, room.id);
      await env.DB.prepare(
        `INSERT INTO collab_members (room_id, user_id, role, color_index, joined_at)
         VALUES (?, ?, 'editor', ?, ?)`,
      )
        .bind(room.id, me.id, colorIndex, Date.now())
        .run();
      await env.COLLAB_ROOM.getByName(room.id).notifyMembersUpdated();
    }

    const members = await queryRoomMembers(env, room.id);
    const myRole = existingMember?.role === "owner" || room.owner_id === me.id ? "owner" : "editor";
    return json({
      room: {
        id: room.id,
        code: myRole === "owner" ? room.code : formatted,
        ownerId: room.owner_id,
        ownerHandle: room.owner_handle,
        title: room.title,
        width: room.width,
        height: room.height,
        background: room.background,
        isAnimation: Boolean(room.is_animation),
        codeEnabled: Boolean(room.code_enabled),
        role: myRole,
        createdAt: room.created_at,
        updatedAt: room.updated_at,
      },
      members,
    });
  }

  if (method === "GET" && path === "/api/collab/presence") {
    const me = await getSessionUser(request, env);
    if (!me) return json({ activeByRoom: {}, removedRoomIds: [] });
    const raw = (url.searchParams.get("rooms") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 40);
    if (!raw.length) return json({ activeByRoom: {}, removedRoomIds: [] });

    const placeholders = raw.map(() => "?").join(",");
    const { results } = await env.DB.prepare(
      `SELECT room_id FROM collab_members WHERE user_id = ? AND room_id IN (${placeholders})`,
    )
      .bind(me.id, ...raw)
      .all<{ room_id: string }>();

    const allowedSet = new Set(results.map((r) => r.room_id));
    const removedRoomIds = raw.filter((id) => !allowedSet.has(id));
    const activeByRoom: Record<string, unknown[]> = {};

    await Promise.all(
      [...allowedSet].map(async (roomId) => {
        try {
          activeByRoom[roomId] = await env.COLLAB_ROOM.getByName(roomId).getActiveEditors();
        } catch {
          activeByRoom[roomId] = [];
        }
      }),
    );

    return json({ activeByRoom, removedRoomIds });
  }

  const collabWsMatch = /^\/api\/collab\/([^/]+)\/ws$/.exec(path);
  if (method === "GET" && collabWsMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in to open a Collab artwork.", 401);
    const roomId = decodeURIComponent(collabWsMatch[1]);
    const room = await env.DB.prepare("SELECT id, owner_id FROM collab_rooms WHERE id = ?")
      .bind(roomId)
      .first<{ id: string; owner_id: string }>();
    if (!room) return errorJson("Collab room not found or deleted.", 404);

    const member = await env.DB.prepare(
      "SELECT role, color_index FROM collab_members WHERE room_id = ? AND user_id = ?",
    )
      .bind(roomId, me.id)
      .first<{ role: string; color_index: number }>();
    if (!member) return errorJson("You are no longer a collaborator on this artwork.", 403);

    const clientId = (url.searchParams.get("clientId") ?? crypto.randomUUID()).slice(0, 48);
    const peerPayload = {
      clientId,
      userId: me.id,
      handle: me.handle,
      displayName: me.displayName,
      avatarColor: me.avatarColor,
      avatarUrl: me.avatarUrl,
      colorIndex: member.color_index,
      role: room.owner_id === me.id || member.role === "owner" ? "owner" : "editor",
    };

    const headers = new Headers(request.headers);
    headers.set("X-Vivid-Peer", encodeURIComponent(JSON.stringify(peerPayload)));
    const forward = new Request(request.url, { headers, method: "GET" });
    return env.COLLAB_ROOM.getByName(roomId).fetch(forward);
  }

  const collabSnapMatch = /^\/api\/collab\/([^/]+)\/snapshot$/.exec(path);
  if (collabSnapMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const roomId = decodeURIComponent(collabSnapMatch[1]);
    const member = await env.DB.prepare(
      "SELECT role FROM collab_members WHERE room_id = ? AND user_id = ?",
    )
      .bind(roomId, me.id)
      .first<{ role: string }>();
    if (!member) return errorJson("Access denied.", 403);

    const room = await env.DB.prepare(
      "SELECT id, snapshot_key, updated_at FROM collab_rooms WHERE id = ?",
    )
      .bind(roomId)
      .first<{ id: string; snapshot_key: string; updated_at: number }>();
    if (!room) return errorJson("Collab room not found.", 404);

    if (method === "GET") {
      const { value, metadata } = await env.MEDIA.getWithMetadata<{
        contentType?: string;
        encoding?: string;
      }>(room.snapshot_key, "stream");
      if (!value) return errorJson("Snapshot not found.", 404);
      return new Response(value, {
        status: 200,
        headers: {
          "Content-Type": metadata?.contentType ?? "application/json",
          "X-Vivid-Snapshot-Encoding": metadata?.encoding ?? "identity",
          "Cache-Control": "no-store",
        },
      });
    }

    if (method === "PUT" || method === "POST") {
      const form = await request.formData();
      const snapshot = form.get("snapshot");
      if (!(snapshot instanceof File) || snapshot.size === 0 || snapshot.size > MAX_SNAPSHOT_BYTES) {
        return errorJson("Invalid snapshot payload.");
      }
      const encoding = form.get("snapshotEncoding") === "gzip" ? "gzip" : "identity";
      const newKey = `collab-${roomId}-${crypto.randomUUID()}`;
      await env.MEDIA.put(newKey, snapshot.stream(), {
        metadata: {
          contentType: encoding === "gzip" ? "application/gzip" : "application/json",
          encoding,
        },
      });
      const now = Date.now();
      const oldKey = room.snapshot_key;
      await env.DB.prepare("UPDATE collab_rooms SET snapshot_key = ?, updated_at = ? WHERE id = ?")
        .bind(newKey, now, roomId)
        .run();
      if (oldKey && oldKey !== newKey) {
        ctx.waitUntil(env.MEDIA.delete(oldKey));
      }
      return json({ ok: true, updatedAt: now });
    }
  }

  const collabCodeMatch = /^\/api\/collab\/([^/]+)\/code$/.exec(path);
  if (method === "POST" && collabCodeMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const roomId = decodeURIComponent(collabCodeMatch[1]);
    const room = await env.DB.prepare("SELECT id, owner_id FROM collab_rooms WHERE id = ?")
      .bind(roomId)
      .first<{ id: string; owner_id: string }>();
    if (!room) return errorJson("Collab room not found.", 404);
    if (room.owner_id !== me.id) {
      return errorJson("Only the artwork owner can regenerate the Collab code.", 403);
    }

    let code = generateCollabCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const taken = await env.DB.prepare("SELECT id FROM collab_rooms WHERE code = ?")
        .bind(code)
        .first();
      if (!taken) break;
      code = generateCollabCode();
    }
    await env.DB.prepare("UPDATE collab_rooms SET code = ?, updated_at = ? WHERE id = ?")
      .bind(code, Date.now(), roomId)
      .run();
    return json({ code });
  }

  const collabLeaveMatch = /^\/api\/collab\/([^/]+)\/leave$/.exec(path);
  if (method === "POST" && collabLeaveMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const roomId = decodeURIComponent(collabLeaveMatch[1]);
    const room = await env.DB.prepare("SELECT id, owner_id FROM collab_rooms WHERE id = ?")
      .bind(roomId)
      .first<{ id: string; owner_id: string }>();
    if (!room) return json({ ok: true });
    if (room.owner_id === me.id) {
      return errorJson("Owners cannot leave their own artwork — delete or manage Collab settings instead.");
    }
    await env.DB.prepare("DELETE FROM collab_members WHERE room_id = ? AND user_id = ?")
      .bind(roomId, me.id)
      .run();
    ctx.waitUntil(env.COLLAB_ROOM.getByName(roomId).kickUser(me.id, "Left Collab artwork"));
    return json({ ok: true });
  }

  const collabMemberMatch = /^\/api\/collab\/([^/]+)\/members(?:\/([^/]+))?$/.exec(path);
  if (collabMemberMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const roomId = decodeURIComponent(collabMemberMatch[1]);
    const targetUserId = collabMemberMatch[2] ? decodeURIComponent(collabMemberMatch[2]) : null;
    const room = await env.DB.prepare("SELECT id, owner_id FROM collab_rooms WHERE id = ?")
      .bind(roomId)
      .first<{ id: string; owner_id: string }>();
    if (!room) return errorJson("Collab room not found.", 404);
    if (room.owner_id !== me.id) {
      return errorJson("Only the owner can manage collaborators.", 403);
    }

    if (method === "DELETE" && targetUserId) {
      if (targetUserId === room.owner_id) {
        return errorJson("Cannot remove the artwork owner.");
      }
      await env.DB.prepare("DELETE FROM collab_members WHERE room_id = ? AND user_id = ?")
        .bind(roomId, targetUserId)
        .run();
      await env.COLLAB_ROOM.getByName(roomId).kickUser(
        targetUserId,
        "Removed from Collab by artwork owner",
      );
      const members = await queryRoomMembers(env, roomId);
      return json({ members });
    }
  }

  const collabRoomMatch = /^\/api\/collab\/([^/]+)$/.exec(path);
  if (collabRoomMatch) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const roomId = decodeURIComponent(collabRoomMatch[1]);
    const room = await env.DB.prepare(
      `SELECT r.*, u.handle AS owner_handle
       FROM collab_rooms r JOIN users u ON u.id = r.owner_id
       WHERE r.id = ?`,
    )
      .bind(roomId)
      .first<CollabRoomRow & { owner_handle: string }>();
    if (!room) return errorJson("Collab room not found.", 404);

    const member = await env.DB.prepare(
      "SELECT role FROM collab_members WHERE room_id = ? AND user_id = ?",
    )
      .bind(roomId, me.id)
      .first<{ role: string }>();
    if (!member) return errorJson("Access denied.", 403);

    const isOwner = room.owner_id === me.id;

    if (method === "GET") {
      const [members, activeEditors] = await Promise.all([
        queryRoomMembers(env, roomId),
        env.COLLAB_ROOM.getByName(roomId).getActiveEditors().catch(() => []),
      ]);
      return json({
        room: {
          id: room.id,
          code: room.code,
          ownerId: room.owner_id,
          ownerHandle: room.owner_handle,
          title: room.title,
          width: room.width,
          height: room.height,
          background: room.background,
          isAnimation: Boolean(room.is_animation),
          codeEnabled: Boolean(room.code_enabled),
          isOwner,
          createdAt: room.created_at,
          updatedAt: room.updated_at,
        },
        members,
        activeEditors,
      });
    }

    if (method === "PATCH") {
      if (!isOwner) return errorJson("Only the owner can edit Collab settings.", 403);
      const body = await readJsonBody<{ title?: string; codeEnabled?: boolean }>(request);
      if (!body) return errorJson("Invalid JSON body");
      const title =
        typeof body.title === "string" && body.title.trim()
          ? body.title.trim().slice(0, 80)
          : room.title;
      const codeEnabled =
        typeof body.codeEnabled === "boolean" ? (body.codeEnabled ? 1 : 0) : room.code_enabled;
      await env.DB.prepare(
        "UPDATE collab_rooms SET title = ?, code_enabled = ?, updated_at = ? WHERE id = ?",
      )
        .bind(title, codeEnabled, Date.now(), roomId)
        .run();
      return json({ ok: true, title, codeEnabled: Boolean(codeEnabled) });
    }

    if (method === "DELETE") {
      if (!isOwner) {
        return errorJson("Only the owner can delete this collaborative artwork.", 403);
      }
      await env.DB.prepare("DELETE FROM collab_rooms WHERE id = ?").bind(roomId).run();
      ctx.waitUntil(
        Promise.all([
          env.MEDIA.delete(room.snapshot_key),
          env.COLLAB_ROOM.getByName(roomId).closeRoomDeleted(),
        ]),
      );
      return json({ ok: true });
    }
  }

  // ---- Notifications & Preferences ----
  if (method === "GET" && path === "/api/notifications") {
    const me = await getSessionUser(request, env);
    if (!me) return json({ notifications: [], unreadCount: 0 });
    const [rowsRes, unreadRow] = await Promise.all([
      env.DB.prepare(
        `SELECT
           n.id, n.recipient_id, n.actor_id, n.kind, n.post_id, n.comment_id,
           n.preview_text, n.is_read, n.created_at,
           u.handle AS actor_handle, u.display_name AS actor_display_name,
           u.avatar_color AS actor_avatar_color, u.avatar_key AS actor_avatar_key,
           p.title AS post_title, p.media_key AS post_media_key, p.poster_key AS post_poster_key,
           p.has_spoiler AS post_has_spoiler, p.age_rating AS post_age_rating, p.is_gore AS post_is_gore
         FROM notifications n
         JOIN users u ON u.id = n.actor_id
         LEFT JOIN posts p ON p.id = n.post_id
         WHERE n.recipient_id = ?
         ORDER BY n.created_at DESC
         LIMIT 60`,
      )
        .bind(me.id)
        .all<NotificationRow>(),
      env.DB.prepare(
        "SELECT COUNT(*) AS n FROM notifications WHERE recipient_id = ? AND is_read = 0",
      )
        .bind(me.id)
        .first<{ n: number }>(),
    ]);
    return json({
      notifications: rowsRes.results.map(hydrateNotification),
      unreadCount: unreadRow?.n ?? 0,
    });
  }

  if (method === "POST" && path === "/api/notifications/read") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const body = await readJsonBody<{ id?: string }>(request);
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (id) {
      await env.DB.prepare(
        "UPDATE notifications SET is_read = 1 WHERE recipient_id = ? AND id = ?",
      )
        .bind(me.id, id)
        .run();
    } else {
      await env.DB.prepare("UPDATE notifications SET is_read = 1 WHERE recipient_id = ?")
        .bind(me.id)
        .run();
    }
    const unreadRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM notifications WHERE recipient_id = ? AND is_read = 0",
    )
      .bind(me.id)
      .first<{ n: number }>();
    return json({ ok: true, unreadCount: unreadRow?.n ?? 0 });
  }

  if (method === "DELETE" && path === "/api/notifications") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    await env.DB.prepare("DELETE FROM notifications WHERE recipient_id = ?").bind(me.id).run();
    return json({ ok: true, unreadCount: 0 });
  }

  if (path === "/api/notifications/prefs") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    if (method === "GET") {
      return json({ prefs: await getUserNotificationPrefs(env, me.id) });
    }
    if (method === "PATCH") {
      const cur = await getUserNotificationPrefs(env, me.id);
      const body = await readJsonBody<Partial<NotificationPrefs>>(request);
      if (!body) return errorJson("Invalid JSON body");
      const next: NotificationPrefs = {
        pushEnabled:
          typeof body.pushEnabled === "boolean" ? body.pushEnabled : cur.pushEnabled,
        notifyLikes:
          typeof body.notifyLikes === "boolean" ? body.notifyLikes : cur.notifyLikes,
        notifyComments:
          typeof body.notifyComments === "boolean" ? body.notifyComments : cur.notifyComments,
        notifyReplies:
          typeof body.notifyReplies === "boolean" ? body.notifyReplies : cur.notifyReplies,
        notifyFollows:
          typeof body.notifyFollows === "boolean" ? body.notifyFollows : cur.notifyFollows,
        notifyFollowingPosts:
          typeof body.notifyFollowingPosts === "boolean"
            ? body.notifyFollowingPosts
            : cur.notifyFollowingPosts,
      };
      await env.DB.prepare(
        `INSERT INTO notification_prefs
           (user_id, push_enabled, notify_likes, notify_comments, notify_replies, notify_follows, notify_following_posts, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           push_enabled = excluded.push_enabled,
           notify_likes = excluded.notify_likes,
           notify_comments = excluded.notify_comments,
           notify_replies = excluded.notify_replies,
           notify_follows = excluded.notify_follows,
           notify_following_posts = excluded.notify_following_posts,
           updated_at = excluded.updated_at`,
      )
        .bind(
          me.id,
          next.pushEnabled ? 1 : 0,
          next.notifyLikes ? 1 : 0,
          next.notifyComments ? 1 : 0,
          next.notifyReplies ? 1 : 0,
          next.notifyFollows ? 1 : 0,
          next.notifyFollowingPosts ? 1 : 0,
          Date.now(),
        )
        .run();
      return json({ prefs: next });
    }
  }

  // ---- Web Push (VAPID) for iOS Home Screen PWA, Android Chrome & Windows Desktop ----
  if (method === "GET" && path === "/api/push/vapid-key") {
    const keys = await getOrCreateVapidKeys(env);
    return json({ publicKey: keys.publicKey });
  }

  if (method === "POST" && path === "/api/push/subscribe") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in to enable push notifications.", 401);
    const body = await readJsonBody<{
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
      platform?: string;
    }>(request);
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
    const p256dh = typeof body?.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
    const auth = typeof body?.keys?.auth === "string" ? body.keys.auth.trim() : "";
    const platform =
      typeof body?.platform === "string" ? body.platform.trim().slice(0, 24) : "web";
    if (!endpoint.startsWith("https://") || !p256dh || !auth) {
      return errorJson("Valid Web Push endpoint and encryption keys are required.");
    }
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const now = Date.now();
    const ua = (request.headers.get("User-Agent") ?? "").slice(0, 200);
    await env.DB.prepare(
      `INSERT INTO push_subscriptions
         (id, user_id, endpoint, p256dh, auth, platform, user_agent, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         user_id = excluded.user_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         platform = excluded.platform,
         user_agent = excluded.user_agent,
         updated_at = excluded.updated_at`,
    )
      .bind(id, me.id, endpoint, p256dh, auth, platform, ua, now, now)
      .run();
    return json({ ok: true });
  }

  if (
    (method === "POST" && path === "/api/push/unsubscribe") ||
    (method === "DELETE" && path === "/api/push/subscribe")
  ) {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const body = await readJsonBody<{ endpoint?: string }>(request);
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
    if (endpoint) {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?")
        .bind(me.id, endpoint)
        .run();
    } else {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").bind(me.id).run();
    }
    return json({ ok: true });
  }

  if (method === "POST" && path === "/api/push/test") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);
    const { results: subs } = await env.DB.prepare(
      "SELECT id, user_id, endpoint, p256dh, auth, platform FROM push_subscriptions WHERE user_id = ?",
    )
      .bind(me.id)
      .all<PushSubscriptionRow>();
    if (!subs.length) {
      return json({ ok: false, sent: 0, failed: 0, subscriptionCount: 0 });
    }
    const vapid = await getOrCreateVapidKeys(env);
    const results = await Promise.allSettled(
      subs.map((s) =>
        sendWebPushNotification(
          env,
          s,
          {
            title: "Vivid Notifications Ready",
            body: `Alerts enabled for @${me.handle}: likes, comments, replies, follows & followed artists.`,
            icon: "/icon-192.png",
            badge: "/icon-192.png",
            tag: "vivid-test",
            url: "/#catalogue",
            kind: "test",
          },
          vapid,
        ),
      ),
    );
    let sent = 0;
    let failed = 0;
    for (const r of results) {
      if (r.status === "fulfilled" && r.value.ok) sent++;
      else failed++;
    }
    return json({ ok: sent > 0, sent, failed, subscriptionCount: subs.length });
  }

  // ---- Per-Account Cloud Art Library Sync ----
  if (path === "/api/account/library") {
    const me = await getSessionUser(request, env);
    if (!me) return errorJson("Sign in required.", 401);

    if (method === "GET") {
      const row = await env.DB.prepare(
        "SELECT library_key, updated_at FROM user_libraries WHERE user_id = ?",
      )
        .bind(me.id)
        .first<{ library_key: string; updated_at: number }>();
      if (!row) {
        return json({ exists: false }, 200);
      }
      const { value, metadata } = await env.MEDIA.getWithMetadata<{
        encoding?: string;
        updatedAt?: number;
      }>(row.library_key, "stream");
      if (!value) {
        return json({ exists: false }, 200);
      }
      return new Response(value, {
        status: 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Cache-Control": "no-store",
          "X-Library-Exists": "1",
          "X-Library-Encoding": metadata?.encoding === "gzip" ? "gzip" : "identity",
          "X-Library-Updated-At": String(row.updated_at),
        },
      });
    }

    if (method === "PUT") {
      const len = Number(request.headers.get("Content-Length") ?? "0");
      if (len > MAX_SNAPSHOT_BYTES) {
        return errorJson("Account art library exceeds 24 MB cloud sync limit.", 413);
      }
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength === 0) {
        return errorJson("Empty library payload.", 400);
      }
      if (bytes.byteLength > MAX_SNAPSHOT_BYTES) {
        return errorJson("Account art library exceeds 24 MB cloud sync limit.", 413);
      }

      const encoding =
        request.headers.get("X-Library-Encoding") === "gzip" ? "gzip" : "identity";
      const rawTs = Number(request.headers.get("X-Library-Updated-At") ?? Date.now());
      const updatedAt = Number.isFinite(rawTs) && rawTs > 0 ? Math.round(rawTs) : Date.now();

      const prev = await env.DB.prepare(
        "SELECT library_key FROM user_libraries WHERE user_id = ?",
      )
        .bind(me.id)
        .first<{ library_key: string }>();

      const key = `lib-${me.id}-${crypto.randomUUID()}`;
      await env.MEDIA.put(key, bytes, {
        metadata: {
          contentType: encoding === "gzip" ? "application/gzip" : "application/json",
          encoding,
          updatedAt,
        },
      });

      await env.DB.prepare(
        `INSERT INTO user_libraries (user_id, library_key, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET library_key = excluded.library_key, updated_at = excluded.updated_at`,
      )
        .bind(me.id, key, updatedAt)
        .run();

      if (prev?.library_key && prev.library_key !== key) {
        ctx.waitUntil(env.MEDIA.delete(prev.library_key));
      }
      return json({ ok: true, updatedAt });
    }
  }

  return errorJson("Not found.", 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    try {
      return await handleApi(request, env, ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(
        JSON.stringify({ message: "api error", path: url.pathname, method: request.method, error: message }),
      );
      return errorJson("Internal server error.", 500);
    }
  },
} satisfies ExportedHandler<Env>;
