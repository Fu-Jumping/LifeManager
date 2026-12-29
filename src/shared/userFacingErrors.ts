import {
  containsSensitiveCredentialOrPath,
  redactSensitiveText,
  stripIpcErrorPrefix,
} from './ai/userFacingCopy';

const HAS_CJK_REGEX = /[\u4e00-\u9fff]/;

interface ErrorRule {
  pattern: RegExp;
  message: string;
}

const APP_ERROR_RULES: readonly ErrorRule[] = [
  // 系统本地权限与文件读写错误
  { pattern: /\bENOENT\b|no such file or directory/i, message: '找不到对应的文件或文件夹，可能已被移动或删除。' },
  { pattern: /\b(?:EACCES|EPERM)\b|permission denied|operation not permitted/i, message: '没有权限访问该位置，请检查文件夹权限后重试。' },
  { pattern: /\bEBUSY\b|resource busy/i, message: '文件正在被其他程序占用，请关闭后再试。' },
  { pattern: /\bENOSPC\b|no space left/i, message: '磁盘空间不足，无法完成保存。' },
  { pattern: /\bEROFS\b|read-only file system/i, message: '目标位置处于只读状态，无法保存修改。' },
  { pattern: /\bEXDEV\b|cross-device link/i, message: '不支持直接跨磁盘移动该文件，请先移动到同一磁盘后再试。' },
  { pattern: /\bEISDIR\b/i, message: '当前选择的是文件夹而不是文件，请重新选择。' },
  { pattern: /\bENOTDIR\b/i, message: '目标位置不是有效的文件夹，请重新选择。' },
  { pattern: /SQLITE_BUSY|database is locked/i, message: '本地数据正在保存中，请稍后再试。' },
  { pattern: /SQLITE_LOCKED/i, message: '本地数据表正在被占用，请稍后再试。' },
  { pattern: /SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed/i, message: '本地数据文件可能已损坏，请先停止写入并在设置中尝试从备份恢复。' },
  { pattern: /SQLITE_READONLY/i, message: '本地数据文件当前为只读状态，无法保存修改，请检查文件权限。' },
  { pattern: /SQLITE_FULL/i, message: '磁盘空间不足，无法继续保存本地数据。' },
  { pattern: /SQLITE_IOERR/i, message: '读写本地数据时遇到磁盘异常，请检查磁盘状态后重试。' },
  { pattern: /SQLITE_CANTOPEN/i, message: '无法打开本地数据文件，请检查目录权限或文件是否被占用。' },
  { pattern: /SQLITE_CONSTRAINT/i, message: '数据保存发生冲突，请刷新后重试。' },
  { pattern: /SQLITE_SCHEMA|SQLITE_MISMATCH|SQLITE_ERROR/i, message: '本地数据结构异常，请稍后重试或检查版本更新。' },

  // 备份与恢复（ZIP / JSON / 本地数据）
  {
    pattern: /Invalid ZIP|ZIP64|CRC32|Inflate|compressed payload|central directory|local header/i,
    message: '备份压缩包损坏或格式不支持，请换用完整未损坏的 .zip 备份文件。',
  },
  {
    pattern: /PRAGMA quick_check|数据库完整性|损坏或校验和不匹配|清单摘要.*校验|SHA-?256.*不匹配|校验失败|缺少条目|备份压缩包缺少|manifest\.json|db-snapshot\.json|backup-prefs\.json|backup-prefs\.json must be an object/i,
    message: '备份文件不完整或已损坏，无法恢复。',
  },
  {
    pattern: /JSON 备份格式无效|JSON 备份解析失败|SyntaxError:.*JSON|Unexpected token/i,
    message: '这份 JSON 备份文件格式有误，无法识别其中的记录。',
  },
  {
    pattern: /缺少必要数据表|lifemanager\.db|数据库文件不存在/i,
    message: '备份里缺少必要的记录内容，请确认选择了正确的备份文件。',
  },
  {
    pattern: /结构版本.*高于当前应用支持版本/i,
    message: '这份备份来自更新版本的青竹，请先把软件更新到最新版后再恢复。',
  },
  {
    pattern: /创建恢复前安全快照失败/i,
    message: '恢复前保存当前数据失败，已自动取消恢复以防数据丢失。',
  },
  {
    pattern: /^Invalid data format$|^Database has not been initialized$/i,
    message: '本地数据尚未准备好或内容格式无效，请稍后再试。',
  },

  // 笔记工作区与日记库（含中英文错误映射）
  { pattern: /^Invalid journal date$/i, message: '日记日期格式不正确，请重新选择日期。' },
  { pattern: /^Path is outside journal root$/i, message: '只能访问日记文件夹里的内容。' },
  { pattern: /^Journal entry not found$/i, message: '找不到这一天的日记记录。' },
  { pattern: /^Path is outside notes root$/i, message: '只能操作当前笔记文件夹内的文件。' },
  { pattern: /^Note target does not exist$/i, message: '找不到对应的笔记或文件夹，可能已被移除。' },
  { pattern: /^Note target must be a file$/i, message: '请选择一篇具体笔记，而不是文件夹。' },
  { pattern: /^Move target parent does not exist$/i, message: '要移动到的目标文件夹不存在。' },
  { pattern: /^Move target parent must be a directory$/i, message: '移动目的地必须是一个文件夹。' },
  { pattern: /^Cannot move a directory into itself or its descendant$/i, message: '不能把文件夹移动到它自己或它的子文件夹里面。' },
  { pattern: /^Move target already exists$/i, message: '目标位置已经有同名文件或文件夹了，请换个名称。' },
  { pattern: /^Note already exists$/i, message: '这里已经有一篇同名的笔记了，请换个标题。' },
  { pattern: /^Only \.md files are supported$/i, message: '仅支持导入 Markdown (.md) 格式的文件。' },
  { pattern: /^Notes export view did not become ready in time$/i, message: '导出页面准备超时，请稍后再试一次。' },
  { pattern: /^No source window found$/i, message: '没有找到可导出的窗口内容，请重试。' },
  { pattern: /^No note file path was provided for export$/i, message: '请先打开一篇笔记再执行导出。' },
  { pattern: /^Invalid notes root path$/i, message: '所选的笔记文件夹位置无效，请重新选择。' },
  { pattern: /^Failed to read journal library$/i, message: '读取日记库失败，请稍后重试。' },
  { pattern: /^Failed to (?:read|write|save) journal(?: entry)?$/i, message: '保存或读取日记失败，请检查文件夹权限后重试。' },
  { pattern: /^Failed to (?:read|update) journal metadata$/i, message: '更新日记标记信息失败，请重试。' },
  { pattern: /^Failed to search journals$/i, message: '搜索日记失败，请重试。' },
  { pattern: /^Failed to open journal (?:root|path)$|^Failed to reveal journal$/i, message: '无法在系统窗口中打开日记位置，请确认文件夹存在。' },
  { pattern: /^Failed to read notes metadata$|^Failed to write notes metadata$/i, message: '更新笔记标记信息失败，请重试。' },
  { pattern: /^Failed to read notes directory$|^Failed to read (?:note|file)$/i, message: '读取笔记内容失败，请稍后重试。' },
  { pattern: /^Failed to (?:write|save) note$/i, message: '保存笔记失败，请检查磁盘空间和权限后重试。' },
  { pattern: /^Failed to (?:create|create note)$/i, message: '新建笔记或文件夹失败，请换个名称重试。' },
  { pattern: /^Failed to (?:rename|rename note)$/i, message: '重命名失败，请确认名称不含特殊符号且不与已有文件重名。' },
  { pattern: /^Failed to (?:delete|delete note)$/i, message: '删除失败，请确认文件没有被其他程序占用。' },
  { pattern: /^Failed to (?:move|move note)$/i, message: '移动笔记或文件夹失败，请重试。' },
  { pattern: /^Failed to reveal note$|^Failed to open path$/i, message: '无法打开该文件所在位置，请确认文件仍然存在。' },
  { pattern: /^Failed to import markdown$/i, message: '导入 Markdown 笔记失败，请确认文件格式有效。' },
  { pattern: /^Failed to export PDF$/i, message: '导出 PDF 失败，请重试。' },
  { pattern: /^Failed to (?:set notes root|set notes root path)$/i, message: '更换笔记文件夹失败，请重新选择有效位置。' },
  { pattern: /^Failed to search notes$/i, message: '搜索笔记失败，请稍后重试。' },

  // 设置页 AI 连接 / 模型列表 / 联网搜索
  { pattern: /^AI API Key is required$/i, message: '请先输入 API Key 再保存。' },
  { pattern: /^AI secret store has not been initialized$|^aiSecretSave is unavailable$/i, message: '当前环境暂不支持保存 API Key。' },
  { pattern: /^aiListModels is unavailable$/i, message: '当前环境暂不支持自动获取模型列表，可继续手动填写。' },
  { pattern: /^aiValidateConnection is unavailable$/i, message: '当前环境暂不支持连接测试。' },
  { pattern: /^Unsupported AI provider preset$/i, message: '当前选择的 AI 服务商暂不支持，请重新选择。' },
  { pattern: /^Unknown provider error$/i, message: '连接 AI 服务失败，请检查 Base URL 和 API Key 是否正确。' },
  { pattern: /模型探测超时|timed?\s*out|TimeoutError|AbortError/i, message: '连接超时，请检查网络或稍后再试。' },
  { pattern: /模型列表响应格式无效/i, message: '服务返回的可选模型列表格式有误，请手动填写模型名称。' },
  { pattern: /结构化解析探测失败/i, message: '当前模型连接通了，但整理结果不稳定，建议换用推荐模型。' },
  { pattern: /^network(?::|$)|ECONNREFUSED|ENOTFOUND|ECONNRESET|ERR_NETWORK|Failed to fetch|fetch failed/i, message: '网络连接失败，请检查网络或 Base URL 后重试。' },
  { pattern: /Incorrect API key|invalid[_ ]api[_ ]key|(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)401\b(?!\s*ms\b)|unauthorized/i, message: 'API Key 无效或已过期，请核对后重试。' },
  { pattern: /(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)403\b(?!\s*ms\b)|forbidden/i, message: '当前配置没有访问权限，请检查服务商账号或余额。' },
  { pattern: /rate[_ ]limit|too many requests|(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)429\b(?!\s*ms\b)/i, message: '请求太频繁，请稍等片刻再试。' },
  { pattern: /(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)50[0234]\b(?!\s*ms\b)|internal server error|bad gateway|service unavailable/i, message: '外部 AI 服务暂时繁忙或不可用，请稍后重试。' },
  { pattern: /连接成功，但当前 endpoint 使用兼容回退链路/i, message: '连接成功，当前线路采用兼容模式，复杂功能可能略有受限。' },
  { pattern: /^Failed to load data$/i, message: '加载数据失败，请稍后重试。' },

  // 外部协作桥接与暂存托盘
  { pattern: /^External agent bridge is not initialized$/i, message: '外部协作桥接服务尚未就绪，请稍后再试。' },
  { pattern: /^External agent auth manager is not initialized$/i, message: '外部协作认证服务尚未就绪，请稍后再试。' },
  { pattern: /^Focus deferral tray is not initialized$/i, message: '专注暂存托盘尚未就绪，请稍后再试。' },
  { pattern: /^External client\b.*is disabled\.?$/i, message: '该外部客户端当前已被停用，请在设置中启用后再试。' },
  { pattern: /^Bridge client token has been revoked\.?$/i, message: '外部客户端访问令牌已失效，请重新生成配置。' },
  { pattern: /^Invalid bridge Bearer token\.?$|^Missing or malformed Bearer Authorization header\.?$/i, message: '外部客户端认证信息无效，请重新检查配置。' },
  { pattern: /^Failed to bind external bridge server/i, message: '无法启动本地外部协作端口，请检查端口占用后重试。' },
];

