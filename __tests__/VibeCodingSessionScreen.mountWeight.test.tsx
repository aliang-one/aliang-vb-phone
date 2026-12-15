/**
 * 会话屏打开重会话:首帧挂载的气泡数有上限,其余分批补齐(2026-12-15 冻屏 RCA)。
 *
 * TranscriptMessageList 是「每条消息一个」的重组件。旧实现打开会话时首个 commit
 * 同步挂载末尾 12 个回合的全部气泡;现在首帧只挂载重量上限内的末尾回合,不足的
 * 部分按重量分批补齐——每个 commit 挂载的气泡数都有上限,且每条消息只挂载一次。
 *
 * 检测信号:mock 掉 TranscriptMessageList 为带计数的最小组件,按消息 id 记录
 * 「当前已挂载」集合,逐拍观察集合大小的增量。
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { VibeCodingSessionScreen } from '../src/screens/vibecoding/VibeCodingSessionScreen';
import { ThemeContext } from '../src/theme/ThemeContext';
import { utilityMinimalist } from '../src/theme/themes/utilityMinimalist';
import { useControlCenterStore } from '../src/store/controlCenterStore';
import { TURN_MOUNT_WEIGHT_CAP } from '../src/screens/vibecoding/useConversationTranscript';
import type { AgentMessage, VibeCodingRun } from '../src/data/platformModels';

const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    goBack: mockGoBack,
    navigate: jest.fn(),
    setParams: jest.fn(),
    canGoBack: () => true,
    isFocused: () => true,
  }),
  useRoute: () => ({ params: { sessionId: 'sess-heavy' } }),
  useFocusEffect: jest.fn(),
}));

const TURN_WEIGHT = 40;
const TURN_COUNT = 30;
/** 每回合:user + 39 条 assistant = 40 个气泡。 */
const buildTranscript = (turns: number): AgentMessage[] => {
  const messages: AgentMessage[] = [];
  for (let turn = 0; turn < turns; turn += 1) {
    messages.push({
      id: `u${turn}`,
      role: 'user',
      content: `question ${turn}`,
      timestamp: `10:${String(turn).padStart(2, '0')}:00`,
    });
    for (let i = 1; i < TURN_WEIGHT; i += 1) {
      messages.push({
        id: `a${turn}-${i}`,
        role: 'assistant',
        content: `answer ${turn}#${i}`,
        timestamp: `10:${String(turn).padStart(2, '0')}:${String(i).padStart(2, '0')}`,
      });
    }
  }
  return messages;
};

/** 当前已挂载的气泡(按消息 id),以及累计挂载次数(用于断言不重挂载)。 */
const mockMountedBubbleIds = new Set<string>();
let mockBubbleMountCount = 0;
jest.mock('../src/components/vibecoding/TranscriptMessageList', () => {
  const R = require('react');
  const MockBubble = R.memo(function MockBubble(props: { message: { id: string } }) {
    const id = props.message.id;
    R.useEffect(() => {
      mockMountedBubbleIds.add(id);
      mockBubbleMountCount += 1;
      return () => {
        mockMountedBubbleIds.delete(id);
      };
    }, [id]);
    return null;
  });
  return { TranscriptMessageList: MockBubble };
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

const heavyRun: VibeCodingRun = {
  id: 'sess-heavy',
  title: 'Heavy',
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
  transcript: buildTranscript(TURN_COUNT),
  events: [],
  structuredEvents: [],
} as VibeCodingRun;

describe('VibeCodingSessionScreen — 打开重会话按气泡重量分批挂载', () => {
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

  const tick = (ms = 32) => {
    act(() => {
      jest.advanceTimersByTime(ms);
    });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockMountedBubbleIds.clear();
    mockBubbleMountCount = 0;
    useControlCenterStore.setState({
      serverMode: false,
      devices: [],
      projects: [],
      vibeRuns: [heavyRun],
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
    jest.useRealTimers();
  });

  it('首帧挂载的气泡数不超过上限,随后每拍增量也不超过上限,最终 12 个回合且每条只挂载一次', async () => {
    await renderScreen();
    // 旧实现:首帧即 12 个回合 = 480 个气泡。
    expect(mockMountedBubbleIds.size).toBe(TURN_MOUNT_WEIGHT_CAP);
    expect(mockBubbleMountCount).toBe(TURN_MOUNT_WEIGHT_CAP);

    const sizes = [mockMountedBubbleIds.size];
    for (let i = 0; i < 20; i += 1) {
      tick();
      sizes.push(mockMountedBubbleIds.size);
    }
    sizes.forEach((size, index) => {
      if (index === 0) return;
      expect(size - sizes[index - 1]).toBeLessThanOrEqual(TURN_MOUNT_WEIGHT_CAP);
      expect(size).toBeGreaterThanOrEqual(sizes[index - 1]);
    });
    // 最终窗口仍是 12 个回合(= 480 个气泡),且每条消息只挂载过一次。
    expect(mockMountedBubbleIds.size).toBe(12 * TURN_WEIGHT);
    expect(mockBubbleMountCount).toBe(12 * TURN_WEIGHT);
    // 是末尾的回合。
    expect(mockMountedBubbleIds.has(`u${TURN_COUNT - 1}`)).toBe(true);
    expect(mockMountedBubbleIds.has(`u${TURN_COUNT - 13}`)).toBe(false);
  });
});
