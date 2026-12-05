import { useRef } from 'react';
import { useWindowDimensions } from 'react-native';

/**
 * Window size that is safe to read inside effects and animation start values
 * without adding a dependency. Slide-in sheets/panels read `current` when an
 * open/close animation starts, so the travel distance follows rotation and
 * iPad Split View resizing instead of the size frozen at module load, while
 * a mid-animation window change does not restart the animation.
 */
export const useLatestWindowSize = () => {
  const { width, height } = useWindowDimensions();
  const latest = useRef({ width, height });
  latest.current = { width, height };
  return latest;
};
