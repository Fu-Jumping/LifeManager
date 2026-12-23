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
});
