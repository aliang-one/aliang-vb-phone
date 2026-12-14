/**
 * 导航外壳分界(2026-12-05 iPad 适配审查 P3):用真实的 MainTabNavigator /
 * RootNavigator 锁住「手机壳 ↔ iPad 侧边栏」这条主边界——此前只有复刻版的
 * 测试,真实的两个导航器本身零覆盖。
 *
 * 契约:
 *  - compact(<700pt,iPhone):底栏挂载,栏高上下文 > 0(各屏据此做底部避让),
 *    无侧边栏;
 *  - medium / wide:底栏不挂载、栏高上下文为 0(各屏的底部内边距自行收敛),
 *    侧边栏取代底栏;聚焦 tab 仍由 tab 导航器自己发布;
 *  - 底栏、侧边栏、tabMeta 三处的 tab 顺序 / 标签 / 图标一致;
 *  - 侧边栏:未登录不显示;登录后跨推入屏常驻;相机 / 画布等沉浸屏隐藏;
 *    从推入屏点它回到 MainTabs 对应 tab,已在同 tab 时不产生多余导航。
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import {
  ActivityIndicator,
  Dimensions,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { ThemeContext } from '../src/theme/ThemeContext';
import { utilityMinimalist } from '../src/theme/themes/utilityMinimalist';
import { BottomNavBar } from '../src/components/layout/BottomNavBar';
import { SideRail } from '../src/components/layout/SideRail';
import { IconBadge } from '../src/components/visual/IconBadge';
import { MAIN_TABS, tabIcons, tabLabels } from '../src/app/navigation/tabMeta';
import { useActiveTabStore } from '../src/app/navigation/activeTabStore';
import { topRouteNameOf } from '../src/app/navigation/navigationUiState';
import { navigationRef } from '../src/app/navigation/navigationRef';
import { RootNavigator } from '../src/app/navigation/RootNavigator';
import { useSessionStore } from '../stores/useSettingsStore';
import { useControlCenterStore } from '../src/store/controlCenterStore';

const themeValue = {
  theme: utilityMinimalist,
  mode: 'light' as const,
  setMode: jest.fn(),
  isDark: false,
};

// 桩组件名以 Mock 开头:既满足 React 组件命名(可在内部调 hook),又符合
// jest.mock 工厂引用外部变量的 mock 前缀约定。
/** tab 屏桩:顺手把读到的栏高上下文渲染出来。 */
function MockTabScreen({ tab }: { tab: string }) {
  const { View } = require('react-native');
  const { BottomTabBarHeightContext: HeightContext } = require('@react-navigation/bottom-tabs');
  const height = React.useContext(HeightContext);
  return React.createElement(View, { testID: 'tab-screen', tab, tabBarHeight: height });
}
/** 普通路由屏桩:渲染出路由名,便于断言「当前在哪个屏」。 */
function MockRouteScreen({ route }: { route: string }) {
  const { View } = require('react-native');
  return React.createElement(View, { testID: 'route-screen', route });
}
/** 工厂里只允许引用 mock 前缀的标识符与 require,所以统一这样造元素。
 *  用函数声明:整体提升,工厂在 import 阶段执行时它已可用。 */
function mockTab(tab: string) {
  return () => require('react').createElement(MockTabScreen, { tab });
}
function mockRoute(route: string) {
  return () => require('react').createElement(MockRouteScreen, { route });
}

