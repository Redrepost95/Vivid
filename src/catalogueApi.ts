// Frontend API client & session store for Vivid's social Art Catalogue and Accounts.
import { showNote } from "./imageExport";

export interface PublicUser {
  id: string;
  handle: string;
  displayName: string;
  bio: string;
  avatarColor: string;
  avatarUrl: string | null;
  bannerColor: string;
  createdAt: number;
}

export interface DirectoryUser extends PublicUser {
  postCount: number;
  followerCount: number;
  following: boolean;
  isSelf: boolean;
}

export interface ProfileDetails extends DirectoryUser {
  animationCount: number;
  likedCount: number;
  followingCount: number;
  totalLikesReceived: number;
}

export interface PostAuthor {
  id: string;
  handle: string;
  displayName: string;
  avatarColor: string;
  avatarUrl: string | null;
  following?: boolean;
}

export type AgeRating = "all" | "13+" | "16+" | "18+";

export interface PostSlide {
  index: number;
  mediaUrl: string;
  posterUrl: string | null;
  mediaType: "image" | "gif" | "video";
  width: number;
  height: number;
  layerCount: number;
  fps: number | null;
  name: string;
  allowRemix: boolean;
}

export interface CataloguePost {
  id: string;
  title: string;
  caption: string;
  tags: string[];
  mediaUrl: string;
  posterUrl: string | null;
  mediaType: "image" | "gif" | "video";
  width: number;
  height: number;
  layerCount: number;
  fps: number | null;
  allowSave: boolean;
  allowCopy: boolean;
  allowRemix: boolean;
  hasRemixBundle?: boolean;
  remixCount: number;
  ageRating: AgeRating;
  isGore: boolean;
  hasSpoiler: boolean;
  spoilerText: string;
  slides?: PostSlide[];
  likeCount: number;
  commentCount: number;
  createdAt: number;
  editedAt?: number | null;
  liked: boolean;
  author: PostAuthor;
}

/** Normalized non-empty slide array for any post (works for single-slide & slideshow posts). */
export function slidesOfPost(post: CataloguePost): PostSlide[] {
  if (post.slides && post.slides.length > 0) return post.slides;
  return [
    {
      index: 0,
      mediaUrl: post.mediaUrl,
      posterUrl: post.posterUrl,
      mediaType: post.mediaType,
      width: post.width,
      height: post.height,
      layerCount: post.layerCount,
      fps: post.fps,
      name: post.title,
      allowRemix: post.allowRemix,
    },
  ];
}

export interface PostComment {
  id: string;
  postId: string;
  parentId?: string | null;
  replyToHandle?: string | null;
  body: string;
  createdAt: number;
  author: PostAuthor;
}

export type NotificationKind =
  | "like"
  | "comment"
  | "reply"
  | "follow"
  | "following_post";

export interface CatalogueNotification {
  id: string;
  kind: NotificationKind;
  postId: string | null;
  postTitle: string | null;
  postThumbUrl: string | null;
  commentId: string | null;
  previewText: string;
  read: boolean;
  createdAt: number;
  actor: PostAuthor;
}

export interface ServerNotificationPrefs {
  pushEnabled: boolean;
  notifyLikes: boolean;
  notifyComments: boolean;
  notifyReplies: boolean;
  notifyFollows: boolean;
  notifyFollowingPosts: boolean;
}

export type FeedTab = "for_you" | "latest" | "following";
export type ProfileFilter = "posts" | "animations" | "likes";

let cachedUser: PublicUser | null = null;
let sessionChecked = false;
const authListeners = new Set<(user: PublicUser | null) => void>();

export type AuthTransitionKind = "signup" | "login" | "logout";

interface AuthLibraryHooks {
  beforeLogout?: (prevUser: PublicUser | null) => Promise<void> | void;
  onTransition?: (
    user: PublicUser | null,
    kind: AuthTransitionKind,
    prevUser: PublicUser | null,
  ) => Promise<void> | void;
}

let authLibraryHooks: AuthLibraryHooks = {};

export function registerAuthLibraryHooks(hooks: AuthLibraryHooks): void {
  authLibraryHooks = hooks;
}

export function currentAccount(): PublicUser | null {
  return cachedUser;
}

