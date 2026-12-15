/**
 * 会话屏 → 输入区的 props 稳定性(2026-12-15 冻屏 RCA)。
 *
 * MessageComposer 自己带 React.memo,但屏幕传给它的 7 个事件 handler 此前每次
 * 渲染都换引用:onSendVoice / onSendText / onEditVoice 是组件体内的普通函数,
 * onVoiceCapture / onVoiceCaptureStart / onInterruptTurn / onDictationPressIn 则是
 * 依赖里带 session 的 useCallback——流式期间会话每次发布新身份它们就全部换新。
 * memo 于是从不命中:1222 行的输入区(51 处 hook/Animated 调用)随屏幕每次
 * 重渲染全量陪跑。屏幕因任何原因重渲染时,只要与输入区无关的值没变,输入区
 * 就不应重渲染。
 *
 * 检测信号:mock 掉 MessageComposer 为带计数的 memo 组件,并记录每次重渲染时
 * 变化的 prop 名(RED 时直接指出是谁击穿了 memo)。
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { VibeCodingSessionScreen } from '../src/screens/vibecoding/VibeCodingSessionScreen';
import { ThemeContext } from '../src/theme/ThemeContext';
import { utilityMinimalist } from '../src/theme/themes/utilityMinimalist';
import { useControlCenterStore } from '../src/store/controlCenterStore';
import type { Device, Project, VibeCodingRun } from '../src/data/platformModels';

const mockGoBack = jest.fn();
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
let mockComposerRenders = 0;
/** 每次重渲染(相对上一次)变化的 prop 名——RED 时用它指出是谁击穿了 memo。 */
const mockComposerChangedProps: string[][] = [];
let mockLastComposerProps: Record<string, unknown> | null = null;
let mockComposerMounts = 0;
let mockComposerUnmounts = 0;

jest.mock('../src/components/vibecoding/MessageComposer', () => {
  const R = require('react');
  const MockComposer = R.memo(function MockComposer(props: Record<string, unknown>) {
    mockComposerRenders += 1;
    R.useEffect(() => {
      mockComposerMounts += 1;
      return () => {
        mockComposerUnmounts += 1;
      };
    }, []);
    if (mockLastComposerProps) {
      // 对称取并集:新增与消失的 key 都算变化(与 React shallowEqual 同口径)。
      mockComposerChangedProps.push(
        Array.from(
          new Set([...Object.keys(props), ...Object.keys(mockLastComposerProps)]),
        ).filter(
          key => !Object.is((props as any)[key], (mockLastComposerProps as any)[key]),
        ),
      );
    }
    mockLastComposerProps = props;
    return null;
  });
  return { MessageComposer: MockComposer };
});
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

describe('VibeCodingSessionScreen → 输入区 props 稳定性', () => {
  let screen: ReactTestRenderer.ReactTestRenderer | undefined;

  const renderScreen = async () => {
    await act(async () => {
      screen = ReactTestRenderer.create(
        <ThemeContext.Provider
          value={{
            theme: utilityMinimalist,
            mode: 'light',
            setMode: jest.fn(),
            isDark: false,
          }}>
          <VibeCodingSessionScreen />
        </ThemeContext.Provider>,
      );
    });
    return screen!;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockComposerRenders = 0;
    mockComposerChangedProps.length = 0;
    mockLastComposerProps = null;
    mockComposerMounts = 0;
    mockComposerUnmounts = 0;
    useControlCenterStore.setState({
      serverMode: false,
      devices: [device],
      projects: [project],
      vibeRuns: [run],
      approvals: [],
      wsConnected: true,
      loadAgentSessionDetail: jest.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    act(() => {
      screen?.unmount();
    });
    screen = undefined;
  });

  /** 挂载稳定之后,输入区每一次重渲染变化的 prop 名。 */
  const changedPropsSince = (baseline: number) => mockComposerChangedProps.slice(baseline);

  it('屏幕因无关的 store 状态重渲染时,输入区不陪跑', async () => {
    await renderScreen();
    expect(mockComposerRenders).toBeGreaterThan(0);
    const baseline = mockComposerChangedProps.length;

    // wsConnected 是屏幕直接订阅的状态:翻转必然让屏幕体重跑。
    act(() => {
      useControlCenterStore.setState({ wsConnected: false });
    });

    expect(mockComposerRenders).toBe(1);
    expect(changedPropsSince(baseline)).toEqual([]);
  });

  it('流式发布会话新身份(值与输入区无关)时,输入区不陪跑', async () => {
    await renderScreen();
    // 让发布节流的窗口过去,使下一次会话更新立即发布。
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 260));
    });
    const baseline = mockComposerChangedProps.length;
    const baselineRenders = mockComposerRenders;

    act(() => {
      useControlCenterStore.setState(state => ({
        vibeRuns: state.vibeRuns.map(existing =>
          existing.id === run.id
            ? { ...existing, currentStep: 'streaming step', lastActivityMs: 2 }
            : existing,
        ),
      }));
    });

    // 旧实现:输入区跟着重渲染一次,变化的 prop 正是那几个内联 handler。
    expect(changedPropsSince(baseline)).toEqual([]);
    expect(mockComposerRenders).toBe(baselineRenders);
    expect([mockComposerMounts, mockComposerUnmounts]).toEqual([1, 0]);
  });
});
