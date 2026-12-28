/**
 * 判断当前权限配置是否禁止随对话附带本机 `@引用` 资料：
 * 关闭「允许读取本机记录」或设为「仅本地处理（local-only）」时均必须剥离引用。
 */
export const isAttachedRefsBlockedByPermissions = (ai?: {
  allowLocalRecordsRead?: boolean;
  outboundPolicy?: string;
} | null): boolean =>
  ai?.allowLocalRecordsRead === false || ai?.outboundPolicy === 'local-only';

export const ATTACHED_REFS_STRIPPED_NOTICE =
  '当前已关闭读取本机记录或设为仅本地处理，已自动移除引用资料，仅发送文字内容';

export const ATTACHED_REFS_ONLY_BLOCKED_NOTICE =
  '当前权限设置不允许附带本机引用资料，请输入文字后再发送';
