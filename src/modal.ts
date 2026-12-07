export interface ModalOptions {
  title: string;
  content: HTMLElement;
  onConfirm: () => void;
  confirmLabel?: string;
  /** For destructive popups, so that pressing Enter straight away cancels. */
  focusCancel?: boolean;
  /** For popups that only show something. */
  hideCancel?: boolean;
  wide?: boolean;
}

/**
 * Shows a popup over a darkened, non-interactive screen.
 * It closes on Confirm, Cancel or Escape. Returns the Confirm button so it can be disabled.
 */
export function openModal({
  title,
  content,
  onConfirm,
  confirmLabel = "Confirm",
  focusCancel = false,
  hideCancel = false,
  wide = false,
}: ModalOptions): HTMLButtonElement {
  const dialog = document.createElement("dialog");
  dialog.className = wide ? "modal modal-wide" : "modal";
  dialog.setAttribute("aria-label", title);

  const form = document.createElement("form");
  form.noValidate = true;

  const heading = document.createElement("h2");
  heading.className = "modal-title";
  heading.textContent = title;

  const footer = document.createElement("footer");
  footer.className = "modal-footer";
  const confirm = document.createElement("button");
  confirm.type = "submit";
  confirm.className = "button";
  confirm.textContent = confirmLabel;
  const target = !focusCancel ? content.querySelector<HTMLElement>("[autofocus]") : null;
  if (target) target.removeAttribute("autofocus");
  confirm.autofocus = !focusCancel && !target;
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "button";
  cancel.textContent = "Cancel";
  cancel.autofocus = focusCancel;
  footer.append(confirm);
  if (!hideCancel) footer.append(cancel);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    dialog.close();
    onConfirm();
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());

  form.append(heading, content, footer);
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  if (target) window.requestAnimationFrame(() => dialog.open && target.focus());
  return confirm;
}
