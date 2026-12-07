// Reusable interactive widgets & field renderers for the Effects (FX) adjustment popup.
import {
  GRADATION_PRESETS,
  TONE_CURVE_PRESETS,
  type FxField,
  type FxParams,
} from "./fxCatalog";
import { buildCurveLut, clamp, hexFromRgb } from "./fxShared";
import { EYEDROPPER_ICON } from "./icons";

export interface HistogramSet {
  rgb: Float32Array;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

const CHANNEL_COLORS: Record<string, string> = {
  rgb: "#e6e6e6",
  r: "#ff5c5c",
  g: "#5ce07e",
  b: "#5aa7ff",
};

function makeNumberRow(
  label: string,
  min: number,
  max: number,
  step: number,
  unit: string,
  initial: number,
  onChange: (value: number) => void,
) {
  const row = document.createElement("div");
  row.className = "fx-slider-row";

  const top = document.createElement("div");
  top.className = "fx-slider-top";
  const name = document.createElement("span");
  name.className = "fx-field-label";
  name.textContent = label;

  const boxWrap = document.createElement("span");
  boxWrap.className = "fx-num-wrap";
  const box = document.createElement("input");
  box.type = "text";
  box.inputMode = "decimal";
  box.className = "fx-num-box";
  box.setAttribute("aria-label", `${label} value`);
  boxWrap.append(box);
  if (unit) {
    const suffix = document.createElement("span");
    suffix.className = "fx-unit";
    suffix.textContent = unit.trim();
    boxWrap.append(suffix);
  }
  top.append(name, boxWrap);

  const controls = document.createElement("div");
  controls.className = "fx-slider-bar";
  const minus = document.createElement("button");
  minus.type = "button";
  minus.className = "fx-step";
  minus.textContent = "−";
  minus.setAttribute("aria-label", `Decrease ${label}`);

  const range = document.createElement("input");
  range.type = "range";
  range.min = String(min);
  range.max = String(max);
  range.step = String(step);
  range.setAttribute("aria-label", label);

  const plus = document.createElement("button");
  plus.type = "button";
  plus.className = "fx-step";
  plus.textContent = "+";
  plus.setAttribute("aria-label", `Increase ${label}`);
  controls.append(minus, range, plus);

  const formatVal = (v: number) => (step < 1 ? v.toFixed(step <= 0.05 ? 2 : 1) : String(Math.round(v)));
  const sync = (v: number) => {
    const clamped = clamp(v, min, max);
    range.value = String(clamped);
    box.value = formatVal(clamped);
  };
  const commit = (v: number) => {
    const snapped = clamp(Math.round(v / step) * step, min, max);
    const clean = Number(snapped.toFixed(3));
    sync(clean);
    onChange(clean);
  };

  sync(initial);
  range.addEventListener("input", () => commit(range.valueAsNumber));
  minus.addEventListener("click", () => commit(Number(range.value) - step));
  plus.addEventListener("click", () => commit(Number(range.value) + step));
  box.addEventListener("focus", () => box.select());
  box.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      box.blur();
    }
  });
  box.addEventListener("change", () => {
    const parsed = Number.parseFloat(box.value);
    if (Number.isFinite(parsed)) commit(parsed);
    else sync(range.valueAsNumber);
  });

  row.append(top, controls);
  return { element: row, sync };
}

function drawHistogram(
  context: CanvasRenderingContext2D,
  w: number,
  h: number,
  bins: Float32Array,
  color: string,
): void {
  context.fillStyle = color;
  context.globalAlpha = 0.24;
  context.beginPath();
  context.moveTo(0, h);
  for (let i = 0; i < 256; i++) {
    const x = (i / 255) * w;
    const y = h - bins[i] * (h - 6);
    context.lineTo(x, y);
  }
  context.lineTo(w, h);
  context.closePath();
  context.fill();
  context.globalAlpha = 1;
}

