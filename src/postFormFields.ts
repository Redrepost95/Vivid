// Shared post metadata form sections (Details + Tags browser, Content Warnings, and Permission switches)
// reused by both the New Post composer and Edit Post modal.
import {
  ALL_ART_TAGS,
  ART_TAG_CATEGORIES,
  QUICK_WARNING_PRESETS,
} from "./artTags";
import type { AgeRating } from "./catalogueApi";
import { SEARCH_ICON } from "./icons";
import { showNote } from "./imageExport";

export const MAX_POST_TAGS = 15;

export function parseNormalizedTags(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map((t) => t.replace(/^#+/, "").toLowerCase().replace(/[^a-z0-9_-]/g, ""))
        .filter((t) => t.length >= 2 && t.length <= 24),
    ),
  ].slice(0, MAX_POST_TAGS);
}

export interface DetailsSectionController {
  section: HTMLElement;
  titleInput: HTMLInputElement;
  captionInput: HTMLTextAreaElement;
  tagsInput: HTMLInputElement;
  syncCounters: () => void;
  syncTagsUI: () => void;
  getValues: () => { title: string; caption: string; tags: string[] };
}

export function createDetailsSection(
  initial: { title?: string; caption?: string; tags?: string[] } = {},
): DetailsSectionController {
  let activeTagCat = ART_TAG_CATEGORIES[0].id;
  let tagFilterText = "";

  const section = document.createElement("section");
  section.className = "publish-section";
  const head = document.createElement("div");
  head.className = "publish-section-head";
  head.textContent = "Post Details";
  section.append(head);

  const titleField = document.createElement("label");
  titleField.className = "publish-field";
  const titleLabelRow = document.createElement("span");
  titleLabelRow.className = "publish-field-label";
  const titleCount = document.createElement("small");
  titleCount.className = "publish-counter";
  titleLabelRow.append("Post Title", titleCount);
  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.maxLength = 80;
  titleInput.required = true;
  titleInput.placeholder = "Give your post a title…";
  titleInput.value = initial.title ?? "";
  titleField.append(titleLabelRow, titleInput);

  const captionField = document.createElement("label");
  captionField.className = "publish-field";
  const captionLabelRow = document.createElement("span");
  captionLabelRow.className = "publish-field-label";
  const captionCount = document.createElement("small");
  captionCount.className = "publish-counter";
  captionLabelRow.append("Caption & Studio Notes", captionCount);
  const captionInput = document.createElement("textarea");
  captionInput.className = "auth-textarea";
  captionInput.rows = 3;
  captionInput.maxLength = 600;
  captionInput.placeholder = "Brush notes, inspiration, or story behind these works…";
  captionInput.value = initial.caption ?? "";
  captionField.append(captionLabelRow, captionInput);

  const tagsField = document.createElement("div");
  tagsField.className = "publish-field";
  const tagsLabel = document.createElement("label");
  tagsLabel.className = "publish-field";
  const tagsLabelRow = document.createElement("span");
  tagsLabelRow.className = "publish-field-label";
  const tagsCount = document.createElement("small");
  tagsCount.className = "publish-counter";
  tagsLabelRow.append(`Tags & Genres (up to ${MAX_POST_TAGS})`, tagsCount);
  const tagsInput = document.createElement("input");
  tagsInput.type = "text";
  tagsInput.maxLength = 280;
  tagsInput.placeholder = "Type tags or pick from genres below…";
  tagsInput.value = (initial.tags ?? []).join(", ");
  tagsLabel.append(tagsLabelRow, tagsInput);

  const activeTagPills = document.createElement("div");
  activeTagPills.className = "publish-tag-pills";
  activeTagPills.hidden = true;

  const tagBrowserBox = document.createElement("div");
  tagBrowserBox.className = "publish-tag-browser";

  const tagCatBar = document.createElement("div");
  tagCatBar.className = "publish-tag-cats";
  const catBtns = ART_TAG_CATEGORIES.map((cat) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "publish-tag-cat-btn";
    btn.textContent = cat.label;
    btn.setAttribute("aria-pressed", String(cat.id === activeTagCat));
    btn.addEventListener("click", () => {
      activeTagCat = cat.id;
      for (const item of catBtns) {
        item.btn.setAttribute("aria-pressed", String(item.id === cat.id));
      }
      renderTagCatalog();
    });
    tagCatBar.append(btn);
    return { id: cat.id, btn };
  });

  const tagSearchRow = document.createElement("div");
  tagSearchRow.className = "publish-browser-search publish-tag-search";
  const tsIcon = document.createElement("span");
  tsIcon.className = "publish-search-icon";
  tsIcon.innerHTML = SEARCH_ICON;
  const tagSearchInput = document.createElement("input");
  tagSearchInput.type = "search";
  tagSearchInput.placeholder = `Search ${ALL_ART_TAGS.length} art, drawing & animation tags…`;
  tagSearchInput.setAttribute("aria-label", "Search art tags");
  tagSearchInput.addEventListener("input", () => {
    tagFilterText = tagSearchInput.value.trim().toLowerCase().replace(/^#+/, "");
    renderTagCatalog();
  });
  tagSearchRow.append(tsIcon, tagSearchInput);

  const tagTray = document.createElement("div");
  tagTray.className = "publish-tag-tray";

  tagBrowserBox.append(tagCatBar, tagSearchRow, tagTray);
  tagsField.append(tagsLabel, activeTagPills, tagBrowserBox);
  section.append(titleField, captionField, tagsField);

  const syncCounters = () => {
    titleCount.textContent = `${titleInput.value.length} / 80`;
    captionCount.textContent = `${captionInput.value.length} / 600`;
  };

  const renderTagCatalog = () => {
    tagTray.replaceChildren();
    const activeSet = new Set(parseNormalizedTags(tagsInput.value));
    const list = tagFilterText
      ? ALL_ART_TAGS.filter((t) => t.includes(tagFilterText))
      : (ART_TAG_CATEGORIES.find((c) => c.id === activeTagCat)?.tags ?? []);

    if (!list.length) {
      const empty = document.createElement("span");
      empty.className = "note";
      empty.textContent = `No built-in tag matches "${tagFilterText}" — press Space or comma in Tags to add custom ones!`;
      tagTray.append(empty);
      return;
    }

    for (const tag of list) {
      const chip = document.createElement("button");
      chip.type = "button";
      const isActive = activeSet.has(tag);
      chip.className = `publish-suggest-chip${isActive ? " is-active" : ""}`;
      chip.textContent = isActive ? `✓ #${tag}` : `+ #${tag}`;
      chip.addEventListener("click", () => {
        const cur = parseNormalizedTags(tagsInput.value);
        if (cur.includes(tag)) {
          tagsInput.value = cur.filter((t) => t !== tag).join(", ");
        } else if (cur.length < MAX_POST_TAGS) {
          tagsInput.value = [...cur, tag].join(", ");
        } else {
          showNote(`Maximum ${MAX_POST_TAGS} tags per post`);
          return;
        }
        syncTagsUI();
      });
      tagTray.append(chip);
    }
  };

  const syncTagsUI = () => {
    const tags = parseNormalizedTags(tagsInput.value);
    tagsCount.textContent = `${tags.length} / ${MAX_POST_TAGS}`;
    activeTagPills.replaceChildren();
    activeTagPills.hidden = tags.length === 0;
    for (const tag of tags) {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "publish-tag-pill";
      pill.title = `Remove #${tag}`;
      pill.textContent = `#${tag} ×`;
      pill.addEventListener("click", () => {
        const next = parseNormalizedTags(tagsInput.value).filter((t) => t !== tag);
        tagsInput.value = next.join(", ");
        syncTagsUI();
      });
      activeTagPills.append(pill);
    }
    renderTagCatalog();
  };

  titleInput.addEventListener("input", syncCounters);
  captionInput.addEventListener("input", syncCounters);
  tagsInput.addEventListener("input", syncTagsUI);
  syncCounters();
  syncTagsUI();

  return {
    section,
    titleInput,
    captionInput,
    tagsInput,
    syncCounters,
    syncTagsUI,
    getValues: () => ({
      title: titleInput.value.trim(),
      caption: captionInput.value.trim(),
      tags: parseNormalizedTags(tagsInput.value),
    }),
  };
}