export function onAccountChange(listener: (user: PublicUser | null) => void): () => void {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

function setAccount(user: PublicUser | null): void {
  cachedUser = user;
  sessionChecked = true;
  for (const listener of authListeners) listener(user);
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
  });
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
        : `Request failed (${response.status})`;
    throw new Error(msg);
  }
  return payload as T;
}

export async function loadSession(force = false): Promise<PublicUser | null> {
  if (sessionChecked && !force) return cachedUser;
  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 4000) : 0;
    try {
      const { user } = await apiRequest<{ user: PublicUser | null }>("/api/auth/me", {
        signal: controller?.signal,
      });
      setAccount(user);
      return user;
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  } catch {
    sessionChecked = true;
    return cachedUser;
  }
}

export async function signUpAccount(input: {
  handle: string;
  displayName: string;
  password: string;
  bio?: string;
  avatarColor?: string;
}): Promise<PublicUser> {
  const prev = cachedUser;
  const { user } = await apiRequest<{ user: PublicUser }>("/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  await authLibraryHooks.onTransition?.(user, "signup", prev);
  setAccount(user);
  return user;
}

export async function logInAccount(handle: string, password: string): Promise<PublicUser> {
  const prev = cachedUser;
  const { user } = await apiRequest<{ user: PublicUser }>("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handle, password }),
  });
  await authLibraryHooks.onTransition?.(user, "login", prev);
  setAccount(user);
  return user;
}

export async function logOutAccount(): Promise<void> {
  const prev = cachedUser;
  await authLibraryHooks.beforeLogout?.(prev);
  await apiRequest<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
  await authLibraryHooks.onTransition?.(null, "logout", prev);
  setAccount(null);
}

export async function updateAccountProfile(data: {
  displayName?: string;
  bio?: string;
  avatarColor?: string;
  bannerColor?: string;
  avatarFile?: File | null;
  removeAvatar?: boolean;
}): Promise<PublicUser> {
  let body: BodyInit;
  const headers: Record<string, string> = {};
  if (data.avatarFile || data.removeAvatar) {
    const form = new FormData();
    if (data.displayName !== undefined) form.set("displayName", data.displayName);
    if (data.bio !== undefined) form.set("bio", data.bio);
    if (data.avatarColor !== undefined) form.set("avatarColor", data.avatarColor);
    if (data.bannerColor !== undefined) form.set("bannerColor", data.bannerColor);
    if (data.avatarFile) form.set("avatar", data.avatarFile);
    if (data.removeAvatar) form.set("removeAvatar", "1");
    body = form;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      displayName: data.displayName,
      bio: data.bio,
      avatarColor: data.avatarColor,
      bannerColor: data.bannerColor,
    });
  }
  const { user } = await apiRequest<{ user: PublicUser }>("/api/auth/profile", {
    method: "PATCH",
    headers,
    body,
  });
  setAccount(user);
  return user;
}

export async function fetchFeed(params: {
  tab: FeedTab;
  q?: string;
  offset?: number;
  limit?: number;
}): Promise<{ posts: CataloguePost[]; nextOffset: number | null; requiresAuth?: boolean }> {
  const qs = new URLSearchParams({
    tab: params.tab,
    offset: String(params.offset ?? 0),
    limit: String(params.limit ?? 20),
  });
  if (params.q?.trim()) qs.set("q", params.q.trim());
  return apiRequest(`/api/posts?${qs.toString()}`);
}

export async function fetchPostDetail(
  postId: string,
): Promise<{ post: CataloguePost; comments: PostComment[] }> {
  return apiRequest(`/api/posts/${encodeURIComponent(postId)}`);
}

export interface PublishSlideInput {
  media: Blob;
  filename: string;
  poster?: Blob | null;
  width: number;
  height: number;
  layerCount: number;
  fps?: number | null;
  name: string;
  remixBundle?: Blob | null;
  remixEncoding?: "gzip" | "identity";
}