/** Interactive RGB/R/G/B cubic spline editor widget for Tone Curve FX. */
export function createToneCurveWidget(
  params: FxParams,
  hist: HistogramSet | null,
  onChange: () => void,
): { element: HTMLElement; refresh: () => void } {
  const wrap = document.createElement("div");
  wrap.className = "fx-widget fx-curve-widget";

  const curves = params.curves as Record<string, [number, number][]>;
  const getChannel = () => (typeof params.channel === "string" ? params.channel : "rgb");
  const getPoints = (): [number, number][] => (curves[getChannel()] ??= [[0, 0], [1, 1]]);

  const topRow = document.createElement("div");
  topRow.className = "fx-widget-row";

  const chBar = document.createElement("div");
  chBar.className = "segmented fx-segmented";
  const chButtons = (["rgb", "r", "g", "b"] as const).map((ch) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = ch === "rgb" ? "RGB" : ch.toUpperCase();
    btn.addEventListener("click", () => {
      params.channel = ch;
      refresh();
    });
    chBar.append(btn);
    return { ch, btn };
  });

  const preset = document.createElement("select");
  preset.className = "fx-select fx-preset-select";
  preset.setAttribute("aria-label", "Curve preset");
  for (const [id, info] of Object.entries(TONE_CURVE_PRESETS)) {
    preset.add(new Option(info.label, id));
  }
  preset.addEventListener("change", () => {
    const found = TONE_CURVE_PRESETS[preset.value];
    if (!found) return;
    curves[getChannel()] = found.points.map(([x, y]) => [x, y]);
    params.preset = preset.value;
    draw();
    onChange();
  });
  topRow.append(chBar, preset);

  const canvas = document.createElement("canvas");
  canvas.className = "fx-curve-canvas";
  canvas.width = 256;
  canvas.height = 176;
  const ctx = canvas.getContext("2d")!;

  const hint = document.createElement("p");
  hint.className = "setting-hint";
  hint.textContent = "Drag points to bend tonal curve. Tap empty area to add a knot; double-tap a middle knot to remove it.";

  let activeIdx = -1;

  const draw = () => {
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#141414";
    ctx.fillRect(0, 0, w, h);

    const ch = getChannel();
    const bins = hist?.[ch as keyof HistogramSet] ?? hist?.rgb;
    if (bins) drawHistogram(ctx, w, h, bins, CHANNEL_COLORS[ch] ?? "#ddd");

    // 4x4 grid lines + diagonal reference
    ctx.strokeStyle = "#2b2b2b";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      const gx = (i / 4) * w;
      const gy = (i / 4) * h;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
    }
    ctx.stroke();

    ctx.strokeStyle = "#444";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(w, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    const pts = getPoints();
    const lut = buildCurveLut(pts);
    ctx.strokeStyle = CHANNEL_COLORS[ch] ?? "#fff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 256; i++) {
      const px = (i / 255) * w;
      const py = h - (lut[i] / 255) * h;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    for (let idx = 0; idx < pts.length; idx++) {
      const [x, y] = pts[idx];
      const px = x * w;
      const py = h - y * h;
      ctx.beginPath();
      ctx.arc(px, py, idx === activeIdx ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = idx === activeIdx ? "#4a90d9" : "#ffffff";
      ctx.fill();
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  };

  const toNorm = (e: PointerEvent): [number, number] => {
    const rect = canvas.getBoundingClientRect();
    const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const y = clamp(1 - (e.clientY - rect.top) / rect.height, 0, 1);
    return [x, y];
  };

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const [nx, ny] = toNorm(e);
    const pts = getPoints().sort((a, b) => a[0] - b[0]);
    curves[getChannel()] = pts;
    let found = -1;
    let bestD = 0.08;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - nx, pts[i][1] - ny);
      if (d < bestD) {
        bestD = d;
        found = i;
      }
    }
    if (found < 0 && pts.length < 12) {
      pts.push([nx, ny]);
      pts.sort((a, b) => a[0] - b[0]);
      found = pts.findIndex((p) => p[0] === nx && p[1] === ny);
    }
    activeIdx = found;
    canvas.setPointerCapture(e.pointerId);
    draw();
    onChange();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (activeIdx < 0 || !canvas.hasPointerCapture(e.pointerId)) return;
    const pts = getPoints();
    const [nx, ny] = toNorm(e);
    const minX = activeIdx === 0 ? 0 : pts[activeIdx - 1][0] + 0.02;
    const maxX = activeIdx === pts.length - 1 ? 1 : pts[activeIdx + 1][0] - 0.02;
    pts[activeIdx] = [activeIdx === 0 ? 0 : activeIdx === pts.length - 1 ? 1 : clamp(nx, minX, maxX), ny];
    draw();
    onChange();
  });

  const endDrag = () => {
    activeIdx = -1;
    draw();
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  canvas.addEventListener("dblclick", (e) => {
    const rect = canvas.getBoundingClientRect();
    const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp(1 - (e.clientY - rect.top) / rect.height, 0, 1);
    const pts = getPoints();
    for (let i = 1; i < pts.length - 1; i++) {
      if (Math.hypot(pts[i][0] - nx, pts[i][1] - ny) < 0.08) {
        pts.splice(i, 1);
        draw();
        onChange();
        break;
      }
    }
  });

  const refresh = () => {
    const ch = getChannel();
    for (const entry of chButtons) {
      entry.btn.setAttribute("aria-pressed", String(entry.ch === ch));
    }
    draw();
  };

  wrap.append(topRow, canvas, hint);
  refresh();
  return { element: wrap, refresh };
}

