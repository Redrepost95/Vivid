// The bar along the bottom of the canvas while animating: playback, the frames, what
// can be done with them, and onion skin.
import { getSettings } from "./appSettings";
import { FPS_RANGE, type Animator } from "./animator";
import { hint, type HotkeyId } from "./hotkeys";
import {
  ARROW_LEFT_ICON,
  ARROW_RIGHT_ICON,
  COPY_ICON,
  DUPLICATE_ICON,
  IMPORT_ICON,
  LOOP_ICON,
  ONION_ICON,
  PASTE_ICON,
  PAUSE_ICON,
  PLAY_ICON,
  PLUS_ICON,
  RESTART_ICON,
  SLIDERS_ICON,
  TRASH_ICON,
} from "./icons";
import { pickImages } from "./importImage";
import { saveOnionSettings, type OnionSettings } from "./onionSkin";

const LOOP_KEY = "vivid.loop";
/** How far a frame must be dragged before it counts as moving it. */
const DRAG_AFTER = 6;

export interface TimelineOptions {
  animator: Animator;
  onion: OnionSettings;
  onOnionChange: () => void;
  playing: () => boolean;
  togglePlay: () => void;
  /** Stops playback, if it is going, before the timeline is used. */
  stop: () => void;
}

export type Timeline = ReturnType<typeof createTimeline>;

