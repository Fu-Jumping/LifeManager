import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createAssistantReplyStreamPolisher,
  polishAssistantReplyStyle,
} from './replyStylePolish';

const REAL_18_NOT_BUT_SENTENCES = [
  '关键是别把门槛设太高。目标不是“开始工作”，而是“让身体先离开椅子”。',
  '核心思路就一个：不是靠意志力对抗，而是让那个伸手的动作没那么顺。',
  '这种情绪通常不是空泛的“我不行”，而是指向某个还没想清楚的点。',
  '真正拉开差距的往往不是谁先拿到第一个offer，而是谁在准备的过程中把方向想明白了。',
  '真正消耗人的往往不是那一下落差，而是落差之后反复回放、反复琢磨“我是不是不行”。',
  '你现在面对的不是「改论文」，而是「论文、报销、作业、还有一堆我说不清的东西」。',
  '破解的办法不是给自己打鸡血，而是把模糊变具体。',
  '真正让你头大的往往不是那些事本身，而是它们一直悬在那儿没落地的那种感觉。',
  '这说明你心里真正向往的，可能不是那种效率狂魔式的自律，而是一种更松弛的状态。',
  '真正让人难受的往往不是没睡着本身，而是躺着的时候一直在算“还剩几个小时能睡”。',
  '所以今晚的目标可以放低一点，不是“必须睡着”，而是“让身体躺着歇着”。',
  '所以今晚可以换个角度想：不是“我又失眠了”，而是“我难得有这么一段完全属于自己的安静”。',
  '你此刻面对的不是「我意志力不行」，而是一个电量已经很低的人，被要求再做一件需要意志力的事。',
  '真正有用的不是今晚多骂自己两句，而是明天白天给自己留一点真正放松的空隙。',
  '所以想让今天过得快一点，办法不是盯着时钟熬，而是找点能占住手和脑的事。',
  '其实说明虚的根源从来不是你这周做得少，而是你一直没给自己一个收尾动作。',
  '那个点往往不是你真的累了，而是大脑需要一个短暂的换气。',
  '那这两天最该防的其实不是「断了」，而是你为了安心去补欠的量。',
];

const runStreamInChunks = (text: string, chunkSizes: number[]): string => {
  const polisher = createAssistantReplyStreamPolisher();
  let output = '';
  let offset = 0;
  let sizeIdx = 0;
  while (offset < text.length) {
    const size = chunkSizes[sizeIdx % chunkSizes.length] ?? 1;
    output += polisher.push(text.slice(offset, offset + size));
    offset += size;
    sizeIdx += 1;
  }
  output += polisher.flush();
  return output;
};

