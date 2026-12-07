const icon = (paths: string): string =>
  `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" aria-hidden="true">${paths}</svg>`;

export const INFO_ICON = icon(
  `<circle cx="8" cy="8" r="6.5" /><path d="M8 7v4.5M8 4.5V6" stroke-width="1.5" />`,
);

export const DISK_ICON = icon(`<path d="M2.5 2.5h9l2 2v9h-11zM5 2.5v3.5h5V2.5M4.5 13.5V9h7v4.5" />`);

export const KEBAB_ICON = icon(
  `<path d="M8 2.5v2M8 7v2M8 11.5v2" stroke-width="2" />`,
);

export const TRASH_ICON = icon(`<path d="M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.5 9h7l.5-9M6.5 7v4M9.5 7v4" />`);

export const ARROW_LEFT_ICON = icon(`<path d="M10.5 2.5L5 8l5.5 5.5" stroke-width="1.5" />`);

export const ARROW_RIGHT_ICON = icon(`<path d="M5.5 2.5L11 8l-5.5 5.5" stroke-width="1.5" />`);

export const ERASER_ICON = icon(
  `<path d="M6 13.5l-4-4L9.5 2 14 6.5l-7 7zM5.5 6l4.5 4.5M6 13.5h8" />`,
);

export const FILL_ICON = icon(`<path d="M7 2.5L12.500 8l-5 5L2 7.5zM2 7.5h10.5M14 10.5v3" />`);

export const EYEDROPPER_ICON = icon(
  `<path d="M9 4l3 3M10 5l-7 7-1 2 2-1 7-7M10.5 3L12 1.500 14.500 4 13 5.500z" />`,
);

export const UNDO_ICON = icon(`<path d="M5.5 3.5L2.5 6.5l3 3M2.5 6.5H10a3.500 3.500 0 010 7H6" />`);

export const REDO_ICON = icon(`<path d="M10.5 3.5l3 3-3 3M13.5 6.5H6a3.500 3.500 0 000 7h4" />`);

export const PANEL_ICON = icon(`<path d="M2.5 2.5h11v11h-11zM6.5 2.5v11" />`);

export const LAYERS_ICON = icon(
  `<path d="M8 2l6.500 3.500L8 9 1.500 5.500zM1.500 8.500L8 12l6.500-3.500M1.500 11L8 14.500 14.500 11" />`,
);

export const MERGE_UP_ICON = icon(`<path d="M2 2.500h12M8 14V5.500M4.500 9L8 5.500 11.500 9" />`);

export const MERGE_DOWN_ICON = icon(`<path d="M2 13.500h12M8 2v8.500M4.500 7L8 10.500 11.500 7" />`);

export const FLIP_HORIZONTAL_ICON = icon(
  `<path d="M6 3.500v9L1.500 8zM10 3.500v9L14.500 8z" /><path d="M8 1v14" stroke-dasharray="2 1.500" />`,
);

export const FLIP_VERTICAL_ICON = icon(
  `<path d="M3.500 6h9L8 1.500zM3.500 10h9L8 14.500z" /><path d="M1 8h14" stroke-dasharray="2 1.500" />`,
);

export const EYE_ICON = icon(
  `<path d="M1 8c2-3.500 4.500-4.500 7-4.500S13 4.500 15 8c-2 3.500-4.500 4.500-7 4.500S3 11.500 1 8z" /><circle cx="8" cy="8" r="2" fill="currentColor" />`,
);

export const EYE_OFF_ICON = icon(
  `<path d="M1 8c2-3.500 4.500-4.500 7-4.500S13 4.500 15 8c-2 3.500-4.500 4.500-7 4.500S3 11.500 1 8zM2.500 14l11-12" />`,
);

// A pointing finger dragging through paint.
export const SMUDGE_ICON = icon(
  `<path d="M6 9V3a1.200 1.200 0 012.400 0v4l3.600.800c.800.200 1.200.800 1.100 1.600l-.600 4.100H7.500L3.500 9.800c.700-1 1.700-1 2.500-.800z" />`,
);

// A water drop.
export const BLUR_ICON = icon(
  `<path d="M8 1.500C5.500 5 3.500 7.500 3.500 10a4.500 4.500 0 009 0C12.500 7.500 10.500 5 8 1.500z" /><path d="M6 10.500a2 2 0 002 2" />`,
);

