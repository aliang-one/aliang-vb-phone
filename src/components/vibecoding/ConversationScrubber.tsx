import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  PanResponder,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../../theme/useTheme';
import { useTranslation } from 'react-i18next';
import {
  markPositionForStop,
  pickStopAtFraction,
  railFractionAt,
  railHeightFor,
  railMarkVisual,
  type RailGeometry,
  type ScrubberStop,
} from '../../utils/conversationScrubber';

/**
 * A mark on the right-edge minimap pill — one sampled conversation message,
 * role-tinted so the pill reads as a conversation silhouette.
 */
export interface ScrubberCollapsedMark {
  id: string;
  role: 'user' | 'assistant' | 'system';
  active: boolean;
  visible: boolean;
}

interface ConversationScrubberProps {
  collapsedMarks: ScrubberCollapsedMark[];
  /**
   * For each collapsedMark, the index of its stop in `stops` — marks are a
   * ≤16-point sample of the stop list, so mark k generally stands for stop
   * index ≠ k. Passing this keeps the fisheye bulge centered on the same stop
   * the loupe titles; without it the bulge falls back to raw fraction mapping.
   */
  markStopIndices?: number[];
  stops: ScrubberStop[];
  /** Idle focus: the user-turn nearest the viewport's center message. */
  activeStopId?: string;
  /** Fired on release (drag or tap) with the stop under the finger. */
  onCommit: (stopId: string) => void;
  /** Optional affordance rendered just below the rail (e.g. the
   *  scroll-to-bottom button) — positioned by THIS component so callers
   *  never duplicate the rail's geometry. */
  belowRail?: React.ReactNode;
  /**
   * 右缘内移量(pt):整屏会话页在 iPad 上把正文收成一列时,胶囊 / 按钮槽 /
   * 放大镜跟着内移,贴着可读列而不是窗口边沿。0(iPhone、内嵌面板)= 右缘
   * 几何逐项不变。由 scrubberRightInsetFor 从会话列内缩推导。
   */
  rightInset?: number;
}

// Loupe = the rounded-rect "text message" box (role + timestamp + preview) that
// floats beside the rail. Width/height drive only the on-screen clamp.
const LOUPE_WIDTH = 238;
const LOUPE_HEIGHT = 104;
const LOUPE_TOP_PAD = 96; // keep the box below the nav/header
const LOUPE_BOTTOM_PAD = 168; // keep it clear of the input panel
// Loupe entrance/exit: pop in (fade + slight scale-up), shrink back on release.
// The bubble stays mounted through the fade so the exit never snaps.
const LOUPE_HIDDEN_SCALE = 0.94;
const LOUPE_SHOW_MS = 130;
const LOUPE_HIDE_MS = 130;
const LOUPE_UNMOUNT_MS = 170;
// The rail's height is EXPLICIT (railHeightFor), never content-driven: marks
// render absolutely (out of flow) in BOTH states — idle silhouette and fisheye
// — so the pill cannot collapse when marks leave the flow, and idle/slide
// share one geometry (the drag fraction's denominator). Height scales with the
// mark count so the pitch stays compact — the fisheye wave needs close marks.
const RAIL_TOUCH_WIDTH = 48;
// 胶囊的基准右距与其命中带向右的溢出量:原生命中由 hitSlop 把胶囊撑到
// 「右距 7 + 宽 16 + 左扩 20 = 43」,右扩 12 会越过胶囊右沿 12 - 7 = 5pt ——
// JS 侧判据的右界必须留出这 5pt,否则贴右沿的有效点击会被裁掉。
const RAIL_RIGHT = 7;
const RAIL_HIT_SLOP_RIGHT = 12;
const RAIL_HIT_RIGHT_OVERFLOW = RAIL_HIT_SLOP_RIGHT - RAIL_RIGHT;
// 回到底部按钮槽(36pt 宽,居中对齐胶囊轴线)与放大镜的基准右距。
const BELOW_RAIL_SLOT_RIGHT = -3;
const LOUPE_RIGHT = 38;
// Frame headroom that swallows the fisheye bulge while the finger is down:
// the capsule stretches ±HEADROOM around its idle frame, so every magnified
// mark stays INSIDE the border — marks and capsule render as one surface
// (overflow hidden enforces it). Marks hold the same screen position: the
// capsule grows upward by HEADROOM while the mark band translates down by it.
const RAIL_HEADROOM = 16;
// Rail's fixed top offset (styles.rail). Kept as a constant so the slot below
// the rail derives from the same number instead of a magic copy.
const RAIL_TOP = 172;

