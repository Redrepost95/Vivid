import { checkForUpdatesNow, initAutoUpdater } from "./autoUpdater";
import { initializeAccountLibrary } from "./accountLibrary";
import { openAuthModal, openEditProfileModal, requireAccount } from "./authModal";
import { currentAccount, loadSession, logOutAccount, onAccountChange } from "./catalogueApi";
import {
  createCatalogueNotificationsControl,
  initCatalogueNotificationPoller,
} from "./catalogueNotifications";
import { createCatalogueScreen } from "./catalogueView";
import {
  applyCollabBundleToLibrary,
  deleteCollabRoom,
  fetchCollabSnapshot,
  leaveCollabRoom,
} from "./collabApi";
import { openCollabModal, openJoinCollabModal } from "./collabModals";
import { createDashboard, dashboardTitle } from "./dashboard";
import { onFrameSaveError } from "./animationStore";
import {
  applySettingsToDocument,
  getSettings,
  loadLastRoute,
  saveLastRoute,
  subscribeSettings,
  updateSettings,
  type CompositionGuide,
  type GalleryDensity,
  type GallerySort,
} from "./appSettings";
import { createAnimation } from "./createAnimation";
import { bindDashboardKeys } from "./dashboardKeys";
import { openDeleteDialog, openDeleteManyDialog } from "./deleteDialog";
import {
  addBlankDrawing,
  addFolder,
  deleteItem,
  duplicateDrawing,
  renameItem,
  isDrawing,
  isFolder,
  loadItems,
  moveDrawing,
  nextDrawingName,
  recoverUnsavedCheckpoints,
  reorderItems,
  storageBytes,
  untitledName,
  type Drawing,
  type Item,
} from "./drawings";
import { formatDuration } from "./drawingTime";
import { createEditor } from "./editor";
import { bindHotkeys, hint, type HotkeyId } from "./hotkeys";
import { showNote } from "./imageExport";
import { openFolderImport } from "./importFolder";
import { importImage, pickImages } from "./importImage";
import { EXPORT_ICON, FIT_ICON, PAUSE_ICON, PENCIL_ICON, PLAY_ICON, SELECT_ICON } from "./icons";
import { createInfoToggle, formatBytes } from "./info";
import {
  openAboutModal,
  openQuickGuideModal,
  toggleFullscreen,
  type MenuBuilders,
  type MenuEntryItem,
} from "./menubar";
import { openModal } from "./modal";
import { setupPwa, type PwaController } from "./pwa";
import { createSelectionBar, selectAll, selectedIds, selecting, setSelecting } from "./multiSelect";
import { openNameDialog } from "./nameDialog";
import { openNewDrawingDialog } from "./newDrawingDialog";
import { createNewMenu } from "./newMenu";
import { createProfileScreen } from "./profileView";
import type { Screen } from "./screen";
import { openSettingsDialog } from "./settingsDialog";
import { seedTestArtworks } from "./testArtworks";
import { openShortcutSheet } from "./shortcutSheet";
import { createTimelapseViewer } from "./timelapseViewer";
import { createTopbar } from "./topbar";
import { createViewer, type ViewerScreen } from "./viewer";
import { openVideoImport } from "./videoDialog";
import { copyDrawing } from "./contextMenu";
import "./styles.css";

const app = document.querySelector<HTMLDivElement>("#app")!;

// Where you are is kept in the URL, so reload and browser Back work:
// "" the dashboard, "#<folder>", "#view/<drawing>", "#edit/<drawing>" and
// "#timelapse/<drawing>".
const go = (route: string) => {
  location.hash = route;
};
/** Moves without adding a history entry. */
const swap = (route: string) => location.replace(`#${route}`);

let screen: Screen | null = null;
/** The current screen's shortcuts. */
let keys = new AbortController();

/** Shortcuts that work everywhere. `back` is where Alt+Left goes, if anywhere. */
function bindCommonKeys(back?: () => void): void {
  bindHotkeys(
    {
      help: openShortcutSheet,
      settings: () => openSettingsDialog(),
      back: () => (back ? back() : false),
    },
    keys.signal,
  );
}

function makeHelpMenu(): MenuEntryItem[] {
  return [
    { label: "Keyboard Shortcuts & Gestures", shortcut: hint("help"), action: openShortcutSheet },
    { label: "Canvas Tips & Feature Guide", action: openQuickGuideModal },
    { type: "separator" },
    { label: "Check for Updates…", action: () => void checkForUpdatesNow(true) },
    { label: "Storage & Diagnostics…", action: () => openSettingsDialog("export") },
    { label: "About Vivid", action: openAboutModal },
  ];
}

function showInfoDialog(title: string, rows: [string, string][]): void {
  const dl = document.createElement("dl");
  dl.className = "settings-stats";
  for (const [k, v] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    dl.append(dt, dd);
  }
  openModal({
    title,
    content: dl,
    confirmLabel: "Close",
    hideCancel: true,
    onConfirm: () => {},
  });
}

function renameWithDialog(item: Item): void {
  openNameDialog({
    title: "Rename",
    label: "Name",
    initial: item.name,
    onConfirm: (name) => {
      renameItem(item.id, name);
      render();
    },
  });
}

function removeDrawingRecord(drawing: Drawing): void {
  if (drawing.collab) {
    if (drawing.collab.role === "owner") {
      void deleteCollabRoom(drawing.collab.roomId).catch(() => {});
    } else {
      void leaveCollabRoom(drawing.collab.roomId).catch(() => {});
    }
  }
  deleteItem(drawing.id, false);
}

function openCollabFor(drawing: Drawing, onLeftRoute?: () => void): void {
  openCollabModal({
    drawing,
    onUpdated: render,
    onRemovedLocal: (removedId) => {
      deleteItem(removedId, false);
      if (onLeftRoute) onLeftRoute();
      else render();
    },
  });
}