/** Interactive RGB/R/G/B histogram & sliders widget for Levels Adjustment FX. */
export function createLevelsWidget(
  params: FxParams,
  hist: HistogramSet | null,
  onChange: () => void,
): { element: HTMLElement; refresh: () => void } {
  const wrap = document.createElement("div");
  wrap.className = "fx-widget fx-levels-widget";

  type LevelSpec = { inBlack: number; gamma: number; inWhite: number; outBlack: number; outWhite: number };
  const all = params.levels as Record<string, LevelSpec>;
  const getCh = () => (typeof params.channel === "string" ? params.channel : "rgb");
  const spec = (): LevelSpec =>
    (all[getCh()] ??= { inBlack: 0, gamma: 1, inWhite: 255, outBlack: 0, outWhite: 255 });

  const chBar = document.createElement("div");
  chBar.className = "segmented fx-segmented";
  const chButtons = (["rgb", "r", "g", "b"] as const).map((ch) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = ch === "rgb" ? "RGB" : ch.toUpperCase();
    btn.addEventListener("click", () => {
      params.channel = ch;
      refresh();
    });
    chBar.append(btn);
    return { ch, btn };
  });

  const canvas = document.createElement("canvas");
  canvas.className = "fx-hist-canvas";
  canvas.width = 256;
  canvas.height = 84;
  const ctx = canvas.getContext("2d")!;

  const drawHist = () => {
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#141414";
    ctx.fillRect(0, 0, w, h);
    const ch = getCh();
    const bins = hist?.[ch as keyof HistogramSet] ?? hist?.rgb;
    if (bins) drawHistogram(ctx, w, h, bins, CHANNEL_COLORS[ch] ?? "#fff");

    const cur = spec();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, (cur.inBlack / 255) * w, h);
    ctx.fillRect((cur.inWhite / 255) * w, 0, w - (cur.inWhite / 255) * w, h);
    ctx.strokeStyle = "#e0a82e";
    ctx.lineWidth = 1.5;
    const bx = (cur.inBlack / 255) * w;
    const wx = (cur.inWhite / 255) * w;
    ctx.beginPath();
    ctx.moveTo(bx, 0);
    ctx.lineTo(bx, h);
    ctx.moveTo(wx, 0);
    ctx.lineTo(wx, h);
    ctx.stroke();
  };

  const inBlack = makeNumberRow("Input Black", 0, 253, 1, "", spec().inBlack, (v) => {
    spec().inBlack = Math.min(v, spec().inWhite - 2);
    drawHist();
    onChange();
  });
  const gamma = makeNumberRow("Midtone Gamma", 0.2, 4, 0.05, "", spec().gamma, (v) => {
    spec().gamma = v;
    onChange();
  });
  const inWhite = makeNumberRow("Input White", 2, 255, 1, "", spec().inWhite, (v) => {
    spec().inWhite = Math.max(v, spec().inBlack + 2);
    drawHist();
    onChange();
  });
  const outBlack = makeNumberRow("Output Black", 0, 255, 1, "", spec().outBlack, (v) => {
    spec().outBlack = v;
    onChange();
  });
  const outWhite = makeNumberRow("Output White", 0, 255, 1, "", spec().outWhite, (v) => {
    spec().outWhite = v;
    onChange();
  });

  const refresh = () => {
    const ch = getCh();
    for (const entry of chButtons) {
      entry.btn.setAttribute("aria-pressed", String(entry.ch === ch));
    }
    const s = spec();
    inBlack.sync(s.inBlack);
    gamma.sync(s.gamma);
    inWhite.sync(s.inWhite);
    outBlack.sync(s.outBlack);
    outWhite.sync(s.outWhite);
    drawHist();
  };

  wrap.append(
    chBar,
    canvas,
    inBlack.element,
    gamma.element,
    inWhite.element,
    outBlack.element,
    outWhite.element,
  );
  refresh();
  return { element: wrap, refresh };
}

