const HOLD_MS = 500;
/** Pointer movement (px) allowed during the hold before it stops counting as one. */
const HOLD_TOLERANCE = 6;

/** Ignores the click the browser fires straight after the pointer is released. */
function swallowClick(): void {
  const swallow = (event: Event) => event.stopPropagation();
  window.addEventListener("click", swallow, { capture: true });
  window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
}

export interface ReorderHandlers {
  /** Runs after a drop that changed the order, with the item ids as now shown. */
  onReorder: (ids: string[]) => void;
  /** Runs after drawings are dropped on a `data-drop` element. "" means the dashboard. */
  onDropInto: (drawingIds: string[], folderId: string) => void;
  /**
   * While selecting, the drawings that move together with this one. They are picked up
   * as soon as they are dragged, and only go into folders.
   */
  groupOf?: (drawingId: string) => string[] | null;
}

/**
 * Makes the <li> children of `list` draggable: hold one for HOLD_MS, then drag it.
 * Items reorder among others of the same `data-kind`. Drawings can also be dropped
 * on any `data-drop` element.
 */
export function enableHoldToReorder(
  list: HTMLElement,
  { onReorder, onDropInto, groupOf }: ReorderHandlers,
): void {
  let busy = false;
  let dragging = false;

  // Stops touch and pen drags from scrolling the page instead of moving the item.
  list.addEventListener(
    "touchmove",
    (event) => {
      if (dragging) event.preventDefault();
    },
    { passive: false },
  );

  list.addEventListener("pointerdown", (down) => {
    if (busy || down.button !== 0) return;
    if ((down.target as Element).closest("button")) return; // buttons on an item don't drag it
    const item = (down.target as Element).closest("li");
    if (!item) return;
    busy = true;

    const originalOrder = [...list.children];
    const together = item.dataset.kind === "drawing" && groupOf !== undefined;
    let group = [item.dataset.id!];
    let carried: Element[] = [item];
    const gesture = new AbortController();
    const { signal } = gesture;
    let x = down.clientX;
    let y = down.clientY;
    let grabX = 0;
    let grabY = 0;
    let ghost: HTMLElement | null = null; // the copy that follows the pointer
    let dropTarget: HTMLElement | null = null;

    const setDropTarget = (next: HTMLElement | null) => {
      dropTarget?.classList.remove("is-drop-target");
      next?.classList.add("is-drop-target");
      dropTarget = next;
    };

    const moveGhost = () => {
      if (ghost) ghost.style.transform = `translate(${x - grabX}px, ${y - grabY}px)`;
    };

    const moveItem = () => {
      if (!dragging) return;
      const under = document.elementFromPoint(x, y);
      const isDrawing = item.dataset.kind === "drawing";
      setDropTarget((isDrawing && under?.closest<HTMLElement>("[data-drop]")) || null);
      if (dropTarget || together) return;
      const target = under?.closest("li");
      if (!target || target === item || target.parentElement !== list) return;
      if (target.dataset.kind !== item.dataset.kind) return;
      const items = [...list.children];
      if (items.indexOf(item) < items.indexOf(target)) target.after(item);
      else target.before(item);
    };

    const startDrag = () => {
      dragging = true;
      const rect = item.getBoundingClientRect();
      grabX = x - rect.left;
      grabY = y - rect.top;
      ghost = item.cloneNode(true) as HTMLElement;
      ghost.classList.add("artwork-ghost");
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      if (together) {
        group = groupOf(item.dataset.id!) ?? group;
        carried = [...list.children].filter((child) =>
          group.includes((child as HTMLElement).dataset.id!),
        );
        if (group.length > 1) {
          const count = document.createElement("b");
          count.className = "drag-count";
          count.textContent = String(group.length);
          ghost.append(count);
        }
      }
      carried.forEach((child) => child.classList.add("artwork-placeholder"));
      document.body.classList.add("is-reordering");
      document.body.append(ghost);
      moveGhost();
    };

    const timer = together ? 0 : window.setTimeout(startDrag, HOLD_MS);

    const finish = (keep: boolean) => {
      window.clearTimeout(timer);
      gesture.abort();
      busy = false;
      if (!dragging) return;
      dragging = false;
      ghost?.remove();
      carried.forEach((child) => child.classList.remove("artwork-placeholder"));
      document.body.classList.remove("is-reordering");
      const droppedOn = dropTarget;
      setDropTarget(null);
      swallowClick(); // letting go of a held folder must not also open it
      if (!keep) list.append(...originalOrder);
      else if (droppedOn) onDropInto(group, droppedOn.dataset.drop!);
      else if (originalOrder.some((child, i) => list.children[i] !== child)) {
        onReorder([...list.children].map((child) => (child as HTMLElement).dataset.id!));
      }
    };

    window.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerId !== down.pointerId) return;
        x = event.clientX;
        y = event.clientY;
        if (dragging) {
          moveGhost();
          moveItem();
        } else if (Math.hypot(x - down.clientX, y - down.clientY) > HOLD_TOLERANCE) {
          if (!together) return finish(false);
          startDrag();
          moveItem();
        }
      },
      { signal },
    );
    window.addEventListener(
      "pointerup",
      (event) => event.pointerId === down.pointerId && finish(true),
      { signal },
    );
    window.addEventListener(
      "pointercancel",
      (event) => event.pointerId === down.pointerId && finish(false),
      { signal },
    );
    window.addEventListener("blur", () => finish(false), { signal });
    // A long press on touch screens would otherwise open the context menu.
    window.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
    // Scrolling with the wheel mid-drag moves different items under the pointer.
    window.addEventListener("scroll", moveItem, { signal, capture: true });
  });
}
