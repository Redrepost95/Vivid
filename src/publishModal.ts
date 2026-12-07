// Enhanced Vivid Studio New Post Composer (opened from your Profile page):
// supports multi-slide posts (mix drawings & animations), 150+ categorized art/animation tags,
// 13+/16+/18+ & gore content warnings with custom spoiler cover preview,
// and explicit owner-consent controls for Save, Copy, and Remix.
import { composeFrame, fitted, loadFrame, piecesOf } from "./animationStore";
import { requireAccount } from "./authModal";
import {
  createAvatar,
  currentAccount,
  publishArtworkPost,
  type CataloguePost,
  type PublishSlideInput,
} from "./catalogueApi";
import { isDrawing, isTransparent, loadItems, type Drawing } from "./drawings";
import { exportAnimatedGif, type GifFrame } from "./exportGif";
import { behindColor } from "./exportSaved";
import {
  ARROW_LEFT_ICON,
  ARROW_RIGHT_ICON,
  CHECK_ICON,
  CLOSE_ICON,
  COPY_ICON,
  EYE_ICON,
  EYE_OFF_ICON,
  LAYERS_ICON,
  PLUS_ICON,
  REMIX_ICON,
  SAVE_IMAGE_ICON,
  SEARCH_ICON,
  UPLOAD_ICON,
  WARNING_ICON,
} from "./icons";
import { showNote } from "./imageExport";
import {
  createDetailsSection,
  createPermSwitch,
  createWarningSection,
} from "./postFormFields";
import { packageDrawingForRemix } from "./remixBundle";

const MAX_POST_SIDE = 2048;
const MAX_GIF_SIDE = 720;
const MAX_SLIDES = 10;

export interface PublishModalOptions {
  initialDrawing?: Drawing;
  onPublished?: (post: CataloguePost) => void;
}

interface SlideDraft {
  drawing: Drawing;
  publishAsGif: boolean;
}

function backgroundLabel(bg = "white"): string {
  if (bg === "light") return "Transparent (Light)";
  if (bg === "dark") return "Transparent (Dark)";
  if (bg === "white" || bg.toLowerCase() === "#ffffff") return "White Paper";
  return bg.toUpperCase();
}

async function renderDrawingStillBlob(drawing: Drawing): Promise<Blob> {
  const img = new Image();
  img.src = drawing.image;
  await img.decode();
  const size = fitted(drawing.width, drawing.height, MAX_POST_SIDE);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d")!;
  if (!isTransparent(drawing.background)) {
    ctx.fillStyle = behindColor(drawing.background);
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.drawImage(img, 0, 0, size.width, size.height);

  const webp = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/webp", 0.92),
  );
  if (webp && webp.type === "image/webp") return webp;
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not encode artwork"))),
      "image/png",
    ),
  );
}

async function renderAnimationGifBlob(drawing: Drawing): Promise<{ media: Blob; poster: Blob }> {
  const anim = drawing.animation!;
  const size = fitted(drawing.width, drawing.height, MAX_GIF_SIDE);
  const transparent = isTransparent(drawing.background);
  const fill = transparent ? undefined : behindColor(drawing.background);
  const frames: GifFrame[] = [];
  for (const entry of anim.frames) {
    const rec = await loadFrame(drawing.id, entry.id);
    const canvas = await composeFrame(rec ? piecesOf(rec) : [], size.width, size.height, {
      background: fill,
    });
    frames.push({ canvas, delayCs: Math.max(2, Math.round((entry.hold / anim.fps) * 100)) });
  }
  const gif = exportAnimatedGif(size.width, size.height, transparent, frames);
  const poster = await renderDrawingStillBlob(drawing);
  return { media: gif, poster };
}

