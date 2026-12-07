// Collab Mode Popup (16-char code display, Collaborators list / Remove, Auto Colors)
// and Join Collab by Code Modal.
import { requireAccount } from "./authModal";
import { createAvatar } from "./catalogueApi";
import {
  deleteCollabRoom,
  enableCollabForDrawing,
  fetchCollabRoomDetails,
  formatCollabCodeInput,
  joinCollabWithCode,
  leaveCollabRoom,
  regenerateCollabCode,
  removeCollabMember,
  updateCollabSettings,
  type ActiveEditor,
  type CollabMember,
  type CollabRoomInfo,
} from "./collabApi";
import { deleteItem, setDrawingCollab, type Drawing } from "./drawings";
import { CLOSE_ICON, COLLAB_ICON, COPY_ICON, TRASH_ICON } from "./icons";
import { showNote } from "./imageExport";
import { openModal } from "./modal";

export interface CollabModalOptions {
  drawing: Drawing;
  onUpdated?: () => void;
  onRemovedLocal?: (drawingId: string) => void;
}

/**
 * Opens the Collab Mode & Settings modal for a drawing or animation.
 * Enables Collab Mode automatically if not yet active, shows the 16-char dashed code
 * (`XXXX-XXXX-XXXX-XXXX`), active collaborators, remove controls, and Leave/Delete.
 */
