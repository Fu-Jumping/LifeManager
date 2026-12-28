import { describe, expect, it } from 'vitest';
import { DANGEROUS_DROP_ELEMENT_TAGS, sanitizeMarkdownHtml } from './utils/htmlSanitize';
import { parseAgentMiniChartSpec } from './components/AIAssistant/ChatMiniChartBlock';
import { formatConversationTime, groupConversationsByRecency } from './components/AIAssistant/conversationSidebarUtils';
import { isWeeklyReflectionDue } from './services/weeklyReflectionSchedule';
import type { AIChatSession } from './types/ai';

describe('Batch 4B renderer regression checks (LM-149..LM-158)', () => {
  it('LM-149A: keeps svg/math out of global DANGEROUS_DROP_ELEMENT_TAGS while dropping xmp/noembed and markdown svg/math', () => {
    expect(DANGEROUS_DROP_ELEMENT_TAGS.has('svg')).toBe(false);
    expect(DANGEROUS_DROP_ELEMENT_TAGS.has('math')).toBe(false);
    expect(DANGEROUS_DROP_ELEMENT_TAGS.has('xmp')).toBe(true);
    expect(DANGEROUS_DROP_ELEMENT_TAGS.has('plaintext')).toBe(true);
    expect(DANGEROUS_DROP_ELEMENT_TAGS.has('noembed')).toBe(true);
    expect(DANGEROUS_DROP_ELEMENT_TAGS.has('noframes')).toBe(true);
    const cleaned = sanitizeMarkdownHtml('前文<svg><use href="https://evil.example/x"/></svg><xmp>bad</xmp>后文');
    expect(cleaned).not.toContain('evil.example');
    expect(cleaned).not.toContain('bad');
    expect(cleaned).toContain('前文');
    expect(cleaned).toContain('后文');
  });

  it('LM-153: parseAgentMiniChartSpec rejects prototype keys, oversized strings, and extreme numeric magnitudes', () => {
    const protoSeries = JSON.stringify({
      title: '测试',
      kind: 'line',
      xKey: 'date',
      series: [{ key: '__proto__', label: '危险' }],
      data: [{ date: '2026-05-01' }],
    });
    expect(parseAgentMiniChartSpec(protoSeries)).toBeNull();

    const protoXKey = JSON.stringify({
      title: '测试',
      kind: 'bar',
      xKey: 'constructor',
      series: [{ key: 'val', label: '值' }],
      data: [{ constructor: 'a', val: 1 }],
    });
    expect(parseAgentMiniChartSpec(protoXKey)).toBeNull();

    const hugeNum = JSON.stringify({
      title: '测试',
      kind: 'line',
      xKey: 'date',
      series: [{ key: 'val', label: '值' }],
      data: [{ date: '2026-05-01', val: 1e308 }],
    });
    expect(parseAgentMiniChartSpec(hugeNum)).toBeNull();

    const hugeTitle = JSON.stringify({
      title: '长'.repeat(121),
      kind: 'line',
      xKey: 'date',
      series: [{ key: 'val', label: '值' }],
      data: [{ date: '2026-05-01', val: 5 }],
    });
    expect(parseAgentMiniChartSpec(hugeTitle)).toBeNull();
  });

  it('LM-155: conversationSidebarUtils honors dayStartHour for logical day grouping', () => {
    const session: AIChatSession = {
      id: 's-late',
      title: '凌晨复盘',
      source: 'ai-assistant',
      createdAt: '2026-05-02T01:30:00',
      updatedAt: '2026-05-02T01:30:00',
      archivedAt: null,
    };
    const now = new Date('2026-05-02T10:00:00');
    const groupsWith4am = groupConversationsByRecency([session], now.toISOString(), 4);
    expect(groupsWith4am[0]?.key).toBe('yesterday');
    expect(formatConversationTime(session.updatedAt, now, 4)).toBe('昨天');

    const groupsWithMidnight = groupConversationsByRecency([session], now.toISOString(), 0);
    expect(groupsWithMidnight[0]?.key).toBe('today');
  });

  it('LM-158: isWeeklyReflectionDue uses UTC calendar-day difference cleanly', () => {
    // 2026-05-10 is Sunday; lastPromptedDate 7 calendar days earlier (2026-05-03) -> due!
    expect(
      isWeeklyReflectionDue(
        { enabled: true, weekday: 'sunday', lastPromptedDate: '2026-05-03' },
        '2026-05-10',
        [],
      ),
    ).toBe(true);
    // 6 calendar days earlier -> not due!
    expect(
      isWeeklyReflectionDue(
        { enabled: true, weekday: 'sunday', lastPromptedDate: '2026-05-04' },
        '2026-05-10',
        [],
      ),
    ).toBe(false);
  });
});
