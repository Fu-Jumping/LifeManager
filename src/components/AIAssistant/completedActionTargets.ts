export type CompletedActionTarget =
  | { kind: 'page'; pageKey: string; label: string }
  | { kind: 'memory'; label: string }
  | { kind: 'settings'; label: string };

const DELETE_COMMAND_PATTERN = /(?:softDelete|soft_delete|\.delete|archive|forget)/i;

/**
 * 将已完成的工具写入命令映射为站内直达目标（对应主导航页面、记忆中心或设置）。
 * 删除/归档/遗忘类命令不提供直达入口，避免跳转到已移除记录。
 */
export const resolveCompletedActionTarget = (
  commandName: string,
): CompletedActionTarget | null => {
  const cmd = commandName.trim();
  if (!cmd || DELETE_COMMAND_PATTERN.test(cmd)) {
    return null;
  }

  if (/^(?:task|tasks|taskOccurrence)\./i.test(cmd)) {
    return { kind: 'page', pageKey: '2', label: '去查看' };
  }
  if (/^(?:journal|countdown|habit|habitRecord)\./i.test(cmd)) {
    return { kind: 'page', pageKey: '1', label: '去查看' };
  }
  if (/^(?:focus|focusLog)\./i.test(cmd)) {
    return { kind: 'page', pageKey: '3', label: '去查看' };
  }
  if (/^(?:course|courseException|semester|weeklyReview|reflectionLetter)\./i.test(cmd)) {
    return { kind: 'page', pageKey: '7', label: '去查看' };
  }
  if (/^(?:diet|dietFavorite|water|sleep)\./i.test(cmd)) {
    return { kind: 'page', pageKey: '8', label: '去查看' };
  }
  if (/^notes\./i.test(cmd)) {
    return { kind: 'page', pageKey: '9', label: '去查看' };
  }
  if (/^(?:progress|taskProgress)\./i.test(cmd)) {
    return { kind: 'page', pageKey: '12', label: '去查看' };
  }
  if (/^(?:memory|profile)\./i.test(cmd)) {
    return { kind: 'memory', label: '去查看' };
  }
  if (/^settings\./i.test(cmd)) {
    return { kind: 'settings', label: '去查看' };
  }
  return null;
};
