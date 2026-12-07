// Flat studio Account modals: Log In, Create Account, Edit Profile, and phone/PC avatar import.
import {
  createAvatar,
  currentAccount,
  logInAccount,
  signUpAccount,
  updateAccountProfile,
  type PublicUser,
} from "./catalogueApi";
import { isDrawing, loadItems, type Drawing } from "./drawings";
import { CLOSE_ICON, UPLOAD_ICON, USER_ICON } from "./icons";
import { showNote } from "./imageExport";

const COLOR_SWATCHES = ["#2f8cf0", "#06b6d4", "#8b5cf6", "#10b981", "#f43f5e", "#f59e0b"];
const BANNER_SWATCHES = ["#1f2937", "#18181b", "#1e1b4b", "#3b0764", "#064e3b", "#451a03"];
const AVATAR_PX = 512;

export interface AuthModalOptions {
  initialMode?: "login" | "signup";
  reason?: string;
  onSuccess?: (user: PublicUser) => void;
}

/**
 * Opens the native photo/file picker safely across iOS Safari, Android, and desktop browsers.
 * Attaching to document.body prevents mobile Safari from dropping the change event.
 */
function pickAvatarImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none";
    let settled = false;
    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => finish(null));
    document.body.append(input);
    input.click();
  });
}

async function decodeImageSource(source: File | string): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (source instanceof File && typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement for formats createImageBitmap doesn't accept directly.
    }
  }
  const objectUrl = source instanceof File ? URL.createObjectURL(source) : null;
  const img = new Image();
  img.src = objectUrl ?? (source as string);
  try {
    await img.decode();
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      },
    };
  } catch (err) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Center-crops and scales any phone camera photo, HEIC/PNG/JPEG/WebP, or Vivid artwork
 * to a crisp 512x512 square avatar File ready for fast upload on mobile or desktop.
 */
async function prepareAvatarFile(source: File | string): Promise<File> {
  const decoded = await decodeImageSource(source);
  try {
    const side = Math.min(decoded.width, decoded.height);
    if (!side || side <= 0) throw new Error("Unreadable image");
    const sx = Math.floor((decoded.width - side) / 2);
    const sy = Math.floor((decoded.height - side) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_PX;
    canvas.height = AVATAR_PX;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(decoded.source, sx, sy, side, side, 0, 0, AVATAR_PX, AVATAR_PX);

    const webp = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/webp", 0.9),
    );
    if (webp && webp.type === "image/webp") {
      return new File([webp], "avatar.webp", { type: "image/webp" });
    }
    const png = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    if (!png) throw new Error("Could not process avatar image");
    return new File([png], "avatar.png", { type: "image/png" });
  } finally {
    decoded.cleanup();
  }
}

interface AvatarPickerWidget {
  element: HTMLElement;
  getFile: () => File | null;
  isRemoved: () => boolean;
  setDisplayName: (name: string) => void;
  setColor: (hex: string) => void;
  cleanup: () => void;
}

