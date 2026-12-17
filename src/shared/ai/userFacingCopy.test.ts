import { describe, expect, it } from 'vitest';
import {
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
});