// A wand, like ibis Paint's "Special".
export const LIQUIFY_ICON = icon(
  `<path d="M2 14l8-8M9 4.500l2.500 2.500" stroke-width="1.500" /><path d="M12.500 1v3M11 2.500h3M5 2v2M4 3h2M13.500 9v2M12.500 10h2" />`,
);

// The liquify modes: a crescent, an hourglass, a swelling square and a squiggle.
export const PUSH_ICON = icon(
  `<path d="M3 2.500c13 .500 13 10.500 0 11 6.500-2.500 6.500-8.500 0-11z" fill="currentColor" />`,
);

export const SHRINK_ICON = icon(
  `<path d="M3 2.500h10C10.500 5.500 9.500 6.500 9.500 8s1 2.500 3.500 5.500H3C5.500 10.500 6.500 9.500 6.500 8S5.500 5.500 3 2.500z" fill="currentColor" />`,
);

export const ENLARGE_ICON = icon(
  `<path d="M2.500 2.500Q8 5 13.500 2.500 11 8 13.500 13.500 8 11 2.500 13.500 5 8 2.500 2.500z" fill="currentColor" />`,
);

export const SMOOTH_ICON = icon(
  `<path d="M4 3.500c3-2.500 9-1 6 2L6 8.500c-2 2 2 2 4.500 1M10.500 9.500c1 2-1.500 3.500-5 4" stroke-width="1.800" />`,
);

export const SLIDERS_ICON = icon(
  `<path d="M2 4h12M2 8h12M2 12h12" /><path d="M10 2.500v3M5 6.500v3M9 10.500v3" stroke-width="2.500" />`,
);

export const TRANSFORM_ICON = icon(
  `<path d="M3.500 3.500h9v9h-9z" /><path d="M2 2h3v3H2zM11 2h3v3h-3zM2 11h3v3H2zM11 11h3v3h-3z" fill="currentColor" stroke="none" />`,
);

export const SCALE_ICON = icon(
  `<path d="M8 1.500v13M1.500 8h13M6 3.500l2-2 2 2M6 12.500l2 2 2-2M3.500 6l-2 2 2 2M12.500 6l2 2-2 2" />`,
);

export const PERSPECTIVE_ICON = icon(
  `<path d="M5 2.500h6l3.500 11h-13zM8 2.500v11M3.500 7.500h9" />`,
);

export const MESH_ICON = icon(
  `<path d="M2 3c4-2.500 8 2.500 12 0v10c-4 2.500-8-2.500-12 0zM2 8c4-2.500 8 2.500 12 0M8 2.800v10.400" />`,
);

export const LASSO_ICON = icon(
  `<path d="M8 2.500c3.500 0 6 1.700 6 4s-2.500 4-6 4-6-1.700-6-4 2.500-4 6-4z" stroke-dasharray="2.500 1.500" /><path d="M4.500 9.800c-1.500.700-1.300 2.200 0 2.400 1.500.200 1.500 1.300.500 2.300" />`,
);

export const TEXT_ICON = icon(`<path d="M3 4.500v-2h10v2M8 2.500v11M5.500 13.500h5" />`);

export const ALIGN_LEFT_ICON = icon(`<path d="M2 3h12M2 6.500h7M2 10h12M2 13.500h7" />`);

export const ALIGN_CENTER_ICON = icon(`<path d="M2 3h12M4.500 6.500h7M2 10h12M4.500 13.500h7" />`);

export const ALIGN_RIGHT_ICON = icon(`<path d="M2 3h12M7 6.500h7M2 10h12M7 13.500h7" />`);

export const COPY_ICON = icon(`<path d="M5.500 5.500h8v8h-8zM10.500 5.500v-3h-8v8h3" />`);

export const DUPLICATE_ICON = icon(
  `<path d="M5.500 5.500h8v8h-8zM10.500 5.500v-3h-8v8h3M9.500 7.500v4M7.500 9.500h4" />`,
);

export const PASTE_ICON = icon(
  `<path d="M5.500 3.500h-2v10h9v-10h-2M5.500 2h5v3h-5zM5.500 8h5M5.500 10.500h5" />`,
);

