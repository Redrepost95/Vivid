// Modal dialog to edit an existing Catalogue / Profile post (title, caption, tags,
// content warnings / spoiler cover, and viewer permissions).
import { requireAccount } from "./authModal";
import {
  createAvatar,
  currentAccount,
  updateArtworkPost,
  type CataloguePost,
} from "./catalogueApi";
import {
  CHECK_ICON,
  CLOSE_ICON,
  COPY_ICON,
  PENCIL_ICON,
  REMIX_ICON,
  SAVE_IMAGE_ICON,
} from "./icons";
import { showNote } from "./imageExport";
import {
  createDetailsSection,
  createPermSwitch,
  createWarningSection,
} from "./postFormFields";

export function openEditPostModal(
  post: CataloguePost,
  onSaved: (updated: CataloguePost) => void,
): void {
  requireAccount("Sign in to edit your post.", () => {
    const me = currentAccount();
    if (!me || me.id !== post.author.id) {
      showNote("You can only edit your own posts.");
      return;
    }

    let allowSave = Boolean(post.allowSave);
    let allowCopy = Boolean(post.allowCopy);
    const canToggleRemix = Boolean(post.hasRemixBundle ?? post.allowRemix);
    let allowRemix = canToggleRemix ? Boolean(post.allowRemix) : false;
    let saving = false;

    const dialog = document.createElement("dialog");
    dialog.className = "modal modal-edit-post";
    dialog.setAttribute("aria-label", "Edit Post");

    const header = document.createElement("header");
    header.className = "publish-header";

    const brand = document.createElement("div");
    brand.className = "publish-header-brand";
    const iconTile = document.createElement("span");
    iconTile.className = "publish-header-badge";
    iconTile.innerHTML = PENCIL_ICON;

    const titles = document.createElement("div");
    titles.className = "publish-header-titles";
    const heading = document.createElement("h2");
    heading.className = "modal-title";
    heading.textContent = "Edit Post";
    const subRow = document.createElement("div");
    subRow.className = "publish-header-sub";
    subRow.append(createAvatar(me, "is-xs"));
    const subText = document.createElement("span");
    subText.textContent = `Editing post by @${me.handle}`;
    subRow.append(subText);
    titles.append(heading, subRow);
    brand.append(iconTile, titles);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-button settings-close";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.innerHTML = CLOSE_ICON;
    closeBtn.addEventListener("click", () => {
      if (!saving) dialog.close();
    });
    header.append(brand, closeBtn);

    const form = document.createElement("form");
    form.className = "edit-post-form";

    const scroll = document.createElement("div");
    scroll.className = "publish-composer-scroll edit-post-scroll";

    const detailsCtrl = createDetailsSection({
      title: post.title,
      caption: post.caption,
      tags: post.tags,
    });

    const warningCtrl = createWarningSection({
      ageRating: post.ageRating,
      isGore: post.isGore,
      hasSpoiler: post.hasSpoiler,
      spoilerText: post.spoilerText,
    });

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
    permHeadRow.append(permHead, permAllBtn);

    const permList = document.createElement("div");
    permList.className = "publish-perm-list";

    const saveToggle = createPermSwitch({
      icon: SAVE_IMAGE_ICON,
      title: "Allow Saving Artwork",
      description: "Let viewers download these images or GIF files to their device.",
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
      description: canToggleRemix
        ? "Share your full Vivid layers and frames so artists can remix this post."
        : "Remix layers were not packaged when this post was originally published.",
      initial: allowRemix,
      disabled: !canToggleRemix,
      onChange: (checked) => {
        allowRemix = checked && canToggleRemix;
        syncPermissionsUI();
      },
    });

    const syncPermissionsUI = () => {
      saveToggle.setEnabledState(allowSave);
      copyToggle.setEnabledState(allowCopy);
      remixToggle.setEnabledState(allowRemix, !canToggleRemix);
      const allOn = allowSave && allowCopy && (!canToggleRemix || allowRemix);
      permAllBtn.textContent = allOn ? "Revoke All" : "Allow All";
    };
    syncPermissionsUI();

    permAllBtn.addEventListener("click", () => {
      const allOn = allowSave && allowCopy && (!canToggleRemix || allowRemix);
      const next = !allOn;
      allowSave = next;
      allowCopy = next;
      if (canToggleRemix) allowRemix = next;
      syncPermissionsUI();
    });

    permList.append(saveToggle.label, copyToggle.label, remixToggle.label);
    permSection.append(permHeadRow, permList);

    const editedHint = document.createElement("p");
    editedHint.className = "note edit-post-hint";
    editedHint.textContent =
      'Saving changes marks this post as "Edited" for everyone across the Catalogue and Profile feeds.';

    scroll.append(detailsCtrl.section, warningCtrl.section, permSection, editedHint);

    const footer = document.createElement("div");
    footer.className = "publish-footer";

    const err = document.createElement("p");
    err.className = "auth-error";
    err.hidden = true;

    const actionsRow = document.createElement("div");
    actionsRow.className = "publish-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "button";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => {
      if (!saving) dialog.close();
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "button settings-done publish-submit-btn";
    saveBtn.innerHTML = `${CHECK_ICON}<span>Save Changes</span>`;
    actionsRow.append(cancelBtn, saveBtn);

    footer.append(err, actionsRow);
    form.append(scroll, footer);

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (saving) return;

      const details = detailsCtrl.getValues();
      if (!details.title) {
        err.textContent = "Post title cannot be empty.";
        err.hidden = false;
        detailsCtrl.titleInput.focus();
        return;
      }

      err.hidden = true;
      saving = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      closeBtn.disabled = true;
      const span = saveBtn.querySelector("span");
      if (span) span.textContent = "Saving…";

      const warn = warningCtrl.getValues();
      void updateArtworkPost(post.id, {
        title: details.title,
        caption: details.caption,
        tags: details.tags,
        allowSave,
        allowCopy,
        allowRemix,
        ageRating: warn.ageRating,
        isGore: warn.isGore,
        hasSpoiler: warn.hasSpoiler,
        spoilerText: warn.spoilerText,
      }).then(
        (updated) => {
          dialog.close();
          showNote("Post updated");
          onSaved(updated);
        },
        (error) => {
          err.textContent =
            error instanceof Error ? error.message : "Could not save changes.";
          err.hidden = false;
          saving = false;
          saveBtn.disabled = false;
          cancelBtn.disabled = false;
          closeBtn.disabled = false;
          if (span) span.textContent = "Save Changes";
        },
      );
    });

    dialog.append(header, form);
    dialog.addEventListener("cancel", (e) => {
      if (saving) e.preventDefault();
    });
    dialog.addEventListener("close", () => dialog.remove());
    dialog.addEventListener("click", (e) => {
      if (!saving && e.target === dialog) dialog.close();
    });
    document.body.append(dialog);
    dialog.showModal();
    detailsCtrl.titleInput.focus();
  });
}