jest.mock('../src/screens/projects/CommandCenterScreen', () => ({
  CommandCenterScreen: mockTab('Dashboard'),
}));
jest.mock('../src/screens/terminals/TerminalListScreen', () => ({
  TerminalListScreen: mockTab('Devices'),
}));
jest.mock('../src/screens/vibecoding/VibeCodingListScreen', () => ({
  VibeCodingListScreen: mockTab('VibeCoding'),
}));
jest.mock('../src/screens/settings/SettingsScreen', () => ({
  SettingsScreen: mockTab('Account'),
}));
jest.mock('../src/screens/auth/LoginScreen', () => ({
  LoginScreen: mockRoute('Login'),
}));
jest.mock('../src/screens/devices/DeviceCameraScannerScreen', () => ({
  DeviceCameraScannerScreen: mockRoute('DeviceCameraScanner'),
}));
jest.mock('../src/screens/devices/DeviceDetailScreen', () => ({
  DeviceDetailScreen: mockRoute('DeviceDetail'),
}));
jest.mock('../src/screens/devices/PortMappingsScreen', () => ({
  PortMappingsScreen: mockRoute('PortMappings'),
}));
jest.mock('../src/screens/devices/DeviceTerminalScreen', () => ({
  DeviceTerminalScreen: mockRoute('DeviceTerminal'),
}));
jest.mock('../src/screens/devices/ProjectScanScreen', () => ({
  ProjectScanScreen: mockRoute('ProjectScan'),
}));
jest.mock('../src/screens/projects/ProjectDetailScreen', () => ({
  ProjectDetailScreen: mockRoute('ProjectDetail'),
}));
jest.mock('../src/screens/projects/ProjectPortsScreen', () => ({
  ProjectPortsScreen: mockRoute('ProjectPorts'),
}));
jest.mock('../src/screens/projects/ProjectSettingsScreen', () => ({
  ProjectSettingsScreen: mockRoute('ProjectSettings'),
}));
jest.mock('../src/screens/projects/FileBrowserScreen', () => ({
  FileBrowserScreen: mockRoute('FileBrowser'),
}));
jest.mock('../src/screens/projects/FileEditorScreen', () => ({
  FileEditorScreen: mockRoute('FileEditor'),
}));
jest.mock('../src/screens/projects/ChangeReviewScreen', () => ({
  ChangeReviewScreen: mockRoute('ChangeReview'),
}));
jest.mock('../src/screens/vibecoding/CreateVibeCodingScreen', () => ({
  CreateVibeCodingScreen: mockRoute('CreateVibeCoding'),
}));
jest.mock('../src/screens/vibecoding/AgentSessionsScreen', () => ({
  AgentSessionsScreen: mockRoute('AgentSessions'),
}));
jest.mock('../src/screens/vibecoding/VibeCodingSessionScreen', () => ({
  VibeCodingSessionScreen: mockRoute('VibeCodingSession'),
}));
jest.mock('../src/screens/DrawingScreen', () => ({
  DrawingScreen: mockRoute('Drawing'),
}));
jest.mock('../src/screens/AsciiScreen', () => ({
  AsciiScreen: mockRoute('Ascii'),
}));
jest.mock('../src/screens/vibecoding/GoalDetailScreen', () => ({
  GoalDetailScreen: mockRoute('GoalDetail'),
}));
jest.mock('../src/screens/vibecoding/SessionSettingsScreen', () => ({
  SessionSettingsScreen: mockRoute('SessionSettings'),
}));
jest.mock('../src/screens/operations/ApprovalCenterScreen', () => ({
  ApprovalCenterScreen: mockRoute('ApprovalCenter'),
}));
jest.mock('../src/screens/operations/EventStreamScreen', () => ({
  EventStreamScreen: mockRoute('EventStream'),
}));
jest.mock('../src/screens/operations/NotificationCenterScreen', () => ({
  NotificationCenterScreen: mockRoute('NotificationCenter'),
}));
jest.mock('../src/screens/operations/ListenerPanelScreen', () => ({
  ListenerPanelScreen: mockRoute('ListenerPanel'),
}));
jest.mock('../src/screens/preview/PreviewScreen', () => ({
  PreviewScreen: mockRoute('Preview'),
}));
jest.mock('../src/screens/settings/AboutScreen', () => ({
  AboutScreen: mockRoute('About'),
}));
// 根导航器挂载即会跑的常驻 hook:与外壳分界无关,置空。
jest.mock('../src/hooks/usePresenceHeartbeat', () => ({
  usePresenceHeartbeat: () => undefined,
}));
jest.mock('../src/hooks/useIdleSessionDemoter', () => ({
  useIdleSessionDemoter: () => undefined,
}));

const INITIAL_DIMS = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};