export function openCollabModal({
  drawing,
  onUpdated,
  onRemovedLocal,
}: CollabModalOptions): void {
  requireAccount("Sign in to manage Collab mode.", () => {
    const dialog = document.createElement("dialog");
    dialog.className = "modal modal-collab";
    dialog.setAttribute("aria-label", `Collab Mode — ${drawing.name}`);

    const header = document.createElement("header");
    header.className = "settings-header";
    const titleWrap = document.createElement("div");
    titleWrap.className = "settings-title-wrap";
    titleWrap.innerHTML = COLLAB_ICON;
    const heading = document.createElement("h2");
    heading.className = "modal-title";
    heading.textContent = "Collab Mode";
    titleWrap.append(heading);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-button settings-close";
    closeBtn.title = "Close";
    closeBtn.innerHTML = CLOSE_ICON;
    closeBtn.addEventListener("click", () => dialog.close());
    header.append(titleWrap, closeBtn);

    const body = document.createElement("div");
    body.className = "collab-modal-body";
    body.innerHTML = `<p class="cat-empty">Preparing Collab room…</p>`;

    dialog.append(header, body);
    dialog.addEventListener("close", () => dialog.remove());
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
    document.body.append(dialog);
    dialog.showModal();

    let room: CollabRoomInfo | null = null;
    let members: CollabMember[] = [];
    let activeEditors: ActiveEditor[] = [];

    const renderRoomUI = () => {
      if (!room) return;
      const currentRoom = room;
      const isOwner = Boolean(currentRoom.isOwner || currentRoom.role === "owner");
      const activeIds = new Set(activeEditors.map((a) => a.userId));
      body.replaceChildren();

      // ---- 1. Artwork Banner + 16-Char Dashed Code Card ----
      const codeCard = document.createElement("section");
      codeCard.className = "collab-code-card";

      const codeHead = document.createElement("div");
      codeHead.className = "collab-card-head";
      const label = document.createElement("span");
      label.className = "publish-section-head";
      label.textContent = "Collab Code (16-Char Invite)";
      const badge = document.createElement("span");
      badge.className = "collab-role-pill";
      badge.textContent = isOwner ? "OWNER" : `BY @${currentRoom.ownerHandle}`;
      codeHead.append(label, badge);

      const codeBox = document.createElement("div");
      codeBox.className = "collab-code-box";
      const codeValue = document.createElement("code");
      codeValue.className = "collab-code-text";
      codeValue.textContent = currentRoom.code;

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "button settings-done collab-btn-icon";
      copyBtn.innerHTML = `${COPY_ICON}<span>Copy Code</span>`;
      copyBtn.addEventListener("click", () => {
        void navigator.clipboard.writeText(currentRoom.code).then(
          () => showNote("Collab code copied!"),
          () => showNote(currentRoom.code),
        );
      });
      codeBox.append(codeValue, copyBtn);

      const codeFoot = document.createElement("div");
      codeFoot.className = "collab-code-foot";
      const hint = document.createElement("small");
      hint.className = "note";
      hint.textContent =
        "Share this code so signed-in artists can add this artwork to their Dashboard and draw live with you.";
      codeFoot.append(hint);

      if (isOwner) {
        const regenBtn = document.createElement("button");
        regenBtn.type = "button";
        regenBtn.className = "publish-head-action";
        regenBtn.textContent = "New Code";
        regenBtn.addEventListener("click", () => {
          regenBtn.disabled = true;
          void regenerateCollabCode(currentRoom.id).then(
            (nextCode) => {
              currentRoom.code = nextCode;
              showNote("Generated new Collab code");
              renderRoomUI();
            },
            (e) => {
              regenBtn.disabled = false;
              showNote(e instanceof Error ? e.message : "Could not regenerate code");
            },
          );
        });
        codeFoot.append(regenBtn);
      }

      codeCard.append(codeHead, codeBox, codeFoot);

      if (isOwner) {
        const toggleLabel = document.createElement("label");
        toggleLabel.className = "collab-code-toggle";
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.checked = currentRoom.codeEnabled;
        chk.addEventListener("change", () => {
          const next = chk.checked;
          void updateCollabSettings(currentRoom.id, { codeEnabled: next }).then(
            () => {
              currentRoom.codeEnabled = next;
              showNote(next ? "Anyone with code can join" : "Code joining paused (new joins disabled)");
            },
            () => {
              chk.checked = !next;
              showNote("Could not update Collab setting");
            },
          );
        });
        toggleLabel.append(chk, "Allow anyone with this code to join");
        codeCard.append(toggleLabel);
      }

      body.append(codeCard);

      // ---- 2. Collaborators List (Auto-Assigned Colors, Live Status, Remove) ----
      const membersCard = document.createElement("section");
      membersCard.className = "collab-section-card";
      const mHead = document.createElement("div");
      mHead.className = "collab-card-head";
      const mTitle = document.createElement("span");
      mTitle.className = "publish-section-head";
      mTitle.textContent = `Collaborators (${members.length})`;
      const autoNote = document.createElement("small");
      autoNote.className = "note";
      autoNote.textContent = "Colors are auto-assigned";
      mHead.append(mTitle, autoNote);

      const mList = document.createElement("div");
      mList.className = "collab-members-list";
      for (const m of members) {
        const row = document.createElement("div");
        row.className = "collab-member-row";

        const colorDot = document.createElement("span");
        colorDot.className = "collab-color-dot";
        colorDot.style.backgroundColor = m.cursorColor;
        colorDot.title = `Assigned cursor & selection color`;

        const av = createAvatar(m, "is-sm");
        av.style.outline = `1.5px solid ${m.cursorColor}`;

        const info = document.createElement("div");
        info.className = "collab-member-info";
        const nameRow = document.createElement("strong");
        nameRow.textContent = m.displayName;
        const subRow = document.createElement("small");
        subRow.textContent = `@${m.handle}${m.role === "owner" ? " · Owner" : ""}`;
        info.append(nameRow, subRow);

        const right = document.createElement("div");
        right.className = "collab-member-right";
        if (activeIds.has(m.userId)) {
          const live = document.createElement("span");
          live.className = "collab-live-pill";
          live.textContent = "EDITING";
          right.append(live);
        }
        if (isOwner && m.role !== "owner") {
          const rmBtn = document.createElement("button");
          rmBtn.type = "button";
          rmBtn.className = "button collab-remove-btn";
          rmBtn.title = `Remove @${m.handle}`;
          rmBtn.textContent = "Remove";
          rmBtn.addEventListener("click", () => {
            rmBtn.disabled = true;
            void removeCollabMember(currentRoom.id, m.userId).then(
              (updated) => {
                members = updated;
                activeEditors = activeEditors.filter((a) => a.userId !== m.userId);
                showNote(`Removed @${m.handle}`);
                renderRoomUI();
                onUpdated?.();
              },
              (e) => {
                rmBtn.disabled = false;
                showNote(e instanceof Error ? e.message : "Could not remove member");
              },
            );
          });
          right.append(rmBtn);
        }

        row.append(colorDot, av, info, right);
        mList.append(row);
      }
      membersCard.append(mHead, mList);
      body.append(membersCard);

      // ---- 4. Footer Actions ----
      const foot = document.createElement("div");
      foot.className = "collab-modal-foot";

      if (!isOwner) {
        const leaveBtn = document.createElement("button");
        leaveBtn.type = "button";
        leaveBtn.className = "button collab-danger-btn";
        leaveBtn.textContent = "Leave Collab";
        leaveBtn.addEventListener("click", () => {
          void leaveCollabRoom(currentRoom.id).then(
            () => {
              deleteItem(drawing.id, false);
              dialog.close();
              showNote("Left Collab artwork");
              onRemovedLocal?.(drawing.id);
              onUpdated?.();
            },
            (e) => showNote(e instanceof Error ? e.message : "Could not leave"),
          );
        });
        foot.append(leaveBtn);
      } else {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "button collab-danger-btn";
        delBtn.innerHTML = `${TRASH_ICON}<span>Delete Collab Artwork</span>`;
        delBtn.addEventListener("click", () => {
          const msg = document.createElement("p");
          msg.className = "note";
          msg.textContent = `Permanently delete "${drawing.name}" for you and all collaborators?`;
          openModal({
            title: "Delete Collab artwork?",
            content: msg,
            confirmLabel: "Delete for Everyone",
            focusCancel: true,
            onConfirm: () => {
              void deleteCollabRoom(currentRoom.id).then(
                () => {
                  deleteItem(drawing.id, false);
                  dialog.close();
                  showNote("Deleted Collab artwork");
                  onRemovedLocal?.(drawing.id);
                  onUpdated?.();
                },
                (e) => showNote(e instanceof Error ? e.message : "Could not delete artwork"),
              );
            },
          });
        });
        foot.append(delBtn);
      }

      const rightBtns = document.createElement("div");
      rightBtns.className = "collab-foot-right";
      const doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "button settings-done";
      doneBtn.textContent = "Done";
      doneBtn.addEventListener("click", () => dialog.close());
      rightBtns.append(doneBtn);
      foot.append(rightBtns);
      body.append(foot);
    };

    void (async () => {
      try {
        if (!drawing.collab?.roomId) {
          const created = await enableCollabForDrawing(drawing);
          room = { ...created.room, isOwner: true, role: "owner" };
          members = created.members;
          activeEditors = [];
          onUpdated?.();
        } else {
          const details = await fetchCollabRoomDetails(drawing.collab.roomId);
          room = details.room;
          members = details.members;
          activeEditors = details.activeEditors;
        }
        if (dialog.isConnected) renderRoomUI();
      } catch (error) {
        if (!dialog.isConnected) return;
        const msg = error instanceof Error ? error.message : "Could not open Collab mode.";
        // If room was deleted by owner cleanly clear dead local link if non-owner
        if (msg.includes("not found") && drawing.collab?.role !== "owner") {
          void setDrawingCollab(drawing.id, undefined);
        }
        body.replaceChildren();
        const err = document.createElement("p");
        err.className = "auth-error";
        err.textContent = msg;
        body.append(err);
      }
    })();
  });
}

