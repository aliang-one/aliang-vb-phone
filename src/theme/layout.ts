/**
 * Responsive layout tokens.
 *
 * Tiers are driven by WINDOW width, never by device idiom, so iPad rotation,
 * Split View / Slide Over, Stage Manager resizing and the iPhone Duo fold all
 * land on the same rules: compact keeps the phone shell (bottom tab bar),
 * medium/wide swap in the side rail and constrained content columns.
 */
export const LAYOUT_BREAKPOINTS = { medium: 700, wide: 1100 } as const;

/** Width of the side rail that replaces the bottom tab bar on medium/wide. */
export const RAIL_WIDTH = 88;

/** Readable width of a single content column (lists, forms, chat). */
export const CONTENT_MAX_WIDTH = { medium: 720, wide: 960 } as const;

/** Fixed width of a master list column in a two-pane (wide) arrangement. */
export const PANE_LIST_WIDTH = 360;

export type LayoutTier = 'compact' | 'medium' | 'wide';

export const tierForWidth = (width: number): LayoutTier => {
  if (width >= LAYOUT_BREAKPOINTS.wide) {
    return 'wide';
  }
  return width >= LAYOUT_BREAKPOINTS.medium ? 'medium' : 'compact';
};
