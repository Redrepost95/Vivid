// Artist Profile screen: banner, bio, stats, Follow / Edit Profile, and tabbed post history.
import { openEditProfileModal, requireAccount } from "./authModal";
import {
  createAvatar,
  fetchUserPosts,
  fetchUserProfile,
  logOutAccount,
  onAccountChange,
  toggleFollowUser,
  type ProfileDetails,
  type ProfileFilter,
} from "./catalogueApi";
import { BACK_ICON, PENCIL_ICON, PLUS_ICON } from "./icons";
import { showNote } from "./imageExport";
import { createPostCard } from "./postCard";
import { openPublishModal } from "./publishModal";
import type { Screen } from "./screen";

export interface ProfileScreenOptions {
  handle: string;
  onBackToCatalogue: () => void;
  onOpenProfile: (handle: string) => void;
  onOpenPost: (postId: string) => void;
}

export interface ProfileScreen extends Screen {
  openNewPost: () => void;
}

export function createProfileScreen({
  handle,
  onBackToCatalogue,
  onOpenProfile,
  onOpenPost,
}: ProfileScreenOptions): ProfileScreen {
  const element = document.createElement("main");
  element.className = "catalogue-screen";

  let disposed = false;
  let filter: ProfileFilter = "posts";
  let nextOffset: number | null = 0;
  let loading = false;
  let token = 0;

  const wrap = document.createElement("div");
  wrap.className = "cat-single-wrap";

  const backBar = document.createElement("div");
  backBar.className = "cat-subbar";
  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "button cat-back-btn";
  backBtn.innerHTML = `${BACK_ICON}<span>Catalogue</span>`;
  backBtn.addEventListener("click", onBackToCatalogue);
  backBar.append(backBtn);

  const profileCard = document.createElement("section");
  profileCard.className = "cat-profile-card";

  const list = document.createElement("div");
  list.className = "cat-feed-list";

  const sentinel = document.createElement("div");
  sentinel.className = "cat-sentinel";

  wrap.append(backBar, profileCard, list, sentinel);
  element.append(wrap);

  let currentProfile: ProfileDetails | null = null;

  const renderProfileHeader = (profile: ProfileDetails) => {
    profileCard.replaceChildren();

    const banner = document.createElement("div");
    banner.className = "cat-profile-banner";
    banner.style.background = profile.bannerColor || "#1f2937";

    const inner = document.createElement("div");
    inner.className = "cat-profile-inner";

    const topRow = document.createElement("div");
    topRow.className = "cat-profile-top";

    const avFrame = document.createElement(profile.isSelf ? "button" : "div");
    avFrame.className = `cat-profile-av-frame${profile.isSelf ? " is-editable" : ""}`;
    if (avFrame instanceof HTMLButtonElement) {
      avFrame.type = "button";
      avFrame.title = "Change profile picture";
      avFrame.setAttribute("aria-label", "Change profile picture");
      avFrame.addEventListener("click", () => openEditProfileModal(() => void loadAll()));
    }
    avFrame.append(createAvatar(profile, "is-lg"));

    const btnGroup = document.createElement("div");
    btnGroup.className = "cat-profile-actions";

    if (profile.isSelf) {
      const postBtn = document.createElement("button");
      postBtn.type = "button";
      postBtn.className = "button settings-done cat-publish-btn";
      postBtn.innerHTML = `${PLUS_ICON}<span>New Post</span>`;
      postBtn.addEventListener("click", () => openNewPost());

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "button";
      editBtn.innerHTML = `${PENCIL_ICON}<span>Edit Profile</span>`;
      editBtn.addEventListener("click", () =>
        openEditProfileModal(() => void loadAll()),
      );

      const outBtn = document.createElement("button");
      outBtn.type = "button";
      outBtn.className = "button";
      outBtn.textContent = "Log Out";
      outBtn.addEventListener("click", () => {
        void logOutAccount().then(() => {
          showNote("Signed out");
          void loadAll();
        });
      });
      btnGroup.append(postBtn, editBtn, outBtn);
    } else {
      const followBtn = document.createElement("button");
      followBtn.type = "button";
      followBtn.className = "button cat-follow-btn";
      const sync = () => {
        followBtn.textContent = profile.following ? "Following" : "Follow";
        followBtn.setAttribute("aria-pressed", String(profile.following));
      };
      sync();
      followBtn.addEventListener("click", () => {
        requireAccount(`Sign in to follow @${profile.handle}.`, () => {
          const prev = profile.following;
          profile.following = !prev;
          sync();
          void toggleFollowUser(profile.handle).then(
            ({ following, followerCount }) => {
              profile.following = following;
              profile.followerCount = followerCount;
              renderProfileHeader(profile);
            },
            () => {
              profile.following = prev;
              sync();
              showNote("Could not update follow");
            },
          );
        });
      });
      btnGroup.append(followBtn);
    }

    topRow.append(avFrame, btnGroup);

    const nameEl = document.createElement("h2");
    nameEl.className = "cat-profile-name";
    nameEl.textContent = profile.displayName;

    const handleEl = document.createElement("div");
    handleEl.className = "note";
    const joined = new Date(profile.createdAt).toLocaleDateString(undefined, {
      month: "short",
      year: "numeric",
    });
    handleEl.textContent = `@${profile.handle} · Joined ${joined}`;

    const bioEl = document.createElement("p");
    bioEl.className = "cat-profile-bio";
    bioEl.textContent = profile.bio || "Vivid artist";

    const stats = document.createElement("div");
    stats.className = "cat-profile-stats";
    for (const [val, label] of [
      [profile.postCount, "Posts"],
      [profile.followerCount, "Followers"],
      [profile.followingCount, "Following"],
      [profile.totalLikesReceived, "Likes"],
    ] as [number, string][]) {
      const cell = document.createElement("span");
      const b = document.createElement("strong");
      b.textContent = String(val);
      cell.append(b, ` ${label}`);
      stats.append(cell);
    }

    const tabs = document.createElement("div");
    tabs.className = "cat-profile-tabs";
    for (const [id, label] of [
      ["posts", `Posts (${profile.postCount})`],
      ["animations", `Animations (${profile.animationCount})`],
      ["likes", `Likes (${profile.likedCount})`],
    ] as [ProfileFilter, string][]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cat-profile-tab";
      b.textContent = label;
      b.setAttribute("aria-selected", String(filter === id));
      b.classList.toggle("is-active", filter === id);
      b.addEventListener("click", () => {
        if (filter === id) return;
        filter = id;
        renderProfileHeader(profile);
        void loadPosts(true);
      });
      tabs.append(b);
    }

    inner.append(topRow, nameEl, handleEl, bioEl, stats);
    profileCard.append(banner, inner, tabs);
  };

  const loadPosts = async (reset = false) => {
    if (loading && !reset) return;
    if (!reset && nextOffset === null) return;
    const myToken = reset ? ++token : token;
    loading = true;
    const offset = reset ? 0 : (nextOffset ?? 0);
    if (reset) {
      list.replaceChildren();
      sentinel.textContent = "Loading posts…";
    } else {
      sentinel.textContent = "Loading more…";
    }
    try {
      const res = await fetchUserPosts(handle, filter, offset, 15);
      if (disposed || myToken !== token) return;
      nextOffset = res.nextOffset;
      if (reset && res.posts.length === 0) {
        const empty = document.createElement("div");
        empty.className = "cat-empty";
        const msg = document.createElement("p");
        msg.textContent =
          filter === "likes"
            ? "No liked artwork yet."
            : filter === "animations"
              ? "No animation posts yet."
              : currentProfile?.isSelf
                ? "You haven't posted any artwork yet. Share something from your Vivid studio!"
                : "No art posts yet.";
        empty.append(msg);
        if (currentProfile?.isSelf && filter !== "likes") {
          const cta = document.createElement("button");
          cta.type = "button";
          cta.className = "button settings-done cat-publish-btn";
          cta.innerHTML = `${PLUS_ICON}<span>New Post</span>`;
          cta.addEventListener("click", () => openNewPost());
          empty.append(cta);
        }
        list.replaceChildren(empty);
        sentinel.textContent = "";
        return;
      }
      const frag = document.createDocumentFragment();
      for (const post of res.posts) {
        frag.append(
          createPostCard(post, {
            onOpenProfile,
            onOpenPost,
            onDeleted: () => void loadAll(),
          }),
        );
      }
      list.append(frag);
      sentinel.textContent = nextOffset !== null ? "" : "End of post history";
    } catch (error) {
      if (disposed || myToken !== token) return;
      sentinel.textContent = error instanceof Error ? error.message : "Could not load posts.";
    } finally {
      if (myToken === token) loading = false;
    }
  };

  const loadAll = async () => {
    profileCard.innerHTML = `<p class="cat-empty">Loading profile…</p>`;
    try {
      const profile = await fetchUserProfile(handle);
      if (disposed) return;
      currentProfile = profile;
      renderProfileHeader(profile);
      await loadPosts(true);
    } catch (error) {
      if (disposed) return;
      profileCard.replaceChildren();
      const p = document.createElement("p");
      p.className = "cat-empty";
      p.textContent = error instanceof Error ? error.message : "Profile not found.";
      profileCard.append(p);
      sentinel.textContent = "";
    }
  };

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && nextOffset !== null && !loading) {
        void loadPosts(false);
      }
    },
    { root: element, rootMargin: "240px" },
  );
  observer.observe(sentinel);

  const unsub = onAccountChange(() => {
    if (currentProfile) void loadAll();
  });

  const openNewPost = () => {
    if (!currentProfile?.isSelf) return;
    openPublishModal({ onPublished: () => void loadAll() });
  };

  void loadAll();

  return {
    element,
    openNewPost,
    dispose: () => {
      disposed = true;
      observer.disconnect();
      unsub();
    },
  };
}
