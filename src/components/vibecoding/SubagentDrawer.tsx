import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLatestWindowSize } from '../../hooks/useLatestWindowSize';
import { useTheme } from '../../theme/useTheme';
import { useTranslation } from 'react-i18next';
import {
  fetchStructuredEventDetail,
  type SubagentDetailTools,
} from '../../api/sessions';
import type { StructuredActivityEvent } from '../../data/platformModels';

// 右侧滑入抽屉（2026-11-10 子 agent 对话查看，对齐 aliangcode 网页面板的信息
// 结构：状态徽标 + 工具轨迹 + 结果全文）。宽 92%、全高、dimmed scrim；点击
// 遮罩 / 关闭按钮 / 硬件返回键收起。重字段（tools 轨迹 + result 全文）打开时
// 经 fetchStructuredEventDetail('synth:<task_id>') 按需拉——synth 事件不在
// 结构化缓存里，PhoneServer 详情端点按 task_id 从 subagents 镜像现取。
const OPEN_MS = 280;
const CLOSE_MS = 220;
// 运行中条目的详情轮询间隔（SUB-17）：合成 envelope 只带聚合字段，工具轨迹
// 的增量只在详情里。2s 兼顾「下一次工具调用发生后同一抽屉能看到该项」与
// 请求量（同一时刻最多一个抽屉打开，inFlight 串行化防重入）。
const SUBAGENT_DETAIL_POLL_MS = 2000;

/**
 * 解析工具调用的 summary(agent 侧 summarizeAgentCoreMCPInput 的输出,形如
 * `command="..." description="..."`,键按字母序、200 字符截断)。
 * primary 取用户最关心的那个键(Bash→command,Read/Edit→file_path,其余取首个),
 * 单独成块显示;其余键放 meta 区,展开后才显示。
 */
function parseToolSummary(summary?: string): { primary: string; rest: string[]; collapsed: boolean } {
  const raw = (summary ?? '').trim();
  if (!raw) return { primary: '', rest: [], collapsed: false };
  const PREFERRED = ['command', 'file_path', 'path', 'pattern', 'query', 'url'];
  const pairs: Array<{ key: string; value: string }> = [];
  // 键="值" 或 键=裸值,值内的转义引号不作为分隔符
  const re = /(\w+)=("((?:[^"\\]|\\.)*)"|([^\s]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const key = m[1];
    const value = m[3] !== undefined ? m[3] : (m[4] ?? '');
    pairs.push({ key, value });
  }
  if (pairs.length === 0) {
    return { primary: raw, rest: [], collapsed: raw.length > 80 };
  }
  let primaryPair = pairs.find(p => PREFERRED.includes(p.key)) ?? pairs[0];
  const rest = pairs.filter(p => p !== primaryPair).map(p => `${p.key}: ${p.value}`);
  const primary = `${primaryPair.key}: ${primaryPair.value}`;
  return { primary, rest, collapsed: primary.length > 80 || rest.length > 0 };
}

/** ISO 时间戳 → 本地 HH:MM:SS,解析失败返回原串。 */
function formatToolTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleTimeString([], { hour12: false });
}

interface SubagentDrawerProps {
  open: boolean;
  event: (Extract<StructuredActivityEvent, { kind: 'subagent' }> & { sessionId: string }) | null;
  onClose: () => void;
}

type Loaded = {
  text?: string;
  truncated?: boolean;
  tools?: SubagentDetailTools;
};