function openJoinCollab(folderId?: string): void {
  openJoinCollabModal((drawingId) => {
    if (folderId) moveDrawing(drawingId, folderId);
    go(getSettings().general.quickEdit ? `edit/${drawingId}` : `view/${drawingId}`);
  });
}

/** `after` runs once deleted, in place of redrawing the current screen. */
function deleteWithDialog(item: Item, after: () => void = render): void {
  if (!getSettings().general.confirmDelete && isDrawing(item) && !item.collab) {
    deleteItem(item.id, false);
    after();
    return;
  }
  const contents = loadItems()
    .filter(isDrawing)
    .filter((drawing) => drawing.folderId === item.id);
  openDeleteDialog(item, contents.length, (withContents) => {
    if (isDrawing(item)) removeDrawingRecord(item);
    else deleteItem(item.id, withContents);
    after();
  });
}

/** Builds the screen from the URL and saved items. Call again after they change. */
function render(): void {
  saveLastRoute(location.hash);
  // Rebuilding the same screen shouldn't jump back to the top.
  const scrollTop = app.querySelector(".dashboard")?.scrollTop ?? 0;
  screen?.dispose(); // first, since leaving the canvas saves the time spent on it
  screen = null;
  keys.abort();
  keys = new AbortController();

  const items = loadItems();
  const parts = location.hash.slice(1).split("/");
  const [first, second, third] = parts;
  const drawing = items.filter(isDrawing).find((item) => item.id === second);

  if (first === "catalogue") {
    showCatalogue(second === "post" && third ? decodeURIComponent(third) : undefined);
  } else if (first === "profile" && second) {
    showProfile(decodeURIComponent(second));
  } else if (drawing && first === "view") showViewer(items, drawing);
  else if (drawing && first === "edit") showEditor(drawing);
  else if (drawing && first === "timelapse") showTimelapse(drawing);
  else showGallery(items, first, scrollTop);
}

function handleAccountTopbarClick(): void {
  const me = currentAccount();
  if (!me) return openAuthModal();
  const curProfile = location.hash.toLowerCase();
  if (curProfile === `#profile/${me.handle.toLowerCase()}`) {
    openEditProfileModal(() => render());
  } else {
    go(`profile/${encodeURIComponent(me.handle)}`);
  }
}

