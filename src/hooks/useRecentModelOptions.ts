import { useCallback, useMemo } from 'react';
import { useSessionStore } from '../../stores/useSettingsStore';
import { useModelHistoryStore } from '../../stores/useModelHistoryStore';
import type { EffortProvider } from '../utils/modelIntensity';
import {
  mergeRecentModelOptions,
  type ModelOption,
} from '../utils/modelHistory';

const EMPTY_RECENT_MODELS: string[] = [];

interface RecentModelOptionsResult {
  modelOptions: ModelOption[];
  rememberModel: (model: string) => void;
}

/**
 * Merge this account's provider-specific local history ahead of server options.
 *
 * `serverOptions.length > 0` ⇒ the list is the LOADED live catalog, so history
 * entries the operator deleted from the catalog are filtered out (2026-12-05
 * bug: deleted models kept reappearing on the phone, replayed from the local
 * MRU). An empty list means the caller is on its hardcoded fallback presets —
 * pass through unfiltered (nothing to filter against).
 */
export const useRecentModelOptions = (
  provider: EffortProvider,
  serverOptions: ReadonlyArray<ModelOption>,
): RecentModelOptionsResult => {
  const userId = useSessionStore(state => state.user?.id);
  const recentModels = useModelHistoryStore(state =>
    userId
      ? state.historiesByUser[userId]?.[provider] ?? EMPTY_RECENT_MODELS
      : EMPTY_RECENT_MODELS,
  );
  const rememberRecentModel = useModelHistoryStore(
    state => state.rememberRecentModel,
  );

  const modelOptions = useMemo(
    () => mergeRecentModelOptions(recentModels, serverOptions, serverOptions.length > 0),
    [recentModels, serverOptions],
  );
  const rememberModel = useCallback(
    (model: string) => {
      if (userId) rememberRecentModel(userId, provider, model);
    },
    [provider, rememberRecentModel, userId],
  );

  return { modelOptions, rememberModel };
};
