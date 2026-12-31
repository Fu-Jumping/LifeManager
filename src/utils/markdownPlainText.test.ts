import { describe, expect, it } from 'vitest';
import { countMarkdownVisibleChars, stripMarkdownToPlainText } from './markdownPlainText';

describe('markdownPlainText', () => {
  it('DC-16#7: strips markdown images with parentheses in filenames cleanly without leaking trailing .png)', () => {
    const md = '今天拍了 ![夕阳](C:/photos (2026)/sunset (1).png) 和 ![](photo (2).jpg "假期 (1)") 很开心';
    const plain = stripMarkdownToPlainText(md);

    expect(plain).toBe('今天拍了 [图片：夕阳] 和 [图片] 很开心');
    expect(plain).not.toContain('.png');
    expect(plain).not.toContain('.jpg');
    expect(plain).not.toContain(')');

    // Visible char count excludes image placeholders and whitespace: 今天拍了(4) + 和(1) + 很开心(3) = 8
    expect(countMarkdownVisibleChars(md)).toBe(8);
  });

  it('handles angle-bracket image destinations with spaces and parentheses', () => {
    const md = '记录 ![封面](<E:/我的图库/photo (1).png> "封面图") 完成';
    expect(stripMarkdownToPlainText(md)).toBe('记录 [图片：封面] 完成');
    expect(countMarkdownVisibleChars(md)).toBe(4);
  });

  it('leaves unclosed image syntax untouched and preserves normal links', () => {
    expect(stripMarkdownToPlainText('未闭合 ![图](abc')).toBe('未闭合 ![图](abc');
    expect(stripMarkdownToPlainText('参考 [官网](https://example.com/a_(1)) 说明')).toBe('参考 官网 说明');
  });
});
