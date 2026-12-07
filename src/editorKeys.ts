// What each shortcut does on the canvas screen.
import { bindHotkeys, isTyping, type HotkeyId } from "./hotkeys";
import type { createLayerPanel } from "./layerPanel";
import type { LayerStack } from "./layerStack";
import { saveColour } from "./saved";
import type { createTextControls } from "./textControls";
import type { TextTool } from "./textTool";
import type { ToolPanel } from "./toolPanel";
import type { Tool, ToolSettings } from "./toolSettings";
import type { Transform } from "./transform";

const ZOOM_STEP = 1.25;
const TURN_STEP = 15;
const BACKGROUNDS = ["white", "light", "dark"];

export interface EditorKeyTargets {
  settings: ToolSettings;
  stack: LayerStack;
  tools: ToolPanel;
  layers: ReturnType<typeof createLayerPanel>;
  transform: Transform;
  text: TextTool;
  textControls: ReturnType<typeof createTextControls>;
  /** Whether a stroke is being drawn right now. */
  busy: () => boolean;
  undo: () => void;
  redo: () => void;
  deselect: () => void;
  openExport: () => void;
  openFx: () => void;
  copyLayer: () => void;
  pasteLayer: () => void;
  selectAll: () => void;
  /** Only when animating. */
  animation?: {
    play: () => void;
    /** Moves along the timeline, or to the start for null. */
    go: (by: number | null) => void;
    add: () => void;
    duplicate: () => void;
    copy: () => void;
    paste: () => void;
    remove: () => void;
    onion: () => void;
  };
  view: {
    zoomBy: (factor: number) => void;
    fit: () => void;
    actualSize: () => void;
    rotateBy: (degrees: number) => void;
    upright: () => void;
  };
}

const TOOL_KEYS: [HotkeyId, Tool][] = [
  ["toolBrush", "brush"],
  ["toolEraser", "eraser"],
  ["toolSmudge", "smudge"],
  ["toolBlur", "blur"],
  ["toolLiquify", "liquify"],
  ["toolLasso", "lasso"],
  ["toolTransform", "transform"],
  ["toolText", "text"],
  ["toolFill", "fill"],
  ["toolPicker", "picker"],
];

