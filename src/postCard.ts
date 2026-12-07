// Flat Vivid Post Card with multi-slide carousel arrows, 13+/16+/18+ & gore spoiler covers,
// creator-consented Save/Copy/Remix kebab actions, Twitter-style full-size slideshow lightbox,
// optimistic likes, inline comment thread, follow toggle, copy link, and share.
import { requireAccount } from "./authModal";
import {
  copyPostLink,
  createAvatar,
  createPostComment,
  currentAccount,
  deleteArtworkPost,
  deletePostComment,
  fetchPostComments,
  formatRelativeTime,
  sharePost,
  slidesOfPost,
  toggleFollowUser,
  togglePostLike,
  type CataloguePost,
  type PostComment,
  type PostSlide,
} from "./catalogueApi";
import { openContextMenu, type MenuEntry } from "./contextMenu";
import { openEditPostModal } from "./editPostModal";
import {
  ARROW_LEFT_ICON,
  ARROW_RIGHT_ICON,
  BACK_ICON,
  COMMENT_ICON,
  COPY_ICON,
  EYE_ICON,
  EYE_OFF_ICON,
  FULLSCREEN_ICON,
  HEART_FILLED_ICON,
  HEART_ICON,
  KEBAB_ICON,
  LINK_ICON,
  PENCIL_ICON,
  REMIX_ICON,
  REPLY_ICON,
  SAVE_IMAGE_ICON,
  SHARE_ICON,
  TRASH_ICON,
  WARNING_ICON,
} from "./icons";
import { showNote } from "./imageExport";
import { openModal } from "./modal";
import { copyPostArtworkImage, savePostArtworkFile } from "./remixBundle";
import { openRemixModal } from "./remixModal";

export interface PostCardCallbacks {
  onOpenProfile: (handle: string) => void;
  onOpenPost?: (postId: string) => void;
  onSearchTag?: (tag: string) => void;
  onEdited?: (post: CataloguePost) => void;
  onDeleted?: (postId: string) => void;
  onFollowChanged?: (handle: string, following: boolean) => void;
  /** Preloaded comments (used in single-post detail screen). */
  initialComments?: PostComment[];
  expandComments?: boolean;
}

function buildWarningOverlay(
  post: CataloguePost,
  slideCount: number,
  onReveal: () => void,
): HTMLElement {
  const cover = document.createElement("div");
  cover.className = "cat-spoiler-cover";

  const badges = document.createElement("div");
  badges.className = "spoiler-badges";
  if (post.ageRating !== "all") {
    const b = document.createElement("span");
    b.className = `spoiler-badge is-age-${post.ageRating.replace("+", "")}`;
    b.textContent = post.ageRating;
    badges.append(b);
  }
  if (post.isGore) {
    const b = document.createElement("span");
    b.className = "spoiler-badge is-gore";
    b.textContent = "GORE";
    badges.append(b);
  }
  if (post.ageRating === "all" && !post.isGore) {
    const b = document.createElement("span");
    b.className = "spoiler-badge is-spoiler";
    b.textContent = "SPOILER";
    badges.append(b);
  }

  const title = document.createElement("strong");
  title.className = "spoiler-title";
  title.innerHTML = `${WARNING_ICON}<span>${
    post.isGore && post.ageRating !== "all"
      ? `${post.ageRating} · Gore / Content Warning`
      : post.isGore
        ? "Gore / Graphic Art Warning"
        : post.ageRating !== "all"
          ? `${post.ageRating} · Sensitive / Mature Content`
          : "Content Warning / Spoiler"
  }</span>`;

  const msg = document.createElement("p");
  msg.className = "spoiler-message";
  msg.textContent =
    post.spoilerText.trim() ||
    (post.isGore
      ? "Contains graphic or gore artwork."
      : post.ageRating !== "all"
        ? `Intended for ${post.ageRating} audiences.`
        : "The creator placed a spoiler cover over this post.");

  const revealBtn = document.createElement("button");
  revealBtn.type = "button";
  revealBtn.className = "button spoiler-reveal-btn";
  revealBtn.innerHTML = `${EYE_ICON}<span>${
    slideCount > 1 ? `Show Slideshow (${slideCount})` : "Show Artwork"
  }</span>`;
  revealBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    onReveal();
  });

  cover.append(badges, title, msg, revealBtn);
  return cover;
}

