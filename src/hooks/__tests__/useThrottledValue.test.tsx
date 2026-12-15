/**
 * useThrottledValue — resetKey 语义(2026-12-15 冻屏 RCA 复审)。
 *
 * 切换会话时(同一个屏实例、params 原地合并),useThrottledValue 的发布值要在
 * effect 里才跟上,切换的那一帧仍返回上一个会话的转录——下游按值重建的
 * memo(conversationTurns)于是用「新 isSessionLive + 旧转录」算出一个新数组,
 * 把首屏重量闸错判成「新列表到达」。带 resetKey 后:key 变化的那一帧渲染期即
 * 返回新值,旧 key 的在途节流定时器作废。
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import { useThrottledValue } from '../useThrottledValue';

describe('useThrottledValue — resetKey', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const mount = () => {
    let latest!: string;
    const Harness: React.FC<{ value: string; resetKey: string }> = ({ value, resetKey }) => {
      latest = useThrottledValue(value, 200, resetKey);
      return <Text>{latest}</Text>;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness value="a" resetKey="s1" />);
    });
    const update = (value: string, resetKey: string) => {
      act(() => {
        renderer!.update(<Harness value={value} resetKey={resetKey} />);
      });
    };
    const tick = (ms = 200) => {
      act(() => {
        jest.advanceTimersByTime(ms);
      });
    };
    const unmount = () => {
      act(() => {
        renderer?.unmount();
      });
    };
    return { get latest() { return latest; }, update, tick, unmount };
  };

  it('resetKey 变化的那一帧即返回新值,不等节流窗口', () => {
    const h = mount();
    expect(h.latest).toBe('a');
    h.update('b', 's2');
    expect(h.latest).toBe('b');
    h.tick(500);
    expect(h.latest).toBe('b');
    h.unmount();
  });

  it('resetKey 不变:保持原节流语义', () => {
    const h = mount();
    h.update('b', 's1');
    expect(h.latest).toBe('a');
    h.tick(200);
    expect(h.latest).toBe('b');
    h.unmount();
  });

  it('resetKey 变化时旧 key 的在途节流定时器作废:旧值不会再冒出来', () => {
    const h = mount();
    h.update('b', 's1'); // 在途(窗口内)
    h.update('c', 's2'); // 切会话
    expect(h.latest).toBe('c');
    h.tick(500);
    expect(h.latest).toBe('c');
    h.unmount();
  });
});