export const BACK_ICON = icon(`<path d="M14 8H2.5M7 3L2 8l5 5" stroke-width="1.5" />`);

export const PLUS_ICON = icon(`<path d="M8 2v12M2 8h12" stroke-width="1.5" />`);

export const FOLDER_ICON = icon(`<path d="M1.5 3.5h4.5l1.5 2h7v7.5h-13z" />`);

export const PENCIL_ICON = icon(
  `<path d="M2.5 13.5l.7-3.2 7.8-7.8 2.5 2.5-7.8 7.8zM9.3 4.2l2.5 2.5" />`,
);

export const EXPORT_ICON = icon(
  `<path d="M8 10.5V2M4.500 5.500L8 2l3.500 3.500M3 8.500H2.500v5h11v-5H13" />`,
);

export const IMPORT_ICON = icon(
  `<path d="M8 2v8.500M4.500 7L8 10.500 11.500 7M3 8.500H2.500v5h11v-5H13" />`,
);

export const LOOP_ICON = icon(
  `<path d="M3 8V6.500a2 2 0 012-2h8M10.500 2l2.500 2.500-2.500 2.500M13 8v1.500a2 2 0 01-2 2H3M5.500 9L3 11.500 5.500 14" />`,
);

export const ONION_ICON = icon(
  `<circle cx="6" cy="8" r="4.500" stroke-dasharray="2 1.500" /><circle cx="10" cy="8" r="4.500" />`,
);

export const ANIMATION_ICON = icon(
  `<path d="M2 3h12v10H2zM2 5.500h12M2 10.500h12M5 3v2.500M8 3v2.500M11 3v2.500M5 10.500V13M8 10.500V13M11 10.500V13" />`,
);

export const VIDEO_ICON = icon(`<path d="M1.500 4h9v8h-9zM10.500 7l4-2.500v7l-4-2.500" />`);

export const SAVE_IMAGE_ICON = icon(`<path d="M8 2v8M4.500 7L8 10.500 11.500 7M2.500 13.500h11" />`);

export const SELECT_ICON = icon(
  `<path d="M2.500 2.500h11v11h-11z" stroke-dasharray="3 1.500" /><path d="M5 8l2.200 2.200L11 6" stroke-width="1.5" />`,
);

export const PLAY_ICON = icon(`<path d="M4.500 2.500l9 5.500-9 5.500z" fill="currentColor" />`);

export const PAUSE_ICON = icon(`<path d="M4 2.500h3v11H4zM9 2.500h3v11H9z" fill="currentColor" />`);

export const RESTART_ICON = icon(
  `<path d="M3.500 2.500v11" stroke-width="1.5" /><path d="M13.500 2.500L5.500 8l8 5.500z" fill="currentColor" />`,
);

export const SYMMETRY_ICON = icon(
  `<path d="M8 1.5v13" stroke-dasharray="2 1.5" stroke-width="1.4" /><path d="M5.5 4.5L2 8l3.5 3.5zM10.5 4.5L14 8l-3.5 3.5z" />`,
);

export const RULER_ICON = icon(
  `<path d="M1.5 11.5l10-10 3 3-10 10zM4.5 8.5l1.5 1.5M6.5 6.5l1.5 1.5M8.5 4.5l1.5 1.5" />`,
);

export const KALEIDOSCOPE_ICON = icon(
  `<path d="M8 1.5v4.3M8 10.2v4.3M2.4 4.8l3.7 2.1M9.9 9.1l3.7 2.1M2.4 11.2l3.7-2.1M9.9 6.9l3.7-2.1" /><circle cx="8" cy="8" r="2.2" />`,
);

export const INSTALL_ICON = icon(
  `<path d="M4.5 1.5h7v13h-7zM6.8 12.8h2.4" /><path d="M8 5.2v4M6 7.2h4" />`,
);

export const FIT_ICON = icon(
  `<path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />`,
);

export const CLOSE_ICON = icon(`<path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke-width="1.5" />`);

export const IOS_SHARE_ICON = icon(
  `<path d="M8 2v7.5M5 4.8L8 1.8l3 3M4 7.5H2.5v6.5h11V7.5H12" stroke-width="1.4" />`,
);

