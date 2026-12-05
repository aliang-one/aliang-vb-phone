import { mergeOperations } from '../slices/operationsSlice';
import type { Operation } from '../../api/operations';

// mergeOperations 会剪掉 updated_at 超过 7 天的已完结任务,fixture 必须相对当前时间,
// 否则写死的时间戳会像 2026-11-25 那版一样在 7 天后自然过期变红。
const task: Operation = {
  operation_id: 'op_a', title: 'Build', source_kind: 'ai_progress',
  updated_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), phase: 'running', revision: 2,
};

test('a stale snapshot cannot overwrite a newer realtime event', () => {
  expect(mergeOperations([task], [{ ...task, title: 'Old', revision: 1 }])).toEqual([task]);
});

test('a terminal task stays closed when a late running update arrives', () => {
  const completed: Operation = { ...task, phase: 'completed' };
  expect(mergeOperations([completed], [{ ...task, revision: 3 }])).toEqual([completed]);
});