export async function publishArtworkPost(input: {
  slides: PublishSlideInput[];
  title: string;
  caption: string;
  tags: string;
  allowSave?: boolean;
  allowCopy?: boolean;
  allowRemix?: boolean;
  ageRating?: AgeRating;
  isGore?: boolean;
  hasSpoiler?: boolean;
  spoilerText?: string;
}): Promise<CataloguePost> {
  const form = new FormData();
  form.set("title", input.title);
  form.set("caption", input.caption);
  form.set("tags", input.tags);
  if (input.allowSave) form.set("allowSave", "1");
  if (input.allowCopy) form.set("allowCopy", "1");
  if (input.allowRemix) form.set("allowRemix", "1");
  if (input.ageRating && input.ageRating !== "all") form.set("ageRating", input.ageRating);
  if (input.isGore) form.set("isGore", "1");
  if (input.hasSpoiler) form.set("hasSpoiler", "1");
  if (input.spoilerText) form.set("spoilerText", input.spoilerText);

  form.set("slideCount", String(input.slides.length));
  input.slides.forEach((s, i) => {
    form.set(
      `media_${i}`,
      new File([s.media], s.filename, { type: s.media.type || "image/png" }),
    );
    if (s.poster) {
      form.set(
        `poster_${i}`,
        new File([s.poster], `poster_${i}.png`, { type: s.poster.type || "image/png" }),
      );
    }
    form.set(`width_${i}`, String(s.width));
    form.set(`height_${i}`, String(s.height));
    form.set(`layerCount_${i}`, String(s.layerCount));
    if (s.fps) form.set(`fps_${i}`, String(s.fps));
    form.set(`name_${i}`, s.name);
    if (input.allowRemix && s.remixBundle) {
      const enc = s.remixEncoding ?? "identity";
      form.set(`remixEncoding_${i}`, enc);
      form.set(
        `remixBundle_${i}`,
        new File(
          [s.remixBundle],
          enc === "gzip" ? `project_${i}.vivid.gz` : `project_${i}.vivid.json`,
          { type: enc === "gzip" ? "application/gzip" : "application/json" },
        ),
      );
    }
  });

  const { post } = await apiRequest<{ post: CataloguePost }>("/api/posts", {
    method: "POST",
    body: form,
  });
  return post;
}

export interface UpdatePostPayload {
  title: string;
  caption: string;
  tags: string[];
  allowSave: boolean;
  allowCopy: boolean;
  allowRemix: boolean;
  ageRating: AgeRating;
  isGore: boolean;
  hasSpoiler: boolean;
  spoilerText: string;
}

export async function updateArtworkPost(
  postId: string,
  patch: UpdatePostPayload,
): Promise<CataloguePost> {
  const { post } = await apiRequest<{ post: CataloguePost }>(
    `/api/posts/${encodeURIComponent(postId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  return post;
}

export async function deleteArtworkPost(postId: string): Promise<void> {
  await apiRequest<{ ok: boolean }>(`/api/posts/${encodeURIComponent(postId)}`, {
    method: "DELETE",
  });
}

export async function togglePostLike(
  postId: string,
): Promise<{ liked: boolean; likeCount: number }> {
  return apiRequest(`/api/posts/${encodeURIComponent(postId)}/like`, { method: "POST" });
}

export async function fetchPostComments(postId: string): Promise<PostComment[]> {
  const { comments } = await apiRequest<{ comments: PostComment[] }>(
    `/api/posts/${encodeURIComponent(postId)}/comments`,
  );
  return comments;
}

export async function createPostComment(
  postId: string,
  body: string,
  parentId?: string | null,
): Promise<{ comment: PostComment; commentCount: number }> {
  return apiRequest(`/api/posts/${encodeURIComponent(postId)}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(parentId ? { body, parentId } : { body }),
  });
}

export async function deletePostComment(commentId: string): Promise<{ commentCount: number }> {
  return apiRequest(`/api/comments/${encodeURIComponent(commentId)}`, { method: "DELETE" });
}

export async function searchAccounts(q: string, limit = 10): Promise<DirectoryUser[]> {
  const qs = new URLSearchParams({ q, limit: String(limit) });
  const { users } = await apiRequest<{ users: DirectoryUser[] }>(`/api/users/search?${qs.toString()}`);
  return users;
}

export async function fetchSuggestedAccounts(limit = 10): Promise<DirectoryUser[]> {
  const { users } = await apiRequest<{ users: DirectoryUser[] }>(
    `/api/users/suggested?limit=${limit}`,
  );
  return users;
}

export async function fetchUserProfile(handle: string): Promise<ProfileDetails> {
  const { profile } = await apiRequest<{ profile: ProfileDetails }>(
    `/api/users/${encodeURIComponent(handle)}`,
  );
  return profile;
}