/** Shadows / Midtones / Highlights tone selector + Cyan-Red / Magenta-Green / Yellow-Blue sliders. */
export function createColorBalanceWidget(
  params: FxParams,
  onChange: () => void,
): { element: HTMLElement; refresh: () => void } {
  const wrap = document.createElement("div");
  wrap.className = "fx-widget";

  const balance = params.balance as Record<string, [number, number, number]>;
  const getTone = () => (typeof params.tone === "string" ? params.tone : "midtones");
  const tuple = (): [number, number, number] => (balance[getTone()] ??= [0, 0, 0]);

  const toneBar = document.createElement("div");
  toneBar.className = "segmented fx-segmented";
  const tones = [
    { id: "shadows", label: "Shadows" },
    { id: "midtones", label: "Midtones" },
    { id: "highlights", label: "Highlights" },
  ];
  const toneButtons = tones.map(({ id, label }) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      params.tone = id;
      refresh();
    });
    toneBar.append(btn);
    return { id, btn };
  });

  const cr = makeNumberRow("Cyan ↔ Red", -100, 100, 1, "%", tuple()[0], (v) => {
    tuple()[0] = v;
    onChange();
  });
  const mg = makeNumberRow("Magenta ↔ Green", -100, 100, 1, "%", tuple()[1], (v) => {
    tuple()[1] = v;
    onChange();
  });
  const yb = makeNumberRow("Yellow ↔ Blue", -100, 100, 1, "%", tuple()[2], (v) => {
    tuple()[2] = v;
    onChange();
  });

  const lumLabel = document.createElement("label");
  lumLabel.className = "setting-check fx-check";
  const lumBox = document.createElement("input");
  lumBox.type = "checkbox";
  lumBox.checked = Boolean(params.preserveLum ?? true);
  lumBox.addEventListener("change", () => {
    params.preserveLum = lumBox.checked;
    onChange();
  });
  lumLabel.append(lumBox, "Preserve luminosity");

  const refresh = () => {
    const tone = getTone();
    for (const entry of toneButtons) {
      entry.btn.setAttribute("aria-pressed", String(entry.id === tone));
    }
    const t = tuple();
    cr.sync(t[0]);
    mg.sync(t[1]);
    yb.sync(t[2]);
    lumBox.checked = Boolean(params.preserveLum ?? true);
  };

  wrap.append(toneBar, cr.element, mg.element, yb.element, lumLabel);
  refresh();
  return { element: wrap, refresh };
}