function createAvatarPickerWidget(options: {
  initialName: string;
  initialColor: string;
  initialUrl: string | null;
  allowRemove: boolean;
  onError: (msg: string | null) => void;
}): AvatarPickerWidget {
  let displayName = options.initialName;
  let avatarColor = options.initialColor;
  let avatarFile: File | null = null;
  let previewObjectUrl: string | null = null;
  let removed = false;
  let processing = false;

  const wrap = document.createElement("div");
  wrap.className = "auth-avatar-block";

  const row = document.createElement("div");
  row.className = "auth-avatar-edit";

  const dropSlot = document.createElement("button");
  dropSlot.type = "button";
  dropSlot.className = "auth-avatar-drop";
  dropSlot.title = "Import profile picture (click or drop image)";
  dropSlot.setAttribute("aria-label", "Import profile picture");

  const actions = document.createElement("div");
  actions.className = "auth-photo-actions";

  const uploadBtn = document.createElement("button");
  uploadBtn.type = "button";
  uploadBtn.className = "button auth-upload-btn";
  uploadBtn.innerHTML = `${UPLOAD_ICON}<span>Import Image</span>`;

  const drawings = loadItems().filter(isDrawing);
  const fromArtSelect = document.createElement("select");
  fromArtSelect.className = "setting-select auth-art-pick";
  fromArtSelect.setAttribute("aria-label", "Use artwork from Dashboard");
  const placeholderOpt = document.createElement("option");
  placeholderOpt.value = "";
  placeholderOpt.textContent = "Or pick from Dashboard…";
  fromArtSelect.append(placeholderOpt);
  for (const d of drawings.slice(0, 30)) {
    const opt = document.createElement("option");
    opt.value = d.id;
    opt.textContent = d.name;
    fromArtSelect.append(opt);
  }

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "button";
  clearBtn.textContent = "Use Color";

  const hintText = document.createElement("p");
  hintText.className = "note";
  hintText.textContent = "Auto-crops to square (512×512). Supports phone photos & PC images.";

  const revokePreview = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
  };

  const renderPreview = () => {
    dropSlot.replaceChildren();
    const url = previewObjectUrl ?? (removed ? null : options.initialUrl);
    dropSlot.append(createAvatar({ displayName: displayName || "?", avatarColor, avatarUrl: url }, "is-lg"));
    const overlay = document.createElement("span");
    overlay.className = "auth-avatar-badge";
    overlay.innerHTML = UPLOAD_ICON;
    dropSlot.append(overlay);
    clearBtn.hidden = !options.allowRemove && !avatarFile;
  };

  const ingestSource = async (src: File | string) => {
    if (processing) return;
    processing = true;
    options.onError(null);
    uploadBtn.disabled = true;
    uploadBtn.querySelector("span")!.textContent = "Processing…";
    try {
      const prepared = await prepareAvatarFile(src);
      revokePreview();
      avatarFile = prepared;
      previewObjectUrl = URL.createObjectURL(prepared);
      removed = false;
      renderPreview();
    } catch {
      options.onError("Could not read that image. Try a PNG, JPEG, WebP, or camera photo.");
    } finally {
      processing = false;
      uploadBtn.disabled = false;
      uploadBtn.querySelector("span")!.textContent = "Import Image";
    }
  };

  const openFilePicker = () => {
    void pickAvatarImageFile().then((file) => {
      if (file) void ingestSource(file);
    });
  };

  dropSlot.addEventListener("click", openFilePicker);
  uploadBtn.addEventListener("click", openFilePicker);

  // Desktop drag-and-drop support directly onto avatar preview
  dropSlot.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropSlot.classList.add("is-dragover");
  });
  dropSlot.addEventListener("dragleave", () => dropSlot.classList.remove("is-dragover"));
  dropSlot.addEventListener("drop", (e) => {
    e.preventDefault();
    dropSlot.classList.remove("is-dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith("image/")) void ingestSource(file);
  });

  fromArtSelect.addEventListener("change", () => {
    const chosen: Drawing | undefined = drawings.find((d) => d.id === fromArtSelect.value);
    fromArtSelect.value = "";
    if (chosen) void ingestSource(chosen.image);
  });

  clearBtn.addEventListener("click", () => {
    revokePreview();
    avatarFile = null;
    removed = true;
    renderPreview();
  });

  const btnPair = document.createElement("div");
  btnPair.className = "auth-photo-row";
  btnPair.append(uploadBtn, clearBtn);
  actions.append(btnPair);
  if (drawings.length > 0) actions.append(fromArtSelect);

  row.append(dropSlot, actions);
  wrap.append(row, hintText);
  renderPreview();

  return {
    element: wrap,
    getFile: () => avatarFile,
    isRemoved: () => removed,
    setDisplayName: (name) => {
      displayName = name;
      renderPreview();
    },
    setColor: (hex) => {
      avatarColor = hex;
      renderPreview();
    },
    cleanup: revokePreview,
  };
}

export function requireAccount(reason: string, action: (user: PublicUser) => void): void {
  const me = currentAccount();
  if (me) {
    action(me);
    return;
  }
  openAuthModal({ reason, onSuccess: action });
}

