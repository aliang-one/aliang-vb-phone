/**
 * VibeCoding 列表的分档契约(2026-12-05 iPad 适配;双栏选中态 = 审查 P3)。
 *
 * 窗口宽度三档:compact(<700,iPhone)= 手机壳;medium(700-1099)= 侧边栏 88pt
 * 取代底栏,分段 pager 禁滑、页宽必须是「窗口 - 88」的内容宽(2026-12-05 P1:
 * 曾误用窗口宽,iPad 竖屏每页右侧被裁且不可达);wide(>=1100)= 双栏:360pt
 * 主列表 + 内嵌会话详情面板。
 *
 * 双栏选中契约:点开的会话卡片 selected=true 且详情面板挂载;面板 onClose 清空;
 * 从宽档缩到窄档时面板卸载、全部卡片取消选中,并且列表改传给卡片的 onPress
 * 回到 undefined(默认导航)。卡片在本文件里是 mock,这里证明的是 prop 接线;
 * 「自定义 memo 比较器若不比较 onPress/selected 就会残留宽档的 handler」由
 * VibeSessionCard.selected.test.tsx 用真实卡片证明。
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import {
  Dimensions,
  ScrollView,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { VibeCodingListScreen } from '../src/screens/vibecoding/VibeCodingListScreen';
import { ThemeContext } from '../src/theme/ThemeContext';
import { utilityMinimalist } from '../src/theme/themes/utilityMinimalist';
import { useControlCenterStore } from '../src/store/controlCenterStore';
import type { Device, Project, VibeCodingRun } from '../src/data/platformModels';
import { PANE_LIST_WIDTH, RAIL_WIDTH } from '../src/theme/layout';

jest.mock('../src/api/goals', () => ({ fetchGoals: jest.fn() }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
}));

// 转发 selected / onPress,才能在列表层断言「谁被选中」与「handler 是否过期」。
jest.mock('../src/components/vibecoding/VibeSessionCard', () => ({
  VibeSessionCard: (props: {
    session: VibeCodingRun;
    onPress?: (session: VibeCodingRun) => void;
    selected?: boolean;
  }) => {
    const MockReact = require('react');
    const { View: MockView } = require('react-native');
    return MockReact.createElement(MockView, {
      testID: 'session-card',
      'data-session-id': props.session.id,
      selected: props.selected === true,
      onPress: props.onPress,
    });
  },
}));

jest.mock('../src/screens/vibecoding/VibeCodingSessionScreen', () => ({
  VibeCodingSessionScreen: (props: {
    embedded?: boolean;
    sessionId?: string;
    onClose?: () => void;
  }) => {
    const MockReact = require('react');
    const { View: MockView } = require('react-native');
    return MockReact.createElement(MockView, {
      testID: 'embedded-session',
      sessionId: props.sessionId,
      embedded: props.embedded === true,
      onClose: props.onClose,
    });
  },
}));

// Dimensions.set 会改写模块级全局(且省略 screen 时会把 screen 一并覆盖),
// 必须先快照 window + screen,卸载渲染器后再还原。
const INITIAL_DIMS = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};
const setWindow = (width: number, height: number) => {
  act(() => {
    Dimensions.set({
      window: { width, height, scale: 2, fontScale: 1 },
      screen: { width, height, scale: 2, fontScale: 1 },
    });
  });
};

const theme = utilityMinimalist;

const runA: VibeCodingRun = {
  id: 'session-A',
  title: 'Session A',
  deviceId: 'device-1',
  projectId: 'project-1',
  directory: '~/project',
  status: 'idle',
  objective: '',
  model: 'Claude Code',
  risk: 'low',
  currentStep: '',
  branch: 'main',
  lastActivityMs: 1000,
  updatedAt: '',
  suggestions: [],
  transcript: [],
  events: [],
  structuredEvents: [],
};
const runB: VibeCodingRun = { ...runA, id: 'session-B', title: 'Session B' };

const device: Device = {
  id: 'device-1',
  name: 'MacBook',
  status: 'online',
  location: 'Desk',
  os: 'darwin',
  host: 'localhost',
  cpuLoad: 0,
  memLoad: 0,
  authorizedDirectories: ['~/project'],
  activePorts: [],
  projectIds: ['project-1'],
  activeSessionIds: [],
  lastSeen: 'now',
  remoteTerminalEnabled: true,
  aiControlEnabled: true,
  peerExecEnabled: false,
  peerFetchEnabled: false,
  capabilities: ['terminal'],
  tools: [],
  history: [],
};

const project: Project = {
  id: 'project-1',
  name: 'project',
  status: 'idle',
  branch: 'main',
  language: 'ts',
  description: '',
  path: '/home/node/project',
  detectedPorts: [],
};

describe('VibeCodingListScreen tiers / two-pane selection', () => {
  let screen: ReactTestRenderer.ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    useControlCenterStore.setState({
      serverMode: false,
      devices: [device],
      projects: [project],
      vibeRuns: [runA, runB],
      terminalSessions: [],
      stopTerminal: jest.fn().mockResolvedValue(undefined),
      refreshFromServer: jest.fn().mockResolvedValue({ ok: true }),
      hydrateSessionHistory: jest.fn().mockResolvedValue(undefined),
      loadAiSessionHistory: jest.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    act(() => {
      screen?.unmount();
    });
    screen = undefined;
    act(() => {
      Dimensions.set(INITIAL_DIMS);
    });
  });

  const renderScreen = () =>
    ReactTestRenderer.create(
      <ThemeContext.Provider
        value={{
          theme,
          mode: 'light',
          setMode: jest.fn(),
          isDark: false,
        }}>
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 0, right: 0, bottom: 0, left: 0 },
          }}>
          <VibeCodingListScreen />
        </SafeAreaProvider>
      </ThemeContext.Provider>,
    );

  const pager = () =>
    screen!.root
      .findAllByType(ScrollView)
      .find(node => node.props.pagingEnabled)!;
  const pageWidths = () =>
    React.Children.toArray(pager().props.children)
      .filter(React.isValidElement)
      .map(
        page =>
          StyleSheet.flatten((page.props as { style: StyleProp<ViewStyle> }).style)
            .width,
      );
  // testID 挂在宿主 View 上;复合 View 与宿主实例共享同一份 props,只取宿主
  // (字符串 type)才是一张卡/一个面板一个节点。
  const hostViews = (testID: string) =>
    screen!.root.findAll(
      node => (node.type as unknown) === 'View' && node.props.testID === testID,
    );
  const cards = () => hostViews('session-card');
  const cardFor = (id: string) =>
    cards().find(node => node.props['data-session-id'] === id)!;
  const panes = () => hostViews('embedded-session');

  it.each([
    ['compact', 390, 844, 390],
    ['medium', 820, 1180, 820 - RAIL_WIDTH],
    ['wide', 1366, 1024, PANE_LIST_WIDTH],
  ])(
    '%s: pager page width follows the rail-narrowed content width',
    (_tier, width, height, expectedPageWidth) => {
      setWindow(width, height);
      act(() => {
        screen = renderScreen();
      });

      expect(pageWidths().length).toBeGreaterThan(0);
      pageWidths().forEach(pageWidth => expect(pageWidth).toBe(expectedPageWidth));
      // 侧边栏档位禁滑(分段 tab 即时切换),手机壳保持可滑。
      expect(pager().props.scrollEnabled).toBe(width < 700);
    },
  );

  it('wide: 点开的会话被选中并挂载详情面板;onClose 清空选中', () => {
    setWindow(1366, 1024);
    act(() => {
      screen = renderScreen();
    });
    expect(cards()).toHaveLength(2);
    expect(panes()).toHaveLength(0);

    act(() => {
      cardFor('session-A').props.onPress(runA);
    });
    expect(panes()).toHaveLength(1);
    expect(panes()[0].props).toMatchObject({ sessionId: 'session-A', embedded: true });
    expect(cardFor('session-A').props.selected).toBe(true);
    expect(cardFor('session-B').props.selected).toBe(false);

    act(() => {
      cardFor('session-B').props.onPress(runB);
    });
    expect(cardFor('session-A').props.selected).toBe(false);
    expect(cardFor('session-B').props.selected).toBe(true);

    act(() => {
      panes()[0].props.onClose();
    });
    expect(panes()).toHaveLength(0);
    expect(cards().map(node => node.props.selected)).toEqual([false, false]);
  });

  it('wide → compact: 面板卸载、全部取消选中,卡片 onPress 回到默认导航', () => {
    setWindow(1366, 1024);
    act(() => {
      screen = renderScreen();
    });
    act(() => {
      cardFor('session-A').props.onPress(runA);
    });
    expect(cardFor('session-A').props.selected).toBe(true);

    setWindow(390, 844);

    expect(panes()).toHaveLength(0);
    cards().forEach(node => {
      expect(node.props.selected).toBe(false);
      // 列表此时改传 undefined(默认导航)。卡片在这里是 mock,本用例只证明
      // prop 接线;「比较器不比较 onPress 就会残留旧 handler」由卡片级测试
      // VibeSessionCard.selected.test.tsx 用真实的 memo 证明。
      expect(node.props.onPress).toBeUndefined();
    });
  });

  it('compact: 卡片永不选中、详情面板永不挂载', () => {
    setWindow(390, 844);
    act(() => {
      screen = renderScreen();
    });
    expect(cards()).toHaveLength(2);
    cards().forEach(node => {
      expect(node.props.selected).toBe(false);
      expect(node.props.onPress).toBeUndefined();
    });
    expect(panes()).toHaveLength(0);
  });
});
