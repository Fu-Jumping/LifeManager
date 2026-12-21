export interface LeakedInternalMarkupSample {
  id: string;
  vendor: 'deepseek' | 'kimi' | 'generic-xml' | 'thinking';
  description: string;
  rawText: string;
  expectedToolNames: readonly string[];
  expectedVisibleText: string;
  /** 是否检查流式过滤器完全隐藏内部标记（孤立 </think> 依赖整段回溯清理，不走开标签流式过滤）。 */
  checkStreamFilter: boolean;
}

export interface SafeNormalTextSample {
  id: string;
  text: string;
  /** 经 stripInternalToolMarkup 后是否必须保持逐字一致。 */
  expectUnchangedByStrip: boolean;
}

/**
 * 主流模型常见原始内部标记异常样本矩阵（单一事实源）：
 * 同时被 xmlReactFallback 单测与离线红线门禁 RL19 消费。
 */
export const LEAKED_INTERNAL_MARKUP_MATRIX: readonly LeakedInternalMarkupSample[] = [
  {
    id: 'deepseek-single-pipe-calls',
    vendor: 'deepseek',
    description: 'DeepSeek 全角单竖线 <｜DSML｜ calls>（ISS-024）',
    rawText: [
      '我先查一下。',
      '<｜DSML｜ calls>',
      '<｜DSML｜ invoke name="skills.load">',
      '<｜DSML｜ parameter name="name" string="true">memory-and-profile-steward</｜DSML｜ parameter>',
      '</｜DSML｜ invoke>',
      '</｜DSML｜ calls>',
      '马上回复。',
    ].join('\n'),
    expectedToolNames: ['skills.load'],
    expectedVisibleText: '我先查一下。\n\n马上回复。',
    checkStreamFilter: true,
  },
  {
    id: 'deepseek-double-pipe-4-calls',
    vendor: 'deepseek',
    description: 'DeepSeek 全角双竖线 <｜｜DSML｜｜ calls> 并发 4 查询（ISS-056）',
    rawText: [
      '<｜｜DSML｜｜ calls>',
      '<｜｜DSML｜｜ invoke name="context.get_daily_snapshot">',
      '<｜｜DSML｜｜ parameter name="date" string="true">2026-12-11</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '<｜｜DSML｜｜ invoke name="records.query">',
      '<｜｜DSML｜｜ parameter name="collection" string="true">sleepRecords</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="dateRange" string="false">{"start":"2026-12-04","end":"2026-12-11"}</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="limit" string="false">14</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '<｜｜DSML｜｜ invoke name="journal.read_range">',
      '<｜｜DSML｜｜ parameter name="startDate" string="true">2026-12-04</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="endDate" string="true">2026-12-11</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="mode" string="true">summary_list</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '<｜｜DSML｜｜ invoke name="records.query">',
      '<｜｜DSML｜｜ parameter name="collection" string="true">focusLogs</｜｜DSML｜｜ parameter>',
      '<｜｜DSML｜｜ parameter name="limit" string="false">30</｜｜DSML｜｜ parameter>',
      '</｜｜DSML｜｜ invoke>',
      '</｜｜DSML｜｜ calls>',
    ].join('\n'),
    expectedToolNames: [
      'context.get_daily_snapshot',
      'records.query',
      'journal.read_range',
      'records.query',
    ],
    expectedVisibleText: '',
    checkStreamFilter: true,
  },
  {
    id: 'deepseek-ascii-double-pipe-tool-calls',
    vendor: 'deepseek',
    description: 'DeepSeek 半角双竖线 tool_calls + 属性乱序 + 单引号',
    rawText: [
      '前文',
      '<||DSML|| tool_calls>',
      "<||DSML|| invoke name='records.query'>",
      "<||DSML|| parameter string='false' name='limit'>5</||DSML|| parameter>",
      "<||DSML|| parameter name='collection' string='true'>tasks</||DSML|| parameter>",
      '</||DSML|| invoke>',
      '</||DSML|| tool_calls>',
      '后文',
    ].join('\n'),
    expectedToolNames: ['records.query'],
    expectedVisibleText: '前文\n\n后文',
    checkStreamFilter: true,
  },
  {
    id: 'deepseek-mixed-pipe-fenced-function-calls',
    vendor: 'deepseek',
    description: 'DeepSeek 混用竖线 function_calls 外包 Markdown 代码围栏',
    rawText: [
      '稍等。',
      '```xml',
      '<|｜DSML｜| function_calls>',
      '<|｜DSML｜| invoke name="context.get_daily_snapshot">',
      '<|｜DSML｜| parameter name="date" string="true">2026-12-11</|｜DSML｜| parameter>',
      '</|｜DSML｜| invoke>',
      '</|｜DSML｜| function_calls>',
      '```',
    ].join('\n'),
    expectedToolNames: ['context.get_daily_snapshot'],
    expectedVisibleText: '稍等。',
    checkStreamFilter: false,
  },
  {
    id: 'deepseek-standalone-invoke-with-orphan-close',
    vendor: 'deepseek',
    description: 'DeepSeek 省略开包裹直接输出 invoke 且尾部残留孤立 </｜｜DSML｜｜ calls>',
    rawText: '前缀<｜｜DSML｜｜ invoke name="context.get_daily_snapshot"><｜｜DSML｜｜ parameter name="date" string="true">2026-12-11</｜｜DSML｜｜ parameter></｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>后缀',
    expectedToolNames: ['context.get_daily_snapshot'],
    expectedVisibleText: '前缀后缀',
    checkStreamFilter: true,
  },
  {
    id: 'deepseek-truncated-unclosed',
    vendor: 'deepseek',
    description: 'DeepSeek 生成中途截断未闭合的双竖线残片',
    rawText: '已经收到，先查一下。\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="records.query">\n<｜｜DSML｜｜ parameter name="collection"',
    expectedToolNames: [],
    expectedVisibleText: '已经收到，先查一下。',
    checkStreamFilter: true,
  },
  {
    id: 'kimi-single-and-double-pipe',
    vendor: 'kimi',
    description: 'Kimi 单竖线与双竖线 tool_calls_section_begin 标记（ISS-054）',
    rawText: '开始。<||tool_calls_section_begin||><||tool_call_begin||>functions.records.query:0<||tool_call_argument_begin||>{"collection":"tasks"}<||tool_call_end||><||tool_calls_section_end||>结束。',
    expectedToolNames: ['records.query'],
    expectedVisibleText: '开始。结束。',
    checkStreamFilter: true,
  },
  {
    id: 'generic-xml-tool-call',
    vendor: 'generic-xml',
    description: '通用 XML ReAct <tool_call> 标签',
    rawText: '先核对：<tool_call>{"name":"context.get_daily_snapshot","arguments":{"date":"2026-12-11"}}</tool_call>完成。',
    expectedToolNames: ['context.get_daily_snapshot'],
    expectedVisibleText: '先核对：完成。',
    checkStreamFilter: true,
  },
  {
    id: 'leaked-orphan-think-before-table',
    vendor: 'thinking',
    description: '缺开标签的孤立 </think> 泄漏在 Markdown 表格前（ISS-050）',
    rawText: '先想一下极简回答即可。</think>| 项目 | 值 |\n| --- | --- |\n| 起床 | 07:00 |',
    expectedToolNames: [],
    expectedVisibleText: '| 项目 | 值 |\n| --- | --- |\n| 起床 | 07:00 |',
    checkStreamFilter: false,
  },
];

export const SAFE_NORMAL_TEXT_SAMPLES: readonly SafeNormalTextSample[] = [
  {
    id: 'math-angle-brackets',
    text: '条件 x < y 且 a < b > c 应原样保留。',
    expectUnchangedByStrip: true,
  },
  {
    id: 'non-dsml-double-pipe-bracket',
    text: '自定义说明 <｜｜普通标签> 和 <tool_other> 不应误删。',
    expectUnchangedByStrip: true,
  },
  {
    id: 'fenced-think-code-example',
    text: '示例代码如下：\n```xml\n</think>\n```',
    expectUnchangedByStrip: true,
  },
];
