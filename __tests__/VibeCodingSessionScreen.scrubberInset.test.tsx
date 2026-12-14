/**
 * 会话屏 → 进度条的右缘内移接线(2026-12-05 iPad 适配审查 P3)。
 *
 * 整屏打开的会话页在 iPad 上把正文收成一列(sessionColumnInset);进度条收到的
 * 内移量不是照搬它,而是 scrubberRightInsetFor 推导出的有界值:
 *  - 13" 横屏整屏(内缩 239)→ 封顶 80;
 *  - 竖屏 iPad(gutter 很窄)、iPhone、内嵌面板 → 0,右缘几何逐项不变。
 *
 * 夹具:mock 掉进度条本体读取 prop;mock 掉详情加载/水位对账/模型选项/时钟
 * hook——否则真实请求留下的 TLSSocket 与节流定时器会让 jest 跑完不退出。
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Dimensions } from 'react-native';
import { VibeCodingSessionScreen } from '../src/screens/vibecoding/VibeCodingSessionScreen';
import { ThemeContext } from '../src/theme/ThemeContext';
import { utilityMinimalist } from '../src/theme/themes/utilityMinimalist';
import { useControlCenterStore } from '../src/store/controlCenterStore';
import type { Device, Project, VibeCodingRun } from '../src/data/platformModels';

const mockGoBack = jest.fn();
const mockScrubberProps: { rightInset?: number }[] = [];

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    goBack: mockGoBack,
    navigate: jest.fn(),
    setParams: jest.fn(),
    canGoBack: () => true,
    isFocused: () => true,
  }),
  useRoute: () => ({ params: { sessionId: 'sess-1' } }),
  useFocusEffect: jest.fn(),
}));
jest.mock('../src/components/vibecoding/ConversationScrubber', () => ({
  ConversationScrubber: (props: { rightInset?: number }) => {
    const MockReact = require('react');
    const { View: MockView } = require('react-native');
    mockScrubberProps.push({ rightInset: props.rightInset });
    return MockReact.createElement(MockView, { testID: 'scrubber-stub' });
  },
}));
// 只替换 hook 本身,模块里的纯函数等其余导出保持真实实现。
jest.mock('../src/hooks/useModelOptions', () => ({
  ...jest.requireActual('../src/hooks/useModelOptions'),
  useModelOptions: () => ({ providerCatalog: [] }),
}));
jest.mock('../src/screens/vibecoding/useSessionDetailLoader', () => ({
  ...jest.requireActual('../src/screens/vibecoding/useSessionDetailLoader'),
  useSessionDetailLoader: () => ({
    loadingDetail: false,
    refreshingLatest: false,
    refreshLatest: jest.fn(),
    retryDetailLoad: jest.fn(),
  }),
}));
jest.mock('../src/screens/vibecoding/useSessionCatchUp', () => ({
  ...jest.requireActual('../src/screens/vibecoding/useSessionCatchUp'),
  useSessionCatchUp: () => ({ refreshLatestCount: jest.fn() }),
}));
jest.mock('../src/hooks/useNowTick', () => ({
  ...jest.requireActual('../src/hooks/useNowTick'),
  useNowTick: () => 0,
}));

const INITIAL_DIMS = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};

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

// transcript 保持为空:非空会触发 transcriptCache 的 2s 防抖定时器。
const run: VibeCodingRun = {
  id: 'sess-1',
  title: 'Session',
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

describe('VibeCodingSessionScreen → 进度条右缘内移接线', () => {
  let screen: ReactTestRenderer.ReactTestRenderer | undefined;

  const setWindow = (width: number, height: number) => {
    act(() => {
      Dimensions.set({
        window: { width, height, scale: 2, fontScale: 1 },
        screen: { width, height, scale: 2, fontScale: 1 },
      });
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockScrubberProps.length = 0;
    useControlCenterStore.setState({
      serverMode: false,
      devices: [device],
      projects: [project],
      vibeRuns: [run],
      approvals: [],
      loadAgentSessionDetail: jest.fn().mockResolvedValue(undefined),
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

  const renderScreen = async (embedded: boolean) => {
    await act(async () => {
      screen = ReactTestRenderer.create(
        <ThemeContext.Provider
          value={{
            theme: utilityMinimalist,
            mode: 'light',
            setMode: jest.fn(),
            isDark: false,
          }}>
          {embedded ? (
            <VibeCodingSessionScreen embedded sessionId="sess-1" onClose={jest.fn()} />
          ) : (
            <VibeCodingSessionScreen />
          )}
        </ThemeContext.Provider>,
      );
    });
    return screen!;
  };

  const receivedInsets = () =>
    new Set(mockScrubberProps.map(props => props.rightInset));
  const lastInset = () =>
    mockScrubberProps[mockScrubberProps.length - 1]?.rightInset;

  it('13" 横屏整屏打开:正文列内缩 239,进度条内移封顶 80', async () => {
    setWindow(1366, 1024);
    await renderScreen(false);
    expect(receivedInsets()).toEqual(new Set([80]));
  });

  it('竖屏 iPad(gutter 很窄)与 iPhone:内移 0,右缘几何不变', async () => {
    setWindow(820, 1180);
    await renderScreen(false);
    expect(receivedInsets()).toEqual(new Set([0]));

    act(() => {
      screen!.unmount();
    });
    mockScrubberProps.length = 0;
    setWindow(390, 844);
    await renderScreen(false);
    expect(receivedInsets()).toEqual(new Set([0]));
  });

  it('挂载期间旋转:横屏 → 竖屏 → 横屏,内移量 80 → 0 → 80 实时跟随', async () => {
    setWindow(1366, 1024);
    await renderScreen(false);
    expect(lastInset()).toBe(80);

    setWindow(820, 1180);
    expect(lastInset()).toBe(0);

    setWindow(1366, 1024);
    expect(lastInset()).toBe(80);
  });

  it('内嵌面板(双栏详情):面板本身已窄,内移 0', async () => {
    setWindow(1366, 1024);
    await renderScreen(true);
    expect(receivedInsets()).toEqual(new Set([0]));
  });
});
