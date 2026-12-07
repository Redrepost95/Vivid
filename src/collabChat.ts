// Draggable & Minimizable Collab Chat Popup + Real-Time Speech Bubbles over Mouse Cursors.
import { createAvatar, formatRelativeTime } from "./catalogueApi";
import type { CollabChatMessageData } from "./collabApi";
import { CHAT_ICON, CLOSE_ICON } from "./icons";

export interface CollabChatOptions {
  host: HTMLElement;
  overlayHost: HTMLElement;
  selfUserId: string;
  onSend: (text: string) => void;
  onUnreadChange: (count: number) => void;
}

interface ActiveBubble {
  el: HTMLElement;
  userId: string;
  fallbackX: number | null;
  fallbackY: number | null;
  expiresAt: number;
}

export function createCollabChat({
  host,
  overlayHost,
  selfUserId,
  onSend,
  onUnreadChange,
}: CollabChatOptions) {
  let open = false;
  let minimized = false;
  let unread = 0;
  let positioned = false;
  let posX = 0;
  let posY = 0;

  const panel = document.createElement("section");
  panel.className = "collab-chat-panel";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Collab Chat");

  // Draggable header
  const header = document.createElement("header");
  header.className = "collab-chat-header";

  const titleWrap = document.createElement("div");
  titleWrap.className = "collab-chat-title";
  titleWrap.innerHTML = CHAT_ICON;
  const titleText = document.createElement("span");
  titleText.textContent = "Collab Chat";
  const minBadge = document.createElement("span");
  minBadge.className = "collab-chat-unread";
  minBadge.hidden = true;
  titleWrap.append(titleText, minBadge);

  const headBtns = document.createElement("div");
  headBtns.className = "collab-chat-head-btns";

  const minBtn = document.createElement("button");
  minBtn.type = "button";
  minBtn.className = "collab-chat-hbtn";
  minBtn.title = "Minimize chat";
  minBtn.setAttribute("aria-label", "Minimize chat");
  minBtn.textContent = "—";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "collab-chat-hbtn";
  closeBtn.title = "Close chat";
  closeBtn.setAttribute("aria-label", "Close chat");
  closeBtn.innerHTML = CLOSE_ICON;

  headBtns.append(minBtn, closeBtn);
  header.append(titleWrap, headBtns);

  // Messages list
  const body = document.createElement("div");
  body.className = "collab-chat-body";
  const emptyHint = document.createElement("p");
  emptyHint.className = "note collab-chat-empty";
  emptyHint.textContent = "Send a message — it also pops up right above your cursor!";
  body.append(emptyHint);

  // Input form
  const form = document.createElement("form");
  form.className = "collab-chat-form";
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 320;
  input.placeholder = "Chat or bubble message…";
  input.setAttribute("aria-label", "Collab chat message");
  // Stop canvas hotkeys while typing
  input.addEventListener("keydown", (e) => e.stopPropagation());
  const sendBtn = document.createElement("button");
  sendBtn.type = "submit";
  sendBtn.className = "button settings-done";
  sendBtn.textContent = "Send";
  form.append(input, sendBtn);

  panel.append(header, body, form);
  host.append(panel);

  const bubblesLayer = document.createElement("div");
  bubblesLayer.className = "collab-bubbles-layer";
  overlayHost.append(bubblesLayer);

  const activeBubbles: ActiveBubble[] = [];

  const syncUnread = (next: number) => {
    unread = next;
    minBadge.textContent = unread > 99 ? "99+" : String(unread);
    minBadge.hidden = unread === 0;
    onUnreadChange(unread);
  };

  const clampPosition = () => {
    const hw = host.clientWidth;
    const hh = host.clientHeight;
    const pw = panel.offsetWidth || 300;
    const ph = panel.offsetHeight || 360;
    if (!positioned) {
      posX = Math.max(8, hw - pw - 16);
      posY = Math.max(8, hh - ph - 16);
      positioned = true;
    } else {
      posX = Math.max(8, Math.min(posX, Math.max(8, hw - pw - 8)));
      posY = Math.max(8, Math.min(posY, Math.max(8, hh - ph - 8)));
    }
    panel.style.left = `${posX}px`;
    panel.style.top = `${posY}px`;
  };

  const setMinimized = (next: boolean) => {
    minimized = next;
    panel.classList.toggle("is-minimized", minimized);
    minBtn.textContent = minimized ? "□" : "—";
    minBtn.title = minimized ? "Restore chat" : "Minimize chat";
    if (!minimized) {
      syncUnread(0);
      body.scrollTop = body.scrollHeight;
    }
    requestAnimationFrame(clampPosition);
  };

  const setOpen = (next: boolean) => {
    open = next;
    panel.hidden = !open;
    if (open) {
      if (!minimized) syncUnread(0);
      requestAnimationFrame(() => {
        clampPosition();
        if (!minimized) {
          body.scrollTop = body.scrollHeight;
          input.focus();
        }
      });
    }
  };

  minBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setMinimized(!minimized);
  });
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(false);
  });

  // Draggable header mechanics
  header.addEventListener("pointerdown", (down) => {
    if (down.button !== 0 || (down.target as Element).closest("button")) return;
    down.preventDefault();
    const startMouseX = down.clientX;
    const startMouseY = down.clientY;
    const startPosX = posX;
    const startPosY = posY;
    header.classList.add("is-dragging");
    header.setPointerCapture(down.pointerId);

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== down.pointerId) return;
      posX = startPosX + (ev.clientX - startMouseX);
      posY = startPosY + (ev.clientY - startMouseY);
      clampPosition();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== down.pointerId) return;
      header.classList.remove("is-dragging");
      header.removeEventListener("pointermove", onMove);
      header.removeEventListener("pointerup", onUp);
      header.removeEventListener("pointercancel", onUp);
    };
    header.addEventListener("pointermove", onMove);
    header.addEventListener("pointerup", onUp);
    header.addEventListener("pointercancel", onUp);
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    onSend(text);
  });

  const appendMessageNode = (msg: CollabChatMessageData) => {
    emptyHint.remove();
    const row = document.createElement("div");
    row.className = `collab-chat-row${msg.userId === selfUserId ? " is-self" : ""}`;
    const av = createAvatar(
      { displayName: msg.displayName, avatarColor: msg.avatarColor, avatarUrl: msg.avatarUrl },
      "is-xs",
    );
    av.style.outline = `1.5px solid ${msg.cursorColor}`;

    const content = document.createElement("div");
    content.className = "collab-chat-msg";
    const meta = document.createElement("div");
    meta.className = "collab-chat-meta";
    const name = document.createElement("strong");
    name.style.color = msg.cursorColor;
    name.textContent = `@${msg.handle}`;
    const time = document.createElement("small");
    time.textContent = formatRelativeTime(msg.createdAt);
    meta.append(name, time);

    const text = document.createElement("p");
    text.textContent = msg.body;
    content.append(meta, text);
    row.append(av, content);
    body.append(row);

    while (body.children.length > 200) {
      body.firstElementChild?.remove();
    }
    body.scrollTop = body.scrollHeight;
  };

  const spawnCursorBubble = (msg: CollabChatMessageData) => {
    // Keep at most 1 active floating speech bubble per sender so bubbles stay crisp
    for (let i = activeBubbles.length - 1; i >= 0; i--) {
      if (activeBubbles[i].userId === msg.userId) {
        activeBubbles[i].el.remove();
        activeBubbles.splice(i, 1);
      }
    }

    const bubble = document.createElement("div");
    bubble.className = "collab-cursor-bubble";
    bubble.style.setProperty("--peer-color", msg.cursorColor);

    const tag = document.createElement("strong");
    tag.textContent = `@${msg.handle}`;
    const text = document.createElement("span");
    text.textContent = msg.body;
    bubble.append(tag, text);
    bubblesLayer.append(bubble);

    activeBubbles.push({
      el: bubble,
      userId: msg.userId,
      fallbackX: msg.cursorX,
      fallbackY: msg.cursorY,
      expiresAt: performance.now() + 4500,
    });
  };

  return {
    isOpen: () => open,
    toggle: () => setOpen(!open),
    setOpen,
    loadHistory: (messages: CollabChatMessageData[]) => {
      body.replaceChildren();
      if (!messages.length) {
        body.append(emptyHint);
        return;
      }
      for (const m of messages) appendMessageNode(m);
    },
    pushMessage: (msg: CollabChatMessageData) => {
      appendMessageNode(msg);
      spawnCursorBubble(msg);
      if (!open || minimized) {
        syncUnread(unread + 1);
      }
    },
    /** Repositions active cursor bubbles directly over live mouse positions in screen space. */
    syncBubbles: (
      toScreen: (canvasPoint: { x: number; y: number }) => { x: number; y: number },
      livePeerPos: (userId: string) => { x: number; y: number } | null,
    ) => {
      const now = performance.now();
      for (let i = activeBubbles.length - 1; i >= 0; i--) {
        const b = activeBubbles[i];
        const remaining = b.expiresAt - now;
        if (remaining <= 0) {
          b.el.remove();
          activeBubbles.splice(i, 1);
          continue;
        }
        b.el.style.opacity = remaining < 550 ? String(remaining / 550) : "1";
        const pos = livePeerPos(b.userId);
        const cx = pos?.x ?? b.fallbackX;
        const cy = pos?.y ?? b.fallbackY;
        if (cx !== null && cy !== null && cx >= 0 && cy >= 0) {
          const sp = toScreen({ x: cx, y: cy });
          b.el.style.left = `${Math.round(sp.x)}px`;
          b.el.style.top = `${Math.round(sp.y - 16)}px`;
        } else {
          b.el.style.left = `${Math.round(host.clientWidth / 2)}px`;
          b.el.style.top = `48px`;
        }
      }
    },
    resize: clampPosition,
    dispose: () => {
      panel.remove();
      bubblesLayer.remove();
    },
  };
}
