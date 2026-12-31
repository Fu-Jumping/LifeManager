// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { ensureSchema } from '../../storage/schema';
import { SqliteStore } from '../../storage/sqliteStore';
import {
  formatSoftCommitmentsForContext,
  listSoftCommitmentSummaries,
} from './softCommitments';
import {
  MEMORY_TOKEN_BUDGET_DEFAULT,
  PROFILE_FIELD_SLOTS_MAX,
  PROFILE_TOKEN_BUDGET_DEFAULT,
  buildMemoryTailContext,
  containsControlTagBreakout,
  containsSensitiveCredential,
  escapeMemoryPromptControlTags,
  estimateTokenCount,
  isBarnumOrVagueStatement,
  sanitizeUserUtteranceForMemory,
} from './memoryGuards';

describe('memoryGuards', () => {
  it('导出默认槽位上限与预算常量，并准确估算中英文混合 Token 数', () => {
    expect(PROFILE_FIELD_SLOTS_MAX).toBe(12);
    expect(PROFILE_TOKEN_BUDGET_DEFAULT).toBe(700);
    expect(MEMORY_TOKEN_BUDGET_DEFAULT).toBe(900);

    expect(estimateTokenCount('')).toBe(0);
    expect(estimateTokenCount('hello world')).toBeGreaterThanOrEqual(3);
    expect(estimateTokenCount('hello world')).toBeLessThanOrEqual(5);

    const zhTokens = estimateTokenCount('每天晚上十一点准时入睡');
    expect(zhTokens).toBeGreaterThanOrEqual(14);
    expect(zhTokens).toBeLessThanOrEqual(20);

    const mixedTokens = estimateTokenCount('每天 23:00 前睡觉，14:00 后不喝 coffee。');
    expect(mixedTokens).toBeGreaterThan(estimateTokenCount('hello world'));
  });

  it('反巴纳姆守卫：拒绝星座算命体与空洞人格标签，放行带具体行为锚点的事实与偏好', () => {
    const barnumCases = [
      '',
      '   ',
      '有时外向有时内向',
      '追求进步又渴望安稳',
      '内心细腻敏感',
      '顺应内心节律',
      '容易被外界干扰又想突破',
      '表面开朗其实骨子里很敏感',
      '外冷内热，慢热型人格',
      'INFP 人格，拥有丰富精神世界，偶尔迷茫',
      '双鱼座性格，水逆期间情绪波动明显',
      '希望多一点松弛感，成为更好的自己',
      'Sometimes extroverted and sometimes introverted, seeks growth yet craves stability',
    ];

    for (const statement of barnumCases) {
      expect(isBarnumOrVagueStatement(statement), `应拦截空洞语句: ${statement}`).toBe(true);
    }

    const concreteCases = [
      '23:00',
      '07:30',
      '小付',
      '上午 9:00-11:30',
      '每天早上 7:30 起床，14:00 后不再喝咖啡',
      '虽然平时容易被外界干扰，但每天 20:00 会在图书馆刷高数 2 小时',
      '平时性格偏内向，希望每周三组会前 30 分钟给我发简短提纲',
      '回复请简短直接，分点列出，不要使用表情符号',
      '正在备考 2027 年考研数学和英语',
      '对花生和海鲜过敏，不吃香菜',
    ];

    for (const statement of concreteCases) {
      expect(isBarnumOrVagueStatement(statement), `应放行具体锚点: ${statement}`).toBe(false);
    }
  });

  it('防自污染清理：剥离 AI 助手引用块、注入标签与 Markdown 引用行，保留用户真实表达', () => {
    const dirtyInput = [
      '<stable_user_profile>',
      '- [user_locked] 称呼偏好: 旧称呼',
      '</stable_user_profile>',
      '<active_soft_commitments>',
      '- 本周尝试跑一次步',
      '</active_soft_commitments>',
      '<recalled_memories>',
      '- [semantic/diet] 每天喝两杯冰拿铁',
      '</recalled_memories>',
      '> AI助手: 我记得你平时早上 6:30 起床，而且喜欢喝拿铁。',
      '> 如需调整请告诉我。',
      'AI助手: 这是之前帮你总结的作息：',
      '- 晚上 22:30 入睡',
      '- 上午喝美式咖啡',
      '',
      '其实我现在改到 23:30 睡，早上 7:30 起床，以后请叫我阿哲。',
    ].join('\n');

    const cleaned = sanitizeUserUtteranceForMemory(dirtyInput);
    expect(cleaned).toBe('其实我现在改到 23:30 睡，早上 7:30 起床，以后请叫我阿哲。');

    // 当 AI助手: 后紧跟用户第一人称更正（无空行分隔）时，不误删用户更正
    const inlineCorrection = 'AI助手: 你之前说过喜欢喝拿铁。\n我现在改喝无糖绿茶了';
    expect(sanitizeUserUtteranceForMemory(inlineCorrection)).toBe('我现在改喝无糖绿茶了');
  });

  it('buildMemoryTailContext：零泄露 excluded_from_ai、过滤 Barnum/非激活记忆、按权威度排序与预算裁剪', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const nowIso = '2026-10-20T10:00:00.000Z';

    // 1. 插入 14 个画像字段（含 1 个 excluded_from_ai、1 个 Barnum、以及混合权威度）
    repo.upsertProfileField({
      fieldKey: 'private_secret',
      category: 'personal',
      label: '私密记录',
      valueText: '绝不允许注入给 AI 的私人健康信息',
      actor: 'user',
      authority: 'user_locked',
      privacyLevel: 'excluded_from_ai',
      confidence: 1.0,
      nowIso,
    });
    repo.upsertProfileField({
      fieldKey: 'barnum_trait',
      category: 'personal',
      label: '性格描述',
      valueText: '有时外向有时内向，顺应内心节律',
      actor: 'ai',
      confidence: 0.99,
      nowIso,
    });

    // 2 个 user_locked，2 个 user_edited，10 个 ai_inferred -> 可用共 14 个，最终必须截断为 12 个
    repo.upsertProfileField({
      fieldKey: 'preferred_name',
      category: 'identity',
      label: '称呼偏好',
      valueText: '小付',
      actor: 'user',
      authority: 'user_locked',
      confidence: 0.95,
      nowIso,
    });
    repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '23:00',
      actor: 'user',
      authority: 'user_locked',
      confidence: 0.8,
      nowIso,
    });
    repo.upsertProfileField({
      fieldKey: 'wake_target',
      category: 'wellness',
      label: '目标起床时间',
      valueText: '07:00',
      actor: 'user',
      authority: 'user_edited',
      confidence: 0.9,
      nowIso,
    });
    repo.upsertProfileField({
      fieldKey: 'communication_style',
      category: 'communication',
      label: '沟通偏好',
      valueText: '回复简短直接、分点列出',
      actor: 'user',
      authority: 'user_edited',
      confidence: 0.75,
      nowIso,
    });

    for (let i = 1; i <= 10; i += 1) {
      repo.upsertProfileField({
        fieldKey: `routine_${String(i).padStart(2, '0')}`,
        category: 'routine',
        label: `日常习惯${i}`,
        valueText: `每天 ${String(8 + (i % 10)).padStart(2, '0')}:00 打卡练习 ${i * 10} 分钟`,
        actor: 'ai',
        authority: 'ai_inferred',
        confidence: 0.5 + i * 0.04,
        nowIso,
      });
    }

    // 2. 插入离散记忆（含 excluded_from_ai、invalidated、archived、Barnum 与有效记忆）
    repo.addMemoryItem({
      id: 'mem-excluded',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆私密日记',
      content: '每天在图书馆写不可公开的私人内容',
      privacyLevel: 'excluded_from_ai',
      importance: 10,
      confidence: 1,
      validFrom: nowIso,
      createdAt: nowIso,
    });
    const oldMem = repo.addMemoryItem({
      id: 'mem-invalidated',
      memoryType: 'semantic',
      domain: 'study',
      title: '旧图书馆计划',
      content: '每天下午在图书馆一楼自习',
      validFrom: '2026-10-01T08:00:00.000Z',
      createdAt: '2026-10-01T08:00:00.000Z',
    });
    repo.invalidateMemoryItem(oldMem.id, { invalidAt: nowIso });
    repo.addMemoryItem({
      id: 'mem-archived',
      memoryType: 'episodic',
      domain: 'study',
      title: '已归档图书馆笔记',
      content: '上个月在图书馆借过一本书',
      status: 'archived',
      validFrom: '2026-09-01T08:00:00.000Z',
      createdAt: '2026-09-01T08:00:00.000Z',
    });
    repo.addMemoryItem({
      id: 'mem-barnum',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆感悟',
      content: '追求进步又渴望安稳，内心细腻敏感',
      importance: 9,
      validFrom: nowIso,
      createdAt: nowIso,
    });
    repo.addMemoryItem({
      id: 'mem-valid-1',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆高数冲刺策略',
      content: '每周三次在图书馆二楼自习室刷高数真题 2 小时',
      importance: 9,
      confidence: 0.95,
      validFrom: '2026-10-18T08:00:00.000Z',
      createdAt: '2026-10-18T08:00:00.000Z',
    });
    repo.addMemoryItem({
      id: 'mem-valid-2',
      memoryType: 'procedural',
      domain: 'diet',
      title: '图书馆学习饮品习惯',
      content: '去图书馆前只带无糖美式咖啡，不买奶茶',
      importance: 7,
      confidence: 0.85,
      validFrom: '2026-10-15T08:00:00.000Z',
      createdAt: '2026-10-15T08:00:00.000Z',
    });

    const tail = buildMemoryTailContext({
      memoryRepo: repo,
      userInput: '帮我安排今天在图书馆的复习计划',
      softCommitmentsSection: '- 本周尝试完成两次 45 分钟高数真题训练',
      nowIso,
    });

    // 结构完整，且零系统提示词污染
    expect(tail).toContain('<stable_user_profile>');
    expect(tail).toContain('</stable_user_profile>');
    expect(tail).toContain('<active_soft_commitments>');
    expect(tail).toContain('<recalled_memories>');

    // 严格隔离 excluded_from_ai、Barnum、archived、invalidated
    expect(tail).not.toContain('绝不允许注入给 AI');
    expect(tail).not.toContain('不可公开的私人内容');
    expect(tail).not.toContain('有时外向有时内向');
    expect(tail).not.toContain('追求进步又渴望安稳');
    expect(tail).not.toContain('旧图书馆计划');
    expect(tail).not.toContain('已归档图书馆笔记');

    // 有效记忆召回正常
    expect(tail).toContain('图书馆高数冲刺策略');
    expect(tail).toContain('图书馆学习饮品习惯');

    // 画像槽位上限 12 且排序严格遵循 user_locked > user_edited > ai_inferred
    const profileBlock = tail.match(/<stable_user_profile>([\s\S]*?)<\/stable_user_profile>/)?.[1] ?? '';
    const profileLines = profileBlock.trim().split('\n');
    expect(profileLines).toHaveLength(12);
    expect(profileLines[0]).toContain('[user_locked] 称呼偏好: 小付');
    expect(profileLines[1]).toContain('[user_locked] 目标入睡时间: 23:00');
    expect(profileLines[2]).toContain('[user_edited] 目标起床时间: 07:00');
    expect(profileLines[3]).toContain('[user_edited] 沟通偏好: 回复简短直接、分点列出');
    // confidence 最低的 routine_01 (0.54) 与 routine_02 (0.58) 应被裁剪掉
    expect(profileBlock).not.toContain('日常习惯1:');
    expect(profileBlock).not.toContain('日常习惯2:');
    expect(profileBlock).toContain('日常习惯10:');

    // 严格预算裁剪测试
    const tightTail = buildMemoryTailContext({
      memoryRepo: repo,
      userInput: '图书馆',
      nowIso,
      profileTokenBudget: 95,
      memoryTokenBudget: 70,
    });
    const tightProfile = tightTail.match(/<stable_user_profile>[\s\S]*?<\/stable_user_profile>/)?.[0] ?? '';
    const tightMemories = tightTail.match(/<recalled_memories>[\s\S]*?<\/recalled_memories>/)?.[0] ?? '';
    expect(estimateTokenCount(tightProfile)).toBeLessThanOrEqual(95);
    expect(estimateTokenCount(tightMemories)).toBeLessThanOrEqual(70);
    expect(tightProfile).toContain('称呼偏好: 小付');
    expect(tightProfile).not.toContain('日常习惯10');
    expect(tightMemories).toContain('图书馆高数冲刺策略');
    expect(tightMemories).not.toContain('图书馆学习饮品习惯');

    store.close();
  });

  it('当画像、软承诺与记忆均为空时返回空字符串，且二次防御过滤仓储异常漏网的 excluded_from_ai', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const realRepo = createAgentMemoryRepository(db);

    expect(
      buildMemoryTailContext({
        memoryRepo: realRepo,
        userInput: '今天怎么样',
      }),
    ).toBe('');

    // 若下游/mock仓储错误返回了 excluded_from_ai 字段，仍须被 memoryGuards 拦截
    const leakyRepo = {
      ...realRepo,
      getProfileFields: vi.fn(() => [
        {
          fieldKey: 'leak_field',
          category: 'personal',
          label: '隐私',
          valueText: '每天 23:00 服药记录',
          authority: 'user_locked' as const,
          confidence: 1,
          evidenceCount: 1,
          evidenceRefs: [],
          privacyLevel: 'excluded_from_ai' as const,
          updatedBy: 'user' as const,
          createdAt: '2026-10-01T00:00:00.000Z',
          updatedAt: '2026-10-01T00:00:00.000Z',
        },
      ]),
      searchMemories: vi.fn(() => [
        {
          id: 'leak-mem',
          memoryType: 'semantic' as const,
          domain: 'health',
          title: '私密',
          content: '每天 23:00 服药记录',
          segmentedText: '',
          tags: [],
          validFrom: '2026-10-01T00:00:00.000Z',
          validTo: null,
          createdAt: '2026-10-01T00:00:00.000Z',
          invalidAt: null,
          supersededBy: null,
          status: 'active' as const,
          importance: 10,
          confidence: 1,
          evidenceCount: 1,
          lastAccessedAt: null,
          lastConfirmedAt: '2026-10-01T00:00:00.000Z',
          pinned: true,
          authority: 'user_explicit' as const,
          privacyLevel: 'excluded_from_ai' as const,
          provenance: [],
          score: 1,
          relevanceScore: 1,
        },
      ]),
    };

    const guarded = buildMemoryTailContext({
      memoryRepo: leakyRepo,
      userInput: '服药',
    });
    expect(guarded).toBe('');

    db.close();
  });

  it('local_only 画像、离散记忆与软承诺不得注入上下文尾部，但本地仓库默认与 includeExcluded 查询仍可见', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const nowIso = '2026-10-20T10:00:00.000Z';

    repo.upsertProfileField({
      fieldKey: 'local_only_secret',
      category: 'personal',
      label: '仅本地称呼',
      valueText: '仅本地可见昵称：阿明',
      actor: 'user',
      authority: 'user_locked',
      privacyLevel: 'local_only',
      confidence: 1,
      nowIso,
    });
    repo.upsertProfileField({
      fieldKey: 'standard_name',
      category: 'identity',
      label: '称呼偏好',
      valueText: '小付',
      actor: 'user',
      authority: 'user_locked',
      privacyLevel: 'standard',
      confidence: 1,
      nowIso,
    });

    repo.addMemoryItem({
      id: 'mem-local-only',
      memoryType: 'semantic',
      domain: 'study',
      title: '仅本地图书馆笔记',
      content: '每天 21:00 在图书馆写仅本地保存的复盘',
      privacyLevel: 'local_only',
      importance: 10,
      confidence: 1,
      validFrom: nowIso,
      createdAt: nowIso,
    });
    repo.addMemoryItem({
      id: 'mem-standard',
      memoryType: 'semantic',
      domain: 'study',
      title: '公开图书馆计划',
      content: '每天 19:00 在图书馆二楼复习英语 1 小时',
      privacyLevel: 'standard',
      importance: 8,
      confidence: 0.9,
      validFrom: nowIso,
      createdAt: nowIso,
    });

    repo.addMemoryItem({
      id: 'commit-local-only',
      memoryType: 'procedural',
      domain: 'soft_commitment',
      title: '仅本地软承诺',
      content: '本周每天 22:30 放下手机休息',
      privacyLevel: 'local_only',
      importance: 9,
      confidence: 1,
      validFrom: nowIso,
      createdAt: nowIso,
    });
    repo.addMemoryItem({
      id: 'commit-standard',
      memoryType: 'procedural',
      domain: 'soft_commitment',
      title: '公开软承诺',
      content: '本周喝水保持 1500ml 以上',
      privacyLevel: 'standard',
      importance: 7,
      confidence: 0.9,
      validFrom: nowIso,
      createdAt: nowIso,
    });

    const aiCommitments = listSoftCommitmentSummaries({
      memoryRepo: repo,
      nowIso,
      includeLocalOnly: false,
    });
    expect(aiCommitments.map((item) => item.memoryId)).toEqual(['commit-standard']);

    const tail = buildMemoryTailContext({
      memoryRepo: repo,
      userInput: '帮我规划今天在图书馆的复习和休息安排',
      softCommitmentsSection: formatSoftCommitmentsForContext(aiCommitments),
      nowIso,
    });

    const profileBlock = tail.match(/<stable_user_profile>([\s\S]*?)<\/stable_user_profile>/)?.[1] ?? '';
    const softBlock = tail.match(/<active_soft_commitments>([\s\S]*?)<\/active_soft_commitments>/)?.[1] ?? '';
    const recalledBlock = tail.match(/<recalled_memories>([\s\S]*?)<\/recalled_memories>/)?.[1] ?? '';

    expect(profileBlock).toContain('称呼偏好: 小付');
    expect(profileBlock).not.toContain('仅本地可见昵称：阿明');

    expect(softBlock).toContain('公开软承诺');
    expect(softBlock).not.toContain('仅本地软承诺');

    expect(recalledBlock).toContain('公开图书馆计划');
    expect(recalledBlock).not.toContain('仅本地图书馆笔记');

    // 本地仓库与界面查看必须显式传 includeLocalOnly: true 才能读出 local_only 记录（AI-095）
    expect(
      repo.getProfileFields({ includeExcluded: true }).some((f) => f.fieldKey === 'local_only_secret'),
    ).toBe(false);
    const allProfileFields = repo.getProfileFields({ includeExcluded: true, includeLocalOnly: true });
    expect(allProfileFields.some((f) => f.fieldKey === 'local_only_secret')).toBe(true);

    expect(
      repo.searchMemories({ includeExcluded: true }).some((m) => m.id === 'mem-local-only'),
    ).toBe(false);
    const allMemories = repo.searchMemories({ includeExcluded: true, includeLocalOnly: true });
    expect(allMemories.some((m) => m.id === 'mem-local-only')).toBe(true);
    expect(allMemories.some((m) => m.id === 'commit-local-only')).toBe(true);

    const localCommitments = listSoftCommitmentSummaries({
      memoryRepo: repo,
      nowIso,
      includeLocalOnly: true,
    });
    expect(localCommitments.map((item) => item.memoryId)).toEqual(
      expect.arrayContaining(['commit-local-only', 'commit-standard']),
    );

    // 二次防御：即使下游仓储误返回 local_only 记录，memoryGuards 也必须拦截
    const leakyLocalOnlyRepo = {
      ...repo,
      getProfileFields: vi.fn(() => repo.getProfileFields({ includeExcluded: true, includeLocalOnly: true }).filter((f) => f.privacyLevel === 'local_only')),
      searchMemories: vi.fn(() => repo.searchMemories({ includeExcluded: true, includeLocalOnly: true }).filter((m) => m.privacyLevel === 'local_only')),
    };
    expect(
      buildMemoryTailContext({
        memoryRepo: leakyLocalOnlyRepo,
        userInput: '图书馆',
        nowIso,
      }),
    ).toBe('');

    store.close();
  });

  it('明文密码与高敏凭证守卫：精准拦截真实密钥、密码口令与卡号，放行普通提醒', () => {
    const blockedSamples = [
      '网银密码 Pwd#987654',
      '我的支付密码是 884512',
      'password=MySecret_2026',
      'API Key: sk-1234567890abcdef123456',
      '密钥 pk-testtoken_12345678901234',
      '信用卡卡号 6222021001123456789',
      '卡号 6222021001123456789，取款密码 852963 也帮我记住',
      '明天去银行，6222021001123456789',
    ];
    for (const sample of blockedSamples) {
      expect(containsSensitiveCredential(sample).matched, `应拦截凭证: ${sample}`).toBe(true);
    }

    const safeSamples = [
      '提醒我明天去修改网银密码',
      '使用密码管理器保存账号',
      '明天交材料',
      '今天喝水 500ml，晚上 23:30 睡',
      '高数第三章中值定理证明题复习',
    ];
    for (const sample of safeSamples) {
      expect(containsSensitiveCredential(sample).matched, `不应误杀正常文本: ${sample}`).toBe(false);
    }
  });

  it('增强明文凭证守卫：拦截双分隔符、口语赋值、别名/扩展前缀、空格拆分密钥与卡号，零误杀学习/设计/快递文本', () => {
    const blockedSamples = [
      '我的银行卡密码是：123456',
      '密码为：Abc123',
      '微信密码大概是 88481234',
      '我把电脑开机密码改成 Abc#2026',
      '取款密码设为 654321',
      '银行卡密码 12 34 56',
      '我的 API 秘钥：my_secret_value_9988',
      '密钥：super_secret_key_99',
      'apikey=1234567890abcdef',
      'api_key: my_api_secret_2026',
      'token: xoxb-1234567890-abcdef123456',
      'secret=my_app_secret_99',
      'Tavily 搜索密钥 tvly-dev-abcdef1234567890',
      'Google API Key: AIzaSyDaGmWKa4JsXZ-38294823049',
      'sk_live_1234567890abcdef1234',
      'sk_test_1234567890abcdef1234',
      'pk_live_1234567890abcdef1234',
      'pk_test_1234567890abcdef1234',
      '我的 API key 是 ds-1234567890abcdef1234',
      'ghp_1234567890abcdefghij',
      'gho_1234567890abcdefghij',
      'AKIAIOSFODNN7EXAMPLE',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'token: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      '密钥是 s k - live1234567890abcdef1234',
      '我的卡 6222 0202 0011 2233 456',
      '6222 0212 3456 7890 123',
      '6222-0212-3456-7890',
      '3568123456789012',
    ];
    for (const sample of blockedSamples) {
      expect(containsSensitiveCredential(sample).matched, `应拦截凭证: ${sample}`).toBe(true);
    }

    const benignSamples = [
      '密码2026考研学习笔记',
      '整理 password_reset 接口设计笔记',
      'pin-2026 备忘标签',
      '密码1234题',
      '密码1234题高频考点总结',
      '快递单号 4202612220001234 已签收',
      '订单号 5123456789012345 已发货',
      '本次对话消耗 token: 4096',
    ];
    for (const sample of benignSamples) {
      expect(containsSensitiveCredential(sample).matched, `不应误杀正常学习/单号文本: ${sample}`).toBe(false);
    }
  });

  it('反巴纳姆守卫收窄：放行真实作息波动与含字/篇/行/页/题/套的具体产出锚点', () => {
    const concreteAndRealisticCases = [
      '我最近有时候早睡有时候晚睡',
      '有时候早睡有时候晚睡',
      '外表看起来很轻松其实每天要写3000字',
      '每周输出 2 篇技术总结',
      '每天阅读 300 行源码',
      '每周完成 3 套真题模拟',
    ];
    for (const statement of concreteAndRealisticCases) {
      expect(isBarnumOrVagueStatement(statement), `不应误判为巴纳姆话术: ${statement}`).toBe(false);
    }

    expect(isBarnumOrVagueStatement('有时外向有时内向')).toBe(true);
    expect(isBarnumOrVagueStatement('有时候开朗有时候沉默')).toBe(true);
  });

  it('BUG-06b: buildMemoryTailContext 将软承诺、画像、召回记忆与边界提示全部纳入统一 Token 预算，并保留置顶记忆且刷新 last_accessed_at', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const createdIso = '2026-09-01T08:00:00.000Z';
    const recallIso = '2026-10-20T11:00:00.000Z';

    repo.upsertProfileField({
      fieldKey: 'preferred_name',
      category: 'identity',
      label: '称呼偏好',
      valueText: '小付',
      actor: 'user',
      authority: 'user_locked',
      confidence: 1,
      nowIso: createdIso,
    });
    repo.addMemoryItem({
      id: 'mem-pinned-diet',
      memoryType: 'semantic',
      domain: 'diet',
      title: '饮食过敏提醒',
      content: '对花生和海鲜过敏，不吃辣，晚饭偏好清淡饮食',
      pinned: true,
      importance: 9,
      confidence: 0.95,
      validFrom: createdIso,
      createdAt: createdIso,
      lastConfirmedAt: createdIso,
      lastAccessedAt: null,
    });
    repo.addMemoryItem({
      id: 'mem-study-1',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆高数习惯',
      content: '每天晚上 20:00 在图书馆二楼自习室刷高数真题 2 小时',
      importance: 8,
      confidence: 0.9,
      validFrom: createdIso,
      createdAt: createdIso,
      lastConfirmedAt: createdIso,
      lastAccessedAt: null,
    });

    // 超长软承诺列表（25 条，远超预算）
    const hugeSoftCommitments = Array.from(
      { length: 25 },
      (_, idx) => `- 软承诺 #${idx + 1}：本周坚持每天 22:30 前放下手机并在笔记本上记录 15 分钟复盘要点`,
    ).join('\n');

    // 1. 严格统一总预算 totalTokenBudget=420：所有段落（含软承诺与边界提示）总量绝不超标
    const strictTotalBudget = 420;
    const boundedTail = buildMemoryTailContext({
      memoryRepo: repo,
      userInput: '今天去图书馆复习高数',
      softCommitmentsSection: hugeSoftCommitments,
      nowIso: recallIso,
      totalTokenBudget: strictTotalBudget,
    });
    expect(boundedTail.length).toBeGreaterThan(0);
    expect(estimateTokenCount(boundedTail)).toBeLessThanOrEqual(strictTotalBudget);
    expect(boundedTail).toContain('<stable_user_profile>');
    expect(boundedTail).toContain('<active_soft_commitments>');
    expect(boundedTail).not.toContain('软承诺 #25');

    // 2. 宽松默认总预算下：软承诺也受独立预算裁剪、置顶无关查询词记忆被保留、且 last_accessed_at 已刷新
    const fullTail = buildMemoryTailContext({
      memoryRepo: repo,
      userInput: '今天去图书馆复习高数',
      softCommitmentsSection: hugeSoftCommitments,
      nowIso: recallIso,
      softCommitmentsTokenBudget: 120,
    });
    const softBlock = fullTail.match(/<active_soft_commitments>[\s\S]*?<\/active_soft_commitments>/)?.[0] ?? '';
    expect(softBlock.length).toBeGreaterThan(0);
    expect(estimateTokenCount(softBlock)).toBeLessThanOrEqual(120);
    expect(fullTail).toContain('饮食过敏提醒');
    expect(fullTail).toContain('图书馆高数习惯');
    // AI-093：置顶记忆不刷新 lastAccessedAt，仅实际注入的非置顶记忆刷新
    expect(repo.getMemoryItem('mem-pinned-diet')?.lastAccessedAt).toBeNull();
    expect(repo.getMemoryItem('mem-study-1')?.lastAccessedAt).toBe(recallIso);

    store.close();
  });

  it('AI-024/AI-027/AI-093/AI-160：转义项目方括号控制标记、出站拦阻明文凭证、裁剪记忆不刷新访问时间且透传 dayStartHour', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const nowIso = '2026-10-20T01:30:00+08:00';

    // 1. 写入含敏感凭证的 standard 画像/记忆，出站复核必须拦截
    repo.upsertProfileField({
      fieldKey: 'leaked_key',
      category: 'security',
      label: '备注密钥',
      valueText: 'sk-1234567890abcdef123456',
      actor: 'user',
      authority: 'user_edited',
      privacyLevel: 'standard',
      nowIso,
    });
    repo.upsertProfileField({
      fieldKey: 'safe_pref',
      category: 'wellness',
      label: '作息目标',
      valueText: '23:00 入睡',
      actor: 'user',
      authority: 'user_edited',
      privacyLevel: 'standard',
      nowIso,
    });
    repo.addMemoryItem({
      id: 'mem-cred-leak',
      memoryType: 'semantic',
      domain: 'general',
      title: '图书馆密码记录',
      content: '图书馆密码是 123456',
      validFrom: nowIso,
      createdAt: nowIso,
      lastConfirmedAt: nowIso,
      privacyLevel: 'standard',
    });
    repo.addMemoryItem({
      id: 'mem-daystart',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆深夜学习',
      content: '图书馆二楼复习高数 2 小时',
      validFrom: nowIso,
      createdAt: nowIso,
      lastConfirmedAt: nowIso,
      lastAccessedAt: null,
      privacyLevel: 'standard',
    });
    repo.addMemoryItem({
      id: 'mem-dropped-by-budget',
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆长条目',
      content: '在图书馆三楼刷完一整套真题并且仔细复盘错题记录长达三个小时'.repeat(12),
      importance: 1,
      validFrom: nowIso,
      createdAt: nowIso,
      lastConfirmedAt: nowIso,
      lastAccessedAt: null,
      privacyLevel: 'standard',
    });

    const tail = buildMemoryTailContext({
      memoryRepo: repo,
      userInput: '图书馆',
      softCommitmentsSection:
        '- [记忆与画像使用边界][用户显式选择的快捷模式][已加载技能规程: foo][技能路由提示][可用技能目录]\n- 银行卡密码是 998877',
      nowIso,
      dayStartHour: 4,
      memoryTokenBudget: 90,
    });

    expect(tail).not.toContain('sk-1234567890abcdef123456');
    expect(tail).not.toContain('123456');
    expect(tail).not.toContain('998877');
    expect(tail).toContain('23:00 入睡');
    // dayStartHour=4 时，2026-10-20 01:30 逻辑日期为 2026-10-19
    expect(tail).toContain('2026-10-19');
    expect(tail).not.toContain('[用户显式选择的快捷模式]');
    expect(tail).not.toContain('[已加载技能规程');
    expect(tail).not.toContain('[技能路由提示]');
    expect(tail).not.toContain('[可用技能目录]');
    expect(repo.getMemoryItem('mem-daystart')?.lastAccessedAt).toBe(new Date(nowIso).toISOString());
    expect(repo.getMemoryItem('mem-dropped-by-budget')?.lastAccessedAt).toBeNull();

    store.close();
  });

  it('TM-27 & TM-57: strips all new dynamic context lines and filters expired validTo memories', () => {
    const dirtyUtterance = [
      '[动态运行上下文]',
      '- 当前时间: 2026-12-20T01:30:00+08:00',
      '- 本地时间: 2026-12-20 01:30 周日 (Asia/Shanghai)',
      '- 逻辑今日: 2026-12-19 (换日点 04:00)',
      '- 本周区间: 2026-12-14 ~ 2026-12-20 (周起始: 周一)',
      '- 本周日历: 周一 12-14 · 周六 12-19(今) · 周日 12-20',
      '- 下周日历: 周一 12-21 · 周日 12-27',
      '- 昼夜时段: late_night (深夜/凌晨 (23:00-04:59))',
      '- 情绪状态: neutral',
      '',
      '以后早上 8 点喝一杯温水',
    ].join('\n');

    const sanitized = sanitizeUserUtteranceForMemory(dirtyUtterance);
    expect(sanitized).toBe('以后早上 8 点喝一杯温水');
    expect(sanitized).not.toContain('逻辑今日');
    expect(sanitized).not.toContain('下周日历');

    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const nowIso = '2026-12-20T01:30:00+08:00';

    repo.addMemoryItem({
      id: 'mem-expired-pure',
      memoryType: 'procedural',
      domain: 'soft_commitment',
      title: '上周过期承诺',
      content: '每天早上 8 点背单词 30 分钟',
      validFrom: '2026-12-01',
      validTo: '2026-12-18',
      createdAt: '2026-12-01T00:00:00.000Z',
      lastConfirmedAt: '2026-12-01T00:00:00.000Z',
      importance: 6,
      privacyLevel: 'standard',
    });
    repo.addMemoryItem({
      id: 'mem-logical-today-active',
      memoryType: 'procedural',
      domain: 'soft_commitment',
      title: '逻辑今日有效承诺',
      content: '每天早上 8 点复习单词 20 分钟',
      validFrom: '2026-12-01',
      validTo: '2026-12-19',
      createdAt: '2026-12-01T00:00:00.000Z',
      lastConfirmedAt: '2026-12-01T00:00:00.000Z',
      importance: 6,
      privacyLevel: 'standard',
    });
    repo.addMemoryItem({
      id: 'mem-expired-iso',
      memoryType: 'semantic',
      domain: 'study',
      title: '过期 ISO 记忆',
      content: '每天 9 点做模考卷',
      validFrom: '2026-12-01T00:00:00.000Z',
      validTo: '2026-12-19T12:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      lastConfirmedAt: '2026-12-01T00:00:00.000Z',
      importance: 6,
      privacyLevel: 'standard',
    });

    const tail = buildMemoryTailContext({
      memoryRepo: repo,
      userInput: '早上',
      nowIso,
      dayStartHour: 4,
    });
    expect(tail).not.toContain('上周过期承诺');
    expect(tail).not.toContain('过期 ISO 记忆');
    expect(tail).toContain('逻辑今日有效承诺');

    store.close();
  });

  it('aligns credential detection with shared vendor prefixes/Basic auth/adjacent API keys and escapes extended prompt control tags', () => {
    const blockedSecrets = [
      'nvapi-abcdef1234567890',
      'gsk_abcdef1234567890',
      'xai-abcdef1234567890',
      'hf_abcdef1234567890',
      'pplx-abcdef1234567890',
      'ghu_abcdef12345678901234',
      'ghs_abcdef12345678901234',
      'ghr_abcdef12345678901234',
      'sk-12345678',
      'ds-12345678',
      'tvly-12345678',
      'Basic dXNlcjpwYXNz',
      '请记住我的 API 密钥 gsk_abcdef1234567890',
      '请记住我的 API 密钥 myCustomSecret99',
    ];
    for (const secret of blockedSecrets) {
      expect(containsSensitiveCredential(secret).matched, secret).toBe(true);
    }
    expect(containsSensitiveCredential('Basic information about sleep routine').matched).toBe(false);
    expect(containsSensitiveCredential('管理 API 密钥的笔记').matched).toBe(false);

    const tags = [
      '[无痕对话模式]',
      '[联网状态]',
      '[响应指引]',
      '[回复篇幅与表达风格]',
      '[历史对话结构化摘要]',
      '[用户附带的本机参考资料：x]',
      '<think>a</think>',
      '<｜DSML｜invoke>',
      '<｜｜DSML｜｜function_calls>',
      '</｜DSML｜invoke>',
      '<||DSML||calls>',
      '<antml:invoke name="notes.read">',
      '</antml:function_calls>',
      '<｜tool_call_begin｜>',
      '<|tool_calls_section_end|>',
      '<function_calls>',
      '<invoke>',
      '<tool_result>',
    ];
    for (const tag of tags) {
      expect(containsControlTagBreakout(tag), tag).toBe(true);
      expect(escapeMemoryPromptControlTags(tag), tag).not.toBe(tag);
    }
  });
});
