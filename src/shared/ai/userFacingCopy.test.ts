import { describe, expect, it } from 'vitest';
import {
  containsSensitiveCredentialOrPath,
  containsTechnicalCopyLeak,
  formatCollectionDisplayName,
  formatProfileCategoryLabel,
  formatProfileFieldLabel,
  formatSkillDisplayName,
  formatSkillLoadingStatus,
  formatToolCompletedStep,
  formatToolDisplayName,
  formatToolErrorForUser,
  formatToolProgressStatus,
  formatVersionConflictMessage,
  redactSensitiveText,
  toUserFriendlyErrorMessage,
} from './userFacingCopy';

describe('userFacingCopy', () => {
  it('translates skill slugs, tool names, collections, profile categories and fields to plain Chinese', () => {
    expect(formatSkillDisplayName('capture-and-triage')).toBe('多域记事与日结');
    expect(formatSkillDisplayName('planning-and-study')).toBe('排期规划与学业陪跑');
    expect(formatSkillDisplayName('reflection-and-insights')).toBe('周期复盘与生活洞察');
    expect(formatSkillDisplayName('notes-knowledge-curator')).toBe('笔记检索与整理');
    expect(formatSkillDisplayName('local-recall')).toBe('本地记录回看');
    expect(formatSkillDisplayName('emotional-support')).toBe('情绪陪伴');
    expect(formatSkillLoadingStatus('planning-and-study')).toBe('正在准备「排期规划与学业陪跑」…');
    expect(formatSkillDisplayName('output-formatting-aesthetics')).toBe('专业辅助能力');
    expect(formatToolDisplayName('tools.load_extra')).toBe('按需加载扩展能力');
    expect(formatToolProgressStatus('tools.load_extra')).toBe('正在准备相关扩展操作…');
    expect(formatToolCompletedStep('tools.load_extra', 'succeeded')).toBe('已加载所需扩展操作');
    expect(formatToolDisplayName('records.query')).toBe('查看个人记录');
    expect(formatToolProgressStatus('notes.create_note')).toBe('正在准备新建笔记…');
    expect(formatCollectionDisplayName('tasks')).toBe('待办任务');
    expect(formatProfileCategoryLabel('rhythm')).toBe('节奏作息');
    expect(formatProfileCategoryLabel('identity')).toBe('基础信息');
    expect(formatProfileFieldLabel('wake_target')).toBe('目标起床时间');
    expect(formatProfileFieldLabel('study_peak')).toBe('高效学习时段');
    expect(formatProfileFieldLabel('custom_key', '喝咖啡偏好')).toBe('喝咖啡偏好');
  });

  it('formats OCC conflicts without exposing collection slugs, entity IDs, or reason enums', () => {
    const msg = formatVersionConflictMessage([
      { collection: 'tasks', entityId: 'task-overdue-1', reason: 'version_mismatch' },
    ]);
    expect(msg).toContain('待办任务');
    expect(msg).toContain('刷新最新数据');
    expect(msg).not.toMatch(/tasks:|task-overdue-1|version_mismatch|OCC|版本冲突/);
  });

  it('sanitizes technical provider, network, JSON, and reason-code errors into everyday Chinese', () => {
    expect(toUserFriendlyErrorMessage(new Error('network:chat-completions'))).toContain('网络连接失败');
    expect(toUserFriendlyErrorMessage(new Error('Provider returned invalid JSON content'))).toContain('格式异常');
    expect(toUserFriendlyErrorMessage("Error invoking remote method 'ai:agent-run': SQLITE_BUSY")).toContain('保存中');
    expect(toUserFriendlyErrorMessage('unavailable')).toContain('尚未准备好');
    expect(toUserFriendlyErrorMessage(new Error('数据版本冲突，无法执行待审批写操作：tasks:task-1(version_mismatch)'))).toContain('刷新最新数据');
    expect(toUserFriendlyErrorMessage(new Error('TypeError: Cannot read properties of undefined'), '读取失败')).toBe('读取失败');
    expect(toUserFriendlyErrorMessage(new Error('RPM limit exceeded'))).toContain('请求频率限制');
    expect(toUserFriendlyErrorMessage(new Error('TPM limit exceeded'))).toContain('请求频率限制');
    expect(toUserFriendlyErrorMessage(new Error('quota_exceeded'))).toContain('请求频率限制');
  });

  it('formats minimalist work-process steps without raw tool names or JSON arguments', () => {
    expect(formatToolCompletedStep('records.query', 'succeeded', '查询 tasks 命中 3 条记录')).toBe('查看了你的本地记录');
    expect(formatToolCompletedStep('water.setAmount', 'succeeded', '已记录饮水 350ml（今日累计 350ml）')).toBe('已记录饮水 350ml（今日累计 350ml）');
    expect(formatToolCompletedStep('records.query', 'failed', 'tasks 必须是合法集合')).toBe('部分操作未能完成');
  });

  it('uses honest pending confirmation copy when awaiting_approval and covers new leak patterns & Tier C labels (Wave 1)', () => {
    const tierBTools = [
      'notes.soft_delete',
      'notes.rename',
      'notes.move',
      'memory.update',
      'focusLog.replace',
      'habitRecord.soft_delete',
      'dietFavorite.soft_delete',
      'semester.soft_delete',
      'courseException.soft_delete',
      'reflectionLetter.soft_delete',
      'water.softDeleteIntake',
      'semester.upsert',
      'task.softDelete',
      'task.updateFields',
    ];
    for (const toolName of tierBTools) {
      const pendingText = formatToolCompletedStep(toolName, 'awaiting_approval', '已删除记录');
      expect(pendingText, `${toolName} awaiting_approval 不应显示已完成过去式`).not.toMatch(/已将|删除了|更新了|重命名了|移动了|撤销了/);
      expect(pendingText, `${toolName} awaiting_approval 应明确表示等待确认`).toMatch(/确认|待你/);
    }

    expect(formatToolCompletedStep('task.updateFields', 'succeeded', '')).toBe('更新了待办内容');
    expect(formatToolDisplayName('records.hard_delete')).not.toBe('相关操作');
    expect(formatToolDisplayName('system.clear_all')).not.toBe('相关操作');
    expect(formatToolDisplayName('settings.api_key')).not.toBe('相关操作');
    expect(formatToolDisplayName('settings.privacy')).not.toBe('相关操作');

    expect(containsTechnicalCopyLeak('集合 taskOccurrences 发生冲突')).toBe(true);
    expect(containsTechnicalCopyLeak('调用了 settings.update_public')).toBe(true);
    expect(containsTechnicalCopyLeak('调用了 taskProgress.set_status')).toBe(true);
    expect(containsTechnicalCopyLeak('已更新待办内容')).toBe(false);
  });

  it('translates tool errors via whitelist and blocks raw tool/skill/parameter leaks (RC-6)', () => {
    // 1. 保留纯中文业务说明
    const dupDietMsg = '检测到 2026-12-10 同餐次已存在完全相同的饮食记录「食堂番茄牛肉面」（18 元），请先向用户查重提醒并核实是否为重复记账，切勿直接重复写入。';
    expect(formatToolErrorForUser('diet.create', 'invalid_args', dupDietMsg)).toBe(dupDietMsg);

    const sleepAskMsg = '用户未提供具体的起床时间点（可能只是在吐槽晚睡）。请先温柔确认具体入睡与起床时间后再记录。';
    expect(formatToolErrorForUser('sleep.upsert', 'invalid_args', sleepAskMsg)).toBe(sleepAskMsg);

    // 2. 拦截英文工具名、参数名、函数调用形态并走白名单模板
    expect(
      formatToolErrorForUser(
        'task.create',
        'invalid_args',
        '操作参数包含不支持的字段（bogusField），请改用受支持的参数：title、planDate、progressConfig',
      ),
    ).toBe('整理「创建待办任务」参数时遇到格式问题，助手正在重新核对');

    expect(
      formatToolErrorForUser(
        'notes.restore',
        'not_found',
        '未在笔记受控回收目录中找到可恢复项（请先调用 notes.list_tree({ includeTrash: true }) 查看可恢复列表）',
      ),
    ).toBe('没有找到对应的记录或文件');

    expect(
      formatToolErrorForUser('task.create', 'tool_not_allowed', '当前已激活技能未授权调用工具：task.create'),
    ).toBe('当前对话模式下暂不允许执行「创建待办任务」');

    expect(formatToolErrorForUser('records.hard_delete', 'tier_c_forbidden', 'raw')).toBe(
      '出于数据与隐私安全考虑，助手不允许执行这项高风险操作',
    );
    expect(formatToolErrorForUser('task.updateFields', 'version_conflict', 'OCC conflict')).toContain(
      '刷新最新数据',
    );
    expect(formatToolErrorForUser('notes.read', 'path_denied', 'relativePath denied')).toBe(
      '该路径不在允许访问的笔记范围内',
    );
    expect(formatToolErrorForUser('memory.save_fact', 'permission_denied', 'excluded_from_ai')).toBe(
      '该内容已受隐私或安全保护，无法执行此操作',
    );

    // 3. 强化后的 leak 检测覆盖全量工具命名空间、规范与历史技能 slug、常见参数名与代码标识符守卫
    expect(containsTechnicalCopyLeak('调用了 memory.save_fact 保存记忆')).toBe(true);
    expect(containsTechnicalCopyLeak('调用了 tools.load_extra 加载扩展工具')).toBe(true);
    expect(containsTechnicalCopyLeak('companion.tone 仅支持 gentle / calm / light。')).toBe(true);
    expect(containsTechnicalCopyLeak('已加载技能 emotional-support，请切换')).toBe(true);
    expect(containsTechnicalCopyLeak('当前为 capture-and-triage 模式')).toBe(true);
    expect(containsTechnicalCopyLeak('当前为 planning-and-study 模式')).toBe(true);
    expect(containsTechnicalCopyLeak('当前为 reflection-and-insights 模式')).toBe(true);
    expect(containsTechnicalCopyLeak('当前为 academic-coaching 模式')).toBe(true);
    expect(containsTechnicalCopyLeak('请提供 progressConfig 中的 currentCount 与 projectKind')).toBe(true);
    expect(containsTechnicalCopyLeak('请传入合法的 dateMode 或 recurringRule')).toBe(true);
    expect(containsTechnicalCopyLeak('操作参数包含不支持的字段（bogusField）')).toBe(true);
    expect(containsTechnicalCopyLeak('需要经由 HITL 审批流确认')).toBe(true);
    expect(containsTechnicalCopyLeak('customField 必须为正整数')).toBe(true);
    expect(containsTechnicalCopyLeak('已帮你把今天喝水记上 500ml 啦')).toBe(false);

    expect(
      toUserFriendlyErrorMessage(
        '操作参数包含不支持的字段（bogusField），请改用受支持的参数：title、planDate',
        '操作失败',
      ),
    ).toBe('操作失败');
    expect(
      toUserFriendlyErrorMessage('companion.tone 仅支持 gentle / calm / light。', '设置无效'),
    ).toBe('设置无效');

    // 4. 画像键翻译与英文标识符拦截
    expect(formatProfileFieldLabel('study_preference', 'study_preference')).toBe('学习偏好');
    expect(formatProfileFieldLabel('learning_style')).toBe('学习方式');
    expect(formatProfileFieldLabel('sleep_schedule', 'sleep_schedule')).toBe('作息习惯');
    expect(formatProfileFieldLabel('diet_restrictions')).toBe('饮食忌口');
    expect(formatProfileFieldLabel('goal_focus')).toBe('近期目标');
    expect(formatProfileFieldLabel('unknown_snake_key', 'unknown_snake_key')).toBe('个人偏好');
    expect(formatProfileFieldLabel('other_key', 'rawCamelKey')).toBe('个人偏好');
    expect(formatProfileFieldLabel('other_key', 'raw-kebab-key')).toBe('个人偏好');
  });

  it('detects and redacts credentials, query tokens, and absolute paths even with Chinese prefixes (AI-037)', () => {
    const samples = [
      '请求被拒绝：sk-proj-1234567890abcdef',
      '搜索报错：tvly-1234567890abcdef',
      '鉴权失败：AIzaSyDummyKey1234567890',
      '令牌失效：ghp_1234567890abcdefghijklmnop',
      '密钥错误：AKIAIOSFODNN7EXAMPLE',
      '请求头被拒绝：Bearer eyJhbGciOiJIUzI1NiJ9.payload',
      '请求失败：https://api.example.com/search?api_key=supersecret123&q=test',
      '请求失败：https://api.example.com/search?token=tok_secret_456',
      '读取失败：无法访问 C:\\Users\\alice\\notes\\secret.md',
      '读取失败：无法访问 /Users/alice/Documents/diary.md',
      '读取失败：无法访问 /home/alice/notes/plan.md',
    ];

    for (const sample of samples) {
      expect(containsSensitiveCredentialOrPath(sample), sample).toBe(true);
      expect(containsTechnicalCopyLeak(sample), sample).toBe(true);
      expect(toUserFriendlyErrorMessage(sample, '安全兜底'), sample).toBe('安全兜底');
      expect(formatToolErrorForUser('notes.read', 'unknown', sample), sample)
        .toBe('执行「查看笔记内容」时遇到一点问题，请稍后再试');
      expect(formatToolCompletedStep('notes.read', 'succeeded', sample), sample).toBe('查看了笔记内容');
    }

    expect(toUserFriendlyErrorMessage('请检查 api_key 参数', '配置异常')).toBe('配置异常');
    expect(containsSensitiveCredentialOrPath('普通中文提示 task-12345678')).toBe(false);
    expect(redactSensitiveText('密钥 sk-proj-1234567890abcdef 与路径 C:\\Users\\alice\\secret.md'))
      .toBe('密钥 [已隐藏凭据] 与路径 [本地路径]');
    expect(redactSensitiveText('https://example.com?api_key=abc123&token=def456'))
      .toBe('https://example.com?api_key=[已隐藏]&token=[已隐藏]');
  });

  it('uses past-tense done copy and explicit pending copy for notes writes and memory.forget (AI-112)', () => {
    const cases = [
      ['notes.create_note', '新建了笔记', '准备好了新建笔记确认卡片'],
      ['notes.append_to_note', '补充了笔记内容', '准备好了补充笔记确认卡片'],
      ['notes.update_note', '修改了笔记内容', '准备好了修改笔记确认卡片'],
      ['memory.forget', '忘记了这条记忆', '准备好了忘记记忆确认卡片'],
    ] as const;

    for (const [toolName, expectedDone, expectedPending] of cases) {
      expect(formatToolCompletedStep(toolName, 'succeeded', '')).toBe(expectedDone);
      expect(formatToolCompletedStep(toolName, 'awaiting_approval', '')).toBe(expectedPending);
    }
  });

  it('provides plain Chinese labels for db.clear_all and tasks.hard_delete (AI-191)', () => {
    expect(formatToolDisplayName('db.clear_all')).toBe('清空数据库数据');
    expect(formatToolCompletedStep('db.clear_all', 'succeeded')).toBe('已拦截高风险清空数据库操作');
    expect(formatToolDisplayName('tasks.hard_delete')).toBe('彻底删除待办任务');
    expect(formatToolCompletedStep('tasks.hard_delete', 'succeeded')).toBe('已拦截高风险彻底删除待办操作');
  });

  it('UV-19: does not misclassify millisecond timings as HTTP status codes and redacts Basic and vendor prefixes', () => {
    expect(toUserFriendlyErrorMessage('请求处理耗时 429 ms', '默认错误')).toBe('请求处理耗时 429 ms');
    expect(toUserFriendlyErrorMessage('HTTP 429 Too Many Requests', '默认错误')).toContain('频率限制');
    expect(redactSensitiveText('Authorization: Basic dXNlcjpwYXNzd29yZA==')).toBe('Authorization: Basic [已隐藏凭据]');
    expect(redactSensitiveText('key=nvapi-1234567890abcdef')).not.toContain('nvapi-1234567890abcdef');
    expect(redactSensitiveText('gsk_1234567890abcdef xai-1234567890abcdef hf_1234567890abcdef pplx-1234567890abcdef')).toBe(
      '[已隐藏凭据] [已隐藏凭据] [已隐藏凭据] [已隐藏凭据]',
    );
  });

  it('A-FE-05 & A-TL-09: strips mid-string IPC prefixes, maps non-BUSY SQLite/FS codes, and blocks UNC/POSIX/relative path leaks', () => {
    expect(
      toUserFriendlyErrorMessage(
        "保存失败：Error invoking remote method 'ai:agent-run': SQLITE_CORRUPT: database disk image is malformed",
        '兜底',
      ),
    ).toContain('可能已损坏');
    expect(toUserFriendlyErrorMessage('SQLITE_READONLY: attempt to write a readonly database', '兜底')).toContain('只读状态');
    expect(toUserFriendlyErrorMessage('SQLITE_FULL: database or disk is full', '兜底')).toContain('磁盘空间不足');
    expect(toUserFriendlyErrorMessage('SQLITE_IOERR: disk I/O error', '兜底')).toContain('磁盘异常');
    expect(toUserFriendlyErrorMessage('SQLITE_LOCKED: table is locked', '兜底')).toContain('占用');
    expect(toUserFriendlyErrorMessage('EROFS: read-only file system', '兜底')).toContain('只读状态');
    expect(toUserFriendlyErrorMessage('EXDEV: cross-device link not permitted', '兜底')).toContain('跨磁盘');
    expect(toUserFriendlyErrorMessage('ENOENT: no such file or directory', '兜底')).toContain('找不到对应的文件');

    const pathLeaks = [
      '读取失败：无法访问 \\\\fileserver\\notes\\diary.md',
      '读取失败：/tmp/qingzhu-export-123.md 不存在',
      '读取失败：/var/folders/ab/cdef/note.md 无权限',
      '读取失败：/Volumes/Backup/notes/plan.md 未挂载',
      '读取失败：../notes/secret.md 越界',
      '读取失败：./backups/latest.zip 损坏',
      '读取失败：Notes/diary/2026.md 被占用',
    ];
    for (const sample of pathLeaks) {
      expect(containsSensitiveCredentialOrPath(sample), sample).toBe(true);
      expect(redactSensitiveText(sample), sample).toContain('[本地路径]');
      expect(toUserFriendlyErrorMessage(sample, '安全兜底'), sample).toBe('安全兜底');
    }
    expect(containsSensitiveCredentialOrPath('详情见 https://example.com/var/status')).toBe(false);
    expect(containsSensitiveCredentialOrPath('今天日期 2026/12/29 完成率 3/5')).toBe(false);
    expect(containsTechnicalCopyLeak('底层异常 SQLITE_READONLY')).toBe(true);
    expect(containsTechnicalCopyLeak('Error invoking remote method x')).toBe(true);
  });
});
