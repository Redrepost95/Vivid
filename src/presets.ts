export interface SizeOption {
  label: string;
  width: number;
  height: number;
}

/** A preset row. More than one option gives the row a resolution dropdown. */
export interface Preset {
  options: SizeOption[];
  defaultIndex: number;
}

const size = (label: string, width: number, height: number): SizeOption => ({
  label,
  width,
  height,
});

const tiers = (ratio: string, sizes: [number, number][]): Preset => ({
  options: sizes.map(([w, h], i) => size(`${ratio} (${["SD", "2K", "3K", "4K"][i]})`, w, h)),
  defaultIndex: 1,
});

const single = (label: string, width: number, height: number): Preset => ({
  options: [size(label, width, height)],
  defaultIndex: 0,
});

/** A video shape at one or more sizes. */
const video = (ratio: string, sizes: [string, number, number][], chosen = 0): Preset => ({
  options: sizes.map(([name, w, h]) => size(`${ratio} (${name})`, w, h)),
  defaultIndex: chosen,
});

/** The shapes videos usually come in, for animations. */
export const VIDEO_PRESETS: Preset[] = [
  video(
    "16 : 9",
    [
      ["HD", 1280, 720],
      ["Full HD", 1920, 1080],
      ["2K", 2560, 1440],
      ["4K", 3840, 2160],
    ],
    1,
  ),
  video(
    "9 : 16",
    [
      ["HD", 720, 1280],
      ["Full HD", 1080, 1920],
    ],
    1,
  ),
  video(
    "1 : 1",
    [
      ["HD", 720, 720],
      ["Full HD", 1080, 1080],
    ],
    1,
  ),
  video(
    "4 : 3",
    [
      ["SD", 640, 480],
      ["HD", 960, 720],
      ["Full HD", 1440, 1080],
    ],
    2,
  ),
  video("4 : 5", [["Social", 1080, 1350]]),
  video("21 : 9", [["Cinema", 2560, 1080]]),
];

export const PRESETS: Preset[] = [
  { options: [size("HD(Speed)", 1280, 960), size("HD(Quality)", 2048, 1536)], defaultIndex: 1 },
  tiers("1 : 1", [[1024, 1024], [2048, 2048], [3072, 3072], [4096, 4096]]),
  tiers("3 : 4", [[1024, 768], [2048, 1536], [3072, 2304], [4096, 3072]]),
  tiers("9 : 16", [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]]),
  single("X Header", 1500, 500),
  single("Chat Stamp", 370, 320),
  single("Vertical", 690, 4096),
];
