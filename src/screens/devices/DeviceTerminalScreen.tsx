import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  LayoutAnimation,
  ActivityIndicator,
  AppState,
  AppStateStatus,
  Keyboard,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TextInputKeyPressEventData,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Path, Polyline, Rect } from 'react-native-svg';
import { useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStableMeasurement } from '../../hooks/useStableMeasurement';
import { SafeAreaWrapper } from '../../components/layout/SafeAreaWrapper';
import { TopAppBar } from '../../components/layout/TopAppBar';
import {
  StatusChip,
  getStatusChipColors,
} from '../../components/shared/StatusChip';
import {
  TerminalEmulator,
  TerminalEmulatorHandle,
} from '../../components/terminal/TerminalEmulator';
import { useTheme } from '../../theme/useTheme';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { useTranslation } from 'react-i18next';
import { RootStackParamList } from '../../app/navigation/types';
import {
  useControlCenterStore,
  useDevice,
  useTerminalSession,
} from '../../store/controlCenterStore';
import {
  findActiveTerminalSessionByDirectory,
  findRecentActiveTerminalSession,
  getTerminalInteractionState,
  getTerminalStatusChip,
} from '../../utils/terminalInteraction';
import {
  createTerminalKeyboardProxyState,
  markTerminalKeyboardProxyInputReset,
  resetTerminalKeyboardProxyInput,
  TERMINAL_KEYBOARD_PROXY_VALUE,
  terminalKeyboardProxyChangeAction,
  terminalKeyboardProxyKeyAction,
  terminalKeyboardProxyNeedsNativeReset,
} from '../../utils/terminalKeyboardProxy';
import { terminalShortcutGroups } from '../../utils/terminalKeySequences';
import { terminalHumanExitKind } from '../../utils/terminalExitReason';
import {
  flushPendingTerminalInput,
  sendTerminalInputBatched,
} from '../../utils/terminalInputDispatch';
import { describeDeviceError } from '../../utils/deviceError';
import { useAiCommandSuggestions } from '../../hooks/useAiCommandSuggestions';
import { markTerminalGeometryTakeover } from '../../services/terminalGeometryFollow';
import { TerminalSuggestionRow } from '../../components/terminal/TerminalSuggestionRow';
import { TerminalVoiceFab } from '../../components/terminal/TerminalVoiceFab';
import { TerminalAiStatusStrip } from '../../components/terminal/TerminalAiStatusStrip';
import { IconBadge } from '../../components/visual/IconBadge';

type Navigation = NativeStackNavigationProp<RootStackParamList>;
type DeviceTerminalRoute = RouteProp<RootStackParamList, 'DeviceTerminal'>;

const DIRECTORY_TILE_WIDTH = 74;
const DIRECTORY_TILE_GAP = 10;

const shortDirectoryName = (path: string) => {
  const normalized = path.replace(/[\\/]+$/g, '');
  if (!normalized || normalized === '~') return '~';
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? normalized;
};

const FolderGlyph: React.FC<{
  active: boolean;
  activeFill: string;
  activeStroke: string;
  inactiveFill: string;
  inactiveStroke: string;
}> = ({ active, activeFill, activeStroke, inactiveFill, inactiveStroke }) => (
  <Svg width={28} height={24} viewBox="0 0 28 24">
    <Path
      d="M2.5 7.5h8.2l2.2 2.5h12.6v9.2c0 1.4-1.1 2.5-2.5 2.5H5c-1.4 0-2.5-1.1-2.5-2.5V7.5Z"
      fill={active ? activeFill : inactiveFill}
      stroke={active ? activeStroke : inactiveStroke}
      strokeWidth={1.4}
      strokeLinejoin="round"
    />
    <Path
      d="M2.5 7.5V5.8c0-1.4 1.1-2.5 2.5-2.5h6.2l2.2 2.5h9.2c1.4 0 2.5 1.1 2.5 2.5V10"
      fill={active ? activeFill : inactiveFill}
      stroke={active ? activeStroke : inactiveStroke}
      strokeWidth={1.4}
      strokeLinejoin="round"
    />
  </Svg>
);