/** Modal to input a 16-character XXXX-XXXX-XXXX-XXXX code and join a Collab artwork onto your own Dashboard. */
export function openJoinCollabModal(onJoined: (drawingId: string, alreadyJoined: boolean) => void): void {
  requireAccount("Sign in to join a Collab artwork.", () => {
    let busy = false;
    const dialog = document.createElement("dialog");
    dialog.className = "modal modal-join-collab";
    dialog.setAttribute("aria-label", "Join Collab Artwork");

    const header = document.createElement("header");
    header.className = "settings-header";
    const titleWrap = document.createElement("div");
    titleWrap.className = "settings-title-wrap";
    titleWrap.innerHTML = COLLAB_ICON;
    const heading = document.createElement("h2");
    heading.className = "modal-title";
    heading.textContent = "Join Collab Project";
    titleWrap.append(heading);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-button settings-close";
    closeBtn.innerHTML = CLOSE_ICON;
    closeBtn.addEventListener("click", () => {
      if (!busy) dialog.close();
    });
    header.append(titleWrap, closeBtn);

    const form = document.createElement("form");
    form.className = "collab-join-body";

    const desc = document.createElement("p");
    desc.className = "note";
    desc.textContent =
      "Enter the 16-character Collab code shared with you. It will add the shared artwork directly to your Dashboard, where you can place it anywhere.";

    const field = document.createElement("label");
    field.className = "publish-field";
    const lbl = document.createElement("span");
    lbl.className = "publish-field-label";
    lbl.textContent = "Collab Code";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "collab-code-input";
    input.placeholder = "XXXX-XXXX-XXXX-XXXX";
    input.maxLength = 19;
    input.required = true;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.addEventListener("input", () => {
      const sel = input.selectionStart ?? input.value.length;
      const before = input.value;
      const formatted = formatCollabCodeInput(before);
      input.value = formatted;
      if (formatted.length >= before.length && sel === before.length) {
        input.setSelectionRange(formatted.length, formatted.length);
      }
    });
    field.append(lbl, input);

    const err = document.createElement("p");
    err.className = "auth-error";
    err.hidden = true;

    const actions = document.createElement("div");
    actions.className = "publish-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "button";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => {
      if (!busy) dialog.close();
    });
    const joinBtn = document.createElement("button");
    joinBtn.type = "submit";
    joinBtn.className = "button settings-done";
    joinBtn.textContent = "Join Project";
    actions.append(cancelBtn, joinBtn);

    form.append(desc, field, err, actions);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (busy) return;
      const formatted = formatCollabCodeInput(input.value);
      if (formatted.length !== 19) {
        err.textContent = "Please enter the full 16-character code (XXXX-XXXX-XXXX-XXXX).";
        err.hidden = false;
        return;
      }
      busy = true;
      err.hidden = true;
      joinBtn.disabled = true;
      cancelBtn.disabled = true;
      joinBtn.textContent = "Downloading Artwork…";

      void joinCollabWithCode(formatted).then(
        ({ drawingId, alreadyJoined }) => {
          dialog.close();
          showNote(
            alreadyJoined ? "Synced Collab artwork on your Dashboard" : "Added Collab artwork to Dashboard",
          );
          onJoined(drawingId, alreadyJoined);
        },
        (error) => {
          busy = false;
          joinBtn.disabled = false;
          cancelBtn.disabled = false;
          joinBtn.textContent = "Join Project";
          err.textContent = error instanceof Error ? error.message : "Could not join Collab room.";
          err.hidden = false;
        },
      );
    });

    dialog.append(header, form);
    dialog.addEventListener("close", () => dialog.remove());
    dialog.addEventListener("click", (e) => {
      if (!busy && e.target === dialog) dialog.close();
    });
    document.body.append(dialog);
    dialog.showModal();
    requestAnimationFrame(() => input.focus());
  });
}
