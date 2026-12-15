/**
 * useConversationTranscript — 回合窗口按气泡重量分批挂载(2026-12-15 冻屏 RCA)。
 *
 * 打开重会话时旧实现在首个 commit 同步挂载末尾 12 个回合的全部气泡(工具密集
 * 的会话一个回合几十条),JS 线程与主线程被一次 mount 事务同时占满。现在首帧
 * 只挂载重量上限(TURN_MOUNT_WEIGHT_CAP 个气泡)内的末尾回合,不足 12 个的部分
 * 随后按重量分批补齐——最终窗口仍是 12 个回合,只是挂载被摊开。
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import type { AgentMessage, VibeCodingRun } from '../../../data/platformModels';
import {
  useConversationTranscript,
  TURN_MOUNT_WEIGHT_CAP,
} from '../useConversationTranscript';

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

const makeRun = (transcript: AgentMessage[]): VibeCodingRun =>
  ({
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
    transcript,
    events: [],
    structuredEvents: [],
  }) as VibeCodingRun;

type Transcript = ReturnType<typeof useConversationTranscript>;

describe('useConversationTranscript — 回合窗口按气泡重量分批挂载', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const mount = (transcript: AgentMessage[]) => {
    const run = makeRun(transcript);
    let latest!: Transcript;
    const Harness: React.FC = () => {
      latest = useConversationTranscript({
        session: run,
        targetSessionId: run.id,
        isSessionLive: false,
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness />);
    });
    const tick = (ms = 32) => {
      act(() => {
        jest.advanceTimersByTime(ms);
      });
    };
    const unmount = () => {
      act(() => {
        renderer?.unmount();
      });
    };
    return { get latest() { return latest; }, tick, unmount };
  };

  it('重会话首帧只挂载重量上限内的末尾回合(旧实现:12 个回合一口气挂载)', () => {
    const h = mount(buildTranscript(TURN_COUNT));
    const perTurnBubbles = TURN_WEIGHT;
    expect(h.latest.conversationTurns).toHaveLength(TURN_COUNT);
    const expectedInitialTurns = Math.floor(TURN_MOUNT_WEIGHT_CAP / perTurnBubbles);
    expect(h.latest.visibleTurns).toHaveLength(expectedInitialTurns);
    expect(h.latest.turnList.visibleCount).toBe(expectedInitialTurns);
    expect(h.latest.turnListHasMore).toBe(true);
    // 是末尾的回合。
    expect(h.latest.visibleTurns[h.latest.visibleTurns.length - 1].id).toBe(
      `turn:u${TURN_COUNT - 1}`,
    );
    h.unmount();
  });

  it('不足 12 个回合的部分随后按重量分批补齐,每批挂载的气泡数不超上限', () => {
    const h = mount(buildTranscript(TURN_COUNT));
    const bubbleCounts = [h.latest.visibleTurns.reduce((sum, turn) => sum + turn.messages.length, 0)];
    for (let i = 0; i < 12; i += 1) {
      h.tick();
      bubbleCounts.push(
        h.latest.visibleTurns.reduce((sum, turn) => sum + turn.messages.length, 0),
      );
    }
    expect(h.latest.visibleTurns).toHaveLength(12);
    // 首帧不超过上限;此后每拍新增的气泡也不超过上限。
    expect(bubbleCounts[0]).toBeLessThanOrEqual(TURN_MOUNT_WEIGHT_CAP);
    bubbleCounts.slice(1).forEach((count, index) => {
      expect(count - bubbleCounts[index]).toBeLessThanOrEqual(TURN_MOUNT_WEIGHT_CAP);
      expect(count).toBeGreaterThanOrEqual(bubbleCounts[index]);
    });
    h.unmount();
  });

  it('原地切换会话且活跃度同时翻转:切换那一帧就是新会话的转录,重会话照样受限', () => {
    // 节流发布若不同步换 key,切换帧会拿着「新 isSessionLive + 旧会话转录」重建
    // 回合列表,重量闸把这个新数组当成「新列表到达」提前裁决,真正的重会话列表
    // 下一帧到达时反而不受限(2026-12-15 复审)。
    const lightA = {
      ...makeRun([
        { id: 'uA0', role: 'user', content: 'q', timestamp: '10:00:00' },
        { id: 'aA0', role: 'assistant', content: 'a', timestamp: '10:00:01' },
        { id: 'uA1', role: 'user', content: 'q', timestamp: '10:00:02' },
        { id: 'aA1', role: 'assistant', content: 'a', timestamp: '10:00:03' },
      ]),
      id: 'sess-A',
    };
    const heavyB = { ...makeRun(buildTranscript(TURN_COUNT)), id: 'sess-B' };
    let latest!: Transcript;
    const Harness: React.FC<{ session: VibeCodingRun; live: boolean }> = ({ session, live }) => {
      latest = useConversationTranscript({
        session,
        targetSessionId: session.id,
        isSessionLive: live,
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness session={lightA} live={false} />);
    });
    expect(latest.visibleTurns).toHaveLength(2);
    expect(latest.visibleTurns[0].id).toBe('turn:uA0');

    act(() => {
      renderer!.update(<Harness session={heavyB} live />);
    });
    // 切换帧:看到的已经是 B 的回合,且首帧受限(不是 A 的列表也不是满窗)。
    expect(latest.visibleTurns).toHaveLength(2);
    expect(latest.visibleTurns.every(turn => turn.id.startsWith('turn:u'))).toBe(true);
    expect(latest.conversationTurns).toHaveLength(TURN_COUNT);
    expect(latest.turnList.visibleCount).toBe(2);

    act(() => {
      jest.advanceTimersByTime(32 * 10);
    });
    expect(latest.visibleTurns).toHaveLength(12);
    act(() => {
      renderer?.unmount();
    });
  });

  it('轻会话:首帧即 12 个回合,不安排补齐', () => {
    const transcript: AgentMessage[] = [];
    for (let turn = 0; turn < TURN_COUNT; turn += 1) {
      transcript.push(
        {
          id: `u${turn}`,
          role: 'user',
          content: `question ${turn}`,
          timestamp: `10:${String(turn).padStart(2, '0')}:00`,
        },
        {
          id: `a${turn}`,
          role: 'assistant',
          content: `answer ${turn}`,
          timestamp: `10:${String(turn).padStart(2, '0')}:30`,
        },
      );
    }
    const h = mount(transcript);
    expect(h.latest.visibleTurns).toHaveLength(12);
    h.tick(32 * 10);
    expect(h.latest.visibleTurns).toHaveLength(12);
    h.unmount();
  });
});
