// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  buildFtsMatchQuery,
  extractFallbackSearchTerms,
  segmentForFtsIndex,
  tokenizeForSearch,
} from './zhSegmenter';

describe('zhSegmenter', () => {
  it('tokenizeForSearch 对中文、英文小写、数字提取词元并跳过标点空白', () => {
    expect(tokenizeForSearch('')).toEqual([]);
    expect(tokenizeForSearch('   \t\n  ')).toEqual([]);
    expect(tokenizeForSearch('！@#￥%……&*（）—')).toEqual([]);

    const mixed = tokenizeForSearch('React 19 性能优化，第3章！');
    expect(mixed).toContain('react');
    expect(mixed).toContain('19');
    expect(mixed).toContain('性能');
    expect(mixed).toContain('优化');
    expect(mixed).toContain('第');
    expect(mixed).toContain('3');
    expect(mixed).toContain('章');
  });

  it('tokenizeForSearch 对连续 ≥3 汉字保留完整切词并额外生成 2 字滑窗二元组', () => {
    const libraryTokens = tokenizeForSearch('图书馆');
    expect(libraryTokens).toContain('图书');
    expect(libraryTokens).toContain('馆');
    expect(libraryTokens).toContain('书馆');

    const sleepTokens = tokenizeForSearch('睡眠质量');
    expect(sleepTokens).toContain('睡眠');
    expect(sleepTokens).toContain('质量');
    expect(sleepTokens).toContain('眠质');

    const attentionTokens = tokenizeForSearch('注意力');
    expect(attentionTokens).toContain('注意力');
    expect(attentionTokens).toContain('注意');
    expect(attentionTokens).toContain('意力');

    const mathTokens = tokenizeForSearch('高数作业');
    expect(mathTokens).toContain('高数');
    expect(mathTokens).toContain('作业');
  });

  it('segmentForFtsIndex 保留跨句词频并补出连续汉字滑窗词元', () => {
    const segmented = segmentForFtsIndex('睡眠很重要，改善睡眠质量，去图书馆看书');
    const tokens = segmented.split(/\s+/);
    expect(tokens.filter((token) => token === '睡眠').length).toBeGreaterThanOrEqual(2);
    expect(tokens).toContain('眠质');
    expect(tokens).toContain('书馆');
    expect(tokens).toContain('图书');
  });

  it('buildFtsMatchQuery 对空查询和纯标点返回 null，独立大写布尔关键词转字面词', () => {
    expect(buildFtsMatchQuery('')).toBeNull();
    expect(buildFtsMatchQuery('   ')).toBeNull();
    expect(buildFtsMatchQuery('() * : " ^ - ！@#￥%')).toBeNull();
    expect(buildFtsMatchQuery('AND OR NOT NEAR')).toBe('"and" OR "or" OR "not" OR "near"');
    expect(buildFtsMatchQuery('  AND * (OR) -NOT ^NEAR:  ')).toBe('"and" OR "or" OR "not" OR "near"');
  });

  it('buildFtsMatchQuery 支持 1/2/3+ 字与中英混合，并彻底剥离危险 FTS5 符号与操作符（默认 OR 召回 & 显式 AND 交集）', () => {
    expect(buildFtsMatchQuery('水')).toBe('"水"');
    expect(buildFtsMatchQuery('睡眠')).toBe('"睡眠"');
    expect(buildFtsMatchQuery('高数')).toBe('"高数" OR ("高" AND "数")');
    expect(buildFtsMatchQuery('React 性能')).toBe('"react" OR "性能"');
    expect(buildFtsMatchQuery('React 性能', { termOperator: 'AND' })).toBe('"react" AND "性能"');

    const sanitized = buildFtsMatchQuery('高数 (作业) -复习 OR *');
    expect(sanitized).not.toBeNull();
    expect(sanitized).not.toContain('*');
    expect(sanitized).not.toContain('-');
    expect(sanitized).toContain('"作业"');
    expect(sanitized).toContain('"复习"');
    expect(sanitized).toContain('"高数"');

    // 在真实 SQLite FTS5 引擎上验证绝不报 syntax error
    const db = new Database(':memory:');
    db.exec(
      "CREATE VIRTUAL TABLE docs USING fts5(id UNINDEXED, body, tokenize = 'unicode61 remove_diacritics 2')",
    );
    db.prepare('INSERT INTO docs VALUES (?, ?)').run(
      '1',
      segmentForFtsIndex('今晚去图书馆复习高数作业，注意睡眠质量，学习 React 19 性能优化'),
    );
    db.prepare('INSERT INTO docs VALUES (?, ?)').run(
      '2',
      segmentForFtsIndex('只提到一个美术馆和数字'),
    );

    const queries = [
      '高数 (作业) -复习 OR *',
      '高数 (第3章) -OR *',
      '图书馆',
      '睡眠质量',
      'React 性能',
      '高数',
      '注意',
      '"hello":^ -world*',
    ];

    // 默认 termOperator: 'OR'：自然语言整句可按 BM25 召回（'高数 (第3章) -OR *' 仍命中含高数的文档 1）
    for (const raw of queries) {
      const ftsQuery = buildFtsMatchQuery(raw);
      expect(ftsQuery).not.toBeNull();
      const rows = db
        .prepare('SELECT id, bm25(docs) AS score FROM docs WHERE docs MATCH ? ORDER BY score')
        .all(ftsQuery!) as Array<{ id: string; score: number }>;
      expect(Array.isArray(rows)).toBe(true);
      if (raw === '"hello":^ -world*') {
        expect(rows).toEqual([]);
      } else {
        expect(rows[0]?.id).toBe('1');
      }
    }

    // 显式 termOperator: 'AND'：空格分隔多词严格交集（文档 1 不含“第3章”，返回空）
    const strictAndQuery = buildFtsMatchQuery('高数 (第3章) -OR *', { termOperator: 'AND' });
    expect(strictAndQuery).not.toBeNull();
    expect(
      db.prepare('SELECT id FROM docs WHERE docs MATCH ?').all(strictAndQuery!),
    ).toEqual([]);

    // 搜「图书馆」不应被仅有「馆」字的「美术馆」误召回
    const libRows = db
      .prepare('SELECT id FROM docs WHERE docs MATCH ?')
      .all(buildFtsMatchQuery('图书馆')!) as Array<{ id: string }>;
    expect(libRows.map((row) => row.id)).toEqual(['1']);

    db.close();
  });

  it('buildFtsMatchQuery 保留 >24 个核心检索词元并在超长输入下设合理安全上限（OR & AND）', () => {
    const thirtyTwoWords = Array.from({ length: 32 }, (_, index) => `word${index}`).join(' ');
    const mediumOrQuery = buildFtsMatchQuery(thirtyTwoWords);
    expect(mediumOrQuery).not.toBeNull();
    const mediumOrParts = mediumOrQuery!.split(' OR ');
    expect(mediumOrParts).toHaveLength(32);
    expect(mediumOrParts).toContain('"word31"');

    const mediumAndQuery = buildFtsMatchQuery(thirtyTwoWords, { termOperator: 'AND' });
    expect(mediumAndQuery).not.toBeNull();
    const mediumAndParts = mediumAndQuery!.split(' AND ');
    expect(mediumAndParts).toHaveLength(32);
    expect(mediumAndParts).toContain('"word31"');

    const repeated = Array.from({ length: 80 }, (_, index) => `word${index}`).join(' ');
    const orQuery = buildFtsMatchQuery(repeated);
    expect(orQuery).not.toBeNull();
    expect(orQuery!.split(' OR ').length).toBeLessThanOrEqual(64);

    const andQuery = buildFtsMatchQuery(repeated, { termOperator: 'AND' });
    expect(andQuery).not.toBeNull();
    expect(andQuery!.split(' AND ').length).toBeLessThanOrEqual(64);
  });

  it('extractFallbackSearchTerms 提取干净的短词元用于 LIKE 降级', () => {
    expect(extractFallbackSearchTerms('高数 (第3章) -OR *')).toContain('高数');
    expect(extractFallbackSearchTerms('高数')).toEqual(['高数']);
    expect(extractFallbackSearchTerms('图书馆')).not.toContain('馆');
    expect(extractFallbackSearchTerms('水')).toEqual(['水']);
    expect(extractFallbackSearchTerms('AND OR NOT *')).toEqual(['and', 'or', 'not']);
  });

  it('AUD-087: avoids double TF on 3+ char Hanzi bigrams, handles CJK Ext-B surrogate pairs, and preserves AND inside mixed chunks', () => {
    // 1. '图书馆' must emit each bigram ('图书', '书馆') exactly once in segmentForFtsIndex (no double TF)
    const libTokens = segmentForFtsIndex('图书馆').split(/\s+/);
    expect(libTokens.filter((t) => t === '图书')).toHaveLength(1);
    expect(libTokens.filter((t) => t === '书馆')).toHaveLength(1);

    // 2. CJK Extension B surrogate pair ('𠮷野家', '𠮷' is U+20BB7) must never be split into broken lone surrogates
    const extBTokens = tokenizeForSearch('𠮷野家');
    expect(extBTokens).toContain('𠮷野');
    expect(extBTokens).toContain('野家');
    for (const token of extBTokens) {
      expect(token).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
    const extBSegmented = segmentForFtsIndex('𠮷野家');
    expect(extBSegmented).toContain('𠮷野');
    expect(extBSegmented).toContain('野家');
    const extBFtsQuery = buildFtsMatchQuery('𠮷野家');
    expect(extBFtsQuery).not.toBeNull();
    expect(extBFtsQuery).toContain('"𠮷野"');
    expect(extBFtsQuery).toContain('"野家"');

    // 3. Mixed chunk '学习AND复习' and standalone 'AND' both preserve quoted "and" instead of dropping it
    const mixedQuery = buildFtsMatchQuery('学习AND复习');
    expect(mixedQuery).toContain('"and"');
    expect(mixedQuery).toContain('"学习"');
    expect(mixedQuery).toContain('"复习"');
    expect(extractFallbackSearchTerms('学习AND复习')).toContain('and');
    expect(buildFtsMatchQuery('学习 AND 复习')).toBe('"学习" OR "and" OR "复习"');
    expect(buildFtsMatchQuery('学习 AND 复习', { termOperator: 'AND' })).toBe('"学习" AND "and" AND "复习"');
  });

  it('AI-099: preserves tail keywords in long Chinese queries and joins multi-word Hanzi segments with AND when termOperator=AND', () => {
    const longSentence = '今天早上我在图书馆一直学习了很多基础内容最后突然决定晚上去操场跑步锻炼身体';
    const longQuery = buildFtsMatchQuery(longSentence);
    expect(longQuery).not.toBeNull();
    expect(longQuery).toContain('"操场"');
    expect(longQuery).toContain('"跑步"');
    expect(longQuery).toContain('"身体"');

    const andCompound = buildFtsMatchQuery('睡眠质量', { termOperator: 'AND' });
    expect(andCompound).toBe('"睡眠" AND "质量"');
  });

  it('extracts word-like segment and preserves astral surrogate pairs when falling back on >128-char non-Hanzi tokens', () => {
    const punctuatedOversized = `${'.'.repeat(130)}${'a'.repeat(130)}`;
    expect(buildFtsMatchQuery(punctuatedOversized)).toBe(`"${'a'.repeat(128)}"`);

    // 127 ASCII chars + astral mathematical bold '𝐚' (U+1D41A, 2 UTF-16 code units) + 'b' -> length 130 > 128
    const astralOversized = `${'a'.repeat(127)}\u{1D41A}b`;
    const astralQuery = buildFtsMatchQuery(astralOversized);
    expect(astralQuery).toBe(`"${'a'.repeat(127)}\u{1D41A}"`);
    expect(astralQuery).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });
});