export function openAuthModal({
  initialMode = "login",
  reason,
  onSuccess,
}: AuthModalOptions = {}): void {
  let mode: "login" | "signup" = initialMode;
  let avatarColor = COLOR_SWATCHES[0];
  let activeAvatarPicker: AvatarPickerWidget | null = null;

  const dialog = document.createElement("dialog");
  dialog.className = "modal modal-auth";
  dialog.setAttribute("aria-label", "Vivid Account");

  const header = document.createElement("header");
  header.className = "settings-header";
  const titleWrap = document.createElement("div");
  titleWrap.className = "settings-title-wrap";
  titleWrap.innerHTML = USER_ICON;
  const heading = document.createElement("h2");
  heading.className = "modal-title";
  heading.textContent = "Account";
  titleWrap.append(heading);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-button settings-close";
  closeBtn.title = "Close";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.innerHTML = CLOSE_ICON;
  closeBtn.addEventListener("click", () => dialog.close());
  header.append(titleWrap, closeBtn);

  const body = document.createElement("div");
  body.className = "auth-body";

  const renderForm = () => {
    activeAvatarPicker?.cleanup();
    activeAvatarPicker = null;
    body.replaceChildren();

    if (reason) {
      const prompt = document.createElement("p");
      prompt.className = "auth-reason";
      prompt.textContent = reason;
      body.append(prompt);
    }

    const tabs = document.createElement("div");
    tabs.className = "segmented auth-tabs";
    for (const [id, label] of [
      ["login", "Log In"],
      ["signup", "Create Account"],
    ] as const) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.setAttribute("aria-pressed", String(mode === id));
      btn.addEventListener("click", () => {
        mode = id;
        renderForm();
      });
      tabs.append(btn);
    }
    body.append(tabs);

    const form = document.createElement("form");
    form.className = "auth-form";

    const err = document.createElement("p");
    err.className = "auth-error";
    err.hidden = true;
    const setErr = (msg: string | null) => {
      err.textContent = msg ?? "";
      err.hidden = !msg;
    };

    const field = (label: string, input: HTMLInputElement | HTMLTextAreaElement) => {
      const wrap = document.createElement("label");
      wrap.className = "text-field";
      wrap.append(label, input);
      return wrap;
    };

    const handleInput = document.createElement("input");
    handleInput.type = "text";
    handleInput.placeholder = "artist_name";
    handleInput.maxLength = 24;
    handleInput.autocomplete = "username";
    handleInput.required = true;

    const passwordInput = document.createElement("input");
    passwordInput.type = "password";
    passwordInput.placeholder = mode === "signup" ? "At least 6 characters" : "Password";
    passwordInput.minLength = 6;
    passwordInput.maxLength = 128;
    passwordInput.autocomplete = mode === "signup" ? "new-password" : "current-password";
    passwordInput.required = true;

    let displayInput: HTMLInputElement | null = null;
    let bioInput: HTMLTextAreaElement | null = null;

    if (mode === "signup") {
      const picker = createAvatarPickerWidget({
        initialName: "New",
        initialColor: avatarColor,
        initialUrl: null,
        allowRemove: false,
        onError: setErr,
      });
      activeAvatarPicker = picker;

      displayInput = document.createElement("input");
      displayInput.type = "text";
      displayInput.placeholder = "Your display name";
      displayInput.maxLength = 40;
      displayInput.required = true;
      displayInput.addEventListener("input", () =>
        picker.setDisplayName(displayInput!.value || "New"),
      );

      bioInput = document.createElement("textarea");
      bioInput.className = "auth-textarea";
      bioInput.rows = 2;
      bioInput.maxLength = 180;
      bioInput.placeholder = "Short bio (optional)";

      const swatchRow = document.createElement("div");
      swatchRow.className = "auth-swatch-block";
      const swLabel = document.createElement("span");
      swLabel.className = "note";
      swLabel.textContent = "Avatar color";
      const swatches = document.createElement("div");
      swatches.className = "setting-colors";
      const swBtns = COLOR_SWATCHES.map((hex) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "setting-swatch";
        b.style.background = hex;
        b.setAttribute("aria-pressed", String(hex === avatarColor));
        b.addEventListener("click", () => {
          avatarColor = hex;
          picker.setColor(hex);
          for (const item of swBtns) {
            item.b.setAttribute("aria-pressed", String(item.hex === hex));
          }
        });
        swatches.append(b);
        return { hex, b };
      });
      swatchRow.append(swLabel, swatches);

      form.append(
        picker.element,
        field("Display name", displayInput),
        field("Handle (@name)", handleInput),
        field("Password", passwordInput),
        field("Bio", bioInput),
        swatchRow,
      );
    } else {
      form.append(field("Handle (@name)", handleInput), field("Password", passwordInput));
    }

    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "button settings-done auth-submit";
    submit.textContent = mode === "signup" ? "Create Account" : "Log In";

    form.append(err, submit);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      setErr(null);
      submit.disabled = true;
      submit.textContent = mode === "signup" ? "Creating…" : "Signing in…";

      void (async () => {
        try {
          let user: PublicUser;
          if (mode === "signup") {
            user = await signUpAccount({
              handle: handleInput.value,
              displayName: displayInput!.value,
              password: passwordInput.value,
              bio: bioInput?.value ?? "",
              avatarColor,
            });
            const pickedFile = activeAvatarPicker?.getFile();
            if (pickedFile) {
              submit.textContent = "Uploading avatar…";
              user = await updateAccountProfile({ avatarFile: pickedFile });
            }
          } else {
            user = await logInAccount(handleInput.value, passwordInput.value);
          }
          dialog.close();
          showNote(`Signed in as @${user.handle}`);
          onSuccess?.(user);
        } catch (error) {
          setErr(error instanceof Error ? error.message : "Could not sign in.");
          submit.disabled = false;
          submit.textContent = mode === "signup" ? "Create Account" : "Log In";
        }
      })();
    });

    body.append(form);
    window.requestAnimationFrame(() => (displayInput ?? handleInput).focus());
  };

  dialog.append(header, body);
  dialog.addEventListener("close", () => {
    activeAvatarPicker?.cleanup();
    dialog.remove();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });

  document.body.append(dialog);
  renderForm();
  dialog.showModal();
}

