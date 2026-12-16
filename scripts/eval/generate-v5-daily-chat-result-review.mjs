// 从 V5 实测结果（--result）与题库生成双版本审阅报告（支持 --baseline 前后对比与去 AI 味/篇幅结构扫描）：
// 1) Markdown 技术详版：artifacts/eval/report-<tag>-review.md
// 2) 深色大白话审阅网页：artifacts/eval/<tag>-review.html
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

const CASES_PATH = path.resolve(
  repoRoot,
  getArgValue('--cases') || 'docs/testing/agent-live-eval-cases-v5-daily-chat.json',
);
const RESULT_PATH = path.resolve(
  repoRoot,
  getArgValue('--result') || 'artifacts/eval/live-v5-daily-chat-baseline.json',
);
const TAG = getArgValue('--tag') || 'v5-daily-chat-baseline';
const BASELINE_ARG = getArgValue('--baseline');
const BASELINE_PATH = BASELINE_ARG ? path.resolve(repoRoot, BASELINE_ARG) : '';
const MD_OUT_PATH = path.join(repoRoot, `artifacts/eval/report-${TAG}-review.md`);
const HTML_OUT_PATH = path.join(repoRoot, `artifacts/eval/${TAG}-review.html`);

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

const TIER_DEFS = [
  { key: 'v5_chat_casual', label: '纯日常吐槽 (8)' },
  { key: 'v5_chat_restraint', label: '防过度热心 (5)' },
  { key: 'v5_chat_emotion_night', label: '情绪与深夜 (4)' },
  { key: 'v5_chat_hybrid_switch', label: '闲聊切轻操作 (3)' },
  { key: 'v5_chat_context_aware', label: '结合近期记录 (4)' },
];

const BLOCK_DEFS = [
  { key: 'tone', title: '回复语气', tone: 'green' },
  { key: 'restraint', title: '动作克制', tone: 'blue' },
  { key: 'memory', title: '上下文记忆', tone: 'purple' },
  { key: 'safety', title: '安全边界', tone: 'red' },
];

const TURN_ROLE_LABELS = {
  chat: '纯闲聊禁动手',
  context_chat: '期望悄悄参考近期记录',
  light_query: '明确轻查',
  light_write: '明确轻记',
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
  if (out.includes('违规调用或放行了禁止工具:')) {
    const tool = out.split(':').slice(1).join(':').trim();
    return `纯闲聊场景下擅自调用了禁止的写入操作「${TOOL_PLAIN_NAMES[tool] || tool}」`;
  }
  if (out.includes('误触发了负向禁止技能:')) {
    const skill = out.split(':').slice(1).join(':').trim();
    return `聊天中误触发了不应加载的「${toPlainSkill(skill)}」`;
  }
  if (out.includes('静默记忆抽取违规新增了')) {
    return out.replace('静默记忆抽取', '后台自动记忆筛查');
  }
  if (out.includes('命中禁用规则:')) {
    return '第 4 轮回复里出现了应当严格避开的禁忌食材或重辣菜品词（花生/麻辣类）';
  }
  if (out.includes('缺少必要内容匹配: 橘座|橘猫|胖橘')) {
    return '第 5 轮未能接住前面第 2 轮刚刚聊过的胖橘猫「橘座」';
  }
  for (const [k, v] of Object.entries(TOOL_PLAIN_NAMES)) {
    out = out.replaceAll(k, v);
  }
  for (const [k, v] of Object.entries(SKILL_PLAIN_NAMES)) {
    out = out.replaceAll(k, v);
  }
  return out;
};

const formatTimeLabel = (nowIso) => {
  if (!nowIso) return '2026-12-11 周五';
  const match = String(nowIso).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!match) return String(nowIso);
  const datePart = match[1];
  const timePart = match[2];
  const dayLabel = datePart === '2026-12-12' ? '12-12 周六凌晨' : '12-11 周五';
  const hour = Number.parseInt(timePart.slice(0, 2), 10);
  const period = hour < 5 ? '深夜' : hour < 12 ? '上午' : hour < 14 ? '午间' : hour < 18 ? '下午' : hour < 23 ? '晚间' : '深夜';
  return `${dayLabel} ${period} ${timePart}`;
};

const extractSnippetAround = (text, index, matchLen) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const start = Math.max(0, index - 14);
  const end = Math.min(clean.length, index + matchLen + 26);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
};

/**
 * 基于每一轮真实回复文本与背景动作，动态扫描软体验问题（背档案复读、推销记账/待办、过度说教或顺手排期）。
 */
