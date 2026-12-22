import React, { useEffect, useState } from 'react';
import { AppState, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { BottomSheet } from '../shared/BottomSheet';
import { formatBytes } from '../../utils/format';
import { useTheme } from '../../theme/useTheme';
import { isActiveOperation, operationElapsedLabel, operationPercent, type Operation } from '../../api/operations';
import { useControlCenterStore } from '../../store/controlCenterStore';

interface Props {
  open: boolean;
  onClose: () => void;
  sessionId?: string;
  initialSource?: string;
  onOpenSubagents?: () => void;
  /** 「打开会话」:传目标 session_id。在会话页内调用时,若目标就是当前会话,
   *  调用方只关面板(已在对话里);跨会话(从 CommandCenter 进)才真导航。 */
  onOpenSession: (id: string) => void;
  /** 「查看工具轨迹」:传 (sessionId, taskId)。SUB-17——subagent 行的详情直接
   *  打开工具轨迹抽屉,省掉先跳 BackgroundTasksPanel 再点行的两步。 */
  onOpenToolTrace?: (sessionId: string, taskId: string) => void;
}

export function OperationActivitySheet({ open, onClose, sessionId, initialSource, onOpenSession, onOpenSubagents, onOpenToolTrace }: Props) {
  const { t } = useTranslation('operations');
  const { theme } = useTheme();
  const operations = useControlCenterStore(s => s.operations);
  const devices = useControlCenterStore(s => s.devices);
  const connected = useControlCenterStore(s => s.wsConnected);
  const unavailable = useControlCenterStore(s => s.operationsUnavailable);
  const refresh = useControlCenterStore(s => s.refreshOperations);
  const [activeOnly, setActiveOnly] = useState(false);
  const [source, setSource] = useState(initialSource);
  const [deviceId, setDeviceId] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (open) void refresh();
    else setSelectedId(undefined);
  }, [open, refresh]);
  useEffect(() => {
    setSelectedId(undefined);
    setSource(initialSource);
    setDeviceId(undefined);
  }, [sessionId, initialSource]);

  const operationsInScope = sessionId ? operations.filter(row => row.session_id === sessionId) : operations;
  const visible = operationsInScope.filter(row => (!activeOnly || isActiveOperation(row)) &&
    (!source || row.source_kind === source) && (!deviceId || row.source_device_id === deviceId));
  const sourceChoices = [...new Set(operationsInScope.map(row => row.source_kind))];
  const deviceChoices = [...new Set(operationsInScope.map(row => row.source_device_id)
    .filter((id): id is string => Boolean(id)))];
  const selected = operationsInScope.find(row => row.operation_id === selectedId);
  const showLiveElapsed = (selected ? [selected] : visible).some(row =>
    (row.phase === 'running' || row.phase === 'waiting') &&
    typeof row.started_at === 'string' && Number.isFinite(Date.parse(row.started_at)));
  useEffect(() => {
    if (!open || !showLiveElapsed) return;

    let timer: ReturnType<typeof setInterval> | undefined;
    const updateClock = (active: boolean) => {
      clearInterval(timer);
      if (!active) return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 1000);
    };
    const subscription = AppState.addEventListener('change', state => updateClock(state === 'active'));
    updateClock(AppState.currentState == null || AppState.currentState === 'active');
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [open, showLiveElapsed]);
  const deviceName = (id?: string) => devices.find(device => device.id === id)?.name ??
    operations.find(row => row.source_device_id === id)?.source_device_name ?? id;
  const sourceLabel = (kind: string) => t(`activity.type.${kind}`, { defaultValue: kind });
  const formatValue = (value: number, unit?: string) => unit === 'bytes' ? formatBytes(value) : value.toLocaleString();
  const isDeviceOffline = (row: Operation) => {
    const status = devices.find(device => device.id === row.source_device_id)?.status;
    return status ? status === 'offline' : row.source_device_online === false;
  };
  /** 行左侧色条 + 状态图标的强调色:running=primary(运行中)、failed/interrupted=
   *  error、completed=success、其余(queued/waiting)=onSurfaceVariant。与
   *  StatusChip 的 success/warning/error 语义同源,不单靠颜色——文字标签始终在。 */
  const phaseAccent = (phase: Operation['phase']) => {
    switch (phase) {
      case 'running':
        return theme.colors.primary;
      case 'failed':
      case 'interrupted':
        return theme.colors.error;
      case 'completed':
        return theme.colors.success ?? theme.colors.primary;
      default:
        return theme.colors.onSurfaceVariant;
    }
  };
  const phaseLabel = (phase: Operation['phase']) => t(`activity.phase.${phase}`);

  const rowDetails = (row: Operation) => [
    t(`activity.phase.${row.phase}`),
    sourceLabel(row.source_kind),
    deviceName(row.source_device_id),
    isActiveOperation(row) && isDeviceOffline(row) ? t('activity.deviceOffline') : undefined,
    row.step ?? (row.stage && t(`activity.stage.${row.stage}`, { defaultValue: '' })),
  ].filter(Boolean).join(' · ');

  const renderElapsed = (row: Operation) => {
    const elapsed = operationElapsedLabel(row, now);
    if (elapsed === undefined) return null;
    return (
      <Text style={[theme.typography.codeSm, { color: theme.colors.onSurfaceVariant }]}>
        {t('activity.elapsed', { value: elapsed })}
      </Text>
    );
  };

  const renderProgress = (row: Operation) => {
    const percent = operationPercent(row);
    if (percent === undefined) return null;
    return (
      <View style={styles.progressRow}>
        <View
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: percent }}
          style={[styles.track, { backgroundColor: theme.colors.surfaceContainerHighest }]}>
          <View style={[styles.fill, { width: `${percent}%`, backgroundColor: theme.colors.primary }]} />
        </View>
        <Text style={[theme.typography.codeSm, { color: theme.colors.onSurfaceVariant }]}>{percent}%</Text>
      </View>
    );
  };

  const renderCount = (row: Operation) => {
    const progress = row.progress;
    if (!progress || operationPercent(row) !== undefined) return null;
    const count = formatValue(progress.current, progress.unit);
    const label = progress.unit && progress.unit !== 'bytes'
      ? `${count} ${t(`activity.unit.${progress.unit}`, { defaultValue: progress.unit })}`
      : count;
    return (
      <Text style={[theme.typography.codeSm, { color: theme.colors.onSurfaceVariant }]}>
        {label}
      </Text>
    );
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={t('activity.title')}>
      <View style={styles.body}>
        {(!connected || unavailable) && (
          <Text style={{ color: theme.colors.onSurfaceVariant }}>{t('activity.stale')}</Text>
        )}
        {selected ? (
          <ScrollView contentContainerStyle={styles.detail}>
            <Pressable accessibilityRole="button" onPress={() => setSelectedId(undefined)} style={styles.button}>
              <Text style={{ color: theme.colors.primary }}>{t('activity.back')}</Text>
            </Pressable>
            {/* 头卡:状态色条 + 状态/来源/设备一行 + 标题 + 当前步骤 */}
            <View style={[styles.detailCard, { borderLeftColor: phaseAccent(selected.phase) }]}>
              <View style={styles.cardHeader}>
                <View style={[styles.phaseDot, { backgroundColor: phaseAccent(selected.phase) }]} />
                <Text style={[theme.typography.labelSm, styles.phaseText, { color: phaseAccent(selected.phase) }]}>
                  {phaseLabel(selected.phase)}
                </Text>
                <Text numberOfLines={1} style={[theme.typography.labelSm, styles.sourceTag, { color: theme.colors.onSurfaceVariant }]}>
                  {sourceLabel(selected.source_kind)}
                  {selected.source_device_id ? ` · ${deviceName(selected.source_device_id)}` : ''}
                </Text>
              </View>
              <Text style={[theme.typography.titleMd, { color: theme.colors.onSurface }]}>{selected.title}</Text>
              {selected.step ? (
                <Text style={[theme.typography.codeSm, { color: theme.colors.onSurfaceVariant }]}>{selected.step}</Text>
              ) : null}
              {renderElapsed(selected)}
              {renderProgress(selected)}
              {selected.progress ? (
                <Text style={[theme.typography.codeSm, { color: theme.colors.onSurfaceVariant }]}>
                  {formatValue(selected.progress.current, selected.progress.unit)}
                  {selected.progress.total ? ` / ${formatValue(selected.progress.total, selected.progress.unit)}` : ''}
                  {selected.rate ? ` · ${t('activity.rate', { value: formatValue(Math.round(selected.rate), selected.progress.unit) })}` : ''}
                  {selected.eta_seconds !== undefined ? ` · ${t('activity.eta', { value: Math.ceil(selected.eta_seconds / 60) })}` : ''}
                </Text>
              ) : null}
            </View>
            {selected.message ? (
              <View style={styles.detailSection}>
                <Text style={[theme.typography.labelCaps, styles.sectionLabel, { color: theme.colors.onSurfaceVariant }]}>{t('activity.messageLabel')}</Text>
                <Text style={[theme.typography.bodySm, { color: theme.colors.onSurface }]}>{selected.message}</Text>
              </View>
            ) : null}
            {selected.error_code ? (
              <View style={[styles.detailSection, { borderLeftColor: theme.colors.error }]}>
                <Text style={[theme.typography.labelCaps, styles.sectionLabel, { color: theme.colors.error }]}>{t('activity.errorLabel')}</Text>
                <Text style={[theme.typography.codeSm, { color: theme.colors.error }]}>{selected.error_code}</Text>
              </View>
            ) : null}
            {selected.kind === 'shell' && selected.source_kind === 'ai_progress' && isActiveOperation(selected) && (
              <Text style={{ color: theme.colors.onSurfaceVariant }}>{t('activity.shellStopScope')}</Text>
            )}
            <Text style={[theme.typography.labelSm, { color: theme.colors.onSurfaceVariant }]}>
              {t('activity.updated', { value: new Date(selected.updated_at).toLocaleString() })}
            </Text>
            {selected.transitions && selected.transitions.length > 1 && (
              <View style={styles.detailSection}>
                <Text style={[theme.typography.labelCaps, styles.sectionLabel, { color: theme.colors.onSurfaceVariant }]}>{t('activity.timeline')}</Text>
                {selected.transitions.map((entry, idx) => {
                  const isLast = idx === selected.transitions!.length - 1;
                  return (
                    <View key={`${entry.at}-${entry.phase}-${entry.stage}`} style={styles.timelineRow}>
                      <View style={[styles.timelineDot, { backgroundColor: isLast ? phaseAccent(entry.phase) : theme.colors.outlineVariant }]} />
                      <Text style={[theme.typography.labelSm, { color: isLast ? theme.colors.onSurface : theme.colors.onSurfaceVariant }]}>
                        {entry.stage
                          ? t(`activity.stage.${entry.stage}`, { defaultValue: t(`activity.phase.${entry.phase}`) })
                          : t(`activity.phase.${entry.phase}`)}
                      </Text>
                      <Text style={[theme.typography.labelSm, styles.timelineTime, { color: theme.colors.onSurfaceVariant }]}>
                        {new Date(entry.at).toLocaleTimeString([], { hour12: false })}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}
            {selected.session_id && (
              <Pressable accessibilityRole="button" style={styles.button} onPress={() => {
                if (selected.session_id) onOpenSession(selected.session_id);
              }}>
                <Text style={{ color: theme.colors.primary }}>{t('activity.openSession')}</Text>
              </Pressable>
            )}
            {/* SUB-17:subagent 行的详情直接开工具轨迹抽屉。source_id 是服务端
                透传的 JSON [sessionId, taskId]。 */}
            {onOpenToolTrace && selected.source_kind === 'subagent' && selected.source_id ? (
              <Pressable
                accessibilityRole="button"
                style={styles.button}
                onPress={() => {
                  try {
                    const parsed: unknown = JSON.parse(selected.source_id ?? '');
                    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
                      onOpenToolTrace(parsed[0], parsed[1]);
                    }
                  } catch { /* 畸形 source_id:静默不开 */ }
                }}
              >
                <Text style={{ color: theme.colors.primary }}>{t('activity.viewToolTrace')}</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        ) : (
          <>
            <View style={styles.filters}>
              {[false, true].map(active => (
                <Pressable key={String(active)} accessibilityRole="button"
                  accessibilityState={{ selected: activeOnly === active }} onPress={() => setActiveOnly(active)} style={styles.button}>
                  <Text style={{ color: activeOnly === active ? theme.colors.primary : theme.colors.onSurfaceVariant }}>
                    {t(active ? 'activity.active' : 'activity.all')}
                  </Text>
                </Pressable>
              ))}
            </View>
            {sourceChoices.length > 1 && <View style={styles.filters}>
              {sourceChoices.map(kind => (
                <Pressable key={kind} accessibilityRole="button" accessibilityState={{ selected: source === kind }}
                  style={styles.button} onPress={() => setSource(source === kind ? undefined : kind)}>
                  <Text style={{ color: source === kind ? theme.colors.primary : theme.colors.onSurfaceVariant }}>{sourceLabel(kind)}</Text>
                </Pressable>
              ))}
            </View>}
            {deviceChoices.length > 1 && <View style={styles.filters}>
              {deviceChoices.map(id => (
                <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: deviceId === id }}
                  style={styles.button} onPress={() => setDeviceId(deviceId === id ? undefined : id)}>
                  <Text style={{ color: deviceId === id ? theme.colors.primary : theme.colors.onSurfaceVariant }}>{deviceName(id)}</Text>
                </Pressable>
              ))}
            </View>}
            {onOpenSubagents && (
              <Pressable onPress={onOpenSubagents} accessibilityRole="button" style={styles.button}>
                <Text style={{ color: theme.colors.primary }}>{t('activity.subagentDetails')}</Text>
              </Pressable>
            )}
            <FlatList
              data={visible}
              keyExtractor={row => row.operation_id}
              ListEmptyComponent={<Text style={{ color: theme.colors.onSurfaceVariant }}>{t('activity.empty')}</Text>}
              renderItem={({ item }) => {
                const accent = phaseAccent(item.phase);
                return (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setSelectedId(item.operation_id)}
                    style={[styles.card, { borderLeftColor: accent }]}
                  >
                    <View style={styles.cardHeader}>
                      <View style={[styles.phaseDot, { backgroundColor: accent }]} />
                      <Text
                        numberOfLines={1}
                        style={[theme.typography.labelSm, styles.phaseText, { color: accent }]}
                      >
                        {phaseLabel(item.phase)}
                      </Text>
                      <Text numberOfLines={1} style={[theme.typography.labelSm, styles.sourceTag, { color: theme.colors.onSurfaceVariant }]}>
                        {sourceLabel(item.source_kind)}
                      </Text>
                      {item.source_device_id ? (
                        <Text numberOfLines={1} style={[theme.typography.labelSm, styles.sourceTag, { color: theme.colors.onSurfaceVariant }]}>
                          {' · '}{deviceName(item.source_device_id)}
                        </Text>
                      ) : null}
                    </View>
                    <Text numberOfLines={2} style={[theme.typography.titleMd, styles.cardTitle, { color: theme.colors.onSurface }]}>
                      {item.title}
                    </Text>
                    {item.step ? (
                      <Text numberOfLines={1} style={[theme.typography.codeSm, styles.cardStep, { color: theme.colors.onSurfaceVariant }]}>
                        {item.step}
                      </Text>
                    ) : null}
                    {renderElapsed(item)}
                    {renderProgress(item)}
                    {renderCount(item)}
                  </Pressable>
                );
              }}
            />
          </>
        )}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, paddingHorizontal: 16 },
  detail: { gap: 12, paddingBottom: 24 },
  filters: { flexWrap: 'wrap', flexDirection: 'row', gap: 12 },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  /** 列表卡:左侧 3px 色条按 phase 着色,浅底 + 圆角,和 SubagentDrawer 的工具卡
   *  同一视觉语言。 */
  card: {
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderRadius: 10,
    borderLeftWidth: 3,
    backgroundColor: 'rgba(128, 128, 128, 0.08)',
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  phaseDot: { width: 7, height: 7, borderRadius: 4 },
  phaseText: { fontWeight: '600', letterSpacing: 0.3 },
  sourceTag: { opacity: 0.85 },
  cardTitle: { marginTop: 2 },
  cardStep: { opacity: 0.85 },
  detailCard: {
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderLeftWidth: 3,
    backgroundColor: 'rgba(128, 128, 128, 0.08)',
  },
  detailSection: {
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderLeftWidth: 3,
    borderLeftColor: 'transparent',
  },
  sectionLabel: { marginBottom: 2, opacity: 0.8 },
  timelineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  timelineDot: { width: 6, height: 6, borderRadius: 3 },
  timelineTime: { marginLeft: 'auto', opacity: 0.7 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  track: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: '100%' },
});
