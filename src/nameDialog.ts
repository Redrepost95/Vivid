import { openModal } from "./modal";

export interface NameDialogOptions {
  title: string;
  label: string;
  initial?: string;
  /** The name used if left blank. Without one, a name is required. */
  fallback?: string;
  onConfirm: (name: string) => void;
}

/** A popup asking for a name, for new folders and renaming. */
export function openNameDialog(options: NameDialogOptions): void {
  const { title, label, initial = "", fallback, onConfirm } = options;
  const content = document.createElement("label");
  content.className = "text-field";

  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 60;
  input.autofocus = true;
  input.autocomplete = "off";
  input.value = initial;
  input.placeholder = fallback ?? "";
  content.append(label, input);

  const confirm = openModal({
    title,
    content,
    onConfirm: () => onConfirm(input.value.trim()),
  });
  input.select();

  // No confirming a blank name unless there is something to fall back on.
  const check = () => {
    confirm.disabled = !fallback && input.value.trim() === "";
  };
  input.addEventListener("input", check);
  check();
}
