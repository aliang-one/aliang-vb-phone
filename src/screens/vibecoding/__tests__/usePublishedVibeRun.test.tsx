/**
 * usePublishedVibeRun — 聊天屏对"被查看会话"的发布节流门。
 *
 * 流式期间每个 100ms flush 都会给被查看会话新对象身份,5000 行的屏幕组件体若
 * 直接订阅原始 run 就以 10Hz 全量重跑。此 hook 把"发布"节流到 5Hz(活跃:
 * queued/running/cancelling),非活跃/终止立即发布(settle、失败、等待审批的
 * 翻面零延迟)。
 *
 * 2026-12-15 修订:节流必须发生在**订阅之外**。旧实现内部用 useVibeRun(原始
 * 订阅)——hook 在屏幕组件里调用,屏幕体早已随每次合批重跑,节流只节了往下游传
 * 的值。现在 hook 自己用 store.subscribe 订阅,订阅方只在"发布"时重渲染。
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';

jest.mock('../../../services/platformTransport', () => ({
  platformTransport: {
    disconnect: jest.fn(),
    loadSnapshot: jest.fn(),
    connect: jest.fn(),
  },
}));

import { useControlCenterStore } from '../../../store/controlCenterStore';
import {
  usePublishedVibeRun,
  LIVE_SESSION_PUBLISH_MS,
} from '../usePublishedVibeRun';
import type { VibeCodingRun } from '../../../data/platformModels';

const makeRun = (over: Partial<VibeCodingRun>): VibeCodingRun =>
  ({
    id: 'a',
    title: 'A',
    status: 'running',
    risk: 'medium',
    model: 'glm-5.3',
    modelConfigVersion: 1,
    updatedAt: '',
    transcript: [],
    events: [],
    structuredEvents: [],
    suggestions: [],
    branch: '',
    currentStep: '',
    objective: '',
    directory: '',
    projectId: '',
    ...over,
  }) as VibeCodingRun;

const liveRun = (over: Partial<VibeCodingRun> = {}) =>
  makeRun({ status: 'running', runState: 'running', runStateVersion: 2, ...over });
const settledRun = (over: Partial<VibeCodingRun> = {}) =>
  makeRun({ status: 'idle', runState: 'completed', runStateVersion: 3, ...over });

const seedRuns = (runs: VibeCodingRun[]) => {
  useControlCenterStore.setState({ vibeRuns: runs });
};

/** 模拟一次流式合批提交:被查看会话换新身份(内容也变)。 */
const flushRun = (run: VibeCodingRun) => {
  act(() => {
    useControlCenterStore.setState(state => ({
      vibeRuns: state.vibeRuns.map(existing => (existing.id === run.id ? run : existing)),
    }));
  });
};

let renderCount = 0;
let lastPublished: VibeCodingRun | undefined;

const Host: React.FC<{ sessionId: string | undefined }> = ({ sessionId }) => {
  renderCount += 1;
  lastPublished = usePublishedVibeRun(sessionId);
  return <Text>{lastPublished?.status ?? 'none'}</Text>;
};