export interface WarningState {
  ageRating: AgeRating;
  isGore: boolean;
  hasSpoiler: boolean;
  spoilerText: string;
}

export interface WarningSectionController {
  section: HTMLElement;
  isCovered: () => boolean;
  getValues: () => WarningState;
  syncUI: () => void;
}

export function createWarningSection(
  initial: Partial<WarningState> = {},
  onChange?: (state: WarningState, becameCovered: boolean) => void,
): WarningSectionController {
  let ageRating: AgeRating = initial.ageRating ?? "all";
  let isGore = Boolean(initial.isGore);
  let manualSpoiler = Boolean(initial.hasSpoiler);

  const section = document.createElement("section");
  section.className = "publish-section";
  const warnHeadRow = document.createElement("div");
  warnHeadRow.className = "publish-section-head-row";
  const warnHead = document.createElement("span");
  warnHead.className = "publish-section-head";
  warnHead.textContent = "Content Warning & Spoiler Cover";
  const warnClearBtn = document.createElement("button");
  warnClearBtn.type = "button";
  warnClearBtn.className = "publish-head-action";
  warnClearBtn.textContent = "Clear Warning";
  warnHeadRow.append(warnHead, warnClearBtn);

  const ageField = document.createElement("div");
  ageField.className = "publish-field";
  const ageLabel = document.createElement("span");
  ageLabel.className = "publish-field-label";
  ageLabel.textContent = "Age / Maturity Rating";
  const ageSeg = document.createElement("div");
  ageSeg.className = "segmented publish-age-seg";
  const ageDefs: [AgeRating, string][] = [
    ["all", "Everyone"],
    ["13+", "13+"],
    ["16+", "16+"],
    ["18+", "18+"],
  ];

  const spoilerMsgWrap = document.createElement("div");
  spoilerMsgWrap.className = "publish-spoiler-msg-box";
  const spoilerMsgField = document.createElement("label");
  spoilerMsgField.className = "publish-field";
  const spoilerMsgLabel = document.createElement("span");
  spoilerMsgLabel.className = "publish-field-label";
  const spoilerMsgCount = document.createElement("small");
  spoilerMsgCount.className = "publish-counter";
  spoilerMsgLabel.append("Custom Spoiler / Warning Message", spoilerMsgCount);
  const spoilerInput = document.createElement("input");
  spoilerInput.type = "text";
  spoilerInput.maxLength = 200;
  spoilerInput.placeholder =
    "Tell viewers what's behind the cover (e.g. mild blood, chapter spoiler)…";
  spoilerInput.value = initial.spoilerText ?? "";
  spoilerMsgField.append(spoilerMsgLabel, spoilerInput);

  const isCovered = () =>
    manualSpoiler || ageRating !== "all" || isGore || spoilerInput.value.trim().length > 0;

  const getValues = (): WarningState => ({
    ageRating,
    isGore,
    hasSpoiler: isCovered(),
    spoilerText: spoilerInput.value.trim(),
  });

  const ageButtons = ageDefs.map(([rating, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.rating = rating;
    b.textContent = label;
    b.addEventListener("click", () => {
      ageRating = rating;
      syncUI(rating !== "all");
    });
    ageSeg.append(b);
    return { rating, b };
  });
  ageField.append(ageLabel, ageSeg);

  const flagRow = document.createElement("div");
  flagRow.className = "publish-warn-flags";

  const goreLabel = document.createElement("label");
  goreLabel.className = "publish-warn-check";
  const goreInput = document.createElement("input");
  goreInput.type = "checkbox";
  goreLabel.append(goreInput, "Gore / Blood Art");
  goreInput.addEventListener("change", () => {
    isGore = goreInput.checked;
    syncUI(isGore);
  });

  const spoilerToggleLabel = document.createElement("label");
  spoilerToggleLabel.className = "publish-warn-check";
  const spoilerCheckInput = document.createElement("input");
  spoilerCheckInput.type = "checkbox";
  spoilerToggleLabel.append(spoilerCheckInput, "Cover Artwork (Spoiler / NSFW)");
  spoilerCheckInput.addEventListener("change", () => {
    manualSpoiler = spoilerCheckInput.checked;
    if (!manualSpoiler) {
      ageRating = "all";
      isGore = false;
      spoilerInput.value = "";
    }
    syncUI(manualSpoiler);
  });
  flagRow.append(goreLabel, spoilerToggleLabel);

  const warnPresetRow = document.createElement("div");
  warnPresetRow.className = "publish-tag-suggestions";
  for (const preset of QUICK_WARNING_PRESETS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "publish-suggest-chip";
    chip.textContent = `+ ${preset}`;
    chip.addEventListener("click", () => {
      const cur = spoilerInput.value.trim();
      spoilerInput.value = cur ? `${cur}; ${preset}`.slice(0, 200) : preset;
      manualSpoiler = true;
      syncUI(true);
    });
    warnPresetRow.append(chip);
  }

  spoilerMsgWrap.append(spoilerMsgField, warnPresetRow);
  section.append(warnHeadRow, ageField, flagRow, spoilerMsgWrap);

  const syncUI = (becameCovered = false, notify = true) => {
    const covered = isCovered();
    for (const item of ageButtons) {
      item.b.setAttribute("aria-pressed", String(item.rating === ageRating));
    }
    goreInput.checked = isGore;
    goreLabel.classList.toggle("is-checked", isGore);
    spoilerCheckInput.checked = covered;
    spoilerToggleLabel.classList.toggle("is-checked", covered);
    warnClearBtn.hidden = !covered;
    spoilerMsgCount.textContent = `${spoilerInput.value.length} / 200`;
    if (notify) onChange?.(getValues(), becameCovered);
  };

  warnClearBtn.addEventListener("click", () => {
    ageRating = "all";
    isGore = false;
    manualSpoiler = false;
    spoilerInput.value = "";
    syncUI(false);
  });
  spoilerInput.addEventListener("input", () => {
    if (spoilerInput.value.trim().length > 0) manualSpoiler = true;
    syncUI(false);
  });

  syncUI(false, false);
  return { section, isCovered, getValues, syncUI: () => syncUI(false, true) };
}

export interface PermSwitchControl {
  label: HTMLLabelElement;
  input: HTMLInputElement;
  setEnabledState: (checked: boolean, disabled?: boolean) => void;
}

export function createPermSwitch(opts: {
  icon: string;
  title: string;
  description: string;
  initial: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}): PermSwitchControl {
  const label = document.createElement("label");
  label.className = `publish-remix-toggle${opts.initial ? " is-enabled" : ""}${
    opts.disabled ? " is-disabled" : ""
  }`;
  const iconBox = document.createElement("span");
  iconBox.className = "publish-remix-icon";
  iconBox.innerHTML = opts.icon;
  const copy = document.createElement("span");
  copy.className = "publish-remix-copy";
  const titleEl = document.createElement("strong");
  titleEl.textContent = opts.title;
  const descEl = document.createElement("small");
  descEl.textContent = opts.description;
  copy.append(titleEl, descEl);
  const wrap = document.createElement("span");
  wrap.className = "publish-switch-wrap";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.className = "publish-switch";
  input.checked = opts.initial;
  input.disabled = Boolean(opts.disabled);
  wrap.append(input);
  label.append(iconBox, copy, wrap);
  input.addEventListener("change", () => opts.onChange(input.checked));

  return {
    label,
    input,
    setEnabledState: (checked: boolean, disabled = input.disabled) => {
      input.checked = checked;
      input.disabled = disabled;
      label.classList.toggle("is-enabled", checked);
      label.classList.toggle("is-disabled", disabled);
    },
  };
}