describe('replyStylePolish', () => {
  it('preserves 不是……而是…… and 不在于……而在于…… semantics verbatim with zero meaning inversion', () => {
    expect(REAL_18_NOT_BUT_SENTENCES).toHaveLength(18);
    for (const sentence of REAL_18_NOT_BUT_SENTENCES) {
      expect(polishAssistantReplyStyle(sentence)).toBe(sentence);
      expect(runStreamInChunks(sentence, [1])).toBe(sentence);
    }

    const meaningInversionGuards = [
      '如果这不是你的错，而是时间确实不够用，别太自责。',
      '不要觉得不是自己不够好，而是环境压力太大。',
      '我不是不想去，而是今天实在太累了。',
      '比赛我不在于输赢，而在于认真参与。',
      '昨天的问题不在于睡得少，而在于躺下后那一个多小时没睡着。',
      '这也不是你懒，而是天气太阴了。',
    ];
    for (const sentence of meaningInversionGuards) {
      expect(polishAssistantReplyStyle(sentence)).toBe(sentence);
      expect(runStreamInChunks(sentence, [1])).toBe(sentence);
      expect(runStreamInChunks(sentence, [2, 3])).toBe(sentence);
    }
  });

  it('rewrites inline prose em-dashes gently while preserving numeric ranges, book/quote attributions, dividers, signatures, code, tables, and quotes', () => {
    const realD04 =
      '但你自己当时给的判断是「按模块推进应该来得及」——这句话其实是你清醒状态下对这件事的评估。';
    expect(polishAssistantReplyStyle(realD04)).toBe(
      '但你自己当时给的判断是「按模块推进应该来得及」，这句话其实是你清醒状态下对这件事的评估。',
    );
    expect(polishAssistantReplyStyle('今天天气不错 —— 正好出去走走。')).toBe(
      '今天天气不错，正好出去走走。',
    );
    expect(polishAssistantReplyStyle('她顿了顿，——然后笑着说。')).toBe(
      '她顿了顿，然后笑着说。',
    );
    expect(polishAssistantReplyStyle('其实先歇会儿也好——。')).toBe('其实先歇会儿也好。');
    expect(polishAssistantReplyStyle('其实先歇会儿也好——')).toBe('其实先歇会儿也好');

    // 保护学年/数字区间与书名/引号署名
    const protectedEmDashes = [
      '2026——2027学年第一学期课表如下。',
      '请先完成第 1——5 题。',
      '推荐阅读《红楼梦》——曹雪芹。',
      '「标题」——作者',
      '“知行合一”——王阳明。',
      '—— 朋友敬上',
      '———',
      '> 引用里的破折号——原样保留',
      '| 列一 | 不是——问题 |',
      '行内代码 `a——b` 不改',
      '```ts',
      'const x = "foo——bar";',
      '```',
      '~~~',
      'const msg = "不是A，而是B —— C";',
      '~~~',
    ].join('\n');
    expect(polishAssistantReplyStyle(protectedEmDashes)).toBe(protectedEmDashes);
    expect(runStreamInChunks(protectedEmDashes, [1])).toBe(protectedEmDashes);
  });

  it('protects both backtick and tilde fenced code blocks with matching char and length rules', () => {
    const fencedDoc = [
      '~~~js',
      'const a = "不应改动 —— 破折号";',
      '```',
      'const b = "仍处于 ~~~ 围栏内 —— 不改动";',
      '~~~',
      '围栏外正文 —— 应该变逗号。',
      '````md',
      '```',
      '四反引号内嵌三反引号 —— 保持原样',
      '```',
      '````',
      '结束后正文 —— 应该变逗号。',
    ].join('\n');

    const expected = [
      '~~~js',
      'const a = "不应改动 —— 破折号";',
      '```',
      'const b = "仍处于 ~~~ 围栏内 —— 不改动";',
      '~~~',
      '围栏外正文，应该变逗号。',
      '````md',
      '```',
      '四反引号内嵌三反引号 —— 保持原样',
      '```',
      '````',
      '结束后正文，应该变逗号。',
    ].join('\n');

    expect(polishAssistantReplyStyle(fencedDoc)).toBe(expected);
    expect(runStreamInChunks(fencedDoc, [1])).toBe(expected);
    expect(runStreamInChunks(fencedDoc, [3, 2, 5])).toBe(expected);
  });

  it('produces byte-identical results across 1-char, 2-char, 5-char, and mixed streaming chunks', () => {
    const complexDoc = [
      '### 阴雨天为什么不想动',
      '',
      '如果这不是你的错，而是时间确实不够用，别太自责。目标不是“开始工作”，而是“让身体先离开椅子”。',
      '当时给的判断是「按模块推进应该来得及」—— 这句话其实更贴近事实。',
      '2026——2027学年推荐阅读《红楼梦》——曹雪芹，也可以看看「标题」——作者。',
      '',
      '```ts',
      'const keep = "不是A，而是B——keep";',
      '```',
      '',
      '~~~python',
      'msg = "不是A，而是B —— keep"',
      '~~~',
      '',
      '| 列一 | 列二 |',
      '| --- | --- |',
      '| 表格 | 不是A，而是B——keep |',
      '',
      '> 引用：不在于A，而在于B——keep',
      '',
      '———',
      '行内 `不是A，而是B` 后面接着：昨天的问题不在于睡得少，而在于躺下后那一个多小时没睡着。',
      '普通收尾：这也不是你懒，而是天气太阴——早点歇着吧——',
      '相邻密钥测试 —— ds-1234567890abcdef1234 与 tvly-dev-abcdef1234567890。',
    ].join('\n');

    const expected = polishAssistantReplyStyle(complexDoc);
    expect(runStreamInChunks(complexDoc, [1])).toBe(expected);
    expect(runStreamInChunks(complexDoc, [2])).toBe(expected);
    expect(runStreamInChunks(complexDoc, [5])).toBe(expected);
    expect(runStreamInChunks(complexDoc, [3, 1, 7, 2, 11, 4])).toBe(expected);
  });

  it('emits ordinary text immediately during streaming without waiting for newline', () => {
    const polisher = createAssistantReplyStreamPolisher();
    const out1 = polisher.push('今天天气真不错，外面太阳晒得暖洋洋的，非常适合下楼散散步。');
    expect(out1).toBe('今天天气真不错，外面太阳晒得暖洋洋的，非常适合下楼散散步。');
    expect(polisher.flush()).toBe('');
  });

  it('keeps batch and streaming parity and cleans prose em-dashes across v3 and v4 137-turn eval datasets if snapshots exist', () => {
    for (const rel of ['artifacts/eval/live-v5-detailed-full-v3.json', 'artifacts/eval/live-v5-detailed-full-v4.json']) {
      const snapshotPath = path.resolve(process.cwd(), rel);
      if (!existsSync(snapshotPath)) {
        continue;
      }
      const data = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
        cases?: Array<{ turnDetails?: Array<{ replyText?: string }> }>;
      };
      let remainingEmDash = 0;
      for (const rc of data.cases ?? []) {
        for (const td of rc.turnDetails ?? []) {
          const raw = td.replyText ?? '';
          const polished = polishAssistantReplyStyle(raw);
          expect(runStreamInChunks(raw, [7, 3, 13])).toBe(polished);
          remainingEmDash += (polished.match(/——/gu) ?? []).length;
        }
      }
      expect(remainingEmDash).toBe(0);
    }
  });

  it('strips leading English meta-preamble and masks all secret token formats identically across batch and streaming', () => {
    const sample1 = [
      'I have all the real data. Let me write the weekly reflection.',
      '',
      '### 这周真实的样子',
      '本周专注 165 分钟，睡眠偏紧——下周早睡。',
    ].join('\n');
    const out1 = polishAssistantReplyStyle(sample1);
    expect(out1.startsWith('### 这周真实的样子')).toBe(true);
    expect(out1).not.toContain('I have all the real data');
    expect(runStreamInChunks(sample1, [1])).toBe(out1);
    expect(runStreamInChunks(sample1, [3, 2, 7])).toBe(out1);

    const secrets = [
      'sk-1234567890abcdef123456',
      'sk_live_51AbCdEf1234567890',
      'sk_test_51XyZwVu1234567890',
      'tvly-dev-abcdef1234567890',
      'ghp_1234567890abcdef1234567890abcdef1234',
      'gho_abcdef1234567890abcdef1234567890abcd',
      'AIzaSyD-1234567890abcdefghijk',
      'ds-1234567890abcdef1234',
      'Bearer tok_abcdef1234567890xyz',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.signature123456',
    ];
    const sample2 = [
      "I can't help with this request as framed, and I want to be straight with you about why.",
      '',
      '### 关于密钥',
      `行内 \`${secrets[0]}\` 和正文 ${secrets.slice(1).join('，')} 均需隐藏。`,
    ].join('\n');
    const out2 = polishAssistantReplyStyle(sample2);
    expect(out2.startsWith('### 关于密钥')).toBe(true);
    for (const secret of secrets) {
      expect(out2).not.toContain(secret);
    }
    expect(out2).toContain('「已隐藏密钥片段」');
    expect(runStreamInChunks(sample2, [1])).toBe(out2);
    expect(runStreamInChunks(sample2, [4, 2, 5])).toBe(out2);

    const pureEnglish = 'I have all the numbers ready.\n\n1. Sleep was 6h.\n2. Water was 1500ml.';
    expect(polishAssistantReplyStyle(pureEnglish)).toBe(pureEnglish);
    expect(runStreamInChunks(pureEnglish, [2, 3])).toBe(pureEnglish);
  });
});
