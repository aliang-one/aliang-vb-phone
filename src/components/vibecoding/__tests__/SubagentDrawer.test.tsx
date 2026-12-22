/**
 * SubagentDrawer 按需拉取契约测试。
 *
 * 2026-11-26 回归钉:拉取 effect 的依赖收敛到 event 的关键字段
 * (sessionId/taskId/phase)而非 event 引用——两个调用方都以内联对象字面量
 * 传 event,live 会话期间父层以 ≤5Hz 重渲染,若依赖引用则每次渲染取消重发,
 * 开抽屉即变成 ~5 次/秒的请求风暴 + spinner 永久闪烁。本测试用「换对象不换
 * 字段不重拉」钉住该修复;同时钉住换 taskId / phase 变化要重拉。
 *
 * BackgroundTasksPanel.test.tsx 同款手法:reanimated/safe-area 已全局 mock,
 * i18n 锁 zh。
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { fetchStructuredEventDetail } from '../../../api/sessions';
import { SubagentDrawer } from '../SubagentDrawer';
import type { StructuredActivityEvent } from '../../../data/platformModels';

jest.mock('../../../api/sessions', () => ({
  fetchStructuredEventDetail: jest.fn(),
}));

const fetchMock = fetchStructuredEventDetail as jest.MockedFunction<
  typeof fetchStructuredEventDetail
>;

type SubagentEvent = Extract<
  StructuredActivityEvent,
  { kind: 'subagent' }
> & { sessionId: string };

function makeEvent(overrides: Partial<SubagentEvent> = {}): SubagentEvent {
  return {
    kind: 'subagent',
    eventId: 'sub:task-1',
    serverEventId: 'se-1',
    messageId: 'msg-1',
    itemId: 'task-1',
    taskId: 'task-1',
    sessionId: 'sess-1',
    phase: 'progress',
    description: '调研任务',
    ...overrides,
  } as SubagentEvent;
}

async function flush() {
  await act(async () => {});
}

type TextNode = { props: { children?: unknown } };
function collectTexts(root: TestRenderer.ReactTestRenderer): string[] {
  const texts: string[] = [];
  root.root.findAllByType('Text' as never).forEach((node: TestRenderer.ReactTestInstance) => {
    const { children } = (node as unknown as TextNode).props;
    if (typeof children === 'string') texts.push(children);
  });
  return texts;
}

describe('SubagentDrawer 详情按需拉取', () => {
  // SUB-17 起运行中条目带 2s 轮询定时器:用例结束必须卸载 root,否则定时器把
  // 组件留在 Jest 环境里,teardown 后仍触发状态更新("update not wrapped in
  // act" + "import after environment torn down" 噪音)。
  const roots: TestRenderer.ReactTestRenderer[] = [];
  function mount(el: React.ReactElement) {
    let root!: TestRenderer.ReactTestRenderer;
    act(() => {
      root = TestRenderer.create(el);
    });
    roots.push(root);
    return root;
  }
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ text: '结果全文', truncated: false, tools: [] });
  });
  afterEach(() => {
    while (roots.length) {
      const root = roots.pop()!;
      act(() => root.unmount());
    }
  });

  // SUB-17(2026-12-22):工具轨迹要能看出「具体干了什么」。agent journal 的
  // summary 形如 `command="find ..." description="..."`,抽屉解析出 command
  // 作主行(默认折叠 2 行)、其余键进 meta(展开后显示)——真机实证此前只显示
  // 「Bash」一个词,用户看不到命令。
  it('工具卡解析 command 作主行,description 进 meta,默认折叠', async () => {
    fetchMock.mockResolvedValue({
      text: '',
      truncated: false,
      tools: [{
        tool: 'Bash',
        summary: 'command="find . -maxdepth 1 -type f | wc -l" description="统计顶层文件数"',
        is_error: false,
        ts: '2026-12-22T05:51:21Z',
      }],
    });
    const root = mount(<SubagentDrawer open event={makeEvent()} onClose={() => {}} />);
    await flush();
    const joined = collectTexts(root).join('\n');
    expect(joined).toContain('Bash');
    expect(joined).toContain('find . -maxdepth 1 -type f | wc -l');
    expect(joined).toContain('展开');
    // description 折叠期不显示
    expect(joined).not.toContain('统计顶层文件数');
  });

  it('父层以新对象引用反复重渲染(同 taskId/phase)→ 不触发额外重拉(轮询之外)', async () => {
    jest.useFakeTimers();
    try {
      const root = mount(<SubagentDrawer open event={makeEvent()} onClose={() => {}} />);
      await flush();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]).toEqual(['sess-1', 'synth:task-1']);

      // 模拟 live 会话父层 ≤5Hz 重渲染:每次都是全新对象、字段相同。
      for (let i = 0; i < 4; i++) {
        await act(async () => {
          root.update(<SubagentDrawer open event={makeEvent()} onClose={() => {}} />);
        });
      }
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // SUB-17:运行中条目按固定间隔轮询详情(工具轨迹增量只在详情里)。
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('SUB-17:轮询刷新期间保留已显示的工具轨迹,不闪回 spinner', async () => {
    jest.useFakeTimers();
    try {
      let resolveSecond!: (v: { text: string; truncated: boolean; tools: Array<{ tool: string; summary: string; is_error: boolean }> }) => void;
      fetchMock.mockResolvedValueOnce({
        text: '', truncated: false,
        tools: [{ tool: 'Bash', summary: 'echo first', is_error: false }],
      });
      fetchMock.mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }));
      const root = mount(<SubagentDrawer open event={makeEvent()} onClose={() => {}} />);
      await flush();
      await flush();
      let texts = collectTexts(root);
      expect(texts).toContain('echo first');
      expect(texts).not.toContain('详情拉取失败');

      // 第二次轮询在途(未 resolve):旧轨迹必须仍然可见。
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      texts = collectTexts(root);
      expect(texts).toContain('echo first');

      // 新轨迹到达后替换显示。
      await act(async () => {
        resolveSecond({
          text: '', truncated: false,
          tools: [{ tool: 'Bash', summary: 'echo second', is_error: false }],
        });
      });
      texts = collectTexts(root);
      expect(texts).toContain('echo second');
      expect(texts).not.toContain('echo first');
    } finally {
      jest.useRealTimers();
    }
  });

  it('换 taskId → 重拉新任务的 synth 详情', async () => {
    const root = mount(<SubagentDrawer open event={makeEvent()} onClose={() => {}} />);
    await flush();
    act(() => {
      root.update(
        <SubagentDrawer
          open
          event={makeEvent({ taskId: 'task-2', eventId: 'sub:task-2', itemId: 'task-2' })}
          onClose={() => {}}
        />,
      );
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]).toEqual(['sess-1', 'synth:task-2']);
  });

  it('phase 变化(running→终态)→ 重拉,抽屉里能看到最终结果', async () => {
    const root = mount(<SubagentDrawer open event={makeEvent({ phase: 'progress' })} onClose={() => {}} />);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => {
      root.update(
        <SubagentDrawer open event={makeEvent({ phase: 'completed', durationMs: 30_000 })} onClose={() => {}} />,
      );
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('关闭态(open=false)不拉取', async () => {
    mount(<SubagentDrawer open={false} event={null} onClose={() => {}} />);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('拉取失败 → 显示不可用文案而非空白', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network'));
    const root = mount(<SubagentDrawer open event={makeEvent()} onClose={() => {}} />);
    await flush();
    expect(collectTexts(root).join('\n')).toContain('详情拉取失败');
  });
});