export function openEditProfileModal(onSaved?: (user: PublicUser) => void): void {
  const me = currentAccount();
  if (!me) return openAuthModal();

  let avatarColor = me.avatarColor;
  let bannerColor = me.bannerColor;

  const dialog = document.createElement("dialog");
  dialog.className = "modal modal-auth";
  dialog.setAttribute("aria-label", "Edit Profile");

  const header = document.createElement("header");
  header.className = "settings-header";
  const titleWrap = document.createElement("div");
  titleWrap.className = "settings-title-wrap";
  titleWrap.innerHTML = USER_ICON;
  const heading = document.createElement("h2");
  heading.className = "modal-title";
  heading.textContent = "Edit Profile";
  titleWrap.append(heading);
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-button settings-close";
  closeBtn.innerHTML = CLOSE_ICON;
  closeBtn.addEventListener("click", () => dialog.close());
  header.append(titleWrap, closeBtn);

  const form = document.createElement("form");
  form.className = "auth-body auth-form";

  const err = document.createElement("p");
  err.className = "auth-error";
  err.hidden = true;
  const setErr = (msg: string | null) => {
    err.textContent = msg ?? "";
    err.hidden = !msg;
  };

  const picker = createAvatarPickerWidget({
    initialName: me.displayName,
    initialColor: avatarColor,
    initialUrl: me.avatarUrl,
    allowRemove: Boolean(me.avatarUrl),
    onError: setErr,
  });

  const dnField = document.createElement("label");
  dnField.className = "text-field";
  const dnInput = document.createElement("input");
  dnInput.type = "text";
  dnInput.maxLength = 40;
  dnInput.required = true;
  dnInput.value = me.displayName;
  dnInput.addEventListener("input", () => picker.setDisplayName(dnInput.value || me.displayName));
  dnField.append("Display name", dnInput);

  const bioField = document.createElement("label");
  bioField.className = "text-field";
  const bioInput = document.createElement("textarea");
  bioInput.className = "auth-textarea";
  bioInput.rows = 3;
  bioInput.maxLength = 180;
  bioInput.value = me.bio;
  bioField.append("Bio", bioInput);

  const mkSwatches = (
    label: string,
    palette: string[],
    current: string,
    onPick: (hex: string) => void,
  ) => {
    const wrap = document.createElement("div");
    wrap.className = "auth-swatch-block";
    const span = document.createElement("span");
    span.className = "note";
    span.textContent = label;
    const row = document.createElement("div");
    row.className = "setting-colors";
    const items = palette.map((hex) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "setting-swatch";
      b.style.background = hex;
      b.setAttribute("aria-pressed", String(hex.toLowerCase() === current.toLowerCase()));
      b.addEventListener("click", () => {
        for (const it of items) it.b.setAttribute("aria-pressed", String(it.hex === hex));
        onPick(hex);
      });
      row.append(b);
      return { hex, b };
    });
    wrap.append(span, row);
    return wrap;
  };

  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "button settings-done auth-submit";
  saveBtn.textContent = "Save Profile";

  form.append(
    picker.element,
    dnField,
    bioField,
    mkSwatches("Avatar color", COLOR_SWATCHES, avatarColor, (hex) => {
      avatarColor = hex;
      picker.setColor(hex);
    }),
    mkSwatches("Banner color", BANNER_SWATCHES, bannerColor, (hex) => {
      bannerColor = hex;
    }),
    err,
    saveBtn,
  );

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    setErr(null);
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving…";
    updateAccountProfile({
      displayName: dnInput.value,
      bio: bioInput.value,
      avatarColor,
      bannerColor,
      avatarFile: picker.getFile(),
      removeAvatar: picker.isRemoved(),
    }).then(
      (user) => {
        dialog.close();
        showNote("Profile updated");
        onSaved?.(user);
      },
      (error) => {
        setErr(error instanceof Error ? error.message : "Could not save profile.");
        saveBtn.disabled = false;
        saveBtn.textContent = "Save Profile";
      },
    );
  });

  dialog.append(header, form);
  dialog.addEventListener("close", () => {
    picker.cleanup();
    dialog.remove();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
}
