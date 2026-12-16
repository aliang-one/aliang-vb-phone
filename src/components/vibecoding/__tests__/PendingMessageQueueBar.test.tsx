/**
 * RUN-10 队列条渲染契约：排队条目按序可见、失败态显示原因与「继续」入口、
 * 取消入口按条与整队两档。队列真值在服务端，组件纯展示。
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach } from '@jest/globals';

import { PendingMessageQueueBar } from '../PendingMessageQueueBar';
import type { PendingMessage } from '../../../data/platformModels';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'session.queue.queueTitle': `排队中 · ${opts?.count} 条`,
        'session.queue.queuePosition': `第 ${opts?.position} 条`,
        'session.queue.queueBlockedRunFailed': '上一回合失败，队列已停住',
        'session.queue.queueResume': '继续',
        'session.queue.queueCancel': '取消',
        'session.queue.queueCancelAll': '全部取消',
      };
      return map[key] ?? key;
    },
  }),
}));

const msg = (id: string, content: string, blockedReason?: string): PendingMessage =>
  ({ id, content, mode: 'text', createdAt: 't', blockedReason });

// Text 的 children 可能是 JSX 拼接（数组），递归拍平成一个字符串。
const flatten = (v: unknown): string =>
  Array.isArray(v) ? v.map(flatten).join('') : typeof v === 'string' || typeof v === 'number' ? String(v) : '';
const texts = (root: TestRenderer.ReactTestRenderer): string[] =>
  root.root.findAllByType('Text' as never).map((node: TestRenderer.ReactTestInstance) =>
    flatten((node.props as { children?: unknown }).children));

describe('PendingMessageQueueBar', () => {
  const roots: TestRenderer.ReactTestRenderer[] = [];
  function mount(el: React.ReactElement) {
    let root!: TestRenderer.ReactTestRenderer;
    act(() => { root = TestRenderer.create(el); });
    roots.push(root);
    return root;
  }
  afterEach(() => {
    while (roots.length) {
      const root = roots.pop()!;
      act(() => root.unmount());
    }
  });

  it('空队列不渲染', () => {
    const root = mount(<PendingMessageQueueBar queue={[]} onResume={() => {}} onCancel={() => {}} />);
    expect(root.toJSON()).toBeNull();
  });

  it('按序显示排队条目,不带继续入口(运行中)', () => {
    const root = mount(
      <PendingMessageQueueBar queue={[msg('a', '第二条'), msg('b', '第三条')]} onResume={() => {}} onCancel={() => {}} />,
    );
    const t = texts(root).join('\n');
    expect(t).toContain('排队中 · 2 条');
    expect(t).toContain('第 1 条 · 第二条');
    expect(t).toContain('第 2 条 · 第三条');
    expect(t).not.toContain('继续');
    expect(t).toContain('全部取消');
  });

  it('失败停住:显示原因 + 继续入口;点继续/取消触发回调', () => {
    const onResume = jest.fn();
    const onCancel = jest.fn();
    const root = mount(
      <PendingMessageQueueBar queue={[msg('a', '第二条', 'run_failed')]} onResume={onResume} onCancel={onCancel} />,
    );
    const t = texts(root).join('\n');
    expect(t).toContain('上一回合失败，队列已停住');
    const buttonText = (b: TestRenderer.ReactTestInstance): string =>
      b.findAllByType('Text' as never).map((n: TestRenderer.ReactTestInstance) =>
        flatten((n.props as { children?: unknown }).children)).join('');
    const resumeBtn = root.root.findAllByProps({ accessibilityRole: 'button' }).find(b => buttonText(b).includes('继续'));
    expect(resumeBtn).toBeDefined();
    act(() => { resumeBtn!.props.onPress(); });
    expect(onResume).toHaveBeenCalledTimes(1);
    const cancelBtn = root.root.findAllByProps({ accessibilityLabel: '取消' })[0];
    act(() => { cancelBtn.props.onPress(); });
    expect(onCancel).toHaveBeenCalledWith('a');
  });
});
