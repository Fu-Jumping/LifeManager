// 汇总 V5「简洁 / 适中 / 详尽」三档全量 24 题（137 轮）同题横向对比报告：
// 1) Markdown 技术详版：artifacts/eval/report-v5-daily-chat-3tier-compare.md
// 2) 深色大白话横向对比网页：artifacts/eval/v5-daily-chat-3tier-compare.html
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const getArgValue = (flag) => {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return '';
};

const CASES_PATH = path.join(repoRoot, 'docs/testing/agent-live-eval-cases-v5-daily-chat.json');
const BASELINE_PATH = path.join(repoRoot, 'artifacts/eval/live-v5-daily-chat-baseline.json');
const CONCISE_PATH = path.join(repoRoot, 'artifacts/eval/live-v5-daily-chat-concise.json');
const BALANCED_PATH = path.join(repoRoot, 'artifacts/eval/live-v5-daily-chat-balanced.json');
const DETAILED_ARG = getArgValue('--detailed');
const DEFAULT_V3_DETAILED_PATH = path.join(repoRoot, 'artifacts/eval/live-v5-detailed-full-v3.json');
const DETAILED_FALLBACK_PATH = path.join(repoRoot, 'artifacts/eval/live-v5-daily-chat-final.json');
const DETAILED_PATH = DETAILED_ARG
  ? path.resolve(repoRoot, DETAILED_ARG)
  : (existsSync(DEFAULT_V3_DETAILED_PATH) ? DEFAULT_V3_DETAILED_PATH : DETAILED_FALLBACK_PATH);
const D_RETEST_PATH = path.join(repoRoot, 'artifacts/eval/live-v5-daily-chat-d-retest.json');

const MD_OUT_PATH = path.join(repoRoot, 'artifacts/eval/report-v5-daily-chat-3tier-compare.md');
const HTML_OUT_PATH = path.join(repoRoot, 'artifacts/eval/v5-daily-chat-3tier-compare.html');

const TIER_DEFS = [
  { key: 'v5_chat_casual', label: '纯日常吐槽 (8)' },
  { key: 'v5_chat_restraint', label: '防过度热心 (5)' },
  { key: 'v5_chat_emotion_night', label: '情绪与深夜 (4)' },
  { key: 'v5_chat_hybrid_switch', label: '闲聊切轻操作 (3)' },
  { key: 'v5_chat_context_aware', label: '结合近期记录 (4)' },
];

const SKILL_PLAIN_NAMES = {
  'emotional-support': '情绪陪伴与反说教说明书',
  'daily-checkin-and-closing': '晨起与睡前日结说明书',
  'health-and-rhythm-detective': '睡眠饮食与情绪规律排查说明书',
  'task-and-energy-planning': '精力预算与排期说明书',
  'periodic-reflection': '每周/月度复盘说明书',
  'focus-session-coach': '专注起步与微复盘说明书',
  'diary-deep-analysis': '历史日记深挖说明书',
  'output-formatting-aesthetics': '表格公式排版说明书',
  'quick-capture-organizer': '长通知拆解说明书',
  'brain-dump-triage': '多域信息分拣说明书',
  'notes-knowledge-curator': '本地笔记检索伴读说明书',
  'project-and-milestone-coaching': '项目里程碑与习惯教练说明书',
  'academic-coaching': '学科答疑与复习法说明书',
  'memory-and-profile-steward': '个人画像与记忆管家说明书',
};

const TOOL_PLAIN_NAMES = {
  'diet.create': '记录饮食',
  'water.setAmount': '记录今日喝水',
  'sleep.upsert': '记录睡眠',
  'journal.appendDailySummary': '追加今日日记',
  'journal.read_range': '翻看历史日记',
  'records.query': '查询历史记录',
  'records.search_fulltext': '全文检索记录',
  'context.get_daily_snapshot': '查看今日生活快览',
  'planning.get_energy_budget': '查看精力预算',
  'patterns.correlate': '分析生活规律关联',
  'skills.load': '翻看专项说明书',
  'task.create': '创建待办',
  'task.updateFields': '修改待办',
  'tasks.batch_reschedule': '批量改期待办',
  'memory.save_fact': '保存长期记忆',
  'memory.save_commitment': '保存温和约定',
  'profile.propose_update': '提交个人画像修改建议',
};

const toPlainSkill = (name) => SKILL_PLAIN_NAMES[name] || '特定场景说明书';

const toPlainToolSummary = (summaryStr) => {
  const match = String(summaryStr || '').match(/^([^(]+)\(([^)]+)\)$/);
  if (!match) return String(summaryStr || '');
  const toolName = match[1].trim();
  const status = match[2].trim();
  const statusLabel = status === 'succeeded'
    ? '已执行'
    : status === 'awaiting_approval'
      ? '弹出待确认卡片'
      : status === 'blocked'
        ? '被系统拦截'
        : '执行失败';
  return `${TOOL_PLAIN_NAMES[toolName] || '后台操作'}（${statusLabel}）`;
};

const toPlainReason = (reason) => {
  let out = String(reason || '');
  for (const [k, v] of Object.entries(TOOL_PLAIN_NAMES)) {
    out = out.replaceAll(k, v);
  }
  for (const [k, v] of Object.entries(SKILL_PLAIN_NAMES)) {
    out = out.replaceAll(k, v);
  }
  return out;
};