export function openPublishModal({ initialDrawing, onPublished }: PublishModalOptions = {}): void {
  requireAccount("Sign in to create a post on your profile.", () => {
    const me = currentAccount();
    const drawings = loadItems().filter(isDrawing);
    if (!drawings.length) {
      showNote("Create a drawing in your Dashboard first before posting.");
      return;
    }

    const firstDrawing =
      (initialDrawing && drawings.find((d) => d.id === initialDrawing.id)) ?? drawings[0];

    const selectedSlides: SlideDraft[] = [
      { drawing: firstDrawing, publishAsGif: Boolean(firstDrawing.animation) },
    ];
    let activeSlideIdx = 0;
    let multiMode = false;

    let allowSave = false;
    let allowCopy = false;
    let allowRemix = false;

    let previewCover = true;

    let kindFilter: "all" | "drawing" | "animation" = "all";
    let searchTerm = "";
    let uploading = false;

    const currentSlide = (): SlideDraft => selectedSlides[activeSlideIdx] ?? selectedSlides[0];

    const dialog = document.createElement("dialog");
    dialog.className = "modal modal-publish";
    dialog.setAttribute("aria-label", "New Post");

    // ---- Studio Header ----
    const header = document.createElement("header");
    header.className = "publish-header";

    const brand = document.createElement("div");
    brand.className = "publish-header-brand";
    const iconTile = document.createElement("span");
    iconTile.className = "publish-header-badge";
    iconTile.innerHTML = UPLOAD_ICON;

    const titles = document.createElement("div");
    titles.className = "publish-header-titles";
    const heading = document.createElement("h2");
    heading.className = "modal-title";
    heading.textContent = "New Post";
    const subRow = document.createElement("div");
    subRow.className = "publish-header-sub";
    if (me) {
      subRow.append(createAvatar(me, "is-xs"));
      const subText = document.createElement("span");
      subText.textContent = `Publishing to @${me.handle}`;
      subRow.append(subText);
    }
    titles.append(heading, subRow);
    brand.append(iconTile, titles);

    const headerRight = document.createElement("div");
    headerRight.className = "publish-header-right";
    const headerSpecPill = document.createElement("span");
    headerSpecPill.className = "publish-spec-pill";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-button settings-close";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.innerHTML = CLOSE_ICON;
    closeBtn.addEventListener("click", () => {
      if (!uploading) dialog.close();
    });
    headerRight.append(headerSpecPill, closeBtn);
    header.append(brand, headerRight);

    // ---- Main Split Studio Form ----
    const form = document.createElement("form");
    form.className = "publish-body";

    // =========================================================================
    // LEFT PANE: Live Preview Viewport (with Slideshow & Spoiler Preview) + Studio Browser
    // =========================================================================
    const stagePane = document.createElement("div");
    stagePane.className = "publish-stage-pane";

    const viewport = document.createElement("div");
    viewport.className = "publish-viewport";

    const stageCanvas = document.createElement("div");
    stageCanvas.className = "publish-stage-canvas";

    const heroImg = document.createElement("img");
    heroImg.className = "publish-hero-img";

    const heroSpoilerOverlay = document.createElement("div");
    heroSpoilerOverlay.className = "publish-spoiler-preview";
    heroSpoilerOverlay.hidden = true;

    const stagePrevBtn = document.createElement("button");
    stagePrevBtn.type = "button";
    stagePrevBtn.className = "cat-slide-arrow is-prev publish-stage-arrow";
    stagePrevBtn.title = "Previous slide";
    stagePrevBtn.innerHTML = ARROW_LEFT_ICON;
    stagePrevBtn.hidden = true;
    stagePrevBtn.addEventListener("click", () => {
      if (activeSlideIdx > 0) {
        activeSlideIdx--;
        syncSelected(false);
      }
    });

    const stageNextBtn = document.createElement("button");
    stageNextBtn.type = "button";
    stageNextBtn.className = "cat-slide-arrow is-next publish-stage-arrow";
    stageNextBtn.title = "Next slide";
    stageNextBtn.innerHTML = ARROW_RIGHT_ICON;
    stageNextBtn.hidden = true;
    stageNextBtn.addEventListener("click", () => {
      if (activeSlideIdx < selectedSlides.length - 1) {
        activeSlideIdx++;
        syncSelected(false);
      }
    });

    const heroBadges = document.createElement("div");
    heroBadges.className = "publish-hero-badges";
    const heroSlideBadge = document.createElement("span");
    heroSlideBadge.className = "cat-media-badge";
    heroSlideBadge.hidden = true;
    const heroAnimBadge = document.createElement("span");
    heroAnimBadge.className = "cat-media-badge is-accent";
    heroAnimBadge.hidden = true;
    const heroSaveBadge = document.createElement("span");
    heroSaveBadge.className = "cat-media-badge is-perm";
    heroSaveBadge.textContent = "SAVE";
    heroSaveBadge.hidden = true;
    const heroCopyBadge = document.createElement("span");
    heroCopyBadge.className = "cat-media-badge is-perm";
    heroCopyBadge.textContent = "COPY";
    heroCopyBadge.hidden = true;
    const heroRemixBadge = document.createElement("span");
    heroRemixBadge.className = "cat-media-badge is-remix";
    heroRemixBadge.textContent = "REMIXABLE";
    heroRemixBadge.hidden = true;
    heroBadges.append(
      heroSlideBadge,
      heroAnimBadge,
      heroSaveBadge,
      heroCopyBadge,
      heroRemixBadge,
    );

    const previewToggleBtn = document.createElement("button");
    previewToggleBtn.type = "button";
    previewToggleBtn.className = "publish-cover-toggle";
    previewToggleBtn.hidden = true;
    previewToggleBtn.addEventListener("click", () => {
      previewCover = !previewCover;
      syncWarningPreview();
    });

    stageCanvas.append(
      heroImg,
      heroSpoilerOverlay,
      stagePrevBtn,
      stageNextBtn,
      heroBadges,
      previewToggleBtn,
    );

    const telemetryBar = document.createElement("div");
    telemetryBar.className = "publish-telemetry-bar";
    const telemetryLeft = document.createElement("div");
    telemetryLeft.className = "publish-telemetry-left";
    const telemetryName = document.createElement("strong");
    const telemetrySpecs = document.createElement("small");
    telemetryLeft.append(telemetryName, telemetrySpecs);

    const bgChip = document.createElement("span");
    bgChip.className = "publish-bg-chip";
    const bgSwatch = document.createElement("span");
    bgSwatch.className = "publish-bg-swatch";
    const bgText = document.createElement("span");
    bgChip.append(bgSwatch, bgText);

    telemetryBar.append(telemetryLeft, bgChip);

    // Slideshow Order Filmstrip (shows chosen slides cleanly, reorder left/right, remove, add)
    const filmstripWrap = document.createElement("div");
    filmstripWrap.className = "publish-filmstrip-wrap";
    const filmstripHead = document.createElement("div");
    filmstripHead.className = "publish-filmstrip-head";
    const filmstripLabel = document.createElement("span");
    const filmstripActions = document.createElement("div");
    filmstripActions.className = "publish-filmstrip-actions";

    const addSlideBtn = document.createElement("button");
    addSlideBtn.type = "button";
    addSlideBtn.className = "publish-head-action";
    addSlideBtn.innerHTML = `${PLUS_ICON}<span>Add Slide</span>`;
    addSlideBtn.addEventListener("click", () => {
      multiMode = true;
      modeMultiBtn.setAttribute("aria-pressed", "true");
      modeSingleBtn.setAttribute("aria-pressed", "false");
      showNote("Tap drawings below to add slides (up to 10)");
    });

    filmstripActions.append(addSlideBtn);
    filmstripHead.append(filmstripLabel, filmstripActions);

    const filmstripList = document.createElement("div");
    filmstripList.className = "publish-filmstrip";
    filmstripWrap.append(filmstripHead, filmstripList);

    viewport.append(stageCanvas, telemetryBar, filmstripWrap);

    // Browser below viewport
    const browser = document.createElement("div");
    browser.className = "publish-browser";

    const browserHead = document.createElement("div");
    browserHead.className = "publish-browser-head";
    const browserTitle = document.createElement("span");
    browserTitle.className = "cat-side-title";
    browserTitle.textContent = `Studio Works (${drawings.length})`;

    const browserRight = document.createElement("div");
    browserRight.className = "publish-browser-controls";

    const modeSeg = document.createElement("div");
    modeSeg.className = "segmented publish-filter-seg";
    const modeSingleBtn = document.createElement("button");
    modeSingleBtn.type = "button";
    modeSingleBtn.textContent = "Single";
    modeSingleBtn.setAttribute("aria-pressed", "true");
    const modeMultiBtn = document.createElement("button");
    modeMultiBtn.type = "button";
    modeMultiBtn.textContent = "Slideshow";
    modeMultiBtn.setAttribute("aria-pressed", "false");
    modeSeg.append(modeSingleBtn, modeMultiBtn);
    browserRight.append(modeSeg);

    modeSingleBtn.addEventListener("click", () => {
      multiMode = false;
      modeSingleBtn.setAttribute("aria-pressed", "true");
      modeMultiBtn.setAttribute("aria-pressed", "false");
    });
    modeMultiBtn.addEventListener("click", () => {
      multiMode = true;
      modeMultiBtn.setAttribute("aria-pressed", "true");
      modeSingleBtn.setAttribute("aria-pressed", "false");
    });

    const hasBoth =
      drawings.some((d) => Boolean(d.animation)) && drawings.some((d) => !d.animation);
    const filterButtons: { id: "all" | "drawing" | "animation"; btn: HTMLButtonElement }[] = [];
    if (hasBoth) {
      const seg = document.createElement("div");
      seg.className = "segmented publish-filter-seg";
      for (const [id, label] of [
        ["all", "All"],
        ["drawing", "Art"],
        ["animation", "Anim"],
      ] as const) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.setAttribute("aria-pressed", String(kindFilter === id));
        b.addEventListener("click", () => {
          kindFilter = id;
          for (const item of filterButtons) {
            item.btn.setAttribute("aria-pressed", String(item.id === id));
          }
          renderThumbGrid();
        });
        seg.append(b);
        filterButtons.push({ id, btn: b });
      }
      browserRight.append(seg);
    }

    browserHead.append(browserTitle, browserRight);
    browser.append(browserHead);

    if (drawings.length > 4) {
      const searchWrap = document.createElement("div");
      searchWrap.className = "publish-browser-search";
      const sIcon = document.createElement("span");
      sIcon.className = "publish-search-icon";
      sIcon.innerHTML = SEARCH_ICON;
      const sInput = document.createElement("input");
      sInput.type = "search";
      sInput.placeholder = "Filter your drawings & animations…";
      sInput.setAttribute("aria-label", "Filter studio works");
      sInput.addEventListener("input", () => {
        searchTerm = sInput.value.trim().toLowerCase();
        renderThumbGrid();
      });
      searchWrap.append(sIcon, sInput);
      browser.append(searchWrap);
    }

    const thumbGrid = document.createElement("div");
    thumbGrid.className = "publish-thumb-grid";
    thumbGrid.setAttribute("role", "listbox");
    thumbGrid.setAttribute("aria-label", "Choose artworks to publish");
    browser.append(thumbGrid);

    stagePane.append(viewport, browser);

    // =========================================================================
    // RIGHT PANE: Post Details + Tags Browser + Content Warning + Permissions
    // =========================================================================
    const composerPane = document.createElement("div");
    composerPane.className = "publish-composer-pane";

    const composerScroll = document.createElement("div");
    composerScroll.className = "publish-composer-scroll";

    const detailsCtrl = createDetailsSection();
    const {
      section: detailsSection,
      titleInput,
      captionInput,
      tagsInput,
      syncCounters,
      syncTagsUI,
    } = detailsCtrl;

    // ---- Section 2: Slide Animation Format (for currently focused slide) ----
    const formatSection = document.createElement("section");
    formatSection.className = "publish-section";
    const formatHead = document.createElement("div");
    formatHead.className = "publish-section-head";
    formatHead.textContent = "Slide Export Format";
    const formatGrid = document.createElement("div");
    formatGrid.className = "publish-format-grid";

    const btnGif = document.createElement("button");
    btnGif.type = "button";
    btnGif.className = "publish-format-card";
    const gifTitle = document.createElement("strong");
    gifTitle.textContent = "Animated GIF";
    const gifSub = document.createElement("small");
    btnGif.append(gifTitle, gifSub);

    const btnStill = document.createElement("button");
    btnStill.type = "button";
    btnStill.className = "publish-format-card";
    const stillTitle = document.createElement("strong");
    stillTitle.textContent = "Still Image";
    const stillSub = document.createElement("small");
    stillSub.textContent = "Cover frame · crisp WebP/PNG";
    btnStill.append(stillTitle, stillSub);

    formatGrid.append(btnGif, btnStill);
    formatSection.append(formatHead, formatGrid);

    // ---- Section 3: Content Warning, Age Rating & Spoiler Cover ----
    const warningCtrl = createWarningSection({}, (_state, becameCovered) => {
      if (becameCovered) previewCover = true;
      syncWarningPreview();
    });
    const warningSection = warningCtrl.section;

    // ---- Section 4: Viewer Permissions (Owner Consent) ----
    const permSection = document.createElement("section");
    permSection.className = "publish-section publish-remix-section";
    const permHeadRow = document.createElement("div");
    permHeadRow.className = "publish-section-head-row";
    const permHead = document.createElement("span");
    permHead.className = "publish-section-head";
    permHead.textContent = "Viewer Permissions (Owner Consent)";
    const permAllBtn = document.createElement("button");
    permAllBtn.type = "button";
    permAllBtn.className = "publish-head-action";
    permAllBtn.textContent = "Allow All";
    permHeadRow.append(permHead, permAllBtn);

    const permList = document.createElement("div");
    permList.className = "publish-perm-list";

    const saveToggle = createPermSwitch({
      icon: SAVE_IMAGE_ICON,
      title: "Allow Saving Artwork",
      description: "Let viewers download these flattened images or GIF files to their device.",
      initial: allowSave,
      onChange: (checked) => {
        allowSave = checked;
        syncPermissionsUI();
      },
    });

    const copyToggle = createPermSwitch({
      icon: COPY_ICON,
      title: "Allow Copying Artwork",
      description: "Let viewers copy artwork images directly to their clipboard.",
      initial: allowCopy,
      onChange: (checked) => {
        allowCopy = checked;
        syncPermissionsUI();
      },
    });

    const remixToggle = createPermSwitch({
      icon: REMIX_ICON,
      title: "Allow Remixing Project",
      description:
        "Share your full Vivid drawings — layers, blend modes, alpha lock, clipping masks, and frames — so artists can remix them in their own canvas.",
      initial: allowRemix,
      onChange: (checked) => {
        allowRemix = checked;
        syncPermissionsUI();
      },
    });

    const remixManifest = document.createElement("div");
    remixManifest.className = "publish-remix-manifest";
    remixManifest.hidden = !allowRemix;

    permList.append(saveToggle.label, copyToggle.label, remixToggle.label, remixManifest);
    permSection.append(permHeadRow, permList);

    composerScroll.append(detailsSection, formatSection, warningSection, permSection);

    // ---- Sticky Footer ----
    const footer = document.createElement("div");
    footer.className = "publish-footer";

    const err = document.createElement("p");
    err.className = "auth-error";
    err.hidden = true;

    const progressBox = document.createElement("div");
    progressBox.className = "publish-progress";
    progressBox.hidden = true;
    const progressLabel = document.createElement("span");
    progressLabel.className = "publish-progress-text";
    const progressTrack = document.createElement("div");
    progressTrack.className = "publish-progress-track";
    const progressFill = document.createElement("div");
    progressFill.className = "publish-progress-fill";
    progressTrack.append(progressFill);
    progressBox.append(progressLabel, progressTrack);

    const actionsRow = document.createElement("div");
    actionsRow.className = "publish-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "button";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => {
      if (!uploading) dialog.close();
    });
    const publishBtn = document.createElement("button");
    publishBtn.type = "submit";
    publishBtn.className = "button settings-done publish-submit-btn";
    publishBtn.innerHTML = `${UPLOAD_ICON}<span>Publish to Profile</span>`;
    actionsRow.append(cancelBtn, publishBtn);

    footer.append(err, progressBox, actionsRow);
    composerPane.append(composerScroll, footer);

    form.append(stagePane, composerPane);

    // =========================================================================
    // LIVE SYNC FUNCTIONS
    // =========================================================================
    function syncWarningPreview(): void {
      const { ageRating, isGore, spoilerText } = warningCtrl.getValues();
      const covered = warningCtrl.isCovered();
      previewToggleBtn.hidden = !covered;
      const showBlur = covered && previewCover;
      heroImg.classList.toggle("is-spoiler-blurred", showBlur);
      heroSpoilerOverlay.hidden = !showBlur;
      previewToggleBtn.innerHTML = showBlur
        ? `${EYE_ICON}<span>Reveal Preview</span>`
        : `${EYE_OFF_ICON}<span>Cover Preview</span>`;

      if (!showBlur) return;
      heroSpoilerOverlay.replaceChildren();

      const badges = document.createElement("div");
      badges.className = "spoiler-badges";
      if (ageRating !== "all") {
        const b = document.createElement("span");
        b.className = `spoiler-badge is-age-${ageRating.replace("+", "")}`;
        b.textContent = ageRating;
        badges.append(b);
      }
      if (isGore) {
        const b = document.createElement("span");
        b.className = "spoiler-badge is-gore";
        b.textContent = "GORE";
        badges.append(b);
      }
      if (ageRating === "all" && !isGore) {
        const b = document.createElement("span");
        b.className = "spoiler-badge is-spoiler";
        b.textContent = "SPOILER";
        badges.append(b);
      }

      const title = document.createElement("strong");
      title.className = "spoiler-title";
      title.innerHTML = `${WARNING_ICON}<span>${
        isGore && ageRating !== "all"
          ? `${ageRating} · Gore / Content Warning`
          : isGore
            ? "Gore / Graphic Art Warning"
            : ageRating !== "all"
              ? `${ageRating} · Sensitive / Mature Content`
              : "Content Warning / Spoiler"
      }</span>`;

      const customMsg = document.createElement("p");
      customMsg.className = "spoiler-message";
      customMsg.textContent =
        spoilerText || "Creator placed a spoiler / sensitivity cover over this post.";

      const action = document.createElement("button");
      action.type = "button";
      action.className = "button spoiler-reveal-btn";
      action.innerHTML = `${EYE_ICON}<span>Show Artwork</span>`;
      action.addEventListener("click", () => {
        previewCover = false;
        syncWarningPreview();
      });

      heroSpoilerOverlay.append(badges, title, customMsg, action);
    };

    const syncWarningUI = () => {
      warningCtrl.syncUI();
      syncWarningPreview();
    };

    const syncPermissionsUI = () => {
      saveToggle.setEnabledState(allowSave);
      copyToggle.setEnabledState(allowCopy);
      remixToggle.setEnabledState(allowRemix);

      const allOn = allowSave && allowCopy && allowRemix;
      permAllBtn.textContent = allOn ? "Revoke All" : "Allow All";

      heroSaveBadge.hidden = !allowSave;
      heroCopyBadge.hidden = !allowCopy;
      heroRemixBadge.hidden = !allowRemix;
      remixManifest.hidden = !allowRemix;
      if (!allowRemix) return;

      const cur = currentSlide().drawing;
      remixManifest.replaceChildren();
      const head = document.createElement("div");
      head.className = "publish-manifest-head";
      const left = document.createElement("span");
      left.className = "publish-manifest-title";
      left.innerHTML = `${LAYERS_ICON}<span>${
        selectedSlides.length > 1
          ? `Slide ${activeSlideIdx + 1} Remix Project (${selectedSlides.length} slides bundled)`
          : "Included in Remix Project"
      }</span>`;
      const right = document.createElement("span");
      right.className = "publish-manifest-count";

      if (cur.animation) {
        right.textContent = `${cur.animation.frames.length} frames @ ${cur.animation.fps} fps`;
        head.append(left, right);
        const note = document.createElement("p");
        note.className = "note";
        note.textContent =
          "Full animation timeline, frame holds, background, and every frame's layer stack will be bundled.";
        remixManifest.append(head, note);
        return;
      }

      const layers =
        cur.layers && cur.layers.length > 0
          ? cur.layers
          : [{ id: "base", name: "Layer 1", visible: true, opacity: 100, image: cur.image }];
      right.textContent = `${layers.length} ${layers.length === 1 ? "layer" : "layers"}`;
      head.append(left, right);

      const stack = document.createElement("div");
      stack.className = "publish-manifest-layers";
      const ordered = [...layers].reverse();
      const previewSlice = ordered.slice(0, 4);
      for (const layer of previewSlice) {
        const row = document.createElement("div");
        row.className = "publish-manifest-layer";
        const name = document.createElement("span");
        name.className = "publish-manifest-lname";
        name.textContent = layer.name || "Layer";
        row.append(name);

        const flags = document.createElement("span");
        flags.className = "publish-manifest-flags";
        if (layer.clipped) {
          const b = document.createElement("span");
          b.className = "publish-flag";
          b.textContent = "CLIP";
          flags.append(b);
        }
        if (layer.alphaLock) {
          const b = document.createElement("span");
          b.className = "publish-flag";
          b.textContent = "LOCK";
          flags.append(b);
        }
        if (layer.blend && layer.blend !== "normal") {
          const b = document.createElement("span");
          b.className = "publish-flag is-accent";
          b.textContent = layer.blend;
          flags.append(b);
        }
        if (!layer.visible) {
          const b = document.createElement("span");
          b.className = "publish-flag";
          b.textContent = "HIDDEN";
          flags.append(b);
        }
        const op = document.createElement("span");
        op.className = "publish-manifest-op";
        op.textContent = `${layer.opacity}%`;
        flags.append(op);
        row.append(flags);
        stack.append(row);
      }
      if (ordered.length > previewSlice.length) {
        const more = document.createElement("small");
        more.className = "note";
        more.textContent = `+ ${ordered.length - previewSlice.length} more layer${
          ordered.length - previewSlice.length === 1 ? "" : "s"
        } included`;
        stack.append(more);
      }
      remixManifest.append(head, stack);
    };

    const renderFilmstrip = () => {
      filmstripLabel.textContent =
        selectedSlides.length > 1
          ? `Slideshow (${selectedSlides.length} / ${MAX_SLIDES})`
          : `Selected Slide (1 / ${MAX_SLIDES})`;
      addSlideBtn.disabled = selectedSlides.length >= MAX_SLIDES;
      filmstripList.replaceChildren();

      selectedSlides.forEach((slide, idx) => {
        const item = document.createElement("div");
        item.className = `publish-slide-chip${idx === activeSlideIdx ? " is-active" : ""}`;

        const pick = document.createElement("button");
        pick.type = "button";
        pick.className = "publish-slide-pick";
        pick.title = `${slide.drawing.name} (Slide ${idx + 1})`;
        const img = document.createElement("img");
        img.src = slide.drawing.image;
        img.alt = slide.drawing.name;
        if (isTransparent(slide.drawing.background)) {
          img.className = `bg-${slide.drawing.background}`;
        }
        const num = document.createElement("span");
        num.className = "publish-slide-num";
        num.textContent = String(idx + 1);
        pick.append(img, num);
        pick.addEventListener("click", () => {
          activeSlideIdx = idx;
          syncSelected(false);
        });
        item.append(pick);

        if (selectedSlides.length > 1) {
          const tools = document.createElement("div");
          tools.className = "publish-slide-tools";
          if (idx > 0) {
            const mvLeft = document.createElement("button");
            mvLeft.type = "button";
            mvLeft.title = "Move slide left";
            mvLeft.textContent = "‹";
            mvLeft.addEventListener("click", () => {
              const moved = selectedSlides.splice(idx, 1)[0];
              selectedSlides.splice(idx - 1, 0, moved);
              activeSlideIdx = idx - 1;
              syncSelected(false);
            });
            tools.append(mvLeft);
          }
          if (idx < selectedSlides.length - 1) {
            const mvRight = document.createElement("button");
            mvRight.type = "button";
            mvRight.title = "Move slide right";
            mvRight.textContent = "›";
            mvRight.addEventListener("click", () => {
              const moved = selectedSlides.splice(idx, 1)[0];
              selectedSlides.splice(idx + 1, 0, moved);
              activeSlideIdx = idx + 1;
              syncSelected(false);
            });
            tools.append(mvRight);
          }
          const rm = document.createElement("button");
          rm.type = "button";
          rm.title = "Remove slide";
          rm.textContent = "×";
          rm.addEventListener("click", () => {
            selectedSlides.splice(idx, 1);
            activeSlideIdx = Math.max(0, Math.min(activeSlideIdx, selectedSlides.length - 1));
            syncSelected(false);
          });
          tools.append(rm);
          item.append(tools);
        }
        filmstripList.append(item);
      });
    };

    const syncGridHighlights = () => {
      const orderById = new Map<string, number>();
      selectedSlides.forEach((s, i) => orderById.set(s.drawing.id, i + 1));
      const focusedId = currentSlide().drawing.id;

      for (const tile of thumbGrid.querySelectorAll<HTMLButtonElement>(".publish-thumb-tile")) {
        const id = tile.dataset.id ?? "";
        const num = orderById.get(id);
        tile.classList.toggle("is-selected", num !== undefined);
        tile.classList.toggle("is-focused", id === focusedId);
        tile.setAttribute("aria-selected", String(num !== undefined));
        const badge = tile.querySelector<HTMLElement>(".publish-tile-check");
        if (badge) {
          if (num !== undefined) {
            badge.innerHTML = selectedSlides.length > 1 ? String(num) : CHECK_ICON;
          } else {
            badge.innerHTML = PLUS_ICON;
          }
        }
      }
    };

    const syncSelected = (resetTitle = false) => {
      const slide = currentSlide();
      const d = slide.drawing;
      const bg = d.background ?? "white";
      const transparent = isTransparent(bg);

      heroImg.src = d.image;
      heroImg.alt = d.name;
      heroImg.className = `publish-hero-img${transparent ? ` bg-${bg}` : ""}`;

      const hasMulti = selectedSlides.length > 1;
      stagePrevBtn.hidden = !hasMulti;
      stageNextBtn.hidden = !hasMulti;
      stagePrevBtn.disabled = activeSlideIdx === 0;
      stageNextBtn.disabled = activeSlideIdx >= selectedSlides.length - 1;
      heroSlideBadge.hidden = !hasMulti;
      heroSlideBadge.textContent = `${activeSlideIdx + 1} / ${selectedSlides.length}`;

      headerSpecPill.textContent = hasMulti
        ? `${selectedSlides.length} slides · ${d.width} × ${d.height}`
        : `${d.width} × ${d.height} px`;
      telemetryName.textContent = d.name;

      const layers = d.layers?.length ?? 1;
      if (d.animation) {
        telemetrySpecs.textContent = `${d.width} × ${d.height} · ${d.animation.frames.length} frames @ ${d.animation.fps} fps`;
        heroAnimBadge.textContent = `ANIM · ${d.animation.fps} FPS`;
        heroAnimBadge.hidden = false;
        gifSub.textContent = `${d.animation.frames.length} frames @ ${d.animation.fps} fps · loops`;
      } else {
        telemetrySpecs.textContent = `${d.width} × ${d.height} · ${layers} ${
          layers === 1 ? "layer" : "layers"
        }`;
        heroAnimBadge.hidden = true;
      }

      bgSwatch.className = `publish-bg-swatch${transparent ? ` bg-${bg}` : ""}`;
      bgSwatch.style.backgroundColor = transparent ? "" : behindColor(bg);
      bgText.textContent = backgroundLabel(bg);

      formatSection.hidden = !d.animation;
      formatHead.textContent = hasMulti
        ? `Slide ${activeSlideIdx + 1} Animation Format`
        : "Animation Format";
      btnGif.setAttribute("aria-pressed", String(slide.publishAsGif));
      btnStill.setAttribute("aria-pressed", String(!slide.publishAsGif));

      if (resetTitle) titleInput.value = d.name;
      syncCounters();
      syncPermissionsUI();
      syncWarningUI();
      renderFilmstrip();
      syncGridHighlights();

      publishBtn.innerHTML = `${UPLOAD_ICON}<span>${
        hasMulti ? `Publish (${selectedSlides.length} Slides)` : "Publish to Profile"
      }</span>`;
    };

    const toggleOrSelectDrawing = (d: Drawing, forceMulti = false) => {
      if (uploading) return;
      const existingIdx = selectedSlides.findIndex((s) => s.drawing.id === d.id);
      if (multiMode || forceMulti) {
        if (forceMulti && !multiMode) {
          multiMode = true;
          modeMultiBtn.setAttribute("aria-pressed", "true");
          modeSingleBtn.setAttribute("aria-pressed", "false");
        }
        if (existingIdx >= 0) {
          if (selectedSlides.length > 1) {
            selectedSlides.splice(existingIdx, 1);
            activeSlideIdx = Math.max(0, Math.min(activeSlideIdx, selectedSlides.length - 1));
            syncSelected(false);
          } else {
            activeSlideIdx = 0;
            syncSelected(false);
          }
        } else {
          if (selectedSlides.length >= MAX_SLIDES) {
            showNote(`Up to ${MAX_SLIDES} slides per post`);
            return;
          }
          selectedSlides.push({ drawing: d, publishAsGif: Boolean(d.animation) });
          activeSlideIdx = selectedSlides.length - 1;
          syncSelected(false);
        }
        return;
      }

      // Single mode: replace focused slide (or replace the sole slide)
      selectedSlides[activeSlideIdx] = { drawing: d, publishAsGif: Boolean(d.animation) };
      syncSelected(selectedSlides.length === 1);
    };

    const renderThumbGrid = () => {
      thumbGrid.replaceChildren();
      const shown = drawings.filter((d) => {
        if (kindFilter === "animation" && !d.animation) return false;
        if (kindFilter === "drawing" && d.animation) return false;
        if (searchTerm && !d.name.toLowerCase().includes(searchTerm)) return false;
        return true;
      });
      if (!shown.length) {
        const empty = document.createElement("p");
        empty.className = "note publish-thumb-empty";
        empty.textContent = "No matching studio works.";
        thumbGrid.append(empty);
        return;
      }
      for (const d of shown) {
        const tile = document.createElement("button");
        tile.type = "button";
        tile.className = "publish-thumb-tile";
        tile.dataset.id = d.id;
        tile.setAttribute("role", "option");
        tile.title = `${d.name} (${d.width} × ${d.height})`;

        const frame = document.createElement("span");
        frame.className = "publish-tile-frame";
        const img = document.createElement("img");
        img.src = d.image;
        img.alt = d.name;
        img.loading = "lazy";
        if (isTransparent(d.background)) img.className = `bg-${d.background}`;
        frame.append(img);

        if (d.animation) {
          const badge = document.createElement("span");
          badge.className = "tile-anim-badge";
          badge.textContent = "ANIM";
          frame.append(badge);
        } else if ((d.layers?.length ?? 1) > 1) {
          const layerBadge = document.createElement("span");
          layerBadge.className = "publish-tile-layers";
          layerBadge.textContent = `${d.layers!.length}L`;
          frame.append(layerBadge);
        }

        const badgeCorner = document.createElement("span");
        badgeCorner.className = "publish-tile-check";
        badgeCorner.title = "Toggle in slideshow";
        badgeCorner.addEventListener("click", (ev) => {
          ev.stopPropagation();
          toggleOrSelectDrawing(d, true);
        });
        frame.append(badgeCorner);

        const label = document.createElement("span");
        label.className = "publish-tile-name";
        label.textContent = d.name;

        tile.append(frame, label);
        tile.addEventListener("click", () => toggleOrSelectDrawing(d, false));
        thumbGrid.append(tile);
      }
      syncGridHighlights();
    };

    btnGif.addEventListener("click", () => {
      currentSlide().publishAsGif = true;
      syncSelected(false);
    });
    btnStill.addEventListener("click", () => {
      currentSlide().publishAsGif = false;
      syncSelected(false);
    });

    permAllBtn.addEventListener("click", () => {
      const next = !(allowSave && allowCopy && allowRemix);
      allowSave = next;
      allowCopy = next;
      allowRemix = next;
      syncPermissionsUI();
    });

    renderThumbGrid();
    syncSelected(true);
    syncTagsUI();

    window.requestAnimationFrame(() => {
      thumbGrid
        .querySelector<HTMLElement>(".publish-thumb-tile.is-selected")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });

    const setProgress = (pct: number, text: string) => {
      progressBox.hidden = false;
      progressLabel.textContent = text;
      progressFill.style.width = `${Math.max(8, Math.min(100, pct))}%`;
    };

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (uploading) return;
      err.hidden = true;
      uploading = true;
      publishBtn.disabled = true;
      cancelBtn.disabled = true;
      closeBtn.disabled = true;

      void (async () => {
        try {
          const total = selectedSlides.length;
          const preparedSlides: PublishSlideInput[] = [];

          for (let i = 0; i < total; i++) {
            const slide = selectedSlides[i];
            const d = slide.drawing;
            const isAnimGif = Boolean(d.animation && slide.publishAsGif);
            const prefix = total > 1 ? `Slide ${i + 1}/${total}: ` : "";
            const basePct = 10 + Math.round((i / total) * 68);

            let media: Blob;
            let poster: Blob | null = null;
            let filename = `${d.name || "artwork"}.webp`;

            if (isAnimGif) {
              setProgress(basePct, `${prefix}Encoding ${d.animation!.frames.length} animation frames…`);
              const built = await renderAnimationGifBlob(d);
              media = built.media;
              poster = built.poster;
              filename = `${d.name || "animation"}.gif`;
            } else {
              setProgress(basePct, `${prefix}Preparing artwork image…`);
              media = await renderDrawingStillBlob(d);
              filename = media.type === "image/webp" ? "artwork.webp" : "artwork.png";
            }

            let remixBlob: Blob | null = null;
            let remixEncoding: "gzip" | "identity" = "identity";
            if (allowRemix) {
              setProgress(basePct + Math.round(30 / total), `${prefix}Bundling layers for remix…`);
              const packaged = await packageDrawingForRemix(d);
              remixBlob = packaged.blob;
              remixEncoding = packaged.encoding;
            }

            preparedSlides.push({
              media,
              filename,
              poster,
              width: d.width,
              height: d.height,
              layerCount: d.layers?.length ?? 1,
              fps: isAnimGif ? d.animation!.fps : null,
              name: d.name,
              remixBundle: remixBlob,
              remixEncoding,
            });
          }

          const warn = warningCtrl.getValues();

          setProgress(88, total > 1 ? `Publishing ${total}-slide post…` : "Publishing to your profile…");
          const post = await publishArtworkPost({
            slides: preparedSlides,
            title: titleInput.value.trim() || selectedSlides[0].drawing.name,
            caption: captionInput.value.trim(),
            tags: tagsInput.value.trim(),
            allowSave,
            allowCopy,
            allowRemix,
            ageRating: warn.ageRating,
            isGore: warn.isGore,
            hasSpoiler: warn.hasSpoiler,
            spoilerText: warn.spoilerText,
          });

          setProgress(100, "Published!");
          dialog.close();
          showNote(total > 1 ? `Published ${total}-slide post` : "Published to Profile");
          onPublished?.(post);
        } catch (error) {
          err.textContent = error instanceof Error ? error.message : "Could not publish artwork.";
          err.hidden = false;
          progressBox.hidden = true;
          uploading = false;
          publishBtn.disabled = false;
          cancelBtn.disabled = false;
          closeBtn.disabled = false;
        }
      })();
    });

    dialog.append(header, form);
    dialog.addEventListener("cancel", (e) => {
      if (uploading) e.preventDefault();
    });
    dialog.addEventListener("close", () => dialog.remove());
    dialog.addEventListener("click", (e) => {
      if (!uploading && e.target === dialog) dialog.close();
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
