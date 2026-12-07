// Spatial Canvas Notes / Comments Overlay:
// Collaborators can drop sticky note pins onto the canvas. Strictly ONLY the note's
// creator can drag/move, edit, or delete that note (others view it read-only).
import { formatRelativeTime } from "./catalogueApi";
import type { CollabNoteData } from "./collabApi";
import { CLOSE_ICON, NOTE_PIN_ICON, PENCIL_ICON, TRASH_ICON } from "./icons";

export interface CollabNotesOptions {
  host: HTMLElement;
  selfUserId: string;
  canvasWidth: number;
  canvasHeight: number;
  toCanvas: (clientX: number, clientY: number) => { x: number; y: number };
  toScreen: (point: { x: number; y: number }) => { x: number; y: number };
  onCreateNote: (x: number, y: number, text: string) => void;
  onMoveNote: (id: string, x: number, y: number) => void;
  onEditNote: (id: string, text: string) => void;
  onDeleteNote: (id: string) => void;
}

export function createCollabNotes(options: CollabNotesOptions) {
  const {
    host,
    selfUserId,
    canvasWidth,
    canvasHeight,
    toCanvas,
    toScreen,
    onCreateNote,
    onMoveNote,
    onEditNote,
    onDeleteNote,
  } = options;

  let notes: CollabNoteData[] = [];
  let visible = true;
  let expandedId: string | null = null;
  let editingId: string | null = null;
  let draftLocation: { x: number; y: number } | null = null;
  let draggingId: string | null = null;

  const layer = document.createElement("div");
  layer.className = "collab-notes-layer";
  host.append(layer);

  // Inline composer popup for dropping a brand-new note where the user clicked
  const draftCard = document.createElement("form");
  draftCard.className = "collab-note-card collab-note-draft";
  draftCard.hidden = true;
  const draftHead = document.createElement("div");
  draftHead.className = "collab-note-head";
  draftHead.innerHTML = `${NOTE_PIN_ICON}<span>New Canvas Note</span>`;
  const draftClose = document.createElement("button");
  draftClose.type = "button";
  draftClose.className = "cat-icon-btn";
  draftClose.innerHTML = CLOSE_ICON;
  draftClose.addEventListener("pointerdown", (e) => e.stopPropagation());
  draftClose.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeDraft();
  });
  draftHead.append(draftClose);

  const draftInput = document.createElement("textarea");
  draftInput.className = "auth-textarea";
  draftInput.rows = 3;
  draftInput.maxLength = 400;
  draftInput.placeholder = "Write a note for your collaborators…";
  draftInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") closeDraft();
  });

  const draftActions = document.createElement("div");
  draftActions.className = "collab-note-actions";
  const draftCancel = document.createElement("button");
  draftCancel.type = "button";
  draftCancel.className = "button";
  draftCancel.textContent = "Cancel";
  draftCancel.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeDraft();
  });
  const draftSave = document.createElement("button");
  draftSave.type = "submit";
  draftSave.className = "button settings-done";
  draftSave.textContent = "Pin Note";
  draftActions.append(draftCancel, draftSave);

  draftCard.append(draftHead, draftInput, draftActions);
  draftCard.addEventListener("pointerdown", (e) => e.stopPropagation());
  draftCard.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = draftInput.value.trim();
    if (!text || !draftLocation) return;
    onCreateNote(draftLocation.x, draftLocation.y, text);
    closeDraft();
  });
  layer.append(draftCard);

  const closeDraft = () => {
    draftLocation = null;
    draftCard.hidden = true;
    draftInput.value = "";
  };

  const clampCanvas = (p: { x: number; y: number }) => ({
    x: Math.max(8, Math.min(canvasWidth - 8, p.x)),
    y: Math.max(8, Math.min(canvasHeight - 8, p.y)),
  });

  const pinNodes = new Map<string, HTMLElement>();

  const renderNoteNode = (note: CollabNoteData, idx: number) => {
    const isCreator = note.authorId === selfUserId;
    const isExpanded = expandedId === note.id;
    const isEditing = editingId === note.id && isCreator;

    let wrap = pinNodes.get(note.id);
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "collab-note-wrap";
      wrap.dataset.id = note.id;
      layer.append(wrap);
      pinNodes.set(note.id, wrap);
    }
    wrap.replaceChildren();
    wrap.classList.toggle("is-expanded", isExpanded);
    wrap.classList.toggle("is-creator", isCreator);
    wrap.style.setProperty("--note-color", note.authorColor);

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.className = "collab-note-pin";
    pinBtn.title = `@${note.authorHandle}: ${note.text}`;
    pinBtn.textContent = String(idx + 1);

    // Drag-to-move is strictly permitted ONLY for the note's creator
    let movedDuringDrag = false;
    pinBtn.addEventListener("pointerdown", (down) => {
      down.stopPropagation();
      if (!isCreator || down.button !== 0) return;
      movedDuringDrag = false;
      const startClientX = down.clientX;
      const startClientY = down.clientY;
      let lastSend = 0;

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== down.pointerId) return;
        if (!movedDuringDrag && Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 5) {
          return;
        }
        movedDuringDrag = true;
        draggingId = note.id;
        const cPt = clampCanvas(toCanvas(ev.clientX, ev.clientY));
        note.x = cPt.x;
        note.y = cPt.y;
        positionPins();
        const now = performance.now();
        if (now - lastSend > 60) {
          lastSend = now;
          onMoveNote(note.id, cPt.x, cPt.y);
        }
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== down.pointerId) return;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (draggingId === note.id) {
          draggingId = null;
          onMoveNote(note.id, note.x, note.y);
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    pinBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (movedDuringDrag) return;
      expandedId = expandedId === note.id ? null : note.id;
      if (expandedId !== note.id) editingId = null;
      rebuild();
    });

    wrap.append(pinBtn);

    if (isExpanded) {
      const card = document.createElement("div");
      card.className = "collab-note-card";
      card.addEventListener("pointerdown", (e) => e.stopPropagation());

      const head = document.createElement("div");
      head.className = "collab-note-head";
      const author = document.createElement("strong");
      author.style.color = note.authorColor;
      author.textContent = `@${note.authorHandle}`;
      const ts = document.createElement("small");
      ts.textContent = formatRelativeTime(note.updatedAt);

      const close = document.createElement("button");
      close.type = "button";
      close.className = "cat-icon-btn";
      close.innerHTML = CLOSE_ICON;
      close.addEventListener("pointerdown", (e) => e.stopPropagation());
      close.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        expandedId = null;
        editingId = null;
        rebuild();
      });

      const headTools = document.createElement("span");
      headTools.className = "collab-note-tools";

      if (isCreator && !isEditing) {
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "cat-icon-btn";
        editBtn.title = "Edit your note";
        editBtn.innerHTML = PENCIL_ICON;
        editBtn.addEventListener("click", () => {
          editingId = note.id;
          rebuild();
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "cat-icon-btn";
        delBtn.title = "Delete your note";
        delBtn.innerHTML = TRASH_ICON;
        delBtn.addEventListener("click", () => {
          onDeleteNote(note.id);
        });
        headTools.append(editBtn, delBtn);
      }
      headTools.append(close);
      head.append(author, ts, headTools);
      card.append(head);

      if (isEditing) {
        const editForm = document.createElement("form");
        editForm.className = "collab-note-edit-form";
        const ta = document.createElement("textarea");
        ta.className = "auth-textarea";
        ta.rows = 3;
        ta.maxLength = 400;
        ta.value = note.text;
        ta.addEventListener("keydown", (e) => e.stopPropagation());
        const row = document.createElement("div");
        row.className = "collab-note-actions";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "button";
        cancel.textContent = "Cancel";
        cancel.addEventListener("click", () => {
          editingId = null;
          rebuild();
        });
        const save = document.createElement("button");
        save.type = "submit";
        save.className = "button settings-done";
        save.textContent = "Save";
        row.append(cancel, save);
        editForm.append(ta, row);
        editForm.addEventListener("submit", (e) => {
          e.preventDefault();
          const nextText = ta.value.trim();
          if (!nextText) return;
          editingId = null;
          onEditNote(note.id, nextText);
          rebuild();
        });
        card.append(editForm);
        requestAnimationFrame(() => ta.focus());
      } else {
        const bodyP = document.createElement("p");
        bodyP.className = "collab-note-body";
        bodyP.textContent = note.text;
        card.append(bodyP);

        const hint = document.createElement("small");
        hint.className = "note";
        hint.textContent = isCreator
          ? "Drag pin to move · Only you can edit or delete"
          : `Pinned by @${note.authorHandle}`;
        card.append(hint);
      }

      wrap.append(card);
    }
  };

  const positionPins = () => {
    const hostW = layer.clientWidth || window.innerWidth;
    const hostH = layer.clientHeight || window.innerHeight;
    for (const note of notes) {
      const wrap = pinNodes.get(note.id);
      if (!wrap) continue;
      const sp = toScreen({ x: note.x, y: note.y });
      wrap.style.left = `${Math.round(sp.x)}px`;
      wrap.style.top = `${Math.round(sp.y)}px`;
      const card = wrap.querySelector<HTMLElement>(".collab-note-card");
      if (card) {
        card.classList.toggle("is-flip-left", sp.x > hostW - 270);
        card.classList.toggle("is-flip-up", sp.y > hostH - 190);
      }
    }
    if (draftLocation && !draftCard.hidden) {
      const sp = toScreen(draftLocation);
      const x = Math.max(8, Math.min(Math.max(8, hostW - 272), Math.round(sp.x)));
      const y = Math.max(8, Math.min(Math.max(8, hostH - 185), Math.round(sp.y)));
      draftCard.style.left = `${x}px`;
      draftCard.style.top = `${y}px`;
    }
  };

  const rebuild = () => {
    const alive = new Set(notes.map((n) => n.id));
    for (const [id, node] of pinNodes) {
      if (!alive.has(id)) {
        node.remove();
        pinNodes.delete(id);
      }
    }
    notes.forEach((n, idx) => renderNoteNode(n, idx));
    positionPins();
  };

  return {
    isVisible: () => visible,
    setVisible: (next: boolean) => {
      visible = next;
      layer.hidden = !visible;
    },
    startPlacingAt: (canvasPoint: { x: number; y: number }) => {
      if (!visible) {
        visible = true;
        layer.hidden = false;
      }
      expandedId = null;
      editingId = null;
      draftLocation = clampCanvas(canvasPoint);
      draftCard.hidden = false;
      positionPins();
      requestAnimationFrame(() => draftInput.focus());
    },
    collapseAll: () => {
      if (expandedId || draftLocation) {
        expandedId = null;
        editingId = null;
        closeDraft();
        rebuild();
      }
    },
    setNotes: (list: CollabNoteData[]) => {
      notes = list;
      rebuild();
    },
    upsertNote: (note: CollabNoteData) => {
      const i = notes.findIndex((n) => n.id === note.id);
      if (i >= 0) notes[i] = note;
      else notes.push(note);
      rebuild();
    },
    moveNoteLocal: (id: string, x: number, y: number, updatedAt: number) => {
      const target = notes.find((n) => n.id === id);
      if (!target || draggingId === id) return;
      target.x = x;
      target.y = y;
      target.updatedAt = updatedAt;
      positionPins();
    },
    updateNoteLocal: (id: string, text: string, updatedAt: number) => {
      const target = notes.find((n) => n.id === id);
      if (!target) return;
      target.text = text;
      target.updatedAt = updatedAt;
      rebuild();
    },
    removeNoteLocal: (id: string) => {
      notes = notes.filter((n) => n.id !== id);
      if (expandedId === id) expandedId = null;
      if (editingId === id) editingId = null;
      rebuild();
    },
    syncLayout: positionPins,
    dispose: () => {
      layer.remove();
    },
  };
}
