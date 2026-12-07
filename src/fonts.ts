// The fonts on offer: ones every Windows PC has, hundreds from Google Fonts (downloaded
// when first used, so they need the internet), and optionally everything installed here.
import { GOOGLE_FONTS } from "./googleFonts";

export const SYSTEM_FONTS = [
  "Arial",
  "Arial Black",
  "Calibri",
  "Cambria",
  "Comic Sans MS",
  "Consolas",
  "Courier New",
  "Georgia",
  "Impact",
  "Segoe UI",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana",
];

let installed: string[] = [];

export const allFonts = (): string[] =>
  [...new Set([...SYSTEM_FONTS, ...GOOGLE_FONTS, ...installed])].sort((a, b) => a.localeCompare(b));

declare global {
  interface Window {
    queryLocalFonts?: () => Promise<{ family: string }[]>;
  }
}

export const canListInstalledFonts = () => Boolean(window.queryLocalFonts);

/** Adds the fonts installed on this PC. The browser asks for permission first. */
export async function addInstalledFonts(): Promise<number> {
  const found = await window.queryLocalFonts!();
  installed = [...new Set(found.map((font) => font.family))];
  return installed.length;
}

const online = new Set(GOOGLE_FONTS);
const sheets = new Map<string, Promise<void>>();

function addStylesheet(family: string): Promise<void> {
  let sheet = sheets.get(family);
  if (!sheet) {
    sheet = new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}&display=swap`;
      link.onload = () => resolve();
      link.onerror = () => {
        link.remove();
        sheets.delete(family); // try again next time
        reject(new Error(`Couldn't download ${family}`));
      };
      document.head.append(link);
    });
    sheets.set(family, sheet);
  }
  return sheet;
}

/** Makes a font ready to draw with. `text` picks which alphabets get downloaded. */
export async function loadFont(family: string, text = ""): Promise<void> {
  if (online.has(family)) await addStylesheet(family);
  await document.fonts.load(`32px "${family}"`, `${text}Ag`);
}
