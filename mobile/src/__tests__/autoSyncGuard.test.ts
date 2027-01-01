import { describe, expect, it } from 'vitest';
import {
  formatCommitMessage,
  isPathAllowedForTrack,
  parseGitPorcelainPaths,
  TRACK_WHITELISTS,
  validateChangedFilesForTrack,
} from '../../scripts/auto-sync-milestone.mjs';

describe('双机物理零重叠白名单与自动同步守卫', () => {
  it('A 轨与 B 轨可写目录白名单 100% 物理互斥，交集为空', () => {
    for (const ruleA of TRACK_WHITELISTS.A) {
      const sampleA = ruleA.endsWith('/') ? `${ruleA}example.ts` : ruleA;
      expect(isPathAllowedForTrack('A', sampleA)).toBe(true);
      expect(isPathAllowedForTrack('B', sampleA)).toBe(false);
    }

    for (const ruleB of TRACK_WHITELISTS.B) {
      const sampleB = ruleB.endsWith('/') ? `${ruleB}example.tsx` : ruleB;
      expect(isPathAllowedForTrack('B', sampleB)).toBe(true);
      expect(isPathAllowedForTrack('A', sampleB)).toBe(false);
    }
  });

  it('严禁 A 轨或 B 轨修改 M0 冻结壳、冻结契约、package.json 或对方轨道目录', () => {
    const frozenFiles = [
      'mobile/app/_layout.tsx',
      'mobile/app/(tabs)/_layout.tsx',
      'mobile/src/contracts/MobilePlatformAdapter.ts',
      'mobile/src/contracts/MockPlatformAdapter.ts',
      'mobile/package.json',
      'mobile/scripts/auto-sync-milestone.mjs',
      'docs/plans/progress/dashboard.html',
    ];

    for (const file of frozenFiles) {
      expect(isPathAllowedForTrack('A', file)).toBe(false);
      expect(isPathAllowedForTrack('B', file)).toBe(false);
    }

    const crossCheckA = validateChangedFilesForTrack('A', [
      'mobile/src/storage/schema.ts',
      'mobile/src/tracks/trackB/home/DailySummaryScreen.tsx',
    ]);
    expect(crossCheckA.ok).toBe(false);
    expect(crossCheckA.forbidden).toEqual([
      'mobile/src/tracks/trackB/home/DailySummaryScreen.tsx',
    ]);

    const crossCheckB = validateChangedFilesForTrack('B', [
      'mobile/src/theme/tokens.ts',
      'docs/plans/progress/track-a.json',
    ]);
    expect(crossCheckB.ok).toBe(false);
    expect(crossCheckB.forbidden).toEqual(['docs/plans/progress/track-a.json']);
  });

  it('正确解析 git porcelain 输出并强制校验 GUARDRAILS 2.3.1 提交格式', () => {
    const parsed = parseGitPorcelainPaths(
      ' M mobile/src/storage/schema.ts\n?? docs/plans/progress/track-a.json\nR  old.ts -> mobile/src/ai/new.ts\n',
    );
    expect(parsed).toEqual([
      'mobile/src/storage/schema.ts',
      'docs/plans/progress/track-a.json',
      'mobile/src/ai/new.ts',
    ]);

    const formatted = formatCommitMessage({
      type: 'feat',
      summary: '完成移动端本地存储底座',
      details: ['新增 27+6 表行级增量读写', '补充存储单测'],
    });
    expect(formatted.subject).toBe('feat: 完成移动端本地存储底座');
    expect(formatted.body).toContain('- 新增 27+6 表行级增量读写');
    expect(() =>
      formatCommitMessage({ type: 'invalid', summary: '非法类型' }),
    ).toThrow();
  });
});
