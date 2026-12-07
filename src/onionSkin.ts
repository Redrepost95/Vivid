// Onion skin: faint copies of the neighbouring frames, so movement can be drawn against
// them. Earlier frames are tinted red and later ones green.
import { composeFrame, createCanvas, fitted } from "./animationStore";
import { getSettings } from "./appSettings";
import type { Animator } from "./animator";

const KEY = "vivid.onion";
const MOST = 1600;
const EARLIER = "#e53935";
const LATER = "#2e9b4f";

export interface OnionSettings {
  on: boolean;
  /** How many frames back and forward are shown. */
  before: number;
  after: number;
  /** Percent, for the nearest frame. */
  opacity: number;
  tint: boolean;
  beforeColor?: string;
  afterColor?: string;
}

export function loadOnionSettings(): OnionSettings {
  const anim = getSettings().animation;
  const base: OnionSettings = {
    on: anim.autoOnionSkin,
    before: anim.onionBefore,
    after: anim.onionAfter,
    opacity: anim.onionOpacity,
    tint: anim.onionTint,
    beforeColor: anim.onionBeforeColor,
    afterColor: anim.onionAfterColor,
  };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return base;
  }
}

export const saveOnionSettings = (settings: OnionSettings) =>
  localStorage.setItem(KEY, JSON.stringify(settings));

export function createOnionSkin(
  width: number,
  height: number,
  settings: OnionSettings,
  animator: () => Animator,
) {
  const size = fitted(width, height, MOST);
  const { canvas, context } = createCanvas(size.width, size.height);
  canvas.className = "onion-skin";
  /** Goes up with each redraw, so one overtaken by another gives up. */
  let latest = 0;

  const draw = async () => {
    const mine = ++latest;
    context.clearRect(0, 0, size.width, size.height);
    if (!settings.on) return;
    const { frames, index, pieces } = animator();
    const here = index();
    const wanted: { id: string; away: number; reach: number }[] = [];
    for (let k = settings.before; k >= 1; k--) {
      const frame = frames()[here - k];
      if (frame) wanted.push({ id: frame.id, away: -k, reach: settings.before });
    }
    for (let k = settings.after; k >= 1; k--) {
      const frame = frames()[here + k];
      if (frame) wanted.push({ id: frame.id, away: k, reach: settings.after });
    }
    // Farthest first, so the nearest frames end up on top.
    wanted.sort((a, b) => Math.abs(b.away) - Math.abs(a.away));

    for (const { id, away, reach } of wanted) {
      const picture = await composeFrame(await pieces(id), size.width, size.height, {
        references: false,
        backgrounds: false,
      });
      if (mine !== latest) return;
      if (settings.tint) {
        const anim = getSettings().animation;
        const earlier = settings.beforeColor ?? anim.onionBeforeColor ?? EARLIER;
        const later = settings.afterColor ?? anim.onionAfterColor ?? LATER;
        const tint = picture.getContext("2d")!;
        tint.globalCompositeOperation = "source-atop";
        tint.globalAlpha = 0.75;
        tint.fillStyle = away < 0 ? earlier : later;
        tint.fillRect(0, 0, size.width, size.height);
      }
      const fade = 1 - ((Math.abs(away) - 1) / Math.max(1, reach)) * 0.7;
      context.globalAlpha = (settings.opacity / 100) * fade;
      context.drawImage(picture, 0, 0);
      context.globalAlpha = 1;
    }
  };

  return {
    canvas,
    refresh: () => void draw().catch(console.error),
  };
}
