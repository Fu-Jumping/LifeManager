// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { freezeToolDefinitions } from './toolSchemaFreeze';
import {
  buildXmlReactToolInstructions,
  createXmlToolTagStreamFilter,
  formatXmlToolResultMessage,
  parseXmlToolCalls,
  stripInternalToolMarkup,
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

  it('parses DeepSeek DSML tool calls and strips unclosed DSML fragments from visible text (ISS-024)', () => {
    const dsmlSample = [
      '我先查一下你的设置。',
      '<｜DSML｜ calls>',
      '<｜DSML｜ invoke name="skills.load">',
      '<｜DSML｜ parameter name="name" string="true">memory-and-profile-steward</｜DSML｜ parameter>',
      '</｜DSML｜ invoke>',
      '<｜DSML｜ invoke name="water.setAmount">',
      '<｜DSML｜ parameter name="amount" string="false">350</｜DSML｜ parameter>',
      '</｜DSML｜ invoke>',
      '</｜DSML｜ calls>',
      '马上帮你核对。',
    ].join('\n');

    const parsed = parseXmlToolCalls(dsmlSample);
    expect(parsed.visibleText).toBe('我先查一下你的设置。\n\n马上帮你核对。');
    expect(parsed.toolCalls).toEqual([
      {
        id: 'dsml_call_1',
        name: 'skills.load',
        argumentsRaw: '{"name":"memory-and-profile-steward"}',
        argumentsParsed: { name: 'memory-and-profile-steward' },
      },
      {
        id: 'dsml_call_2',
        name: 'water.setAmount',
        argumentsRaw: '{"amount":350}',
        argumentsParsed: { amount: 350 },
      },
    ]);

    expect(stripInternalToolMarkup('前缀\n<｜DSML｜ calls>\n<｜DSML｜ invoke name="a">')).toBe('前缀');
  });

  it('filters DSML blocks split across arbitrary SSE chunks without leaking markup (ISS-024)', () => {
    const emitted: string[] = [];
    const filter = createXmlToolTagStreamFilter((chunk) => emitted.push(chunk));

    const full = '先查看一下。\n<｜DSML｜ calls>\n<｜DSML｜ invoke name="records.query"><｜DSML｜ parameter name="collection" string="true">courses</｜DSML｜ parameter></｜DSML｜ invoke>\n</｜DSML｜ calls>\n查完了。';
    for (let i = 0; i < full.length; i += 3) {
      filter.push(full.slice(i, i + 3));
    }
    filter.flush();

    const joined = emitted.join('');
    expect(joined).toBe('先查看一下。\n\n查完了。');
    expect(joined).not.toContain('DSML');
    expect(joined).not.toContain('records.query');
  });

  it('strips paired <think> and unclosed </think> leaks outside code fences while preserving tables (ISS-050)', () => {
    expect(stripInternalToolMarkup('<think>先思考一下用户需求</think>\n你好，这是正文。')).toBe('你好，这是正文。');

    const orphanWithTable = [
      '极简回答即可。用户要求"极简"，所以不要长篇。</think>| 项目 | 值 |',
      '| --- | --- |',
      '| 起床 | 07:00 |',
    ].join('\n');
    expect(stripInternalToolMarkup(orphanWithTable)).toBe(
      ['| 项目 | 值 |', '| --- | --- |', '| 起床 | 07:00 |'].join('\n'),
    );

    const fencedCodeExample = [
      '示例代码如下：',
      '```xml',
      '</think>',
      '```',
    ].join('\n');
    expect(stripInternalToolMarkup(fencedCodeExample)).toBe(fencedCodeExample);
  });

  it('parses, strips, and stream-filters Kimi tool_calls_section_begin markup across chunks (ISS-054)', () => {
    const rawKimi = [
      '我来查一下。',
      '<|tool_calls_section_begin|>',
      '<|tool_call_begin|>functions.skills.load:3<|tool_call_argument_begin|>{"name":"quick-capture-organizer"}<|tool_call_end|>',
      '<|tool_call_begin|>functions.records__query:4<|tool_call_argument_begin|>{"domain":"tasks"}<|tool_call_end|>',
      '<|tool_calls_section_end|>',
      '请稍等。',
    ].join('');

    const parsed = parseXmlToolCalls(rawKimi);
    expect(parsed.visibleText).toBe('我来查一下。请稍等。');
    expect(parsed.toolCalls).toEqual([
      {
        id: 'kimi_call_1',
        name: 'skills.load',
        argumentsRaw: '{"name":"quick-capture-organizer"}',
        argumentsParsed: { name: 'quick-capture-organizer' },
      },
      {
        id: 'kimi_call_2',
        name: 'records__query',
        argumentsRaw: '{"domain":"tasks"}',
        argumentsParsed: { domain: 'tasks' },
      },
    ]);

    expect(stripInternalToolMarkup('前文<|tool_calls_section_begin|><|tool_call_begin|>functions.notes.read:0')).toBe('前文');

    const visible: string[] = [];
    const filter = createXmlToolTagStreamFilter((chunk) => visible.push(chunk));
    const chunks = [
      '开始查询。<|too',
      'l_calls_section_begin|><|tool_call_begin|>functions.records__query:0',
      '<|tool_call_argument_begin|>{"domain":"tasks"}<|tool_call_end|><|tool_call',
      's_section_end|>查询完毕。',
    ];
    for (const c of chunks) {
      filter.push(c);
    }
    filter.flush();
    expect(visible.join('')).toBe('开始查询。查询完毕。');
  });
});