export function createTimeline(options: TimelineOptions) {
  const { animator, onion, onOnionChange, playing, togglePlay, stop } = options;
  const savedLoop = localStorage.getItem(LOOP_KEY);
  let loop = savedLoop ? savedLoop !== "off" : getSettings().animation.loopByDefault;

  const element = document.createElement("footer");
  element.className = "timeline";

  const controls = document.createElement("div");
  controls.className = "timeline-controls";

  const dropFocus = () => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && element.contains(focused)) focused.blur();
  };

  const button = (label: string, icon: string, key: HotkeyId | null, action: () => void) => {
    const made = document.createElement("button");
    made.type = "button";
    made.className = "timeline-button";
    made.title = key ? `${label} (${hint(key)})` : label;
    made.setAttribute("aria-label", label);
    made.innerHTML = icon;
    made.addEventListener("click", () => {
      dropFocus(); // so the keys go back to the canvas (and any number box commits)
      action();
    });
    return made;
  };
  /** Anything that edits or moves along the timeline stops playback first. */
  const edit = (action: () => unknown) => () => {
    stop();
    void action();
  };
  const gap = () => {
    const made = document.createElement("i");
    made.className = "timeline-gap";
    return made;
  };
  const number = (
    label: string,
    min: number,
    max: number,
    current: () => number,
    onValue: (value: number) => void,
  ) => {
    const field = document.createElement("label");
    field.className = "timeline-number";
    const input = document.createElement("input");
    input.type = "number";
    input.min = String(min);
    input.max = String(max);
    input.setAttribute("aria-label", label);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        input.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        input.value = String(current());
        input.blur();
      }
    });
    input.addEventListener("change", () => {
      const value = input.valueAsNumber;
      input.blur();
      if (Number.isFinite(value)) onValue(value);
      else input.value = String(current());
    });
    field.append(label, input);
    return { field, input };
  };

  const first = button("First frame", RESTART_ICON, "frameFirst", edit(() => animator.goTo(0)));
  const back = button(
    "Previous frame",
    ARROW_LEFT_ICON,
    "framePrevious",
    edit(() => animator.step(-1)),
  );
  const play = button("Play", PLAY_ICON, "framePlay", togglePlay);
  const forward = button("Next frame", ARROW_RIGHT_ICON, "frameNext", edit(() => animator.step(1)));
  const looping = button("Loop", LOOP_ICON, null, () => {
    loop = !loop;
    localStorage.setItem(LOOP_KEY, loop ? "on" : "off");
    looping.setAttribute("aria-pressed", String(loop));
  });
  looping.setAttribute("aria-pressed", String(loop));

  const counter = document.createElement("output");
  counter.className = "timeline-counter";
  const rate = number("FPS", FPS_RANGE[0], FPS_RANGE[1], animator.fps, (value) => {
    stop();
    animator.setFps(value);
  });

  const add = button("New frame", PLUS_ICON, "frameNew", () => {
    stop();
    const action =
      getSettings().animation.addFrameMode === "duplicate" ? animator.duplicate : animator.add;
    void action();
  });
  const importFrames = button("Import frames", IMPORT_ICON, null, () => {
    stop();
    pickImages()
      .then((files) => {
        if (files.length) return animator.importImages(files);
      })
      .catch(console.error);
  });
  const duplicate = button(
    "Duplicate frame",
    DUPLICATE_ICON,
    "frameDuplicate",
    edit(animator.duplicate),
  );
  const copy = button("Copy frames", COPY_ICON, "frameCopy", edit(animator.copy));
  const paste = button("Paste frames", PASTE_ICON, "framePaste", edit(animator.paste));
  const remove = button("Delete frame", TRASH_ICON, "frameDelete", edit(animator.remove));
  const hold = number("Hold", 1, 99, animator.hold, (value) => {
    stop();
    animator.setHold(value);
  });
  hold.field.title = "How many frames' time this one stays up";

  const skin = button("Onion skin", ONION_ICON, "onionSkin", () => toggleOnion());
  const settingsButton = button("Onion skin settings", SLIDERS_ICON, null, () => {
    setPanelOpen(panel.hidden === true);
  });
  settingsButton.setAttribute("aria-expanded", "false");

  // ---- Onion skin settings ----
  const panel = document.createElement("div");
  panel.className = "onion-panel";
  panel.hidden = true;
  const setPanelOpen = (open: boolean) => {
    panel.hidden = !open;
    settingsButton.setAttribute("aria-expanded", String(open));
  };
  const listeners = new AbortController();
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (panel.hidden) return;
      const target = event.target as Node;
      if (!panel.contains(target) && !settingsButton.contains(target)) setPanelOpen(false);
    },
    { signal: listeners.signal, capture: true },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (!panel.hidden && event.key === "Escape") {
        event.preventDefault();
        setPanelOpen(false);
      }
    },
    { signal: listeners.signal },
  );
  const onionChanged = () => {
    saveOnionSettings(onion);
    skin.setAttribute("aria-pressed", String(onion.on));
    onOnionChange();
  };
  const toggleOnion = () => {
    onion.on = !onion.on;
    onionChanged();
  };
  const slider = (
    label: string,
    key: "before" | "after" | "opacity",
    min: number,
    max: number,
    unit: string,
  ) => {
    const field = document.createElement("label");
    const value = document.createElement("output");
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.value = String(onion[key]);
    value.value = `${onion[key]}${unit}`;
    input.addEventListener("input", () => {
      onion[key] = input.valueAsNumber;
      value.value = `${onion[key]}${unit}`;
      onionChanged();
    });
    field.append(label, value, input);
    return field;
  };
  const tint = document.createElement("label");
  tint.className = "onion-tint";
  const tintBox = document.createElement("input");
  tintBox.type = "checkbox";
  tintBox.checked = onion.tint;
  tintBox.addEventListener("change", () => {
    onion.tint = tintBox.checked;
    onionChanged();
  });
  tint.append(tintBox, "Red before, green after");
  panel.append(
    slider("Frames before", "before", 0, 5, ""),
    slider("Frames after", "after", 0, 5, ""),
    slider("Strength", "opacity", 5, 100, " %"),
    tint,
  );
  skin.setAttribute("aria-pressed", String(onion.on));

  controls.append(
    first,
    back,
    play,
    forward,
    looping,
    counter,
    rate.field,
    gap(),
    add,
    importFrames,
    duplicate,
    copy,
    paste,
    remove,
    hold.field,
    gap(),
    skin,
    settingsButton,
  );

  // ---- The frames ----
  const strip = document.createElement("ol");
  strip.className = "timeline-frames";
  element.append(panel, controls, strip);

  let peerBadges: { userId: string; handle: string; cursorColor: string; activeFrameId: string }[] = [];

  const items = new Map<string, HTMLLIElement>();
  const itemFor = (id: string) => {
    let item = items.get(id);
    if (!item) {
      item = document.createElement("li");
      item.dataset.id = id;
      const picture = document.createElement("img");
      picture.alt = "";
      picture.draggable = false;
      const label = document.createElement("span");
      const held = document.createElement("b");
      const dots = document.createElement("div");
      dots.className = "timeline-peer-dots";
      item.append(picture, label, held, dots);
      items.set(id, item);
      showThumb(id);
    }
    return item;
  };

  const syncPeerFrames = () => {
    for (const [frameId, item] of items) {
      const matches = peerBadges.filter((p) => p.activeFrameId === frameId);
      item.classList.toggle("has-peer-focus", matches.length > 0);
      if (matches.length > 0) item.style.setProperty("--peer-color", matches[0].cursorColor);
      else item.style.removeProperty("--peer-color");
      const dots = item.querySelector<HTMLElement>(".timeline-peer-dots");
      if (!dots) continue;
      dots.replaceChildren();
      for (const peer of matches.slice(0, 3)) {
        const dot = document.createElement("span");
        dot.className = "timeline-peer-dot";
        dot.style.background = peer.cursorColor;
        dot.title = `@${peer.handle} on this frame`;
        dots.append(dot);
      }
      if (matches.length > 3) {
        const more = document.createElement("span");
        more.className = "timeline-peer-more";
        more.textContent = `+${matches.length - 3}`;
        dots.append(more);
      }
    }
  };

  function showThumb(id: string): void {
    const picture = items.get(id)?.querySelector("img");
    if (!picture) return;
    const url = animator.thumb(id);
    if (url) picture.src = url;
    else picture.removeAttribute("src");
  }

  const markCurrent = (index: number) => {
    strip.querySelector(".is-current")?.classList.remove("is-current");
    const item = strip.children[index] as HTMLElement | undefined;
    item?.classList.add("is-current");
    // Scrolls the strip alone, never the page.
    if (item) {
      const left = item.offsetLeft;
      if (left < strip.scrollLeft) strip.scrollLeft = left - 8;
      else if (left + item.offsetWidth > strip.scrollLeft + strip.clientWidth) {
        strip.scrollLeft = left + item.offsetWidth - strip.clientWidth + 8;
      }
    }
    counter.value = `Frame ${index + 1} / ${animator.frames().length}`;
  };

  const refresh = () => {
    const frames = animator.frames();
    const activeIds = new Set(frames.map((frame) => frame.id));
    for (const id of items.keys()) if (!activeIds.has(id)) items.delete(id);
    const list = frames.map(({ id, hold: held }, i) => {
      const item = itemFor(id);
      item.querySelector("span")!.textContent = String(i + 1);
      item.querySelector("b")!.textContent = held > 1 ? `×${held}` : "";
      item.classList.toggle("is-chosen", animator.isChosen(id));
      return item;
    });
    const same =
      list.length === strip.children.length && list.every((item, i) => strip.children[i] === item);
    if (!same) strip.replaceChildren(...list);
    if (document.activeElement !== rate.input) rate.input.value = String(animator.fps());
    if (document.activeElement !== hold.input) hold.input.value = String(animator.hold());
    remove.disabled = frames.length <= 1;
    markCurrent(animator.index());
    syncPeerFrames();
  };

  // Clicking picks a frame; dragging moves it (and the others ticked with it).
  strip.addEventListener("pointerdown", (down) => {
    const item = (down.target as Element).closest("li");
    if (!item || down.button !== 0) return;
    down.preventDefault();
    dropFocus();
    stop();
    const id = item.dataset.id!;
    let dragging = false;
    let to = -1;
    const mark = (position: number) => {
      to = position;
      [...strip.children].forEach((child, i) => {
        child.classList.toggle("drop-before", dragging && i === to);
        child.classList.toggle(
          "drop-after",
          dragging && to === strip.children.length && i === to - 1,
        );
      });
    };
    const gesture = new AbortController();
    const { signal } = gesture;
    window.addEventListener(
      "pointermove",
      (move) => {
        if (move.pointerId !== down.pointerId) return;
        if (!dragging && Math.abs(move.clientX - down.clientX) < DRAG_AFTER) return;
        dragging = true;
        const boxes = [...strip.children].map((child) => child.getBoundingClientRect());
        const before = boxes.findIndex((box) => move.clientX < box.left + box.width / 2);
        mark(before < 0 ? boxes.length : before);
      },
      { signal },
    );
    const finish = (keep: boolean, event?: PointerEvent) => {
      gesture.abort();
      const position = to;
      const moved = dragging;
      dragging = false;
      mark(-1);
      if (!keep) return;
      if (moved) animator.move(id, position);
      else {
        void animator.click(id, {
          shift: Boolean(event?.shiftKey),
          ctrl: Boolean(event?.ctrlKey || event?.metaKey),
        });
      }
    };
    window.addEventListener(
      "pointerup",
      (up) => up.pointerId === down.pointerId && finish(true, up),
      { signal },
    );
    window.addEventListener(
      "pointercancel",
      (up) => up.pointerId === down.pointerId && finish(false, up),
      { signal },
    );
    window.addEventListener("blur", () => finish(false), { signal });
  });
  strip.addEventListener("wheel", (event) => {
    // The wheel moves along the frames.
    event.preventDefault();
    strip.scrollLeft += event.deltaY + event.deltaX;
  });

  return {
    element,
    refresh,
    showThumb,
    /** Shows which frame playback is on. */
    markCurrent,
    toggleOnion,
    looping: () => loop,
    setPlaying: (on: boolean) => {
      play.innerHTML = on ? PAUSE_ICON : PLAY_ICON;
      play.title = `${on ? "Stop" : "Play"} (${hint("framePlay")})`;
      play.setAttribute("aria-label", on ? "Stop" : "Play");
      element.classList.toggle("is-playing", on);
      if (!on && !playing()) markCurrent(animator.index());
    },
    setPeers: (
      peers: { userId: string; handle: string; cursorColor: string; activeFrameId: string }[],
    ) => {
      peerBadges = peers;
      syncPeerFrames();
    },
    dispose: () => listeners.abort(),
  };
}