export async function fetchUserPosts(
  handle: string,
  filter: ProfileFilter,
  offset = 0,
  limit = 20,
): Promise<{ posts: CataloguePost[]; nextOffset: number | null }> {
  const qs = new URLSearchParams({
    filter,
    offset: String(offset),
    limit: String(limit),
  });
  return apiRequest(`/api/users/${encodeURIComponent(handle)}/posts?${qs.toString()}`);
}

export async function toggleFollowUser(
  handle: string,
): Promise<{ following: boolean; followerCount: number }> {
  return apiRequest(`/api/users/${encodeURIComponent(handle)}/follow`, { method: "POST" });
}

export function postShareUrl(postId: string): string {
  return `${location.origin}${location.pathname}#catalogue/post/${encodeURIComponent(postId)}`;
}

export async function copyPostLink(postId: string): Promise<void> {
  const url = postShareUrl(postId);
  try {
    await navigator.clipboard.writeText(url);
    showNote("Post link copied");
  } catch {
    const input = document.createElement("input");
    input.value = url;
    document.body.append(input);
    input.select();
    document.execCommand("copy");
    input.remove();
    showNote("Post link copied");
  }
}

export async function sharePost(post: CataloguePost): Promise<void> {
  const url = postShareUrl(post.id);
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: `${post.title} — @${post.author.handle} on Vivid`,
        text: post.caption || post.title,
        url,
      });
      return;
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
    }
  }
  await copyPostLink(post.id);
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export async function fetchNotifications(): Promise<{
  notifications: CatalogueNotification[];
  unreadCount: number;
}> {
  return apiRequest("/api/notifications");
}

export async function markNotificationsRead(id?: string): Promise<{ unreadCount: number }> {
  return apiRequest("/api/notifications/read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(id ? { id } : {}),
  });
}

export async function clearNotifications(): Promise<void> {
  await apiRequest<{ ok: boolean }>("/api/notifications", { method: "DELETE" });
}

export async function fetchServerNotificationPrefs(): Promise<ServerNotificationPrefs> {
  const { prefs } = await apiRequest<{ prefs: ServerNotificationPrefs }>(
    "/api/notifications/prefs",
  );
  return prefs;
}

export async function updateServerNotificationPrefs(
  patch: Partial<ServerNotificationPrefs>,
): Promise<ServerNotificationPrefs> {
  const { prefs } = await apiRequest<{ prefs: ServerNotificationPrefs }>(
    "/api/notifications/prefs",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  return prefs;
}

export async function fetchVapidPublicKey(): Promise<string> {
  const { publicKey } = await apiRequest<{ publicKey: string }>("/api/push/vapid-key");
  return publicKey;
}

export async function savePushSubscription(
  sub: PushSubscriptionJSON,
  platform: string,
): Promise<void> {
  await apiRequest<{ ok: boolean }>("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint: sub.endpoint,
      keys: sub.keys,
      platform,
    }),
  });
}

export async function removePushSubscription(endpoint?: string): Promise<void> {
  await apiRequest<{ ok: boolean }>("/api/push/unsubscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(endpoint ? { endpoint } : {}),
  });
}

export async function sendTestPushNotification(): Promise<{
  ok: boolean;
  sent: number;
  failed: number;
  subscriptionCount: number;
}> {
  return apiRequest("/api/push/test", { method: "POST" });
}

/** Crisp square Vivid avatar element (photo or monogram fallback). */
export function createAvatar(
  user: { displayName: string; avatarColor: string; avatarUrl?: string | null },
  sizeClass = "",
): HTMLElement {
  const box = document.createElement("span");
  box.className = `cat-avatar${sizeClass ? ` ${sizeClass}` : ""}`;
  box.style.backgroundColor = user.avatarColor || "#2f8cf0";
  if (user.avatarUrl) {
    const img = document.createElement("img");
    img.src = user.avatarUrl;
    img.alt = user.displayName;
    img.loading = "lazy";
    box.append(img);
  } else {
    const initials = user.displayName
      .trim()
      .split(/\s+/)
      .map((p) => p[0] ?? "")
      .join("")
      .slice(0, 2)
      .toUpperCase();
    box.textContent = initials || "?";
  }
  return box;
}