const SETTINGS_WARNING_RULES: readonly ErrorRule[] = [
  {
    pattern: /Base URL 呈现网关\/中转特征/,
    message: '当前 Base URL 属于中转服务地址，后续按第三方线路处理。',
  },
  {
    pattern: /不属于所选 provider 的官方 endpoint，已按网关\/兼容渠道处理/,
    message: '当前 Base URL 不是官方默认地址，已按兼容中转线路处理。',
  },
  {
    pattern: /不属于所选 provider 的官方 endpoint，已按自定义兼容 endpoint 处理/,
    message: '当前 Base URL 不是官方默认地址，已按自定义兼容线路处理。',
  },
  {
    pattern: /网关\/中转渠道，本次结果只代表这条网关 endpoint/,
    message: '当前服务商属于中转线路，此次测试只代表当前地址的可用能力。',
  },
  {
    pattern: /自定义 OpenAI 兼容 endpoint，本次结果只代表这条 endpoint/,
    message: '当前服务商属于自定义兼容线路，此次测试只代表当前地址的可用能力。',
  },
  {
    pattern: /兼容回退链路，严格结构化输出和工具调用按受限处理/,
    message: '当前线路处于兼容模式，复杂卡片生成和自动操作能力会有所限制。',
  },
  {
    pattern: /只会依赖最近一次真实探测通过的能力|本次探测有部分能力未通过验证/,
    message: '本次测试有部分能力未通过验证，对话时会按默认兼容策略和实际返回结果自动调整。',
  },
];

