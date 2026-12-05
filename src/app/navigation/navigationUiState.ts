import type { NavigationRoute, NavigationState, ParamListBase } from '@react-navigation/native';

const deepestRoute = (
  state: NavigationState | undefined,
): NavigationRoute<ParamListBase, string> | undefined => {
  let route: NavigationRoute<ParamListBase, string> | undefined =
    state?.routes[state.index];
  while (route?.state) {
    const nested = route.state as NavigationState | undefined;
    route = nested?.routes?.[nested.index ?? 0];
  }
  return route;
};

/**
 * Name of the top-most route across nested navigators (undefined before ready).
 *
 * Only the root level is authoritative: a nested navigator that switched while
 * blurred (e.g. tabs changed from a pushed detail screen) keeps a stale
 * snapshot in `route.state`, so do not use this for the focused tab (see
 * activeTabStore).
 */
export const topRouteNameOf = (state: NavigationState | undefined): string | undefined =>
  deepestRoute(state)?.name;
