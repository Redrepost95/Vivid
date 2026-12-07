// The layer list and background chooser on the right of the canvas, with the button
// that hides and shows them.
import {
  ALPHA_LOCK_ICON,
  CLIP_MASK_ICON,
  FLIP_HORIZONTAL_ICON,
  FLIP_VERTICAL_ICON,
  EYE_ICON,
  EYE_OFF_ICON,
  LAYERS_ICON,
  MERGE_DOWN_ICON,
  MERGE_UP_ICON,
  PLUS_ICON,
  TRASH_ICON,
} from "./icons";
import { getSettings } from "./appSettings";
import { hint } from "./hotkeys";
import { BLEND_MODES, blendTip, type BlendMode } from "./layerBlend";
import type { Layer, LayerStack } from "./layerStack";
import { openModal } from "./modal";
import { saveToolSettings, type ToolSettings } from "./toolSettings";

const THUMB = 40;
/** Pointer movement before a press on a row becomes a drag. */
const DRAG_START = 5;

const BACKGROUNDS = [
  { value: "white", label: "White" },
  { value: "light", label: "Transparent (light)" },
  { value: "dark", label: "Transparent (dark)" },
];

function iconButton(label: string, icon: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "layer-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  button.addEventListener("click", onClick);
  return button;
}

function heading(text: string): HTMLElement {
  const element = document.createElement("h2");
  element.textContent = text;
  return element;
}

export interface PeerLayerHighlight {
  userId: string;
  handle: string;
  cursorColor: string;
  activeLayerId: string;
  activeFrameId: string;
}

