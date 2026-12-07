// Personal lists kept across drawings: preset colours and favourite fonts and brushes.

function load(key: string, fallback: string[]): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return Array.isArray(saved) ? (saved as string[]) : fallback;
  } catch {
    return fallback;
  }
}

const COLOURS_KEY = "vivid.swatches";
const MAX_COLOURS = 48;
const STARTING_COLOURS = [
  "#000000",
  "#ffffff",
  "#7f7f7f",
  "#e53935",
  "#fb8c00",
  "#fdd835",
  "#43a047",
  "#1e88e5",
  "#8e24aa",
  "#ec407a",
  "#f1c27d",
  "#8d5524",
];

/** Fired on the window when the preset colours change, so every picker can follow. */
export const COLOURS_CHANGED = "vivid-colours";

export const presetColours = () => load(COLOURS_KEY, STARTING_COLOURS);

function storeColours(colours: string[]): void {
  localStorage.setItem(COLOURS_KEY, JSON.stringify(colours));
  window.dispatchEvent(new Event(COLOURS_CHANGED));
}

/** Adds a colour to the presets, unless it is there already. */
export function saveColour(hex: string): void {
  const colours = presetColours();
  const colour = hex.toLowerCase();
  if (!colours.includes(colour)) storeColours([...colours, colour].slice(-MAX_COLOURS));
}

export const removeColour = (hex: string) =>
  storeColours(presetColours().filter((colour) => colour !== hex));

const BRUSHES_KEY = "vivid.favouriteBrushes";
const STARTING_BRUSHES = [
  "digital-pen",
  "pencil-1",
  "marker",
  "airbrush-normal",
  "watercolor-mix",
];

/** Kept in the order they were added, so the number keys stay put. */
export const favouriteBrushes = () => load(BRUSHES_KEY, STARTING_BRUSHES);

export function toggleFavouriteBrush(id: string): void {
  const brushes = favouriteBrushes();
  const next = brushes.includes(id) ? brushes.filter((one) => one !== id) : [...brushes, id];
  localStorage.setItem(BRUSHES_KEY, JSON.stringify(next));
}

const FONTS_KEY = "vivid.favouriteFonts";

export const favouriteFonts = () => load(FONTS_KEY, []);

export function toggleFavouriteFont(family: string): void {
  const fonts = favouriteFonts();
  const next = fonts.includes(family)
    ? fonts.filter((font) => font !== family)
    : [...fonts, family].sort((a, b) => a.localeCompare(b));
  localStorage.setItem(FONTS_KEY, JSON.stringify(next));
}
