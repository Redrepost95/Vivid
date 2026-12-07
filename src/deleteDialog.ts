import { isDrawing, isFolder, type Item } from "./drawings";
import { openModal } from "./modal";

const NOTE =
  "This can't be undone in Vivid. If you've chosen a save folder, deleted drawings are moved to _Deleted inside it.";

/** Asks before deleting everything ticked. `inside` counts the drawings in its folders. */
export function openDeleteManyDialog(
  items: Item[],
  inside: number,
  onConfirm: (withContents: boolean) => void,
): void {
  const content = document.createElement("div");
  content.className = "text-field";

  const folders = items.filter(isFolder).length;
  const drawings = items.length - folders;
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const question = document.createElement("p");
  question.textContent = `Delete ${[
    drawings && count(drawings, "drawing"),
    folders && count(folders, "folder"),
  ]
    .filter(Boolean)
    .join(" and ")}?`;
  content.append(question);

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  if (inside > 0) {
    const option = document.createElement("label");
    option.className = "checkbox-field";
    const what = inside === 1 ? "the drawing" : `the ${inside} drawings`;
    option.append(checkbox, `Also delete ${what} inside the folders (otherwise moved to the dashboard)`);
    content.append(option);
  }

  const note = document.createElement("p");
  note.className = "note";
  note.textContent = NOTE;
  content.append(note);

  openModal({
    title: "Delete",
    content,
    confirmLabel: "Delete",
    focusCancel: true,
    onConfirm: () => onConfirm(checkbox.checked),
  });
}

/** Asks before deleting. For a folder, its drawings are kept unless the box is ticked. */
export function openDeleteDialog(
  item: Item,
  contentsCount: number,
  onConfirm: (withContents: boolean) => void,
): void {
  const content = document.createElement("div");
  content.className = "text-field";

  const question = document.createElement("p");
  const leaveOnly = isDrawing(item) && item.collab && item.collab.role !== "owner";
  const ownerCollab = isDrawing(item) && item.collab?.role === "owner";
  question.textContent = leaveOnly
    ? `Leave Collab "${item.name}"?`
    : `Delete ${isFolder(item) ? "the folder" : "the drawing"} "${item.name}"?`;
  content.append(question);

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  if (isFolder(item) && contentsCount > 0) {
    const option = document.createElement("label");
    option.className = "checkbox-field";
    const what = contentsCount === 1 ? "the drawing" : `the ${contentsCount} drawings`;
    option.append(checkbox, `Also delete ${what} inside (otherwise moved to the dashboard)`);
    content.append(option);
  }

  const note = document.createElement("p");
  note.className = "note";
  note.textContent = leaveOnly
    ? "This removes the Collab artwork from your Dashboard and leaves the session. The owner's copy stays intact."
    : ownerCollab
      ? "You are the Collab owner: deleting this artwork permanently closes the Collab room for all collaborators."
      : "This can't be undone in Vivid. If you've chosen a save folder, deleted drawings are moved to _Deleted inside it.";
  content.append(note);

  openModal({
    title: leaveOnly ? "Leave Collab" : "Delete",
    content,
    confirmLabel: leaveOnly ? "Leave Collab" : "Delete",
    focusCancel: true,
    onConfirm: () => onConfirm(checkbox.checked),
  });
}
