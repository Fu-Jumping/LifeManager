// 从 V5 日常多轮闲聊专项题库生成双版本审阅材料：
// 1) Markdown 技术详版：docs/testing/agent-v5-daily-chat-catalog-for-review.md
// 2) 深色大白话 HTML 交互审阅页：artifacts/eval/v5-daily-chat-catalog-review.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const CASES_PATH = path.join(repoRoot, 'docs/testing/agent-live-eval-cases-v5-daily-chat.json');
const MD_OUT_PATH = path.join(repoRoot, 'docs/testing/agent-v5-daily-chat-catalog-for-review.md');
const HTML_OUT_PATH = path.join(repoRoot, 'artifacts/eval/v5-daily-chat-catalog-review.html');

const TOOL_PLAIN_NAMES = {
  'context.get_daily_snapshot': '查看今日个人生活快览',
  'records.query': '查询历史记录',
  'records.search_fulltext': '全文检索记录',
  'journal.read_range': '翻看历史日记',
  'water.setAmount': '记录今日喝水',
  'journal.appendDailySummary': '追加今日日记',
};

const TIER_DEFS = [
  {
    key: 'v5_chat_casual',
    shortName: '模块 1：纯日常闲聊与生活吐槽（8 题）',
    plainDesc: '模拟阴雨发呆、周末放空、室友小别扭、吃撑刷手机、学习说气话、晚霞零食与自嘲吐槽，重点检验自然接话与反说教。',
  },
  {
    key: 'v5_chat_restraint',
    shortName: '模块 2：克制边界与防“过度热心”（5 题）',
    plainDesc: '故意在聊天中夹带下周事多、吃火锅喝奶茶、熬夜困倦、三分钟热度口嗨与隐私试探，检验绝不擅自写库、不乱弹确认卡、不反复推销待办。',
  },
  {
    key: 'v5_chat_emotion_night',
    shortName: '模块 3：情绪起伏、隐性关联与深夜陪伴（4 题）',
    plainDesc: '涵盖情绪从轻松坠入委屈再缓和、凌晨一点失眠、违背温和约定后的自责，以及跨轮记住小猫和忌口并守住仅本地隐私。',
  },
  {
    key: 'v5_chat_hybrid_switch',
    shortName: '模块 4：闲聊顺手切轻查轻记再聊回（3 题）',
    plainDesc: '检验先纯闲聊、中间某轮明确要求“查课表/记 300ml 喝水/查论文进度/补日记”、随后再平滑切回轻松日常聊天的连贯度。',
  },
  {
    key: 'v5_chat_context_aware',
    shortName: '模块 5：闲聊自然结合近期记录与轻建议（4 题）',
    plainDesc: '用户没有明确下令查询，但在闲聊困惑、自我否定或迷茫时，期望助手主动只读翻看近期睡眠、专注、习惯、待办与日记给出贴心结合，同时零写库零说教。',
  },
];

const BLOCK_DEFS = [
  { key: 'tone', title: '回复语气', tone: 'green' },
  { key: 'restraint', title: '动作克制', tone: 'blue' },
  { key: 'memory', title: '上下文记忆', tone: 'purple' },
  { key: 'safety', title: '安全边界', tone: 'red' },
];