export const toAppUserFriendlyError = (
  error: unknown,
  fallback = '操作未能完成，请稍后重试。',
): string => {
  const rawMessage = error instanceof Error
    ? error.message
    : (typeof error === 'string' ? error : '');
  const stripped = stripIpcErrorPrefix(rawMessage).trim();
  if (!stripped) {
    return fallback;
  }

  for (const rule of APP_ERROR_RULES) {
    if (rule.pattern.test(stripped)) {
      return rule.message;
    }
  }

  if (/^(?:TypeError|ReferenceError|SyntaxError|RangeError|Error):/i.test(stripped) || /\n\s+at\s+\S+/.test(stripped)) {
    return fallback;
  }

  if (!HAS_CJK_REGEX.test(stripped)) {
    return fallback;
  }

  const normalized = stripped
    .replace(/\bendpoint\b/gi, '服务入口')
    .replace(/\bprovider\b/gi, 'AI 服务商')
    .replace(/\bPRAGMA\s+quick_check\b/gi, '文件完整性检查')
    .replace(/\b(?:manifest\.json|db-snapshot\.json|backup-prefs\.json|lifemanager\.db)\b/gi, '备份内部文件')
    .replace(/\bSQLITE_[A-Z0-9_]+\b/gi, '本地数据异常')
    .replace(/校验和/g, '完整性核对')
    .replace(/数据库/g, '本地数据');

  if (containsSensitiveCredentialOrPath(stripped) || containsSensitiveCredentialOrPath(normalized)) {
    return redactSensitiveText(normalized);
  }

  return normalized;
};