const EnterDirectoryIcon: React.FC<{ color: string }> = ({ color }) => (
  <Svg width={18} height={18} viewBox="0 0 18 18">
    <Path
      d="M6.2 3.8H4.8c-1.1 0-2 .9-2 2v6.4c0 1.1.9 2 2 2h1.4"
      fill="none"
      stroke={color}
      strokeWidth={1.6}
      strokeLinecap="round"
    />
    <Path
      d="M8 9h7M12.4 5.8 15.6 9l-3.2 3.2"
      fill="none"
      stroke={color}
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const TopStatusShape: React.FC<{
  fill: string;
  stroke: string;
  accent: string;
  muted: string;
}> = ({ fill, stroke, accent, muted }) => (
  <Svg
    pointerEvents="none"
    width="100%"
    height="100%"
    viewBox="0 0 360 214"
    preserveAspectRatio="none"
    style={StyleSheet.absoluteFill}
  >
    <Path
      d="M10 1H128C146 1 156 8 164 24L178 52C185 67 198 75 216 75H334C348 75 359 86 359 100V203C359 209 354 213 348 213H12C6 213 1 208 1 202V10C1 5 5 1 10 1Z"
      fill={fill}
      stroke={stroke}
      strokeWidth={1}
    />
    <Path
      d="M17 146C67 123 111 121 148 137C180 151 208 151 240 136C275 120 310 121 343 139"
      stroke={muted}
      strokeWidth={1}
      fill="none"
    />
    <Path
      d="M210 74C191 74 181 66 173 50L160 24"
      stroke={accent}
      strokeWidth={1.2}
      fill="none"
    />
  </Svg>
);

const TopPanelToggleIcon: React.FC<{
  color: string;
  up: boolean;
  size?: number;
}> = ({ color, up, size = 14 }) => (
  <Svg width={size} height={size} viewBox="0 0 14 14">
    <Polyline
      points={up ? '3,9 7,5 11,9' : '3,5 7,9 11,5'}
      fill="none"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const KeyboardToggleIcon: React.FC<{ color: string }> = ({ color }) => (
  <Svg width={20} height={20} viewBox="0 0 20 20">
    <Rect x={1.5} y={4} width={17} height={12} rx={2} fill="none" stroke={color} strokeWidth={1.5} />
    <Path
      d="M5 8h1.5M9 8h1.5M13 8h1.5M5 11h1.5M9 11h1.5M13 11h1.5M6.5 13.8h7"
      fill="none"
      stroke={color}
      strokeWidth={1.4}
      strokeLinecap="round"
    />
  </Svg>
);

const PENDING_KEYBOARD_LIFT_INSET = 300;
const terminalControlHitSlop = { top: 6, right: 6, bottom: 6, left: 6 };
export const getTerminalProxyKeyboardType = (os: typeof Platform.OS) =>
  os === 'android' ? 'visible-password' : 'ascii-capable';
const TERMINAL_PROXY_KEYBOARD_TYPE = getTerminalProxyKeyboardType(Platform.OS);
const testIdSlug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export const DeviceTerminalScreen: React.FC = () => {
  const { theme, isDark } = useTheme();
  // iPad/wide: the console header collapses to a compact strip (see WIDE_HEADER).
  const { isWide } = useResponsiveLayout();
  const { t } = useTranslation('devices');
  // Replay/attach copy lives in the shared `terminal` namespace (same entries
  // the emulator's ended banner uses).
  const { t: tReplay } = useTranslation('terminal');
  // Quota kill-reason copy (C5): the agent's terminal.error text is prefixed
  // quota_unanswered/quota_hard_cap/quota_denied (cross-repo contract) — the
  // three map to human sentences; anything else keeps the generic copy.
  const { t: tExit } = useTranslation('terminals');
  const navigation = useNavigation<Navigation>();
  const route = useRoute<DeviceTerminalRoute>();
  // 浮动命令条停靠物理底边，键盘收起时要让出 home indicator。
  const insets = useSafeAreaInsets();
  const initialCommand = route.params.initialCommand;
  const ranInitialRef = useRef(false);
  const terminalBridgeRef = useRef<TerminalEmulatorHandle | null>(null);
  const keyboardProxyRef = useRef<TextInput>(null);
  const keyboardProxyStateRef = useRef(createTerminalKeyboardProxyState());
  const keyboardProxyFocusRetryRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const keyboardInsetCacheRef = useRef(0);
  const routeTerminalTargetRef = useRef({
    terminalId: route.params.terminalId,
    directory: route.params.directory,
  });
  // Attach-once guard: the open effect re-runs on every device snapshot
  // refresh; this marks the session id whose attach (or fresh create) already
  // ran so background churn can't re-attach (and restart the replay) forever.
  const attachedTerminalIdRef = useRef<string | null>(null);
  const directoryPathRef = useRef<ScrollView>(null);
  // AppState 回前台接管的边沿检测:记录上一次 AppState(参照
  // usePresenceHeartbeat 的 previousAppStateRef 模式)。
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const createTerminalSession = useControlCenterStore(
    state => state.createTerminalSession,
  );
  const attachTerminalSession = useControlCenterStore(
    state => state.attachTerminalSession,
  );
  const loadTerminalCommandHistory = useControlCenterStore(
    state => state.loadTerminalCommandHistory,
  );
  const serverMode = useControlCenterStore(state => state.serverMode);
  const clearTerminalGeometryFollow = useControlCenterStore(
    state => state.clearTerminalGeometryFollow,
  );
  const [terminalId, setTerminalId] = useState(route.params.terminalId);
  const [terminalOpening, setTerminalOpening] = useState(false);
  const [renderedTerminalId, setRenderedTerminalId] = useState('');
  const [terminalRenderError, setTerminalRenderError] = useState<{
    sessionId: string;
    message: string;
  } | null>(null);
  const [terminalOpenError, setTerminalOpenError] = useState<unknown>(null);
  const [openRetryToken, setOpenRetryToken] = useState(0);
  const [keyboardProxyFocused, setKeyboardProxyFocused] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  // `floatingControlsHeight` feeds `terminalViewportInset` → the terminal
  // viewport's `paddingBottom`. Storing the raw Fabric sub-pixel value here
  // re-laid-out the viewport every pass → onLayout fired again → infinite loop
  // → `Maximum update depth exceeded` crash. The stable hook rounds + bails on
  // sub-pixel jitter, breaking the feedback loop.
  const [floatingControlsHeight, setFloatingControlsHeight] =
    useStableMeasurement(0);
  // Entry B (in-terminal voice FAB → 语音直通 commandGen): the FAB now drives
  // useAiCommandSuggestions directly (2026-09 spec) — no shared modal in live
  // mode; confirmed chips still inject into the pty via sendToTerminal.
  // Persistent 语音命令 banner: holds the most recent voice→bash command that
  // executed on this screen (both the routed initialCommand and the live-mode
  // FAB confirmation land here). Kept in its OWN state (NOT derived from the
  // route param) so it survives navigation.setParams clearing initialCommand,
  // and is only cleared via the ✕ dismiss button.
  const [voiceCommandBanner, setVoiceCommandBanner] = useState<string | null>(
    null,
  );
  const quickDirectoryInitializedRef = useRef(Boolean(route.params.directory));
  const [focusedDirectory, setFocusedDirectory] = useState(
    route.params.directory ?? '~',
  );
  const [currentQuickDirectory, setCurrentQuickDirectory] = useState(
    route.params.directory ?? '',
  );
  // 手动折叠开关:用户主动收起顶栏(不持久化,每次进屏默认展开)。
  const [userCollapsed, setUserCollapsed] = useState(false);
  // Fine-grained subscriptions: only THIS device/terminal/history slices, so
  // background churn from other terminals/devices no longer re-renders here.
  const device = useDevice(route.params.deviceId);
  // Older agents can't keep a shell alive across disconnects — surface that
  // proactively instead of letting the user discover it after the fact.
  // Unknown (device not loaded yet) defaults to capable so we never nag.
  const terminalReplayCapable = device
    ? device.capabilities.includes('terminal_replay')
    : true;
  const terminal = useTerminalSession(terminalId);
  // 几何跟随(设计 §1):latest-value ref for the AppState takeover listener
  // (订阅只挂一次)——持有当前会话跟随中的 session id,否则 null。写法与本
  // 文件 recordingBottomOffsetRef 的 latest-ref 惯例一致:terminal 快照高频
  // 变化不重挂监听。
  const followTakeoverSessionRef = useRef<string | null>(null);
  followTakeoverSessionRef.current = terminal?.geometryFollow
    ? terminal.id
    : null;
  const directory = terminal?.directory ?? route.params.directory ?? '~';
  const terminalInteraction = getTerminalInteractionState({
    terminalStatus: terminal?.status,
    deviceStatus: device?.status,
    terminalOpening,
  });
  const terminalStatusChip = getTerminalStatusChip(terminal?.status);
  const availableDirectories = useMemo(() => {
    const base = device?.authorizedDirectories ?? [];
    const merged = [...base, directory].filter(Boolean);
    return Array.from(new Set(merged));
  }, [device?.authorizedDirectories, directory]);
  const visibleDirectory = availableDirectories.includes(focusedDirectory)
    ? focusedDirectory
    : directory;
  const surfaceColor = isDark
    ? 'rgba(255,255,255,0.04)'
    : theme.colors.surfaceContainerLow;
  const elevatedSurfaceColor = isDark
    ? 'rgba(255,255,255,0.06)'
    : theme.colors.surfaceContainerLowest;
  const recessedSurfaceColor = isDark
    ? theme.colors.surfaceContainerLowest
    : theme.colors.surfaceContainerLowest;
  const subtleSurfaceColor = isDark
    ? 'rgba(255,255,255,0.035)'
    : theme.colors.surfaceContainer;
  const outlineColor = isDark
    ? 'rgba(255,255,255,0.08)'
    : theme.colors.outlineVariant;
  const strongOutlineColor = isDark
    ? 'rgba(255,255,255,0.14)'
    : theme.colors.outline;
  const mutedLineColor = isDark
    ? 'rgba(255,255,255,0.16)'
    : theme.colors.outlineVariant;
  const selectedDirectoryColor = isDark
    ? 'rgba(0,209,255,0.12)'
    : 'rgba(0,81,174,0.08)';
  const currentDirectoryDotColor = isDark ? theme.colors.secondary : '#0051AE';
  // Phone: the header folds whenever the terminal holds keyboard focus so the
  // pty gets the height. On a wide iPad window there is plenty of room (and
  // often no software keyboard at all), so only the user's own toggle folds it.
  const keyboardForcesCollapse =
    !isWide && (keyboardInset > 0 || keyboardProxyFocused);
  const topPanelCollapsed = userCollapsed || keyboardForcesCollapse;
  const keyboardLiftInset =
    keyboardInset > 0
      ? keyboardInset
      : keyboardProxyFocused
      ? keyboardInsetCacheRef.current || PENDING_KEYBOARD_LIFT_INSET
      : 0;
  // 键盘收起时浮动命令条停靠物理底边，需让出 home indicator；键盘弹出时
  // keyboardLiftInset(键盘高度)本身已包含底部安全区，不再叠加。
  const controlsBottomOffset =
    keyboardLiftInset > 0 ? keyboardLiftInset : insets.bottom;
  const terminalViewportInset = terminal
    ? Math.max(floatingControlsHeight + controlsBottomOffset, 104)
    : 0;
  const terminalRendered = Boolean(terminal && renderedTerminalId === terminal.id);
  const terminalRenderErrorMessage =
    terminal && terminalRenderError?.sessionId === terminal.id
      ? terminalRenderError.message
      : '';
  // 死会话两种形态：
  //  ① exited —— attach 回放末帧确认会话已退出，但滚动回历史还在：继续渲染
  //     模拟器（横幅 + 禁输入），只补「新建会话」入口。
  //  ② closed/failed 且无回放 —— 会话已死又没有可回放的历史：整个模拟器换成
  //     空态提示 + 「新建会话」（根治「每键报 terminal session not found」）。
  const terminalEnded = terminal?.replayStatus === 'exited';
  // Humanized quota kill reason, or null for every other exit/error text —
  // those keep the pre-existing generic copy (zero-regression rule). exitReason
  // only ever sits on dead sessions (cleared on create/resume), so its presence
  // alone is the display condition, in all three dead shapes: ended-replay,
  // dead-without-replay placeholder, and dead-with-stale-replay.
  const humanExitKind = terminalHumanExitKind(terminal?.exitReason);
  const quotaExitText = humanExitKind
    ? tExit(`exitReason.${humanExitKind}`)
    : null;
  // 跟随徽章文案(设计 §3):可见文案与显式 a11y label 同参复用(本文件
  // 兄弟 touchable 均显式 label,不让读屏只念内联 Text)。
  const followBadgeText = terminal?.geometryFollow
    ? tReplay('follow.badge', {
        source:
          terminal.geometryFollow.origin === 'web'
            ? tReplay('follow.sourceWeb')
            : tReplay('follow.sourceDevice'),
        cols: terminal.geometryFollow.cols,
        rows: terminal.geometryFollow.rows,
      })
    : undefined;
  const terminalDeadWithoutReplay = Boolean(
    terminal &&
      !terminalEnded &&
      (terminal.status === 'completed' || terminal.status === 'failed') &&
      !terminal.replayChunks?.length,
  );
  // 建会话阶段的「Agent 不可达」提示：主动（已知离线）+ 响应式（建会话抛错）合一。
  const openErrorMessage = useMemo(() => {
    if (device?.status === 'offline') {
      return describeDeviceError(new Error('device_offline'));
    }
    // 正在（重新）打开时不展示上一次的陈旧错误，交给「Opening...」占位。
    if (terminalOpening) {
      return null;
    }
    return terminalOpenError ? describeDeviceError(terminalOpenError) : null;
  }, [device?.status, terminalOpenError, terminalOpening]);
  const terminalInputEnabled =
    terminalInteraction.inputEnabled &&
    terminalRendered &&
    !terminalRenderErrorMessage &&
    // 回放确认会话已退出后，PTY 已经不在了：再发键只会换来
    // 「terminal session not found」，直接禁输入。
    !terminalEnded;
  const canCreateNewSession =
    Boolean(device) && device?.status !== 'offline' && !terminalOpening;
  // attach 进行中（还没拿到会话对象）时占位区显示「正在恢复会话」而非「打开中」。
  const attachInFlight = terminalOpening && Boolean(terminalId);

  // 终端 AI 建议命令行(2026-09 spec;2026-09-22 手势反转:短按文字输入 / 长按说话松开结束)→ commandGen 多建议 chips。
  const aiSuggest = useAiCommandSuggestions({
    deviceId: terminal?.deviceId ?? '',
    cwd: terminal?.directory ?? directory,
    sessionId: terminal?.id,
  });
  // 2026-09-22 手势反转配套:录音是按住式,按住期间浮动栏(含 FAB)必须钉在
  // 原地。startVoice 会 Keyboard.dismiss(),keyboardWillHide 把
  // controlsBottomOffset 从键盘高度跳回安全区,整条栏带着指下的 FAB 下坠 →
  // 触摸被判滑出 → pressOut 提前触发 onHoldEnd(「没松手就自己停」)。故
  // recording 期间冻结 bottom 偏移在按下瞬间的值,离开 recording 后放行回落。
  // latest-ref 写法与本文件既有惯例一致;ref 写在渲染分支,不触发额外渲染。
  const recordingBottomOffsetRef = useRef(controlsBottomOffset);
  if (aiSuggest.phase !== 'recording') {
    recordingBottomOffsetRef.current = controlsBottomOffset;
  }
  const stableControlsBottomOffset =
    aiSuggest.phase === 'recording'
      ? recordingBottomOffsetRef.current
      : controlsBottomOffset;
  // 换会话(屏内 setTerminalId 可不卸载)必须清空 chips/复位——旧会话的建议
  // 绝不能被送进新 pty(spec 审查意见)。reset 是稳定 useCallback,依赖只挂 terminalId。
  useEffect(() => {
    aiSuggest.reset();
  }, [terminalId]); // eslint-disable-line react-hooks/exhaustive-deps

  // AppState 回前台接管(设计 §1):跟随中回到前台 = 手机用户本人回来了,
  // 自动夺回几何控制 —— clearTerminalGeometryFollow → followGeometry prop
  // 翻转为 null → emulator 注 unfollow → 自发 fit 上报手机几何。只在非
  // active→active 的边沿触发(参照 usePresenceHeartbeat);当前跟随会话经
  // 上方 latest-ref 读取。
  useEffect(() => {
    const handleChange = (nextState: AppStateStatus) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;
      if (nextState !== 'active' || previousState === 'active') {
        return;
      }
      const sessionId = followTakeoverSessionRef.current;
      if (sessionId) {
        clearTerminalGeometryFollow(sessionId);
      }
    };
    const subscription = AppState.addEventListener('change', handleChange);
    return () => {
      subscription.remove();
    };
  }, [clearTerminalGeometryFollow]);

  const cancelKeyboardProxyFocusRetry = useCallback(() => {
    if (keyboardProxyFocusRetryRef.current) {
      clearTimeout(keyboardProxyFocusRetryRef.current);
      keyboardProxyFocusRetryRef.current = null;
    }
  }, []);

  // 依赖只取原语(device.id / offline 标志),不订阅 device 对象引用——
  // 每帧 device.updated 都换新引用,曾把创建在途的 effect 重跑成第二个
  // POST(生产 42ms 成对孤儿,RCA 2026-09-28)。
  const deviceId = device?.id;
  const deviceOffline = device?.status === 'offline';

  useEffect(() => {
    if (!deviceId) {
      return undefined;
    }

    // ── Attach path: entering with (or having resolved) a terminal id ──
    if (terminalId) {
      if (attachedTerminalIdRef.current === terminalId) {
        return undefined;
      }
      attachedTerminalIdRef.current = terminalId;
      let cancelled = false;
      setTerminalOpening(true);
      // 浏览器优先(2026-10-27):attach 不携带几何。服务端沿用会话现有
      // cols/rows(跟随中就等于跟随几何;旧实现只在跟随分支传几何,无跟随
      // 时用 24×80 兜底,正是「手机进屏把网页网格砸回默认」的元凶之一)。
      // 进屏对齐改由桥侧启动 fit → resize 上报完成,服务端对网页授权在线
      // 的手机 resize 会降级回网页几何(deferred),由 store 侧跟随。
      attachTerminalSession(terminalId, { deviceId })
        .then(() => {
          if (!cancelled) {
            setTerminalOpenError(null);
          }
        })
        .catch(error => {
          if (cancelled) {
            return;
          }
          // Allow an explicit retry to re-attach the same id.
          attachedTerminalIdRef.current = null;
          setTerminalOpenError(error);
        })
        .finally(() => {
          if (!cancelled) setTerminalOpening(false);
        });
      return () => {
        cancelled = true;
      };
    }

    // ── Resolve path: no id yet ──
    // Agent 已知离线时别发注定失败的请求：占位区会用 openErrorMessage 给出说明，
    // 且设备重新上线时本 effect 会因 deviceOffline 翻转而自动重跑。
    if (deviceOffline) {
      return undefined;
    }

    // 产品默认（一设备默认一终端）：不带 id 进屏时优先 attach 该设备最近的
    // active 会话；没有才新建。显式 newSession 入口（如列表页 NEW TERM）跳过
    // 解析直接新建。读取走 getState 快照，避免订阅整张 terminalSessions 表
    // 让本屏被后台终端输出拖着重渲染。
    if (!route.params.newSession) {
      const recentActive = findRecentActiveTerminalSession(
        useControlCenterStore.getState().terminalSessions,
        deviceId,
      );
      if (recentActive) {
        setTerminalId(recentActive.id);
        return undefined;
      }
    }

    let cancelled = false;
    setTerminalOpening(true);
    createTerminalSession(deviceId, route.params.directory)
      .then(sessionId => {
        if (!cancelled) {
          // Freshly created: mark as "already opened" so the attach effect
          // doesn't fire a pointless attach (and replay) for it.
          attachedTerminalIdRef.current = sessionId;
          setTerminalId(sessionId);
          setTerminalOpenError(null);
        }
      })
      .catch(error => {
        if (!cancelled) {
          setTerminalId(undefined);
          setTerminalOpenError(error);
        }
      })
      .finally(() => {
        if (!cancelled) setTerminalOpening(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    attachTerminalSession,
    createTerminalSession,
    deviceId,
    deviceOffline,
    route.params.directory,
    route.params.newSession,
    terminalId,
    openRetryToken,
  ]);

  useEffect(() => {
    const targetChanged =
      routeTerminalTargetRef.current.terminalId !== route.params.terminalId ||
      routeTerminalTargetRef.current.directory !== route.params.directory;
    if (!targetChanged) return;

    routeTerminalTargetRef.current = {
      terminalId: route.params.terminalId,
      directory: route.params.directory,
    };
    setTerminalId(route.params.terminalId);
    setRenderedTerminalId('');
    setTerminalRenderError(null);
    quickDirectoryInitializedRef.current = Boolean(route.params.directory);
    setCurrentQuickDirectory(route.params.directory ?? '');
  }, [route.params.directory, route.params.terminalId]);

  useEffect(
    () => () => {
      cancelKeyboardProxyFocusRetry();
    },
    [cancelKeyboardProxyFocusRetry],
  );

  const resetKeyboardProxyInput = useCallback(() => {
    keyboardProxyStateRef.current = markTerminalKeyboardProxyInputReset(
      keyboardProxyStateRef.current,
    );
    resetTerminalKeyboardProxyInput(keyboardProxyRef.current);
  }, []);

  // 每键重置治理(2026-10 卡顿修复):原生值仍是哨兵时(方向键/Enter 等不产生
  // 文本的按键),setNativeProps 重置是纯桥接空转 —— 跳过;真实文本变动必有
  // change 事件走全量重置兜底。
  const settleKeyboardProxyInput = useCallback(() => {
    if (!terminalKeyboardProxyNeedsNativeReset(keyboardProxyStateRef.current)) {
      return;
    }
    resetKeyboardProxyInput();
  }, [resetKeyboardProxyInput]);

  // 输入合并兜底(2026-10 卡顿修复):屏幕卸载时立即发出合并窗口里的击键,
  // 不丢最后一击。
  useEffect(() => () => flushPendingTerminalInput(), []);

  useEffect(() => {
    const syncKeyboardInset = (event: {
      endCoordinates?: { height?: number };
    }) => {
      const nextKeyboardInset = Math.max(0, event.endCoordinates?.height ?? 0);
      if (nextKeyboardInset > 0) {
        keyboardInsetCacheRef.current = nextKeyboardInset;
      }
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setKeyboardInset(nextKeyboardInset);
    };
    const clearKeyboardInset = () => {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setKeyboardInset(0);
      setKeyboardProxyFocused(false);
      cancelKeyboardProxyFocusRetry();
    };
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', syncKeyboardInset),
      Keyboard.addListener('keyboardDidShow', syncKeyboardInset),
      Keyboard.addListener('keyboardWillChangeFrame', syncKeyboardInset),
      Keyboard.addListener('keyboardWillHide', clearKeyboardInset),
      Keyboard.addListener('keyboardDidHide', clearKeyboardInset),
    ];

    return () => {
      subscriptions.forEach(subscription => subscription.remove());
    };
  }, [cancelKeyboardProxyFocusRetry]);

  useEffect(() => {
    keyboardProxyStateRef.current = createTerminalKeyboardProxyState();
    setKeyboardProxyFocused(false);
    resetKeyboardProxyInput();
  }, [resetKeyboardProxyInput, terminalId]);

  useEffect(() => {
    if (terminalInputEnabled) return;

    keyboardProxyStateRef.current = createTerminalKeyboardProxyState();
    setKeyboardProxyFocused(false);
    cancelKeyboardProxyFocusRetry();
    Keyboard.dismiss();
    resetKeyboardProxyInput();
  }, [
    cancelKeyboardProxyFocusRetry,
    resetKeyboardProxyInput,
    terminalInputEnabled,
  ]);

  useEffect(() => {
    setFocusedDirectory(directory);
    if (!quickDirectoryInitializedRef.current && terminal?.directory) {
      quickDirectoryInitializedRef.current = true;
      setCurrentQuickDirectory(terminal.directory);
    }
  }, [directory, terminal?.directory]);

  useEffect(() => {
    directoryPathRef.current?.scrollTo({ x: 0, animated: false });
    const timer = setTimeout(() => {
      directoryPathRef.current?.scrollToEnd({ animated: true });
    }, 500);

    return () => clearTimeout(timer);
  }, [visibleDirectory]);

  useEffect(() => {
    if (!terminal || !device || !serverMode) return;

    loadTerminalCommandHistory(terminal.id, device.id).catch(() => {
      // Suggestions are opportunistic; terminal input should never depend on them.
    });
  }, [device, loadTerminalCommandHistory, serverMode, terminal]);

  useEffect(() => {
    const timer = setTimeout(() => {
      terminalBridgeRef.current?.fit();
    }, 40);

    return () => clearTimeout(timer);
  }, [keyboardLiftInset, terminalViewportInset, topPanelCollapsed]);

  // Entry A (long-press NEW TERM → voice→bash): run the routed command exactly
  // once when the pty becomes input-available, then clear the param so a later
  // re-render (or hot reload) never re-runs it. ranInitialRef guarantees
  // single-fire even if setParams is async/batched.
  useEffect(() => {
    if (!terminalInputEnabled) return;
    if (!initialCommand) return;
    if (ranInitialRef.current) return;

    ranInitialRef.current = true;
    sendToTerminal(`${initialCommand}\r`, { focus: false });
    setVoiceCommandBanner(initialCommand);
    navigation.setParams({ initialCommand: undefined });
  }, [terminalInputEnabled, initialCommand]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    // { state: undefined } = 不指定嵌套 screen,保持「回到当前 tab」的原行为。
    navigation.navigate('MainTabs', { state: undefined });
  };

  const handleToggleTopPanel = () => {
    if (keyboardForcesCollapse) return;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setUserCollapsed(value => !value);
  };

  const handleDirectoryChange = async (nextDirectory: string) => {
    if (!device || !terminalInteraction.canChangeDirectory) {
      return;
    }

    // 切目录收敛(RCA 2026-09-28):目标目录已有活跃会话 = 接管复用,不新建
    // ——切换是"用"终端,不是"建"终端,旧会话不再累积成多出来的"运行中"。
    const existing = findActiveTerminalSessionByDirectory(
      useControlCenterStore.getState().terminalSessions,
      device.id,
      nextDirectory,
    );
    if (existing && existing.id !== terminalId) {
      // 接管复用,但不预置 attachedTerminalIdRef——让 open effect 的 attach
      // 路径对复用会话正常跑 attachTerminalSession(回放替换 + 服务端
      // attach:true 重驱),与「带 terminalId 进屏」语义一致:僵尸会话得到
      // 恢复,复用会话不至于无回放黑屏(审查 RCA 2026-09-28)。
      quickDirectoryInitializedRef.current = true;
      setCurrentQuickDirectory(nextDirectory);
      setFocusedDirectory(nextDirectory);
      setRenderedTerminalId('');
      setTerminalRenderError(null);
      setTerminalId(existing.id);
      return;
    }
    if (existing) {
      // 已在该会话上:只同步目录选择态。
      quickDirectoryInitializedRef.current = true;
      setCurrentQuickDirectory(nextDirectory);
      setFocusedDirectory(nextDirectory);
      return;
    }

    setTerminalOpening(true);
    const previousRenderedTerminalId = renderedTerminalId;
    setRenderedTerminalId('');
    setTerminalRenderError(null);
    try {
      const nextTerminalId = await createTerminalSession(device.id, nextDirectory);
      // 目录切换 = 显式新建，跳过 attach 效果（见 open effect 的守卫）。
      attachedTerminalIdRef.current = nextTerminalId;
      setRenderedTerminalId('');
      setTerminalRenderError(null);
      setTerminalId(nextTerminalId);
      quickDirectoryInitializedRef.current = true;
      setCurrentQuickDirectory(nextDirectory);
      setFocusedDirectory(nextDirectory);
    } catch (error) {
      // 409 上限/网络失败等:恢复原会话渲染态,别把「Rendering terminal…」
      // 遮罩和输入禁用卡死在空 rendered id 上。
      setRenderedTerminalId(previousRenderedTerminalId);
      setTerminalRenderError({
        sessionId: terminalId ?? '',
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setTerminalOpening(false);
    }
  };

  const handleDirectorySelect = (nextDirectory: string) => {
    setFocusedDirectory(nextDirectory);
  };

  const handleDirectoryEnter = async () => {
    if (visibleDirectory === directory) {
      return;
    }
    await handleDirectoryChange(visibleDirectory);
  };

  // 「新建会话」显式入口：死会话（exited/closed）兜底与占位区共用。总是新建，
  // 不走 attach 解析 —— 这是用户绕开「一设备默认一终端」收敛的唯一途径。
  const handleCreateNewSession = useCallback(() => {
    if (!device || device.status === 'offline' || terminalOpening) {
      return;
    }
    setTerminalOpening(true);
    setTerminalOpenError(null);
    createTerminalSession(device.id, route.params.directory)
      .then(sessionId => {
        // 同 handleDirectoryChange：显式新建直接接管本屏，不触发 attach。
        attachedTerminalIdRef.current = sessionId;
        setTerminalId(sessionId);
        setRenderedTerminalId('');
        setTerminalRenderError(null);
      })
      .catch(error => {
        setTerminalOpenError(error);
      })
      .finally(() => {
        setTerminalOpening(false);
      });
  }, [createTerminalSession, device, route.params.directory, terminalOpening]);

  const sendToTerminal = (
    data: string,
    options?: { focus?: boolean; keepKeyboardProxyFocused?: boolean },
  ) => {
    if (!terminalInputEnabled || !data) return;
    // 直发:RN 侧已持有最终输入,WebView 注入→postMessage 回环是纯桥接
    // 开销(WebView 的 'input' 分支不碰 xterm,只回传)。会话 id 从 ref 取,
    // 避免键盘代理回调闭包里的陈旧 state。无会话(attach 未完成)时回退
    // 旧注入路径,由 emulator 的 onMessage 分支处理。
    // 批量版:突发首键立即出发,窗口内后续击键合并为一条发送(2026-10)。
    if (!sendTerminalInputBatched(attachedTerminalIdRef.current, data)) {
      terminalBridgeRef.current?.sendText(data, { focus: options?.focus !== false });
    }
    if (options?.focus !== false) terminalBridgeRef.current?.focus();
    if (options?.keepKeyboardProxyFocused) {
      focusKeyboardProxyInput();
    }
  };

  const focusKeyboardProxyInput = () => {
    if (!terminalInputEnabled) return;
    if (keyboardProxyFocusRetryRef.current) {
      clearTimeout(keyboardProxyFocusRetryRef.current);
    }
    setKeyboardProxyFocused(true);
    keyboardProxyStateRef.current = createTerminalKeyboardProxyState();
    resetKeyboardProxyInput();
    keyboardProxyRef.current?.focus();
    keyboardProxyFocusRetryRef.current = setTimeout(() => {
      keyboardProxyFocusRetryRef.current = null;
      resetKeyboardProxyInput();
      keyboardProxyRef.current?.focus();
    }, 40);
  };

  // 键盘开关(替代旧 KB 聚焦钮):开→收起,关→唤起。
  const keyboardOpen = keyboardInset > 0 || keyboardProxyFocused;
  const toggleKeyboard = () => {
    if (keyboardOpen) {
      keyboardProxyRef.current?.blur();
      Keyboard.dismiss();
    } else {
      focusKeyboardProxyInput();
    }
  };

  const handleKeyboardProxyFocus = () => {
    setKeyboardProxyFocused(true);
    resetKeyboardProxyInput();
  };

  const handleKeyboardProxyBlur = () => {
    setKeyboardProxyFocused(false);
    cancelKeyboardProxyFocusRetry();
  };

  const handleKeyboardProxyChange = (value: string) => {
    const action = terminalKeyboardProxyChangeAction(
      keyboardProxyStateRef.current,
      value,
    );
    keyboardProxyStateRef.current = action.state;
    if (action.input) sendToTerminal(action.input, { focus: false });
    settleKeyboardProxyInput();
  };

  const handleKeyboardProxyKeyPress = ({
    nativeEvent,
  }: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
    const action = terminalKeyboardProxyKeyAction(
      keyboardProxyStateRef.current,
      nativeEvent.key,
    );
    keyboardProxyStateRef.current = action.state;
    if (action.input) sendToTerminal(action.input, { focus: false });
    settleKeyboardProxyInput();
  };

  const focusDirectoryFromScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    if (!availableDirectories.length) return;
    const step = DIRECTORY_TILE_WIDTH + DIRECTORY_TILE_GAP;
    const index = Math.min(
      availableDirectories.length - 1,
      Math.max(0, Math.round(event.nativeEvent.contentOffset.x / step)),
    );
    setFocusedDirectory(availableDirectories[index]);
  };

  const handleDirectoryScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    focusDirectoryFromScroll(event);
  };

  const handleDirectoryScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    focusDirectoryFromScroll(event);
  };

  if (!device) {
    return (
      <SafeAreaWrapper>
        <TopAppBar
          title="Device Terminal"
          subtitle="NOT FOUND"
          onBack={navigation.goBack}
        />
      </SafeAreaWrapper>
    );
  }

  const terminalStatusType =
    device.status === 'online'
      ? terminalStatusChip.type
      : device.status === 'warning'
      ? 'warning'
      : 'neutral';
  const deviceStatusType =
    device.status === 'online'
      ? 'success'
      : device.status === 'warning'
      ? 'warning'
      : 'neutral';

  return (
    <SafeAreaWrapper
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <View style={styles.keyboard}>
        <View
          style={[
            styles.consoleFrame,
            {
              backgroundColor: theme.colors.surfaceContainerLowest,
              borderColor: outlineColor,
            },
          ]}
        >
        <View
          testID="terminal-console-top"
          style={[
            styles.consoleTop,
            topPanelCollapsed && styles.consoleTopCollapsed,
            // Wide sizes only apply to the matching state: forcing the expanded
            // minimum on a collapsed header would leave a blank band.
            isWide && !topPanelCollapsed && WIDE_HEADER.consoleTop,
            isWide && topPanelCollapsed && WIDE_HEADER.consoleTopCollapsed,
            {
              backgroundColor: theme.colors.surfaceContainerLowest,
              borderBottomColor: outlineColor,
            },
          ]}
        >
            {!isWide ? (
              <TopStatusShape
                fill={elevatedSurfaceColor}
                stroke={strongOutlineColor}
                accent={theme.colors.primary}
                muted={mutedLineColor}
              />
            ) : null}
            <View
              style={[
                styles.consoleTopContent,
                topPanelCollapsed && styles.consoleTopContentCollapsed,
                isWide && WIDE_HEADER.consoleTopContent,
              ]}
            >
              <View style={styles.headerRow}>
                <TouchableOpacity
                  testID="terminal-back"
                  activeOpacity={0.74}
                  accessibilityRole="button"
                  accessibilityLabel="Back to devices"
                  hitSlop={terminalControlHitSlop}
                  onPress={handleBack}
                  style={[
                    styles.backButton,
                    {
                      borderColor: strongOutlineColor,
                      backgroundColor: elevatedSurfaceColor,
                    },
                  ]}
                >
                  <Text
                    style={[
                      theme.typography.codeMd,
                      styles.backButtonText,
                      { color: theme.colors.primary },
                    ]}
                  >
                    {'<'}
                  </Text>
                </TouchableOpacity>
                <View
                  testID={
                    topPanelCollapsed ? 'terminal-collapsed-summary' : undefined
                  }
                  style={styles.headerCopy}
                >
                  <Text
                    style={[
                      theme.typography.labelCaps,
                      styles.headerEyebrow,
                      { color: theme.colors.primary },
                    ]}
                  >
                    TERMINAL
                  </Text>
                  {topPanelCollapsed ? (
                    <Text
                      testID="terminal-collapsed-directory"
                      numberOfLines={1}
                      style={[
                        theme.typography.codeSm,
                        styles.headerDirectory,
                        { color: theme.colors.tertiary },
                      ]}
                    >
                      {visibleDirectory}
                    </Text>
                  ) : (
                    <Text
                      style={[
                        theme.typography.codeMd,
                        styles.headerShell,
                        { color: theme.colors.onSurface },
                      ]}
                    >
                      shell {terminal?.shell ?? 'zsh'}
                    </Text>
                  )}
                </View>
                <View
                  style={[
                    styles.devicePod,
                    topPanelCollapsed && styles.devicePodCollapsed,
                    {
                      backgroundColor: elevatedSurfaceColor,
                      borderColor: outlineColor,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      theme.typography.labelMd,
                      styles.deviceName,
                      { color: theme.colors.onSurface },
                    ]}
                  >
                    {device.name}
                  </Text>
                  {/* 整个状态气泡就是折叠开关:chevron 嵌在气泡内部,与
                      ONLINE/OFFLINE 文字同色(染 chip 文字色)。 */}
                  <TouchableOpacity
                    testID="terminal-top-toggle"
                    activeOpacity={0.74}
                    accessibilityRole="button"
                    accessibilityLabel={
                      topPanelCollapsed
                        ? 'Expand terminal header'
                        : 'Collapse terminal header'
                    }
                    accessibilityState={{
                      expanded: !topPanelCollapsed,
                      disabled: keyboardForcesCollapse,
                    }}
                    hitSlop={terminalControlHitSlop}
                    disabled={keyboardForcesCollapse}
                    onPress={handleToggleTopPanel}
                    style={styles.deviceStatusRow}
                  >
                    {topPanelCollapsed ? (
                      <View
                        testID="terminal-collapsed-status"
                        style={styles.collapsedStatusSlot}
                      >
                        <StatusChip
                          label={terminalStatusChip.label}
                          type={terminalStatusType}
                          trailingIcon={
                            <TopPanelToggleIcon
                              size={10}
                              up={!topPanelCollapsed}
                              color={
                                getStatusChipColors(
                                  terminalStatusType,
                                  isDark,
                                ).text
                              }
                            />
                          }
                        />
                      </View>
                    ) : (
                      <StatusChip
                        label={device.status.toUpperCase()}
                        type={deviceStatusType}
                        trailingIcon={
                          <TopPanelToggleIcon
                            size={10}
                            up={!topPanelCollapsed}
                            color={getStatusChipColors(deviceStatusType, isDark).text}
                          />
                        }
                      />
                    )}
                  </TouchableOpacity>
                </View>
              </View>

              {voiceCommandBanner ? (
                <View
                  testID="terminal-voice-banner"
                  style={[
                    styles.voiceBanner,
                    {
                      backgroundColor: theme.colors.primaryContainer,
                      borderColor: theme.colors.primary,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.voiceBannerAccent,
                      { backgroundColor: theme.colors.primary },
                    ]}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      theme.typography.codeSm,
                      styles.voiceBannerText,
                      { color: theme.colors.onSurface },
                    ]}
                  >
                    {t('terminal.voiceCommand', { command: voiceCommandBanner })}
                  </Text>
                  <TouchableOpacity
                    testID="terminal-voice-banner-dismiss"
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss voice command banner"
                    hitSlop={terminalControlHitSlop}
                    onPress={() => setVoiceCommandBanner(null)}
                    style={[
                      styles.voiceBannerDismiss,
                      {
                        borderColor: theme.colors.primary,
                        backgroundColor: theme.colors.surfaceContainerLowest,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        theme.typography.codeMd,
                        styles.voiceBannerDismissText,
                        { color: theme.colors.primary },
                      ]}
                    >
                      ✕
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {!topPanelCollapsed ? (
                <View testID="terminal-top-grid" style={styles.topGrid}>
                  <View style={[styles.metaRail, isWide && WIDE_HEADER.metaRail]}>
                  <View
                    style={[
                      styles.metaTile,
                      {
                        backgroundColor: elevatedSurfaceColor,
                        borderColor: outlineColor,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        theme.typography.labelCaps,
                        styles.metaLabel,
                        { color: theme.colors.onSurfaceVariant },
                      ]}
                    >
                      MEM
                    </Text>
                    <Text
                      style={[
                        theme.typography.codeSm,
                        styles.metaValue,
                        { color: theme.colors.onSurface },
                      ]}
                    >
                      {device.memLoad}%
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.metaTile,
                      {
                        backgroundColor: elevatedSurfaceColor,
                        borderColor: outlineColor,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        theme.typography.labelCaps,
                        styles.metaLabel,
                        { color: theme.colors.onSurfaceVariant },
                      ]}
                    >
                      CPU
                    </Text>
                    <Text
                      style={[
                        theme.typography.codeSm,
                        styles.metaValue,
                        { color: theme.colors.onSurface },
                      ]}
                    >
                      {device.cpuLoad}%
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.metaTile,
                      {
                        backgroundColor: elevatedSurfaceColor,
                        borderColor: outlineColor,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        theme.typography.labelCaps,
                        styles.metaLabel,
                        { color: theme.colors.onSurfaceVariant },
                      ]}
                    >
                      STATE
                    </Text>
                    <StatusChip
                      label={terminalStatusChip.label}
                      type={terminalStatusType}
                      style={styles.terminalStatusChip}
                    />
                  </View>
                </View>

                <View
                  style={[
                    styles.directoryPanel,
                    isWide && WIDE_HEADER.directoryPanel,
                    {
                      backgroundColor: elevatedSurfaceColor,
                      borderColor: outlineColor,
                    },
                  ]}
                >
                  <ScrollView
                    testID="terminal-directory-scroll"
                    style={isWide ? WIDE_HEADER.directoryScroll : undefined}
                    horizontal
                    keyboardShouldPersistTaps="handled"
                    snapToInterval={DIRECTORY_TILE_WIDTH + DIRECTORY_TILE_GAP}
                    decelerationRate="fast"
                    showsHorizontalScrollIndicator={false}
                    onScroll={handleDirectoryScroll}
                    onMomentumScrollEnd={handleDirectoryScrollEnd}
                    scrollEventThrottle={16}
                    contentContainerStyle={styles.directoryFolders}
                  >
                    {availableDirectories.map(item => {
                      const active = item === visibleDirectory;
                      const current = item === currentQuickDirectory;
                      return (
                        <TouchableOpacity
                          testID={`terminal-directory-${testIdSlug(item)}`}
                          key={item}
                          activeOpacity={0.78}
                          accessibilityRole="button"
                          accessibilityLabel={`Select terminal directory ${item}`}
                          accessibilityState={{
                            disabled: !terminalInteraction.canChangeDirectory,
                            selected: active,
                          }}
                          disabled={!terminalInteraction.canChangeDirectory}
                          onPress={() => handleDirectorySelect(item)}
                          style={[
                            styles.folderTile,
                            isWide && WIDE_HEADER.folderTile,
                            {
                              backgroundColor: active
                                ? selectedDirectoryColor
                                : subtleSurfaceColor,
                              borderColor: active
                                ? theme.colors.primary
                                : outlineColor,
                            },
                            !terminalInteraction.canChangeDirectory &&
                              !active &&
                              styles.disabledDirectoryItem,
                          ]}
                        >
                          {current ? (
                            <View
                              style={[
                                styles.currentDirectoryDot,
                                {
                                  backgroundColor: currentDirectoryDotColor,
                                  borderColor:
                                    theme.colors.surfaceContainerLowest,
                                },
                              ]}
                            />
                          ) : null}
                          {!isWide ? (
                            <FolderGlyph
                              active={active}
                              activeFill={selectedDirectoryColor}
                              activeStroke={theme.colors.primary}
                              inactiveFill={subtleSurfaceColor}
                              inactiveStroke={outlineColor}
                            />
                          ) : null}
                          <Text
                            numberOfLines={1}
                            style={[
                              theme.typography.labelSm,
                              styles.folderLabel,
                              {
                                color: active
                                  ? theme.colors.primary
                                  : theme.colors.onSurfaceVariant,
                              },
                            ]}
                          >
                            {shortDirectoryName(item)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                  <TouchableOpacity
                    testID="terminal-directory-enter"
                    activeOpacity={0.76}
                    accessibilityRole="button"
                    accessibilityLabel={`Open terminal in ${visibleDirectory}`}
                    accessibilityState={{
                      disabled:
                        !terminalInteraction.canChangeDirectory ||
                        visibleDirectory === directory,
                    }}
                    onPress={() => {
                      handleDirectoryEnter().catch(() => {});
                    }}
                    disabled={
                      !terminalInteraction.canChangeDirectory ||
                      visibleDirectory === directory
                    }
                    style={[
                      styles.directoryPathRow,
                      isWide && WIDE_HEADER.directoryPathRow,
                      {
                        backgroundColor: recessedSurfaceColor,
                        borderColor: outlineColor,
                      },
                      (!terminalInteraction.canChangeDirectory ||
                        visibleDirectory === directory) &&
                        styles.disabledDirectoryPath,
                    ]}
                  >
                    <View
                      style={[
                        styles.directoryEnterIcon,
                        {
                          backgroundColor: selectedDirectoryColor,
                          borderColor: outlineColor,
                        },
                      ]}
                    >
                      <EnterDirectoryIcon color={theme.colors.primary} />
                    </View>
                    <ScrollView
                      ref={directoryPathRef}
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      scrollEnabled={false}
                      style={styles.directoryPathScroller}
                      contentContainerStyle={styles.directoryPathContent}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          theme.typography.codeSm,
                          styles.directoryPath,
                          { color: theme.colors.tertiary },
                        ]}
                      >
                        {visibleDirectory}
                      </Text>
                    </ScrollView>
                  </TouchableOpacity>
                </View>
                </View>
              ) : null}
            </View>
          </View>

          <View
            style={[
              styles.outputPane,
              { backgroundColor: theme.colors.surfaceContainerLowest },
            ]}
          >
            {terminalEnded ? (
              <View
                testID="terminal-ended-bar"
                style={[
                  styles.endedBar,
                  {
                    backgroundColor: elevatedSurfaceColor,
                    borderColor: outlineColor,
                  },
                ]}
              >
                <Text
                  style={[
                    theme.typography.codeSm,
                    { color: theme.colors.onSurfaceVariant },
                  ]}
                >
                  {tReplay('replay.historyBelow')}
                </Text>
                <TouchableOpacity
                  testID="terminal-new-session"
                  activeOpacity={0.76}
                  accessibilityRole="button"
                  accessibilityLabel="Start a new terminal session"
                  hitSlop={terminalControlHitSlop}
                  disabled={!canCreateNewSession}
                  onPress={handleCreateNewSession}
                  style={[
                    styles.endedNewSessionButton,
                    { borderColor: theme.colors.primary },
                    !canCreateNewSession && styles.disabledControl,
                  ]}
                >
                  <Text
                    style={[
                      theme.typography.codeSm,
                      { color: theme.colors.primary },
                    ]}
                  >
                    {tReplay('replay.newSession')}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}
            {terminal && quotaExitText ? (
              <View
                testID="terminal-exit-reason"
                style={[
                  styles.exitReasonBar,
                  {
                    backgroundColor: elevatedSurfaceColor,
                    borderColor: outlineColor,
                  },
                ]}
              >
                <Text
                  style={[
                    theme.typography.codeSm,
                    { color: theme.colors.onSurfaceVariant },
                  ]}
                >
                  {quotaExitText}
                </Text>
              </View>
            ) : null}
            {!terminalReplayCapable ? (
              <View
                testID="terminal-replay-capability-hint"
                style={[
                  styles.capabilityHintBar,
                  { borderColor: outlineColor },
                ]}
              >
                <Text
                  style={[
                    theme.typography.codeSm,
                    { color: theme.colors.onSurfaceVariant },
                  ]}
                >
                  {tReplay('replay.oldAgentNotice')}
                </Text>
              </View>
            ) : null}
            {terminal && !terminalDeadWithoutReplay ? (
              <View
                testID="terminal-viewport"
                style={[
                  styles.terminalViewport,
                  { paddingBottom: terminalViewportInset },
                ]}
              >
                <TerminalEmulator
                  sessionId={terminal.id}
                  enabled={terminalInputEnabled}
                  terminalRef={terminalBridgeRef}
                  onFocusRequest={focusKeyboardProxyInput}
                  onRendered={() => setRenderedTerminalId(terminal.id)}
                  onRenderError={message =>
                    setTerminalRenderError({ sessionId: terminal.id, message })
                  }
                  replayChunks={terminal.replayChunks}
                  replayReady={terminal.replayReady}
                  replayPending={terminal.replayPending}
                  replayStatus={terminal.replayStatus}
                  followGeometry={terminal.geometryFollow ?? null}
                />
                {!terminalRendered && !terminalRenderErrorMessage ? (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.terminalStatusOverlay,
                      { backgroundColor: theme.colors.surfaceContainerLowest },
                    ]}>
                    <ActivityIndicator color={theme.colors.primary} />
                    <Text
                      style={[
                        theme.typography.labelMd,
                        { color: theme.colors.onSurfaceVariant },
                        styles.terminalStatusText,
                      ]}>
                      Rendering terminal...
                    </Text>
                  </View>
                ) : null}
                {terminalRenderErrorMessage ? (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.terminalStatusOverlay,
                      { backgroundColor: theme.colors.surfaceContainerLowest },
                    ]}>
                    <Text
                      style={[
                        theme.typography.labelMd,
                        { color: theme.colors.error },
                        styles.terminalStatusText,
                      ]}>
                      Terminal failed to load
                    </Text>
                    <Text
                      numberOfLines={3}
                      style={[
                        theme.typography.bodySm,
                        { color: theme.colors.onSurfaceVariant },
                        styles.terminalStatusDetail,
                      ]}>
                      {terminalRenderErrorMessage}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : (
              <View style={styles.terminalPlaceholder}>
                {openErrorMessage ? (
                  <>
                    <Text
                      style={[
                        theme.typography.labelMd,
                        {
                          color: openErrorMessage.offline
                            ? theme.colors.tertiary
                            : theme.colors.error,
                        },
                        styles.terminalStatusText,
                      ]}>
                      {openErrorMessage.title}
                    </Text>
                    <Text
                      style={[
                        theme.typography.bodySm,
                        { color: theme.colors.onSurfaceVariant },
                        styles.terminalStatusDetail,
                      ]}>
                      {openErrorMessage.detail}
                    </Text>
                    {/* 离线时设备上线会自动重连，只在非离线错误（如超时）下给手动重试。 */}
                    {device?.status !== 'offline' ? (
                      <View style={styles.terminalPlaceholderActions}>
                        <TouchableOpacity
                          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                          onPress={() => {
                            setTerminalOpenError(null);
                            setOpenRetryToken(value => value + 1);
                          }}
                          style={[
                            styles.terminalRetryButton,
                            { borderColor: theme.colors.outline },
                          ]}>
                          <Text
                            style={[
                              theme.typography.labelSm,
                              { color: theme.colors.primary },
                            ]}>
                            {t('terminal.retry')}
                          </Text>
                        </TouchableOpacity>
                        {/* attach 404 等失败场景：会话可能已被服务端回收，
                            重试也救不回来 —— 始终给显式新建出口。 */}
                        <TouchableOpacity
                          testID="terminal-new-session"
                          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                          accessibilityRole="button"
                          accessibilityLabel="Start a new terminal session"
                          disabled={!canCreateNewSession}
                          onPress={handleCreateNewSession}
                          style={[
                            styles.terminalRetryButton,
                            { borderColor: theme.colors.primary },
                            !canCreateNewSession && styles.disabledControl,
                          ]}>
                          <Text
                            style={[
                              theme.typography.labelSm,
                              { color: theme.colors.primary },
                            ]}>
                            {tReplay('replay.newSession')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Text
                      testID="terminal-dead-hint"
                      style={[
                        theme.typography.codeSm,
                        { color: theme.colors.onSurfaceVariant },
                      ]}
                    >
                      {terminalDeadWithoutReplay
                        ? tReplay('replay.sessionEnded')
                        : attachInFlight
                        ? tReplay('replay.resuming')
                        : terminalOpening
                        ? 'Opening terminal session...'
                        : 'Terminal session unavailable'}
                    </Text>
                    <TouchableOpacity
                      testID="terminal-new-session"
                      activeOpacity={0.76}
                      accessibilityRole="button"
                      accessibilityLabel="Start a new terminal session"
                      hitSlop={terminalControlHitSlop}
                      disabled={!canCreateNewSession}
                      onPress={handleCreateNewSession}
                      style={[
                        styles.terminalRetryButton,
                        { borderColor: theme.colors.primary },
                        !canCreateNewSession && styles.disabledControl,
                      ]}>
                      <Text
                        style={[
                          theme.typography.labelSm,
                          { color: theme.colors.primary },
                        ]}>
                        {tReplay('replay.newSession')}
                      </Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            )}

            {terminal && !terminalDeadWithoutReplay ? (
              <View
                testID="terminal-floating-controls"
                pointerEvents="box-none"
                onLayout={event =>
                  setFloatingControlsHeight(event.nativeEvent.layout.height)
                }
                style={[styles.floatingControls, { bottom: stableControlsBottomOffset }]}
              >
                {terminal?.geometryFollow ? (
                  <TouchableOpacity
                    testID="terminal-follow-badge"
                    activeOpacity={0.76}
                    accessibilityRole="button"
                    accessibilityLabel={followBadgeText}
                    hitSlop={terminalControlHitSlop}
                    style={[
                      styles.followBadge,
                      {
                        backgroundColor: elevatedSurfaceColor,
                        borderColor: outlineColor,
                      },
                    ]}
                    onPress={() => {
                      // 显式夺回(2026-10-27 浏览器优先):徽章文案就是
                      // 「点击接管」——打一次性标记,让随 unfollow 而来的
                      // 那次 fit resize 带上 takeover:true,服务端才会在
                      // 网页授权在线时也放行手机几何。
                      markTerminalGeometryTakeover(terminal.id);
                      clearTerminalGeometryFollow(terminal.id);
                    }}
                  >
                    <Text
                      style={[
                        theme.typography.codeSm,
                        { color: theme.colors.onSurfaceVariant },
                      ]}
                    >
                      {followBadgeText}
                    </Text>
                  </TouchableOpacity>
                ) : null}
                {aiSuggest.phase !== 'idle' || aiSuggest.textMode ? (
                  <TerminalAiStatusStrip
                    phase={aiSuggest.phase}
                    textMode={aiSuggest.textMode}
                    liveCaption={aiSuggest.liveCaption}
                    progress={aiSuggest.progress}
                    errorText={aiSuggest.errorText}
                    onRetry={aiSuggest.retry}
                    onDismissError={aiSuggest.dismissError}
                    onSendText={aiSuggest.submitText}
                    onCloseText={aiSuggest.closeTextInput}
                  />
                ) : null}
                <View style={styles.controlsRow} pointerEvents="box-none">
                  <View style={styles.controlsStack} pointerEvents="box-none">
                    <TerminalSuggestionRow
                      chips={aiSuggest.chips}
                      disabled={!terminalInputEnabled}
                      onExecute={command => {
                        sendToTerminal(`${command}\r`, {
                          focus: false,
                          keepKeyboardProxyFocused: true,
                        });
                        setVoiceCommandBanner(command);
                      }}
                    />
                    <ScrollView
                      horizontal
                      keyboardShouldPersistTaps="handled"
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.keyRow}
                    >
                      <TouchableOpacity
                        testID="terminal-keyboard-focus"
                        activeOpacity={0.74}
                        accessibilityRole="button"
                        accessibilityLabel={tReplay('aiSuggest.keyboardToggleLabel')}
                        hitSlop={terminalControlHitSlop}
                        accessibilityState={{
                          disabled: !terminalInputEnabled,
                          expanded: keyboardOpen,
                        }}
                        onPressIn={toggleKeyboard}
                        disabled={!terminalInputEnabled}
                        style={[
                          styles.keyButton,
                          {
                            backgroundColor: elevatedSurfaceColor,
                            borderColor: keyboardProxyFocused
                              ? theme.colors.primary
                              : outlineColor,
                          },
                          !terminalInputEnabled && styles.disabledControl,
                        ]}
                      >
                        <KeyboardToggleIcon
                          color={
                            keyboardProxyFocused
                              ? theme.colors.primary
                              : theme.colors.onSurfaceVariant
                          }
                        />
                        <TextInput
                          ref={keyboardProxyRef}
                          testID="terminal-keyboard-proxy"
                          defaultValue={TERMINAL_KEYBOARD_PROXY_VALUE}
                          onChangeText={handleKeyboardProxyChange}
                          onKeyPress={handleKeyboardProxyKeyPress}
                          onFocus={handleKeyboardProxyFocus}
                          onBlur={handleKeyboardProxyBlur}
                          editable={terminalInputEnabled}
                          pointerEvents="none"
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="off"
                          textContentType="none"
                          keyboardType={TERMINAL_PROXY_KEYBOARD_TYPE}
                          showSoftInputOnFocus
                          disableFullscreenUI
                          returnKeyType="done"
                          submitBehavior="newline"
                          multiline
                          blurOnSubmit={false}
                          caretHidden
                          contextMenuHidden
                          importantForAutofill="no"
                          spellCheck={false}
                          style={styles.keyboardProxy}
                        />
                      </TouchableOpacity>
                      {terminalShortcutGroups.map(group => (
                        <View key={group.label} style={styles.keyGroup}>
                          <Text
                            style={[
                              theme.typography.labelCaps,
                              styles.keyGroupLabel,
                              { color: theme.colors.onSurfaceVariant },
                            ]}>
                            {group.label}
                          </Text>
                          {group.rows.map(([label, value]) => (
                            <TouchableOpacity
                              key={label}
                              testID={`terminal-key-${label}`}
                              activeOpacity={0.74}
                              accessibilityRole="button"
                              accessibilityLabel={`Send terminal key ${label}`}
                              hitSlop={terminalControlHitSlop}
                              accessibilityState={{ disabled: !terminalInputEnabled }}
                              onPress={() =>
                                sendToTerminal(value, {
                                  focus: false,
                                  keepKeyboardProxyFocused: true,
                                })
                              }
                              disabled={!terminalInputEnabled}
                              style={[
                                styles.keyButton,
                                {
                                  backgroundColor: elevatedSurfaceColor,
                                  borderColor: outlineColor,
                                },
                                !terminalInputEnabled && styles.disabledControl,
                              ]}
                            >
                              <Text
                                style={[
                                  theme.typography.labelCaps,
                                  styles.quickActionText,
                                  { color: theme.colors.onSurfaceVariant },
                                ]}
                              >
                                {label}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      ))}
                      {/* 网页扫码配对入口:扫码授权的是当前屏上这个终端会话
                          (terminalId),故挂在终端页快捷键栏尾部;禁用态与其
                          余快捷键一致(terminalInputEnabled)。可见标签用短
                          key——keyGroupLabel 是 34px 固定宽插槽,全句会换行
                          撑高;读屏 accessibilityLabel 仍用完整句。 */}
                      <View style={styles.keyGroup}>
                        <Text
                          style={[
                            theme.typography.labelCaps,
                            styles.keyGroupLabel,
                            { color: theme.colors.onSurfaceVariant },
                          ]}>
                          {t('webPair.scanEntryShort')}
                        </Text>
                        <TouchableOpacity
                          testID="terminal-key-webqr"
                          activeOpacity={0.74}
                          accessibilityRole="button"
                          accessibilityLabel={t('webPair.scanEntryLabel')}
                          hitSlop={terminalControlHitSlop}
                          accessibilityState={{ disabled: !terminalInputEnabled }}
                          onPress={() => {
                            if (!device || !terminalId) return;
                            navigation.navigate('DeviceCameraScanner', {
                              mode: 'terminalWebPair',
                              deviceId: device.id,
                              terminalId,
                              directory: terminal?.directory ?? directory,
                            });
                          }}
                          disabled={!terminalInputEnabled}
                          style={[
                            styles.keyButton,
                            {
                              backgroundColor: elevatedSurfaceColor,
                              borderColor: outlineColor,
                            },
                            !terminalInputEnabled && styles.disabledControl,
                          ]}>
                          <IconBadge
                            name="scan"
                            tone="neutral"
                            size={18}
                            iconSize={12}
                          />
                        </TouchableOpacity>
                      </View>
                    </ScrollView>
                  </View>
                  <TerminalVoiceFab
                    phase={aiSuggest.phase}
                    disabled={!terminalInputEnabled}
                    onShortPress={() => {
                      if (!terminalInputEnabled) return;
                      aiSuggest.openTextInput();
                    }}
                    onHoldStart={() => {
                      if (!terminalInputEnabled) return;
                      aiSuggest.startVoice();
                    }}
                    onHoldEnd={() => {
                      if (!terminalInputEnabled) return;
                      if (aiSuggest.phase === 'recording') aiSuggest.stopVoice();
                    }}
                  />
                </View>
              </View>
            ) : null}
          </View>

          {terminal?.status === 'waiting_approval' ? (
            <TouchableOpacity
              testID="terminal-approval-center"
              activeOpacity={0.76}
              accessibilityRole="button"
              accessibilityLabel="Open approval center"
              hitSlop={terminalControlHitSlop}
              onPress={() => navigation.navigate('ApprovalCenter')}
              style={[
                styles.approvalButton,
                {
                  backgroundColor: surfaceColor,
                  borderColor: theme.colors.tertiary,
                },
              ]}
            >
              <Text
                style={[
                  theme.typography.labelCaps,
                  styles.approvalText,
                  { color: theme.colors.tertiary },
                ]}
              >
                OPEN APPROVAL CENTER
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </SafeAreaWrapper>
  );
};

// iPad/wide console header. The phone layout stacks a vertical metric rail
// beside a 140pt directory panel (224pt total) which reads as a tall empty band
// across a 1000pt+ window. Here everything sits on one strip: metrics in a row,
// then the current path and label-only directory chips on a single line.
const WIDE_HEADER = StyleSheet.create({
  consoleTop: {
    minHeight: 120,
  },
  // Collapsed: just the header row (38) with 9pt padding top and bottom.
  consoleTopCollapsed: {
    minHeight: 58,
  },
  consoleTopContent: {
    gap: 10,
  },
  metaRail: {
    width: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
  },
  directoryPanel: {
    minHeight: 48,
    padding: 6,
    gap: 8,
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  // The chips strip must be shrinkable in the row-reverse panel: Yoga default
  // flexShrink 0 would let it claim its full content width (74pt per tile,
  // realistically 8+ directories) and collapse the flex:1 path row to zero.
  directoryScroll: {
    flexShrink: 1,
  },
  directoryPathRow: {
    flex: 1,
  },
  folderTile: {
    height: 36,
  },
});

const styles = StyleSheet.create({
  safeArea: {},
  keyboard: {
    flex: 1,
  },
  consoleFrame: {
    flex: 1,
    marginHorizontal: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  consoleTop: {
    minHeight: 224,
    borderBottomWidth: 1,
    overflow: 'hidden',
  },
  consoleTopCollapsed: {
    minHeight: 76,
  },
  consoleTopContent: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 14,
  },
  consoleTopContentCollapsed: {
    paddingTop: 9,
    paddingBottom: 9,
    gap: 0,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 19,
  },
  backButtonText: {
    fontWeight: '700',
    lineHeight: 20,
    letterSpacing: 0,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
  },
  headerEyebrow: {
    letterSpacing: 0,
  },
  headerShell: {
    marginTop: 3,
    letterSpacing: 0,
  },
  headerDirectory: {
    marginTop: 3,
    letterSpacing: 0,
  },
  devicePod: {
    minWidth: 132,
    maxWidth: 196,
    minHeight: 54,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 28,
    borderWidth: 1,
  },
  devicePodCollapsed: {
    minWidth: 118,
    maxWidth: 176,
    minHeight: 48,
    paddingLeft: 10,
    paddingRight: 8,
  },
  // 设备名溢出防线:numberOfLines={1} + flexShrink(状态行超宽时名字先让位)
  // + maxWidth 兜底;pod 自身 min/max 双向夹紧,headerCopy(flex:1)先收缩。
  deviceName: {
    fontWeight: '700',
    flexShrink: 1,
    maxWidth: 150,
  },
  deviceStatusRow: {
    marginTop: 5,
    alignSelf: 'flex-end',
  },
  collapsedStatusSlot: {
    transform: [{ scale: 0.86 }],
  },
  topGrid: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
  },
  metaRail: {
    width: 60,
    gap: 8,
  },
  metaTile: {
    minHeight: 42,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaLabel: {
    letterSpacing: 0,
  },
  metaValue: {
    marginTop: 2,
    letterSpacing: 0,
  },
  terminalStatusChip: {
    transform: [{ scale: 0.86 }],
  },
  directoryPanel: {
    flex: 1,
    minWidth: 0,
    minHeight: 140,
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  directoryFolders: {
    gap: DIRECTORY_TILE_GAP,
    paddingRight: 2,
  },
  folderTile: {
    width: DIRECTORY_TILE_WIDTH,
    height: 64,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  disabledDirectoryItem: {
    opacity: 0.45,
  },
  currentDirectoryDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 9,
    height: 9,
    borderWidth: 1,
    borderRadius: 5,
  },
  folderLabel: {
    width: 58,
    textAlign: 'center',
  },
  directoryPathRow: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingLeft: 6,
    paddingRight: 10,
  },
  disabledDirectoryPath: {
    opacity: 0.72,
  },
  directoryEnterIcon: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 8,
  },
  directoryPathScroller: {
    flex: 1,
    minWidth: 0,
  },
  directoryPathContent: {
    minHeight: 28,
    alignItems: 'center',
    paddingRight: 8,
  },
  directoryPath: {
    letterSpacing: 0,
  },
  outputPane: {
    flex: 1,
    minHeight: 180,
    position: 'relative',
  },
  keyboardProxy: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    opacity: 0,
    color: 'transparent',
  },
  terminalPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  terminalViewport: {
    flex: 1,
    minHeight: 0,
    position: 'relative',
  },
  terminalStatusOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    zIndex: 2,
  },
  terminalStatusText: {
    letterSpacing: 0,
  },
  terminalStatusDetail: {
    maxWidth: 220,
    textAlign: 'center',
  },
  terminalRetryButton: {
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  terminalPlaceholderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  endedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: 8,
  },
  capabilityHintBar: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: 8,
    marginBottom: 8,
  },
  exitReasonBar: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: 8,
    marginBottom: 8,
  },
  endedNewSessionButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  // 跟随徽章(设计 §3):自参照 exitReasonBar/capabilityHintBar 的条形
  // 风格,挂在浮动控制栏内(TerminalAiStatusStrip 同级槽位,onLayout 自动
  // 撑 viewport inset 是既有机制)。
  followBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  floatingControls: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 10,
  },
  controlsRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'stretch',
  },
  controlsStack: {
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  quickActionText: {
    fontSize: 10,
    letterSpacing: 0,
  },
  keyRow: {
    gap: 10,
    paddingRight: 12,
  },
  keyGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  keyGroupLabel: {
    width: 34,
    textAlign: 'center',
    fontSize: 9,
    letterSpacing: 0,
  },
  keyButton: {
    minWidth: 54,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 8,
  },
  disabledControl: {
    opacity: 0.45,
  },
  approvalButton: {
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 8,
  },
  approvalText: {
    letterSpacing: 0,
  },
  voiceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 6,
  },
  voiceBannerAccent: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
    marginRight: 2,
  },
  voiceBannerText: {
    flex: 1,
    minWidth: 0,
    letterSpacing: 0,
  },
  voiceBannerDismiss: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 12,
  },
  voiceBannerDismissText: {
    fontWeight: '700',
    lineHeight: 18,
    letterSpacing: 0,
  },
});
