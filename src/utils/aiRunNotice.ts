/**
 * ai.run.notice 的文案映射（跨端统一 P4-4）。
 *
 * agent 在续聊降级时发的信息性帧（回合照常继续）：resume_missing = 绑定的
 * 原生 CLI 会话不存在（空起）；history_restore_failed = journal 历史读回
 * 失败（空会话继续）；fork_fallback_fresh = codex 线程锁 fork 也被拒后的
 * 压平历史兜底（2026-11-25 线程 busy 询问）；tui_waiting_in_terminal = 这一回合
 * 跑在终端里的 Claude Code TUI 中，TUI 正弹着审批 / 提问 / 确认框等人处理
 * （SYNC-12）：回合没卡死，但要回那个终端点确认才会继续。
 * codex_queued_remote / codex_queued_behind_turn / codex_queued_unconsumed /
 * codex_remote_turn_irreversible = codex 线程被别的客户端（TUI/VS Code）持有，
 * 消息经 codex 共享队列投递、回合在持有方跑（2026-12-20 远程遥控批）：
 * 分别是「已投递等执行」「对方回合结束后执行」「无人消费已撤回」
 * 「回合已在对方执行、停止不可撤回」。未知 code 返回 null——调用方
 * 整条丢弃（前向兼容：agent 以后加新 code，旧 App 不弹野文案）。
 */

export type AiRunNoticeCode =
  | 'resume_missing'
  | 'history_restore_failed'
  | 'fork_fallback_fresh'
  | 'tui_waiting_in_terminal'
  | 'codex_queued_remote'
  | 'codex_queued_behind_turn'
  | 'codex_queued_unconsumed'
  | 'codex_remote_turn_irreversible';

export interface AiRunNoticeCopy {
  code: AiRunNoticeCode;
  /** i18n key（vibecoding 命名空间 session.notice.*）。 */
  textKey: string;
  /** agent 附带的原始 detail（英文诊断串），作为尾注拼在正文后。 */
  detail?: string;
}

const NOTICE_TEXT_KEYS: Record<AiRunNoticeCode, string> = {
  resume_missing: 'session.notice.resumeMissing',
  history_restore_failed: 'session.notice.historyRestoreFailed',
  fork_fallback_fresh: 'session.notice.forkFallbackFresh',
  tui_waiting_in_terminal: 'session.notice.tuiWaitingInTerminal',
  codex_queued_remote: 'session.notice.codexQueuedRemote',
  codex_queued_behind_turn: 'session.notice.codexQueuedBehindTurn',
  codex_queued_unconsumed: 'session.notice.codexQueuedUnconsumed',
  codex_remote_turn_irreversible: 'session.notice.codexRemoteTurnIrreversible',
};

const NOTICE_CODES: readonly AiRunNoticeCode[] = [
  'resume_missing',
  'history_restore_failed',
  'fork_fallback_fresh',
  'tui_waiting_in_terminal',
  'codex_queued_remote',
  'codex_queued_behind_turn',
  'codex_queued_unconsumed',
  'codex_remote_turn_irreversible',
];

function isAiRunNoticeCode(code: string): code is AiRunNoticeCode {
  return NOTICE_CODES.some(known => known === code);
}

export function mapAiRunNotice(
  code: string,
  detail?: string,
): AiRunNoticeCopy | null {
  if (!isAiRunNoticeCode(code)) {
    return null;
  }
  const trimmedDetail = detail?.trim();
  return {
    code,
    textKey: NOTICE_TEXT_KEYS[code],
    detail: trimmedDetail ? trimmedDetail : undefined,
  };
}

/** 正文 + detail 尾注（「 · detail」）。detail 缺省/纯空白时原样返回正文。 */
export function aiRunNoticeText(base: string, detail?: string): string {
  const trimmed = detail?.trim();
  return trimmed ? `${base} · ${trimmed}` : base;
}
