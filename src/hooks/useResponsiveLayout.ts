import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import {
  CONTENT_MAX_WIDTH,
  LAYOUT_BREAKPOINTS,
  RAIL_WIDTH,
  tierForWidth,
  type LayoutTier,
} from '../theme/layout';

export interface ResponsiveLayout {
  width: number;
  height: number;
  tier: LayoutTier;
  isCompact: boolean;
  isMedium: boolean;
  isWide: boolean;
  /** Side rail replaces the bottom tab bar (medium + wide). */
  hasRail: boolean;
  /** Horizontal room left for content once the rail is visible. */
  contentWidth: number;
  /**
   * Distance from the content-area edge to the readable column (ContentColumn).
   * Floating controls anchored to the right edge (FABs, popovers) add this so
   * they stay attached to the column on iPad instead of the window edge.
   */
  columnInset: number;
}

export const LAYOUT_MEDIUM_MIN = LAYOUT_BREAKPOINTS.medium;

/**
 * Window-driven layout tier. Returns a memoized object so it is stable across
 * renders while the window size is unchanged (safe in dependency arrays).
 */
export const useResponsiveLayout = (): ResponsiveLayout => {
  const { width, height } = useWindowDimensions();
  return useMemo(() => {
    const tier = tierForWidth(width);
    const hasRail = tier !== 'compact';
    const contentWidth = hasRail ? Math.max(0, width - RAIL_WIDTH) : width;
    const columnMax = tier === 'wide' ? CONTENT_MAX_WIDTH.wide : CONTENT_MAX_WIDTH.medium;
    return {
      width,
      height,
      tier,
      isCompact: tier === 'compact',
      isMedium: tier === 'medium',
      isWide: tier === 'wide',
      hasRail,
      contentWidth,
      columnInset: hasRail ? Math.max(0, (contentWidth - columnMax) / 2) : 0,
    };
  }, [width, height]);
};
