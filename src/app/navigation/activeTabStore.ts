import { create } from 'zustand';
import type { MainTabName } from './tabMeta';

interface ActiveTabState {
  /** Tab the tab navigator itself is showing; null when it is not mounted. */
  activeTab: MainTabName | null;
  setActiveTab: (tab: MainTabName | null) => void;
}

/**
 * Focused main tab, published by the tab navigator (see MainTabNavigator's
 * layout) and consumed by the root side rail.
 *
 * Why not derive it from the root navigation state: when a nested navigator
 * switches tabs while it is blurred (e.g. `navigate('MainTabs', { screen })`
 * from a pushed detail screen), React Navigation renders the new tab but the
 * parent's `route.state` snapshot keeps the stale index. Only the navigator's
 * own state is always fresh.
 */
export const useActiveTabStore = create<ActiveTabState>(set => ({
  activeTab: null,
  setActiveTab: tab => set(state => (state.activeTab === tab ? state : { activeTab: tab })),
}));
