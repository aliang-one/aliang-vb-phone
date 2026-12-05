import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { MainTabParamList } from './types';
import { CommandCenterScreen } from '../../screens/projects/CommandCenterScreen';
import { TerminalListScreen } from '../../screens/terminals/TerminalListScreen';
import { VibeCodingListScreen } from '../../screens/vibecoding/VibeCodingListScreen';
import { SettingsScreen } from '../../screens/settings/SettingsScreen';
import { BottomNavBar } from '../../components/layout/BottomNavBar';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { ActiveTabPublisher } from './ActiveTabPublisher';

const Tab = createBottomTabNavigator<MainTabParamList>();
const renderTabBar = (props: React.ComponentProps<typeof BottomNavBar>) => (
  <BottomNavBar {...props} />
);
// On medium/wide the side rail (mounted at the root) owns tab switching. A
// null tab bar in 'left' position also makes useBottomTabBarHeight() report 0,
// so phone-era bottom insets collapse on their own.
const renderNoTabBar = () => null;

export const MainTabNavigator = () => {
  const { hasRail } = useResponsiveLayout();
  return (
    <Tab.Navigator
      tabBar={hasRail ? renderNoTabBar : renderTabBar}
      screenOptions={{
        headerShown: false,
        freezeOnBlur: true,
        // 'left' is read per-route by bottom-tabs; with a null tab bar it only
        // serves to make the height context report 0 (no bottom inset).
        tabBarPosition: hasRail ? 'left' : 'bottom',
      }}
      initialRouteName="Devices"
      // Render prop: republishes the navigator's own fresh state to the rail.
      // eslint-disable-next-line react/no-unstable-nested-components
      layout={({ state, children }) => (
        <ActiveTabPublisher state={state}>{children}</ActiveTabPublisher>
      )}>
      <Tab.Screen name="Dashboard" component={CommandCenterScreen} />
      <Tab.Screen name="Devices" component={TerminalListScreen} />
      <Tab.Screen name="VibeCoding" component={VibeCodingListScreen} />
      <Tab.Screen name="Account" component={SettingsScreen} />
    </Tab.Navigator>
  );
};