/** Live multi-stop gradient bar + quick presets for Gradation Map FX. */
export function createGradationWidget(
  params: FxParams,
  onChange: () => void,
  onPresetApplied: () => void,
): { element: HTMLElement; refresh: () => void } {
  const wrap = document.createElement("div");
  wrap.className = "fx-widget";

  const bar = document.createElement("div");
  bar.className = "fx-gradient-bar";

  const presetRow = document.createElement("label");
  presetRow.className = "fx-select-row";
  const presetLabel = document.createElement("span");
  presetLabel.className = "fx-field-label";
  presetLabel.textContent = "Gradient Preset";
  const select = document.createElement("select");
  select.className = "fx-select";
  select.add(new Option("Custom", "custom"));
  for (const [id, info] of Object.entries(GRADATION_PRESETS)) {
    select.add(new Option(info.label, id));
  }
  select.addEventListener("change", () => {
    const p = GRADATION_PRESETS[select.value];
    params.preset = select.value;
    if (p) {
      params.shadowColor = p.shadow;
      params.midColor = p.mid;
      params.highColor = p.high;
      onPresetApplied();
      onChange();
    }
  });
  presetRow.append(presetLabel, select);

  const refresh = () => {
    const s = String(params.shadowColor || "#181038");
    const m = String(params.midColor || "#e04868");
    const h = String(params.highColor || "#ffe885");
    const mid = clamp(Number(params.midpoint ?? 50), 10, 90);
    const rev = Boolean(params.reverse);
    const left = rev ? h : s;
    const right = rev ? s : h;
    bar.style.background = `linear-gradient(90deg, ${left} 0%, ${m} ${mid}%, ${right} 100%)`;
    select.value = typeof params.preset === "string" && select.querySelector(`option[value="${params.preset}"]`)
      ? params.preset
      : "custom";
  };

  wrap.append(bar, presetRow);
  refresh();
  return { element: wrap, refresh };
}

