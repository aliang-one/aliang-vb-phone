import React, { useEffect } from 'react';
import type { NavigationState } from '@react-navigation/native';
import { useActiveTabStore } from './activeTabStore';
import { MAIN_TABS, type MainTabName } from './tabMeta';

const isMainTab = (name: unknown): name is MainTabName =>
  MAIN_TABS.includes(name as MainTabName);

/**
 * Publishes the tab navigator's own (always fresh) focused route to the rail
 * store. Mounted through the navigator's `layout` prop, so it is inside the
 * tab navigator's state context rather than the root stack's.
 */
export const ActiveTabPublisher: React.FC<{
  state: NavigationState;
  children: React.ReactNode;
}> = ({ state, children }) => {
  const setActiveTab = useActiveTabStore(store => store.setActiveTab);
  const focused = state.routes[state.index]?.name;
  const tab = isMainTab(focused) ? focused : null;
  useEffect(() => {
    setActiveTab(tab);
  }, [tab, setActiveTab]);
  useEffect(() => () => setActiveTab(null), [setActiveTab]);
  return <>{children}</>;
};
