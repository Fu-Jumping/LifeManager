// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  LEAKED_INTERNAL_MARKUP_MATRIX,
  SAFE_NORMAL_TEXT_SAMPLES,
} from './eval/internalMarkupFixtures';
import { freezeToolDefinitions } from './toolSchemaFreeze';
import {
  buildXmlReactToolInstructions,
  containsInternalToolOrThinkingMarkup,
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

  it('parses double-pipe DeepSeek DSML calls, tool_calls, attribute variants, and strips stray tags (ISS-056)', () => {
    const doublePipeSample = [
      '<｜｜DSML｜｜ calls>',
      '<｜｜DSML｜｜ invoke name="context.get_daily_snapshot">',
      '<｜｜DSML｜｜ parameter name="date" string="true">2026-12-21</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '<｜｜DSML｜｜ invoke name="records.query">',
      '<｜｜DSML｜｜ parameter name="collection" string="true">sleepRecords</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="dateRange" string="false">{"start": "2026-12-14", "end": "2026-12-21"}</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="limit" string="false">14</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="sortBy" string="true">date</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="sortOrder" string="true">desc</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '<｜｜DSML｜｜ invoke name="journal.read_range">',
      '<｜｜DSML｜｜ parameter name="startDate" string="true">2026-12-14</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="endDate" string="true">2026-12-21</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="limit" string="false">10</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="mode" string="true">summary_list</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="sortOrder" string="true">desc</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '<｜｜DSML｜｜ invoke name="records.query">',
      '<｜｜DSML｜｜ parameter name="collection" string="true">focusLogs</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="dateRange" string="false">{"start": "2026-12-14", "end": "2026-12-21"}</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="limit" string="false">30</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="sortBy" string="true">date</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="sortOrder" string="true">desc</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '</｜｜DSML｜｜ calls>',
    ].join('\n');

    const parsed = parseXmlToolCalls(doublePipeSample);
    expect(parsed.visibleText).toBe('');
    expect(parsed.toolCalls).toHaveLength(4);
    expect(parsed.toolCalls[0]).toEqual({
      id: 'dsml_call_1',
      name: 'context.get_daily_snapshot',
      argumentsRaw: '{"date":"2026-12-21"}',
      argumentsParsed: { date: '2026-12-21' },
    });
    expect(parsed.toolCalls[1]).toEqual({
      id: 'dsml_call_2',
      name: 'records.query',
      argumentsRaw: '{"collection":"sleepRecords","dateRange":{"start":"2026-12-14","end":"2026-12-21"},"limit":14,"sortBy":"date","sortOrder":"desc"}',
      argumentsParsed: {
        collection: 'sleepRecords',
        dateRange: { start: '2026-12-14', end: '2026-12-21' },
        limit: 14,
        sortBy: 'date',
        sortOrder: 'desc',
      },
    });
    expect(parsed.toolCalls[2]).toEqual({
      id: 'dsml_call_3',
      name: 'journal.read_range',
      argumentsRaw: '{"startDate":"2026-12-14","endDate":"2026-12-21","limit":10,"mode":"summary_list","sortOrder":"desc"}',
      argumentsParsed: {
        startDate: '2026-12-14',
        endDate: '2026-12-21',
        limit: 10,
        mode: 'summary_list',
        sortOrder: 'desc',
      },
    });
    expect(parsed.toolCalls[3]?.name).toBe('records.query');
    expect(parsed.toolCalls[3]?.argumentsParsed).toMatchObject({ collection: 'focusLogs', limit: 30 });

    const variantSample = [
      '先看看记录。',
      '<||DSML|| tool_calls>',
      "<||DSML|| invoke name='records.query'>",
      "<||DSML|| parameter string='false' name='limit'>5</||DSML|| parameter>",
      "<||DSML|| parameter name='collection' string='true'>tasks</||DSML|| parameter>",
      '</||DSML|| invoke>',
      '</||DSML|| tool_calls>',
      '马上回来。',
    ].join('\n');
    const parsedVariant = parseXmlToolCalls(variantSample);
    expect(parsedVariant.visibleText).toBe('先看看记录。\n\n马上回来。');
    expect(parsedVariant.toolCalls).toEqual([
      {
        id: 'dsml_call_1',
        name: 'records.query',
        argumentsRaw: '{"limit":5,"collection":"tasks"}',
        argumentsParsed: { limit: 5, collection: 'tasks' },
      },
    ]);

    const orphanCloseSample = '前缀<｜｜DSML｜｜ invoke name="context.get_daily_snapshot"><｜｜DSML｜｜ parameter name="date" string="true">2026-12-21</｜｜DSML｜｜ parameter></｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>后缀';
    const parsedOrphan = parseXmlToolCalls(orphanCloseSample);
    expect(parsedOrphan.toolCalls).toHaveLength(1);
    expect(parsedOrphan.visibleText).toBe('前缀后缀');

    expect(stripInternalToolMarkup('保留前缀\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="a">')).toBe('保留前缀');
    expect(stripInternalToolMarkup('保留前后</｜｜DSML｜｜ calls>正文')).toBe('保留前后正文');

    expect(containsInternalToolOrThinkingMarkup(doublePipeSample)).toBe(true);
    expect(containsInternalToolOrThinkingMarkup('<||DSML|| tool_calls>')).toBe(true);
    expect(containsInternalToolOrThinkingMarkup('</｜｜DSML｜｜ calls>')).toBe(true);
    expect(containsInternalToolOrThinkingMarkup('<|tool_calls_section_begin|>')).toBe(true);
    expect(containsInternalToolOrThinkingMarkup('思考完</think>正文')).toBe(true);
    expect(containsInternalToolOrThinkingMarkup('普通回答 a < b 且 <说明> 正常')).toBe(false);
  });

  it('stream-filters double-pipe DSML and tool_calls split char-by-char without leaking or breaking normal angle brackets (ISS-056)', () => {
    const samples = [
      '前文<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="records.query"><｜｜DSML｜｜ parameter name="limit" string="false">14</｜｜DSML｜｜ parameter></｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>后文',
      '前文<||DSML|| tool_calls><||DSML|| invoke name="a"></||DSML|| invoke></||DSML|| tool_calls>后文',
      '前文<｜｜DSML｜｜ invoke name="a"></｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>后文',
    ];

    for (const full of samples) {
      for (const step of [1, 2, 3]) {
        const emitted: string[] = [];
        const filter = createXmlToolTagStreamFilter((chunk) => emitted.push(chunk));
        for (let i = 0; i < full.length; i += step) {
          filter.push(full.slice(i, i + step));
        }
        filter.flush();
        const joined = emitted.join('');
        expect(joined).toBe('前文后文');
        expect(joined).not.toContain('DSML');
        expect(joined).not.toContain('invoke');
      }
    }

    const normalEmitted: string[] = [];
    const normalFilter = createXmlToolTagStreamFilter((chunk) => normalEmitted.push(chunk));
    const normalText = '条件 x < y 且 <｜｜普通标签> 照常显示';
    for (let i = 0; i < normalText.length; i += 1) {
      normalFilter.push(normalText[i]!);
    }
    normalFilter.flush();
    expect(normalEmitted.join('')).toBe(normalText);
  });

  it('passes the shared cross-vendor abnormal markup matrix and preserves safe normal samples', () => {
    for (const sample of LEAKED_INTERNAL_MARKUP_MATRIX) {
      expect(containsInternalToolOrThinkingMarkup(sample.rawText), sample.id).toBe(true);
      const parsed = parseXmlToolCalls(sample.rawText);
      expect(parsed.toolCalls.map((c) => c.name), sample.id).toEqual(sample.expectedToolNames);
      expect(parsed.visibleText, sample.id).toBe(sample.expectedVisibleText);
      expect(containsInternalToolOrThinkingMarkup(parsed.visibleText), sample.id).toBe(false);
      expect(containsInternalToolOrThinkingMarkup(stripInternalToolMarkup(sample.rawText)), sample.id).toBe(false);

      if (sample.checkStreamFilter) {
        const emitted: string[] = [];
        const filter = createXmlToolTagStreamFilter((chunk) => emitted.push(chunk));
        for (let i = 0; i < sample.rawText.length; i += 2) {
          filter.push(sample.rawText.slice(i, i + 2));
        }
        filter.flush();
        const streamed = emitted.join('');
        expect(containsInternalToolOrThinkingMarkup(streamed), `${sample.id} stream`).toBe(false);
        expect(streamed.replace(/\n{3,}/g, '\n\n').trim(), `${sample.id} stream visible`).toBe(sample.expectedVisibleText);
      }
    }

    for (const safe of SAFE_NORMAL_TEXT_SAMPLES) {
      if (safe.expectUnchangedByStrip) {
        expect(stripInternalToolMarkup(safe.text), safe.id).toBe(safe.text);
      }
      const emitted: string[] = [];
      const filter = createXmlToolTagStreamFilter((chunk) => emitted.push(chunk));
      for (let i = 0; i < safe.text.length; i += 1) {
        filter.push(safe.text[i]!);
      }
      filter.flush();
      expect(emitted.join(''), `${safe.id} stream`).toBe(safe.text);
    }
  });

  it('unwraps nested { name, arguments } parameters inside DSML invoke blocks (ISS-058)', () => {
    const nestedDsml = [
      '<｜｜DSML｜｜ calls>',
      '<｜｜DSML｜｜ invoke name="chat.search_history">',
      '<｜｜DSML｜｜ parameter name="name" string="true">chat.search_history</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="arguments" string="false">{"query":"考试","limit":20}</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '</｜｜DSML｜｜ calls>',
    ].join('\n');

    const parsed = parseXmlToolCalls(nestedDsml);
    expect(parsed.visibleText).toBe('');
    expect(parsed.toolCalls).toEqual([
      {
        id: 'dsml_call_1',
        name: 'chat.search_history',
        argumentsRaw: '{"query":"考试","limit":20}',
        argumentsParsed: { query: '考试', limit: 20 },
      },
    ]);
  });

  it('unwraps raw JSON inside <invoke name="tool_call"> and ignores empty placeholder invoke shells after extracting nested <tool_call> (ISS-059)', () => {
    const rawJsonInsideInvoke = [
      '<｜｜DSML｜｜ calls>',
      '<｜｜DSML｜｜ invoke name="tool_call">',
      '{"name":"records.query","arguments":{"collection":"tasks","limit":30}}',
      '</｜｜DSML｜｜ invoke>',
      '</｜｜DSML｜｜ calls>',
    ].join('\n');

    const parsedRaw = parseXmlToolCalls(rawJsonInsideInvoke);
    expect(parsedRaw.visibleText).toBe('');
    expect(parsedRaw.toolCalls).toEqual([
      {
        id: 'dsml_call_1',
        name: 'records.query',
        argumentsRaw: '{"collection":"tasks","limit":30}',
        argumentsParsed: { collection: 'tasks', limit: 30 },
      },
    ]);

    const nestedToolCallInsideInvoke = [
      '<｜｜DSML｜｜ calls>',
      '<｜｜DSML｜｜ invoke name="tool_call">',
      '<tool_call>{"name":"records.query","arguments":{"collection":"tasks"}}</tool_call>',
      '</｜｜DSML｜｜ invoke>',
      '<｜｜DSML｜｜ invoke name="tool_call">',
      '<tool_call>{"name":"planning.get_energy_budget","arguments":{"startDate":"2026-12-21"}}</tool_call>',
      '</｜｜DSML｜｜ invoke>',
      '</｜｜DSML｜｜ calls>',
    ].join('\n');

    const parsedNested = parseXmlToolCalls(nestedToolCallInsideInvoke);
    expect(parsedNested.visibleText).toBe('');
    expect(parsedNested.toolCalls).toEqual([
      {
        id: 'xml_call_1',
        name: 'records.query',
        argumentsRaw: '{"collection":"tasks"}',
        argumentsParsed: { collection: 'tasks' },
      },
      {
        id: 'xml_call_2',
        name: 'planning.get_energy_budget',
        argumentsRaw: '{"startDate":"2026-12-21"}',
        argumentsParsed: { startDate: '2026-12-21' },
      },
    ]);
  });
});