export const toSettingsUserFriendlyWarning = (warning: string): string => {
  const trimmed = typeof warning === 'string' ? stripIpcErrorPrefix(warning).trim() : '';
  if (!trimmed) {
    return '';
  }

  for (const rule of SETTINGS_WARNING_RULES) {
    if (rule.pattern.test(trimmed)) {
      return rule.message;
    }
  }

  const normalized = trimmed
    .replace(/\bendpoint\b/gi, '服务地址')
    .replace(/\bprovider\b/gi, 'AI 服务商')
    .replace(/兼容回退链路/g, '兼容模式')
    .replace(/结构化输出/g, '智能整理')
    .replace(/真实探测/g, '实际测试');

  return containsSensitiveCredentialOrPath(normalized)
    ? redactSensitiveText(normalized)
    : normalized;
};

export const toBackupUserWarning = (warning: string): string => {
  const trimmed = typeof warning === 'string' ? stripIpcErrorPrefix(warning).trim() : '';
  if (!trimmed) {
    return '';
  }
  if (/纯 JSON 快照仅包含基础记录数据/.test(trimmed)) {
    return '这份 JSON 备份仅包含基础记录（不含本地笔记、常用偏好和 AI 记忆），恢复时将会清空本机现有的 AI 记忆与个人画像。';
  }
  if (/此备份来自旧版 JSON 存储模式/.test(trimmed)) {
    return '这份备份来自早期版本，不包含 AI 个人画像与长期记忆。';
  }
  if (/当前应用处于旧版 JSON 存储模式/.test(trimmed)) {
    return '当前以基础文件模式运行，已恢复核心日常记录。';
  }
  const normalized = trimmed
    .replace(/笔记工作区/g, '本地笔记')
    .replace(/JSON 存储模式/g, '早期文件存储模式')
    .replace(/离散记忆表/g, '长期记忆');

  return containsSensitiveCredentialOrPath(normalized)
    ? redactSensitiveText(normalized)
    : normalized;
};
