// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { freezeToolDefinitions } from './toolSchemaFreeze';
import {
  buildXmlReactToolInstructions,
  createXmlToolTagStreamFilter,
  formatXmlToolResultMessage,
  parseXmlToolCalls,
} from './xmlReactFallback';

describe('xmlReactFallback', () => {
  it('builds concise XML ReAct instructions for frozen tools and returns empty for no tools', () => {
    expect(buildXmlReactToolInstructions([])).toBe('');

    const frozen = freezeToolDefinitions([
      {
        name: 'get_tasks',
        description: 'List tasks by date',
        parameters: {
          type: 'object',
          properties: { date: { type: 'string' } },
          required: ['date'],
        },
      },
    ]);

    const instructions = buildXmlReactToolInstructions(frozen.tools);
    expect(instructions).toContain('<tool_call>{"name":"tool_name","arguments":{...}}</tool_call>');
    expect(instructions).toContain('get_tasks: List tasks by date');
    expect(instructions).toContain('"required":["date"]');
  });

  it('parses single, multiple, fenced, and malformed tool_call blocks without throwing', () => {
    const responseText = [
      '我先帮你查一下。',
      '```xml',
      '<tool_call>',
      '```json',
      '{"name": "get_tasks", "arguments": {"date": "2026-12-10"}} trailing noise',
      '```',
      '</tool_call>',
      '```',
      '<tool_call>{"name":"ping"}</tool_call>',
      '<tool_call>{bad json</tool_call>',
      '稍后给你汇总。',
    ].join('\n');

    const parsed = parseXmlToolCalls(responseText);

    expect(parsed.visibleText).toBe('我先帮你查一下。\n\n稍后给你汇总。');
    expect(parsed.toolCalls).toHaveLength(3);

    expect(parsed.toolCalls[0]).toEqual({
      id: 'xml_call_1',
      name: 'get_tasks',
      argumentsRaw: '{"date":"2026-12-10"}',
      argumentsParsed: { date: '2026-12-10' },
    });

    expect(parsed.toolCalls[1]).toEqual({
      id: 'xml_call_2',
      name: 'ping',
      argumentsRaw: '{}',
      argumentsParsed: {},
    });

    expect(parsed.toolCalls[2].id).toBe('xml_call_3');
    expect(parsed.toolCalls[2].parseError).toBeTruthy();
  });

  it('parses stringified arguments inside XML tool_call and catches array arguments', () => {
    const parsed = parseXmlToolCalls(
      '<tool_call>{"name":"search","arguments":"{\\"q\\":\\"sleep\\"}"}</tool_call>'
      + '<tool_call>{"name":"bad","arguments":[1,2]}</tool_call>',
    );

    expect(parsed.toolCalls[0]).toEqual({
      id: 'xml_call_1',
      name: 'search',
      argumentsRaw: '{"q":"sleep"}',
      argumentsParsed: { q: 'sleep' },
    });
    expect(parsed.toolCalls[1].parseError).toContain('JSON object');
  });

  it('filters <tool_call> blocks split across arbitrary SSE chunks', () => {
    const emitted: string[] = [];
    const filter = createXmlToolTagStreamFilter((chunk) => emitted.push(chunk));

    const full = '先查看<tool_call>{"name":"get_tasks","arguments":{"date":"2026-12-10"}}</tool_call>再回复';
    // Feed 1-2 chars at a time to slice right through <tool_call> and </tool_call>.
    for (let i = 0; i < full.length; i += 2) {
      filter.push(full.slice(i, i + 2));
    }
    filter.flush();

    expect(emitted.join('')).toBe('先查看再回复');
    expect(emitted.some((chunk) => chunk.includes('<tool_call') || chunk.includes('get_tasks'))).toBe(false);
  });

  it('releases false-alarm partial tags and keeps normal angle brackets intact', () => {
    const emitted: string[] = [];
    const filter = createXmlToolTagStreamFilter((chunk) => emitted.push(chunk));

    filter.push('a < b 且 <tool');
    filter.push('_other>正常内容<to');
    filter.flush();

    expect(emitted.join('')).toBe('a < b 且 <tool_other>正常内容<to');
  });

  it('formats <tool_result> wrapper cleanly', () => {
    expect(formatXmlToolResultMessage('get_tasks', '{"count":2}')).toBe(
      '<tool_result name="get_tasks">{"count":2}</tool_result>',
    );
  });
});