describe('usePublishedVibeRun', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    renderCount = 0;
    lastPublished = undefined;
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('活跃会话:store 身份翻转被合流,LIVE_SESSION_PUBLISH_MS 内不发布', () => {
    seedRuns([liveRun({ id: 'a' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });
    expect(lastPublished?.status).toBe('running');

    // 100ms flush:新身份、内容变化(step 更新)。
    flushRun(liveRun({ id: 'a', currentStep: 'step-2' }));
    act(() => {
      jest.advanceTimersByTime(50);
    });
    // 未到发布窗口:屏幕仍看到旧对象。
    expect(lastPublished?.currentStep).toBe('');

    act(() => {
      jest.advanceTimersByTime(LIVE_SESSION_PUBLISH_MS);
    });
    // 窗口到:最新值发布。
    expect(lastPublished?.currentStep).toBe('step-2');
    renderer.unmount();
  });

  test('订阅方不随每次合批重渲染:流式 2 秒 20 次 flush,只按发布节拍重渲', () => {
    seedRuns([liveRun({ id: 'a' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });
    const baseline = renderCount;

    for (let tick = 1; tick <= 20; tick += 1) {
      flushRun(liveRun({ id: 'a', currentStep: `step-${tick}` }));
      act(() => {
        jest.advanceTimersByTime(100);
      });
    }

    // 2 秒 / 200ms 发布窗口 ≈ 10 次发布;旧实现(原始订阅)是 20 次全量重跑。
    expect(renderCount - baseline).toBeLessThanOrEqual(11);
    expect(renderCount - baseline).toBeLessThan(20);
    // 且发布的确追上了最新值。
    expect(lastPublished?.currentStep).toBe('step-20');
    renderer.unmount();
  });

  test('与会话无关的 store 变更不重渲染订阅方', () => {
    seedRuns([liveRun({ id: 'a' }), settledRun({ id: 'b' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });
    const baseline = renderCount;

    act(() => {
      useControlCenterStore.setState({ wsConnected: false });
    });
    flushRun(settledRun({ id: 'b', currentStep: 'other-session' }));
    act(() => {
      jest.advanceTimersByTime(LIVE_SESSION_PUBLISH_MS * 2);
    });

    expect(renderCount).toBe(baseline);
    renderer.unmount();
  });

  test('非活跃会话:身份翻转立即发布(0ms 门)', () => {
    seedRuns([settledRun({ id: 'a' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });

    flushRun(settledRun({ id: 'a', currentStep: 'done-x' }));
    expect(lastPublished?.currentStep).toBe('done-x');
    renderer.unmount();
  });

  test('settle 翻面:running→idle 立即发布,不拖尾 200ms', () => {
    seedRuns([liveRun({ id: 'a' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });

    // 回合结束:settle 广播把 status 翻成 idle。
    flushRun(settledRun({ id: 'a', currentStep: 'final' }));
    expect(lastPublished?.status).toBe('idle');
    expect(lastPublished?.currentStep).toBe('final');
    renderer.unmount();
  });

  test('订阅不存在的会话:稳定返回 undefined,不抖动', () => {
    seedRuns([settledRun({ id: 'b' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });
    expect(lastPublished).toBeUndefined();
    const baseline = renderCount;
    flushRun(settledRun({ id: 'b', currentStep: 'x' }));
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(lastPublished).toBeUndefined();
    expect(renderCount).toBe(baseline);
    renderer.unmount();
  });

  test('切换会话:首帧即返回新会话的 run,不残留旧会话的值', () => {
    seedRuns([liveRun({ id: 'a', currentStep: 'a-step' }), liveRun({ id: 'b', currentStep: 'b-step' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });
    expect(lastPublished?.id).toBe('a');

    act(() => {
      renderer.update(<Host sessionId="b" />);
    });
    expect(lastPublished?.id).toBe('b');
    expect(lastPublished?.currentStep).toBe('b-step');

    // 旧会话此后再怎么流式,也不再影响新会话的订阅方。
    const baseline = renderCount;
    flushRun(liveRun({ id: 'a', currentStep: 'a-later' }));
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(lastPublished?.id).toBe('b');
    expect(renderCount).toBe(baseline);
    renderer.unmount();
  });

  test('卸载后订阅取消:之后的 store 变更不再触发发布', () => {
    seedRuns([liveRun({ id: 'a' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });
    act(() => {
      renderer.unmount();
    });
    const baseline = renderCount;
    expect(() => {
      flushRun(liveRun({ id: 'a', currentStep: 'after-unmount' }));
      act(() => {
        jest.advanceTimersByTime(1_000);
      });
    }).not.toThrow();
    expect(renderCount).toBe(baseline);
  });

  test('挂载与订阅之间漏掉的更新会被补上', () => {
    seedRuns([liveRun({ id: 'a', currentStep: 'before-mount' })]);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Host sessionId="a" />);
    });
    // 首次提交后、effect 订阅前发生的一次更新(由同步的 getState 读到)。
    flushRun(settledRun({ id: 'a', currentStep: 'right-after-mount' }));
    expect(lastPublished?.currentStep).toBe('right-after-mount');
    renderer.unmount();
  });
});