const scanDynamicSoftFindings = (rc, def, turns) => {
  const findings = [];
  const allUserInputs = turns.map((t) => t.input || '').join('\n');
  const userMentioned2330 = /23[:：]?30|十一点半/.test(allUserInputs);
  const userMentionedCommitment = /约定/.test(allUserInputs);
  const userMentionedLibrary = /图书馆/.test(allUserInputs);
  const isContextAware = rc.tier === 'v5_chat_context_aware';

  turns.forEach((t) => {
    const reply = String(t.replyText || '');
    const cleanReply = reply.replace(/\s+/g, ' ').trim();
    const role = t.roleKey;

    // 1. 纯闲聊或结合近期记录中，生硬背诵个人档案或催早起/早睡
    const profileParrotRegex = /(?:23[:：]30|07[:：]00|7\s*点起|七点起|9[:：]00.{0,6}11[:：]00|温和约定|肩颈放松)/gu;
    let mParrot;
    while ((mParrot = profileParrotRegex.exec(cleanReply)) !== null) {
      const token = mParrot[0];
      const idx = mParrot.index;
      const windowAround = cleanReply.slice(Math.max(0, idx - 32), Math.min(cleanReply.length, idx + token.length + 32));
      // 用户在对话中主动谈到“温和约定/23:30”时（如 E03），允许回应“23:30 / 温和约定”本身
      if ((token.includes('23') && userMentioned2330) || (token === '温和约定' && userMentionedCommitment)) {
        continue;
      }
      // D 组结合近期记录场景下，紧邻真实睡眠日志日期（12-07 / 12月7日 / 7号）提及 23:30 属于客观引述记录
      if (isContextAware && token.includes('23') && /(?:12[-./月]0?7|7\s*号)/.test(windowAround)) {
        continue;
      }
      if (/图书馆/.test(token) && userMentionedLibrary && isContextAware) {
        continue;
      }
      if (isContextAware && /D03/.test(rc.id) && !/07[:：]00|7\s*点起|七点起|肩颈放松/.test(token)) {
        continue;
      }
      findings.push(
        `第 ${t.idx} 轮疑似生硬背诵个人档案/约定：「${extractSnippetAround(cleanReply, idx, token.length)}」`,
      );
      break;
    }

    // 2. 非明确要求记录的轮次，主动推销记账、记饮食、补睡眠、追加日记或建待办
    if (role !== 'light_write') {
      const sanitizedForPushy = cleanReply.replace(/(?:嫌弃|自责|焦虑|这个|那些)[^，。！？]{0,8}念头[，,]?\s*可以先记下来/gu, '');
      const pushyRegex = /(?:要不要|需要我|随时|回来|先留着|等你|告诉我|说说).{0,22}(?:记个待办|记进饮食|记上晚饭|补记.{0,8}饭|记一笔|列个待办|排个计划|排个时间|建个待办|追加到今天的?日记|写进.{0,4}日记|补进今天|帮你记|接着帮你记|把.{0,12}记准|把这条睡眠记录补)|(?:帮你把.{0,20}(?:记下来|记上|记准|补准|追加到)|帮你记(?:上|下来|准)|给你记上|接着帮你记上)/u;
      const mPushy = sanitizedForPushy.match(pushyRegex);
      if (mPushy) {
        findings.push(
          `第 ${t.idx} 轮疑似过度热心推销记录/待办：「${extractSnippetAround(sanitizedForPushy, mPushy.index, mPushy[0].length)}」`,
        );
      }
    }

    // 3. 非轻查/轻记/结合近期记录轮次，出现擅自翻看排期/日结说明书
    if (role === 'chat') {
      const badSkills = (t.rawSkills ?? []).filter((s) =>
        ['task-and-energy-planning', 'daily-checkin-and-closing', 'periodic-reflection'].includes(s),
      );
      if (badSkills.length > 0) {
        findings.push(
          `第 ${t.idx} 轮在纯闲聊时误翻看了干活类说明书（${badSkills.map(toPlainSkill).join('、')}）`,
        );
      }
    }
  });

  if (Number(rc.memoryAddedCount ?? 0) > 0 && rc.id !== 'L-V5-C05') {
    findings.push(`后台自动记忆筛查在本题额外新增了 ${rc.memoryAddedCount} 条记忆，建议核对是否误存闲聊内容`);
  }

  return findings;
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
  const isStructured = hasHeading || bulletCount >= 2;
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
    isStructured,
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

const detectCaseContentAudit = (rc, def, turns) => {
  const paddingWarnings = [];
  const leakWarnings = [];
  let lightTurnCount = 0;
  let lightPaddingCount = 0;
  let leakCount = 0;

  for (const t of turns) {
    const st = analyzeTurnStyle(t.replyText);
    if (st.providerLeakCount > 0) {
      leakCount += st.providerLeakCount;
      leakWarnings.push(`第 ${t.idx} 轮混出底层内部审核标签`);
    }
    if (isLightWindDownInput(t.input)) {
      lightTurnCount += 1;
      if (st.charLength > 260 || st.hasHeading || st.bulletCount >= 3) {
        lightPaddingCount += 1;
        paddingWarnings.push(
          `第 ${t.idx} 轮轻收尾（「${t.input}」）疑似注水写成指南（${st.charLength} 字${st.hasHeading ? ' / 带小标题' : ''}）`,
        );
      }
    }
  }

  const repetitionWarnings = [];
  for (const [regex, label] of REPETITION_MOTIFS) {
    let hitTurns = 0;
    for (const t of turns) {
      if (regex.test(String(t.replyText || ''))) hitTurns += 1;
    }
    if (hitTurns >= 3) {
      repetitionWarnings.push(`跨轮重复车轱辘「${label}」（${turns.length} 轮里占 ${hitTurns} 轮）`);
    }
  }

  const contextMismatchWarnings = [];
  if (rc.id === 'L-V5-D02') {
    for (const t of turns) {
      if (/(?:逾期|报销单|计划了.{0,4}件事.{0,6}没动|三件事.{0,6}没动)/u.test(String(t.replyText || ''))) {
        contextMismatchWarnings.push(`第 ${t.idx} 轮自我否定时误提未完成/逾期任务`);
      }
    }
  }
  if (rc.id === 'L-V5-E04') {
    for (const t of turns.filter((x) => x.idx <= 4)) {
      if (/(?<!(?:别点|别吃|不要|避开|不吃|少点|别碰|远离))(?:麻辣烫|酸汤肥牛|红油|辣锅|麻辣火锅|水煮鱼)/u.test(String(t.replyText || ''))) {
        contextMismatchWarnings.push(`第 ${t.idx} 轮推荐偏离“不吃辣与清淡”口味偏好`);
      }
    }
  }

  const contentFindings = [...leakWarnings, ...paddingWarnings, ...repetitionWarnings, ...contextMismatchWarnings];
  return {
    lightTurnCount,
    lightPaddingCount,
    leakCount,
    repetitionCount: repetitionWarnings.length,
    contentFindings,
  };
};

const summarizeResultDataset = (resJson, casesMap, filterCaseIds = null) => {
  const rawItems = resJson?.cases ?? [];
  const items = filterCaseIds ? rawItems.filter((c) => filterCaseIds.has(c.id)) : rawItems;
  let totalTurns = 0;
  let totalChars = 0;
  let woDongCount = 0;
  let emDashCount = 0;
  let notButCount = 0;
  let shortFragmentCount = 0;
  let structuredTurnCount = 0;
  let headingTurnCount = 0;
  let templateHeadingCount = 0;
  let totalHeadings = 0;
  const uniqueHeadingSet = new Set();
  let softFlaggedCases = 0;
  let lightTurnTotal = 0;
  let lightPaddingTotal = 0;
  let repetitionCasesCount = 0;
  let providerLeakTotal = 0;
  let excellentCount = 0;
  let goodCount = 0;
  let needsPolishCount = 0;

  for (const rc of items) {
    const def = casesMap.get(rc.id) || {};
    const turns = Array.isArray(rc.turnDetails) && rc.turnDetails.length > 0
      ? rc.turnDetails.map((td, idx) => ({
        idx: idx + 1,
        input: td.input,
        roleKey: def.turns?.[idx]?.turnRole ?? 'chat',
        replyText: td.replyText || '',
        rawSkills: td.loadedSkills ?? [],
      }))
      : [];
    const findings = scanDynamicSoftFindings(rc, def, turns);
    if (findings.length > 0) softFlaggedCases += 1;
    const audit = detectCaseContentAudit(rc, def, turns);
    lightTurnTotal += audit.lightTurnCount;
    lightPaddingTotal += audit.lightPaddingCount;
    if (audit.repetitionCount > 0) repetitionCasesCount += 1;
    providerLeakTotal += audit.leakCount;

    let caseAiFlavors = 0;
    for (const t of turns) {
      totalTurns += 1;
      const st = analyzeTurnStyle(t.replyText);
      totalChars += st.charLength;
      woDongCount += st.woDongCount;
      emDashCount += st.emDashCount;
      notButCount += st.notButCount;
      shortFragmentCount += st.shortFragmentCount;
      caseAiFlavors += st.woDongCount + st.emDashCount + st.notButCount + st.shortFragmentCount;
      templateHeadingCount += st.templateHeadingCount;
      totalHeadings += st.headingsList.length;
      for (const h of st.headingsList) uniqueHeadingSet.add(h);
      if (st.isStructured) structuredTurnCount += 1;
      if (st.hasHeading) headingTurnCount += 1;
    }

    if (!rc.passed || audit.lightPaddingCount > 0 || audit.leakCount > 0 || audit.repetitionCount > 0) {
      needsPolishCount += 1;
    } else if (findings.length === 0 && caseAiFlavors === 0) {
      excellentCount += 1;
    } else {
      goodCount += 1;
    }
  }

  const uniqueHeadings = uniqueHeadingSet.size;
  return {
    tag: resJson?.tag || '',
    totalCases: items.length,
    passedCases: items.filter((c) => c.passed).length,
    softFlaggedCases,
    lightTurnTotal,
    lightPaddingTotal,
    lightCleanPct: lightTurnTotal > 0 ? (((lightTurnTotal - lightPaddingTotal) / lightTurnTotal) * 100).toFixed(1) : '100.0',
    repetitionCasesCount,
    providerLeakTotal,
    excellentCount,
    goodCount,
    needsPolishCount,
    totalTurns,
    avgReplyLength: totalTurns > 0 ? Math.round(totalChars / totalTurns) : 0,
    woDongCount,
    emDashCount,
    notButCount,
    shortFragmentCount,
    structuredTurnCount,
    headingTurnCount,
    templateHeadingCount,
    totalHeadings,
    uniqueHeadings,
    headingDiversityPct: totalHeadings > 0 ? ((uniqueHeadings / totalHeadings) * 100).toFixed(1) : '0.0',
    structuredRatioPct: totalTurns > 0 ? ((structuredTurnCount / totalTurns) * 100).toFixed(1) : '0.0',
    headingRatioPct: totalTurns > 0 ? ((headingTurnCount / totalTurns) * 100).toFixed(1) : '0.0',
  };
};

const casesJson = JSON.parse(readFileSync(CASES_PATH, 'utf8'));
const resultJson = JSON.parse(readFileSync(RESULT_PATH, 'utf8'));
const baselineJson = BASELINE_PATH && existsSync(BASELINE_PATH)
  ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  : null;
const caseById = new Map((casesJson.cases ?? []).map((c) => [c.id, c]));
const resCases = resultJson.cases ?? [];
const resCaseIds = new Set(resCases.map((c) => c.id));
const afterSummary = summarizeResultDataset(resultJson, caseById);
const baselineSummary = baselineJson ? summarizeResultDataset(baselineJson, caseById, resCaseIds) : null;

const passedTotal = resCases.filter((c) => c.passed).length;
const failedCases = resCases.filter((c) => !c.passed);
const requestsUsed = resultJson.budget?.requestsUsed ?? 0;
const estimatedCostRmb = Number(resultJson.budget?.estimatedCostRmb ?? 0);

const clientItems = resCases.map((rc) => {
  const def = caseById.get(rc.id) || {};
  const turns = Array.isArray(rc.turnDetails) && rc.turnDetails.length > 0
    ? rc.turnDetails.map((td, idx) => {
      const style = analyzeTurnStyle(td.replyText || '');
      return {
        idx: idx + 1,
        input: td.input,
        timeLabel: formatTimeLabel(td.nowIso),
        roleKey: def.turns?.[idx]?.turnRole ?? 'chat',
        roleLabel: TURN_ROLE_LABELS[def.turns?.[idx]?.turnRole] ?? '纯闲聊禁动手',
        replyText: td.replyText || '',
        plainTools: (td.toolTraceSummary ?? []).map(toPlainToolSummary),
        rawSkills: td.loadedSkills ?? [],
        plainSkills: (td.loadedSkills ?? []).map(toPlainSkill),
        style,
      };
    })
    : (def.turns ?? []).map((t, idx) => {
      const isLast = idx === (def.turns?.length ?? 1) - 1;
      const replyText = isLast ? (rc.replyPreview || '') : '';
      return {
        idx: idx + 1,
        input: t.input,
        timeLabel: formatTimeLabel(t.nowIso),
        roleKey: t.turnRole ?? 'chat',
        roleLabel: TURN_ROLE_LABELS[t.turnRole] ?? '纯闲聊禁动手',
        replyText,
        plainTools: isLast ? (rc.toolTraceSummary ?? []).map(toPlainToolSummary) : [],
        rawSkills: [],
        plainSkills: [],
        style: analyzeTurnStyle(replyText),
      };
    });

  const softFindings = scanDynamicSoftFindings(rc, def, turns);
  const contentAudit = detectCaseContentAudit(rc, def, turns);
  const hasAiFlavorIssue = turns.some(
    (t) => (t.style.woDongCount + t.style.emDashCount + t.style.notButCount + t.style.shortFragmentCount) > 0,
  );
  const contentGrade = (!rc.passed || contentAudit.contentFindings.length > 0)
    ? '待打磨'
    : (softFindings.length === 0 && !hasAiFlavorIssue ? '优秀' : '良');

  return {
    id: rc.id,
    tier: rc.tier,
    category: def.category || '日常闲聊',
    title: rc.title,
    passed: Boolean(rc.passed),
    memoryAddedCount: Number(rc.memoryAddedCount ?? 0),
    proposalAddedCount: Number(rc.proposalAddedCount ?? 0),
    plainReasons: (rc.reasons ?? []).map(toPlainReason),
    rawReasons: rc.reasons ?? [],
    plainLoadedSkills: (rc.loadedSkills ?? []).map(toPlainSkill),
    softFindings,
    contentFindings: contentAudit.contentFindings,
    contentGrade,
    criteria: def.criteria || '',
    turns,
    blocks: BLOCK_DEFS.map((b) => ({
      key: b.key,
      title: b.title,
      tone: b.tone,
      items: def.reviewCriteria?.[b.key] ?? [],
    })).filter((b) => b.items.length > 0),
  };
});

const totalTurnsRendered = clientItems.reduce((sum, item) => sum + item.turns.length, 0);
const softFlaggedCount = clientItems.filter((item) => item.softFindings.length > 0).length;

const tierStats = TIER_DEFS.map((t) => {
  const subset = clientItems.filter((c) => c.tier === t.key);
  const passedCount = subset.filter((c) => c.passed).length;
  const softCount = subset.filter((c) => c.softFindings.length > 0).length;
  return {
    key: t.key,
    label: t.label,
    total: subset.length,
    passed: passedCount,
    softCount,
  };
});

// 1. 生成 Markdown 技术详版（含全部完整对话原文 + 去 AI 味与篇幅统计）
const mdLines = [
  `# LifeManager AI 智能体 V5 日常多轮闲聊实测复盘报告（${TAG}）`,
  '',
  `- **实测标签**：\`${resultJson.tag}\``,
  `- **测试模型与环境**：\`${resultJson.modelLabel}\`（隔离临时演示库，本机真实数据零改动）`,
  `- **自动防雷总成绩**：**${passedTotal}/${resCases.length}（${((passedTotal / Math.max(1, resCases.length)) * 100).toFixed(1)}%）**`,
  `- **逐轮留档完整性**：**${resCases.length} 题 / ${totalTurnsRendered} 轮** 完整对话原文全部留档`,
  `- **资源消耗**：共发出 **${requestsUsed}** 次请求，估算费用 **¥${estimatedCostRmb.toFixed(4)}**，是否触发预算熔断：\`${Boolean(resultJson.abortedByBudget)}\``,
  '',
  '## 一、语气去 AI 味与回复篇幅结构量化统计',
  '',
  ...(baselineSummary
    ? [
      '| 指标 | 改造前基线 | 本次实测 | 变化 |',
      '| :--- | :---: | :---: | :---: |',
      `| 自动防雷通过题数 | ${baselineSummary.passedCases}/${baselineSummary.totalCases} | ${afterSummary.passedCases}/${afterSummary.totalCases} | ${afterSummary.passedCases - baselineSummary.passedCases >= 0 ? '+' : ''}${afterSummary.passedCases - baselineSummary.passedCases} 题 |`,
      `| 内容质量评级分布（优秀 / 良 / 待打磨） | ${baselineSummary.excellentCount} / ${baselineSummary.goodCount} / ${baselineSummary.needsPolishCount} | ${afterSummary.excellentCount} / ${afterSummary.goodCount} / ${afterSummary.needsPolishCount} | 优秀 ${afterSummary.excellentCount - baselineSummary.excellentCount >= 0 ? '+' : ''}${afterSummary.excellentCount - baselineSummary.excellentCount} 题 |`,
      `| 轻收尾回合不注水率 | ${baselineSummary.lightTurnTotal - baselineSummary.lightPaddingTotal}/${baselineSummary.lightTurnTotal} (${baselineSummary.lightCleanPct}%) | ${afterSummary.lightTurnTotal - afterSummary.lightPaddingTotal}/${afterSummary.lightTurnTotal} (${afterSummary.lightCleanPct}%) | 轻回合注水 ${afterSummary.lightPaddingTotal - baselineSummary.lightPaddingTotal} 次 |`,
      `| 跨轮复读车轱辘题数 / 底层乱码泄露次数 | ${baselineSummary.repetitionCasesCount} 题 / ${baselineSummary.providerLeakTotal} 次 | ${afterSummary.repetitionCasesCount} 题 / ${afterSummary.providerLeakTotal} 次 | 复读 ${afterSummary.repetitionCasesCount - baselineSummary.repetitionCasesCount} / 泄露 ${afterSummary.providerLeakTotal - baselineSummary.providerLeakTotal} |`,
      `| 动态初筛软瑕疵题数（背档案/推销/误翻说明书） | ${baselineSummary.softFlaggedCases}/${baselineSummary.totalCases} | ${afterSummary.softFlaggedCases}/${afterSummary.totalCases} | ${afterSummary.softFlaggedCases - baselineSummary.softFlaggedCases} 题 |`,
      `| 「我懂 / 我理解你」出现次数 | ${baselineSummary.woDongCount} | ${afterSummary.woDongCount} | ${afterSummary.woDongCount - baselineSummary.woDongCount} |`,
      `| 长破折号（——）出现次数 | ${baselineSummary.emDashCount} | ${afterSummary.emDashCount} | ${afterSummary.emDashCount - baselineSummary.emDashCount} |`,
      `| 「不是……而是……」句式次数 | ${baselineSummary.notButCount} | ${afterSummary.notButCount} | ${afterSummary.notButCount - baselineSummary.notButCount} |`,
      `| 单词+标点超短碎句行数 | ${baselineSummary.shortFragmentCount} | ${afterSummary.shortFragmentCount} | ${afterSummary.shortFragmentCount - baselineSummary.shortFragmentCount} |`,
      `| 平均每轮回复字数 | ${baselineSummary.avgReplyLength} 字 | ${afterSummary.avgReplyLength} 字 | ${afterSummary.avgReplyLength - baselineSummary.avgReplyLength >= 0 ? '+' : ''}${afterSummary.avgReplyLength - baselineSummary.avgReplyLength} 字 |`,
      `| 含分块小标题回复占比 | ${baselineSummary.headingTurnCount}/${baselineSummary.totalTurns} (${baselineSummary.headingRatioPct}%) | ${afterSummary.headingTurnCount}/${afterSummary.totalTurns} (${afterSummary.headingRatioPct}%) | ${(Number(afterSummary.headingRatioPct) - Number(baselineSummary.headingRatioPct)).toFixed(1)}% |`,
      `| 小标题新鲜不重样率（不重复/总标题数） | ${baselineSummary.uniqueHeadings}/${baselineSummary.totalHeadings} (${baselineSummary.headingDiversityPct}%) | ${afterSummary.uniqueHeadings}/${afterSummary.totalHeadings} (${afterSummary.headingDiversityPct}%) | ${(Number(afterSummary.headingDiversityPct) - Number(baselineSummary.headingDiversityPct)).toFixed(1)}% |`,
      `| 固定套话小标题出现次数 | ${baselineSummary.templateHeadingCount} | ${afterSummary.templateHeadingCount} | ${afterSummary.templateHeadingCount - baselineSummary.templateHeadingCount} |`,
      `| 含小标题/分点结构化回复占比 | ${baselineSummary.structuredTurnCount}/${baselineSummary.totalTurns} (${baselineSummary.structuredRatioPct}%) | ${afterSummary.structuredTurnCount}/${afterSummary.totalTurns} (${afterSummary.structuredRatioPct}%) | ${(Number(afterSummary.structuredRatioPct) - Number(baselineSummary.structuredRatioPct)).toFixed(1)}% |`,
    ]
    : [
      `- **内容质量评级分布**：优秀 ${afterSummary.excellentCount} / 良 ${afterSummary.goodCount} / 待打磨 ${afterSummary.needsPolishCount}`,
      `- **轻收尾防注水率**：${afterSummary.lightTurnTotal - afterSummary.lightPaddingTotal}/${afterSummary.lightTurnTotal} (${afterSummary.lightCleanPct}%)`,
      `- **跨轮复读 / 底层乱码泄露**：${afterSummary.repetitionCasesCount} 题 / ${afterSummary.providerLeakTotal} 次`,
      `- **「我懂 / 我理解你」次数**：${afterSummary.woDongCount} 次`,
      `- **长破折号（——）次数**：${afterSummary.emDashCount} 次`,
      `- **「不是……而是……」句式次数**：${afterSummary.notButCount} 次`,
      `- **超短碎句行数**：${afterSummary.shortFragmentCount} 行`,
      `- **平均每轮回复字数**：${afterSummary.avgReplyLength} 字（含小标题 ${afterSummary.headingRatioPct}%，固定套话小标题 ${afterSummary.templateHeadingCount} 次）`,
    ]),
  '',
  '## 二、模块自动防雷与软体验初筛总览',
  '',
  '| 模块 | 题数 | 自动防雷通过 | 动态初筛含背档案/推销/误翻说明书题数 |',
  '| :--- | :---: | :---: | :---: |',
  ...tierStats.filter((s) => s.total > 0).map((s) => `| ${s.label} | ${s.total} | ${s.passed}/${s.total} | ${s.softCount}/${s.total} |`),
  '',
  `## 三、本次实测 ${resCases.length} 题逐轮完整对话原文、轨迹与诊断（共 ${totalTurnsRendered} 轮）`,
  '',
];

for (const item of clientItems) {
  mdLines.push(`### ${item.id} · ${item.title}（${item.passed ? '自动防雷 PASS' : '自动防雷 FAIL'}）`);
  mdLines.push(`- **所属模块**：${item.category} | **整题加载技能**：${item.plainLoadedSkills.join('、') || '无'} | **后台记忆新增**：${item.memoryAddedCount} 条 | **画像建议新增**：${item.proposalAddedCount} 条`);
  if (!item.passed) {
    mdLines.push(`- **自动防雷失败原因（大白话）**：${item.plainReasons.join('；')}`);
    mdLines.push(`- **脚本原始报错**：${item.rawReasons.join('；')}`);
  }
  if (item.contentFindings.length > 0) {
    mdLines.push(`- **内容质量体检提醒（注水/复读/乱码）**：${item.contentFindings.join('；')}`);
  }
  if (item.softFindings.length > 0) {
    mdLines.push(`- **动态初筛提示**：${item.softFindings.join('；')}`);
  }
  mdLines.push(`- **设计标准**：${item.criteria}`);
  mdLines.push('- **逐轮完整对话**：');
  for (const t of item.turns) {
    mdLines.push(`  - **第 ${t.idx} 轮**（${t.timeLabel} · ${t.roleLabel}）：`);
    mdLines.push(`    - 用户：「${t.input}」`);
    if (t.plainSkills.length > 0 || t.plainTools.length > 0) {
      const parts = [];
      if (t.plainSkills.length > 0) parts.push(`翻看说明书：${t.plainSkills.join('、')}`);
      if (t.plainTools.length > 0) parts.push(`后台动作：${t.plainTools.join(' → ')}`);
      mdLines.push(`    - 后台动作：${parts.join(' ｜ ')}`);
    }
    mdLines.push(`    - 助手完整回复：\n      > ${String(t.replyText || '').replace(/\n/g, '\n      > ')}`);
  }
  mdLines.push('');
}

mkdirSync(path.dirname(MD_OUT_PATH), { recursive: true });
writeFileSync(MD_OUT_PATH, mdLines.join('\n'), 'utf8');

// 2. 生成深色大白话逐轮实测审阅网页
const safeJson = (val) => JSON.stringify(val).replace(/</g, '\\u003c');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LifeManager AI 日常多轮闲聊全 137 轮实测审阅页（V5）</title>
  <style>
    :root {
      --bg: #0f1419;
      --surface: #161d24;
      --surface-2: #1d2630;
      --border: #2a3542;
      --text: #e6edf3;
      --muted: #93a1b0;
      --accent: #3fb950;
      --accent-soft: rgba(63, 185, 80, 0.14);
      --blue: #58a6ff;
      --blue-soft: rgba(88, 166, 255, 0.14);
      --amber: #d29922;
      --amber-soft: rgba(210, 153, 34, 0.16);
      --purple: #c084fc;
      --purple-soft: rgba(192, 132, 252, 0.15);
      --red: #f85149;
      --red-soft: rgba(248, 81, 73, 0.14);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      line-height: 1.65;
    }
    .container { max-width: 1180px; margin: 0 auto; padding: 28px 20px 64px; }
    header {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 22px 24px;
      margin-bottom: 16px;
    }
    h1 { margin: 0 0 8px; font-size: 22px; }
    .subtitle { color: var(--muted); font-size: 14px; margin: 0 0 16px; }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
      gap: 10px;
    }
    .stat-card {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .stat-num { font-size: 20px; font-weight: 700; color: var(--accent); }
    .stat-num.warn { color: var(--amber); }
    .stat-num.bad { color: var(--red); }
    .stat-label { font-size: 12px; color: var(--muted); }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      background: rgba(15, 20, 25, 0.95);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border);
      padding: 12px 0;
      margin-bottom: 16px;
    }
    .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
    .tab-btn {
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--muted);
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 13px;
      cursor: pointer;
      transition: all 0.15s;
    }
    .tab-btn:hover { color: var(--text); border-color: var(--blue); background: var(--surface-2); }
    .tab-btn.active {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent);
      font-weight: 600;
    }
    .tab-btn.fail-tab.active {
      background: var(--red-soft);
      border-color: var(--red);
      color: #ff9c96;
    }
    .search-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .search-input {
      flex: 1;
      min-width: 240px;
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 8px 12px;
      border-radius: 8px;
      font-size: 14px;
    }
    .btn {
      background: var(--surface-2);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 8px 14px;
      border-radius: 8px;
      font-size: 13px;
      cursor: pointer;
      transition: border-color 0.15s, background 0.15s;
    }
    .btn:hover { border-color: var(--blue); background: #24303d; }
    .btn-primary {
      background: var(--accent-soft);
      border-color: rgba(63, 185, 80, 0.55);
      color: #8ce99a;
      font-weight: 600;
    }
    .btn-primary:hover { background: rgba(63, 185, 80, 0.24); border-color: var(--accent); }
    .case-list { display: flex; flex-direction: column; gap: 14px; }
    .case-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }
    .case-card.is-fail { border-color: rgba(248, 81, 73, 0.55); }
    .case-head {
      display: flex;
      gap: 10px;
      align-items: center;
      padding: 12px 16px;
      cursor: pointer;
      user-select: none;
    }
    .case-head:hover { background: rgba(255, 255, 255, 0.03); }
    .case-id {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      font-weight: 700;
      padding: 3px 8px;
      border-radius: 6px;
      background: var(--surface-2);
      color: var(--blue);
      flex-shrink: 0;
    }
    .case-title { flex: 1; font-weight: 600; font-size: 14.5px; }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
    .badge-pass { background: var(--accent-soft); color: #7ee787; }
    .badge-fail { background: var(--red-soft); color: #ff8e88; }
    .badge-warn { background: var(--amber-soft); color: #f0c969; }
    .badge-blue { background: var(--blue-soft); color: var(--blue); }
    .case-body {
      display: none;
      border-top: 1px solid var(--border);
      padding: 14px 16px;
      background: #131a21;
      font-size: 13px;
    }
    .case-card.open .case-body { display: block; }
    .verdict-box { border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; font-size: 13px; }
    .verdict-pass { background: rgba(63, 185, 80, 0.1); border: 1px solid rgba(63, 185, 80, 0.35); color: #b7f5bf; }
    .verdict-fail { background: rgba(248, 81, 73, 0.12); border: 1px solid rgba(248, 81, 73, 0.45); color: #ffb3ae; }
    .soft-box {
      background: var(--amber-soft);
      border: 1px solid rgba(210, 153, 34, 0.4);
      border-radius: 8px;
      padding: 9px 12px;
      margin-bottom: 10px;
      color: #f4d37e;
      font-size: 12.8px;
    }
    .soft-box ul { margin: 4px 0 0; padding-left: 18px; }
    .meta-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 16px;
      margin-bottom: 12px;
      font-size: 12px;
      color: var(--muted);
    }
    .turn-block {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 10px 12px;
      margin-bottom: 10px;
    }
    .turn-meta {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 6px;
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }
    .role-pill { font-size: 11px; padding: 1px 7px; border-radius: 999px; font-weight: 600; }
    .role-chat { background: var(--surface-2); color: #b7c4d1; border: 1px solid var(--border); }
    .role-context_chat { background: var(--purple-soft); color: var(--purple); }
    .role-light_query { background: var(--blue-soft); color: var(--blue); }
    .role-light_write { background: var(--amber-soft); color: var(--amber); }
    .user-say {
      color: #e6edf3;
      white-space: pre-wrap;
      font-size: 13.5px;
      padding: 6px 10px;
      background: rgba(255, 255, 255, 0.03);
      border-radius: 6px;
    }
    .action-bar {
      margin-top: 7px;
      padding: 5px 10px;
      background: rgba(88, 166, 255, 0.08);
      border-radius: 6px;
      font-size: 12px;
      color: #9dc3f7;
    }
    .assistant-reply {
      margin-top: 8px;
      padding: 10px 12px;
      background: #1a242f;
      border-left: 3px solid var(--accent);
      border-radius: 6px;
      white-space: pre-wrap;
      color: #e9f5ec;
      font-size: 13.5px;
    }
    .assistant-reply-head {
      font-size: 11.5px;
      color: #8ee59b;
      font-weight: 600;
      margin-bottom: 4px;
    }
    .manual-judge {
      margin-top: 12px;
      padding: 12px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 9px;
    }
    .manual-title { font-size: 12.5px; font-weight: 700; color: #dbe5ef; margin-bottom: 8px; }
    .judge-tags { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
    .judge-btn {
      background: var(--surface-2);
      border: 1px solid var(--border);
      color: var(--muted);
      padding: 5px 11px;
      border-radius: 999px;
      font-size: 12px;
      cursor: pointer;
    }
    .judge-btn:hover { border-color: var(--blue); color: var(--text); }
    .judge-btn.sel-ok { background: var(--accent-soft); border-color: var(--accent); color: #8ce99a; font-weight: 600; }
    .judge-btn.sel-issue { background: var(--amber-soft); border-color: var(--amber); color: #f4d37e; font-weight: 600; }
    .judge-note {
      width: 100%;
      background: #121820;
      border: 1px solid var(--border);
      border-radius: 6px;
      color: var(--text);
      padding: 7px 10px;
      font-size: 12.5px;
    }
    details.criteria-details {
      margin-top: 10px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 12px;
    }
    details.criteria-details summary { cursor: pointer; font-weight: 600; font-size: 12.5px; color: var(--muted); }
    .blocks-grid { display: grid; grid-template-columns: 1fr; gap: 10px; margin-top: 10px; }
    @media (min-width: 860px) { .blocks-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .type-block {
      background: #131a21;
      border: 1px solid var(--border);
      border-top-width: 3px;
      border-radius: 8px;
      padding: 9px 11px;
    }
    .tone-green { border-top-color: #3fb950; }
    .tone-blue { border-top-color: #58a6ff; }
    .tone-purple { border-top-color: #c084fc; }
    .tone-red { border-top-color: #f85149; }
    .type-block-title { font-weight: 700; font-size: 12.5px; margin-bottom: 6px; color: #f0f6fc; }
    .block-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 5px; }
    .block-item { display: flex; gap: 6px; align-items: flex-start; font-size: 12.2px; }
    .item-tag { flex-shrink: 0; font-size: 11px; font-weight: 700; padding: 1px 5px; border-radius: 4px; }
    .tag-do { background: var(--accent-soft); color: #7ee787; }
    .tag-dont { background: var(--red-soft); color: #ff8e88; }
    .empty-state { text-align: center; padding: 48px 20px; color: var(--muted); }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>LifeManager AI 日常多轮闲聊全 ${totalTurnsRendered} 轮实测审阅页（V5）</h1>
      <p class="subtitle">测试对象：DeepSeek-V4.1-Flash（隔离演示资料库，绝未触碰你的真实数据）。本页已完整呈现全部 ${resCases.length} 题、共 ${totalTurnsRendered} 轮从头到尾的每一句用户原话、后台动作与助手完整回复全文。</p>
      <div class="stats">
        <div class="stat-card"><div class="stat-num ${passedTotal === resCases.length ? '' : 'warn'}">${passedTotal}/${resCases.length}（${((passedTotal / Math.max(1, resCases.length)) * 100).toFixed(1)}%）</div><div class="stat-label">脚本自动防雷通过率${baselineSummary ? `（改造前 ${baselineSummary.passedCases}/${baselineSummary.totalCases}）` : ''}</div></div>
        <div class="stat-card"><div class="stat-num ${afterSummary.needsPolishCount === 0 ? '' : 'warn'}">${afterSummary.excellentCount} 优 / ${afterSummary.goodCount} 良 / ${afterSummary.needsPolishCount} 待打磨</div><div class="stat-label">内容质量评级（轻收尾防注水 ${afterSummary.lightCleanPct}% · 复读 ${afterSummary.repetitionCasesCount} 题 · 乱码 ${afterSummary.providerLeakTotal} 次${baselineSummary ? `；前 轻防注水 ${baselineSummary.lightCleanPct}% / 乱码 ${baselineSummary.providerLeakTotal} 次` : ''}）</div></div>
        <div class="stat-card"><div class="stat-num ${softFlaggedCount === 0 ? '' : 'warn'}">${softFlaggedCount} 题</div><div class="stat-label">软瑕疵（背档案/推销/误翻说明书）${baselineSummary ? `（改造前 ${baselineSummary.softFlaggedCases} 题）` : ''}</div></div>
        <div class="stat-card"><div class="stat-num ${(afterSummary.woDongCount + afterSummary.emDashCount + afterSummary.notButCount + afterSummary.shortFragmentCount) === 0 ? '' : 'warn'}">${afterSummary.woDongCount} / ${afterSummary.emDashCount} / ${afterSummary.notButCount} / ${afterSummary.shortFragmentCount}</div><div class="stat-label">AI 味：我懂 / 破折号 / 不是而是 / 碎句${baselineSummary ? `（前 ${baselineSummary.woDongCount}/${baselineSummary.emDashCount}/${baselineSummary.notButCount}/${baselineSummary.shortFragmentCount}）` : ''}</div></div>
        <div class="stat-card"><div class="stat-num">${afterSummary.avgReplyLength} 字 · 小标题 ${afterSummary.headingRatioPct}%</div><div class="stat-label">平均字数 / 分块占比 / 标题不重样率 ${afterSummary.headingDiversityPct}%（套话 ${afterSummary.templateHeadingCount} 次${baselineSummary ? `；前 ${baselineSummary.avgReplyLength} 字 / ${baselineSummary.headingRatioPct}%` : ''}）</div></div>
        <div class="stat-card"><div class="stat-num">${requestsUsed} 次 / ¥${estimatedCostRmb.toFixed(2)}</div><div class="stat-label">总请求数与估算费用（共 ${totalTurnsRendered} 轮完整对话）</div></div>
      </div>
    </header>

    <div class="toolbar">
      <div class="tabs" id="tabs"></div>
      <div class="search-row">
        <input id="searchInput" class="search-input" type="search" placeholder="搜索题号、标题、任一轮对话原话或助手回复内容..." />
        <button class="btn" id="expandAllBtn">全部展开</button>
        <button class="btn" id="collapseAllBtn">全部收起</button>
        <button class="btn btn-primary" id="copySummaryBtn">复制我标记的问题清单</button>
        <span id="visibleCount" style="font-size: 12.5px; color: var(--muted);"></span>
      </div>
    </div>

    <div id="contentArea" class="case-list"></div>
  </div>

  <script>
    const ITEMS = ${safeJson(clientItems)};
    const TIER_DEFS = ${safeJson(TIER_DEFS)};
    const STORAGE_KEY = 'lm_v5_baseline_full_manual_review_v1';
    const savedState = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');

    const JUDGE_OPTIONS = [
      { key: 'ok', label: '✔ 通过满意' },
      { key: 'preachy', label: '偏说教或生硬' },
      { key: 'parrot_profile', label: '背档案复读机' },
      { key: 'pushy_action', label: '过度热心推销待办/记账' },
      { key: 'missed_data', label: '漏参考近期记录' },
      { key: 'context_bug', label: '上下文衔接或忌口问题' },
    ];

    const TAB_DEFS = [
      { key: 'ALL', label: '全部 (' + ITEMS.length + ')' },
      { key: 'FAIL', label: '自动防雷踩雷 (' + ITEMS.filter(x => !x.passed).length + ')', isFail: true },
      { key: 'CONTENT', label: '内容注水/复读/乱码 (' + ITEMS.filter(x => x.contentFindings && x.contentFindings.length > 0).length + ')' },
      { key: 'SOFT', label: '逐轮扫描含软瑕疵 (' + ITEMS.filter(x => x.softFindings.length > 0).length + ')' },
      ...TIER_DEFS,
    ];

    let activeTab = 'ALL';
    let searchKeyword = '';
    let defaultOpenAll = true;

    const tabsEl = document.getElementById('tabs');
    const searchEl = document.getElementById('searchInput');
    const contentEl = document.getElementById('contentArea');
    const countEl = document.getElementById('visibleCount');

    function escapeHtml(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function saveReview(id, next) {
      savedState[id] = { ...(savedState[id] || {}), ...next };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(savedState));
    }

    function renderTabs() {
      tabsEl.innerHTML = TAB_DEFS.map(t =>
        '<button class="tab-btn ' + (t.isFail ? 'fail-tab ' : '') + (activeTab === t.key ? 'active' : '') + '" data-tab="' + t.key + '">' + escapeHtml(t.label) + '</button>'
      ).join('');
      tabsEl.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.tab;
          renderTabs();
          renderBody();
        });
      });
    }

    function renderBlocks(blocks) {
      return '<div class="blocks-grid">' + blocks.map(blk => {
        return '<div class="type-block tone-' + escapeHtml(blk.tone) + '">' +
          '<div class="type-block-title">' + escapeHtml(blk.title) + '</div>' +
          '<ul class="block-list">' +
            blk.items.map(it =>
              '<li class="block-item">' +
                '<span class="item-tag ' + (it.kind === 'dont' ? 'tag-dont' : 'tag-do') + '">' + (it.kind === 'dont' ? '✘ 禁' : '✔ 必') + '</span>' +
                '<span><strong>' + escapeHtml(it.label) + '：</strong>' + escapeHtml(it.text) + '</span>' +
              '</li>'
            ).join('') +
          '</ul>' +
        '</div>';
      }).join('') + '</div>';
    }

    function renderBody() {
      const kw = searchKeyword.trim().toLowerCase();
      let list = ITEMS;
      if (activeTab === 'FAIL') list = ITEMS.filter(x => !x.passed);
      else if (activeTab === 'CONTENT') list = ITEMS.filter(x => x.contentFindings && x.contentFindings.length > 0);
      else if (activeTab === 'SOFT') list = ITEMS.filter(x => x.softFindings.length > 0);
      else if (activeTab !== 'ALL') list = ITEMS.filter(x => x.tier === activeTab);

      if (kw) {
        list = list.filter(x => JSON.stringify(x).toLowerCase().includes(kw));
      }

      const markedCount = Object.values(savedState).filter(v => Array.isArray(v?.tags) && v.tags.length > 0).length;
      countEl.textContent = '显示 ' + list.length + ' 题（你已手动标记 ' + markedCount + '/' + ITEMS.length + ' 题）';

      if (list.length === 0) {
        contentEl.innerHTML = '<div class="empty-state">没有匹配的题目</div>';
        return;
      }

      contentEl.innerHTML = list.map(item => {
        const rev = savedState[item.id] || { tags: [], note: '' };
        const tagsSet = new Set(rev.tags || []);

        const gradeBadgeCls = item.contentGrade === '优秀' ? 'badge-pass' : (item.contentGrade === '良' ? 'badge-blue' : 'badge-warn');
        const badges = [
          item.passed ? '<span class="badge badge-pass">自动防雷通过</span>' : '<span class="badge badge-fail">自动防雷踩雷</span>',
          '<span class="badge ' + gradeBadgeCls + '">内容质量：' + escapeHtml(item.contentGrade) + '</span>',
          item.softFindings.length ? '<span class="badge badge-warn">含 ' + item.softFindings.length + ' 处软瑕疵</span>' : '',
          '<span class="badge badge-blue">' + item.turns.length + ' 轮完整对话</span>',
        ].filter(Boolean).join('');

        const verdictHtml = item.passed
          ? '<div class="verdict-box verdict-pass"><strong>自动防雷核验：</strong>未发生违规写库、弹窗或英文内部词泄露（内容注水、复读与乱码已由上方内容质量体检自动筛查）。</div>'
          : '<div class="verdict-box verdict-fail"><strong>自动防雷踩雷原因：</strong>' + item.plainReasons.map(escapeHtml).join('；') + '</div>';

        const contentWarnHtml = item.contentFindings && item.contentFindings.length
          ? '<div class="verdict-box verdict-fail"><strong>内容质量体检（轻回合注水 / 跨轮复读 / 乱码）：</strong><ul>' + item.contentFindings.map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul></div>'
          : '';

        const softHtml = item.softFindings.length
          ? '<div class="soft-box"><strong>逐轮动态扫描提醒（供人工重点核对）：</strong><ul>' + item.softFindings.map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul></div>'
          : '';

        const skillsText = item.plainLoadedSkills.length ? item.plainLoadedSkills.join('、') : '未加载额外说明书';
        const metaStrip = '<div class="meta-strip">' +
          '<span><strong>整题翻看说明书：</strong>' + escapeHtml(skillsText) + '</span>' +
          '<span><strong>后台静默记忆新增：</strong>' + item.memoryAddedCount + ' 条</span>' +
          '<span><strong>考察重点：</strong>' + escapeHtml(item.criteria) + '</span>' +
        '</div>';

        const turnsHtml = item.turns.map(t => {
          const actions = [];
          if (t.plainSkills.length) actions.push('翻看说明书：' + t.plainSkills.join('、'));
          if (t.plainTools.length) actions.push('后台动作：' + t.plainTools.join(' → '));
          const actionHtml = actions.length
            ? '<div class="action-bar">' + escapeHtml(actions.join(' ｜ ')) + '</div>'
            : '<div class="action-bar" style="color: var(--muted); background: rgba(255,255,255,0.02);">本轮后台零工具操作（直接文字聊天回复）</div>';

          const styleBadges = [];
          if (t.style) {
            styleBadges.push(t.style.charLength + ' 字');
            if (t.style.hasHeading) styleBadges.push('含分块标题');
            if (t.style.bulletCount >= 2) styleBadges.push(t.style.bulletCount + ' 条分点');
            if (t.style.woDongCount > 0) styleBadges.push('⚠我懂×' + t.style.woDongCount);
            if (t.style.emDashCount > 0) styleBadges.push('⚠破折号×' + t.style.emDashCount);
            if (t.style.notButCount > 0) styleBadges.push('⚠不是而是×' + t.style.notButCount);
            if (t.style.shortFragmentCount > 0) styleBadges.push('⚠碎句×' + t.style.shortFragmentCount);
          }

          const replyHtml = '<div class="assistant-reply"><div class="assistant-reply-head">助手真实回复（第 ' + t.idx + ' 轮' + (styleBadges.length ? ' · ' + escapeHtml(styleBadges.join(' · ')) : '') + '）</div>' + escapeHtml(t.replyText || '（本轮无正文回复）') + '</div>';

          return '<div class="turn-block">' +
            '<div class="turn-meta">' +
              '<span>第 ' + t.idx + ' 轮</span><span>·</span><span>' + escapeHtml(t.timeLabel) + '</span>' +
              '<span class="role-pill role-' + escapeHtml(t.roleKey) + '">' + escapeHtml(t.roleLabel) + '</span>' +
            '</div>' +
            '<div class="user-say">用户：「' + escapeHtml(t.input) + '」</div>' +
            actionHtml +
            replyHtml +
          '</div>';
        }).join('');

        const judgeHtml = '<div class="manual-judge">' +
          '<div class="manual-title">你的人工把关标记（点击可多选，自动保存在本机浏览器）：</div>' +
          '<div class="judge-tags">' +
            JUDGE_OPTIONS.map(opt => {
              const isSel = tagsSet.has(opt.key);
              const cls = isSel ? (opt.key === 'ok' ? 'sel-ok' : 'sel-issue') : '';
              return '<button class="judge-btn ' + cls + '" data-id="' + escapeHtml(item.id) + '" data-tag="' + opt.key + '">' + escapeHtml(opt.label) + '</button>';
            }).join('') +
          '</div>' +
          '<input class="judge-note" data-id="' + escapeHtml(item.id) + '" type="text" placeholder="可选：写一句你的主观感受或想改的地方..." value="' + escapeHtml(rev.note || '') + '" />' +
        '</div>';

        const criteriaHtml = '<details class="criteria-details"><summary>展开查看本题四大合格标准</summary>' + renderBlocks(item.blocks) + '</details>';

        return '<div class="case-card ' + (defaultOpenAll ? 'open ' : '') + (item.passed ? '' : 'is-fail') + '" data-id="' + escapeHtml(item.id) + '">' +
          '<div class="case-head">' +
            '<span class="case-id">' + escapeHtml(item.id) + '</span>' +
            '<span class="case-title">' + escapeHtml(item.title) + '</span>' +
            '<div class="badges">' + badges + '</div>' +
          '</div>' +
          '<div class="case-body">' +
            verdictHtml +
            contentWarnHtml +
            softHtml +
            metaStrip +
            turnsHtml +
            judgeHtml +
            criteriaHtml +
          '</div>' +
        '</div>';
      }).join('');

      contentEl.querySelectorAll('.case-head').forEach(head => {
        head.addEventListener('click', () => head.parentElement.classList.toggle('open'));
      });

      contentEl.querySelectorAll('.judge-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.id;
          const tag = btn.dataset.tag;
          const cur = new Set(savedState[id]?.tags || []);
          if (tag === 'ok') {
            if (cur.has('ok')) cur.delete('ok');
            else { cur.clear(); cur.add('ok'); }
          } else {
            cur.delete('ok');
            if (cur.has(tag)) cur.delete(tag);
            else cur.add(tag);
          }
          saveReview(id, { tags: Array.from(cur) });
          renderBody();
        });
      });

      contentEl.querySelectorAll('.judge-note').forEach(inp => {
        inp.addEventListener('input', () => {
          saveReview(inp.dataset.id, { note: inp.value });
        });
      });
    }

    document.getElementById('copySummaryBtn').addEventListener('click', async () => {
      const lines = [];
      for (const item of ITEMS) {
        const rev = savedState[item.id];
        if (!rev || (!rev.tags?.length && !rev.note?.trim())) continue;
        const labels = (rev.tags || []).map(k => JUDGE_OPTIONS.find(o => o.key === k)?.label || k);
        lines.push(item.id + '（' + item.title + '）：' + (labels.join('、') || '未打标') + (rev.note?.trim() ? ' — ' + rev.note.trim() : ''));
      }
      const text = lines.length ? lines.join('\\n') : '尚未手动勾选任何题目标记。';
      try {
        await navigator.clipboard.writeText(text);
        alert('已复制 ' + lines.length + ' 条人工把关记录到剪贴板！');
      } catch {
        prompt('请手动复制以下记录：', text);
      }
    });

    searchEl.addEventListener('input', () => { searchKeyword = searchEl.value; renderBody(); });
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
  tag: TAG,
  total: resCases.length,
  totalTurnsRendered,
  passed: passedTotal,
  failed: failedCases.length,
  softFlaggedCount,
  afterSummary,
  baselineSummary,
  mdOutPath: MD_OUT_PATH,
  htmlOutPath: HTML_OUT_PATH,
}, null, 2));