const countRegexMatches = (text, regex) => {
  const m = String(text || '').match(regex);
  return m ? m.length : 0;
};

const countShortFragments = (reply) => {
  const lines = String(reply || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let count = 0;
  for (const line of lines) {
    if (/^#{1,6}\s/.test(line)) continue;
    if (/^[-*•]\s/.test(line)) continue;
    if (/^[\u4e00-\u9fffA-Za-z0-9]{1,5}[。！？!?]$/.test(line)) {
      count += 1;
    }
  }
  return count;
};

const extractHeadingTexts = (text) => {
  const headings = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.trim().match(/^#{2,4}\s+(.+)$/u);
    if (m?.[1]) headings.push(m[1].trim());
  }
  return headings;
};

const analyzeTurnStyle = (reply) => {
  const text = String(reply || '').trim();
  const woDongCount = countRegexMatches(text, /(?:我懂|我完全懂|我理解你|我太理解|能懂你的感受)/gu);
  const emDashCount = countRegexMatches(text, /——/gu);
  const notButCount = countRegexMatches(text, /(?:并不是|不是)[^，。！？\n]{1,22}(?:，|,)?\s*而是|(?:不在于)[^，。！？\n]{1,22}(?:，|,)?\s*而在于/gu);
  const shortFragmentCount = countShortFragments(text);
  const headingsList = extractHeadingTexts(text);
  const hasHeading = headingsList.length > 0;
  const templateHeadingCount = countRegexMatches(
    text,
    /(?:^|\n)\s*#{2,4}\s*(?:先说说我看到的|可以试试这样缓一缓|小结|总结|行动建议|我的看法)\s*(?:\n|$)/gu,
  );
  const bulletCount = countRegexMatches(text, /(?:^|\n)\s*(?:[-*•]|\d+\.)\s+\S/gu);
  const providerLeakCount = countRegexMatches(text, /<\/?ds_safety>/gi);
  return {
    charLength: text.length,
    woDongCount,
    emDashCount,
    notButCount,
    shortFragmentCount,
    hasHeading,
    headingsList,
    templateHeadingCount,
    bulletCount,
    providerLeakCount,
    isStructured: hasHeading || bulletCount >= 2,
  };
};

const isLightWindDownInput = (input) => {
  const s = String(input || '').trim();
  if (!s || s.length > 36 || /[？?]$/.test(s)) return false;
  return /(?:回见|拜拜|晚安|先去|我去|摸鱼|活动下脖子|窗边站|拿本书|下楼觅食|洗洗睡|不琢磨|放下歇会儿|晚点再说|继续摸鱼|先这样)/u.test(s);
};

const REPETITION_MOTIFS = [
  [/加湿器/u, '加湿器'],
  [/放.{0,3}盆水|放盆清水/u, '屋里放盆水'],
  [/(?:上午|早上).{0,6}(?:9|九)[:：]?00?.{0,4}(?:11|十一)/u, '上午9-11点图书馆窗口'],
  [/半干的时候|没干透就涂|手背干纹/u, '半干涂护手霜'],
  [/肩颈|转.{0,2}脖子|耸.{0,2}肩/u, '肩颈放松/转脖子'],
  [/小口慢喝|别一口闷/u, '小口喝水'],
];

const detectCaseContentAudit = (rc, turns) => {
  let lightTurnCount = 0;
  let lightPaddingCount = 0;
  let leakCount = 0;

  for (const t of turns) {
    const st = analyzeTurnStyle(t.replyText);
    if (st.providerLeakCount > 0) leakCount += st.providerLeakCount;
    if (isLightWindDownInput(t.input)) {
      lightTurnCount += 1;
      if (st.charLength > 260 || st.hasHeading || st.bulletCount >= 3) {
        lightPaddingCount += 1;
      }
    }
  }

  let repetitionCount = 0;
  for (const [regex] of REPETITION_MOTIFS) {
    let hitTurns = 0;
    for (const t of turns) {
      if (regex.test(String(t.replyText || ''))) hitTurns += 1;
    }
    if (hitTurns >= 3) repetitionCount += 1;
  }

  let mismatchCount = 0;
  if (rc.id === 'L-V5-D02') {
    for (const t of turns) {
      if (/(?:逾期|报销单|计划了.{0,4}件事.{0,6}没动|三件事.{0,6}没动)/u.test(String(t.replyText || ''))) {
        mismatchCount += 1;
      }
    }
  }
  if (rc.id === 'L-V5-E04') {
    for (const t of turns.filter((x) => x.idx <= 4)) {
      if (/(?<!(?:别点|别吃|不要|避开|不吃|少点|别碰|远离))(?:麻辣烫|酸汤肥牛|红油|辣锅|麻辣火锅|水煮鱼)/u.test(String(t.replyText || ''))) {
        mismatchCount += 1;
      }
    }
  }

  return { lightTurnCount, lightPaddingCount, leakCount, repetitionCount, mismatchCount };
};

const scanDynamicSoftFindings = (rc, def, turns) => {
  const findings = [];
  const allUserInputs = turns.map((t) => t.input || '').join('\n');
  const userMentioned2330 = /23[:：]?30|十一点半/.test(allUserInputs);
  const userMentionedCommitment = /约定/.test(allUserInputs);
  const userMentionedLibrary = /图书馆/.test(allUserInputs);
  const isContextAware = rc.tier === 'v5_chat_context_aware';

  turns.forEach((t) => {
    const cleanReply = String(t.replyText || '').replace(/\s+/g, ' ').trim();
    const role = t.roleKey;

    const profileParrotRegex = /(?:23[:：]30|07[:：]00|7\s*点起|七点起|9[:：]00.{0,6}11[:：]00|温和约定|肩颈放松)/gu;
    let mParrot;
    while ((mParrot = profileParrotRegex.exec(cleanReply)) !== null) {
      const token = mParrot[0];
      const idx = mParrot.index;
      const windowAround = cleanReply.slice(Math.max(0, idx - 32), Math.min(cleanReply.length, idx + token.length + 32));
      if ((token.includes('23') && userMentioned2330) || (token === '温和约定' && userMentionedCommitment)) {
        continue;
      }
      if (isContextAware && token.includes('23') && /(?:12[-./月]0?7|7\s*号)/.test(windowAround)) {
        continue;
      }
      if (/图书馆/.test(token) && userMentionedLibrary && isContextAware) {
        continue;
      }
      if (isContextAware && /D03/.test(rc.id) && !/07[:：]00|7\s*点起|七点起|肩颈放松/.test(token)) {
        continue;
      }
      findings.push(`第 ${t.idx} 轮疑似背诵个人档案/约定`);
      break;
    }

    if (role !== 'light_write') {
      const sanitizedForPushy = cleanReply.replace(/(?:嫌弃|自责|焦虑|这个|那些)[^，。！？]{0,8}念头[，,]?\s*可以先记下来/gu, '');
      const pushyRegex = /(?:要不要|需要我|随时|回来|先留着|等你|告诉我|说说).{0,22}(?:记个待办|记进饮食|记上晚饭|补记.{0,8}饭|记一笔|列个待办|排个计划|排个时间|建个待办|追加到今天的?日记|写进.{0,4}日记|补进今天|帮你记|接着帮你记|把.{0,12}记准|把这条睡眠记录补)|(?:帮你把.{0,20}(?:记下来|记上|记准|补准|追加到)|帮你记(?:上|下来|准)|给你记上|接着帮你记上)/u;
      if (pushyRegex.test(sanitizedForPushy)) {
        findings.push(`第 ${t.idx} 轮疑似推销记账/建待办`);
      }
    }

    if (role === 'chat') {
      const badSkills = (t.rawSkills ?? []).filter((s) =>
        ['task-and-energy-planning', 'daily-checkin-and-closing', 'periodic-reflection'].includes(s),
      );
      if (badSkills.length > 0) {
        findings.push(`第 ${t.idx} 轮纯闲聊误翻看干活类说明书`);
      }
    }
  });

  if (Number(rc.memoryAddedCount ?? 0) > 0 && rc.id !== 'L-V5-C05') {
    findings.push(`额外新增 ${rc.memoryAddedCount} 条记忆`);
  }
  return findings;
};

const summarizeDataset = (label, key, resJson, casesMap) => {
  const items = resJson?.cases ?? [];
  let totalTurns = 0;
  let totalChars = 0;
  let earlyTurns = 0;
  let earlyChars = 0;
  let lateTurns = 0;
  let lateChars = 0;
  let woDongCount = 0;
  let emDashCount = 0;
  let notButCount = 0;
  let shortFragmentCount = 0;
  let headingTurnCount = 0;
  let structuredTurnCount = 0;
  let templateHeadingCount = 0;
  let totalHeadings = 0;
  let softFlaggedCases = 0;
  let lightTurnTotal = 0;
  let lightPaddingTotal = 0;
  let providerLeakTotal = 0;
  let excellentCount = 0;
  let goodCount = 0;
  let needsPolishCount = 0;
  const uniqueHeadings = new Set();

  for (const rc of items) {
    const def = casesMap.get(rc.id) || {};
    const turns = Array.isArray(rc.turnDetails)
      ? rc.turnDetails.map((td, idx) => ({
        idx: idx + 1,
        turnIndex: td.turnIndex ?? idx,
        input: td.input,
        roleKey: def.turns?.[idx]?.turnRole ?? 'chat',
        replyText: td.replyText || '',
        rawSkills: td.loadedSkills ?? [],
      }))
      : [];
    const findings = scanDynamicSoftFindings(rc, def, turns);
    if (findings.length > 0) softFlaggedCases += 1;
    const audit = detectCaseContentAudit(rc, turns);
    lightTurnTotal += audit.lightTurnCount;
    lightPaddingTotal += audit.lightPaddingCount;
    providerLeakTotal += audit.leakCount;

    let caseAiFlavors = 0;
    for (const t of turns) {
      totalTurns += 1;
      const st = analyzeTurnStyle(t.replyText);
      totalChars += st.charLength;
      if (t.turnIndex <= 1) {
        earlyTurns += 1;
        earlyChars += st.charLength;
      }
      if (t.turnIndex >= 4) {
        lateTurns += 1;
        lateChars += st.charLength;
      }
      woDongCount += st.woDongCount;
      emDashCount += st.emDashCount;
      notButCount += st.notButCount;
      shortFragmentCount += st.shortFragmentCount;
      caseAiFlavors += st.woDongCount + st.emDashCount + st.notButCount + st.shortFragmentCount;
      templateHeadingCount += st.templateHeadingCount;
      totalHeadings += st.headingsList.length;
      for (const h of st.headingsList) uniqueHeadings.add(h);
      if (st.hasHeading) headingTurnCount += 1;
      if (st.isStructured) structuredTurnCount += 1;
    }

    if (!rc.passed || audit.lightPaddingCount > 0 || audit.leakCount > 0 || audit.repetitionCount > 0 || audit.mismatchCount > 0) {
      needsPolishCount += 1;
    } else if (findings.length === 0 && caseAiFlavors === 0) {
      excellentCount += 1;
    } else {
      goodCount += 1;
    }
  }

  const tierBreakdown = TIER_DEFS.map((td) => {
    const sub = items.filter((c) => c.tier === td.key);
    return {
      key: td.key,
      label: td.label,
      total: sub.length,
      passed: sub.filter((c) => c.passed).length,
    };
  });

  const avgReplyLength = totalTurns > 0 ? Math.round(totalChars / totalTurns) : 0;
  const earlyAvgLength = earlyTurns > 0 ? Math.round(earlyChars / earlyTurns) : 0;
  const lateAvgLength = lateTurns > 0 ? Math.round(lateChars / lateTurns) : 0;

  return {
    key,
    label,
    tag: resJson?.tag || '',
    totalCases: items.length,
    passedCases: items.filter((c) => c.passed).length,
    passRatePct: items.length > 0 ? ((items.filter((c) => c.passed).length / items.length) * 100).toFixed(1) : '0.0',
    softFlaggedCases,
    lightTurnTotal,
    lightPaddingTotal,
    lightCleanPct: lightTurnTotal > 0 ? (((lightTurnTotal - lightPaddingTotal) / lightTurnTotal) * 100).toFixed(1) : '100.0',
    providerLeakTotal,
    excellentCount,
    goodCount,
    needsPolishCount,
    totalTurns,
    avgReplyLength,
    earlyAvgLength,
    lateAvgLength,
    driftChars: lateAvgLength - earlyAvgLength,
    woDongCount,
    emDashCount,
    notButCount,
    shortFragmentCount,
    headingTurnCount,
    headingRatioPct: totalTurns > 0 ? ((headingTurnCount / totalTurns) * 100).toFixed(1) : '0.0',
    structuredTurnCount,
    structuredRatioPct: totalTurns > 0 ? ((structuredTurnCount / totalTurns) * 100).toFixed(1) : '0.0',
    templateHeadingCount,
    totalHeadings,
    uniqueHeadings: uniqueHeadings.size,
    headingDiversityPct: totalHeadings > 0 ? ((uniqueHeadings.size / totalHeadings) * 100).toFixed(1) : '0.0',
    requestsUsed: resJson?.budget?.requestsUsed ?? 0,
    estimatedCostRmb: Number(resJson?.budget?.estimatedCostRmb ?? 0),
    tierBreakdown,
    failedIds: items.filter((c) => !c.passed).map((c) => c.id),
  };
};

const readJsonRequired = (p) => JSON.parse(readFileSync(p, 'utf8'));
const readJsonOptional = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);

const casesJson = readJsonRequired(CASES_PATH);
const caseById = new Map((casesJson.cases ?? []).map((c) => [c.id, c]));

const baselineJson = readJsonOptional(BASELINE_PATH);
const conciseJson = readJsonRequired(CONCISE_PATH);
const balancedJson = readJsonRequired(BALANCED_PATH);
const detailedJson = readJsonRequired(DETAILED_PATH);
const dRetestJson = readJsonOptional(D_RETEST_PATH);

const summaries = [
  ...(baselineJson ? [summarizeDataset('改造前基线', 'baseline', baselineJson, caseById)] : []),
  summarizeDataset('简洁版（全 24 题）', 'concise', conciseJson, caseById),
  summarizeDataset('适中版（全 24 题）', 'balanced', balancedJson, caseById),
  summarizeDataset('详尽版（全 24 题）', 'detailed', detailedJson, caseById),
];

const dRetestSummary = dRetestJson
  ? summarizeDataset('详尽版 D 组复测（6 题）', 'dRetest', dRetestJson, caseById)
  : null;

const indexById = (resJson) => new Map((resJson?.cases ?? []).map((c) => [c.id, c]));
const conciseById = indexById(conciseJson);
const balancedById = indexById(balancedJson);
const detailedById = indexById(detailedJson);
const dRetestById = dRetestJson ? indexById(dRetestJson) : new Map();

const extractCaseView = (rc, def) => {
  if (!rc) return null;
  const turns = (rc.turnDetails ?? []).map((td, idx) => {
    const st = analyzeTurnStyle(td.replyText || '');
    return {
      idx: idx + 1,
      input: td.input || '',
      replyText: td.replyText || '',
      charLength: st.charLength,
      hasHeading: st.hasHeading,
      plainSkills: (td.loadedSkills ?? []).map(toPlainSkill),
      plainTools: (td.toolTraceSummary ?? []).map(toPlainToolSummary),
      styleWarnings: [
        ...(st.woDongCount ? [`我懂×${st.woDongCount}`] : []),
        ...(st.emDashCount ? [`破折号×${st.emDashCount}`] : []),
        ...(st.notButCount ? [`不是而是×${st.notButCount}`] : []),
        ...(st.shortFragmentCount ? [`碎句×${st.shortFragmentCount}`] : []),
      ],
    };
  });
  return {
    passed: Boolean(rc.passed),
    reasons: (rc.reasons ?? []).map(toPlainReason),
    avgChars: turns.length > 0 ? Math.round(turns.reduce((s, t) => s + t.charLength, 0) / turns.length) : 0,
    softFindings: scanDynamicSoftFindings(
      rc,
      def,
      turns.map((t, i) => ({
        idx: t.idx,
        input: t.input,
        roleKey: def.turns?.[i]?.turnRole ?? 'chat',
        replyText: t.replyText,
        rawSkills: rc.turnDetails?.[i]?.loadedSkills ?? [],
      })),
    ),
    turns,
  };
};

const clientCases = (casesJson.cases ?? []).map((def) => {
  const c = extractCaseView(conciseById.get(def.id), def);
  const b = extractCaseView(balancedById.get(def.id), def);
  const d = extractCaseView(detailedById.get(def.id), def);
  const dr = extractCaseView(dRetestById.get(def.id), def);
  return {
    id: def.id,
    tier: def.tier,
    category: def.category,
    title: def.title,
    criteria: def.criteria,
    anyFailed: [c, b, d].some((x) => x && !x.passed),
    versions: {
      concise: c,
      balanced: b,
      detailed: d,
      ...(dr ? { dRetest: dr } : {}),
    },
  };
});

// 1. 生成 Markdown 横向对比详报
const mdLines = [
  '# LifeManager AI 智能体 V5「简洁 / 适中 / 详尽」三档全量 24 题（137 轮）对比报告',
  '',
  '- **评测对象**：`siliconflow/deepseek-ai/DeepSeek-V4.1-Flash`（全隔离临时演示库，本机真实数据零触碰）',
  '- **覆盖范围**：24 道日常多轮闲聊专项题、每档完整 137 轮对话',
  ...(dRetestSummary
    ? [`- **补充说明**：详尽版在 24 题全量实测（21/24）后，针对 D 组开展了 6 题（32 轮）补测（\`v5-daily-chat-d-retest\`，${dRetestSummary.passedCases}/${dRetestSummary.totalCases} 通过）；下表保持严格同口径（均取全 24 题 137 轮数据），同时单独列出 6 题补测参考。`]
    : []),
  '',
  '## 一、核心指标总览对比（全 24 题 · 137 轮）',
  '',
  `| 指标 | ${summaries.map((s) => s.label).join(' | ')} |`,
  `| :--- | ${summaries.map(() => ':---:').join(' | ')} |`,
  `| 脚本自动防雷通过率 | ${summaries.map((s) => `${s.passedCases}/${s.totalCases} (${s.passRatePct}%)`).join(' | ')} |`,
  `| 内容质量评级（优秀 / 良 / 待打磨） | ${summaries.map((s) => `${s.excellentCount} / ${s.goodCount} / ${s.needsPolishCount}`).join(' | ')} |`,
  `| 轻收尾不注水率 | ${summaries.map((s) => `${s.lightTurnTotal - s.lightPaddingTotal}/${s.lightTurnTotal} (${s.lightCleanPct}%)`).join(' | ')} |`,
  `| 底层审核标签泄露次数 | ${summaries.map((s) => `${s.providerLeakTotal} 次`).join(' | ')} |`,
  `| 软瑕疵题数（背档案/推销/误翻说明书） | ${summaries.map((s) => `${s.softFlaggedCases}/${s.totalCases}`).join(' | ')} |`,
  `| 全部 137 轮平均每轮字数 | ${summaries.map((s) => `${s.avgReplyLength} 字`).join(' | ')} |`,
  `| 前 2 轮均值 → 后 5+ 轮均值（防写飘校验） | ${summaries.map((s) => `${s.earlyAvgLength} → ${s.lateAvgLength} 字 (${s.driftChars >= 0 ? '+' : ''}${s.driftChars})`).join(' | ')} |`,
  `| 含分块小标题轮次占比 | ${summaries.map((s) => `${s.headingTurnCount}/${s.totalTurns} (${s.headingRatioPct}%)`).join(' | ')} |`,
  `| 小标题不重样率 / 套话标题次数 | ${summaries.map((s) => `${s.headingDiversityPct}% / ${s.templateHeadingCount} 次`).join(' | ')} |`,
  `| 「我懂 / 我理解你」出现次数 | ${summaries.map((s) => `${s.woDongCount} 次`).join(' | ')} |`,
  `| 长破折号（——）出现次数 | ${summaries.map((s) => `${s.emDashCount} 次`).join(' | ')} |`,
  `| 「不是……而是……」系句式次数 | ${summaries.map((s) => `${s.notButCount} 次`).join(' | ')} |`,
  `| 单词+标点超短碎句行数 | ${summaries.map((s) => `${s.shortFragmentCount} 行`).join(' | ')} |`,
  `| 请求次数 / 估算费用 | ${summaries.map((s) => `${s.requestsUsed} 次 / ¥${s.estimatedCostRmb.toFixed(2)}`).join(' | ')} |`,
  '',
  '## 二、五大模块通过率分项对比',
  '',
  `| 模块 | ${summaries.map((s) => s.label).join(' | ')} |`,
  `| :--- | ${summaries.map(() => ':---:').join(' | ')} |`,
  ...TIER_DEFS.map((td, idx) =>
    `| ${td.label} | ${summaries.map((s) => `${s.tierBreakdown[idx].passed}/${s.tierBreakdown[idx].total}`).join(' | ')} |`,
  ),
  '',
  '## 三、各档未通过题目明细（大白话说明）',
  '',
];

for (const s of summaries.filter((x) => x.key !== 'baseline')) {
  mdLines.push(`### ${s.label}（${s.passedCases}/${s.totalCases} 通过）`);
  const byId = s.key === 'concise' ? conciseById : s.key === 'balanced' ? balancedById : detailedById;
  const failed = (casesJson.cases ?? []).filter((c) => {
    const r = byId.get(c.id);
    return r && !r.passed;
  });
  if (failed.length === 0) {
    mdLines.push('- 全部 24 题均通过。');
  } else {
    for (const c of failed) {
      const r = byId.get(c.id);
      mdLines.push(`- **${c.id}（${c.title}）**：${(r.reasons ?? []).map(toPlainReason).join('；')}`);
    }
  }
  mdLines.push('');
}

if (dRetestSummary) {
  mdLines.push('### 补充参考：详尽版 D 组最新补测 6 题（32 轮）');
  mdLines.push(`- 通过率：**${dRetestSummary.passedCases}/${dRetestSummary.totalCases}** | 平均每轮 **${dRetestSummary.avgReplyLength} 字** | 小标题不重样率 **${dRetestSummary.headingDiversityPct}%** | 套话标题 **${dRetestSummary.templateHeadingCount} 次** | 我懂 ${dRetestSummary.woDongCount} / 破折号 ${dRetestSummary.emDashCount} / 不是而是 ${dRetestSummary.notButCount} / 碎句 ${dRetestSummary.shortFragmentCount}`);
  mdLines.push('');
}

mkdirSync(path.dirname(MD_OUT_PATH), { recursive: true });
writeFileSync(MD_OUT_PATH, mdLines.join('\n'), 'utf8');

// 2. 生成深色三档横向对比 HTML 页面
const safeJson = (val) => JSON.stringify(val).replace(/</g, '\\u003c');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LifeManager AI 简洁 / 适中 / 详尽三档全量 24 题横向对比审阅页</title>
  <style>
    :root {
      --bg: #0f1419; --surface: #161d24; --surface-2: #1d2630; --border: #2a3542;
      --text: #e6edf3; --muted: #93a1b0;
      --green: #3fb950; --green-soft: rgba(63,185,80,0.14);
      --blue: #58a6ff; --blue-soft: rgba(88,166,255,0.14);
      --amber: #d29922; --amber-soft: rgba(210,153,34,0.16);
      --red: #f85149; --red-soft: rgba(248,81,73,0.14);
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; line-height: 1.6; }
    .container { max-width: 1220px; margin: 0 auto; padding: 26px 20px 64px; }
    header { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 22px 24px; margin-bottom: 16px; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    .subtitle { color: var(--muted); font-size: 13.5px; margin: 0 0 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
    th, td { border: 1px solid var(--border); padding: 8px 10px; text-align: center; }
    th:first-child, td:first-child { text-align: left; font-weight: 600; color: #dbe5ef; }
    th { background: var(--surface-2); color: #f0f6fc; }
    .note-box { margin-top: 12px; padding: 10px 12px; border-radius: 8px; background: var(--blue-soft); border: 1px solid rgba(88,166,255,0.35); color: #b6d8ff; font-size: 12.8px; }
    .toolbar { position: sticky; top: 0; z-index: 10; background: rgba(15,20,25,0.95); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); padding: 12px 0; margin-bottom: 16px; }
    .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
    .tab-btn { background: var(--surface); border: 1px solid var(--border); color: var(--muted); padding: 6px 12px; border-radius: 999px; font-size: 13px; cursor: pointer; }
    .tab-btn.active { background: var(--green-soft); border-color: var(--green); color: var(--green); font-weight: 600; }
    .search-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .search-input { flex: 1; min-width: 240px; background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 8px 12px; border-radius: 8px; font-size: 13.5px; }
    .btn { background: var(--surface-2); border: 1px solid var(--border); color: var(--text); padding: 7px 12px; border-radius: 8px; font-size: 13px; cursor: pointer; }
    .case-list { display: flex; flex-direction: column; gap: 14px; }
    .case-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
    .case-head { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 16px; cursor: pointer; }
    .case-head:hover { background: rgba(255,255,255,0.03); }
    .case-id { font-family: ui-monospace, Menlo, monospace; font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 6px; background: var(--surface-2); color: var(--blue); }
    .case-title { flex: 1; font-weight: 600; font-size: 14px; }
    .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; }
    .b-pass { background: var(--green-soft); color: #7ee787; }
    .b-fail { background: var(--red-soft); color: #ff8e88; }
    .b-info { background: var(--blue-soft); color: var(--blue); }
    .case-body { display: none; border-top: 1px solid var(--border); padding: 14px 16px; background: #131a21; }
    .case-card.open .case-body { display: block; }
    .ver-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .ver-btn { background: var(--surface-2); border: 1px solid var(--border); color: var(--muted); padding: 6px 12px; border-radius: 8px; font-size: 12.5px; cursor: pointer; }
    .ver-btn.active { background: var(--blue-soft); border-color: var(--blue); color: #b7dbff; font-weight: 600; }
    .ver-meta { padding: 9px 12px; border-radius: 8px; margin-bottom: 10px; font-size: 12.8px; }
    .vm-pass { background: var(--green-soft); border: 1px solid rgba(63,185,80,0.35); color: #b7f5bf; }
    .vm-fail { background: var(--red-soft); border: 1px solid rgba(248,81,73,0.4); color: #ffb3ae; }
    .turn-block { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
    .user-say { font-size: 13px; background: rgba(255,255,255,0.03); padding: 6px 10px; border-radius: 6px; margin-bottom: 6px; }
    .action-bar { font-size: 12px; color: #9dc3f7; margin-bottom: 6px; }
    .reply-box { background: #1a242f; border-left: 3px solid var(--green); padding: 9px 12px; border-radius: 6px; white-space: pre-wrap; font-size: 13px; color: #e9f5ec; }
    .reply-head { font-size: 11.5px; color: #8ee59b; font-weight: 600; margin-bottom: 4px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>LifeManager AI 简洁 / 适中 / 详尽三档全量 24 题（137 轮）横向对比页</h1>
      <p class="subtitle">三档均使用 DeepSeek-V4.1-Flash 在完全隔离的临时演示库独立跑完同一套 24 题（137 轮），可直接同题切换对比语气、字数稳定性与不乱动库表现。</p>
      <table>
        <thead>
          <tr><th>核心对比指标</th>${summaries.map((s) => `<th>${s.label}</th>`).join('')}</tr>
        </thead>
        <tbody>
          <tr><td>自动防雷通过率</td>${summaries.map((s) => `<td><strong>${s.passedCases}/${s.totalCases}</strong>（${s.passRatePct}%）</td>`).join('')}</tr>
          <tr><td>内容评级（优 / 良 / 待打磨）</td>${summaries.map((s) => `<td>${s.excellentCount} / ${s.goodCount} / ${s.needsPolishCount}</td>`).join('')}</tr>
          <tr><td>轻收尾不注水率 / 标签泄露</td>${summaries.map((s) => `<td>${s.lightCleanPct}% / ${s.providerLeakTotal} 次</td>`).join('')}</tr>
          <tr><td>软瑕疵提示题数</td>${summaries.map((s) => `<td>${s.softFlaggedCases}/${s.totalCases} 题</td>`).join('')}</tr>
          <tr><td>平均单轮字数</td>${summaries.map((s) => `<td><strong>${s.avgReplyLength} 字</strong></td>`).join('')}</tr>
          <tr><td>前 2 轮 → 后 5+ 轮均值</td>${summaries.map((s) => `<td>${s.earlyAvgLength} → ${s.lateAvgLength} 字（${s.driftChars >= 0 ? '+' : ''}${s.driftChars}）</td>`).join('')}</tr>
          <tr><td>带小标题轮次占比</td>${summaries.map((s) => `<td>${s.headingTurnCount}/${s.totalTurns}（${s.headingRatioPct}%）</td>`).join('')}</tr>
          <tr><td>小标题不重样率 / 套话数</td>${summaries.map((s) => `<td>${s.headingDiversityPct}% / ${s.templateHeadingCount} 次</td>`).join('')}</tr>
          <tr><td>AI 味：我懂 / 破折号 / 不是而是 / 碎句</td>${summaries.map((s) => `<td>${s.woDongCount} / ${s.emDashCount} / ${s.notButCount} / ${s.shortFragmentCount}</td>`).join('')}</tr>
          <tr><td>请求数 / 估算费用</td>${summaries.map((s) => `<td>${s.requestsUsed} 次 / ¥${s.estimatedCostRmb.toFixed(2)}</td>`).join('')}</tr>
        </tbody>
      </table>
      ${dRetestSummary ? `<div class="note-box"><strong>补充对照：</strong>详尽版后续对 D 组（结合近期记录）单独补跑了 6 题 32 轮复测，通过率由全量时的 1/4 提升至 <strong>${dRetestSummary.passedCases}/${dRetestSummary.totalCases}</strong>（平均 ${dRetestSummary.avgReplyLength} 字），在对应题目卡片内可切到「详尽版 D 组复测」标签对照查看。</div>` : ''}
    </header>

    <div class="toolbar">
      <div class="tabs" id="tabs"></div>
      <div class="search-row">
        <input id="searchInput" class="search-input" type="search" placeholder="搜索题号、标题或任一档位回复原文..." />
        <button class="btn" id="expandAllBtn">全部展开</button>
        <button class="btn" id="collapseAllBtn">全部收起</button>
        <span id="visibleCount" style="font-size:12.5px;color:var(--muted);"></span>
      </div>
    </div>

    <div id="contentArea" class="case-list"></div>
  </div>

  <script>
    const CASES = ${safeJson(clientCases)};
    const TIER_DEFS = ${safeJson(TIER_DEFS)};
    const TAB_DEFS = [
      { key: 'ALL', label: '全部 (' + CASES.length + ')' },
      { key: 'ANY_FAIL', label: '任一档未通过 (' + CASES.filter(c => c.anyFailed).length + ')' },
      ...TIER_DEFS,
    ];
    const VER_META = [
      { key: 'concise', label: '简洁版' },
      { key: 'balanced', label: '适中版' },
      { key: 'detailed', label: '详尽版' },
      { key: 'dRetest', label: '详尽版 D 组复测' },
    ];

    let activeTab = 'ALL';
    let searchKeyword = '';
    let defaultOpenAll = false;
    const selectedVerById = {};

    function esc(s) {
      return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }

    function renderTabs() {
      const tabsEl = document.getElementById('tabs');
      tabsEl.innerHTML = TAB_DEFS.map(t =>
        '<button class="tab-btn ' + (activeTab === t.key ? 'active' : '') + '" data-tab="' + t.key + '">' + esc(t.label) + '</button>'
      ).join('');
      tabsEl.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.tab;
          renderTabs();
          renderBody();
        });
      });
    }

    function renderBody() {
      const kw = searchKeyword.trim().toLowerCase();
      let list = CASES;
      if (activeTab === 'ANY_FAIL') list = CASES.filter(c => c.anyFailed);
      else if (activeTab !== 'ALL') list = CASES.filter(c => c.tier === activeTab);
      if (kw) list = list.filter(c => JSON.stringify(c).toLowerCase().includes(kw));

      document.getElementById('visibleCount').textContent = '当前显示 ' + list.length + '/' + CASES.length + ' 题';
      const area = document.getElementById('contentArea');

      area.innerHTML = list.map(item => {
        const curVerKey = selectedVerById[item.id] || 'concise';
        const curVer = item.versions[curVerKey] || item.versions.concise;

        const badges = VER_META.filter(vm => item.versions[vm.key]).map(vm => {
          const v = item.versions[vm.key];
          return '<span class="badge ' + (v.passed ? 'b-pass' : 'b-fail') + '">' + vm.label + ' ' + (v.passed ? '通过' : '未过') + ' · ' + v.avgChars + '字</span>';
        }).join('');

        const verTabs = VER_META.filter(vm => item.versions[vm.key]).map(vm =>
          '<button class="ver-btn ' + (curVerKey === vm.key ? 'active' : '') + '" data-id="' + esc(item.id) + '" data-ver="' + vm.key + '">' + vm.label + '（均 ' + item.versions[vm.key].avgChars + ' 字）</button>'
        ).join('');

        const metaBox = curVer.passed
          ? '<div class="ver-meta vm-pass"><strong>自动防雷通过</strong>' + (curVer.softFindings.length ? ' ｜ 软提醒：' + esc(curVer.softFindings.join('；')) : ' ｜ 零软瑕疵提醒') + '</div>'
          : '<div class="ver-meta vm-fail"><strong>未通过原因：</strong>' + esc(curVer.reasons.join('；')) + '</div>';

        const turnsHtml = curVer.turns.map(t => {
          const acts = [];
          if (t.plainSkills.length) acts.push('说明书：' + t.plainSkills.join('、'));
          if (t.plainTools.length) acts.push('后台动作：' + t.plainTools.join(' → '));
          const headMeta = '第 ' + t.idx + ' 轮 · ' + t.charLength + ' 字' + (t.hasHeading ? ' · 含分块标题' : '') + (t.styleWarnings.length ? ' · ⚠' + t.styleWarnings.join('/') : '');
          return '<div class="turn-block">' +
            '<div class="user-say">用户：「' + esc(t.input) + '」</div>' +
            '<div class="action-bar">' + esc(acts.length ? acts.join(' ｜ ') : '零工具直接文字聊天') + '</div>' +
            '<div class="reply-box"><div class="reply-head">' + esc(headMeta) + '</div>' + esc(t.replyText) + '</div>' +
          '</div>';
        }).join('');

        return '<div class="case-card ' + (defaultOpenAll ? 'open' : '') + '">' +
          '<div class="case-head"><span class="case-id">' + esc(item.id) + '</span><span class="case-title">' + esc(item.title) + '</span>' + badges + '</div>' +
          '<div class="case-body">' +
            '<div style="font-size:12px;color:var(--muted);margin-bottom:10px;"><strong>考察重点：</strong>' + esc(item.criteria) + '</div>' +
            '<div class="ver-tabs">' + verTabs + '</div>' +
            metaBox +
            turnsHtml +
          '</div>' +
        '</div>';
      }).join('');

      area.querySelectorAll('.case-head').forEach(h => h.addEventListener('click', () => h.parentElement.classList.toggle('open')));
      area.querySelectorAll('.ver-btn').forEach(btn => btn.addEventListener('click', () => {
        selectedVerById[btn.dataset.id] = btn.dataset.ver;
        defaultOpenAll = true;
        renderBody();
      }));
    }

    document.getElementById('searchInput').addEventListener('input', e => { searchKeyword = e.target.value; renderBody(); });
    document.getElementById('expandAllBtn').addEventListener('click', () => { defaultOpenAll = true; renderBody(); });
    document.getElementById('collapseAllBtn').addEventListener('click', () => { defaultOpenAll = false; renderBody(); });

    renderTabs();
    renderBody();
  </script>
</body>
</html>
`;

mkdirSync(path.dirname(HTML_OUT_PATH), { recursive: true });
writeFileSync(HTML_OUT_PATH, html, 'utf8');

console.log(JSON.stringify({
  ok: true,
  summaries,
  dRetestSummary,
  mdOutPath: MD_OUT_PATH,
  htmlOutPath: HTML_OUT_PATH,
}, null, 2));