function showCatalogue(postId?: string): void {
  const catalogue = createCatalogueScreen({
    initialPostId: postId,
    onOpenProfile: (handle) => go(`profile/${encodeURIComponent(handle)}`),
    onOpenPost: (id) => go(`catalogue/post/${encodeURIComponent(id)}`),
    onOpenCatalogue: () => go("catalogue"),
  });
  screen = catalogue;

  const catalogueMenus: MenuBuilders = {
    File: () => [
      { label: "Switch to Dashboard", action: () => go("") },
      { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
    ],
    Edit: () => {
      const me = currentAccount();
      return [
        { label: "Search Artists & Posts", action: catalogue.focusSearch },
        { type: "separator" },
        ...(me
          ? [
              { label: "Edit My Profile…", action: () => openEditProfileModal(() => catalogue.refresh()) },
              { label: "Log Out", action: () => void logOutAccount().then(() => showNote("Signed out")) },
            ]
          : [
              { label: "Log In…", action: () => openAuthModal({ initialMode: "login" }) },
              { label: "Create Account…", action: () => openAuthModal({ initialMode: "signup" }) },
            ]),
      ];
    },
    View: () => [
      { label: "Refresh Catalogue", action: catalogue.refresh },
      { label: "Switch to Dashboard", action: () => go("") },
      { type: "separator" },
      { label: "Fullscreen", checked: Boolean(document.fullscreenElement), action: toggleFullscreen },
    ],
    Window: () => {
      const me = currentAccount();
      return [
        ...(me
          ? [{ label: `My Profile (@${me.handle})`, action: () => go(`profile/${encodeURIComponent(me.handle)}`) }]
          : [{ label: "Log In / Create Account…", action: () => openAuthModal() }]),
        { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
      ];
    },
    Help: makeHelpMenu,
  };

  const notifControl = createCatalogueNotificationsControl({
    onOpenPost: (id) => go(`catalogue/post/${encodeURIComponent(id)}`),
    onOpenProfile: (handle) => go(`profile/${encodeURIComponent(handle)}`),
  });

  const topbar = createTopbar({
    title: "Catalogue",
    actions: [notifControl],
    menus: catalogueMenus,
    workspaceSwitch: {
      active: "catalogue",
      onDashboard: () => go(""),
      onCatalogue: () => (postId ? go("catalogue") : catalogue.refresh()),
    },
    onAccountClick: handleAccountTopbarClick,
  });

  app.replaceChildren(topbar, catalogue.element);
  bindCommonKeys(postId ? () => go("catalogue") : undefined);
}

function showProfile(handle: string): void {
  const profileScreen = createProfileScreen({
    handle,
    onBackToCatalogue: () => go("catalogue"),
    onOpenProfile: (nextHandle) => go(`profile/${encodeURIComponent(nextHandle)}`),
    onOpenPost: (id) => go(`catalogue/post/${encodeURIComponent(id)}`),
  });
  screen = profileScreen;

  const profileMenus: MenuBuilders = {
    File: () => {
      const me = currentAccount();
      const isSelf = me?.handle.toLowerCase() === handle.toLowerCase();
      return [
        ...(isSelf
          ? [{ label: "New Post…", action: () => profileScreen.openNewPost() }, { type: "separator" } as const]
          : []),
        { label: "Back to Catalogue", action: () => go("catalogue") },
        { label: "Switch to Dashboard", action: () => go("") },
        { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
      ];
    },
    Edit: () => {
      const me = currentAccount();
      const isSelf = me?.handle.toLowerCase() === handle.toLowerCase();
      return [
        ...(isSelf
          ? [
              { label: "Edit Profile…", action: () => openEditProfileModal(() => render()) },
              { label: "Log Out", action: () => void logOutAccount().then(() => render()) },
            ]
          : [{ label: "Account…", action: () => openAuthModal() }]),
      ];
    },
    View: () => [
      { label: "Back to Catalogue", action: () => go("catalogue") },
      { label: "Switch to Dashboard", action: () => go("") },
      { type: "separator" },
      { label: "Fullscreen", checked: Boolean(document.fullscreenElement), action: toggleFullscreen },
    ],
    Window: () => [{ label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() }],
    Help: makeHelpMenu,
  };

  const notifControl = createCatalogueNotificationsControl({
    onOpenPost: (id) => go(`catalogue/post/${encodeURIComponent(id)}`),
    onOpenProfile: (nextHandle) => go(`profile/${encodeURIComponent(nextHandle)}`),
  });

  const topbar = createTopbar({
    title: `@${handle}`,
    actions: [notifControl],
    onBack: () => go("catalogue"),
    menus: profileMenus,
    workspaceSwitch: {
      active: "catalogue",
      onDashboard: () => go(""),
      onCatalogue: () => go("catalogue"),
    },
    onAccountClick: handleAccountTopbarClick,
  });

  app.replaceChildren(topbar, profileScreen.element);
  bindCommonKeys(() => go("catalogue"));
}

function showViewer(items: Item[], drawing: Drawing): void {
  const siblings = items.filter(isDrawing).filter((item) => item.folderId === drawing.folderId);
  const index = siblings.findIndex((item) => item.id === drawing.id);
  const leave = () => go(drawing.folderId ?? "");

  // The play button watches the timelapse, or for an animation plays it.
  let viewer: ViewerScreen | null = null;
  const syncPlayButton = (playing: boolean) => {
    play.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
    const label = playing ? "Stop" : "Play the animation";
    play.title = `${label} (${hint("viewTimelapse")})`;
    play.setAttribute("aria-label", label);
  };
  const watch = () => {
    if (!drawing.animation) return swap(`timelapse/${drawing.id}`);
    viewer!.togglePlay(syncPlayButton);
  };
  const play = topbarButton(
    drawing.animation ? "Play the animation" : "Watch the timelapse",
    PLAY_ICON,
    "viewTimelapse",
    watch,
  );
  const edit = topbarButton("Edit", PENCIL_ICON, "viewEdit", () => swap(`edit/${drawing.id}`));

  screen = viewer = createViewer({
    siblings,
    drawing,
    onShow: (id) => swap(`view/${id}`),
    onLeave: leave,
    onEdit: () => swap(`edit/${drawing.id}`),
    onTimelapse: watch,
    onPlayState: drawing.animation ? syncPlayButton : undefined,
    onRename: () => renameWithDialog(drawing),
    onCollab: () => openCollabFor(drawing, leave),
    onDelete: () =>
      deleteWithDialog(drawing, () => {
        // Carry on to a neighbouring drawing, if there is one.
        const neighbour = siblings[index + 1] ?? siblings[index - 1];
        if (neighbour) swap(`view/${neighbour.id}`);
        else leave();
      }),
  });
  const viewerMenus: MenuBuilders = {
    File: () => [
      { label: "Edit in Canvas", shortcut: hint("viewEdit"), action: () => swap(`edit/${drawing.id}`) },
      { type: "separator" },
      { label: "Export Image / File…", shortcut: hint("saveImage"), action: () => viewer!.openExport("image") },
      ...(drawing.animation
        ? [{ label: "Export Video / GIF…", action: () => viewer!.openExport("video") }]
        : []),
      {
        label: "Artwork Info…",
        action: () =>
          showInfoDialog(drawing.name, [
            ["Dimensions", `${drawing.width} × ${drawing.height} px`],
            ["Layers", String(drawing.layers?.length ?? 1)],
            ...(drawing.animation
              ? [["Animation", `${drawing.animation.frames.length} frames @ ${drawing.animation.fps} fps`] as [string, string]]
              : []),
            ["Time Drawn", formatDuration(drawing.timeMs ?? 0)],
            ["Size in Library", formatBytes(new Blob([JSON.stringify(drawing)]).size)],
          ]),
      },
      { type: "separator" },
      { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
      { label: "Back to Gallery", shortcut: hint("viewLeave"), action: leave },
    ],
    Edit: () => [
      { label: "Edit in Canvas", shortcut: hint("viewEdit"), action: () => swap(`edit/${drawing.id}`) },
      { label: "Copy Picture", shortcut: hint("copyImage"), action: () => copyDrawing(drawing) },
      { label: "Rename…", shortcut: hint("viewRename"), action: () => renameWithDialog(drawing) },
      {
        label: "Duplicate Drawing",
        disabled: Boolean(drawing.animation),
        action: () => {
          const copyId = duplicateDrawing(drawing.id);
          if (copyId) {
            showNote("Drawing duplicated");
            swap(`view/${copyId}`);
          }
        },
      },
      { type: "separator" },
      {
        label: "Delete…",
        shortcut: hint("viewDelete"),
        action: () =>
          deleteWithDialog(drawing, () => {
            const neighbour = siblings[index + 1] ?? siblings[index - 1];
            if (neighbour) swap(`view/${neighbour.id}`);
            else leave();
          }),
      },
    ],
    View: () => {
      const sib = viewer!.hasSiblings();
      return [
        { label: "Previous Artwork", shortcut: hint("viewPrevious"), disabled: !sib.prev, action: () => viewer!.step(-1) },
        { label: "Next Artwork", shortcut: hint("viewNext"), disabled: !sib.next, action: () => viewer!.step(1) },
        { type: "separator" },
        { label: drawing.animation ? "Play / Stop Animation" : "Watch Timelapse", shortcut: hint("viewTimelapse"), action: watch },
        { label: "Fullscreen", checked: Boolean(document.fullscreenElement), action: toggleFullscreen },
      ];
    },
    Window: () => [
      {
        label: "Quick Edit Mode",
        checked: getSettings().general.quickEdit,
        action: () => {
          const next = !getSettings().general.quickEdit;
          updateSettings((d) => (d.general.quickEdit = next));
          showNote(next ? "Quick Edit enabled" : "Quick Edit disabled");
        },
      },
      { type: "separator" },
      { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
    ],
    Help: makeHelpMenu,
  };
  const topbar = createTopbar({
    title: drawing.name,
    actions: [play, edit],
    onBack: leave,
    menus: viewerMenus,
  });
  app.replaceChildren(topbar, screen.element);
  bindCommonKeys(leave);
}

function topbarButton(label: string, icon: string, key: HotkeyId, action: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon-button";
  button.title = `${label} (${hint(key)})`;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  button.addEventListener("click", action);
  return button;
}

function showTimelapse(drawing: Drawing): void {
  const back = () => swap(`view/${drawing.id}`);
  const tl = createTimelapseViewer(drawing, back);
  screen = tl;
  const tlMenus: MenuBuilders = {
    File: () => [
      { label: "Save Artwork at This Frame…", shortcut: hint("lapseSave"), action: tl.saveSnapshot },
      { type: "separator" },
      { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
      { label: "Back to Inspect", shortcut: hint("lapseLeave"), action: back },
    ],
    Edit: () => [
      { label: "Open in Canvas Editor", action: () => swap(`edit/${drawing.id}`) },
      { type: "separator" },
      { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
    ],
    View: () => [
      { label: "Play / Pause", shortcut: hint("lapsePlay"), action: tl.togglePlay },
      { label: "Restart from Beginning", shortcut: hint("lapseRestart"), action: tl.restart },
      { label: "Step Back", shortcut: hint("lapseBack"), action: () => tl.stepBy(-1) },
      { label: "Step Forward", shortcut: hint("lapseForward"), action: () => tl.stepBy(1) },
      { type: "separator" },
      { label: "Fullscreen", checked: Boolean(document.fullscreenElement), action: toggleFullscreen },
    ],
    Window: () => [{ label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() }],
    Help: makeHelpMenu,
  };
  const topbar = createTopbar({
    title: `${drawing.name} · Timelapse`,
    actions: [],
    onBack: back,
    menus: tlMenus,
  });
  app.replaceChildren(topbar, screen.element);
  bindCommonKeys(back);
}

const GUIDE_MODES: { mode: CompositionGuide; label: string }[] = [
  { mode: "none", label: "Off" },
  { mode: "thirds", label: "Rule of Thirds" },
  { mode: "crosshair", label: "Center Crosshair" },
  { mode: "quadrants", label: "Quadrants" },
  { mode: "golden", label: "Golden Ratio" },
];

function showEditor(drawing: Drawing): void {
  const backRoute = drawing.folderId ?? "";
  if (drawing.collab && !currentAccount()) {
    const gate = document.createElement("main");
    gate.className = "collab-auth-gate";
    const card = document.createElement("div");
    card.className = "collab-auth-card";
    const h = document.createElement("h2");
    h.textContent = `Sign in to collaborate on "${drawing.name}"`;
    const p = document.createElement("p");
    p.className = "note";
    p.textContent = "Real-time Collab projects require an active Vivid account.";
    const btns = document.createElement("div");
    btns.className = "publish-actions";
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "button";
    backBtn.textContent = "Back";
    backBtn.addEventListener("click", () => swap(backRoute));
    const signBtn = document.createElement("button");
    signBtn.type = "button";
    signBtn.className = "button settings-done";
    signBtn.textContent = "Sign in";
    signBtn.addEventListener("click", () =>
      requireAccount("Sign in to collaborate.", () => render()),
    );
    btns.append(backBtn, signBtn);
    card.append(h, p, btns);
    gate.append(card);
    const topbar = createTopbar({
      title: drawing.name,
      actions: [],
      onBack: () => swap(backRoute),
      onAccountClick: handleAccountTopbarClick,
    });
    app.replaceChildren(topbar, gate);
    bindCommonKeys(() => swap(backRoute));
    return;
  }

  const mountEditor = (activeDrawing: Drawing) => {
    const back = () =>
      swap(
        getSettings().general.editorBackTarget === "dashboard"
          ? (activeDrawing.folderId ?? "")
          : `view/${activeDrawing.id}`,
      );
    const editor = createEditor(activeDrawing, {
      onCollabClosed: () => {
        deleteItem(activeDrawing.id, false);
        go(activeDrawing.folderId ?? "");
      },
    });
    screen = editor;
    const fit = document.createElement("button");
    fit.type = "button";
    fit.className = "icon-button mobile-only";
    fit.title = "Reset zoom & rotation";
    fit.setAttribute("aria-label", "Fit canvas");
    fit.innerHTML = FIT_ICON;
    fit.addEventListener("click", editor.fitView);
    const share = topbarButton("Export", EXPORT_ICON, "exportImage", editor.openExport);

    const newFromEditor = (animation: boolean) =>
      openNewDrawingDialog(
        nextDrawingName(activeDrawing.folderId),
        ({ name, width, height, fps, background }) => {
          if (animation) {
            createAnimation({ name, width, height, fps, background }, activeDrawing.folderId)
              .then((id) => go(`edit/${id}`))
              .catch((err) => showProblem("Couldn't make animation.", err));
          } else {
            const id = addBlankDrawing(width, height, activeDrawing.folderId, name, background);
            go(`edit/${id}`);
          }
        },
        animation,
      );

    const editorMenus: MenuBuilders = {
      File: () => [
        { label: "Save Now", shortcut: hint("save"), action: editor.saveNow },
        { label: "Import Image as Layer…", action: editor.importImageAsLayer },
        { label: "Export…", shortcut: hint("exportImage"), action: editor.openExport },
        {
          label: activeDrawing.collab ? "Collab Mode & Settings…" : "Collab Mode…",
          action: () => {
            const hadCollab = Boolean(activeDrawing.collab);
            const latest = loadItems().filter(isDrawing).find((d) => d.id === activeDrawing.id) ?? activeDrawing;
            openCollabModal({
              drawing: latest,
              onUpdated: () => {
                const updated = loadItems().filter(isDrawing).find((d) => d.id === activeDrawing.id);
                if (!hadCollab && updated?.collab) render();
              },
              onRemovedLocal: (removedId) => {
                deleteItem(removedId, false);
                swap(backRoute);
              },
            });
          },
        },
        { type: "separator" },
        { label: "New Drawing…", action: () => newFromEditor(false) },
        { label: "New Animation…", action: () => newFromEditor(true) },
        { type: "separator" },
        {
          label: "Artwork Info…",
          action: () => {
            const summary = editor.infoSummary();
            showInfoDialog(activeDrawing.name, [
              ["Dimensions", `${activeDrawing.width} × ${activeDrawing.height} px`],
              ["Layers", String(summary.layers)],
              ["Active Layer", summary.activeLayer],
              ["Background", summary.background],
              ["Time Drawn", formatDuration(summary.timeMs)],
            ]);
          },
        },
        { type: "separator" },
        { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
        {
          label:
            getSettings().general.editorBackTarget === "dashboard"
              ? "Close to Dashboard"
              : "Back to Inspect View",
          shortcut: hint("back"),
          action: back,
        },
      ],
      Edit: () => {
        const ls = editor.layerState();
        return [
          { label: "Undo", shortcut: hint("undo"), disabled: !editor.canUndo(), action: editor.undo },
          { label: "Redo", shortcut: hint("redo"), disabled: !editor.canRedo(), action: editor.redo },
          { type: "separator" },
          { label: "Cut", action: editor.cutLayer },
          { label: "Copy Layer / Selection", shortcut: hint("copyLayer"), action: editor.copyLayer },
          { label: "Paste as New Layer", shortcut: hint("pasteLayer"), disabled: !ls.canAdd, action: editor.pasteLayer },
          { label: "Clear Layer / Selection", action: editor.clearLayerOrSelection },
          { type: "separator" },
          { label: "New Layer", shortcut: hint("layerNew"), disabled: !ls.canAdd, action: editor.newLayer },
          { label: "Duplicate Layer", disabled: !ls.canAdd, action: editor.duplicateLayer },
          { label: "Delete Layer", shortcut: hint("layerDelete"), disabled: !ls.canDelete, action: editor.deleteLayer },
          { label: "Merge Down", shortcut: hint("mergeDown"), disabled: !ls.canMergeDown, action: editor.mergeDown },
          { label: "Merge Up", shortcut: hint("mergeUp"), disabled: !ls.canMergeUp, action: editor.mergeUp },
          { type: "separator" },
          { label: "Mirror Horizontal", shortcut: hint("mirrorH"), action: () => editor.mirrorLayer("horizontal") },
          { label: "Mirror Vertical", shortcut: hint("mirrorV"), action: () => editor.mirrorLayer("vertical") },
          { type: "separator" },
          { label: "Select All", shortcut: "Ctrl+A", action: editor.selectAll },
          { label: "Deselect", shortcut: hint("deselect"), disabled: !editor.hasSelection(), action: editor.deselect },
          { label: "Transform Layer", shortcut: hint("toolTransform"), action: () => editor.selectTool("transform") },
          { label: "Effects (FX)…", shortcut: hint("effects"), action: editor.openFx },
        ];
      },
      View: () => {
        const appS = getSettings();
        const panels = editor.panelsState();
        const guideMeta = GUIDE_MODES.find((g) => g.mode === appS.canvas.compositionGuide)!;
        return [
          { label: "Zoom In", shortcut: "=", action: () => editor.zoomBy(1.25) },
          { label: "Zoom Out", shortcut: "-", action: () => editor.zoomBy(0.8) },
          { label: "Fit to Window", shortcut: "0", action: editor.fitView },
          { label: "Actual Size (100%)", shortcut: "Shift+0", action: editor.actualSize },
          { type: "separator" },
          { label: "Rotate Left 15°", shortcut: "Shift+←", action: () => editor.rotateBy(-15) },
          { label: "Rotate Right 15°", shortcut: "Shift+→", action: () => editor.rotateBy(15) },
          { label: "Reset Rotation (0°)", shortcut: "Shift+↑", action: editor.resetRotation },
          { label: "Flip Canvas View (Preview)", checked: editor.isViewFlipped(), action: editor.toggleFlipView },
          { type: "separator" },
          {
            label: "Canvas Grid Overlay",
            checked: appS.canvas.gridEnabled,
            action: () => updateSettings((d) => (d.canvas.gridEnabled = !d.canvas.gridEnabled)),
          },
          {
            label: "Pixel Grid (Zoomed)",
            checked: appS.canvas.pixelGridAt > 0,
            action: () => updateSettings((d) => (d.canvas.pixelGridAt = d.canvas.pixelGridAt > 0 ? 0 : 8)),
          },
          {
            label: `Composition Guide: ${guideMeta.label}`,
            checked: appS.canvas.compositionGuide !== "none",
            action: () =>
              updateSettings((d) => {
                const i = GUIDE_MODES.findIndex((g) => g.mode === d.canvas.compositionGuide);
                d.canvas.compositionGuide = GUIDE_MODES[(i + 1) % GUIDE_MODES.length].mode;
              }),
          },
          {
            label: "Show Zoom & Rotation Bar",
            checked: appS.appearance.showViewBar,
            action: () => updateSettings((d) => (d.appearance.showViewBar = !d.appearance.showViewBar)),
          },
          { label: "Next Paper Background", shortcut: hint("background"), action: editor.cycleBackground },
          ...(editor.hasAnimation()
            ? [{ label: "Onion Skin", shortcut: hint("onionSkin"), checked: panels.onion, action: editor.toggleOnion }]
            : []),
          { type: "separator" },
          { label: "Fullscreen", checked: Boolean(document.fullscreenElement), action: toggleFullscreen },
        ];
      },
      Window: () => {
        const appS = getSettings();
        const panels = editor.panelsState();
        return [
          { label: "Tools Settings Panel", shortcut: hint("toolPanel"), checked: panels.tools, action: editor.toggleToolsPanel },
          { label: "Brush Library", shortcut: hint("brushLibrary"), checked: panels.library, action: editor.toggleLibrary },
          { label: "Layers Panel", shortcut: hint("layersPanel"), checked: panels.layers, action: editor.toggleLayersPanel },
          { label: "Assist & Shape Brush", checked: panels.assist, action: editor.toggleAssistPanel },
          ...(editor.hasAnimation()
            ? [
                {
                  label: "Animation Timeline",
                  checked: appS.workspace.showTimeline,
                  action: () => updateSettings((d) => (d.workspace.showTimeline = !d.workspace.showTimeline)),
                },
              ]
            : []),
          { type: "separator" },
          { label: "Focus Mode (Hide Sidebars)", shortcut: hint("bothPanels"), checked: panels.focus, action: editor.toggleFocusMode },
          {
            label: "Left-Handed Layout Flip",
            checked: appS.workspace.leftHanded,
            action: () => updateSettings((d) => (d.workspace.leftHanded = !d.workspace.leftHanded)),
          },
          {
            label: "Palm Rejection (Stylus Only)",
            checked: appS.touch.palmRejection,
            action: () => updateSettings((d) => (d.touch.palmRejection = !d.touch.palmRejection)),
          },
          { type: "separator" },
          { label: "Reset Workspace Panels & View", action: editor.resetWorkspace },
          { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
        ];
      },
      Help: makeHelpMenu,
    };

    const topbar = createTopbar({
      title: activeDrawing.name,
      actions: [fit, share],
      onBack: back,
      menus: editorMenus,
      collabBar: editor.collabBar,
      saveStatus: true,
    });
    app.replaceChildren(topbar, screen.element);
    bindCommonKeys(back);
  };

  if (drawing.collab) {
    let aborted = false;
    const loadingMain = document.createElement("main");
    loadingMain.className = "collab-auth-gate";
    const card = document.createElement("div");
    card.className = "collab-auth-card";
    const msg = document.createElement("p");
    msg.className = "note";
    msg.textContent = "Syncing latest Collab canvas & frames…";
    card.append(msg);
    loadingMain.append(card);
    screen = {
      element: loadingMain,
      dispose: () => {
        aborted = true;
      },
    };
    const loadingBar = createTopbar({
      title: drawing.name,
      actions: [],
      onBack: () => swap(backRoute),
      saveStatus: true,
    });
    app.replaceChildren(loadingBar, loadingMain);
    bindCommonKeys(() => swap(backRoute));

    void fetchCollabSnapshot(drawing.collab.roomId)
      .then((bundle) => applyCollabBundleToLibrary(bundle, drawing.collab!, drawing.id))
      .then(() => {
        if (aborted) return;
        const fresh = loadItems().filter(isDrawing).find((d) => d.id === drawing.id) ?? drawing;
        mountEditor(fresh);
      })
      .catch(() => {
        if (aborted) return;
        showNote("Opened cached local copy — reconnecting live sync");
        mountEditor(drawing);
      });
    return;
  }

  mountEditor(drawing);
}

function showGallery(items: Item[], folderId: string, scrollTop: number): void {
  const folder = items.filter(isFolder).find((item) => item.id === folderId);
  const drawings = items.filter(isDrawing);
  const count = folder
    ? drawings.filter((drawing) => drawing.folderId === folder.id).length
    : drawings.length;
  const name = folder?.name ?? "Dashboard";

  const newDrawing = () =>
    openNewDrawingDialog(nextDrawingName(folder?.id), ({ name, width, height, background }) => {
      addBlankDrawing(width, height, folder?.id, name, background);
      render();
    });
  const newFolder = folder
    ? undefined
    : () =>
        openNameDialog({
          title: "New folder",
          label: "Folder name",
          fallback: untitledName(items.filter(isFolder)),
          onConfirm: (folderName) => {
            addFolder(folderName);
            render();
          },
        });
  const importProject = () => {
    pickImages()
      .then((files) => importProjects(files, folder?.id))
      .catch((error) => showProblem("Couldn't import.", error));
  };
  const newAnimation = () =>
    openNewDrawingDialog(
      nextDrawingName(folder?.id),
      (details) => {
        createAnimation(details, folder?.id)
          .then((id) => go(`edit/${id}`))
          .catch((error) => showProblem("Couldn't make the animation.", error));
      },
      true,
    );
  const importVideo = () => openVideoImport(folder?.id, (id) => go(`edit/${id}`), showProblem);
  const importFolder = () =>
    void openFolderImport((newFolderId) => go(newFolderId), showProblem);
  const newMenu = createNewMenu({
    onNewAnimation: newAnimation,
    onImportVideo: importVideo,
    onImportFolder: importFolder,
    onNewDrawing: newDrawing,
    onNewFolder: newFolder,
    onImport: importProject,
    onJoinCollab: () => openJoinCollab(folder?.id),
  });
  const info = createInfoToggle({ name, storageBytes: storageBytes(folder?.id), artworks: count });

  // What is on screen, and so can be ticked.
  const shown = items.filter((item) =>
    isDrawing(item) ? item.folderId === folder?.id : !folder,
  );
  const toggleSelecting = () => {
    setSelecting(!selecting());
    render();
  };
  const selectButton = topbarButton(
    "Select several",
    SELECT_ICON,
    "selectMode",
    toggleSelecting,
  );
  selectButton.setAttribute("aria-pressed", String(selecting()));
  const actions = selectionActions(items, folder?.id);

  const installButton = pwa.createTopbarButton();
  const shownCount = getSettings().general.showCountInTitle ? count : 0;
  const galleryMenus: MenuBuilders = {
    File: () => [
      { label: "New Drawing…", shortcut: hint("newDrawing"), action: newDrawing },
      { label: "New Animation…", shortcut: hint("newAnimation"), action: newAnimation },
      { label: "New Folder…", shortcut: hint("newFolder"), disabled: !newFolder, action: () => newFolder?.() },
      { type: "separator" },
      { label: "Import Image / Project…", shortcut: hint("importProject"), action: importProject },
      { label: "Import Video / GIF…", shortcut: hint("importVideo"), action: importVideo },
      { label: "Import Folder…", action: importFolder },
      { label: "Join Collab by Code…", action: () => openJoinCollab(folder?.id) },
      { type: "separator" },
      {
        label: `${folder ? "Folder" : "Library"} Info…`,
        shortcut: hint("info"),
        action: () =>
          showInfoDialog(name, [
            ["Artworks", String(count)],
            ["Storage Used", formatBytes(storageBytes(folder?.id))],
          ]),
      },
      { type: "separator" },
      { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog() },
      ...(folder ? [{ label: "Back to Dashboard", shortcut: hint("leaveFolder"), action: () => go("") }] : []),
    ],
    Edit: () => {
      const selCount = selectedIds().length;
      return [
        { label: "Select Multiple", shortcut: hint("selectMode"), checked: selecting(), action: toggleSelecting },
        {
          label: "Select All",
          shortcut: "Ctrl+A",
          disabled: shown.length === 0,
          action: () => {
            if (!selecting()) setSelecting(true);
            selectAll(shown.map((item) => item.id));
            render();
          },
        },
        { type: "separator" },
        { label: "Group Selected into Folder…", disabled: !selecting() || selCount === 0, action: actions.newFolder },
        ...(folder
          ? [{ label: "Move Selected to Dashboard", disabled: !selecting() || selCount === 0, action: actions.moveOut }]
          : []),
        { label: "Delete Selected…", shortcut: hint("remove"), disabled: !selecting() || selCount === 0, action: actions.remove },
        { type: "separator" },
        { label: "Preferences / Settings…", shortcut: hint("settings"), action: () => openSettingsDialog("general") },
      ];
    },
    View: () => {
      const appS = getSettings();
      const setDensity = (dVal: GalleryDensity) =>
        updateSettings((draft) => (draft.general.galleryDensity = dVal));
      const setSort = (sVal: GallerySort) => {
        updateSettings((draft) => (draft.general.gallerySort = sVal));
        render();
      };
      return [
        { label: "Cards: Compact", checked: appS.general.galleryDensity === "compact", action: () => setDensity("compact") },
        { label: "Cards: Medium", checked: appS.general.galleryDensity === "medium", action: () => setDensity("medium") },
        { label: "Cards: Large", checked: appS.general.galleryDensity === "large", action: () => setDensity("large") },
        { type: "separator" },
        { label: "Sort: Custom Drag Order", checked: appS.general.gallerySort === "custom", action: () => setSort("custom") },
        { label: "Sort: Recently Edited", checked: appS.general.gallerySort === "updated", action: () => setSort("updated") },
        { label: "Sort: Newest Created", checked: appS.general.gallerySort === "created", action: () => setSort("created") },
        { label: "Sort: Name (A → Z)", checked: appS.general.gallerySort === "name-asc", action: () => setSort("name-asc") },
        { label: "Sort: Resolution (Largest)", checked: appS.general.gallerySort === "largest", action: () => setSort("largest") },
        { type: "separator" },
        {
          label: "Quick Edit (Click Opens Canvas)",
          checked: appS.general.quickEdit,
          action: () => {
            const next = !appS.general.quickEdit;
            updateSettings((draft) => (draft.general.quickEdit = next));
            showNote(next ? "Quick Edit enabled" : "Quick Edit disabled");
          },
        },
        { label: "Fullscreen", checked: Boolean(document.fullscreenElement), action: toggleFullscreen },
      ];
    },
    Window: () => [
      { label: "Settings…", shortcut: hint("settings"), action: () => openSettingsDialog("general") },
      { label: "Appearance & Theme…", action: () => openSettingsDialog("appearance") },
      { label: "Touch, Stylus & Gestures…", action: () => openSettingsDialog("touch") },
      { label: "Storage & Backups…", action: () => openSettingsDialog("export") },
      ...(pwa && !pwa.isStandalone()
        ? [
            { type: "separator" } as const,
            { label: "Install Vivid Studio…", action: () => pwa.openInstaller() },
          ]
        : []),
    ],
    Help: makeHelpMenu,
  };
  const topbar = createTopbar({
    title: dashboardTitle(name, shownCount),
    actions: [
      ...(installButton ? [installButton] : []),
      selectButton,
      newMenu,
      info,
    ],
    onBack: folder ? () => go("") : undefined,
    menus: galleryMenus,
    workspaceSwitch: folder
      ? undefined
      : {
          active: "dashboard",
          onDashboard: () => {},
          onCatalogue: () => go("catalogue"),
        },
    onAccountClick: handleAccountTopbarClick,
  });
  const dashboard = createDashboard({
    items,
    folderId: folder?.id,
    onOpenFolder: go,
    onOpenDrawing: (id) => go(getSettings().general.quickEdit ? `edit/${id}` : `view/${id}`),
    onInspectDrawing: (id) => go(`view/${id}`),
    onRename: renameWithDialog,
    onDelete: deleteWithDialog,
    onCollab: (d) => openCollabFor(d),
    onRoomsRemoved: (ids) => {
      ids.forEach((id) => deleteItem(id, false));
      render();
    },
    onReorder: (ids) => {
      reorderItems(ids);
      render();
    },
    onDropInto: (drawingIds, target) => {
      drawingIds.forEach((id) => moveDrawing(id, target || undefined));
      render();
    },
  });

  app.replaceChildren(topbar, dashboard);
  const installBanner = pwa.createDashboardBanner();
  if (installBanner) topbar.after(installBanner);
  if (selecting()) {
    topbar.after(
      createSelectionBar({
        items: shown,
        inFolder: Boolean(folder),
        onNewFolder: actions.newFolder,
        onMoveOut: actions.moveOut,
        onDelete: actions.remove,
        onDone: toggleSelecting,
      }),
    );
  }
  dashboard.scrollTop = scrollTop;

  const leave = folder ? () => go("") : undefined;
  bindCommonKeys(leave);
  bindDashboardKeys(
    {
      items,
      folderId: folder?.id,
      onNewDrawing: newDrawing,
      onNewFolder: newFolder,
      onImport: importProject,
      onNewAnimation: newAnimation,
      onImportVideo: importVideo,
      onInfo: () => info.querySelector<HTMLElement>(".icon-button")!.click(),
      onLeave: leave,
      onRename: renameWithDialog,
      onDelete: deleteWithDialog,
      onChanged: render,
      onSelectMode: toggleSelecting,
      selection: actions,
    },
    keys.signal,
  );
}

/** What can be done with everything ticked. Selecting ends once it is done. */
function selectionActions(items: Item[], folderId?: string) {
  const ticked = () => {
    const ids = new Set(selectedIds());
    return items.filter((item) => ids.has(item.id));
  };
  const finish = () => {
    setSelecting(false);
    render();
  };
  return {
    newFolder: () => {
      const drawings = ticked().filter(isDrawing);
      if (!drawings.length) return;
      openNameDialog({
        title: "New folder",
        label: "Folder name",
        fallback: untitledName(items.filter(isFolder)),
        onConfirm: (name) => {
          const folder = addFolder(name);
          drawings.forEach((drawing) => moveDrawing(drawing.id, folder));
          finish();
        },
      });
    },
    moveOut: () => {
      if (!folderId) return;
      ticked().forEach((item) => moveDrawing(item.id));
      finish();
    },
    remove: () => {
      const doomed = ticked();
      if (!doomed.length) return;
      const ids = new Set(doomed.map((item) => item.id));
      const inside = items
        .filter(isDrawing)
        .filter((drawing) => drawing.folderId && ids.has(drawing.folderId)).length;
      openDeleteManyDialog(doomed, inside, (withContents) => {
        doomed.forEach((item) => {
          if (isDrawing(item)) removeDrawingRecord(item);
          else deleteItem(item.id, withContents);
        });
        finish();
      });
    },
  };
}

/** Makes a drawing of each picture, in the folder that was open. */
async function importProjects(files: File[], folderId?: string): Promise<void> {
  if (!files.length) return;
  showNote("Importing…");
  const failed: string[] = [];
  let shrunk = false;
  for (const file of files) {
    try {
      shrunk = (await importImage(file, folderId)).shrunk || shrunk;
    } catch (error) {
      console.error(error);
      failed.push(file.name);
    }
  }
  // Only redraw if the dashboard or a folder is still what's showing.
  if (!location.hash.includes("/")) render();
  const made = files.length - failed.length;
  if (failed.length) {
    showProblem("Couldn't read as a picture:", failed.join(", "));
  } else {
    showNote(
      `Imported ${made === 1 ? "1 project" : `${made} projects`}` +
        (shrunk ? " (shrunk to fit 8192 pixels)" : ""),
    );
  }
}

let pwa: PwaController;

function showProblem(message: string, error: unknown): void {
  console.error(error);
  const content = document.createElement("div");
  content.className = "text-field";
  content.textContent = `${message} ${error instanceof Error ? error.message : String(error)}`;
  openModal({ title: "Problem", content, onConfirm: () => {} });
}

const isGalleryHash = () =>
  !location.hash || (!location.hash.includes("/") && location.hash !== "#catalogue");

async function start(): Promise<void> {
  applySettingsToDocument();
  const initialUser = await loadSession();
  await initializeAccountLibrary(initialUser, (error) =>
    showProblem("Your last change couldn't be saved.", error),
  );
  initCatalogueNotificationPoller();
  onFrameSaveError((error) => showProblem("A frame couldn't be saved.", error));
  const recovered = await recoverUnsavedCheckpoints();
  if (recovered > 0) {
    showNote(`Recovered ${recovered === 1 ? "unsaved artwork" : `${recovered} unsaved artworks`} from last session`);
  }
  window.addEventListener("hashchange", () => {
    setSelecting(false);
    app.replaceChildren(); // a different view starts scrolled to the top
    render();
  });
  onAccountChange(() => {
    if (!location.hash.startsWith("#catalogue") && !location.hash.startsWith("#profile")) {
      render();
    }
  });
  subscribeSettings(() => {
    if (isGalleryHash()) render();
  });
  seedTestArtworks();
  initAutoUpdater();
  window.vividDesktop?.onNavigateRoute((route) => go(route));
  window.vividDesktop?.onCheckUpdatesMenu(() => void checkForUpdatesNow(true));
  pwa = setupPwa();
  pwa.onChange(() => {
    if (isGalleryHash()) render();
  });
  if (getSettings().general.resumeLastView && !location.hash) {
    const last = loadLastRoute();
    if (last && last !== "#") location.replace(last);
  }
  render();
}

// Nothing is shown or saved if the library can't be read, so it can't be overwritten.
start().catch((error) => showProblem("Vivid couldn't open your drawings.", error));
