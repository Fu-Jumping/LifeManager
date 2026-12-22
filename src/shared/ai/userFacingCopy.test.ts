import { describe, expect, it } from 'vitest';
import {
  containsTechnicalCopyLeak,
  formatCollectionDisplayName,
  formatProfileCategoryLabel,
  formatProfileFieldLabel,
  formatSkillDisplayName,
  formatSkillLoadingStatus,
  formatToolCompletedStep,
  formatToolDisplayName,
  formatToolProgressStatus,
  formatVersionConflictMessage,
  toUserFriendlyErrorMessage,
} from './userFacingCopy';

describe('userFacingCopy', () => {
  it('translates skill slugs, tool names, collections, profile categories and fields to plain Chinese', () => {
    expect(formatSkillDisplayName('output-formatting-aesthetics')).toBe('内容排版整理');
    expect(formatSkillLoadingStatus('task-and-energy-planning')).toBe('正在准备「日程与精力规划」…');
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
});