/** Generic schema-driven control for range, segmented, select, color, checkbox, text, and seed. */
export function createFxFieldControl(
  field: Exclude<FxField, { kind: "tone-curve" } | { kind: "color-balance" } | { kind: "levels" } | { kind: "gradation-preview" }>,
  params: FxParams,
  onChange: () => void,
  onTogglePick?: (key: string, btn: HTMLButtonElement) => void,
): { element: HTMLElement; refresh: () => void } {
  const row = document.createElement("div");
  row.className = "fx-field";

  let refreshSelf = () => {};

  if (field.kind === "range") {
    const slider = makeNumberRow(
      field.label,
      field.min,
      field.max,
      field.step ?? 1,
      field.unit ?? "",
      Number(params[field.key] ?? field.min),
      (val) => {
        params[field.key] = val;
        onChange();
      },
    );
    row.append(slider.element);
    refreshSelf = () => slider.sync(Number(params[field.key] ?? field.min));
  } else if (field.kind === "segmented") {
    const label = document.createElement("span");
    label.className = "fx-field-label";
    label.textContent = field.label;
    const bar = document.createElement("div");
    bar.className = "segmented fx-segmented";
    const buttons = field.options.map((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = opt.label;
      btn.addEventListener("click", () => {
        params[field.key] = opt.value;
        refreshSelf();
        onChange();
      });
      bar.append(btn);
      return { value: opt.value, btn };
    });
    row.append(label, bar);
    refreshSelf = () => {
      const cur = String(params[field.key] ?? field.options[0]?.value ?? "");
      for (const item of buttons) {
        item.btn.setAttribute("aria-pressed", String(item.value === cur));
      }
    };
  } else if (field.kind === "select") {
    const wrap = document.createElement("label");
    wrap.className = "fx-select-row";
    const label = document.createElement("span");
    label.className = "fx-field-label";
    label.textContent = field.label;
    const select = document.createElement("select");
    select.className = "fx-select";
    for (const opt of field.options) select.add(new Option(opt.label, opt.value));
    select.addEventListener("change", () => {
      params[field.key] = select.value;
      onChange();
    });
    wrap.append(label, select);
    row.append(wrap);
    refreshSelf = () => {
      select.value = String(params[field.key] ?? field.options[0]?.value ?? "");
    };
  } else if (field.kind === "color") {
    const line = document.createElement("div");
    line.className = "fx-color-row";
    const label = document.createElement("span");
    label.className = "fx-field-label";
    label.textContent = field.label;

    const right = document.createElement("div");
    right.className = "fx-color-inputs";
    const swatch = document.createElement("input");
    swatch.type = "color";
    swatch.className = "fx-color-swatch";
    swatch.setAttribute("aria-label", `${field.label} color picker`);

    const hexBox = document.createElement("input");
    hexBox.type = "text";
    hexBox.className = "fx-hex-box";
    hexBox.maxLength = 7;
    hexBox.setAttribute("aria-label", `${field.label} hex`);

    const setColor = (hex: string) => {
      swatch.value = hex;
      hexBox.value = hex.toUpperCase();
    };
    swatch.addEventListener("input", () => {
      params[field.key] = swatch.value;
      hexBox.value = swatch.value.toUpperCase();
      if ("preset" in params) params.preset = "custom";
      onChange();
    });
    hexBox.addEventListener("change", () => {
      const m = /^#?([0-9a-f]{6})$/i.exec(hexBox.value.trim());
      if (m) {
        const clean = `#${m[1].toLowerCase()}`;
        params[field.key] = clean;
        if ("preset" in params) params.preset = "custom";
        setColor(clean);
        onChange();
      } else {
        setColor(String(params[field.key] || "#000000"));
      }
    });

    right.append(swatch, hexBox);
    if (field.pickFromPreview && onTogglePick) {
      const pickBtn = document.createElement("button");
      pickBtn.type = "button";
      pickBtn.className = "fx-pick-btn";
      pickBtn.innerHTML = EYEDROPPER_ICON;
      pickBtn.title = "Pick color directly from preview image";
      pickBtn.setAttribute("aria-label", `Pick ${field.label} from preview`);
      pickBtn.setAttribute("aria-pressed", "false");
      pickBtn.addEventListener("click", () => onTogglePick(field.key, pickBtn));
      right.append(pickBtn);
    }
    line.append(label, right);
    row.append(line);
    refreshSelf = () => {
      const raw = String(params[field.key] || "#000000");
      const valid = /^#[0-9a-f]{6}$/i.test(raw) ? raw : hexFromRgb(0, 0, 0);
      setColor(valid);
    };
  } else if (field.kind === "checkbox") {
    const label = document.createElement("label");
    label.className = "setting-check fx-check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.addEventListener("change", () => {
      params[field.key] = input.checked;
      onChange();
    });
    label.append(input, field.label);
    row.append(label);
    refreshSelf = () => {
      input.checked = Boolean(params[field.key]);
    };
  } else if (field.kind === "text") {
    const wrap = document.createElement("div");
    wrap.className = "fx-text-row";
    const label = document.createElement("span");
    label.className = "fx-field-label";
    label.textContent = field.label;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "fx-text-input";
    if (field.placeholder) input.placeholder = field.placeholder;
    input.setAttribute("aria-label", field.label);
    input.addEventListener("input", () => {
      params[field.key] = input.value;
      onChange();
    });
    wrap.append(label, input);
    row.append(wrap);
    refreshSelf = () => {
      if (document.activeElement !== input) input.value = String(params[field.key] ?? "");
    };
  } else if (field.kind === "seed") {
    const line = document.createElement("div");
    line.className = "fx-seed-row";
    const label = document.createElement("span");
    label.className = "fx-field-label";
    label.textContent = field.label;
    const right = document.createElement("div");
    right.className = "fx-seed-controls";
    const box = document.createElement("input");
    box.type = "text";
    box.inputMode = "numeric";
    box.className = "fx-num-box";
    box.setAttribute("aria-label", field.label);
    box.addEventListener("change", () => {
      const n = Number.parseInt(box.value, 10);
      if (Number.isFinite(n)) {
        params[field.key] = Math.max(0, Math.min(999999, n));
        refreshSelf();
        onChange();
      } else {
        refreshSelf();
      }
    });
    const rnd = document.createElement("button");
    rnd.type = "button";
    rnd.className = "button fx-rnd-btn";
    rnd.textContent = "Randomize";
    rnd.addEventListener("click", () => {
      params[field.key] = Math.floor(Math.random() * 9999) + 1;
      refreshSelf();
      onChange();
    });
    right.append(box, rnd);
    line.append(label, right);
    row.append(line);
    refreshSelf = () => {
      box.value = String(Math.round(Number(params[field.key] ?? 1)));
    };
  }

  const refresh = () => {
    const shown = field.visibleWhen ? field.visibleWhen(params) : true;
    row.hidden = !shown;
    refreshSelf();
  };
  refresh();
  return { element: row, refresh };
}