function renderSlideMedia(
  slide: PostSlide,
  title: string,
  post: CataloguePost,
  options: { lazy?: boolean; videoControls?: boolean; blurred?: boolean; onClick?: () => void },
): HTMLImageElement | HTMLVideoElement {
  const isProtected = !post.allowSave || !post.allowCopy;
  if (slide.mediaType === "video") {
    const vid = document.createElement("video");
    vid.src = slide.mediaUrl;
    if (slide.posterUrl) vid.poster = slide.posterUrl;
    vid.autoplay = true;
    vid.loop = true;
    vid.muted = !options.videoControls;
    vid.controls = Boolean(options.videoControls);
    vid.playsInline = true;
    if (!post.allowSave) vid.setAttribute("controlsList", "nodownload");
    if (isProtected) {
      vid.draggable = false;
      vid.addEventListener("contextmenu", (e) => e.preventDefault());
    }
    if (options.blurred) vid.classList.add("is-spoiler-blurred");
    if (options.onClick) vid.addEventListener("click", options.onClick);
    return vid;
  }
  const img = document.createElement("img");
  img.src = slide.mediaUrl;
  img.alt = slide.name || title;
  if (options.lazy) img.loading = "lazy";
  if (isProtected) {
    img.draggable = false;
    img.addEventListener("contextmenu", (e) => e.preventDefault());
  }
  if (options.blurred) img.classList.add("is-spoiler-blurred");
  if (options.onClick) img.addEventListener("click", options.onClick);
  return img;
}

function attachHorizontalSwipe(
  target: HTMLElement,
  onPrev: () => void,
  onNext: () => void,
): void {
  let startX = 0;
  let startY = 0;
  let tracking = false;
  target.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
    },
    { passive: true },
  );
  target.addEventListener(
    "touchend",
    (e) => {
      if (!tracking || e.changedTouches.length !== 1) return;
      tracking = false;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) onNext();
        else onPrev();
      }
    },
    { passive: true },
  );
}

/** Twitter-style full-size slideshow & artwork viewer with Back button, arrows, swipe, and consent actions. */
function openArtworkLightbox(
  post: CataloguePost,
  startIndex = 0,
  onRemixed?: () => void,
  onSlideSync?: (idx: number) => void,
): void {
  const slides = slidesOfPost(post);
  let activeIndex = Math.max(0, Math.min(startIndex, slides.length - 1));
  const hasMulti = slides.length > 1;
  const isProtected = !post.allowSave || !post.allowCopy;

  const dialog = document.createElement("dialog");
  dialog.className = "modal modal-lightbox";
  dialog.setAttribute("aria-label", post.title);

  // ---- Top Bar with Left Back Button ----
  const bar = document.createElement("header");
  bar.className = "lightbox-bar";

  const leftWrap = document.createElement("div");
  leftWrap.className = "lightbox-bar-left";

  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "button lightbox-back-btn";
  backBtn.title = "Back";
  backBtn.innerHTML = `${BACK_ICON}<span>Back</span>`;
  backBtn.addEventListener("click", () => dialog.close());

  const info = document.createElement("span");
  info.className = "lightbox-title";
  leftWrap.append(backBtn, info);

  const barActions = document.createElement("div");
  barActions.className = "lightbox-bar-actions";

  let remixBtn: HTMLButtonElement | null = null;
  if (post.allowRemix) {
    remixBtn = document.createElement("button");
    remixBtn.type = "button";
    remixBtn.className = "button settings-done lightbox-action-btn";
    remixBtn.innerHTML = `${REMIX_ICON}<span>Remix</span>`;
    remixBtn.addEventListener("click", () => {
      dialog.close();
      openRemixModal(post, activeIndex, onRemixed);
    });
    barActions.append(remixBtn);
  }

  if (post.allowSave) {
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "icon-button";
    saveBtn.title = hasMulti ? "Save current slide" : "Save image";
    saveBtn.setAttribute("aria-label", "Save image");
    saveBtn.innerHTML = SAVE_IMAGE_ICON;
    saveBtn.addEventListener("click", () => {
      void savePostArtworkFile(post, activeIndex).catch((e) =>
        showNote(e instanceof Error ? e.message : "Could not save image"),
      );
    });
    barActions.append(saveBtn);
  }

  if (post.allowCopy) {
    const copyImgBtn = document.createElement("button");
    copyImgBtn.type = "button";
    copyImgBtn.className = "icon-button";
    copyImgBtn.title = hasMulti ? "Copy current slide image" : "Copy image";
    copyImgBtn.setAttribute("aria-label", "Copy image");
    copyImgBtn.innerHTML = COPY_ICON;
    copyImgBtn.addEventListener("click", () => {
      copyPostArtworkImage(post, activeIndex).then(
        () => showNote("Copied image to clipboard"),
        (e) =>
          showNote(
            e instanceof Error ? e.message : "The browser wouldn't let Vivid copy this image",
          ),
      );
    });
    barActions.append(copyImgBtn);
  }

  bar.append(leftWrap, barActions);

  // ---- Main Stage with Left / Right Arrows ----
  const stage = document.createElement("div");
  stage.className = `lightbox-stage${isProtected ? " is-protected" : ""}`;

  const mediaHolder = document.createElement("div");
  mediaHolder.className = "lightbox-media-holder";
  stage.append(mediaHolder);

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "lightbox-nav-arrow is-prev";
  prevBtn.title = "Previous (←)";
  prevBtn.setAttribute("aria-label", "Previous slide");
  prevBtn.innerHTML = ARROW_LEFT_ICON;
  prevBtn.hidden = !hasMulti;

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "lightbox-nav-arrow is-next";
  nextBtn.title = "Next (→)";
  nextBtn.setAttribute("aria-label", "Next slide");
  nextBtn.innerHTML = ARROW_RIGHT_ICON;
  nextBtn.hidden = !hasMulti;

  if (hasMulti) stage.append(prevBtn, nextBtn);

  // ---- Bottom Thumbnail Strip (for Slideshows) ----
  const strip = document.createElement("div");
  strip.className = "lightbox-filmstrip";
  strip.hidden = !hasMulti;
  const thumbBtns: HTMLButtonElement[] = [];
  if (hasMulti) {
    slides.forEach((s, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lightbox-thumb-btn";
      b.title = s.name || `Slide ${i + 1}`;
      const img = document.createElement("img");
      img.src = s.posterUrl || s.mediaUrl;
      img.alt = s.name || `Slide ${i + 1}`;
      const badge = document.createElement("span");
      badge.textContent = String(i + 1);
      b.append(img, badge);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        activeIndex = i;
        syncSlide();
      });
      strip.append(b);
      thumbBtns.push(b);
    });
  }

  const syncSlide = () => {
    const s = slides[activeIndex] ?? slides[0];
    const titleLabel = s.name && s.name !== post.title ? `${post.title} — ${s.name}` : post.title;
    info.textContent = hasMulti
      ? `${activeIndex + 1} / ${slides.length} · ${titleLabel} (@${post.author.handle}) · ${s.width} × ${s.height}`
      : `${titleLabel} — @${post.author.handle} (${s.width} × ${s.height})`;

    if (remixBtn) remixBtn.hidden = !s.allowRemix;
    prevBtn.disabled = activeIndex === 0;
    nextBtn.disabled = activeIndex >= slides.length - 1;

    mediaHolder.replaceChildren(
      renderSlideMedia(s, post.title, post, { videoControls: true }),
    );
    thumbBtns.forEach((b, i) => b.classList.toggle("is-active", i === activeIndex));
    onSlideSync?.(activeIndex);
  };

  const step = (delta: number) => {
    const next = Math.max(0, Math.min(slides.length - 1, activeIndex + delta));
    if (next !== activeIndex) {
      activeIndex = next;
      syncSlide();
    }
  };

  prevBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    step(-1);
  });
  nextBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    step(1);
  });

  if (hasMulti) {
    attachHorizontalSwipe(
      stage,
      () => step(-1),
      () => step(1),
    );
  }

  const onKey = (e: KeyboardEvent) => {
    if (!hasMulti) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      step(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      step(1);
    }
  };

  dialog.append(bar, stage, strip);
  dialog.addEventListener("keydown", onKey);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog || e.target === stage || e.target === mediaHolder) dialog.close();
  });
  document.body.append(dialog);
  syncSlide();
  dialog.showModal();
}