describe('导航外壳分界:手机底栏 ↔ iPad 侧边栏', () => {
  let app: ReactTestRenderer.ReactTestRenderer | undefined;

  const setWindow = (width: number, height: number) => {
    act(() => {
      Dimensions.set({
        window: { width, height, scale: 2, fontScale: 1 },
        screen: { width, height, scale: 2, fontScale: 1 },
      });
    });
  };
  const renderApp = () => {
    act(() => {
      app = ReactTestRenderer.create(
        <ThemeContext.Provider value={themeValue}>
          <NavigationContainer ref={navigationRef}>
            <RootNavigator />
          </NavigationContainer>
        </ThemeContext.Provider>,
      );
    });
    return app!;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    useActiveTabStore.setState({ activeTab: null });
    useSessionStore.setState({
      hasHydrated: true,
      token: 'token',
      restoreUser: jest.fn().mockResolvedValue(undefined),
    });
    useControlCenterStore.setState({
      serverMode: false,
      initializeFromServer: jest.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    act(() => {
      app?.unmount();
    });
    app = undefined;
    act(() => {
      Dimensions.set(INITIAL_DIMS);
    });
  });

  const hostViews = (testID: string) =>
    app!.root.findAll(
      node => (node.type as unknown) === 'View' && node.props.testID === testID,
    );
  const bars = () => app!.root.findAllByType(BottomNavBar);
  const rails = () => app!.root.findAllByType(SideRail);
  const tabScreen = (tab: string) =>
    hostViews('tab-screen').find(node => node.props.tab === tab)!;
  const routeScreens = () => hostViews('route-screen').map(node => node.props.route);
  /** 最深一层的路由名(推入屏 / 沉浸屏)。 */
  const topRoute = () =>
    topRouteNameOf(navigationRef.getRootState() as never);
  /** 根栈当前显示的路由(MainTabs 或某个推入屏)。 */
  const rootRoute = () => {
    const state = navigationRef.getRootState();
    return state?.routes[state.index]?.name;
  };
  const labelsOf = (container: ReactTestRenderer.ReactTestInstance) =>
    container
      .findAllByType(TouchableOpacity)
      .map(item =>
        item
          .findAll(node => node.type === Text)
          .map(node => String(node.props.children))
          .join(''),
      );
  const iconsOf = (container: ReactTestRenderer.ReactTestInstance) =>
    container.findAllByType(IconBadge).map(node => node.props.name);

  it('compact(390pt):底栏挂载、栏高上下文 > 0、标签与图标同 tabMeta 一致', () => {
    setWindow(390, 844);
    renderApp();

    expect(bars()).toHaveLength(1);
    expect(rails()).toHaveLength(0);
    // 各屏用这个高度做底部避让;底栏实测后再回报真实高度。
    expect(tabScreen('Devices').props.tabBarHeight).toBeGreaterThan(0);
    const barRoot = bars()[0].findByType(View);
    act(() => {
      barRoot.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 96 } },
      });
    });
    expect(tabScreen('Devices').props.tabBarHeight).toBe(96);

    expect(labelsOf(bars()[0])).toEqual(MAIN_TABS.map(name => tabLabels[name].toUpperCase()));
    expect(iconsOf(bars()[0])).toEqual(MAIN_TABS.map(name => tabIcons[name]));
    bars()[0]
      .findAllByType(TouchableOpacity)
      .forEach(item => expect(item.props.accessibilityRole).toBe('tab'));
    // tab 导航器注册的 tab 顺序 = tabMeta(SideRail 按 Object.keys 迭代)。
    const rootState = navigationRef.getRootState()!;
    const mainTabs = rootState.routes.find(route => route.name === 'MainTabs');
    expect(
      (mainTabs?.state as { routeNames?: string[] } | undefined)?.routeNames,
    ).toEqual([...MAIN_TABS]);
    expect(Object.keys(tabIcons)).toEqual([...MAIN_TABS]);
    expect(Object.keys(tabLabels)).toEqual([...MAIN_TABS]);
    // 聚焦 tab 由 tab 导航器自己发布(初始 Devices)。
    expect(useActiveTabStore.getState().activeTab).toBe('Devices');
  });

  it.each([
    ['medium', 820, 1180],
    ['wide', 1366, 1024],
  ])('%s:底栏不挂载、栏高上下文为 0,聚焦 tab 照常发布', (_tier, width, height) => {
    setWindow(width, height);
    renderApp();

    expect(bars()).toHaveLength(0);
    expect(tabScreen('Devices').props.tabBarHeight).toBe(0);
    expect(useActiveTabStore.getState().activeTab).toBe('Devices');
  });

  it('未登录:即使宽窗也没有侧边栏', () => {
    useSessionStore.setState({ token: null });
    setWindow(820, 1180);
    renderApp();

    expect(rails()).toHaveLength(0);
    expect(bars()).toHaveLength(0);
    expect(routeScreens()).toEqual(['Login']);
  });

  it('宽窗登录:侧边栏在内容左侧、跨推入屏常驻,沉浸屏(相机)隐藏', () => {
    setWindow(820, 1180);
    renderApp();

    expect(bars()).toHaveLength(0);
    expect(rails()).toHaveLength(1);
    const rail = rails()[0];
    // 外壳是 row:侧边栏是第一个子节点,内容区在其右侧。
    expect(rail.parent!.children[0]).toBe(rail);
    // 底栏与侧边栏展示同一套 tab(标签大小写各自的呈现习惯不同)。
    expect(labelsOf(rail)).toEqual(MAIN_TABS.map(name => tabLabels[name]));
    expect(iconsOf(rail)).toEqual(MAIN_TABS.map(name => tabIcons[name]));

    act(() => {
      navigationRef.navigate('DeviceDetail' as never);
    });
    expect(topRoute()).toBe('DeviceDetail');
    expect(rails()).toHaveLength(1);

    act(() => {
      navigationRef.navigate('DeviceCameraScanner' as never);
    });
    expect(topRoute()).toBe('DeviceCameraScanner');
    expect(rails()).toHaveLength(0);

    act(() => {
      navigationRef.goBack();
    });
    expect(topRoute()).toBe('DeviceDetail');
    expect(rails()).toHaveLength(1);
  });

  it('从推入屏点侧边栏:回到 MainTabs 对应 tab;已在同 tab 时不产生多余导航', () => {
    setWindow(820, 1180);
    renderApp();
    act(() => {
      navigationRef.navigate('DeviceDetail' as never);
    });

    act(() => {
      rails()[0].props.onSelect('VibeCoding');
    });
    expect(rootRoute()).toBe('MainTabs');
    expect(topRoute()).toBe('VibeCoding');
    expect(useActiveTabStore.getState().activeTab).toBe('VibeCoding');

    const settled = JSON.stringify(navigationRef.getRootState());
    act(() => {
      rails()[0].props.onSelect('VibeCoding');
    });
    expect(JSON.stringify(navigationRef.getRootState())).toBe(settled);

    act(() => {
      rails()[0].props.onSelect('Devices');
    });
    expect(rootRoute()).toBe('MainTabs');
    expect(topRoute()).toBe('Devices');
    expect(useActiveTabStore.getState().activeTab).toBe('Devices');
  });

  it('宽 → 窄缩放:侧边栏卸载、底栏接管', () => {
    setWindow(820, 1180);
    renderApp();
    expect(rails()).toHaveLength(1);

    setWindow(390, 844);
    expect(rails()).toHaveLength(0);
    expect(bars()).toHaveLength(1);
    expect(tabScreen('Devices').props.tabBarHeight).toBeGreaterThan(0);
  });

  it('窄 → 宽缩放:底栏卸载、侧边栏接管,聚焦 tab 保留', () => {
    setWindow(390, 844);
    renderApp();
    // 先在手机壳里经底栏切到 VIBE。
    act(() => {
      bars()[0].findAllByType(TouchableOpacity)[2].props.onPress();
    });
    expect(useActiveTabStore.getState().activeTab).toBe('VibeCoding');
    expect(tabScreen('VibeCoding')).toBeDefined();

    setWindow(820, 1180);
    expect(bars()).toHaveLength(0);
    expect(rails()).toHaveLength(1);
    expect(tabScreen('VibeCoding').props.tabBarHeight).toBe(0);
    expect(useActiveTabStore.getState().activeTab).toBe('VibeCoding');

    setWindow(390, 844);
    expect(bars()).toHaveLength(1);
    expect(rails()).toHaveLength(0);
    expect(tabScreen('VibeCoding').props.tabBarHeight).toBeGreaterThan(0);
    expect(useActiveTabStore.getState().activeTab).toBe('VibeCoding');
  });

  it('会话尚未水合:只渲染加载指示,不挂任何导航内容', () => {
    useSessionStore.setState({ hasHydrated: false });
    setWindow(820, 1180);
    renderApp();

    expect(app!.root.findAllByType(ActivityIndicator)).toHaveLength(1);
    expect(rails()).toHaveLength(0);
    expect(bars()).toHaveLength(0);
    expect(routeScreens()).toEqual([]);
  });
});