const ARROW_STEPS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function bindEditorKeys(targets: EditorKeyTargets, signal: AbortSignal): void {
  const { settings, stack, tools, layers, transform, text, textControls, view } = targets;
  const pending = () => transform.pending();

  /** Runs only when the drawing is free to change. */
  const free = (action: () => void) => () => {
    if (pending() || targets.busy()) return;
    action();
  };
  /** A change to the layers, after finishing any text being typed. */
  const onLayers = (action: () => void) =>
    free(() => {
      text.commit();
      action();
    });
  const stepLayer = (by: number) => {
    const list = stack.layers();
    const next = list[list.indexOf(stack.active()!) + by];
    if (next) stack.select(next.id);
  };
  const moveLayer = (by: number) => {
    const before = stack.layers();
    const current = stack.active()!;
    const index = before.indexOf(current) + by;
    if (index < 0 || index >= before.length) return;
    stack.reorder(current.id, index);
    stack.endReorder(before);
  };

  const nudge = (distance: number) => (event: KeyboardEvent) => {
    if (settings.tool !== "transform" || settings.transform.mode !== "scale") return false;
    const [x, y] = ARROW_STEPS[event.key];
    const placed = transform.placement();
    transform.place({ x: placed.x + x * distance, y: placed.y + y * distance });
  };
  const inTransform = (action: () => void) => () => {
    if (settings.tool !== "transform") return false;
    action();
  };
  /** Text shortcuts apply while the text tool is in hand. */
  const inText = (action: () => void) => () => {
    if (settings.tool !== "text") return false;
    action();
  };

  const { animation } = targets;
  /** A shortcut that means nothing unless there is a timeline. */
  const animating = (action: (keys: NonNullable<typeof animation>) => void) => () => {
    if (!animation) return false;
    action(animation);
  };

  bindHotkeys(
    {
      // Transform comes first, so Enter, Escape and the arrows are its own while in use.
      confirm: () => (pending() ? transform.confirm() : false),
      cancel: () => (pending() ? transform.cancel() : false),
      libraryClose: () => (tools.libraryOpen() ? tools.toggleLibrary() : false),
      brushLibrary: free(() => tools.toggleLibrary()),
      brushFavourite: () => tools.favouriteBrush(),
      brushPrevious: free(() => tools.stepBrush(-1)),
      brushNext: free(() => tools.stepBrush(1)),
      nudge: nudge(1),
      nudgeBig: nudge(10),
      repeat: inTransform(() => {
        if (transform.canRepeat()) transform.setRepeating(!transform.repeating());
      }),
      target: inTransform(() => {
        if (pending()) return;
        settings.transform.target = settings.transform.target === "layer" ? "canvas" : "layer";
        transform.update(true);
      }),
      frame: inTransform(() => {
        if (pending()) return;
        settings.transform.aroundObject = !settings.transform.aroundObject;
        transform.update(true);
      }),

      // While a transform is unconfirmed, Undo means Cancel.
      undo: () => (pending() ? transform.cancel() : targets.undo()),
      redo: free(targets.redo),
      save: () => stack.save(),
      exportImage: () => targets.openExport(),
      // Holding the keys down must not paste a pile of layers.
      copyLayer: (event) => (event.repeat ? undefined : targets.copyLayer()),
      pasteLayer: (event) => (event.repeat ? undefined : targets.pasteLayer()),
      selectAll: free(() => {
        targets.selectAll();
        tools.selectTool("lasso");
      }),
      deselect: free(targets.deselect),

      ...Object.fromEntries(
        TOOL_KEYS.map(([id, tool]) => [id, free(() => tools.selectTool(tool))]),
      ),

      option: (event) => {
        const choice = Number(event.code.slice(-1)) - 1;
        if (settings.tool === "transform") {
          const mode = (["scale", "perspective", "mesh"] as const)[choice];
          if (!mode || pending()) return false;
          settings.transform.mode = mode;
          transform.update(true);
          return;
        }
        return tools.chooseOption(choice) ? undefined : false;
      },
      sizeDown: () => tools.changeSize(-2),
      sizeUp: () => tools.changeSize(2),
      sizeDownBig: () => tools.changeSize(-20),
      sizeUpBig: () => tools.changeSize(20),
      amountDown: () => tools.changeAmount(-10),
      amountUp: () => tools.changeAmount(10),
      smoothingDown: () => tools.changeSmoothing(-1),
      smoothingUp: () => tools.changeSmoothing(1),
      pressure: () => tools.togglePressure(),
      black: () => tools.setColour("#000000"),
      white: () => tools.setColour("#ffffff"),
      typeColour: free(() => tools.focusColour()),
      saveColour: () => saveColour(settings.colour),

      toolPanel: free(() => tools.togglePanel()),
      layersPanel: free(() => layers.setShown(settings.layersHidden)),
      bothPanels: free(() => {
        const show = settings.panelHidden && settings.layersHidden;
        if (settings.panelHidden === show) tools.togglePanel();
        layers.setShown(show);
      }),

      zoomIn: () => view.zoomBy(ZOOM_STEP),
      zoomOut: () => view.zoomBy(1 / ZOOM_STEP),
      zoomFit: view.fit,
      zoomActual: view.actualSize,
      rotateLeft: () => view.rotateBy(-TURN_STEP),
      rotateRight: () => view.rotateBy(TURN_STEP),
      rotateReset: view.upright,

      layerNew: onLayers(stack.add),
      layerDelete: onLayers(stack.remove),
      mergeDown: onLayers(() => stack.merge(-1)),
      mergeUp: onLayers(() => stack.merge(1)),
      layerAbove: onLayers(() => stepLayer(1)),
      layerBelow: onLayers(() => stepLayer(-1)),
      layerRaise: onLayers(() => moveLayer(1)),
      layerLower: onLayers(() => moveLayer(-1)),
      layerHide: onLayers(() => {
        const current = stack.active();
        if (current) stack.setVisible(current, !current.visible);
      }),
      layerFainter: onLayers(() => stack.setOpacity((stack.active()?.opacity ?? 100) - 10)),
      layerStronger: onLayers(() => stack.setOpacity((stack.active()?.opacity ?? 100) + 10)),
      mirrorH: onLayers(() => stack.mirror("horizontal")),
      mirrorV: onLayers(() => stack.mirror("vertical")),
      effects: free(targets.openFx),
      background: onLayers(() => {
        const next = BACKGROUNDS[(BACKGROUNDS.indexOf(stack.background()) + 1) % 3];
        stack.setBackground(next);
      }),

      textLeft: inText(() => text.restyle({ align: "left" })),
      textCentre: inText(() => text.restyle({ align: "center" })),
      textRight: inText(() => text.restyle({ align: "right" })),
      textVertical: inText(() => text.restyle({ vertical: !text.style().vertical })),
      textBigger: inText(() => text.restyle({ size: Math.min(2000, text.style().size + 4) })),
      textSmaller: inText(() => text.restyle({ size: Math.max(4, text.style().size - 4) })),
      textFont: inText(() => {
        tools.showSettings();
        textControls.openFonts();
      }),
      textFavourite: inText(() => textControls.toggleFavourite()),
      textDuplicate: inText(text.duplicate),
      textCopy: inText(text.copy),
      textPaste: inText(text.paste),
      textDelete: inText(text.remove),
      textFlipH: inText(() => text.flip("horizontal")),
      textFlipV: inText(() => text.flip("vertical")),

      framePlay: animating((keys) => keys.play()),
      framePrevious: animating((keys) => keys.go(-1)),
      frameNext: animating((keys) => keys.go(1)),
      frameFirst: animating((keys) => keys.go(null)),
      frameNew: animating((keys) => keys.add()),
      frameDuplicate: animating((keys) => keys.duplicate()),
      frameCopy: animating((keys) => keys.copy()),
      framePaste: animating((keys) => keys.paste()),
      frameDelete: animating((keys) => keys.remove()),
      onionSkin: animating((keys) => keys.onion()),
    },
    signal,
  );

  // Left alone, releasing Alt would move the keyboard to the browser's own menu.
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.key === "Alt" && !isTyping(event.target)) event.preventDefault();
    },
    { signal },
  );
}
