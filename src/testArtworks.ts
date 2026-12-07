// Temporary placeholder art. Delete this file and its call in main.ts once drawings can be created.
import { saveItems, hasSavedItems, type Drawing } from "./drawings";

function testArtwork(
  id: string,
  name: string,
  width: number,
  height: number,
  shapes: string,
): Drawing {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${shapes}</svg>`;
  return { id, name, width, height, image: `data:image/svg+xml,${encodeURIComponent(svg)}` };
}

const TEST_ARTWORKS: Drawing[] = [
  testArtwork(
    "test-landscape",
    "Test Landscape",
    1920,
    1080,
    `<rect width="1920" height="1080" fill="#8ec5e8"/>
     <circle cx="1500" cy="280" r="130" fill="#ffd866"/>
     <path d="M0 1080 L600 420 L1200 1080Z" fill="#4f7d5c"/>
     <path d="M700 1080 L1350 560 L1920 1080Z" fill="#3b6147"/>`,
  ),
  testArtwork(
    "test-portrait",
    "Test Portrait",
    1080,
    1920,
    `<rect width="1080" height="1920" fill="#f2d7c9"/>
     <circle cx="540" cy="760" r="300" fill="#c9705a"/>
     <path d="M90 1920 C90 1050 990 1050 990 1920Z" fill="#6b4a7a"/>`,
  ),
  testArtwork(
    "test-square",
    "Test Square",
    2048,
    2048,
    `<rect width="2048" height="2048" fill="#f4f1ea"/>
     <rect x="256" y="256" width="900" height="900" fill="#d9534f"/>
     <circle cx="1320" cy="1320" r="470" fill="#3f6fb5"/>
     <path d="M300 1800 L700 1250 L1100 1800Z" fill="#e8b23a"/>`,
  ),
];

/** Adds the test artworks the first time the app runs, when nothing has been saved yet. */
export function seedTestArtworks(): void {
  if (!hasSavedItems()) saveItems(TEST_ARTWORKS);
}