export const SubagentDrawer: React.FC<SubagentDrawerProps> = ({ open, event, onClose }) => {
  const { theme } = useTheme();
  const { t } = useTranslation('vibecoding');
  const insets = useSafeAreaInsets();
  const windowSize = useLatestWindowSize();
  const tx = useSharedValue(windowSize.current.width);
  const [loaded, setLoaded] = useState<Loaded>({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // 展开的工具卡索引(按 event.taskId 重置,避免跨任务串状态)。
  const [expandedTools, setExpandedTools] = useState<Set<number>>(() => new Set());
  const toggleTool = (i: number) => {
    setExpandedTools(prev => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });
  };
  // 首次拉到内容后置位，刷新期间据此决定 spinner 还是保留旧内容。
  const loadedRef = useRef({ hasContent: false });
  // task 切换时清空上一任务的内容与 hasContent（不同任务的 tools/text 不许串）。
  useEffect(() => {
    setLoaded({});
    loadedRef.current.hasContent = false;
    setLoadError(false);
    setExpandedTools(new Set());
  }, [event?.taskId]);

  // 打开/关闭驱动滑入滑出动画；收起动画走完再真正卸载（unmount 由父层
  // visible=false + 300ms 延迟兜底——与 BottomSheet 的 CLOSE_MS 同款纪律，
  // 避免动画被卸载掐断闪烁）。
  useEffect(() => {
    tx.value = withTiming(open ? 0 : windowSize.current.width, {
      duration: open ? OPEN_MS : CLOSE_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [open, tx, windowSize]);

  // 打开时按需拉重字段（result 全文 + tools 轨迹）。event 为 null（已关闭）
  // 不拉；同 task_id 重开复用上一次结果（React state 随 event 切换重置）。
  // 依赖收敛到 event 的关键字段而非 event 本身：两个调用方都以内联对象
  // 字面量传 event（BackgroundTasksPanel.drawerEvent / ActivityBlock
  // SubagentRows.drawerEvent），live 会话期间父层以 ≤5Hz 重渲染，若依赖
  // event 引用则每次渲染都取消重发——开抽屉即变成 ~5 次/秒的请求风暴，
  // loading 分支遮蔽正文造成 spinner 永久闪烁。phase 变化（running→终态）
  // 仍触发重拉，让用户在抽屉开着时看到最终结果。
  // SUB-17 两条纪律：
  // ① 重拉不抹已显示内容——首次拉到前显示 spinner，之后刷新保留旧 tools/text
  //   （刷新失败同样保留，只在从未有内容时才报「详情不可用」）。「打开面板或
  //   刷新详情时，已经显示的运行步骤保持可见」是验收原文；旧实现在每次
  //   loading=true 时把工具轨迹整段换成 spinner，phase 一变就闪回空白。
  // ② 运行中条目固定 2s 轮询详情——合成 envelope 只带聚合计数，工具轨迹的
  //   增量只在详情里。旧实现只在 phase 变化时重拉，running→progress 期间
  //   phase 不变，新工具调用在抽屉开着时永远看不到。
  const runningForPoll = open && !!event && (event.phase === 'started' || event.phase === 'progress');
  useEffect(() => {
    if (!open || !event) return;
    let cancelled = false;
    let inFlight = false;
    const load = () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      if (!loadedRef.current.hasContent) setLoading(true);
      fetchStructuredEventDetail(event.sessionId, `synth:${event.taskId}`)
        .then(r => {
          if (cancelled) return;
          loadedRef.current.hasContent = true;
          setLoaded({ text: r.text, truncated: r.truncated, tools: r.tools });
          setLoadError(false);
        })
        .catch(() => {
          if (!cancelled) setLoadError(true);
        })
        .finally(() => {
          inFlight = false;
          if (!cancelled) setLoading(false);
        });
    };
    load();
    if (runningForPoll) {
      const timer = setInterval(load, SUBAGENT_DETAIL_POLL_MS);
      return () => {
        cancelled = true;
        clearInterval(timer);
      };
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- event 是身份不稳定的内联对象，只认关键字段
  }, [open, event?.sessionId, event?.taskId, event?.phase, runningForPoll]);

  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }] }));

  if (!event) return null;
  const running = event.phase === 'started' || event.phase === 'progress';
  const queued = event.phase === 'queued';
  const seconds = !running && event.durationMs !== undefined
    ? Math.max(0, Math.round(event.durationMs / 1000))
    : undefined;
  const phaseLabel = t(`activity.subagent${event.phase[0].toUpperCase()}${event.phase.slice(1)}`);
  const phaseColor = event.phase === 'failed'
    ? theme.colors.error
    : event.phase === 'completed'
      ? theme.colors.primary
      : theme.colors.onSurfaceVariant;
  // queued 行 = 排队等待：标题旁无 ● 脉冲(没在跑),但仍以文案可见排队态。
  const showPulse = running && !queued;
  const title = event.description ?? event.subagentType ?? event.taskId;

  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable style={styles.scrim} onPress={onClose} />
        <Animated.View
          style={[
            styles.panel,
            {
              // 92% on phones; capped to a side column on iPad.
              width: Math.min(Math.round(windowSize.current.width * 0.92), 480),
              backgroundColor: theme.colors.surface,
              paddingTop: insets.top,
              paddingBottom: insets.bottom,
            },
            panelStyle,
          ]}
        >
          {/* 头部：标题 + 关闭 */}
          <View style={styles.header}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={[theme.typography.titleMd, { color: theme.colors.onSurface }]} numberOfLines={2}>
                {title}
              </Text>
              <Text style={[theme.typography.labelSm, { color: phaseColor, marginTop: 2 }]}>
                {showPulse ? `● ${phaseLabel}` : phaseLabel}
                {seconds !== undefined ? ` · ${t('activity.subagentDuration', { seconds })}` : ''}
                {event.totalTokens ? ` · ${t('activity.subagentTokens', { count: event.totalTokens })}` : ''}
              </Text>
            </View>
            <Pressable hitSlop={12} onPress={onClose} accessibilityLabel={t('common:close')}>
              <Text style={[theme.typography.titleMd, { color: theme.colors.onSurfaceVariant }]}>✕</Text>
            </Pressable>
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
          >
            {/* 工具轨迹：重字段按需拉到才渲染（合成 envelope 只带聚合计数） */}
            {!loadedRef.current.hasContent && loading ? (
              <View style={styles.center}>
                <ActivityIndicator size="small" color={theme.colors.primary} />
              </View>
            ) : !loadedRef.current.hasContent && loadError ? (
              <Text style={[theme.typography.labelSm, { color: theme.colors.error }]}>
                {t('activity.subagentDetailUnavailable')}
              </Text>
            ) : (
              <>
                {loaded.tools && loaded.tools.length > 0 ? (
                  <View style={styles.section}>
                    <Text style={[theme.typography.labelCaps, { color: theme.colors.onSurfaceVariant }, styles.sectionLabel]}>
                      {t('activity.subagentToolsLabel')}
                    </Text>
                    {loaded.tools.map((row: SubagentDetailTools[number], i: number) => {
                      const parsed = parseToolSummary(row.summary);
                      const expanded = expandedTools.has(i);
                      return (
                        <View
                          key={`tool-${i}`}
                          style={[
                            styles.toolCard,
                            {
                              borderLeftColor: row.is_error
                                ? theme.colors.error
                                : theme.colors.primary,
                            },
                          ]}
                        >
                          <View style={styles.toolCardHeader}>
                            <Text
                              style={[
                                theme.typography.codeSm,
                                styles.toolName,
                                { color: row.is_error ? theme.colors.error : theme.colors.onSurface },
                              ]}
                              numberOfLines={1}
                            >
                              {row.tool}
                            </Text>
                            <Text style={[theme.typography.labelSm, styles.toolIndex, { color: theme.colors.onSurfaceVariant }]}>
                              #{i + 1}
                            </Text>
                            {row.ts ? (
                              <Text style={[theme.typography.labelSm, styles.toolTime, { color: theme.colors.onSurfaceVariant }]} numberOfLines={1}>
                                {formatToolTime(row.ts)}
                              </Text>
                            ) : null}
                          </View>
                          {parsed.primary ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={expanded ? t('activity.collapse') : t('activity.expand')}
                              onPress={() => toggleTool(i)}
                              style={styles.toolCmdWrap}
                            >
                              <Text
                                style={[theme.typography.codeSm, styles.toolCmd, { color: theme.colors.onSurface }]}
                                numberOfLines={expanded ? undefined : 2}
                              >
                                {parsed.primary}
                              </Text>
                              {parsed.collapsed ? (
                                <Text style={[theme.typography.labelSm, styles.toolExpandHint, { color: theme.colors.primary }]}>
                                  {expanded ? t('activity.collapse') : t('activity.expand')}
                                </Text>
                              ) : null}
                            </Pressable>
                          ) : null}
                          {parsed.rest.length > 0 && expanded ? (
                            <View style={styles.toolMeta}>
                              {parsed.rest.map((line, j) => (
                                <Text key={`meta-${j}`} style={[theme.typography.labelSm, styles.toolMetaLine, { color: theme.colors.onSurfaceVariant }]}>
                                  {line}
                                </Text>
                              ))}
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {/* 结果/报告全文：synth detail 的 text 键（= journal finish 行 result） */}
                {loaded.text ? (
                  <View style={styles.section}>
                    <Text style={[theme.typography.labelCaps, { color: theme.colors.onSurfaceVariant }, styles.sectionLabel]}>
                      {t('activity.subagentResultLabel')}
                    </Text>
                    <Text style={[theme.typography.bodySm, { color: theme.colors.onSurface }]} selectable>
                      {loaded.text}
                    </Text>
                    {loaded.truncated ? (
                      <Text style={[theme.typography.labelSm, { color: theme.colors.onSurfaceVariant }, styles.truncated]}>
                        {t('activity.outputTruncated')}
                      </Text>
                    ) : null}
                  </View>
                ) : !loading && !loadError ? (
                  <Text style={[theme.typography.labelSm, { color: theme.colors.onSurfaceVariant }]}>
                    {t('activity.subagentNoResult')}
                  </Text>
                ) : null}
              </>
            )}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end' },
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  panel: {
    height: '100%',
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 16,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(128,128,128,0.3)',
  },
  body: { padding: 16, paddingBottom: 32 },
  section: { marginBottom: 20 },
  sectionLabel: { marginBottom: 8 },
  /** 工具卡:左侧 3px 竖条按状态着色(正常 primary / 出错 error),与用户气泡的
   *  边框语言一致。标题行=工具名 + 序号 + 时间戳;正文是解析出的命令(代码块),
   *  默认折叠 2 行,点击展开并同时露出其余参数。 */
  toolCard: {
    borderLeftWidth: 3,
    borderRadius: 8,
    backgroundColor: 'rgba(128, 128, 128, 0.08)',
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 8,
    gap: 4,
  },
  toolCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  toolName: { flexShrink: 1, fontWeight: '600' },
  toolIndex: { opacity: 0.7 },
  toolTime: { marginLeft: 'auto', opacity: 0.7 },
  toolCmdWrap: { marginTop: 2 },
  toolCmd: {
    fontFamily: 'monospace',
    opacity: 0.9,
  },
  toolExpandHint: { marginTop: 4 },
  toolMeta: {
    marginTop: 4,
    gap: 2,
  },
  toolMetaLine: { opacity: 0.8 },
  center: { paddingVertical: 24, alignItems: 'center' },
  truncated: { marginTop: 8 },
});
