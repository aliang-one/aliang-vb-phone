import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import {
  Dimensions,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { ConversationScrubber } from '../src/components/vibecoding/ConversationScrubber';
import type { ScrubberStop } from '../src/utils/conversationScrubber';

const stops: ScrubberStop[] = [
  { id: 'u1', role: 'user', timestamp: '10:01', preview: 'First prompt' },
  { id: 'u2', role: 'user', timestamp: '10:03', preview: 'Second prompt' },
];

const marks = [
  { id: 'u1', role: 'user' as const, active: true, visible: true },
  { id: 'a1', role: 'assistant' as const, active: false, visible: true },
  { id: 'u2', role: 'user' as const, active: false, visible: true },
];

describe('ConversationScrubber (loupe)', () => {
  it('renders the compact rail with no expand trigger', () => {
    let screen!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      screen = ReactTestRenderer.create(
        <ConversationScrubber
          collapsedMarks={marks}
          stops={stops}
          activeStopId="u1"
          onCommit={jest.fn()}
        />,
      );
    });

    // The rail is a plain View (press-drag drives the loupe) — never a
    // tappable button that expands into a modal.
    const buttons = screen.root.findAllByType(TouchableOpacity);
    expect(buttons).toHaveLength(0);

    // Marks render as ticks.
    expect(screen.root.findAllByType(View).length).toBeGreaterThan(marks.length);
  });

  it('renders nothing when there are no marks', () => {
    let screen!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      screen = ReactTestRenderer.create(
        <ConversationScrubber
          collapsedMarks={[]}
          stops={stops}
          onCommit={jest.fn()}
        />,
      );
    });
    expect(screen.root.children.length).toBe(0);
  });

  it('keeps the loupe hidden while idle (no preview text rendered)', () => {
    let screen!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      screen = ReactTestRenderer.create(
        <ConversationScrubber
          collapsedMarks={marks}
          stops={stops}
          activeStopId="u2"
          onCommit={jest.fn()}
        />,
      );
    });

    // Idle state = just the rail ticks (all Views). The loupe — which would
    // carry the preview Text — only mounts while the finger is down, so no
    // Text should be present until a gesture begins.
    expect(screen.root.findAllByType(Text)).toHaveLength(0);
  });

  it('gives the slim rail a generous touch target so taps actually land', () => {
    // 胶囊本体只有 16×~200px, 悬在右缘——裸点命中率极低。hitSlop 把可点区
    // 撑到 ~48px 宽、上下各外扩, 视觉不变。
    let screen!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      screen = ReactTestRenderer.create(
        <ConversationScrubber
          collapsedMarks={marks}
          stops={stops}
          activeStopId="u1"
          onCommit={jest.fn()}
        />,
      );
    });

    const rail = screen.root.find(node => node.props.testID === 'scrubber-rail');
    expect(rail.props.hitSlop).toEqual({
      top: 24,
      bottom: 36,
      left: 20,
      right: 12,
    });
  });

  it('keeps an explicit, count-derived band height (compact pitch, no collapse)', () => {
    // 刻度带(band)高度显式且随刻度数走(3 marks → 56px):间距太大鱼眼波包就散。
    // 刻度全部挂在 band 里(absolute), band 尺寸不依赖内容 → 永不塌缩。
    let screen!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      screen = ReactTestRenderer.create(
        <ConversationScrubber
          collapsedMarks={marks}
          stops={stops}
          activeStopId="u1"
          onCommit={jest.fn()}
        />,
      );
    });

    const band = screen.root.find(
      node => node.props.testID === 'scrubber-rail-band',
    );
    const style: Record<string, unknown> = Object.assign(
      {},
      ...(Array.isArray(band.props.style) ? band.props.style : [band.props.style]),
    );
    expect(style.height).toBe(56);
  });

  it('clips the capsule so marks and border render as one surface', () => {
    // 鱼眼凸起必须被胶囊吞下(headroom 由按下时的框架伸展提供),
    // 边框 overflow 回到 hidden——刻度与边框一体渲染, 不再有溢出。
    let screen!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      screen = ReactTestRenderer.create(
        <ConversationScrubber
          collapsedMarks={marks}
          stops={stops}
          activeStopId="u1"
          onCommit={jest.fn()}
        />,
      );
    });

    const rail = screen.root.find(node => node.props.testID === 'scrubber-rail');
    const style: Record<string, unknown> = Object.assign(
      {},
      ...(Array.isArray(rail.props.style) ? rail.props.style : [rail.props.style]),
    );
    expect(style.overflow).toBe('hidden');
  });
});

