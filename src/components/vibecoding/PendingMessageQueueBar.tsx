import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../theme/useTheme';
import type { PendingMessage } from '../../data/platformModels';

interface Props {
  queue: PendingMessage[];
  onResume: () => void;
  onCancel: (queuedId?: string) => void;
  disabled?: boolean;
}

// RUN-10 队列条：会话忙时手机发的消息排在输入框上方，按序可见；回合失败后
// 整队停住并显示原因，带「继续 / 取消」入口。纯展示组件——队列状态由
// 服务端下发（pending_message_queue），本地不做乐观增删。
export const PendingMessageQueueBar: React.FC<Props> = ({ queue, onResume, onCancel, disabled }) => {
  const { t } = useTranslation('vibecoding');
  const { theme } = useTheme();
  if (!queue.length) return null;
  const blocked = queue.some(m => m.blockedReason);
  const blockedLabel = blocked
    ? queue[0].blockedReason === 'run_failed' ? t('session.queue.queueBlockedRunFailed')
      : queue[0].blockedReason === 'run_cancelled' ? t('session.queue.queueBlockedRunCancelled')
      : queue[0].blockedReason === 'run_timed_out' ? t('session.queue.queueBlockedRunTimedOut')
      : t('session.queue.queueBlockedUnknown')
    : null;
  return (
    <View
      testID="pending-message-queue"
      accessibilityLiveRegion="polite"
      style={[styles.wrap, { backgroundColor: theme.colors.surfaceContainer, borderColor: theme.colors.outlineVariant }]}>
      <View style={styles.header}>
        <Text style={[theme.typography.labelSm, { color: theme.colors.onSurfaceVariant }]}>
          {t('session.queue.queueTitle', { count: queue.length })}
        </Text>
        {blocked ? (
          <Text style={[theme.typography.labelSm, { color: theme.colors.error }]}>
            {blockedLabel}
          </Text>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {queue.map((m, index) => (
          <View
            key={m.id}
            testID={`pending-message-${index}`}
            style={[styles.chip, { borderColor: m.blockedReason ? theme.colors.error : theme.colors.outlineVariant }]}>
            <Text numberOfLines={1} style={[theme.typography.codeSm, { color: theme.colors.onSurface, maxWidth: 200 }]}>
              {t('session.queue.queuePosition', { position: index + 1 })} · {m.content}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('session.queue.queueCancel')}
              hitSlop={6}
              disabled={disabled}
              onPress={() => onCancel(m.id)}
              style={styles.cancel}>
              <Text style={[theme.typography.labelSm, { color: theme.colors.primary }]}>{t('session.queue.queueCancel')}</Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>
      <View style={styles.actions}>
        {blocked ? (
          <Pressable accessibilityRole="button" disabled={disabled} onPress={onResume} style={styles.action}>
            <Text style={[theme.typography.labelSm, { color: theme.colors.primary }]}>{t('session.queue.queueResume')}</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" disabled={disabled} onPress={() => onCancel()} style={styles.action}>
          <Text style={[theme.typography.labelSm, { color: theme.colors.onSurfaceVariant }]}>{t('session.queue.queueCancelAll')}</Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 6, gap: 6 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, gap: 4 },
  cancel: { minHeight: 28, justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: 16 },
  action: { minHeight: 32, justifyContent: 'center' },
});