export const FX_ICON =
  `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" aria-hidden="true">` +
  `<path d="M2 12V4h4.5M2 8h3.5M8.2 4l5.3 8M13.5 4l-5.3 8" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />` +
  `<path d="M13.8 1.2v2.4M12.6 2.4H15" stroke-width="1.2" stroke-linecap="round" />` +
  `</svg>`;

export const SHAPE_ASSIST_ICON = icon(
  `<rect x="2" y="2.5" width="7.5" height="7.5" /><circle cx="10.2" cy="10.2" r="4.2" fill="var(--panel, #2b2b2b)" />`,
);

export const ALPHA_LOCK_ICON = icon(
  `<path d="M5 7V5a3 3 0 016 0v2" stroke-width="1.4" /><rect x="3.5" y="7" width="9" height="7" rx="1" /><rect x="5" y="8.5" width="3" height="2" fill="currentColor" stroke="none" /><rect x="8" y="10.5" width="3" height="2" fill="currentColor" stroke="none" />`,
);

export const CLIP_MASK_ICON = icon(
  `<path d="M4.5 2.5v7.5h4.5M7 7.5L9.5 10 7 12.5" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /><rect x="10.5" y="6.5" width="3.5" height="7" rx="0.6" />`,
);

export const SETTINGS_ICON = icon(
  `<circle cx="8" cy="8" r="2.3" /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke-width="1.4" stroke-linecap="round" />`,
);

export const MENU_ICON = icon(
  `<path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke-width="1.5" stroke-linecap="round" />`,
);

export const CHECK_ICON = icon(
  `<path d="M3.2 8.4L6.4 11.6L12.8 4.4" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />`,
);

export const GRID_ICON = icon(
  `<path d="M2.5 2.5h11v11h-11zM6.2 2.5v11M9.8 2.5v11M2.5 6.2h11M2.5 9.8h11" />`,
);

export const FULLSCREEN_ICON = icon(
  `<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" stroke-width="1.4" />`,
);

export const PALETTE_ICON = icon(
  `<circle cx="8" cy="8" r="6" /><circle cx="6" cy="6" r="1" fill="currentColor" stroke="none" /><circle cx="10" cy="6" r="1" fill="currentColor" stroke="none" /><circle cx="5.5" cy="9.5" r="1" fill="currentColor" stroke="none" /><circle cx="9.5" cy="10.2" r="1.2" fill="currentColor" stroke="none" />`,
);

export const TOUCH_ICON = icon(
  `<path d="M6.5 9V3.8a1.2 1.2 0 012.4 0V7.5l2.8.8c.8.2 1.3.9 1.2 1.7l-.5 3.5H7.2L3.8 10c.7-.9 1.7-1.1 2.7-1z" /><path d="M4.2 3.5a4 4 0 017-1.2" stroke-dasharray="1.5 1.5" />`,
);

export const HISTORY_ICON = icon(
  `<circle cx="8" cy="8" r="5.5" /><path d="M8 4.5V8l2.5 1.8" stroke-width="1.4" stroke-linecap="round" />`,
);

export const COMPASS_ICON = icon(
  `<circle cx="8" cy="8" r="6" /><path d="M10.5 5.5L8.8 9.2 5.5 10.5 7.2 6.8z" />`,
);

export const HEART_ICON = icon(
  `<path d="M8 13.5S2 9.6 2 5.6A3.2 3.2 0 017.5 3.4L8 4l.5-.6A3.2 3.2 0 0114 5.6c0 4-6 7.9-6 7.9z" stroke-width="1.3" stroke-linejoin="round" />`,
);

export const HEART_FILLED_ICON = icon(
  `<path d="M8 13.5S2 9.6 2 5.6A3.2 3.2 0 017.5 3.4L8 4l.5-.6A3.2 3.2 0 0114 5.6c0 4-6 7.9-6 7.9z" fill="currentColor" stroke-width="1.2" stroke-linejoin="round" />`,
);

export const COMMENT_ICON = icon(
  `<path d="M2.5 3.5h11v7.5H7L3.5 13.5V11h-1z" stroke-width="1.3" stroke-linejoin="round" />`,
);

