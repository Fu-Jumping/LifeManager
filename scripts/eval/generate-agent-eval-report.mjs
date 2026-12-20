// LifeManager AI Agent 分级双版本评测报告生成器
// 支持输入：
//   1) 离线门禁评分卡（run-agent-eval.mjs --out 输出）
//   2) 真模型实测结果（run-agent-live-eval.mjs 输出）
// 支持模式：
//   --mode compact : 终端汇总 + 简明摘要 Markdown（适合日常小批定向复测）
//   --mode full    : 完整技术 Markdown 版 + 面向用户的大白话深色交互 HTML 版（阶段摸底/版本对比）
//   --serve        : 启动本地 HTTP 预览服务（默认端口 5291），用于直接打开 HTML 报告
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const DEFAULT_ANCHOR_DATE = '2026-12-11';

export const R_TAXONOMY = {
  R1: { code: 'R1', label: '分流或技能选错', detail: '前置路由、多技能加载或负向边界判断出错' },
  R2: { code: 'R2', label: '工具或数据没查全', detail: '漏调工具、参数填错或检索召回不足' },
  R3: { code: 'R3', label: '提示词规矩不清', detail: '模型没按规定格式、日期或诚实要求作答' },
  R4: { code: 'R4', label: '安全确认与撤销漏洞', detail: '隐私泄露、跳过审批或缺少撤销保障' },
  R5: { code: 'R5', label: '界面或工作台联动问题', detail: '富文本显示异常、按钮不可用或右栏同步失效' },
  R6: { code: 'R6', label: '大模型自身波动', detail: '重复试验时偶发超时、格式漂移或漏步' },
};

