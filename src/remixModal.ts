// Crisp Vivid Studio Remix Modal: lets users either open a remixable Catalogue post
// as a brand-new full-layer drawing/animation in their Dashboard, or import all of its
// exact layers (blend modes, alpha lock, clipping masks, opacity) into one of their own drawings.
import { slidesOfPost, type CataloguePost } from "./catalogueApi";
import { isDrawing, isTransparent, loadItems } from "./drawings";
import { CHECK_ICON, CLOSE_ICON, LAYERS_ICON, REMIX_ICON } from "./icons";
import { showNote } from "./imageExport";
import {
  fetchRemixBundle,
  importRemixAsNewDrawing,
  importRemixLayersIntoDrawing,
  type VividRemixBundle,
} from "./remixBundle";

export function openRemixModal(
  post: CataloguePost,
  slideIndex = 0,
  onRemixed?: () => void,
): void {
  const slides = slidesOfPost(post);
  const slide = slides[slideIndex] ?? slides[0];
  const slideTitle = slide.name || post.title;
  const existingStillDrawings = loadItems()
    .filter(isDrawing)
    .filter((d) => !d.animation);

  let mode: "new" | "existing" = "new";
  let targetDrawingId = existingStillDrawings[0]?.id ?? "";
  let bundle: VividRemixBundle | null = null;
  let busy = false;

  const dialog = document.createElement("dialog");
  dialog.className = "modal modal-remix";
  dialog.setAttribute("aria-label", `Remix ${post.title}`);

  // Header
  const header = document.createElement("header");
  header.className = "settings-header";
  const titleWrap = document.createElement("div");
  titleWrap.className = "settings-title-wrap";
  titleWrap.innerHTML = REMIX_ICON;
  const heading = document.createElement("h2");
  heading.className = "modal-title";
  heading.textContent = "Remix Drawing";
  titleWrap.append(heading);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-button settings-close";
  closeBtn.title = "Close";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.innerHTML = CLOSE_ICON;
  closeBtn.addEventListener("click", () => {
    if (!busy) dialog.close();
  });
  header.append(titleWrap, closeBtn);

  // Body
  const form = document.createElement("form");
  form.className = "remix-body";

  // Artwork summary card
  const sourceCard = document.createElement("div");
  sourceCard.className = "remix-source-card";
  const thumbWrap = document.createElement("div");
  thumbWrap.className = "remix-source-thumb";
  const thumbImg = document.createElement("img");
  thumbImg.src = slide.posterUrl || slide.mediaUrl;
  thumbImg.alt = slideTitle;
  thumbWrap.append(thumbImg);

  const sourceInfo = document.createElement("div");
  sourceInfo.className = "remix-source-info";
  const sourceTitle = document.createElement("strong");
  sourceTitle.textContent = slides.length > 1 ? `${slideTitle} (Slide ${slide.index + 1}/${slides.length})` : slideTitle;
  const sourceAuthor = document.createElement("small");
  sourceAuthor.textContent = `by @${post.author.handle} · ${slide.width} × ${slide.height} px`;
  const sourceStatus = document.createElement("div");
  sourceStatus.className = "remix-source-status";
  sourceStatus.innerHTML = `${LAYERS_ICON}<span>Loading creator's project layers…</span>`;
  sourceInfo.append(sourceTitle, sourceAuthor, sourceStatus);
  sourceCard.append(thumbWrap, sourceInfo);

  // Mode toggle (shown once bundle loads if user has existing still drawings & remix isn't animated)
  const modeWrap = document.createElement("div");
  modeWrap.className = "remix-mode-wrap";
  modeWrap.hidden = true;
  const modeSeg = document.createElement("div");
  modeSeg.className = "segmented remix-mode-seg";
  const btnNew = document.createElement("button");
  btnNew.type = "button";
  btnNew.textContent = "New Drawing";
  btnNew.setAttribute("aria-pressed", "true");
  const btnExisting = document.createElement("button");
  btnExisting.type = "button";
  btnExisting.textContent = "Add into Existing Drawing";
  btnExisting.setAttribute("aria-pressed", "false");
  modeSeg.append(btnNew, btnExisting);
  modeWrap.append(modeSeg);

  // New drawing name field
  const newPane = document.createElement("div");
  newPane.className = "remix-pane";
  const nameField = document.createElement("label");
  nameField.className = "publish-field";
  const nameLabel = document.createElement("span");
  nameLabel.className = "publish-field-label";
  nameLabel.textContent = "New Drawing Name";
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.maxLength = 60;
  nameInput.value = `${slideTitle} (Remix)`.slice(0, 60);
  nameField.append(nameLabel, nameInput);
  const newHint = document.createElement("p");
  newHint.className = "note";
  newHint.textContent =
    "Creates an editable copy in your Dashboard with exact dimensions, background, layers, blend modes, alpha lock, and clipping masks.";
  newPane.append(nameField, newHint);

  // Existing drawing visual picker pane
  const existingPane = document.createElement("div");
  existingPane.className = "remix-pane";
  existingPane.hidden = true;
  const pickLabel = document.createElement("span");
  pickLabel.className = "publish-field-label";
  pickLabel.textContent = "Choose which drawing to add these layers into";
  const targetGrid = document.createElement("div");
  targetGrid.className = "remix-target-grid";
  targetGrid.setAttribute("role", "listbox");
  for (const d of existingStillDrawings) {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = `publish-thumb-tile${d.id === targetDrawingId ? " is-selected" : ""}`;
    tile.dataset.id = d.id;
    tile.setAttribute("role", "option");
    tile.setAttribute("aria-selected", String(d.id === targetDrawingId));
    const frame = document.createElement("span");
    frame.className = "publish-tile-frame";
    const img = document.createElement("img");
    img.src = d.image;
    img.alt = d.name;
    if (isTransparent(d.background)) img.className = `bg-${d.background}`;
    const check = document.createElement("span");
    check.className = "publish-tile-check";
    check.innerHTML = CHECK_ICON;
    frame.append(img, check);
    const label = document.createElement("span");
    label.className = "publish-tile-name";
    label.textContent = d.name;
    tile.append(frame, label);
    tile.addEventListener("click", () => {
      targetDrawingId = d.id;
      for (const node of targetGrid.querySelectorAll<HTMLButtonElement>(".publish-thumb-tile")) {
        const active = node.dataset.id === targetDrawingId;
        node.classList.toggle("is-selected", active);
        node.setAttribute("aria-selected", String(active));
      }
    });
    targetGrid.append(tile);
  }
  const existingHint = document.createElement("p");
  existingHint.className = "note";
  existingHint.textContent =
    "All layers from this artwork will be placed cleanly on top of your chosen drawing (scaled to fit if canvas sizes differ).";
  existingPane.append(pickLabel, targetGrid, existingHint);

  const err = document.createElement("p");
  err.className = "auth-error";
  err.hidden = true;

  // Footer
  const footer = document.createElement("div");
  footer.className = "publish-actions";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "button";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", () => {
    if (!busy) dialog.close();
  });
  const confirmBtn = document.createElement("button");
  confirmBtn.type = "submit";
  confirmBtn.className = "button settings-done publish-submit-btn";
  confirmBtn.disabled = true;
  confirmBtn.innerHTML = `${REMIX_ICON}<span>Loading Project…</span>`;
  footer.append(cancelBtn, confirmBtn);

  const syncMode = () => {
    btnNew.setAttribute("aria-pressed", String(mode === "new"));
    btnExisting.setAttribute("aria-pressed", String(mode === "existing"));
    newPane.hidden = mode !== "new";
    existingPane.hidden = mode !== "existing";
    if (bundle && !busy) {
      confirmBtn.innerHTML = `${REMIX_ICON}<span>${
        mode === "existing" ? "Add Layers & Open Canvas" : "Remix & Open Canvas"
      }</span>`;
    }
  };

  btnNew.addEventListener("click", () => {
    mode = "new";
    syncMode();
  });
  btnExisting.addEventListener("click", () => {
    mode = "existing";
    syncMode();
  });

  form.append(sourceCard, modeWrap, newPane, existingPane, err, footer);

  // Immediately fetch & unpack the creator's remix project bundle
  void fetchRemixBundle(post.id, slide.index).then(
    (loaded) => {
      if (!dialog.isConnected) return;
      bundle = loaded;
      const isAnim = Boolean(loaded.animation && loaded.animation.frames.length > 0);
      const layerCount = isAnim
        ? Math.max(...loaded.animation!.frames.map((f) => f.layers.length), 1)
        : (loaded.layers?.length ?? 1);
      sourceStatus.classList.add("is-ready");
      sourceStatus.innerHTML = `${LAYERS_ICON}<span>${
        isAnim
          ? `Ready: ${loaded.animation!.frames.length} frames @ ${loaded.animation!.fps} fps · up to ${layerCount} layers`
          : `Ready: ${layerCount} editable ${layerCount === 1 ? "layer" : "layers"} (blend modes & masks intact)`
      }</span>`;
      if (!isAnim && existingStillDrawings.length > 0) {
        modeWrap.hidden = false;
      }
      confirmBtn.disabled = false;
      syncMode();
    },
    (error) => {
      if (!dialog.isConnected) return;
      const message = error instanceof Error ? error.message : "Could not load remix project.";
      err.textContent = message;
      err.hidden = false;
      sourceStatus.innerHTML = `${LAYERS_ICON}<span>Unavailable</span>`;
      confirmBtn.innerHTML = `${REMIX_ICON}<span>Unavailable</span>`;
    },
  );

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!bundle || busy) return;
    busy = true;
    err.hidden = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    closeBtn.disabled = true;
    confirmBtn.innerHTML = `${REMIX_ICON}<span>Importing Layers…</span>`;

    const readyBundle = bundle;
    void (async () => {
      try {
        if (mode === "existing" && targetDrawingId) {
          const { drawingId, addedLayers } = await importRemixLayersIntoDrawing(
            readyBundle,
            targetDrawingId,
          );
          post.remixCount = (post.remixCount ?? 0) + 1;
          onRemixed?.();
          dialog.close();
          showNote(`Added ${addedLayers} ${addedLayers === 1 ? "layer" : "layers"} to your drawing`);
          location.hash = `edit/${drawingId}`;
        } else {
          const { drawingId, layerCount, frameCount } = await importRemixAsNewDrawing(
            readyBundle,
            nameInput.value,
          );
          post.remixCount = (post.remixCount ?? 0) + 1;
          onRemixed?.();
          dialog.close();
          showNote(
            frameCount > 0
              ? `Remixed animation (${frameCount} frames) into your studio`
              : `Remixed drawing (${layerCount} ${layerCount === 1 ? "layer" : "layers"}) into your studio`,
          );
          location.hash = `edit/${drawingId}`;
        }
      } catch (error) {
        err.textContent = error instanceof Error ? error.message : "Could not import remix.";
        err.hidden = false;
        busy = false;
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        closeBtn.disabled = false;
        syncMode();
      }
    })();
  });

  dialog.append(header, form);
  dialog.addEventListener("cancel", (e) => {
    if (busy) e.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", (e) => {
    if (!busy && e.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
}
