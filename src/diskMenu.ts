import { startDiskSync, type DiskStatus } from "./diskSync";
import { DISK_ICON } from "./icons";
import { createToolbarMenu } from "./toolbarMenu";

/**
 * The topbar button for saving to the PC. Create it once and reuse it, so its status
 * survives the screen being rebuilt.
 */
export function createDiskMenu(onRestored: () => void): HTMLElement {
  const panel = document.createElement("div");
  panel.className = "disk-panel";
  const menu = createToolbarMenu("Save to PC", DISK_ICON, panel);
  menu.element.querySelector("button")!.title = "Save to PC";

  const message = document.createElement("p");
  const reconnect = document.createElement("button");
  const choose = document.createElement("button");
  for (const button of [reconnect, choose]) {
    button.type = "button";
    button.className = "button";
  }
  reconnect.textContent = "Reconnect";
  panel.append(message, reconnect, choose);

  const show = (status: DiskStatus) => {
    message.textContent = {
      unsupported: () => "This browser can't save to a folder. Open Vivid in Chrome or Edge.",
      off: () => "Drawings are only kept inside this browser. Choose a folder to save them to.",
      locked: () => `Reconnect to keep saving to "${(status as { folder: string }).folder}".`,
      saving: () => `Saving to "${(status as { folder: string }).folder}"…`,
      saved: () => `Saved to "${(status as { folder: string }).folder}".`,
      error: () => `Not saved. ${(status as { message: string }).message}`,
    }[status.state]();
    reconnect.hidden = status.state !== "locked";
    choose.hidden = status.state === "unsupported";
    choose.textContent = status.state === "off" ? "Choose folder" : "Change folder";
    // A marker on the icon whenever work isn't reaching the disk.
    menu.element.classList.toggle(
      "needs-attention",
      ["off", "locked", "error"].includes(status.state),
    );
  };

  const disk = startDiskSync(show, onRestored);
  choose.addEventListener("click", () => void disk.chooseFolder());
  reconnect.addEventListener("click", () => void disk.reconnect());

  return menu.element;
}