/**
 * 会话列内缩(2026-12-05 iPad 适配审查 P3 + 设计复核):整屏打开的会话页在 iPad
 * 上把正文/输入区收成一列,进度条却仍钉在窗口右缘。新增 `rightInset` 让胶囊、
 * 其下的回到底部按钮槽、放大镜一起内移;缺省/0 时 iPhone 几何逐项不变。
 *
 * 命中带是 JS 侧的二次判据(原生命中已被胶囊的 hitSlop 框限定),内移后必须
 * 同时有下界与右界;move 协商用触点起点判定——RN 的 gestureState.x0 在
 * onResponderGrant 之前恒为 0,旧代码那一行是死代码。
 */
describe('ConversationScrubber rightInset(会话列内缩)', () => {
  // Dimensions.set 改写模块级全局(省略 screen 时会一并覆盖 screen):
  // 先快照,卸载渲染器后再还原。
  const INITIAL_DIMS = {
    window: Dimensions.get('window'),
    screen: Dimensions.get('screen'),
  };
  let screen: ReactTestRenderer.ReactTestRenderer | undefined;

  const setWindow = (width: number, height: number) => {
    act(() => {
      Dimensions.set({
        window: { width, height, scale: 2, fontScale: 1 },
        screen: { width, height, scale: 2, fontScale: 1 },
      });
    });
  };

  let commit: jest.Mock;

  beforeEach(() => {
    setWindow(1366, 1024);
    commit = jest.fn();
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

  const render = (rightInset?: number) => {
    act(() => {
      screen = ReactTestRenderer.create(
        <ConversationScrubber
          collapsedMarks={marks}
          stops={stops}
          activeStopId="u1"
          onCommit={commit}
          rightInset={rightInset}
          belowRail={<View testID="scrubber-test-fab" />}
        />,
      );
    });
    return screen!;
  };

  const rail = () =>
    screen!.root.find(node => node.props.testID === 'scrubber-rail');
  const flat = (style: unknown): Record<string, unknown> =>
    StyleSheet.flatten(style as StyleProp<ViewStyle>) as Record<string, unknown>;
  const slot = () =>
    screen!.root.find(node => node.props.testID === 'scrubber-below-rail-slot');
  const loupe = () =>
    screen!.root.find(node => node.props.testID === 'scrubber-loupe');
  const startClaims = (pageX: number) =>
    rail().props.onStartShouldSetResponder({ nativeEvent: { pageX } }) as boolean;

  // RN TouchHistoryMath 需要的合成触点(touchBank 是按触点下标索引的数组)。
  const touchHistory = (
    x: number,
    y: number,
    previousX = x,
    previousY = y,
    stamp = 2,
  ) => ({
    numberActiveTouches: 1,
    indexOfSingleActiveTouch: 0,
    mostRecentlyPressedTouchID: 'touch.1',
    mostRecentTimeStamp: stamp,
    touchBank: [
      {
        touchActive: true,
        startPageX: previousX,
        startPageY: previousY,
        currentPageX: x,
        currentPageY: y,
        previousPageX: previousX,
        previousPageY: previousY,
        touchPreviousPageX: previousX,
        touchPreviousPageY: previousY,
        startTimeStamp: 1,
        currentTimeStamp: stamp,
        previousTimeStamp: 1,
      },
    ],
    touched: { 'touch.1': true },
    touchedAt: { 'touch.1': 1 },
  });
  const touchAt = (
    x: number,
    y: number,
    previous: [number, number] = [x, y],
  ) => ({
    nativeEvent: { pageX: x, pageY: y, touches: [{}] },
    touchHistory: touchHistory(x, y, previous[0], previous[1]),
  });

  /** 按下胶囊:放大镜只在 measure 回调之后挂载,测试里 measure 是空桩。 */
  const press = (x: number, y: number) => {
    const instance = rail().instance as unknown as {
      measure: (cb: (...args: number[]) => void) => void;
    };
    instance.measure = cb => cb(0, 0, 16, 44, 0, 172);
    act(() => {
      rail().props.onStartShouldSetResponderCapture(touchAt(x, y) as never);
      rail().props.onResponderGrant(touchAt(x, y) as never);
    });
  };

  it('rightInset 缺省:iPhone 右缘几何逐项不变', () => {
    render();
    expect(flat(rail().props.style).right).toBe(7);
    expect(flat(slot().props.style).right).toBe(-3);
    expect(rail().props.hitSlop).toEqual({
      top: 24,
      bottom: 36,
      left: 20,
      right: 12,
    });
    press(1358, 300);
    expect(flat(loupe().props.style).right).toBe(38);
  });

  it('rightInset 让胶囊、回到底部按钮槽、放大镜一起内移', () => {
    render(80);
    expect(flat(rail().props.style).right).toBe(87);
    // 槽的纵向位置不随内移改变(仍紧贴胶囊下方)。
    expect(flat(slot().props.style)).toMatchObject({ right: 77, top: 252 });
    press(1270, 300);
    expect(flat(loupe().props.style).right).toBe(118);
  });

  it('命中带随 rightInset 平移,并且有右界(胶囊右侧的 dead gutter 不抢占)', () => {
    render(80);
    // W=1366,rightInset=80 → 右缘参照 1286;带 = [1286-48, 1286+5]。
    expect(startClaims(1237)).toBe(false);
    expect(startClaims(1238)).toBe(true);
    expect(startClaims(1270)).toBe(true);
    // hitSlop.right 12 - 胶囊右距 7 = 右溢 5pt,不得被右界裁掉。
    expect(startClaims(1291)).toBe(true);
    expect(startClaims(1292)).toBe(false);
    // 旧窗口右沿(内移前的胶囊位置)不再是命中区。
    expect(startClaims(1356)).toBe(false);
  });

  it('compact(rightInset=0):命中带照旧是 [W-48, W]', () => {
    setWindow(390, 844);
    render(0);
    expect(startClaims(341)).toBe(false);
    expect(startClaims(342)).toBe(true);
    expect(startClaims(390)).toBe(true);
  });

  it('move 协商用触点起点判定(gesture.x0 在 grant 前恒为 0)', () => {
    render(80);

    // 起点在带内,滑动 8pt → 抢占。
    rail().props.onStartShouldSetResponderCapture(touchAt(1270, 300) as never);
    const slid = touchAt(1262, 300, [1270, 300]);
    rail().props.onMoveShouldSetResponderCapture(slid as never);
    expect(rail().props.onMoveShouldSetResponder(slid as never)).toBe(true);

    // 位移不足 3pt → 不抢占(仍是滚动)。
    rail().props.onStartShouldSetResponderCapture(touchAt(1270, 300) as never);
    const jitter = touchAt(1268, 300, [1270, 300]);
    rail().props.onMoveShouldSetResponderCapture(jitter as never);
    expect(rail().props.onMoveShouldSetResponder(jitter as never)).toBe(false);

    // 判据看的是「触点起点」而不是「当前位置」:起点在带内、已滑出带外 →
    // 仍抢占;起点在胶囊右侧的 dead gutter、已滑进带内 → 不抢占。
    rail().props.onStartShouldSetResponderCapture(touchAt(1270, 300) as never);
    const slidOut = touchAt(1200, 300, [1270, 300]);
    rail().props.onMoveShouldSetResponderCapture(slidOut as never);
    expect(rail().props.onMoveShouldSetResponder(slidOut as never)).toBe(true);

    rail().props.onStartShouldSetResponderCapture(touchAt(1356, 300) as never);
    const slidIn = touchAt(1270, 300, [1356, 300]);
    rail().props.onMoveShouldSetResponderCapture(slidIn as never);
    expect(rail().props.onMoveShouldSetResponder(slidIn as never)).toBe(false);
  });

  it('静止点击(手指没有 move)按按下的位置解码停靠点,而不是恒为第一个', () => {
    // RN 的 gestureState.moveY 在首个 move 事件之前恒为 0;grant 回调若读它,
    // 任何不漂移的点击都会被解码成比例 0(= 第一个停靠点)。应读事件的 pageY。
    setWindow(390, 844);
    render();
    // measure 桩:胶囊 pageY=172、高 44;y=300 → 比例钳到 1 → 第二个停靠点。
    press(382, 300);
    act(() => {
      rail().props.onResponderRelease(touchAt(382, 300) as never);
    });
    expect(commit).toHaveBeenCalledWith('u2');

    // 对照:点在胶囊顶端 → 第一个停靠点。
    act(() => {
      commit.mockClear();
      rail().props.onResponderTerminate(touchAt(382, 300) as never);
    });
    press(382, 176);
    act(() => {
      rail().props.onResponderRelease(touchAt(382, 176) as never);
    });
    expect(commit).toHaveBeenCalledWith('u1');
  });

  it('改窗/旋转后命中带跟随实时窗宽(不冻结在挂载时的宽度)', () => {
    setWindow(1180, 820);
    render(80);
    // 横屏 W=1180 → 带 = [1052, 1105]。
    expect(startClaims(1052)).toBe(true);
    expect(startClaims(1105)).toBe(true);
    expect(startClaims(1106)).toBe(false);

    setWindow(820, 1180);
    // 转竖屏 W=820 → 带 = [692, 745]。
    expect(startClaims(691)).toBe(false);
    expect(startClaims(692)).toBe(true);
    expect(startClaims(745)).toBe(true);
    expect(startClaims(746)).toBe(false);
    // 旧窗沿坐标已在新窗外。
    expect(startClaims(1052)).toBe(false);
  });
});