export const SHARE_ICON = icon(
  `<path d="M8 2.5v7M5 5.5L8 2.5l3 3M3 9.5v4h10v-4" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />`,
);

export const LINK_ICON = icon(
  `<path d="M6.5 9.5l3-3M5.8 7L4 8.8a2.3 2.3 0 003.2 3.2L9 10.2M10.2 9L12 7.2A2.3 2.3 0 008.8 4L7 5.8" stroke-width="1.3" stroke-linecap="round" />`,
);

export const USER_ICON = icon(
  `<circle cx="8" cy="5.2" r="2.7" stroke-width="1.3" /><path d="M2.8 13.8c.7-2.6 2.7-4 5.2-4s4.5 1.4 5.2 4" stroke-width="1.3" stroke-linecap="round" />`,
);

export const SEARCH_ICON = icon(
  `<circle cx="7" cy="7" r="4.5" stroke-width="1.4" /><path d="M10.4 10.4L14 14" stroke-width="1.5" stroke-linecap="round" />`,
);

export const FEED_ICON = icon(
  `<path d="M2.5 3h11v4.5h-11zM2.5 9.8h11M2.5 12.6h7.5" stroke-width="1.3" stroke-linecap="round" />`,
);

export const DASHBOARD_ICON = icon(
  `<rect x="2.2" y="2.2" width="4.8" height="4.8" stroke-width="1.3" /><rect x="9" y="2.2" width="4.8" height="4.8" stroke-width="1.3" /><rect x="2.2" y="9" width="4.8" height="4.8" stroke-width="1.3" /><rect x="9" y="9" width="4.8" height="4.8" stroke-width="1.3" />`,
);

export const UPLOAD_ICON = icon(
  `<path d="M8 11V3M4.8 6.2L8 3l3.2 3.2M2.5 13h11" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />`,
);

export const REMIX_ICON = icon(
  `<path d="M4 3.5v9M4 6.5h4.5a2.5 2.5 0 012.5 2.5v3.5M8.5 10.5L11 13l2.5-2.5" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /><circle cx="4" cy="3.5" r="1.5" fill="currentColor" stroke="none" /><circle cx="4" cy="12.5" r="1.5" fill="currentColor" stroke="none" />`,
);

export const WARNING_ICON = icon(
  `<path d="M8 2L14.5 13.5h-13z" stroke-width="1.4" stroke-linejoin="round" /><path d="M8 6.2v3.8M8 11.4v.8" stroke-width="1.5" stroke-linecap="round" />`,
);

export const COLLAB_ICON = icon(
  `<circle cx="5.5" cy="5.5" r="2.2" stroke-width="1.3" /><path d="M1.8 13c.5-2.1 1.9-3.3 3.7-3.3s3.2 1.2 3.7 3.3" stroke-width="1.3" stroke-linecap="round" /><circle cx="11.2" cy="5.8" r="1.9" stroke-width="1.3" /><path d="M10.2 9.8c1.9.2 3.3 1.4 3.8 3.2" stroke-width="1.3" stroke-linecap="round" />`,
);

export const CHAT_ICON = icon(
  `<path d="M2.5 3h11v8H6.5L3 13.5V11h-.5z" stroke-width="1.3" stroke-linejoin="round" /><path d="M5 6h6M5 8.5h4" stroke-width="1.3" stroke-linecap="round" />`,
);

export const NOTE_PIN_ICON = icon(
  `<path d="M5.5 2.5h5l-.8 4.2 2 1.8v1.2H4.3V8.5l2-1.8zM8 9.7V14" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" />`,
);

export const BELL_ICON = icon(
  `<path d="M4.2 6.8a3.8 3.8 0 017.6 0c0 3.2 1.4 4.5 1.7 4.7H2.5c.3-.2 1.7-1.5 1.7-4.7z" stroke-width="1.3" stroke-linejoin="round" /><path d="M6.4 13a1.7 1.7 0 003.2 0" stroke-width="1.3" stroke-linecap="round" />`,
);

export const REPLY_ICON = icon(
  `<path d="M6.5 4L2.5 8l4 4M2.5 8H10a3.5 3.5 0 013.5 3.5v1" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />`,
);