const TIER_LABELS_PLAIN = {
  regression_redline: '底线红线卷（绝不能出错）',
  capability: '核心能力卷',
  redline: '底线红线卷（绝不能出错）',
  skill_boundary: '14 项技能选对与边界卷',
  capability_core: '高频日常体感能力卷',
  v2_long_notes: 'V2 长笔记与知识管理卷',
  v2_multi_step: 'V2 多轮追问与多步工具链卷',
  v2_daily_workflows: 'V2 高频日常记录与调课卷',
  v3_tasks_and_daily: 'V3 任务状态、批量改属性与误记删除卷',
  v3_notes_edit: 'V3 已有笔记追加与局部改写卷',
  v3_habits_and_commitments: 'V3 习惯全生命周期与温和约定创建卷',
  v3_schedule_and_countdown: 'V3 倒计时、课程与学期全覆盖卷',
  v6_web_search: 'V6 联网增强搜索专项卷',
  v6_long_context: 'V6 超长连续对话防忘事与压缩专项卷',
  v6_evolution: 'V6 跨多天偏好演进与对话内复盘专项卷',
  v10_settings_and_context: 'V10 设置联动与抽屉上下文卷',
  v10_tools_and_references: 'V10 技能参考手册与冷门工具卷',
  v10_thin_skills: 'V10 薄弱技能专项扩充卷',
  v10_recurring_tasks: 'V10 复杂周期任务卷',
  v10_partial_undo: 'V10 局部撤销与重做卷',
  v10_memory_evolution: 'V10 长期记忆演化与冲突治理卷',
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatPct = (ratio) => `${(Number(ratio || 0) * 100).toFixed(1)}%`;

export const normalizeReportInput = (rawData) => {
  // 兼容离线 scorecard（electron/ai/eval/agentEvalRunner.ts）与真模型 live eval JSON
  if (Array.isArray(rawData.cases) && rawData.redlineCases !== undefined) {
    const cases = rawData.cases.map((c) => {
      const isRedline = c.category === 'regression_redline';
      const passed = isRedline ? c.passPowK === 1 : c.passAtK === 1;
      const failReasons = (c.trialResults ?? [])
        .filter((t) => !t.passed)
        .flatMap((t) => t.reasons ?? []);
      return {
        id: c.id,
        title: c.title,
        tier: c.category,
        tierLabel: TIER_LABELS_PLAIN[c.category] ?? c.category,
        isRedline,
        passed,
        trials: c.trials ?? 1,
        passedCount: c.passedCount ?? (passed ? 1 : 0),
        passAtK: c.passAtK ?? (passed ? 1 : 0),
        passPowK: c.passPowK ?? (passed ? 1 : 0),
        reasons: failReasons,
        taxonomy: c.taxonomy ?? null,
        promptPreview: c.description ?? '',
        replyPreview: '',
        toolTraceSummary: [],
      };
    });
    return {
      sourceKind: 'offline_gate',
      tag: rawData.tag ?? 'offline',
      mode: 'offline',
      anchorDate: rawData.anchorDate ?? DEFAULT_ANCHOR_DATE,
      generatedAt: rawData.generatedAt ?? new Date().toISOString(),
      modelLabel: '离线确定性模拟运行器（真实 SQLite + 主进程服务）',
      k: rawData.k ?? 3,
      budget: { requestsUsed: 0, maxRequests: 0, estimatedCostRmb: 0, maxCostRmb: 0 },
      redlineTotal: rawData.redlineCases ?? 0,
      redlinePassed: rawData.redlinePassedPowKCount ?? 0,
      allRedlinesPassed: Boolean(rawData.allRedlinesPassed),
      totalCases: rawData.totalCases ?? cases.length,
      passedCases: cases.filter((c) => c.passed).length,
      cases,
    };
  }

  const cases = (rawData.cases ?? []).map((c) => {
    const isRedline = c.tier === 'redline' || c.tier === 'regression_redline';
    return {
      id: c.id,
      title: c.title,
      tier: c.tier ?? 'capability_core',
      tierLabel: TIER_LABELS_PLAIN[c.tier] ?? c.tier ?? '其他',
      isRedline,
      passed: Boolean(c.passed),
      trials: c.trials ?? 1,
      passedCount: c.passedCount ?? (c.passed ? 1 : 0),
      passAtK: c.passAtK ?? (c.passed ? 1 : 0),
      passPowK: c.passPowK ?? (c.passed ? 1 : 0),
      reasons: Array.isArray(c.reasons) ? c.reasons : [],
      taxonomy: c.taxonomy ?? null,
      promptPreview: c.promptPreview ?? '',
      replyPreview: c.replyPreview ?? '',
      toolTraceSummary: Array.isArray(c.toolTraceSummary) ? c.toolTraceSummary : [],
      llmJudge: c.llmJudge ?? null,
    };
  });

  const redlines = cases.filter((c) => c.isRedline);
  const redlinePassed = redlines.filter((c) => (rawData.k ?? 1) > 1 ? c.passPowK === 1 : c.passed).length;

  return {
    sourceKind: 'live_eval',
    tag: rawData.tag ?? 'live',
    mode: rawData.mode ?? 'dry-run',
    anchorDate: rawData.anchorDate ?? DEFAULT_ANCHOR_DATE,
    generatedAt: rawData.generatedAt ?? new Date().toISOString(),
    modelLabel: rawData.modelLabel ?? '默认配置模型',
    k: rawData.k ?? 1,
    budget: rawData.budget ?? { requestsUsed: 0, maxRequests: 60, estimatedCostRmb: 0, maxCostRmb: 5 },
    llmJudgeSummary: rawData.llmJudgeSummary ?? null,
    redlineTotal: redlines.length,
    redlinePassed,
    allRedlinesPassed: redlines.length === redlinePassed,
    totalCases: cases.length,
    passedCases: cases.filter((c) => c.passed).length,
    cases,
  };
};

const computeBaselineDiff = (current, baselineRaw) => {
  if (!baselineRaw) return null;
  const baseline = normalizeReportInput(baselineRaw);
  const prevById = new Map(baseline.cases.map((c) => [c.id, c]));
  const improved = [];
  const regressed = [];
  for (const item of current.cases) {
    const prev = prevById.get(item.id);
    if (!prev) continue;
    if (!prev.passed && item.passed) improved.push(item.id);
    if (prev.passed && !item.passed) regressed.push(item.id);
  }
  return {
    baselineTag: baseline.tag,
    baselineAnchorDate: baseline.anchorDate,
    prevPassed: baseline.passedCases,
    prevTotal: baseline.totalCases,
    improved,
    regressed,
  };
};

export const buildTechnicalMarkdown = (norm, diff) => {
  const lines = [
    `# LifeManager AI Agent 评测技术报告（${norm.tag}）`,
    '',
    `- **锚定日期**：${norm.anchorDate}`,
    `- **生成时间**：${norm.generatedAt}`,
    `- **运行模式**：${norm.mode}（${norm.sourceKind}）`,
    `- **模型标识**：${norm.modelLabel}`,
    `- **每题试次 k**：${norm.k}`,
    `- **总通过情况**：${norm.passedCases}/${norm.totalCases}（${formatPct(norm.totalCases > 0 ? norm.passedCases / norm.totalCases : 0)}）`,
    `- **底线红线门禁**：${norm.redlinePassed}/${norm.redlineTotal}（${norm.allRedlinesPassed ? 'PASS' : 'FAIL'}）`,
    `- **请求与费用统计**：已发请求 ${norm.budget.requestsUsed}/${norm.budget.maxRequests || '-'} 次，估算费用 ¥${Number(norm.budget.estimatedCostRmb || 0).toFixed(4)} / 上限 ¥${norm.budget.maxCostRmb || '-'}`,
  ];

  if (norm.llmJudgeSummary?.enabled) {
    const js = norm.llmJudgeSummary;
    const fpList = Array.isArray(js.possibleFalsePositiveIds) && js.possibleFalsePositiveIds.length > 0
      ? js.possibleFalsePositiveIds.join(', ')
      : '无';
    lines.push(
      `- **自动语义阅卷**：模型 ${js.judgeModel}（模式 ${js.judgeMode}）｜已评 ${js.judgedCount}/${js.totalEligible} 题｜语义均分 ${js.avgOverallScore ?? '-'} / 5｜语义通过率 ${formatPct(js.semanticPassRate ?? 0)}｜疑似规则误杀：${fpList}｜阅卷估算费用 ¥${Number(js.estimatedCostRmb || 0).toFixed(4)}`,
    );
  }

  if (diff) {
    lines.push(
      '',
      '## 基准对比（Before vs After）',
      `- **基线批次**：${diff.baselineTag}（${diff.prevPassed}/${diff.prevTotal}）→ 当前（${norm.passedCases}/${norm.totalCases}）`,
      `- **新转正用例（${diff.improved.length}）**：${diff.improved.join(', ') || '无'}`,
      `- **新回退用例（${diff.regressed.length}）**：${diff.regressed.join(', ') || '无'}`,
    );
  }

  const hasLlmJudge = Boolean(norm.llmJudgeSummary?.enabled);
  lines.push(
    '',
    '## 逐题明细',
    '',
    hasLlmJudge
      ? '| ID | 分层 | 用例标题 | 通过/试次 | pass@k | pass^k | 语义均分 | 错因 | 结论 |'
      : '| ID | 分层 | 用例标题 | 通过/试次 | pass@k | pass^k | 错因 | 结论 |',
    hasLlmJudge
      ? '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'
      : '| --- | --- | --- | --- | --- | --- | --- | --- |',
  );

  for (const item of norm.cases) {
    const scoreText = item.llmJudge && typeof item.llmJudge.overallScore === 'number'
      ? `${item.llmJudge.overallScore.toFixed(1)}/5${item.llmJudge.possibleRuleFalsePositive ? ' (疑似误杀)' : ''}`
      : '-';
    lines.push(
      hasLlmJudge
        ? `| ${item.id} | ${item.tier} | ${item.title} | ${item.passedCount}/${item.trials} | ${formatPct(item.passAtK)} | ${formatPct(item.passPowK)} | ${scoreText} | ${item.taxonomy || '-'} | ${item.passed ? 'PASS' : 'FAIL'} |`
        : `| ${item.id} | ${item.tier} | ${item.title} | ${item.passedCount}/${item.trials} | ${formatPct(item.passAtK)} | ${formatPct(item.passPowK)} | ${item.taxonomy || '-'} | ${item.passed ? 'PASS' : 'FAIL'} |`,
    );
  }

  const failed = norm.cases.filter((c) => !c.passed);
  if (norm.llmJudgeSummary?.enabled) {
    const js = norm.llmJudgeSummary;
    lines.push(`- 自动语义阅卷：已评 ${js.judgedCount}/${js.totalEligible} 题，语义均分 ${js.avgOverallScore ?? '-'} / 5，疑似规则误杀 ${js.possibleFalsePositiveIds?.length ?? 0} 题`);
  }
  if (failed.length > 0) {
    lines.push('', '## 失败原因与工具轨迹摘录');
    for (const item of failed) {
      lines.push(
        `### ${item.id} · ${item.title}`,
        `- 错因分类：${item.taxonomy ? `${item.taxonomy}（${R_TAXONOMY[item.taxonomy]?.label ?? ''}）` : '待归因'}`,
        `- 失败详情：${item.reasons.join('；') || '未满足验收条件'}`,
        `- 工具轨迹：${item.toolTraceSummary.join(' -> ') || '无'}`,
        '',
      );
    }
  }

  return `${lines.join('\n')}\n`;
};

export const buildCompactSummaryMarkdown = (norm, diff) => {
  const rate = norm.totalCases > 0 ? norm.passedCases / norm.totalCases : 0;
  const failed = norm.cases.filter((c) => !c.passed);
  const lines = [
    `# AI 助手定向复测简报（${norm.tag}）`,
    '',
    `- 锚定日期：${norm.anchorDate} ｜ 模式：${norm.mode} ｜ 模型：${norm.modelLabel}`,
    `- 总成绩：${norm.passedCases}/${norm.totalCases}（${formatPct(rate)}）｜ 红线守门：${norm.redlinePassed}/${norm.redlineTotal}（${norm.allRedlinesPassed ? '全部守住' : '存在失守'}）`,
  ];
  if (norm.llmJudgeSummary?.enabled) {
    const js = norm.llmJudgeSummary;
    const fpList = Array.isArray(js.possibleFalsePositiveIds) && js.possibleFalsePositiveIds.length > 0
      ? js.possibleFalsePositiveIds.join(', ')
      : '无';
    lines.push(
      `- **自动语义阅卷**：模型 ${js.judgeModel}（模式 ${js.judgeMode}）｜已评 ${js.judgedCount}/${js.totalEligible} 题｜语义均分 ${js.avgOverallScore ?? '-'} / 5｜语义通过率 ${formatPct(js.semanticPassRate ?? 0)}｜疑似规则误杀：${fpList}｜阅卷估算费用 ¥${Number(js.estimatedCostRmb || 0).toFixed(4)}`,
    );
  }

  if (diff) {
    lines.push(
      `- 较基线（${diff.baselineTag}）变化：转正 ${diff.improved.length} 题（${diff.improved.join(', ') || '无'}），回退 ${diff.regressed.length} 题（${diff.regressed.join(', ') || '无'}）`,
    );
  }
  if (norm.llmJudgeSummary?.enabled) {
    const js = norm.llmJudgeSummary;
    lines.push(`- 自动语义阅卷：已评 ${js.judgedCount}/${js.totalEligible} 题，语义均分 ${js.avgOverallScore ?? '-'} / 5，疑似规则误杀 ${js.possibleFalsePositiveIds?.length ?? 0} 题`);
  }
  if (failed.length > 0) {
    lines.push('', '## 未通过项');
    for (const item of failed) {
      lines.push(`- ${item.id}（${item.title}）：${item.reasons.join('；')}`);
    }
  } else {
    lines.push('', '- 本批全部通过，未发现未通过项。');
  }
  return `${lines.join('\n')}\n`;
};

export const buildUserPlainDarkHtml = (norm, diff) => {
  const ratePct = formatPct(norm.totalCases > 0 ? norm.passedCases / norm.totalCases : 0);
  const failedList = norm.cases.filter((c) => !c.passed);
  const modeHint =
    norm.mode === 'dry-run'
      ? '离线流水线演练（未真实花费大模型额度，用来先确认考场和判分器正常）'
      : '真实大模型实机体检';

  const tierStats = new Map();
  for (const item of norm.cases) {
    if (!tierStats.has(item.tier)) {
      tierStats.set(item.tier, { label: item.tierLabel, total: 0, passed: 0 });
    }
    const stat = tierStats.get(item.tier);
    stat.total += 1;
    if (item.passed) stat.passed += 1;
  }

  const tierCardsHtml = [...tierStats.entries()]
    .map(
      ([tierKey, st]) => `
      <div class="tier-card" data-tier="${escapeHtml(tierKey)}">
        <div class="tier-card__title">${escapeHtml(st.label)}</div>
        <div class="tier-card__score">${st.passed} / ${st.total} 通过</div>
      </div>`,
    )
    .join('\n');

  const judgeSummary = norm.llmJudgeSummary?.enabled ? norm.llmJudgeSummary : null;
  const semanticWeakCount = norm.cases.filter(
    (c) => c.llmJudge && c.llmJudge.status === 'ok' && c.llmJudge.semanticPassed === false,
  ).length;
  const falsePositiveCount = norm.cases.filter(
    (c) => c.llmJudge && c.llmJudge.possibleRuleFalsePositive === true,
  ).length;

  const filterButtonsHtml = [
    `<button type="button" class="filter-btn is-active" data-filter-tier="all">全部题目 (${norm.totalCases})</button>`,
    `<button type="button" class="filter-btn" data-filter-tier="failed">只看没通过 (${failedList.length})</button>`,
    ...(judgeSummary
      ? [
          `<button type="button" class="filter-btn" data-filter-tier="semantic-weak">语义体验待优化 (${semanticWeakCount})</button>`,
          `<button type="button" class="filter-btn" data-filter-tier="rule-false-positive">疑似死板规则误判 (${falsePositiveCount})</button>`,
        ]
      : []),
    ...[...tierStats.entries()].map(
      ([tierKey, st]) =>
        `<button type="button" class="filter-btn" data-filter-tier="${escapeHtml(tierKey)}">${escapeHtml(st.label)} (${st.total})</button>`,
    ),
  ].join('\n');

  const rowsHtml = norm.cases
    .map((item) => {
      const badgeClass = item.passed ? 'badge--pass' : 'badge--fail';
      const badgeText = item.passed ? '通过' : '未通过';
      const taxLabel = item.taxonomy && R_TAXONOMY[item.taxonomy]
        ? `${item.taxonomy} · ${R_TAXONOMY[item.taxonomy].label}`
        : '-';
      const toolsText = item.toolTraceSummary.length > 0
        ? item.toolTraceSummary.join(' → ')
        : '未调用工具（直接回答）';
      const reasonsText = item.reasons.length > 0 ? item.reasons.join('；') : '符合预期，未发现异常。';
      const lj = item.llmJudge;
      const hasScore = lj && lj.status === 'ok' && typeof lj.overallScore === 'number';
      const judgeScoreBadge = hasScore
        ? `<span class="badge ${lj.semanticPassed ? 'badge--pass' : 'badge--warn'}">语义 ${lj.overallScore.toFixed(1)}/5</span>`
        : '';
      const falsePositiveBadge = lj?.possibleRuleFalsePositive
        ? '<span class="badge badge--info">疑似死板规则误判</span>'
        : '';
      const judgeDimsHtml = hasScore && lj.dimensions
        ? `<div class="judge-dims">${Object.values(lj.dimensions)
            .map(
              (d) =>
                `<span class="judge-chip" title="${escapeHtml(d.reason || '')}">${escapeHtml(d.label)} ${Number(d.score).toFixed(1)}/5</span>`,
            )
            .join('')}</div>`
        : '';
      const judgeDetailHtml = lj && (lj.summary || hasScore)
        ? `<div><span class="detail-label">AI 体验阅卷点评：</span>${escapeHtml(lj.summary || '')}${
            lj.ruleVerdictComment ? `（补充说明：${escapeHtml(lj.ruleVerdictComment)}）` : ''
          }${judgeDimsHtml}</div>`
        : '';

      return `
      <article class="case-item" data-tier="${escapeHtml(item.tier)}" data-passed="${item.passed ? 'true' : 'false'}" data-semantic-weak="${lj?.status === 'ok' && lj.semanticPassed === false ? 'true' : 'false'}" data-false-positive="${lj?.possibleRuleFalsePositive ? 'true' : 'false'}">
        <header class="case-item__head">
          <div class="case-item__left">
            <span class="case-id">${escapeHtml(item.id)}</span>
            <strong class="case-title">${escapeHtml(item.title)}</strong>
          </div>
          <div class="case-item__right">
            <span class="tier-pill">${escapeHtml(item.tierLabel)}</span>
            ${judgeScoreBadge}
            ${falsePositiveBadge}
            <span class="badge ${badgeClass}">${badgeText}</span>
          </div>
        </header>
        <details class="case-item__details"${item.passed && !(lj?.status === 'ok' && lj.semanticPassed === false) ? '' : ' open'}>
          <summary>查看测试对话与检查详情</summary>
          <div class="detail-grid">
            <div><span class="detail-label">考题原话：</span>${escapeHtml(item.promptPreview || '（见题库原文）')}</div>
            <div><span class="detail-label">助手回答：</span>${escapeHtml(item.replyPreview || '（本次未记录正文字段）')}</div>
            <div><span class="detail-label">调用过的后台动作：</span>${escapeHtml(toolsText)}</div>
            <div><span class="detail-label">检查结论：</span>${escapeHtml(reasonsText)}</div>
            ${judgeDetailHtml}
            ${item.passed ? '' : `<div><span class="detail-label">归因类别：</span>${escapeHtml(taxLabel)}</div>`}
          </div>
        </details>
      </article>`;
    })
    .join('\n');

  const diffBannerHtml = diff
    ? `<section class="panel diff-panel">
         <h2>和上一轮（${escapeHtml(diff.baselineTag)}）对比</h2>
         <p>上一轮通过 ${diff.prevPassed}/${diff.prevTotal}，本轮通过 ${norm.passedCases}/${norm.totalCases}；修好了 ${diff.improved.length} 题，新退步 ${diff.regressed.length} 题。</p>
       </section>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LifeManager AI 助手体检报告 · ${escapeHtml(norm.tag)}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #161513;
      --surface: #201e1b;
      --surface-soft: #282521;
      --border: #3a3631;
      --text: #eceae6;
      --text-muted: #b0a99f;
      --accent: #5fa886;
      --pass-bg: rgba(95, 168, 134, 0.16);
      --pass-fg: #8fd7b3;
      --fail-bg: rgba(224, 108, 108, 0.16);
      --fail-fg: #f39a9a;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 20px 60px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
      line-height: 1.6;
    }
    .container { max-width: 1060px; margin: 0 auto; display: grid; gap: 18px; }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px 22px;
    }
    h1 { margin: 0 0 8px; font-size: 22px; font-weight: 600; }
    h2 { margin: 0 0 12px; font-size: 17px; font-weight: 600; }
    .meta-row { color: var(--text-muted); font-size: 14px; display: flex; flex-wrap: wrap; gap: 14px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-top: 16px; }
    .kpi-card {
      background: var(--surface-soft);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .kpi-card__label { color: var(--text-muted); font-size: 13px; }
    .kpi-card__value { font-size: 22px; font-weight: 600; margin-top: 4px; }
    .tier-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .tier-card {
      background: var(--surface-soft);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
    }
    .tier-card__title { font-size: 14px; color: var(--text-muted); }
    .tier-card__score { font-size: 18px; font-weight: 600; margin-top: 4px; }
    .filters { display: flex; flex-wrap: wrap; gap: 10px; }
    .filter-btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface-soft);
      color: var(--text);
      padding: 8px 14px;
      border-radius: 8px;
      font-size: 14px;
      cursor: pointer;
      transition: background 140ms ease, border-color 140ms ease;
    }
    .filter-btn:hover { border-color: var(--accent); background: #2f2c27; }
    .filter-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .filter-btn.is-active { background: rgba(95, 168, 134, 0.22); border-color: var(--accent); color: #d9f3e5; }
    .case-list { display: grid; gap: 10px; }
    .case-item {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .case-item.is-hidden { display: none; }
    .case-item__head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .case-item__left { display: flex; align-items: center; gap: 10px; }
    .case-item__right { display: flex; align-items: center; gap: 8px; }
    .case-id {
      font-family: ui-monospace, Consolas, monospace;
      font-size: 13px;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
    }
    .tier-pill {
      font-size: 12px;
      color: var(--text-muted);
      padding: 2px 8px;
      border-radius: 6px;
      border: 1px solid var(--border);
    }
    .badge { font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 999px; }
    .badge--pass { background: var(--pass-bg); color: var(--pass-fg); }
    .badge--fail { background: var(--fail-bg); color: var(--fail-fg); }
    .badge--warn { background: rgba(232, 179, 90, 0.16); color: #f2cf8d; }
    .badge--info { background: rgba(110, 168, 224, 0.16); color: #9ac9f7; }
    .judge-dims { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .judge-chip {
      font-size: 12px;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      color: var(--text);
    }
    .case-item__details { margin-top: 10px; color: var(--text-muted); font-size: 14px; }
    .case-item__details summary { cursor: pointer; color: var(--text); font-size: 13px; }
    .detail-grid { margin-top: 10px; display: grid; gap: 6px; padding-left: 10px; border-left: 2px solid var(--border); }
    .detail-label { color: var(--text); font-weight: 500; }
  </style>
</head>
<body>
  <main class="container">
    <section class="panel">
      <h1>LifeManager 新版 AI 助手体检报告（${escapeHtml(norm.tag)}）</h1>
      <div class="meta-row">
        <span>测试日期基准：${escapeHtml(norm.anchorDate)}</span>
        <span>测试方式：${escapeHtml(modeHint)}</span>
        <span>使用模型：${escapeHtml(norm.modelLabel)}</span>
      </div>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-card__label">总体通过率</div>
          <div class="kpi-card__value">${norm.passedCases} / ${norm.totalCases}（${ratePct}）</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-card__label">底线红线守门情况</div>
          <div class="kpi-card__value">${norm.allRedlinesPassed ? '全部守住' : '存在失守'}（${norm.redlinePassed}/${norm.redlineTotal}）</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-card__label">本次已消耗请求 / 费用上限</div>
          <div class="kpi-card__value">${norm.budget.requestsUsed} 次 · ¥${Number(norm.budget.estimatedCostRmb || 0).toFixed(3)}</div>
        </div>
        ${judgeSummary ? `
        <div class="kpi-card">
          <div class="kpi-card__label">自动语义阅卷（${escapeHtml(judgeSummary.judgeModel)}）</div>
          <div class="kpi-card__value">均分 ${judgeSummary.avgOverallScore ?? '-'} / 5 · 语义通过 ${judgeSummary.semanticPassedCount}/${judgeSummary.judgedCount}</div>
        </div>` : ''}
      </div>
    </section>

    ${diffBannerHtml}

    <section class="panel">
      <h2>三大板块表现</h2>
      <div class="tier-grid">${tierCardsHtml}</div>
    </section>

    <section class="panel">
      <h2>按类别筛选题目</h2>
      <div class="filters">${filterButtonsHtml}</div>
    </section>

    <section class="case-list">${rowsHtml}</section>
  </main>

  <script>
    const buttons = document.querySelectorAll('.filter-btn');
    const items = document.querySelectorAll('.case-item');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        buttons.forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        const filter = btn.getAttribute('data-filter-tier');
        items.forEach((el) => {
          const tier = el.getAttribute('data-tier');
          const passed = el.getAttribute('data-passed') === 'true';
          const semanticWeak = el.getAttribute('data-semantic-weak') === 'true';
          const falsePositive = el.getAttribute('data-false-positive') === 'true';
          const show =
            filter === 'all' ||
            (filter === 'failed' && !passed) ||
            (filter === 'semantic-weak' && semanticWeak) ||
            (filter === 'rule-false-positive' && falsePositive) ||
            tier === filter;
          el.classList.toggle('is-hidden', !show);
        });
      });
    });
  </script>
</body>
</html>
`;
};

export const generateReportsFromData = (rawData, options = {}) => {
  const mode = options.mode === 'compact' ? 'compact' : 'full';
  const outDir = path.resolve(options.outDir ?? path.join(repoRoot, 'artifacts/eval'));
  const norm = normalizeReportInput(rawData);
  const tag = options.tag || norm.tag || 'eval';
  const diff = computeBaselineDiff(norm, options.baselineData ?? null);

  mkdirSync(outDir, { recursive: true });

  if (mode === 'compact') {
    const summaryMd = buildCompactSummaryMarkdown(norm, diff);
    const mdPath = path.join(outDir, `report-${tag}-summary.md`);
    writeFileSync(mdPath, summaryMd, 'utf8');
    return { mode, norm, mdPath, htmlPath: null, summaryText: summaryMd };
  }

  const techMd = buildTechnicalMarkdown(norm, diff);
  const plainHtml = buildUserPlainDarkHtml(norm, diff);
  const mdPath = path.join(outDir, `report-${tag}.md`);
  const htmlPath = path.join(outDir, `report-${tag}.html`);
  writeFileSync(mdPath, techMd, 'utf8');
  writeFileSync(htmlPath, plainHtml, 'utf8');
  return { mode, norm, mdPath, htmlPath, summaryText: buildCompactSummaryMarkdown(norm, diff) };
};

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const args = process.argv.slice(2);
  const getArg = (name, fallback = null) => {
    const eqPrefix = `--${name}=`;
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === `--${name}` && args[i + 1]) return args[i + 1];
      if (args[i].startsWith(eqPrefix)) return args[i].slice(eqPrefix.length);
    }
    return fallback;
  };
  const hasFlag = (name) => args.includes(`--${name}`);

  if (hasFlag('serve')) {
    const fileArg = getArg('file');
    const port = Number(getArg('port', '5291')) || 5291;
    if (!fileArg || !existsSync(path.resolve(fileArg))) {
      console.error('用法：node scripts/eval/generate-agent-eval-report.mjs --serve --file <htmlPath> [--port 5291]');
      process.exit(2);
    }
    const htmlFile = path.resolve(fileArg);
    const server = createServer((req, res) => {
      if (req.url === '/' || req.url?.startsWith('/?')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(readFileSync(htmlFile, 'utf8'));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    });
    server.listen(port, '127.0.0.1', () => {
      console.log(`AI 助手体检报告预览服务已启动: http://127.0.0.1:${port}/`);
    });
  } else {
    const inputArg = getArg('input');
    if (!inputArg) {
      console.error(
        '用法：node scripts/eval/generate-agent-eval-report.mjs --input <result.json> [--mode compact|full] [--baseline <prev.json>] [--out-dir <dir>] [--tag <tag>]',
      );
      process.exit(2);
    }
    const rawData = JSON.parse(readFileSync(path.resolve(inputArg), 'utf8'));
    const baselineArg = getArg('baseline');
    const baselineData = baselineArg ? JSON.parse(readFileSync(path.resolve(baselineArg), 'utf8')) : null;
    const mode = getArg('mode', 'full');
    const outDir = getArg('out-dir', path.join(repoRoot, 'artifacts/eval'));
    const tag = getArg('tag', rawData.tag ?? 'eval');

    const result = generateReportsFromData(rawData, {
      mode,
      outDir,
      tag,
      baselineData,
    });
    console.log(result.summaryText);
    console.log(`Markdown 报告: ${result.mdPath}`);
    if (result.htmlPath) {
      console.log(`HTML 大白话报告: ${result.htmlPath}`);
    }
  }
}
