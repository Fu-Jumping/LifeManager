// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  extractBalancedJsonAt,
  extractFirstBalancedJsonArray,
  extractFirstBalancedJsonObject,
  extractJsonCandidates,
  parseJsonLenient,
  parseJsonObjectLenient,
  stripOuterMarkdownFence,
} from './jsonRecovery';

describe('jsonRecovery', () => {
  it('strips outer markdown fences for json, jsonc, and xml blocks', () => {
    expect(stripOuterMarkdownFence('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripOuterMarkdownFence('```jsonc\n[1, 2]\n```')).toBe('[1, 2]');
    expect(stripOuterMarkdownFence('```xml\n{"name":"ping"}\n```')).toBe('{"name":"ping"}');
    expect(stripOuterMarkdownFence('  {"raw": true}  ')).toBe('{"raw": true}');
  });

  it('extracts balanced JSON objects and arrays while ignoring braces/brackets inside strings', () => {
    const text = 'prefix {"msg": "brace } and ] and \\"quote\\"", "arr": [1, {"k": [2, 3]}]} suffix';
    const start = text.indexOf('{');
    const slice = extractBalancedJsonAt(text, start);
    expect(slice).not.toBeNull();
    expect(slice?.startIndex).toBe(start);
    expect(text.slice(slice!.startIndex, slice!.endIndex + 1)).toBe(slice?.candidate);
    expect(JSON.parse(slice!.candidate)).toEqual({
      msg: 'brace } and ] and "quote"',
      arr: [1, { k: [2, 3] }],
    });

    const arrText = 'items: [{"id": 1, "tag": "[ok]"}, {"id": 2}] trailing';
    const arrSlice = extractFirstBalancedJsonArray(arrText);
    expect(arrSlice).not.toBeNull();
    expect(JSON.parse(arrSlice!.candidate)).toEqual([
      { id: 1, tag: '[ok]' },
      { id: 2 },
    ]);
  });

  it('rejects mismatched brackets and unclosed structures cleanly', () => {
    expect(extractBalancedJsonAt('{"a": [1, 2}', 0)).toBeNull();
    expect(extractBalancedJsonAt('{"unclosed": true', 0)).toBeNull();
    expect(extractBalancedJsonAt('plain text', 0)).toBeNull();
  });

  it('recovers first valid JSON object from doubled payloads and skips leading stray braces', () => {
    const doubled = '{"title":"写测试"}{"title":"写测试"}';
    const first = extractFirstBalancedJsonObject(doubled);
    expect(first?.candidate).toBe('{"title":"写测试"}');
    expect(parseJsonObjectLenient(doubled)).toEqual({ title: '写测试' });

    const withStrayBrace = '说明 { 占位符未闭合，真实数据如下：{"date":"2026-12-23"}';
    expect(parseJsonObjectLenient(withStrayBrace)).toEqual({ date: '2026-12-23' });

    const withPlaceholderObj = '格式如 {placeholder}，最终输出 {"ok": true}';
    expect(parseJsonObjectLenient(withPlaceholderObj)).toEqual({ ok: true });
  });

  it('prioritizes json fences over generic fences and scans balanced objects/arrays', () => {
    const raw = [
      '先看占位 {not-json}',
      '```text',
      '{"from":"other"}',
      '```',
      '```json',
      '{"from":"preferred"}',
      '```',
      '补充列表 [1, 2, 3]',
    ].join('\n');

    const candidates = extractJsonCandidates(raw);
    expect(candidates[0]).toBe('{"from":"preferred"}');
    expect(candidates).toContain('{"from":"other"}');
    expect(candidates).toContain('[1, 2, 3]');
    expect(parseJsonLenient(raw)).toEqual({ from: 'preferred' });
  });

  it('recovers top-level arrays wrapped in prose and throws on empty or invalid input', () => {
    expect(parseJsonLenient('结果如下：[{"name":"a"},{"name":"b"}]，以上。')).toEqual([
      { name: 'a' },
      { name: 'b' },
    ]);

    expect(() => parseJsonLenient('   ')).toThrow('Empty JSON content');
    expect(() => parseJsonObjectLenient('   ')).toThrow('Empty JSON object');
    expect(() => parseJsonLenient('完全没有 JSON 内容')).toThrow();
    expect(() => parseJsonObjectLenient('{bad json')).toThrow();
  });

  it('AIBE-3: finishes in linear O(N) time (<250ms) on 100k+ unclosed braces/brackets', () => {
    const unclosedBraces = '{'.repeat(100_000);
    const unclosedBrackets = '['.repeat(100_000);
    const deepTruncated = '{"a":'.repeat(40_000);

    // Warm up JIT once before measuring so parallel-suite CPU contention does not cause false flakes.
    extractFirstBalancedJsonObject('{{{{');

    const singleStart = performance.now();
    expect(extractFirstBalancedJsonObject(unclosedBraces)).toBeNull();
    expect(performance.now() - singleStart).toBeLessThan(250);

    const candStart = performance.now();
    expect(extractJsonCandidates(unclosedBraces)).toEqual([]);
    expect(performance.now() - candStart).toBeLessThan(250);

    const lenientStart = performance.now();
    expect(() => parseJsonObjectLenient(unclosedBraces)).toThrow();
    expect(performance.now() - lenientStart).toBeLessThan(250);

    expect(extractFirstBalancedJsonArray(unclosedBrackets)).toBeNull();
    expect(extractJsonCandidates(deepTruncated)).toEqual([]);
    expect(() => parseJsonObjectLenient(deepTruncated)).toThrow();
    expect(() => parseJsonLenient(unclosedBrackets)).toThrow();
  });

  it('AIBE-3: never steals nested inner sub-objects from truncated outer JSON objects', () => {
    const truncatedSimple = '{"title":"x","nested":{"a":1}';
    const truncatedOverlap = '{"title":"外层","sub":{"title":"内层"},"extra":"cut';
    const truncatedWithProse = '调用参数如下：{"title":"外层","sub":{"title":"内层"},"extra":"cut';
    const truncatedMismatched = '{"a": [1, 2}, {"b": 3}';

    expect(extractFirstBalancedJsonObject(truncatedSimple)).toBeNull();
    expect(extractFirstBalancedJsonObject(truncatedOverlap)).toBeNull();
    expect(extractFirstBalancedJsonObject(truncatedWithProse)).toBeNull();
    expect(extractJsonCandidates(truncatedSimple)).toEqual([]);
    expect(extractJsonCandidates(truncatedOverlap)).toEqual([]);

    expect(() => parseJsonObjectLenient(truncatedSimple)).toThrow();
    expect(() => parseJsonObjectLenient(truncatedOverlap)).toThrow();
    expect(() => parseJsonObjectLenient(truncatedWithProse)).toThrow();
    expect(() => parseJsonObjectLenient(truncatedMismatched)).toThrow();
    expect(() => parseJsonLenient('{"observations":[{"dimension":"sleep"}],"extra":"cut')).toThrow();

    // Valid doubled outer payload with nested object still recovers the complete outer object
    const doubledNested = '{"title":"外层","sub":{"title":"内层"}}{"title":"外层","sub":{"title":"内层"}}';
    expect(parseJsonObjectLenient(doubledNested)).toEqual({
      title: '外层',
      sub: { title: '内层' },
    });
  });

  it('AI-065: does not steal first object from prose-prefixed truncated JSON array and recovers JSON after stray quote inside placeholder brace', () => {
    const truncatedArrayWithProse = '结果如下：[{"name":"a","x":1}, {"name":"b"';
    expect(extractFirstBalancedJsonObject(truncatedArrayWithProse)).toBeNull();
    expect(() => parseJsonLenient(truncatedArrayWithProse)).toThrow();
    expect(() => parseJsonObjectLenient(truncatedArrayWithProse)).toThrow();

    const quoteMisaligned = '说明：占位符 {例如 "未闭合示例}，真正结果：{"ok": true}';
    expect(parseJsonObjectLenient(quoteMisaligned)).toEqual({ ok: true });
    expect(parseJsonLenient(quoteMisaligned)).toEqual({ ok: true });
  });

  it('LM-102: scans unclosed markdown fences in O(N) time and caps candidates at maxCandidates', () => {
    const manyUnclosed = '```json\n'.repeat(20_000);
    const start = performance.now();
    expect(extractJsonCandidates(manyUnclosed, 8)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(250);

    const manyClosed = Array.from({ length: 20 }, (_, i) => `\`\`\`json\n{"i":${i}}\n\`\`\``).join('\n');
    const capped = extractJsonCandidates(manyClosed, 5);
    expect(capped).toHaveLength(5);
  });

  it('LLM-22: preserves outer JSON containing embedded triple backticks inside string values', () => {
    const raw = '```json\n{"title":"示例","content":"请参考：\\n```ts\\nconst x = 1;\\n```"}\n```';
    expect(stripOuterMarkdownFence(raw)).toBe(
      '{"title":"示例","content":"请参考：\\n```ts\\nconst x = 1;\\n```"}',
    );
    expect(parseJsonLenient(raw)).toEqual({
      title: '示例',
      content: '请参考：\n```ts\nconst x = 1;\n```',
    });
    expect(parseJsonObjectLenient(raw)).toEqual({
      title: '示例',
      content: '请参考：\n```ts\nconst x = 1;\n```',
    });
  });

  it('recovers outer JSON behind stray prose { with >24 inner spans, avoids O(N^2) stack scans, and handles prose "[" and escaped quotes after placeholder quotes', () => {
    const deepPayload = `说明 { 占位符未闭合，真实数据如下：${JSON.stringify({
      tasks: Array.from({ length: 12 }, (_, idx) => ({ id: idx, tags: [] })),
    })}`;
    const recoveredObj = parseJsonObjectLenient(deepPayload) as { tasks: Array<{ id: number }> };
    expect(recoveredObj.tasks).toHaveLength(12);
    const recoveredAny = parseJsonLenient(deepPayload) as { tasks: Array<{ id: number }> };
    expect(recoveredAny.tasks).toHaveLength(12);

    const dosStart = performance.now();
    expect(() =>
      parseJsonObjectLenient(`x${'{'.repeat(20_000)}{"a":${'""'.repeat(15_000)}`),
    ).toThrow();
    expect(performance.now() - dosStart).toBeLessThan(250);

    expect(parseJsonLenient('说明：不要输出 "[" 符号，结果：{"ok": true}')).toEqual({ ok: true });
    expect(
      parseJsonObjectLenient('说明：{例如 "未闭合}，真实输出：{"msg": "say \\"hi\\""}'),
    ).toEqual({ msg: 'say "hi"' });

    // Round 2 re-audit: valid JSON immediately preceded by ASCII quote must not be skipped
    expect(parseJsonObjectLenient('输出："{"ok":true}"')).toEqual({ ok: true });
    expect(parseJsonObjectLenient('请参考"{"title":"复盘"}"')).toEqual({ title: '复盘' });
    expect(parseJsonLenient('json="["a","b"]"')).toEqual(['a', 'b']);
  });
});
