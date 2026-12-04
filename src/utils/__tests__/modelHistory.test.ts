import {
  MAX_RECENT_MODELS_PER_PROVIDER,
  mergeRecentModelOptions,
  nextRecentModels,
} from '../modelHistory';

describe('modelHistory', () => {
  it('moves a confirmed model to the front and deduplicates case-insensitively', () => {
    expect(nextRecentModels(['gpt-5.5', 'GLM-5.1'], ' glm-5.1 ')).toEqual([
      'glm-5.1',
      'gpt-5.5',
    ]);
  });

  it('keeps only the bounded most-recent models', () => {
    const existing = Array.from(
      { length: MAX_RECENT_MODELS_PER_PROVIDER },
      (_, index) => `model-${index}`,
    );
    expect(nextRecentModels(existing, 'new-model')).toEqual([
      'new-model',
      ...existing.slice(0, MAX_RECENT_MODELS_PER_PROVIDER - 1),
    ]);
  });

  it('places local history before server recommendations and removes duplicates', () => {
    expect(
      mergeRecentModelOptions(
        ['custom-model', 'glm-5.1'],
        [
          { label: 'GLM 5.1', value: 'glm-5.1' },
          { label: 'GLM 5.2', value: 'glm-5.2' },
        ],
      ),
    ).toEqual([
      { label: 'custom-model', value: 'custom-model' },
      { label: 'GLM 5.1', value: 'glm-5.1' },
      { label: 'GLM 5.2', value: 'glm-5.2' },
    ]);
  });

  it('filterToCatalog drops history entries no longer in the catalog (deleted models stay deleted)', () => {
    // 2026-12-05 bug: 运营端从目录删掉的模型被本地 MRU 原样回填, 手机选择器
    // 里「已删模型还在」。目录已加载非空时历史必须向目录看齐。
    expect(
      mergeRecentModelOptions(
        ['glm-5.3-flash[1m]', 'glm-5.2'],
        [
          { label: 'GLM 5.2', value: 'glm-5.2' },
          { label: 'GLM 5.3', value: 'glm-5.3' },
        ],
        true,
      ),
    ).toEqual([
      { label: 'GLM 5.2', value: 'glm-5.2' },
      { label: 'GLM 5.3', value: 'glm-5.3' },
    ]);
  });

  it('filterToCatalog keeps in-catalog history at the front with the catalog label', () => {
    expect(
      mergeRecentModelOptions(
        ['glm-5.3', 'glm-5.1'],
        [
          { label: 'GLM 5.3', value: 'glm-5.3' },
          { label: 'GLM 5.1', value: 'glm-5.1' },
          { label: 'GLM 5.2', value: 'glm-5.2' },
        ],
        true,
      ),
    ).toEqual([
      { label: 'GLM 5.3', value: 'glm-5.3' },
      { label: 'GLM 5.1', value: 'glm-5.1' },
      { label: 'GLM 5.2', value: 'glm-5.2' },
    ]);
  });

  it('default keeps replaying history verbatim (fallback preset lists have nothing to filter against)', () => {
    // 目录拉取失败时列表是硬编码兜底(非真实目录), 不过滤——保持既有行为。
    expect(
      mergeRecentModelOptions(
        ['glm-5.3-flash[1m]'],
        [{ label: 'GLM 5.2', value: 'glm-5.2' }],
      ),
    ).toEqual([
      { label: 'glm-5.3-flash[1m]', value: 'glm-5.3-flash[1m]' },
      { label: 'GLM 5.2', value: 'glm-5.2' },
    ]);
  });
});