export function createPostCard(post: CataloguePost, callbacks: PostCardCallbacks): HTMLElement {
  const card = document.createElement("article");
  card.className = "cat-post";
  card.dataset.postId = post.id;

  const me = currentAccount();
  const isOwner = Boolean(me && me.id === post.author.id);
  const slides = slidesOfPost(post);
  const hasMulti = slides.length > 1;
  let activeIndex = 0;

  const hasPostWarningCover = () =>
    Boolean(post.hasSpoiler) ||
    post.ageRating !== "all" ||
    Boolean(post.isGore) ||
    Boolean(post.spoilerText.trim());
  let hasWarningCover = hasPostWarningCover();
  let revealed = !hasWarningCover;

  // ---- Header ----
  const header = document.createElement("header");
  header.className = "cat-post-header";

  const authorBtn = document.createElement("button");
  authorBtn.type = "button";
  authorBtn.className = "cat-author-link";
  authorBtn.addEventListener("click", () => callbacks.onOpenProfile(post.author.handle));
  authorBtn.append(createAvatar(post.author));

  const authorText = document.createElement("span");
  authorText.className = "cat-author-text";
  const dn = document.createElement("strong");
  dn.textContent = post.author.displayName;
  const meta = document.createElement("small");
  const renderMeta = () => {
    meta.replaceChildren();
    meta.append(`@${post.author.handle} · ${formatRelativeTime(post.createdAt)}`);
    if (post.editedAt) {
      meta.append(" · ");
      const editedBadge = document.createElement("span");
      editedBadge.className = "cat-edited-badge";
      editedBadge.textContent = "Edited";
      editedBadge.title = `Edited ${new Date(post.editedAt).toLocaleString()}`;
      meta.append(editedBadge);
    }
  };
  renderMeta();
  authorText.append(dn, meta);
  authorBtn.append(authorText);
  header.append(authorBtn);

  const headRight = document.createElement("div");
  headRight.className = "cat-post-head-actions";

  let remixBadgeEl: HTMLSpanElement | null = null;
  const syncRemixBadge = () => {
    if (!remixBadgeEl) return;
    remixBadgeEl.textContent = post.remixCount > 0 ? `REMIX · ${post.remixCount}` : "REMIX";
  };

  if (!isOwner) {
    const followBtn = document.createElement("button");
    followBtn.type = "button";
    followBtn.className = "button cat-follow-btn";
    const syncFollow = () => {
      const on = Boolean(post.author.following);
      followBtn.textContent = on ? "Following" : "Follow";
      followBtn.setAttribute("aria-pressed", String(on));
    };
    syncFollow();
    followBtn.addEventListener("click", () => {
      requireAccount(`Sign in to follow @${post.author.handle}.`, () => {
        const prev = Boolean(post.author.following);
        post.author.following = !prev;
        syncFollow();
        void toggleFollowUser(post.author.handle).then(
          ({ following }) => {
            post.author.following = following;
            syncFollow();
            callbacks.onFollowChanged?.(post.author.handle, following);
          },
          () => {
            post.author.following = prev;
            syncFollow();
            showNote("Could not update follow");
          },
        );
      });
    });
    headRight.append(followBtn);
  }

  const openPostLightbox = () => {
    if (!revealed) return;
    openArtworkLightbox(post, activeIndex, syncRemixBadge, (idx) => {
      if (idx !== activeIndex) {
        activeIndex = idx;
        renderMediaStage();
      }
    });
  };

  const kebabBtn = document.createElement("button");
  kebabBtn.type = "button";
  kebabBtn.className = "cat-icon-btn cat-kebab-btn";
  kebabBtn.title = "Post options";
  kebabBtn.setAttribute("aria-label", "Post options");
  kebabBtn.setAttribute("aria-haspopup", "menu");
  kebabBtn.innerHTML = KEBAB_ICON;
  kebabBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const rect = kebabBtn.getBoundingClientRect();
    const curSlide = slides[activeIndex] ?? slides[0];
    const hasPermActions = curSlide.allowRemix || post.allowSave || post.allowCopy;
    const entries: MenuEntry[] = [
      ...(curSlide.allowRemix
        ? [
            {
              label: hasMulti ? `Remix Slide ${activeIndex + 1}…` : "Remix Drawing…",
              icon: REMIX_ICON,
              tone: "accent" as const,
              action: () => openRemixModal(post, activeIndex, syncRemixBadge),
            },
          ]
        : []),
      ...(post.allowSave
        ? [
            {
              label: hasMulti ? `Save Slide ${activeIndex + 1}` : "Save Image",
              icon: SAVE_IMAGE_ICON,
              action: () => {
                void savePostArtworkFile(post, activeIndex).catch((e) =>
                  showNote(e instanceof Error ? e.message : "Could not save image"),
                );
              },
            },
          ]
        : []),
      ...(post.allowCopy
        ? [
            {
              label: hasMulti ? `Copy Slide ${activeIndex + 1}` : "Copy Image",
              icon: COPY_ICON,
              action: () => {
                copyPostArtworkImage(post, activeIndex).then(
                  () => showNote("Copied image to clipboard"),
                  (e) =>
                    showNote(
                      e instanceof Error
                        ? e.message
                        : "The browser wouldn't let Vivid copy this image",
                    ),
                );
              },
            },
          ]
        : []),
      ...(hasWarningCover
        ? [
            {
              label: revealed ? "Hide Spoiler Cover" : "Show Artwork",
              icon: revealed ? EYE_OFF_ICON : EYE_ICON,
              separatorBefore: hasPermActions,
              action: () => {
                revealed = !revealed;
                renderMediaStage();
              },
            },
          ]
        : []),
      {
        label: "Copy Post Link",
        icon: LINK_ICON,
        separatorBefore: hasPermActions && !hasWarningCover,
        action: () => void copyPostLink(post.id),
      },
      {
        label: "View Full Size",
        icon: FULLSCREEN_ICON,
        disabled: !revealed,
        action: openPostLightbox,
      },
      ...(isOwner
        ? [
            {
              label: "Edit Post…",
              icon: PENCIL_ICON,
              separatorBefore: true,
              action: () =>
                openEditPostModal(post, (updated) => {
                  const prevCovered = hasWarningCover;
                  Object.assign(post, updated);
                  if (updated.slides) {
                    slides.splice(0, slides.length, ...slidesOfPost(updated));
                  } else {
                    slides.forEach((s) => {
                      s.allowRemix = Boolean(
                        updated.allowRemix && updated.hasRemixBundle !== false,
                      );
                    });
                  }
                  hasWarningCover = hasPostWarningCover();
                  if (hasWarningCover && !prevCovered) {
                    revealed = false;
                  } else if (!hasWarningCover) {
                    revealed = true;
                  }
                  mediaWrap.className = `cat-post-media${
                    !post.allowSave || !post.allowCopy ? " is-protected" : ""
                  }`;
                  renderMeta();
                  renderCopy();
                  renderMediaStage();
                  callbacks.onEdited?.(updated);
                }),
            },
            {
              label: "Delete Post…",
              icon: TRASH_ICON,
              tone: "danger" as const,
              action: () => {
                const msg = document.createElement("p");
                msg.className = "note";
                msg.textContent = `Permanently delete "${post.title}" from the Catalogue?`;
                openModal({
                  title: "Delete post?",
                  content: msg,
                  confirmLabel: "Delete",
                  focusCancel: true,
                  onConfirm: () => {
                    void deleteArtworkPost(post.id).then(
                      () => {
                        card.remove();
                        showNote("Post deleted");
                        callbacks.onDeleted?.(post.id);
                      },
                      (err) =>
                        showNote(err instanceof Error ? err.message : "Could not delete post"),
                    );
                  },
                });
              },
            },
          ]
        : []),
    ];
    openContextMenu(rect.right - 180, rect.bottom + 4, entries);
  });
  headRight.append(kebabBtn);
  header.append(headRight);

  // ---- Copy & Tags ----
  const copy = document.createElement("div");
  copy.className = "cat-post-copy";
  const renderCopy = () => {
    copy.replaceChildren();
    const titleEl = document.createElement("button");
    titleEl.type = "button";
    titleEl.className = "cat-post-title";
    titleEl.textContent = post.title;
    titleEl.addEventListener("click", () => {
      if (callbacks.onOpenPost) callbacks.onOpenPost(post.id);
      else openPostLightbox();
    });
    copy.append(titleEl);

    if (post.caption) {
      const cap = document.createElement("p");
      cap.className = "cat-post-caption";
      cap.textContent = post.caption;
      copy.append(cap);
    }

    if (post.tags.length > 0) {
      const tagsRow = document.createElement("div");
      tagsRow.className = "cat-post-tags";
      for (const tag of post.tags) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "cat-tag";
        chip.textContent = `#${tag}`;
        chip.addEventListener("click", () => callbacks.onSearchTag?.(tag));
        tagsRow.append(chip);
      }
      copy.append(tagsRow);
    }
  };
  renderCopy();

  // ---- Interactive Media / Slideshow / Spoiler Stage ----
  const mediaWrap = document.createElement("div");
  const isProtected = !post.allowSave || !post.allowCopy;
  mediaWrap.className = `cat-post-media${isProtected ? " is-protected" : ""}`;

  const renderMediaStage = () => {
    mediaWrap.replaceChildren();
    const slide = slides[activeIndex] ?? slides[0];
    const blurred = hasWarningCover && !revealed;

    mediaWrap.append(
      renderSlideMedia(slide, post.title, post, {
        lazy: true,
        blurred,
        onClick: revealed ? openPostLightbox : undefined,
      }),
    );

    if (blurred) {
      mediaWrap.append(
        buildWarningOverlay(post, slides.length, () => {
          revealed = true;
          renderMediaStage();
        }),
      );
      return;
    }

    // Top-left metadata badges for current slide
    const badgeRow = document.createElement("div");
    badgeRow.className = "cat-media-badges";
    if (slide.mediaType === "gif" || slide.mediaType === "video") {
      const animTag = document.createElement("span");
      animTag.className = "cat-media-badge is-accent";
      animTag.textContent = slide.fps ? `ANIM · ${slide.fps} fps` : "ANIM";
      badgeRow.append(animTag);
    }
    if (slide.allowRemix) {
      remixBadgeEl = document.createElement("span");
      remixBadgeEl.className = "cat-media-badge is-remix";
      syncRemixBadge();
      badgeRow.append(remixBadgeEl);
    } else {
      remixBadgeEl = null;
    }
    const specTag = document.createElement("span");
    specTag.className = "cat-media-badge";
    specTag.textContent = `${slide.width} × ${slide.height}${slide.layerCount > 1 ? ` · ${slide.layerCount}L` : ""}`;
    badgeRow.append(specTag);
    mediaWrap.append(badgeRow);

    // Top-right corner: slide counter & Re-hide warning toggle
    if (hasMulti || hasWarningCover) {
      const topRight = document.createElement("div");
      topRight.className = "cat-media-topright";
      if (hasMulti) {
        const countBadge = document.createElement("span");
        countBadge.className = "cat-media-badge";
        countBadge.textContent = `${activeIndex + 1} / ${slides.length}`;
        topRight.append(countBadge);
      }
      if (hasWarningCover) {
        const hideBtn = document.createElement("button");
        hideBtn.type = "button";
        hideBtn.className = "cat-hide-cover-btn";
        hideBtn.title = "Re-cover artwork";
        hideBtn.innerHTML = `${EYE_OFF_ICON}<span>Hide</span>`;
        hideBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          revealed = false;
          renderMediaStage();
        });
        topRight.append(hideBtn);
      }
      mediaWrap.append(topRight);
    }

    // Slideshow Prev / Next arrows + indicator dots
    if (hasMulti) {
      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "cat-slide-arrow is-prev";
      prevBtn.title = "Previous artwork";
      prevBtn.setAttribute("aria-label", "Previous artwork");
      prevBtn.innerHTML = ARROW_LEFT_ICON;
      prevBtn.disabled = activeIndex === 0;
      prevBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (activeIndex > 0) {
          activeIndex--;
          renderMediaStage();
        }
      });

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "cat-slide-arrow is-next";
      nextBtn.title = "Next artwork";
      nextBtn.setAttribute("aria-label", "Next artwork");
      nextBtn.innerHTML = ARROW_RIGHT_ICON;
      nextBtn.disabled = activeIndex >= slides.length - 1;
      nextBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (activeIndex < slides.length - 1) {
          activeIndex++;
          renderMediaStage();
        }
      });

      const dotsRow = document.createElement("div");
      dotsRow.className = "cat-slide-dots";
      slides.forEach((_, idx) => {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = `cat-slide-dot${idx === activeIndex ? " is-active" : ""}`;
        dot.title = `Slide ${idx + 1}`;
        dot.setAttribute("aria-label", `Go to slide ${idx + 1}`);
        dot.addEventListener("click", (e) => {
          e.stopPropagation();
          activeIndex = idx;
          renderMediaStage();
        });
        dotsRow.append(dot);
      });

      mediaWrap.append(prevBtn, nextBtn, dotsRow);
    }
  };

  if (hasMulti) {
    attachHorizontalSwipe(
      mediaWrap,
      () => {
        if (revealed && activeIndex > 0) {
          activeIndex--;
          renderMediaStage();
        }
      },
      () => {
        if (revealed && activeIndex < slides.length - 1) {
          activeIndex++;
          renderMediaStage();
        }
      },
    );
  }

  renderMediaStage();

  // ---- Actions Bar ----
  const actions = document.createElement("div");
  actions.className = "cat-post-actions";

  const likeBtn = document.createElement("button");
  likeBtn.type = "button";
  likeBtn.className = "cat-action-btn";
  likeBtn.title = "Like";
  const syncLike = () => {
    likeBtn.setAttribute("aria-pressed", String(post.liked));
    likeBtn.classList.toggle("is-liked", post.liked);
    likeBtn.innerHTML = `${post.liked ? HEART_FILLED_ICON : HEART_ICON}<span>${post.likeCount}</span>`;
  };
  syncLike();
  likeBtn.addEventListener("click", () => {
    requireAccount("Sign in to like artwork.", () => {
      const prevLiked = post.liked;
      const prevCount = post.likeCount;
      post.liked = !prevLiked;
      post.likeCount = Math.max(0, prevCount + (post.liked ? 1 : -1));
      syncLike();
      void togglePostLike(post.id).then(
        ({ liked, likeCount }) => {
          post.liked = liked;
          post.likeCount = likeCount;
          syncLike();
        },
        () => {
          post.liked = prevLiked;
          post.likeCount = prevCount;
          syncLike();
          showNote("Could not update like");
        },
      );
    });
  });

  const commentBtn = document.createElement("button");
  commentBtn.type = "button";
  commentBtn.className = "cat-action-btn";
  commentBtn.title = "Comments";
  const syncCommentCount = () => {
    commentBtn.innerHTML = `${COMMENT_ICON}<span>${post.commentCount}</span>`;
  };
  syncCommentCount();

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "cat-action-btn";
  copyBtn.title = "Copy post link";
  copyBtn.innerHTML = `${LINK_ICON}<span>Copy Link</span>`;
  copyBtn.addEventListener("click", () => void copyPostLink(post.id));

  const shareBtn = document.createElement("button");
  shareBtn.type = "button";
  shareBtn.className = "cat-action-btn";
  shareBtn.title = "Share post";
  shareBtn.innerHTML = `${SHARE_ICON}<span>Share</span>`;
  shareBtn.addEventListener("click", () => void sharePost(post));

  const leftGroup = document.createElement("div");
  leftGroup.className = "cat-actions-group";
  leftGroup.append(likeBtn, commentBtn);
  const rightGroup = document.createElement("div");
  rightGroup.className = "cat-actions-group";
  rightGroup.append(copyBtn, shareBtn);
  actions.append(leftGroup, rightGroup);

  // ---- Inline Comment Thread ----
  const thread = document.createElement("div");
  thread.className = "cat-comments";
  thread.hidden = !callbacks.expandComments;
  let loadedComments: PostComment[] | null = callbacks.initialComments ?? null;
  let loadingComments = false;

  const listEl = document.createElement("div");
  listEl.className = "cat-comments-list";
  let activeReplyParentId: string | null = null;
  let activeReplyRootId: string | null = null;
  let activeReplyHandle = "";
  let shouldFocusInlineReply = false;

  const createCommentRow = (
    c: PostComment,
    rootId: string,
    isReply: boolean,
  ): HTMLElement => {
    const viewer = currentAccount();
    const row = document.createElement("div");
    row.className = `cat-comment-row${isReply ? " is-reply" : ""}`;
    const avBtn = document.createElement("button");
    avBtn.type = "button";
    avBtn.className = "cat-comment-av";
    avBtn.append(createAvatar(c.author, isReply ? "is-xs" : "is-sm"));
    avBtn.addEventListener("click", () => callbacks.onOpenProfile(c.author.handle));

    const bodyWrap = document.createElement("div");
    bodyWrap.className = "cat-comment-body";
    const head = document.createElement("div");
    head.className = "cat-comment-head";
    const handleBtn = document.createElement("button");
    handleBtn.type = "button";
    handleBtn.className = "cat-comment-handle";
    handleBtn.textContent = `@${c.author.handle}`;
    handleBtn.addEventListener("click", () => callbacks.onOpenProfile(c.author.handle));
    head.append(handleBtn);

    if (isReply && c.replyToHandle) {
      const targetTag = document.createElement("span");
      targetTag.className = "cat-reply-target";
      targetTag.textContent = `→ @${c.replyToHandle}`;
      head.append(targetTag);
    }

    const ts = document.createElement("small");
    ts.textContent = formatRelativeTime(c.createdAt);
    head.append(ts);

    const txt = document.createElement("p");
    txt.textContent = c.body;

    const rowActions = document.createElement("div");
    rowActions.className = "cat-comment-actions";
    const inlineReplyBtn = document.createElement("button");
    inlineReplyBtn.type = "button";
    inlineReplyBtn.className = "cat-comment-reply-btn";
    inlineReplyBtn.innerHTML = `${REPLY_ICON}<span>Reply</span>`;
    inlineReplyBtn.addEventListener("click", () => {
      activeReplyParentId = c.id;
      activeReplyRootId = rootId;
      activeReplyHandle = c.author.handle;
      shouldFocusInlineReply = true;
      renderComments();
    });
    rowActions.append(inlineReplyBtn);

    bodyWrap.append(head, txt, rowActions);
    row.append(avBtn, bodyWrap);

    if (viewer && (viewer.id === c.author.id || viewer.id === post.author.id)) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "cat-icon-btn cat-comment-del";
      rm.title = isReply ? "Delete reply" : "Delete comment";
      rm.innerHTML = TRASH_ICON;
      rm.addEventListener("click", () => {
        void deletePostComment(c.id).then(
          ({ commentCount }) => {
            loadedComments = (loadedComments ?? []).filter(
              (item) => item.id !== c.id && item.parentId !== c.id,
            );
            if (activeReplyParentId === c.id || activeReplyRootId === c.id) {
              activeReplyParentId = null;
              activeReplyRootId = null;
              activeReplyHandle = "";
            }
            post.commentCount = commentCount;
            syncCommentCount();
            renderComments();
          },
          () => showNote("Could not delete comment"),
        );
      });
      row.append(rm);
    }
    return row;
  };

  const renderComments = () => {
    listEl.replaceChildren();
    if (loadingComments) {
      const p = document.createElement("p");
      p.className = "note";
      p.textContent = "Loading comments…";
      listEl.append(p);
      return;
    }
    if (!loadedComments || loadedComments.length === 0) {
      const p = document.createElement("p");
      p.className = "note";
      p.textContent = "No comments yet.";
      listEl.append(p);
      return;
    }

    const roots: PostComment[] = [];
    const repliesByRoot = new Map<string, PostComment[]>();
    const rootIds = new Set<string>();
    for (const c of loadedComments) {
      if (!c.parentId) {
        roots.push(c);
        rootIds.add(c.id);
      }
    }
    for (const c of loadedComments) {
      if (!c.parentId) continue;
      if (rootIds.has(c.parentId)) {
        const list = repliesByRoot.get(c.parentId) ?? [];
        list.push(c);
        repliesByRoot.set(c.parentId, list);
      } else {
        roots.push(c);
        rootIds.add(c.id);
      }
    }

    for (const root of roots) {
      const itemWrap = document.createElement("div");
      itemWrap.className = "cat-comment-thread";
      itemWrap.append(createCommentRow(root, root.id, false));

      const replies = repliesByRoot.get(root.id) ?? [];
      const showInlineForm = activeReplyRootId === root.id && Boolean(activeReplyParentId);

      if (replies.length > 0 || showInlineForm) {
        const repliesBox = document.createElement("div");
        repliesBox.className = "cat-comment-replies";
        for (const r of replies) {
          repliesBox.append(createCommentRow(r, root.id, true));
        }

        if (showInlineForm && activeReplyParentId) {
          const targetId = activeReplyParentId;
          const inlineBox = document.createElement("form");
          inlineBox.className = "cat-reply-inline-form";

          const topMeta = document.createElement("div");
          topMeta.className = "cat-reply-inline-meta";
          const label = document.createElement("span");
          label.textContent = `Replying to @${activeReplyHandle}`;
          const cancelBtn = document.createElement("button");
          cancelBtn.type = "button";
          cancelBtn.className = "cat-reply-cancel-btn";
          cancelBtn.textContent = "Cancel";
          cancelBtn.addEventListener("click", () => {
            activeReplyParentId = null;
            activeReplyRootId = null;
            activeReplyHandle = "";
            renderComments();
          });
          topMeta.append(label, cancelBtn);

          const rowInput = document.createElement("div");
          rowInput.className = "cat-comment-form";
          const inp = document.createElement("input");
          inp.type = "text";
          inp.maxLength = 500;
          inp.placeholder = `Reply to @${activeReplyHandle}…`;
          inp.setAttribute("aria-label", `Reply to @${activeReplyHandle}`);
          const subBtn = document.createElement("button");
          subBtn.type = "submit";
          subBtn.className = "button";
          subBtn.textContent = "Reply";
          rowInput.append(inp, subBtn);
          inlineBox.append(topMeta, rowInput);

          inlineBox.addEventListener("submit", (e) => {
            e.preventDefault();
            const txt = inp.value.trim();
            if (!txt) return;
            requireAccount("Sign in to reply to comments.", () => {
              subBtn.disabled = true;
              void createPostComment(post.id, txt, targetId).then(
                ({ comment, commentCount }) => {
                  loadedComments = [...(loadedComments ?? []), comment];
                  post.commentCount = commentCount;
                  activeReplyParentId = null;
                  activeReplyRootId = null;
                  activeReplyHandle = "";
                  syncCommentCount();
                  renderComments();
                },
                (err) => {
                  subBtn.disabled = false;
                  showNote(err instanceof Error ? err.message : "Could not post reply");
                },
              );
            });
          });

          repliesBox.append(inlineBox);
          if (shouldFocusInlineReply) {
            shouldFocusInlineReply = false;
            window.requestAnimationFrame(() => inp.focus());
          }
        }
        itemWrap.append(repliesBox);
      }

      listEl.append(itemWrap);
    }
  };

  const replyForm = document.createElement("form");
  replyForm.className = "cat-comment-form";
  const replyInput = document.createElement("input");
  replyInput.type = "text";
  replyInput.maxLength = 500;
  replyInput.placeholder = "Write a comment…";
  replyInput.setAttribute("aria-label", "Write a comment");
  const replyBtn = document.createElement("button");
  replyBtn.type = "submit";
  replyBtn.className = "button";
  replyBtn.textContent = "Comment";
  replyForm.append(replyInput, replyBtn);

  replyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = replyInput.value.trim();
    if (!text) return;
    requireAccount("Sign in to comment on artwork.", () => {
      replyBtn.disabled = true;
      void createPostComment(post.id, text).then(
        ({ comment, commentCount }) => {
          loadedComments = [...(loadedComments ?? []), comment];
          post.commentCount = commentCount;
          replyInput.value = "";
          replyBtn.disabled = false;
          syncCommentCount();
          renderComments();
        },
        (err) => {
          replyBtn.disabled = false;
          showNote(err instanceof Error ? err.message : "Could not post comment");
        },
      );
    });
  });

  thread.append(listEl, replyForm);

  const openThread = () => {
    thread.hidden = !thread.hidden;
    commentBtn.setAttribute("aria-pressed", String(!thread.hidden));
    if (!thread.hidden && loadedComments === null && !loadingComments) {
      loadingComments = true;
      renderComments();
      void fetchPostComments(post.id).then(
        (items) => {
          loadedComments = items;
          loadingComments = false;
          renderComments();
        },
        () => {
          loadingComments = false;
          renderComments();
        },
      );
    } else if (!thread.hidden) {
      renderComments();
    }
  };
  commentBtn.addEventListener("click", openThread);
  if (callbacks.expandComments) renderComments();

  card.append(header, copy, mediaWrap, actions, thread);
  return card;
}
