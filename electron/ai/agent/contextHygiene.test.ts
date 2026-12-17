// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AgentMessage } from '../agentToolTypes';
import {
  compactConversationHistory,
  estimateConversationTokens,
  estimateMessageTokens,
  pruneToolObservations,
} from './contextHygiene';

describe('contextHygiene', () => {
  describe('token estimation', () => {
    it('estimates tokens deterministically for Chinese, English, reasoning, and tool calls', () => {
      const englishMsg: AgentMessage = { role: 'user', content: 'hello world test' };
      const chineseMsg: AgentMessage = { role: 'user', content: '帮我查一下今天全部任务和睡眠记录' };
      const toolAssistantMsg: AgentMessage = {
        role: 'assistant',
        content: '',
        reasoningContent: '需要调用查询工具核对今天的数据。',
        toolCalls: [
          {
            id: 'call_1',
            name: 'list_tasks',
            argumentsRaw: '{"date":"2026-12-11"}',
          },
        ],
      };

      expect(estimateMessageTokens(englishMsg)).toBeGreaterThanOrEqual(4);
      expect(estimateMessageTokens(chineseMsg)).toBeGreaterThan(estimateMessageTokens(englishMsg));
      expect(estimateMessageTokens(toolAssistantMsg)).toBeGreaterThan(15);
      expect(estimateConversationTokens([englishMsg, chineseMsg, toolAssistantMsg])).toBe(
        estimateMessageTokens(englishMsg)
        + estimateMessageTokens(chineseMsg)
        + estimateMessageTokens(toolAssistantMsg),
      );
    });
  });

  describe('pruneToolObservations', () => {
    it('compresses older bulky tool outputs, keeps newest 3 verbatim, strips earlier reasoningContent, and preserves pairings without mutating input', () => {
      const bulky1 = 'A'.repeat(1600);
      const bulky2 = 'B'.repeat(1500);
      const smallOld = '{"tasks":["keep small"]}';
      const recent1 = 'C'.repeat(2000);
      const recent2 = 'D'.repeat(2000);
      const recent3 = 'E'.repeat(2000);

      const originalMessages: AgentMessage[] = [
        { role: 'user', content: '帮我汇总这周数据' },
        {
          role: 'assistant',
          content: '',
          reasoningContent: '早期思考内容1',
          toolCalls: [
            { id: 'c1', name: 'list_tasks', argumentsRaw: '{}' },
            { id: 'c2', name: 'list_notes', argumentsRaw: '{}' },
            { id: 'c3', name: 'list_habits', argumentsRaw: '{}' },
          ],
        },
        { role: 'tool', toolCallId: 'c1', toolName: 'list_tasks', content: bulky1 },
        { role: 'tool', toolCallId: 'c2', toolName: 'list_notes', content: smallOld },
        { role: 'tool', toolCallId: 'c3', toolName: 'list_habits', content: bulky2 },
        {
          role: 'assistant',
          content: '',
          reasoningContent: '最新助手思考内容',
          toolCalls: [
            { id: 'c4', name: 'get_sleep', argumentsRaw: '{}' },
            { id: 'c5', name: 'get_diet', argumentsRaw: '{}' },
            { id: 'c6', name: 'get_water', argumentsRaw: '{}' },
          ],
        },
        { role: 'tool', toolCallId: 'c4', toolName: 'get_sleep', content: recent1 },
        { role: 'tool', toolCallId: 'c5', toolName: 'get_diet', content: recent2 },
        { role: 'tool', toolCallId: 'c6', toolName: 'get_water', content: recent3 },
      ];

      const pruned = pruneToolObservations(originalMessages);

      expect(pruned).toHaveLength(originalMessages.length);

      // Earlier bulky tool results compressed; small old tool result preserved verbatim
      const prunedC1 = pruned[2] as Extract<AgentMessage, { role: 'tool' }>;
      expect(prunedC1.toolCallId).toBe('c1');
      expect(prunedC1.content).toContain('[已压缩历史工具输出 list_tasks (1600 字符)]');
      expect(prunedC1.content.length).toBeLessThan(350);

      const prunedC2 = pruned[3] as Extract<AgentMessage, { role: 'tool' }>;
      expect(prunedC2.content).toBe(smallOld);

      const prunedC3 = pruned[4] as Extract<AgentMessage, { role: 'tool' }>;
      expect(prunedC3.content).toContain('[已压缩历史工具输出 list_habits (1500 字符)]');

      // Newest 3 tool results remain verbatim
      expect((pruned[6] as Extract<AgentMessage, { role: 'tool' }>).content).toBe(recent1);
      expect((pruned[7] as Extract<AgentMessage, { role: 'tool' }>).content).toBe(recent2);
      expect((pruned[8] as Extract<AgentMessage, { role: 'tool' }>).content).toBe(recent3);

      // Earlier assistant reasoningContent stripped; latest assistant keeps reasoningContent
      expect((pruned[1] as Extract<AgentMessage, { role: 'assistant' }>).reasoningContent).toBeUndefined();
      expect((pruned[5] as Extract<AgentMessage, { role: 'assistant' }>).reasoningContent).toBe(
        '最新助手思考内容',
      );

      // Original messages untouched
      expect((originalMessages[1] as Extract<AgentMessage, { role: 'assistant' }>).reasoningContent).toBe(
        '早期思考内容1',
      );
      expect((originalMessages[2] as Extract<AgentMessage, { role: 'tool' }>).content).toBe(bulky1);
    });

    it('handles keepRecentToolResults: 0 without keeping all tool results', () => {
      const messages: AgentMessage[] = [
        { role: 'user', content: 'query' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c1', name: 'search_notes', argumentsRaw: '{}' }],
        },
        { role: 'tool', toolCallId: 'c1', toolName: 'search_notes', content: 'X'.repeat(500) },
      ];

      const pruned = pruneToolObservations(messages, {
        keepRecentToolResults: 0,
        maxToolResultChars: 120,
      });

      const toolMsg = pruned[2] as Extract<AgentMessage, { role: 'tool' }>;
      expect(toolMsg.content).toContain('[已压缩历史工具输出 search_notes (500 字符)]');
      expect(toolMsg.content.length).toBeLessThan(120);
    });
  });

  describe('compactConversationHistory', () => {
    it('does not compact when total tokens are under maxTokens * triggerRatio', () => {
      const messages: AgentMessage[] = [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '你好，我在。' },
      ];

      const result = compactConversationHistory(messages, {
        maxTokens: 16_000,
        triggerRatio: 0.72,
      });

      expect(result.compacted).toBe(false);
      expect(result.messages).toEqual(messages);
      expect(result.messages).not.toBe(messages);
    });

    it('compacts older turns into a single structural digest and never splits assistant toolCalls from tool responses', () => {
      const messages: AgentMessage[] = [
        { role: 'user', content: '帮我整理这周考研复习任务和睡眠饮食数据' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c1', name: 'list_tasks', argumentsRaw: '{"range":"week"}' }],
        },
        {
          role: 'tool',
          toolCallId: 'c1',
          toolName: 'list_tasks',
          content: JSON.stringify({ ok: true, summary: '共找到 4 条考研复习任务', data: 'x'.repeat(600) }),
        },
        { role: 'assistant', content: '我已查明本周你有 4 条考研复习任务。' },
        { role: 'user', content: '顺便查一下睡眠和饮水记录' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            { id: 'c2', name: 'get_sleep', argumentsRaw: '{}' },
            { id: 'c3', name: 'get_water', argumentsRaw: '{}' },
          ],
        },
        { role: 'tool', toolCallId: 'c2', toolName: 'get_sleep', content: '昨晚睡眠 6.5 小时' },
        { role: 'tool', toolCallId: 'c3', toolName: 'get_water', content: '今日饮水 1200ml' },
        { role: 'user', content: '请给明天排一个轻松计划' },
        { role: 'assistant', content: '好的，我建议明天安排两个短专注块。' },
      ];

      // Trigger compaction with small maxTokens and keepTailTurns = 3 so boundary sits right before
      // the assistant turn with [c2, c3] toolCalls + 2 tool outputs!
      const result = compactConversationHistory(messages, {
        maxTokens: 200,
        triggerRatio: 0.5,
        keepTailTurns: 3,
      });

      expect(result.compacted).toBe(true);
      expect(result.messages[0].role).toBe('user');
      expect(result.messages[0].content).toContain('【当前目标】');
      expect(result.messages[0].content).toContain('【已查明事实】');
      expect(result.messages[0].content).toContain('【已执行或待确认动作】');
      expect(result.messages[0].content).toContain('【待办下一步】');
      expect(result.messages[0].content).toContain('共找到 4 条考研复习任务');

      // Tail keeps [assistant(c2,c3) + tool(c2) + tool(c3)], [user], [assistant] = 5 messages
      const tail = result.messages.slice(1);
      expect(tail).toHaveLength(5);
      expect(tail[0].role).toBe('assistant');
      expect((tail[0] as Extract<AgentMessage, { role: 'assistant' }>).toolCalls).toHaveLength(2);
      expect(tail[1]).toMatchObject({ role: 'tool', toolCallId: 'c2' });
      expect(tail[2]).toMatchObject({ role: 'tool', toolCallId: 'c3' });
      expect(tail[3]).toMatchObject({ role: 'user', content: '请给明天排一个轻松计划' });
      expect(tail[4]).toMatchObject({ role: 'assistant', content: '好的，我建议明天安排两个短专注块。' });
    });

    it('skips compaction when atomic units do not exceed keepTailTurns even if token budget is tight', () => {
      const messages: AgentMessage[] = [
        { role: 'user', content: '长文本'.repeat(200) },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c1', name: 'list_notes', argumentsRaw: '{}' }],
        },
        { role: 'tool', toolCallId: 'c1', toolName: 'list_notes', content: 'Z'.repeat(800) },
      ];

      // Only 2 atomic units ([user], [assistant + tool]), keepTailTurns = 4
      const result = compactConversationHistory(messages, {
        maxTokens: 100,
        triggerRatio: 0.5,
        keepTailTurns: 4,
      });

      expect(result.compacted).toBe(false);
      expect(result.messages).toHaveLength(3);
    });

    it('preserves mid-conversation numbers and constraints across nested compactions', () => {
      const longBody = '闲聊内容'.repeat(80);
      const firstRound: AgentMessage[] = [
        { role: 'user', content: '开头约定：本周六全天彻底休息，任何咖啡因饮品都不喝。' },
        { role: 'assistant', content: `好的，记住了。${longBody}` },
        { role: 'user', content: '顺便说一下，我的毕业论文目前推进到 55% 了，下一轮请记住这个数字。' },
        { role: 'assistant', content: `明白，论文进度 55%。${longBody}` },
        { role: 'user', content: '帮我讲讲 TCP 拥塞控制基本思想。' },
        { role: 'assistant', content: `慢启动与拥塞避免。${longBody}` },
        { role: 'user', content: '后面这两天也记得提醒我少喝奶茶。' },
        { role: 'assistant', content: `没问题。${longBody}` },
        { role: 'user', content: '最后问一个时间安排问题。' },
        { role: 'assistant', content: '请讲。' },
      ];

      const compacted1 = compactConversationHistory(firstRound, {
        maxTokens: 300,
        triggerRatio: 0.5,
        keepTailTurns: 2,
      });
      expect(compacted1.compacted).toBe(true);
      expect(compacted1.messages[0].content).toContain('【前序约定与关键数字/约束】');
      expect(compacted1.messages[0].content).toContain('55%');
      expect(compacted1.messages[0].content).toContain('周六全天彻底休息');

      const secondRound: AgentMessage[] = [
        ...compacted1.messages,
        { role: 'user', content: `再聊一轮新的复习话题：${longBody}` },
        { role: 'assistant', content: `继续梳理。${longBody}` },
        { role: 'user', content: '请问我前面提到的论文推进到百分之多少？' },
        { role: 'assistant', content: '待回答' },
      ];
      const compacted2 = compactConversationHistory(secondRound, {
        maxTokens: 300,
        triggerRatio: 0.5,
        keepTailTurns: 2,
      });
      expect(compacted2.compacted).toBe(true);
      expect(compacted2.messages[0].content).toContain('55%');
      expect(compacted2.messages[0].content).toContain('周六全天彻底休息');
    });
  });
});