export function createLayerPanel(
  stack: LayerStack,
  settings: ToolSettings,
  onToggle?: () => void,
) {
  let peerHighlights: PeerLayerHighlight[] = [];
  let peerFrameFilter = "";
  const panel = document.createElement("aside");
  panel.className = "layer-panel";

  const rail = document.createElement("nav");
  rail.className = "rail rail-right";
  rail.setAttribute("aria-label", "Panels");
  const setPanel = (shown: boolean, persist = true) => {
    if (persist) settings.layersHidden = !shown;
    panel.hidden = !shown;
    toggle.setAttribute("aria-pressed", String(shown));
    onToggle?.();
  };
  const toggle = iconButton(`Show or hide layers (${hint("layersPanel")})`, LAYERS_ICON, () => {
    if (!panel.hidden) {
      setPanel(false);
      saveToolSettings(settings);
    } else {
      setPanel(true);
      saveToolSettings(settings);
    }
  });
  toggle.className = "tool";
  rail.append(toggle);

  const add = iconButton(`New layer (${hint("layerNew")})`, PLUS_ICON, stack.add);
  const mergeUp = iconButton(`Merge with the layer above (${hint("mergeUp")})`, MERGE_UP_ICON, () =>
    stack.merge(1),
  );
  const mergeDown = iconButton(`Merge with the layer below (${hint("mergeDown")})`, MERGE_DOWN_ICON, () =>
    stack.merge(-1),
  );
  const flipH = iconButton(`Mirror horizontally (${hint("mirrorH")})`, FLIP_HORIZONTAL_ICON, () =>
    stack.mirror("horizontal"),
  );
  const flipV = iconButton(`Mirror vertically (${hint("mirrorV")})`, FLIP_VERTICAL_ICON, () =>
    stack.mirror("vertical"),
  );
  const remove = iconButton(`Delete layer (${hint("layerDelete")})`, TRASH_ICON, () => {
    const active = stack.active();
    if (!active || stack.layers().length <= 1) return;
    if (!getSettings().workspace.confirmLayerDelete) {
      stack.remove();
      return;
    }
    const msg = document.createElement("p");
    msg.className = "note";
    msg.textContent = `Delete "${active.name}"? This can still be undone with Ctrl+Z.`;
    openModal({
      title: "Delete layer?",
      content: msg,
      confirmLabel: "Delete",
      focusCancel: true,
      onConfirm: () => stack.remove(),
    });
  });
  const actions = document.createElement("div");
  actions.className = "layer-actions";
  actions.append(add, mergeUp, mergeDown, flipH, flipV, remove);

  const list = document.createElement("ul");
  list.className = "layer-list";

  const opacityBlock = document.createElement("div");
  opacityBlock.className = "layer-block";
  const opacityTitle = document.createElement("div");
  opacityTitle.className = "layer-block-title";
  const opacityValue = document.createElement("output");
  opacityTitle.append("Layer opacity", opacityValue);
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = "100";
  slider.setAttribute("aria-label", "Layer opacity");
  slider.addEventListener("input", () => stack.setOpacity(slider.valueAsNumber));
  const step = (by: number) => stack.setOpacity((stack.active()?.opacity ?? 100) + by);
  const less = iconButton("Less opaque", "−", () => step(-1));
  const more = iconButton("More opaque", "+", () => step(1));
  const opacityRow = document.createElement("div");
  opacityRow.className = "layer-opacity";
  opacityRow.append(less, slider, more);

  const bgLayerToggle = document.createElement("button");
  bgLayerToggle.type = "button";
  bgLayerToggle.className = "layer-bg-toggle";
  bgLayerToggle.hidden = !stack.isAnimation;
  bgLayerToggle.title = "Keep this layer saved across new animation frames";
  const bgToggleText = document.createElement("span");
  bgToggleText.textContent = "Background layer";
  const bgToggleTag = document.createElement("b");
  bgToggleTag.className = "layer-bg-tag";
  bgToggleTag.textContent = "OFF";
  bgLayerToggle.append(bgToggleText, bgToggleTag);
  bgLayerToggle.addEventListener("click", () => {
    const current = stack.active();
    if (current && !current.reference) stack.setBackgroundLayer(current, !current.backgroundLayer);
  });

  const modeRow = document.createElement("div");
  modeRow.className = "layer-modes-row";
  const blendSelect = document.createElement("select");
  blendSelect.className = "layer-blend";
  blendSelect.setAttribute("aria-label", "Blend mode");
  for (const { mode, label, tip } of BLEND_MODES) {
    const option = document.createElement("option");
    option.value = mode;
    option.textContent = label;
    option.title = tip;
    blendSelect.append(option);
  }
  blendSelect.addEventListener("change", () => {
    stack.setBlend(blendSelect.value as BlendMode);
  });
  const alphaLockBtn = iconButton(
    "Alpha Lock — Paint only inside existing pixels on this layer",
    ALPHA_LOCK_ICON,
    () => {
      const current = stack.active();
      if (current) stack.setAlphaLock(!current.alphaLock);
    },
  );
  alphaLockBtn.classList.add("layer-icon-toggle");
  const clipMaskBtn = iconButton(
    "Clipping Mask — Show only where the layer below has paint",
    CLIP_MASK_ICON,
    () => {
      const current = stack.active();
      if (current) stack.setClipped(!current.clipped);
    },
  );
  clipMaskBtn.classList.add("layer-icon-toggle");
  modeRow.append(blendSelect, alphaLockBtn, clipMaskBtn);

  opacityBlock.append(opacityTitle, opacityRow, modeRow, bgLayerToggle);

  const backgroundBlock = document.createElement("div");
  backgroundBlock.className = "layer-block";
  const swatches = document.createElement("div");
  swatches.className = "backgrounds";
  const choices = BACKGROUNDS.map(({ value, label }) => {
    const button = iconButton(label, "", () => stack.setBackground(value));
    button.className = `background-choice bg-${value}`;
    swatches.append(button);
    return { value, button };
  });
  const custom = document.createElement("label");
  custom.className = "background-choice background-custom";
  custom.title = "Custom colour";
  const colour = document.createElement("input");
  colour.type = "color";
  colour.value = "#f2d7c9";
  colour.setAttribute("aria-label", "Custom background colour");
  colour.addEventListener("input", () => stack.setBackground(colour.value));
  // Clicking it again after choosing another background brings the same colour back.
  colour.addEventListener("click", () => stack.setBackground(colour.value));
  custom.append(colour);
  swatches.append(custom);
  backgroundBlock.append("Background", swatches);

  panel.append(heading("Layers"), actions, list, opacityBlock, backgroundBlock);

  // Drag a row to re-order. A press without movement just selects it.
  let dragging: string | null = null;

  const startDrag = (down: PointerEvent, layer: Layer) => {
    if (down.button !== 0) return;
    stack.select(layer.id);
    const before = stack.layers();
    const listeners = new AbortController();
    const { signal } = listeners;
    window.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerId !== down.pointerId) return;
        if (!dragging && Math.abs(event.clientY - down.clientY) < DRAG_START) return;
        dragging = layer.id;
        document.body.classList.add("is-reordering");
        const rows = [...list.children];
        let row = rows.findIndex((item) => event.clientY < item.getBoundingClientRect().bottom);
        if (row < 0) row = rows.length - 1;
        stack.reorder(layer.id, rows.length - 1 - row); // the list is top first
        refresh();
      },
      { signal },
    );
    const stop = () => {
      listeners.abort();
      if (!dragging) return;
      dragging = null;
      document.body.classList.remove("is-reordering");
      stack.endReorder(before);
      refresh();
    };
    window.addEventListener("pointerup", stop, { signal });
    window.addEventListener("pointercancel", stop, { signal });
    window.addEventListener("blur", stop, { signal });
  };

  const createRow = (layer: Layer): HTMLLIElement => {
    const row = document.createElement("li");
    row.className = "layer-row";
    row.dataset.layerId = layer.id;
    row.classList.toggle("is-selected", layer === stack.active());
    row.classList.toggle("is-off", !layer.visible);
    row.classList.toggle("is-dragged", layer.id === dragging);

    const eye = iconButton(
      `${layer.visible ? "Hide" : "Show"} ${layer.name}`,
      layer.visible ? EYE_ICON : EYE_OFF_ICON,
      () => stack.setVisible(layer, !layer.visible),
    );
    eye.classList.add("layer-eye");
    eye.addEventListener("pointerdown", (event) => event.stopPropagation()); // no drag

    const thumb = document.createElement("canvas");
    thumb.className = "layer-thumb bg-light";
    const scale = THUMB / Math.max(stack.width, stack.height);
    thumb.width = Math.max(1, Math.round(stack.width * scale));
    thumb.height = Math.max(1, Math.round(stack.height * scale));
    thumb.getContext("2d")!.drawImage(layer.canvas, 0, 0, thumb.width, thumb.height);
    const slot = document.createElement("span");
    slot.className = "layer-thumb-slot";
    slot.append(thumb);

    const text = document.createElement("span");
    text.className = "layer-text";
    const name = document.createElement("span");
    name.textContent = layer.name;
    const percent = document.createElement("small");
    const blendLabel =
      layer.blend && layer.blend !== "normal"
        ? BLEND_MODES.find((item) => item.mode === layer.blend)?.label
        : "";
    percent.textContent = blendLabel ? `${blendLabel} · ${layer.opacity}%` : `${layer.opacity} %`;
    text.append(name, percent);
    const isClipped = Boolean(layer.clipped && stack.layers().indexOf(layer) > 0);
    row.classList.toggle("is-clipped", isClipped);
    const clipArrow = isClipped ? document.createElement("span") : null;
    if (clipArrow) {
      clipArrow.className = "layer-clip-arrow";
      clipArrow.title = "Clipped to the layer below";
      clipArrow.setAttribute("aria-hidden", "true");
      clipArrow.textContent = "↳";
    }
    const lockBadge = layer.alphaLock ? document.createElement("span") : null;
    if (lockBadge) {
      lockBadge.className = "layer-mini-badge";
      lockBadge.title = "Alpha Lock is on";
      lockBadge.innerHTML = ALPHA_LOCK_ICON;
    }

    if (layer.text || layer.reference || layer.backgroundLayer) {
      const badge = document.createElement("b");
      badge.className = `layer-badge${layer.backgroundLayer ? " is-bg" : ""}`;
      badge.textContent = layer.reference ? "Ref" : layer.backgroundLayer ? "BG" : "T";
      badge.title = layer.reference
        ? "Reference layer (left out of onion skin)"
        : layer.backgroundLayer
          ? "Background layer (kept across new frames)"
          : "Text layer";
      slot.append(badge);
    }

    const peerDots = document.createElement("span");
    peerDots.className = "layer-peer-dots";

    const grip = document.createElement("i");
    grip.className = "layer-grip";

    row.append(
      eye,
      ...(clipArrow ? [clipArrow] : []),
      slot,
      text,
      peerDots,
      ...(lockBadge ? [lockBadge] : []),
      grip,
    );
    row.addEventListener("pointerdown", (event) => startDrag(event, layer));
    return row;
  };

  function syncPeerDecorations(): void {
    for (const row of list.querySelectorAll<HTMLLIElement>(".layer-row[data-layer-id]")) {
      const layerId = row.dataset.layerId!;
      const matches = peerHighlights.filter(
        (p) =>
          p.activeLayerId === layerId &&
          (!peerFrameFilter || !p.activeFrameId || p.activeFrameId === peerFrameFilter),
      );
      row.classList.toggle("has-peer-focus", matches.length > 0);
      if (matches.length > 0) row.style.setProperty("--peer-color", matches[0].cursorColor);
      else row.style.removeProperty("--peer-color");

      const dots = row.querySelector<HTMLElement>(".layer-peer-dots");
      if (!dots) continue;
      dots.replaceChildren();
      for (const peer of matches.slice(0, 3)) {
        const dot = document.createElement("span");
        dot.className = "layer-peer-dot";
        dot.style.background = peer.cursorColor;
        dot.title = `@${peer.handle} is on this layer`;
        dots.append(dot);
      }
      if (matches.length > 3) {
        const more = document.createElement("span");
        more.className = "layer-peer-more";
        more.textContent = `+${matches.length - 3}`;
        dots.append(more);
      }
    }
  }

  /** Makes the panel match the layers. */
  function refresh(): void {
    const layers = stack.layers();
    const active = stack.active();
    list.replaceChildren(...[...layers].reverse().map(createRow));
    syncPeerDecorations();

    add.disabled = !active || layers.length >= stack.maxLayers;
    add.title =
      layers.length >= stack.maxLayers
        ? `This canvas size allows ${stack.maxLayers} layers`
        : `New layer (${hint("layerNew")})`;
    mergeUp.disabled = !stack.canMerge(1);
    mergeDown.disabled = !stack.canMerge(-1);
    flipH.disabled = flipV.disabled = !active;
    remove.disabled = layers.length <= 1;

    slider.disabled = less.disabled = more.disabled = !active;
    slider.value = String(active?.opacity ?? 100);
    opacityValue.value = `${active?.opacity ?? 100} %`;

    blendSelect.disabled = !active;
    blendSelect.value = active?.blend ?? "normal";
    blendSelect.title = `Blend mode: ${blendTip(active?.blend)}`;

    alphaLockBtn.disabled = !active || Boolean(active.reference) || Boolean(active.text);
    alphaLockBtn.setAttribute("aria-pressed", String(Boolean(active?.alphaLock)));

    const canClip = stack.canClip(active);
    clipMaskBtn.disabled = !canClip;
    clipMaskBtn.setAttribute("aria-pressed", String(Boolean(active?.clipped)));
    clipMaskBtn.title = canClip
      ? "Clipping Mask — Show only where the layer below has paint"
      : "Clipping Mask — Needs another layer underneath to clip to";

    const isBg = Boolean(active?.backgroundLayer);
    bgLayerToggle.disabled = !active || Boolean(active.reference);
    bgLayerToggle.setAttribute("aria-pressed", String(isBg));
    bgToggleTag.textContent = isBg ? "BG" : "OFF";

    const background = stack.background();
    for (const { value, button } of choices) {
      button.setAttribute("aria-pressed", String(value === background));
    }
    const isCustom = background.startsWith("#");
    custom.classList.toggle("is-chosen", isCustom);
    if (isCustom) colour.value = background;
  }

  setPanel(!settings.layersHidden, false);
  refresh();
  const setShown = (shown: boolean, persist = true) => {
    setPanel(shown, persist);
    if (persist) saveToolSettings(settings);
  };
  return {
    panel,
    rail,
    refresh,
    setShown,
    setPeers: (peers: PeerLayerHighlight[], currentFrameId = "") => {
      peerHighlights = peers;
      peerFrameFilter = currentFrameId;
      syncPeerDecorations();
    },
  };
}