/**
 * Right-edge conversation locator — a dense minimap pill by default, with a
 * magnifier that appears ONLY while sliding.
 *
 * Idle: the compact silhouette pill (≤20 sampled, role-tinted marks, the
 * active one taller). It looks exactly like the always-there locator — we do
 * not touch its appearance at rest.
 *
 * Press: the whole gesture reads as one continuous motion from the first frame
 * — marks redistribute to even slots, the fisheye bulges at the pressed stop,
 * and the loupe pops in showing the prompt there. Dragging glides the bulge
 * (continuous) while the title snaps per stop (discrete reads better than a
 * blur of half-titles). Release commits — the chat scrolls to that message —
 * and the bubble shrinks away ("停下→进入"). A bare tap is just press+release:
 * preview then jump.
 *
 * No full-screen backdrop, no expand: the conversation stays visible.
 */
// memo：滚动时 ConversationScrubberLayer 以 ≤12.5Hz 重渲染(scrollY 状态驱动)，
// 但它的 collapsedMarks/markStopIndices/stops/onCommit/belowRail 在 useMemo 化后
// 引用全部稳定——memo 让滚动节拍只重渲染这一层轻量 overlay，scrubber 本体
// (PanResponder/含 loupe 的整棵子树)不再陪跑。
const ConversationScrubberBase: React.FC<ConversationScrubberProps> = ({
  collapsedMarks,
  markStopIndices,
  stops,
  activeStopId,
  onCommit,
  belowRail,
  rightInset = 0,
}) => {
  const { theme, isDark } = useTheme();
  const { t } = useTranslation('vibecoding');
  // Live window size (reactive, unlike Dimensions.get at module load): the
  // minimap scales with the viewport and the right-edge hit test follows
  // rotation / iPad Split View.
  const { height: viewportH, width: windowWidth } = useWindowDimensions();
  const windowWidthRef = useRef(windowWidth);
  windowWidthRef.current = windowWidth;
  // Same ref treatment for height: the PanResponder below is created once, so
  // loupeTopFor would otherwise clamp against the mount-time window height
  // forever (stale after iPad rotation / Stage Manager resize).
  const viewportHRef = useRef(viewportH);
  viewportHRef.current = viewportH;
  // 右缘内移量同样走 ref:PanResponder 只创建一次,命中判据必须读实时值。
  const safeRightInset = Math.max(
    0,
    Number.isFinite(rightInset) ? rightInset : 0,
  );
  const rightInsetRef = useRef(safeRightInset);
  rightInsetRef.current = safeRightInset;
  // 命中带以「内移后的右缘」为参照,左右都有界:内移后胶囊右侧到窗口边沿
  // 之间是 dead gutter,那里的触摸不该抢占手势。
  const isInRailTouchBand = (x: number) => {
    const rightEdge = windowWidthRef.current - rightInsetRef.current;
    return (
      x >= rightEdge - RAIL_TOUCH_WIDTH &&
      x <= rightEdge + RAIL_HIT_RIGHT_OVERFLOW
    );
  };

  const railRef = useRef<View>(null);
  // Rail geometry in screen coords (for mapping finger moveY → fraction).
  // pageYMeasured gates decoding: until the first measure() callback lands,
  // pageY is a stale 0 and every fraction would clamp to 1 — pinning the
  // loupe/commit to the newest stop no matter where the finger is. height is
  // mirrored here so move handlers stay synchronous.
  const railGeom = useRef<RailGeometry>({
    pageY: 0,
    height: 0,
    pageYMeasured: false,
  });

  // Loupe position follows the finger; opacity + scale give the bubble a soft
  // pop-in / shrink-out instead of a snap.
  const loupeY = useSharedValue(0);
  const loupeOpacity = useSharedValue(0);
  const loupeScale = useSharedValue(LOUPE_HIDDEN_SCALE);
  const loupeStyle = useAnimatedStyle(() => ({
    opacity: loupeOpacity.value,
    transform: [{ translateY: loupeY.value }, { scale: loupeScale.value }],
  }));

  // Capsule ↔ marks unity: while engaged the capsule stretches ±RAIL_HEADROOM
  // (top rises by HEADROOM, height grows by 2×) and the mark band translates
  // down by HEADROOM — net mark screen position is UNCHANGED (172 - p·H₀ +
  // p·H₀ + t·H = 172 + t·H), so the drag fraction keeps its exact finger↔mark
  // alignment while the bulge stays inside the border.
  const bandHeight = railHeightFor(collapsedMarks.length);
  const engageAnim = useSharedValue(0);
  const railFrameStyle = useAnimatedStyle(() => ({
    top: 172 - RAIL_HEADROOM * engageAnim.value,
    height: bandHeight + 2 * RAIL_HEADROOM * engageAnim.value,
  }));
  const bandStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: RAIL_HEADROOM * engageAnim.value }],
  }));

  // Finger-down state (press OR drag). dragStopId holds the stop under the
  // finger (drives loupe content + fisheye focus); it updates on stop
  // boundaries, not every pixel — so heavy text re-renders stay infrequent
  // while the position stays frame-perfect via the shared value.
  const [loupeShown, setLoupeShown] = useState(false);
  const [dragStopId, setDragStopId] = useState<string | undefined>(undefined);
  // Continuous (per-pixel) drag position as a 0..1 fraction — drives the bulge so
  // it glides smoothly with the finger. The loupe text still snaps per-stop
  // (dragStopId) so the heavier preview re-renders stay infrequent.
  const [dragFraction, setDragFraction] = useState(0);

  // Latest-value refs so the PanResponder (created once) never closes over
  // stale props/state.
  const stopsRef = useRef(stops);
  stopsRef.current = stops;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const dragStopIdRef = useRef<string | undefined>(undefined);
  const engagedRef = useRef(false);
  engagedRef.current = loupeShown;
  // Keeps the bubble mounted through its fade-out; a fresh press cancels it.
  const loupeHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (loupeHideTimer.current) clearTimeout(loupeHideTimer.current);
    },
    [],
  );

  const setDrag = (id: string | undefined) => {
    dragStopIdRef.current = id;
    setDragStopId(id);
  };

  // Apply fresh on-screen geometry from measure(). `force` marks gesture-time
  // measures (grant), which must always land — they carry the freshest finger
  // coordinates and self-heal an earlier poisoned decode. Layout/mount-driven
  // measures are skipped mid-gesture so a queued callback can never shift the
  // mapping under the finger.
  const applyRailMeasure = useCallback((force: boolean) => {
    railRef.current?.measure((_x, _y, _w, height, _pageX, pageY) => {
      if (!force && engagedRef.current) return;
      railGeom.current = { pageY, height, pageYMeasured: true };
    });
  }, []);

  // Prime the geometry as soon as the rail exists so the FIRST gesture never
  // decodes against the un-measured {pageY:0} state. Grant still re-measures
  // for the current gesture.
  const hasRail = collapsedMarks.length > 0;
  useEffect(() => {
    if (hasRail) applyRailMeasure(false);
  }, [applyRailMeasure, hasRail]);

  const fractionFromMoveY = (moveY: number) =>
    railFractionAt(moveY, railGeom.current);

  // Center the box on the finger vertically, clamped so it stays on screen.
  const loupeTopFor = (fingerPageY: number) => {
    const centered = fingerPageY - LOUPE_HEIGHT / 2;
    const maxTop = Math.max(
      LOUPE_TOP_PAD,
      viewportHRef.current - LOUPE_HEIGHT - LOUPE_BOTTOM_PAD,
    );
    return Math.min(Math.max(centered, LOUPE_TOP_PAD), maxTop);
  };

  // Pop the loupe in at the finger (shared by press and slide). Cancels any
  // pending hide so a quick re-press during the fade-out keeps the bubble up.
  const showLoupe = (fingerPageY: number) => {
    if (loupeHideTimer.current) {
      clearTimeout(loupeHideTimer.current);
      loupeHideTimer.current = null;
    }
    loupeY.value = loupeTopFor(fingerPageY);
    loupeScale.value = LOUPE_HIDDEN_SCALE;
    loupeScale.value = withTiming(1, { duration: LOUPE_SHOW_MS });
    loupeOpacity.value = withTiming(1, { duration: LOUPE_SHOW_MS });
    engageAnim.value = withTiming(1, { duration: LOUPE_SHOW_MS });
    setLoupeShown(true);
  };

  // Soften the exit: fade + shrink, and only unmount after the animation ends
  // — releasing snaps the chat to the target while the bubble fades over it.
  const endSlide = () => {
    loupeOpacity.value = withTiming(0, { duration: LOUPE_HIDE_MS });
    loupeScale.value = withTiming(LOUPE_HIDDEN_SCALE, {
      duration: LOUPE_HIDE_MS,
    });
    engageAnim.value = withTiming(0, { duration: LOUPE_HIDE_MS });
    setDrag(undefined);
    if (loupeHideTimer.current) clearTimeout(loupeHideTimer.current);
    loupeHideTimer.current = setTimeout(
      () => setLoupeShown(false),
      LOUPE_UNMOUNT_MS,
    );
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: event =>
        isInRailTouchBand(event.nativeEvent.pageX),
      onMoveShouldSetPanResponder: (event, gesture) => {
        // gestureState.x0 在 onResponderGrant 之前恒为 0(RN 的 PanResponder
        // 只在 grant 时赋值),不能当触点起点用;起点 = 当前质心 - 累计位移。
        const startX =
          gesture.moveX != null && gesture.dx != null
            ? gesture.moveX - gesture.dx
            : event.nativeEvent.pageX;
        return (
          Math.abs(gesture.dx) + Math.abs(gesture.dy) > 3 &&
          isInRailTouchBand(startX)
        );
      },
      onStartShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponderCapture: () => false,
      onPanResponderGrant: (event, gesture) => {
        // gesture.moveY 在首个 move 事件之前恒为 0(RN 只在 move 时赋值),而
        // Fabric 上 measure 的回调是同步执行的——若读它,任何手指不漂移的点击
        // 都会被解码成比例 0(= 第一个停靠点)。按下位置取事件自带的 pageY。
        const pressY =
          typeof event.nativeEvent.pageY === 'number'
            ? event.nativeEvent.pageY
            : gesture.moveY;
        // Capture geometry up front. This gesture-time measure always applies
        // (force) — it carries the freshest finger coordinates and self-heals
        // any earlier poisoned decode.
        railRef.current?.measure((_x, _y, _w, h, _pageX, pageY) => {
          railGeom.current = { pageY, height: h, pageYMeasured: true };
          const fraction = fractionFromMoveY(pressY);
          if (fraction === null) return;
          setDragFraction(fraction);
          // Prime the initial focus so a tap-without-move still commits the
          // right spot. One coordinated entrance ON PRESS: the fisheye
          // focuses the pressed stop and the loupe pops in — slide and tap
          // read as a single continuous gesture from the first frame.
          const stop = pickStopAtFraction(stopsRef.current, fraction);
          setDrag(stop?.id);
          showLoupe(pressY);
        });
      },
      onPanResponderMove: (_evt, gesture) => {
        loupeY.value = loupeTopFor(gesture.moveY);
        const fraction = fractionFromMoveY(gesture.moveY);
        // Geometry not measured yet: decoding would clamp to 1 and pin the
        // loupe/commit to the newest stop. Skip until measure lands (the
        // grant callback or the mount/onLayout prime fills it in).
        if (fraction === null) return;
        setDragFraction(fraction); // smooth bulge follows the finger
        const stop = pickStopAtFraction(stopsRef.current, fraction);
        if (stop?.id !== dragStopIdRef.current) {
          setDrag(stop?.id);
        }
      },
      onPanResponderRelease: (event, gesture) => {
        // A tap (no slide) commits the primed spot; a slide commits the last.
        // With no measured geometry (and nothing primed) there is no honest
        // position to commit — skip rather than jump to the wrong stop.
        // 松开位置同样优先取事件的 pageY(理由见 grant:moveY 在无 move 时为 0)。
        const releaseY =
          typeof event.nativeEvent.pageY === 'number'
            ? event.nativeEvent.pageY
            : gesture.moveY;
        const fraction = fractionFromMoveY(releaseY);
        const id =
          dragStopIdRef.current ??
          (fraction === null
            ? undefined
            : pickStopAtFraction(stopsRef.current, fraction)?.id);
        endSlide();
        if (id) {
          onCommitRef.current(id);
        }
      },
      onPanResponderTerminate: () => endSlide(),
      onPanResponderTerminationRequest: () => true,
    }),
  ).current;

  if (!collapsedMarks.length) return null;

  const roleColor = (role: ScrubberStop['role']) =>
    role === 'user'
      ? theme.colors.secondary
      : role === 'assistant'
        ? theme.colors.primary
        : theme.colors.onSurfaceVariant;

  // Loupe text focuses on the stop under the finger (discrete, cheap). The
  // bulge, by contrast, GLIDES: it interpolates the exact fractional stop
  // position through the mark↔stop mapping (marks sample the stop list, so
  // raw drag fraction would drift ±1 once the list exceeds the sample size).
  // Gated on loupeShown so a bare press already bulges at the pressed mark.
  const focusStopId = dragStopId ?? activeStopId;
  const focusStopIndex = focusStopId
    ? stops.findIndex(stop => stop.id === focusStopId)
    : -1;
  const focusStop = focusStopIndex >= 0 ? stops[focusStopIndex] : undefined;
  const continuousStopPos = dragFraction * Math.max(0, stops.length - 1);
  const focusMarkPos = !loupeShown
    ? 0
    : markStopIndices && markStopIndices.length === collapsedMarks.length
      ? markPositionForStop(markStopIndices, continuousStopPos)
      : dragFraction * (collapsedMarks.length - 1);

  return (
    <View style={styles.root} pointerEvents="box-none">
      <Animated.View
        ref={railRef}
        testID="scrubber-rail"
        // The pill is only 16px wide — hitSlop pads the touch zone (~48px wide,
        // extra head/foot room) so near-misses still land on the rail. Visuals
        // unchanged; fraction mapping clamps out-of-band presses to the ends.
        hitSlop={{
          top: 24,
          bottom: 36,
          left: 20,
          right: RAIL_HIT_SLOP_RIGHT,
        }}
        style={[
          styles.rail,
          {
            right: RAIL_RIGHT + safeRightInset,
            backgroundColor: isDark
              ? 'rgba(17, 20, 23, 0.7)'
              : 'rgba(255, 255, 255, 0.78)',
            borderColor: isDark
              ? 'rgba(255, 255, 255, 0.08)'
              : theme.colors.outlineVariant,
          },
          railFrameStyle,
        ]}
        onLayout={({ nativeEvent }) => {
          railGeom.current = {
            ...railGeom.current,
            height: nativeEvent.layout.height,
          };
          // Height changed → re-measure so pageY/height stay truthful for the
          // next gesture. Skipped mid-gesture by applyRailMeasure, so a queued
          // callback can't shift the mapping under the finger.
          applyRailMeasure(false);
        }}
        {...panResponder.panHandlers}
      >
        <Animated.View
          testID="scrubber-rail-band"
          style={[
            styles.railBand,
            { height: bandHeight },
            bandStyle,
          ]}
        >
          {collapsedMarks.map((mark, index) => {
            // One layout for both states (see railMarkVisual): marks always
            // pin to an even fraction of the band height, center-anchored.
            // Idle = compact silhouette; finger down = fisheye — contained by
            // the capsule's headroom, never spilling past the border.
            const visual = railMarkVisual(
              index,
              collapsedMarks.length,
              focusMarkPos,
              loupeShown,
              mark.active,
              mark.visible,
            );
            return (
              <View
                key={mark.id}
                style={[
                  styles.mark,
                  styles.markAbsolute,
                  {
                    top: `${visual.topPct}%`,
                    height: visual.height,
                    width: visual.width,
                    marginLeft: -visual.width / 2,
                    marginTop: -visual.height / 2,
                    // Spotlight: the mark under the finger lights up in the
                    // theme accent; everything else greys out.
                    backgroundColor:
                      visual.emphasis === 'focus'
                        ? theme.colors.primary
                        : roleColor(mark.role),
                    opacity: visual.opacity,
                  },
                ]}
              />
            );
          })}
        </Animated.View>
      </Animated.View>

      {belowRail ? (
        <View
          pointerEvents="box-none"
          testID="scrubber-below-rail-slot"
          style={[
            styles.belowRailSlot,
            {
              right: BELOW_RAIL_SLOT_RIGHT + safeRightInset,
              top:
                RAIL_TOP +
                railHeightFor(collapsedMarks.length) +
                // Clear the engaged fisheye: the capsule stretches ±HEADROOM.
                RAIL_HEADROOM +
                8,
            },
          ]}
        >
          {belowRail}
        </View>
      ) : null}

      {loupeShown && (
        <Animated.View
          pointerEvents="none"
          testID="scrubber-loupe"
          style={[
            styles.loupe,
            {
              right: LOUPE_RIGHT + safeRightInset,
              width: LOUPE_WIDTH,
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.outlineVariant,
            },
            loupeStyle,
          ]}
        >
          <View
            style={[styles.loupeCaret, { borderLeftColor: theme.colors.surface }]}
          />
          {focusStop ? (
            <>
              <View style={styles.loupeHeader}>
                <Text
                  style={[
                    theme.typography.labelCaps,
                    { color: roleColor(focusStop.role) },
                  ]}
                >
                  {focusStop.role === 'user'
                    ? t('scrubber.roleYou')
                    : focusStop.role === 'assistant'
                      ? t('scrubber.roleAssistant')
                      : t('scrubber.roleSystem')}
                </Text>
                <Text
                  style={[
                    theme.typography.codeSm,
                    { color: theme.colors.onSurfaceVariant },
                  ]}
                >
                  {focusStop.timestamp}
                </Text>
              </View>
              <Text
                numberOfLines={5}
                style={[theme.typography.bodyMd, { color: theme.colors.onSurface }]}
              >
                {focusStop.preview || t('scrubber.noPreview')}
              </Text>
            </>
          ) : (
            <Text
              style={[
                theme.typography.bodySm,
                { color: theme.colors.onSurfaceVariant },
              ]}
            >
              {t('scrubber.hint')}
            </Text>
          )}
        </Animated.View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // Paint the pill + loupe above the conversation content. pointerEvents is
    // box-none, so only the pill captures touches — the conversation stays
    // interactive everywhere else.
    elevation: 4,
    zIndex: 4,
  },
  rail: {
    position: 'absolute',
    right: RAIL_RIGHT,
    top: RAIL_TOP,
    width: 16,
    // Height is driven by railFrameStyle (band + fisheye headroom while
    // engaged). Hidden overflow guarantees the marks and the capsule render
    // as ONE surface — the headroom already contains the full bulge.
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
  },
  // Centers a ~36px control on the rail's axis (rail center = 15px from the
  // right edge → right = 15 - width/2).
  belowRailSlot: {
    position: 'absolute',
    right: BELOW_RAIL_SLOT_RIGHT,
    width: 36,
    alignItems: 'center',
  },
  railBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    alignItems: 'center',
  },
  mark: {
    borderRadius: 999,
  },
  markAbsolute: {
    position: 'absolute',
    left: '50%',
  },
  // The rounded-rect preview box. Caret pokes out the right toward the rail, so
  // keep overflow visible (else it's cropped on Android).
  loupe: {
    position: 'absolute',
    right: LOUPE_RIGHT,
    top: 0,
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    gap: 4,
    overflow: 'visible',
    elevation: 10,
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
  },
  loupeCaret: {
    position: 'absolute',
    right: -6,
    top: '50%',
    marginTop: -6,
    width: 0,
    height: 0,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 6,
    // borderLeftColor is set inline at render so the caret matches the loupe
    // surface (theme.colors.surface) in both light and dark themes.
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  loupeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});

// props 数组(collapsedMarks/markStopIndices/stops)由 ConversationScrubberLayer
// 的 useMemo 提供稳定引用，memo 才能在滚动节拍上真正短路(见组件顶部注释)。
export const ConversationScrubber = React.memo(ConversationScrubberBase);
