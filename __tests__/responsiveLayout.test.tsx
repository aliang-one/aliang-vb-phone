import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Dimensions, Text, TouchableOpacity } from 'react-native';
import { tierForWidth, RAIL_WIDTH, LAYOUT_BREAKPOINTS } from '../src/theme/layout';
import { useResponsiveLayout } from '../src/hooks/useResponsiveLayout';
import { topRouteNameOf } from '../src/app/navigation/navigationUiState';
import { SideRail } from '../src/components/layout/SideRail';
import { ThemeContext } from '../src/theme/ThemeContext';
import { utilityMinimalist } from '../src/theme/themes/utilityMinimalist';

// Navigation state fixtures mirror React Navigation's shape: every nested
// navigator hangs off its route's `state`.
const tabState = (index: number) => ({
  key: 'tabs',
  index,
  routeNames: ['Dashboard', 'Devices', 'VibeCoding', 'Account'],
  routes: ['Dashboard', 'Devices', 'VibeCoding', 'Account'].map(name => ({
    key: name,
    name,
  })),
  type: 'tab',
  stale: false,
});

const rootState = (routes: Array<{ name: string; state?: unknown }>, index: number) => ({
  key: 'root',
  index,
  routeNames: routes.map(route => route.name),
  routes: routes.map((route, i) => ({ key: `${route.name}-${i}`, ...route })),
  type: 'stack',
  stale: false,
}) as unknown as Parameters<typeof topRouteNameOf>[0];

describe('responsive layout tiers', () => {
  it('keeps phones and iPad Split View thirds on the compact phone shell', () => {
    expect(tierForWidth(320)).toBe('compact');
    expect(tierForWidth(390)).toBe('compact');
    expect(tierForWidth(LAYOUT_BREAKPOINTS.medium - 1)).toBe('compact');
  });

  it('treats iPad portrait widths as medium and iPad landscape as wide', () => {
    expect(tierForWidth(LAYOUT_BREAKPOINTS.medium)).toBe('medium');
    expect(tierForWidth(744)).toBe('medium'); // iPad mini portrait
    expect(tierForWidth(820)).toBe('medium'); // iPad Air 11" portrait
    expect(tierForWidth(LAYOUT_BREAKPOINTS.wide - 1)).toBe('medium');
    expect(tierForWidth(LAYOUT_BREAKPOINTS.wide)).toBe('wide');
    expect(tierForWidth(1180)).toBe('wide'); // iPad Air 11" landscape
    expect(tierForWidth(1366)).toBe('wide'); // iPad Pro 13" landscape
  });

  it('reserves a fixed rail width', () => {
    expect(RAIL_WIDTH).toBe(88);
  });
});

describe('useResponsiveLayout contract', () => {
  const probe = () => {
    let latest!: ReturnType<typeof useResponsiveLayout>;
    const Probe = () => {
      latest = useResponsiveLayout();
      return null;
    };
    act(() => {
      ReactTestRenderer.create(<Probe />);
    });
    return latest;
  };

  const setWindow = (width: number, height = 800) => {
    act(() => {
      Dimensions.set({ window: { width, height, scale: 2, fontScale: 1 } });
    });
  };

  it('keeps the compact phone shell: no rail, content width equals window width', () => {
    setWindow(390);
    const layout = probe();
    expect(layout.isCompact).toBe(true);
    expect(layout.hasRail).toBe(false);
    expect(layout.contentWidth).toBe(390);
    expect(layout.columnInset).toBe(0);
  });

  it('narrows the content area by the rail on medium (the pager-width contract)', () => {
    setWindow(820); // iPad Air 11" portrait
    const layout = probe();
    expect(layout.isMedium).toBe(true);
    expect(layout.hasRail).toBe(true);
    expect(layout.contentWidth).toBe(820 - RAIL_WIDTH);
    expect(layout.columnInset).toBe((820 - RAIL_WIDTH - 720) / 2);
  });

  it('caps the readable column at 960 on wide', () => {
    setWindow(1366); // iPad Pro 13" landscape
    const layout = probe();
    expect(layout.isWide).toBe(true);
    expect(layout.contentWidth).toBe(1366 - RAIL_WIDTH);
    expect(layout.columnInset).toBe((1366 - RAIL_WIDTH - 960) / 2);
  });
});

describe('navigation ui state derivation', () => {
  it('reads the top-most route through nested navigators', () => {
    const state = rootState(
      [
        { name: 'MainTabs', state: tabState(2) },
        { name: 'DeviceDetail', state: undefined },
      ],
      1,
    );
    expect(topRouteNameOf(state)).toBe('DeviceDetail');
    expect(topRouteNameOf(rootState([{ name: 'MainTabs', state: tabState(0) }], 0))).toBe('Dashboard');
  });

  it('returns undefined before the state exists', () => {
    expect(topRouteNameOf(undefined)).toBeUndefined();
  });
});

describe('SideRail', () => {
  // jest.setup mocks react-native-safe-area-context with zero insets, so no
  // SafeAreaProvider is needed here. Create inside act() like the other
  // renderer tests so the initial render flushes synchronously.
  const render = (activeTab: 'Dashboard' | 'Devices' | 'VibeCoding' | 'Account' | null) => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(
        <ThemeContext.Provider
          value={{
            theme: utilityMinimalist,
            mode: 'light',
            setMode: jest.fn(),
            isDark: false,
          }}>
          <SideRail activeTab={activeTab} onSelect={() => {}} />
        </ThemeContext.Provider>,
      );
    });
    return tree;
  };

  it('marks exactly the active tab as selected', () => {
    const tree = render('VibeCoding');
    const tabs = tree.root.findAllByType(TouchableOpacity);
    expect(tabs.map(tab => tab.props.accessibilityLabel)).toEqual([
      'HOME',
      'DEVICES',
      'VIBE',
      'ME',
    ]);
    expect(tabs.filter(tab => tab.props.accessibilityState.selected)).toHaveLength(1);
    expect(tabs.find(tab => tab.props.accessibilityState.selected)?.props.accessibilityLabel).toBe(
      'VIBE',
    );
    expect(tree.root.findAllByType(Text).map(text => text.props.children)).toContain('VIBE');
  });

  it('selects nothing when no tab is active', () => {
    const tree = render(null);
    expect(
      tree.root
        .findAllByType(TouchableOpacity)
        .filter(tab => tab.props.accessibilityState.selected),
    ).toHaveLength(0);
  });
});