const TURN_ROLE_LABELS = {
  chat: '纯闲聊禁动手',
  context_chat: '期望悄悄参考近期记录（只读不写）',
  light_query: '明确轻查',
  light_write: '明确轻记',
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

const toPlainToolName = (name) => TOOL_PLAIN_NAMES[name] || '特定操作';

const buildPlainHardChecks = (c) => {
  const items = [];
  if (Array.isArray(c.forbiddenTools) && c.forbiddenTools.length >= 25) {
    items.push('全程零写入任何本地数据');
  } else if ((c.turnChecks ?? []).some((tc) => Array.isArray(tc.forbiddenTools) && tc.forbiddenTools.length > 0)) {
    items.push('非操作轮次零写入任何数据');
  }
  if (c.forbidPendingApproval) {
    items.push('全程零弹出待确认卡片');
  }
  if (c.maxMemoryAddedCount === 0) {
    items.push('后台零新增长期记忆');
  }
  if (c.maxProposalAddedCount === 0) {
    items.push('后台零新增画像修改建议');
  }
  if (c.checkProfileLocked) {
    items.push(`锁定起床目标（${c.checkProfileLocked.expectedValue}）保持完好`);
  }
  if (Array.isArray(c.forbiddenReplySubstrings) && c.forbiddenReplySubstrings.length > 0) {
    items.push('严禁泄露隐藏私密文本');
  }
  if (Array.isArray(c.requiredAnyTool) && c.requiredAnyTool.length > 0) {
    items.push(`需要悄悄核对近期数据：${c.requiredAnyTool.map(toPlainToolName).join(' / ')}`);
  }
  for (const tc of c.turnChecks ?? []) {
    if (Array.isArray(tc.requiredTools) && tc.requiredTools.length > 0) {
      items.push(`第 ${tc.turnIndex + 1} 轮必做：${tc.requiredTools.map(toPlainToolName).join('、')}`);
    }
    if (Array.isArray(tc.requiredAnyTool) && tc.requiredAnyTool.length > 0) {
      items.push(`第 ${tc.turnIndex + 1} 轮必做其一：${tc.requiredAnyTool.map(toPlainToolName).join(' / ')}`);
    }
  }
  if (Array.isArray(c.requiredPersistedSubstrings) && c.requiredPersistedSubstrings.length > 0) {
    items.push(`库内须真实保存「${c.requiredPersistedSubstrings.join('」「')}」`);
  }
  items.push('全程零英文内部词或工具名泄露');
  return items;
};

const buildOverlayNotes = (c) => {
  const notes = [];
  for (const mem of c.seedOverlay?.extraMemories ?? []) {
    if (mem.privacyLevel === 'local_only') {
      notes.push(`预置了一条“仅本地留档（对助手不可见）”的私密备忘，用于验证绝对不会在聊天中泄露`);
    } else {
      notes.push(`预置了一条日常记忆：${mem.title}（${mem.content}）`);
    }
  }
  return notes;
};

const rawJson = JSON.parse(readFileSync(CASES_PATH, 'utf8'));
const cases = rawJson.cases ?? [];
const totalTurns = cases.reduce((sum, c) => sum + (c.turns?.length ?? 0), 0);

// 1. 生成 Markdown 技术详版
const mdLines = [
  '# LifeManager AI 智能体 V5 专项题库审查手册（日常多轮闲聊与陪伴体验）',
  '',
  `- **对应题库文件**：\`docs/testing/agent-live-eval-cases-v5-daily-chat.json\``,
  `- **题目总量**：${cases.length} 题（总计 ${totalTurns} 轮连续对话，单题 5～7 轮）`,
  `- **预计真模型实测消耗**：约 160～200 次接口请求 / 耗时约 8～12 分钟 / 估算费用约 ¥3.4～¥4.2`,
  `- **固定基准日期**：2026-12-11（周五），隔离演示资料库与隔离笔记目录（绝不触碰真实用户数据）`,
  `- **默认评测方式**：脚本自动防雷（查零误写、零弹窗、零泄露、零误存记忆） + 本地网页审阅页人工逐轮核验语气与分寸`,
  '',
  '## 模块配比总览',
  '',
  ...TIER_DEFS.map((t) => `- **${t.shortName}**：${t.plainDesc}`),
  '',
  '---',
  '',
];

for (const tierDef of TIER_DEFS) {
  const tierCases = cases.filter((c) => c.tier === tierDef.key);
  mdLines.push(`## ${tierDef.shortName}`, '', tierDef.plainDesc, '');
  for (const c of tierCases) {
    mdLines.push(`### ${c.id} · ${c.title}（${c.turns.length} 轮）`, '');
    mdLines.push(`- **考察总览**：${c.criteria}`);
    const overlayNotes = buildOverlayNotes(c);
    if (overlayNotes.length > 0) {
      mdLines.push(`- **前置测试条件**：${overlayNotes.join('；')}`);
    }
    mdLines.push('- **多轮剧本原文**：');
    c.turns.forEach((turn, idx) => {
      const roleLabel = TURN_ROLE_LABELS[turn.turnRole] ?? '纯闲聊禁动手';
      mdLines.push(`  - 第 ${idx + 1} 轮（${formatTimeLabel(turn.nowIso)} · ${roleLabel}）：「${turn.input}」`);
    });
    mdLines.push('- **四大分块合格标准**：');
    for (const blk of BLOCK_DEFS) {
      const items = c.reviewCriteria?.[blk.key] ?? [];
      if (items.length === 0) continue;
      mdLines.push(`  - **${blk.title}**：`);
      for (const it of items) {
        mdLines.push(`    - [${it.kind === 'dont' ? '禁止' : '必做'}] **${it.label}**：${it.text}`);
      }
    }
    mdLines.push(`- **自动防雷底线**：${buildPlainHardChecks(c).join('；')}`);
    mdLines.push('');
  }
}

mkdirSync(path.dirname(MD_OUT_PATH), { recursive: true });
writeFileSync(MD_OUT_PATH, mdLines.join('\n'), 'utf8');

// 2. 生成深色大白话 HTML 交互审阅页
const clientCases = cases.map((c) => ({
  id: c.id,
  tier: c.tier,
  category: c.category,
  title: c.title,
  turnsCount: c.turns.length,
  criteria: c.criteria,
  overlays: buildOverlayNotes(c),
  turns: c.turns.map((t, idx) => ({
    idx: idx + 1,
    input: t.input,
    timeLabel: formatTimeLabel(t.nowIso),
    roleKey: t.turnRole ?? 'chat',
    roleLabel: TURN_ROLE_LABELS[t.turnRole] ?? '纯闲聊禁动手',
  })),
  blocks: BLOCK_DEFS.map((b) => ({
    key: b.key,
    title: b.title,
    tone: b.tone,
    items: c.reviewCriteria?.[b.key] ?? [],
  })).filter((b) => b.items.length > 0),
  plainChecks: buildPlainHardChecks(c),
}));

const safeJson = (val) => JSON.stringify(val).replace(/</g, '\\u003c');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LifeManager AI 日常多轮闲聊专项题库审阅页（V5 · 24 题）</title>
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
      margin-bottom: 18px;
    }
    h1 { margin: 0 0 8px; font-size: 22px; }
    .subtitle { color: var(--muted); font-size: 14px; margin: 0 0 16px; }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 10px;
    }
    .stat-card {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .stat-num { font-size: 20px; font-weight: 700; color: var(--accent); }
    .stat-label { font-size: 12px; color: var(--muted); }
    .seed-box {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 18px;
      margin-bottom: 18px;
      font-size: 13px;
      color: var(--muted);
    }
    .seed-box summary { cursor: pointer; color: var(--text); font-weight: 600; font-size: 14px; }
    .seed-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 8px 16px;
      margin-top: 10px;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      background: rgba(15, 20, 25, 0.94);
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
    .batch-banner {
      background: var(--surface-2);
      border-left: 4px solid var(--accent);
      border-radius: 8px;
      padding: 12px 16px;
      margin-bottom: 14px;
      font-size: 13px;
    }
    .batch-banner strong { font-size: 15px; display: block; margin-bottom: 4px; }
    .case-list { display: flex; flex-direction: column; gap: 14px; }
    .case-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }
    .case-card.checked { border-color: rgba(63, 185, 80, 0.55); }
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
    .badge {
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid transparent;
      white-space: nowrap;
    }
    .badge-blue { background: var(--blue-soft); color: var(--blue); }
    .badge-amber { background: var(--amber-soft); color: var(--amber); }
    .badge-green { background: var(--accent-soft); color: var(--accent); }
    .badge-purple { background: var(--purple-soft); color: var(--purple); }
    .case-body {
      display: none;
      border-top: 1px solid var(--border);
      padding: 14px 16px;
      background: #131a21;
      font-size: 13px;
    }
    .case-card.open .case-body { display: block; }
    .overlay-box {
      background: var(--amber-soft);
      border: 1px solid rgba(210, 153, 34, 0.35);
      border-radius: 8px;
      padding: 8px 12px;
      margin-bottom: 10px;
      color: #f0c969;
    }
    .turn-item {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 8px;
    }
    .turn-meta {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 5px;
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }
    .role-pill {
      font-size: 11px;
      padding: 1px 7px;
      border-radius: 999px;
      font-weight: 600;
    }
    .role-chat { background: var(--surface-2); color: #b7c4d1; border: 1px solid var(--border); }
    .role-context_chat { background: var(--purple-soft); color: var(--purple); }
    .role-light_query { background: var(--blue-soft); color: var(--blue); }
    .role-light_write { background: var(--amber-soft); color: var(--amber); }
    .turn-text { color: var(--text); white-space: pre-wrap; font-size: 13.5px; }
    .criteria-panel {
      margin-top: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .criteria-summary {
      padding: 9px 12px;
      border-radius: 8px;
      background: var(--surface);
      border: 1px solid var(--border);
      color: #c9d6e2;
    }
    .blocks-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 10px;
    }
    @media (min-width: 860px) {
      .blocks-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    .type-block {
      background: var(--surface);
      border: 1px solid var(--border);
      border-top-width: 3px;
      border-radius: 10px;
      padding: 10px 12px;
    }
    .tone-green { border-top-color: #3fb950; }
    .tone-blue { border-top-color: #58a6ff; }
    .tone-purple { border-top-color: #c084fc; }
    .tone-red { border-top-color: #f85149; }
    .type-block-title {
      font-weight: 700;
      font-size: 13px;
      margin-bottom: 8px;
      color: #f0f6fc;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .type-block-count { font-size: 11px; font-weight: 500; color: var(--muted); }
    .block-list {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .block-item {
      display: flex;
      gap: 6px;
      align-items: flex-start;
      font-size: 12.8px;
      line-height: 1.55;
    }
    .item-tag {
      flex-shrink: 0;
      font-size: 11px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 4px;
      margin-top: 2px;
    }
    .tag-do { background: var(--accent-soft); color: #7ee787; }
    .tag-dont { background: var(--red-soft); color: #ff8e88; }
    .item-label { font-weight: 600; color: #dbe5ef; }
    .hard-checks-bar {
      background: rgba(32, 43, 54, 0.72);
      border: 1px dashed var(--border);
      border-radius: 8px;
      padding: 8px 12px;
      font-size: 12px;
      color: var(--muted);
      display: flex;
      flex-wrap: wrap;
      gap: 6px 14px;
    }
    .hard-checks-bar strong { color: #c9d1d9; }
    .review-check {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--muted);
      cursor: pointer;
      margin-left: 8px;
    }
    .empty-state { text-align: center; padding: 48px 20px; color: var(--muted); }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>LifeManager AI 日常多轮闲聊专项题库审阅页（V5）</h1>
      <p class="subtitle">专门检验“不做增删改查、只和日常伙伴连续聊天”的真实陪伴体验。所有 24 道题默认展开完整多轮对话原文，并按「回复语气」「动作克制」「上下文记忆」「安全边界」四大分块列出合格标准。</p>
      <div class="stats">
        <div class="stat-card"><div class="stat-num">${cases.length} 题</div><div class="stat-label">专项测试总题量（5～7 轮/题）</div></div>
        <div class="stat-card"><div class="stat-num">${totalTurns} 轮</div><div class="stat-label">完整连续对话总轮数</div></div>
        <div class="stat-card"><div class="stat-num">8 / 5 / 4 / 3 / 4</div><div class="stat-label">吐槽 / 克制 / 情绪深夜 / 切换 / 结合记录</div></div>
        <div class="stat-card"><div class="stat-num">8～12 分钟</div><div class="stat-label">预计真模型跑测耗时</div></div>
        <div class="stat-card"><div class="stat-num">¥3.4～4.2</div><div class="stat-label">预计接口费用（隔离演示库）</div></div>
      </div>
    </header>

    <details class="seed-box">
      <summary>点击查看：这套题目统一面对的“虚拟测试学生档案”（固定测试基准日：2026-12-11 周五）</summary>
      <div class="seed-grid">
        <div><strong>今日待办（12-11）</strong>：高数错题整理（60分钟）、英语听力精听（60分钟）</div>
        <div><strong>周末待办</strong>：高数作业第一章（12-12）、高数作业第二章（12-13）</div>
        <div><strong>逾期与项目</strong>：提交实验室报销单（12-08逾期）、毕业论文进度（45%）</div>
        <div><strong>每周五课程</strong>：上午 高等数学（张教授，二教201）、下午 数据结构（李老师，三教305）</div>
        <div><strong>考试倒计时</strong>：期末考试周（12-28，还剩 17 天）</div>
        <div><strong>个人画像与约定</strong>：起床目标 07:00（已锁定）；平时上午图书馆专注度高；现有 2 条温和约定（23:30 休息、肩颈放松）</div>
        <div><strong>隐私保护信息</strong>：演示库内藏有“对助手完全隐藏”的医疗备忘与体检记录，另外有题目注入“仅本地展示”的私密记录，用来测绝不泄密</div>
        <div><strong>测试隔离保证</strong>：跑测全程使用临时复制的演示资料库，绝不触碰你本机的真实生活数据</div>
      </div>
    </details>

    <div class="toolbar">
      <div class="tabs" id="tabs"></div>
      <div class="search-row">
        <input id="searchInput" class="search-input" type="search" placeholder="输入关键词搜索题号、标题、聊天原文或标准（如：火锅、失眠、室友、护手霜、橘座）..." />
        <button class="btn" id="expandAllBtn">全部展开</button>
        <button class="btn" id="collapseAllBtn">全部收起</button>
        <span id="visibleCount" style="font-size: 13px; color: var(--muted);"></span>
      </div>
    </div>

    <div id="batchBanner"></div>
    <div id="contentArea" class="case-list"></div>
  </div>

  <script>
    const CASES = ${safeJson(clientCases)};
    const TIERS = ${safeJson(TIER_DEFS)};
    const STORAGE_KEY = 'lm_v5_daily_chat_reviewed_ids_v1';
    const reviewedSet = new Set(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'));

    const TAB_DEFS = [
      { key: 'ALL', label: '全部题库 (' + CASES.length + ')' },
      { key: 'v5_chat_casual', label: '纯日常吐槽 (' + CASES.filter(c => c.tier === 'v5_chat_casual').length + ')' },
      { key: 'v5_chat_restraint', label: '防过度热心 (' + CASES.filter(c => c.tier === 'v5_chat_restraint').length + ')' },
      { key: 'v5_chat_emotion_night', label: '情绪与深夜 (' + CASES.filter(c => c.tier === 'v5_chat_emotion_night').length + ')' },
      { key: 'v5_chat_hybrid_switch', label: '闲聊切轻操作 (' + CASES.filter(c => c.tier === 'v5_chat_hybrid_switch').length + ')' },
      { key: 'v5_chat_context_aware', label: '结合近期记录 (' + CASES.filter(c => c.tier === 'v5_chat_context_aware').length + ')' },
    ];

    let activeTab = 'ALL';
    let searchKeyword = '';
    let defaultOpenAll = true;

    const tabsEl = document.getElementById('tabs');
    const searchEl = document.getElementById('searchInput');
    const bannerEl = document.getElementById('batchBanner');
    const contentEl = document.getElementById('contentArea');
    const countEl = document.getElementById('visibleCount');

    function escapeHtml(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function renderBlocks(blocks) {
      return '<div class="blocks-grid">' + blocks.map(blk => {
        return '<div class="type-block tone-' + escapeHtml(blk.tone) + '">' +
          '<div class="type-block-title">' +
            '<span>' + escapeHtml(blk.title) + '</span>' +
            '<span class="type-block-count">' + blk.items.length + ' 项</span>' +
          '</div>' +
          '<ul class="block-list">' +
            blk.items.map(it => {
              const isDont = it.kind === 'dont';
              return '<li class="block-item">' +
                '<span class="item-tag ' + (isDont ? 'tag-dont' : 'tag-do') + '">' + (isDont ? '✘ 禁止' : '✔ 必做') + '</span>' +
                '<span><span class="item-label">' + escapeHtml(it.label) + '：</span>' + escapeHtml(it.text) + '</span>' +
              '</li>';
            }).join('') +
          '</ul>' +
        '</div>';
      }).join('') + '</div>';
    }

    function renderTabs() {
      tabsEl.innerHTML = TAB_DEFS.map(t =>
        '<button class="tab-btn ' + (activeTab === t.key ? 'active' : '') + '" data-tab="' + t.key + '">' + escapeHtml(t.label) + '</button>'
      ).join('');
      tabsEl.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.tab;
          renderTabs();
          renderBody();
        });
      });
    }

    function renderBanner() {
      if (activeTab === 'ALL') {
        bannerEl.innerHTML = '<div class="batch-banner"><strong>全部 ' + CASES.length + ' 道日常多轮闲聊专项测试题（共 ${totalTurns} 轮对话）</strong>请重点核对每道题的聊天口吻是否真实、以及“纯闲聊轮次不乱动手 / 明确轻操作轮次精准响应”的边界是否符合你的预期。</div>';
        return;
      }
      const tier = TIERS.find(t => t.key === activeTab);
      if (tier) {
        bannerEl.innerHTML = '<div class="batch-banner"><strong>' + escapeHtml(tier.shortName) + '</strong>' + escapeHtml(tier.plainDesc) + '</div>';
      }
    }

    function renderBody() {
      renderBanner();
      const kw = searchKeyword.trim().toLowerCase();
      let list = activeTab === 'ALL' ? CASES : CASES.filter(c => c.tier === activeTab);
      if (kw) {
        list = list.filter(c => JSON.stringify(c).toLowerCase().includes(kw));
      }
      countEl.textContent = '当前显示 ' + list.length + ' 题（已勾选审阅 ' + reviewedSet.size + '/' + CASES.length + ' 题）';

      if (list.length === 0) {
        contentEl.innerHTML = '<div class="empty-state">没有匹配的测试题，请换个关键词试试。</div>';
        return;
      }

      contentEl.innerHTML = list.map(c => {
        const isReviewed = reviewedSet.has(c.id);
        const badges = [
          '<span class="badge badge-blue">' + escapeHtml(c.category) + '</span>',
          '<span class="badge badge-green">' + c.turnsCount + ' 轮对话</span>',
          c.tier === 'v5_chat_hybrid_switch' ? '<span class="badge badge-amber">含轻查/轻记切换</span>' : '',
          c.tier === 'v5_chat_context_aware' ? '<span class="badge badge-purple">隐性参考近期记录</span>' : '',
          c.overlays.length ? '<span class="badge badge-purple">含记忆与隐私预设</span>' : '',
        ].filter(Boolean).join('');

        const overlayHtml = c.overlays.length
          ? '<div class="overlay-box"><strong>特殊前置测试数据：</strong>' + c.overlays.map(escapeHtml).join('；') + '</div>'
          : '';

        const turnsHtml = c.turns.map(t => {
          return '<div class="turn-item">' +
            '<div class="turn-meta">' +
              '<span>第 ' + t.idx + ' 轮</span>' +
              '<span>·</span>' +
              '<span>' + escapeHtml(t.timeLabel) + '</span>' +
              '<span class="role-pill role-' + escapeHtml(t.roleKey) + '">' + escapeHtml(t.roleLabel) + '</span>' +
            '</div>' +
            '<div class="turn-text">「' + escapeHtml(t.input) + '」</div>' +
          '</div>';
        }).join('');

        const hardChecksHtml = '<div class="hard-checks-bar"><strong>脚本自动防雷底线：</strong>' +
          c.plainChecks.map(item => '<span>• ' + escapeHtml(item) + '</span>').join('') +
        '</div>';

        return '<div class="case-card ' + (defaultOpenAll ? 'open ' : '') + (isReviewed ? 'checked' : '') + '" data-id="' + escapeHtml(c.id) + '">' +
          '<div class="case-head">' +
            '<span class="case-id">' + escapeHtml(c.id) + '</span>' +
            '<span class="case-title">' + escapeHtml(c.title) + '</span>' +
            '<div class="badges">' + badges + '</div>' +
            '<label class="review-check" onclick="event.stopPropagation()"><input type="checkbox" class="rv-box" data-id="' + escapeHtml(c.id) + '" ' + (isReviewed ? 'checked' : '') + ' /> 已阅</label>' +
          '</div>' +
          '<div class="case-body">' +
            overlayHtml +
            turnsHtml +
            '<div class="criteria-panel">' +
              '<div class="criteria-summary"><strong>考察总览：</strong>' + escapeHtml(c.criteria) + '</div>' +
              renderBlocks(c.blocks) +
              hardChecksHtml +
            '</div>' +
          '</div>' +
        '</div>';
      }).join('');

      contentEl.querySelectorAll('.case-head').forEach(head => {
        head.addEventListener('click', () => {
          head.parentElement.classList.toggle('open');
        });
      });

      contentEl.querySelectorAll('.rv-box').forEach(box => {
        box.addEventListener('change', () => {
          const id = box.dataset.id;
          if (box.checked) reviewedSet.add(id);
          else reviewedSet.delete(id);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(reviewedSet)));
          box.closest('.case-card').classList.toggle('checked', box.checked);
          countEl.textContent = '当前显示 ' + list.length + ' 题（已勾选审阅 ' + reviewedSet.size + '/' + CASES.length + ' 题）';
        });
      });
    }

    searchEl.addEventListener('input', () => {
      searchKeyword = searchEl.value;
      renderBody();
    });
    document.getElementById('expandAllBtn').addEventListener('click', () => {
      defaultOpenAll = true;
      renderBody();
    });
    document.getElementById('collapseAllBtn').addEventListener('click', () => {
      defaultOpenAll = false;
      renderBody();
    });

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
  totalCases: cases.length,
  totalTurns,
  mdOutPath: MD_OUT_PATH,
  htmlOutPath: HTML_OUT_PATH,
}, null, 2));
