/**
 * Breakpoint width at which `.shell .right-rail` is visible (see `styles/global.css`).
 * Keep in sync with `@media (min-width: 1100px)` in `global.css` and `theme.css`.
 */
export const RIGHT_RAIL_MIN_WIDTH = 1100;

/** Media query matching desktop viewports where the right rail is shown. */
export const RIGHT_RAIL_MEDIA_QUERY = `(min-width: ${RIGHT_RAIL_MIN_WIDTH}px)`;
