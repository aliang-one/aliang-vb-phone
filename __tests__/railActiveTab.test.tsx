import React from 'react';
import { Text, View } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import {
  createNavigationContainerRef,
  NavigationContainer,
  NavigationState,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { ActiveTabPublisher } from '../src/app/navigation/ActiveTabPublisher';
import { useActiveTabStore } from '../src/app/navigation/activeTabStore';
import { topRouteNameOf } from '../src/app/navigation/navigationUiState';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const Box: React.FC<{ label: string }> = ({ label }) => (
  <View>
    <Text>{label}</Text>
  </View>
);

/**
 * Regression (iPad side rail, 2026-12-05): tapping HOME in the rail while a
 * detail screen was pushed over the VIBE tab rendered the Dashboard but the
 * rail kept highlighting VIBE. React Navigation renders the new tab, yet the
 * root state's nested `route.state` snapshot keeps the stale index when a
 * blurred nested navigator switches. The rail therefore reads the tab from
 * the tab navigator's own layout (ActiveTabPublisher), not from the root.
 */
describe('rail active tab after switching tabs from a pushed screen', () => {
  it('follows the tab the navigator actually shows', () => {
    const ref = createNavigationContainerRef<{
      MainTabs: { screen: string } | undefined;
      Detail: undefined;
    }>();
    act(() => {
      ReactTestRenderer.create(
        <NavigationContainer ref={ref}>
          <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen
              name="MainTabs"
              children={() => (
                <Tab.Navigator
                  tabBar={() => null}
                  screenOptions={{ headerShown: false, tabBarPosition: 'left' }}
                  layout={({ state, children }) => (
                    <ActiveTabPublisher state={state}>{children}</ActiveTabPublisher>
                  )}>
                  <Tab.Screen name="Dashboard" component={() => <Box label="HOME" />} />
                  <Tab.Screen name="Devices" component={() => <Box label="DEVICES" />} />
                  <Tab.Screen name="VibeCoding" component={() => <Box label="VIBE" />} />
                  <Tab.Screen name="Account" component={() => <Box label="ME" />} />
                </Tab.Navigator>
              )}
            />
            <Stack.Screen name="Detail" component={() => <Box label="DETAIL" />} />
          </Stack.Navigator>
        </NavigationContainer>,
      );
    });

    act(() => {
      ref.navigate('MainTabs', { screen: 'VibeCoding' });
    });
    expect(useActiveTabStore.getState().activeTab).toBe('VibeCoding');

    act(() => {
      ref.navigate('Detail');
    });
    expect(topRouteNameOf(ref.getRootState() as unknown as NavigationState)).toBe('Detail');
    // The originating tab stays highlighted while a detail is pushed.
    expect(useActiveTabStore.getState().activeTab).toBe('VibeCoding');

    act(() => {
      ref.navigate('MainTabs', { screen: 'Dashboard' });
    });
    // Root snapshot is stale (this is the bug), the publisher is not.
    const rootState = ref.getRootState() as unknown as NavigationState;
    const main = rootState.routes.find(route => route.name === 'MainTabs');
    const nested = main?.state as NavigationState | undefined;
    expect(nested?.routes?.[nested.index ?? 0]?.name).toBe('VibeCoding');
    expect(useActiveTabStore.getState().activeTab).toBe('Dashboard');
  });
});
