# LifeManager 新版 AI 助手双跑道评测与持续优化运转机制（SOP）

- **最后更新**：2026-12-11
- **固定锚定日期基准**：`2026-12-11`（周五，参考时刻 `2026-12-11T10:00:00+08:00`）
- **适用范围**：主控对话、子代理修复对话与产品验收流程

---

## 一、双跑道定位与分工

1. **跑道 1 — 离线快速回归门禁（每次改代码必跑，约 3 秒）**
   - 入口：`node scripts/eval/run-agent-eval.mjs [--out artifacts/eval/scorecard-latest.json]`
   - 用途：基于真实内存 SQLite v2 + 主进程 `createAIAgentService` 验证 **22 项核心逻辑（14 条底线红线 + 8 项核心能力）**，算 `pass@3` 与 `pass^3`。
   - 上线硬门槛：14 条红线必须达到 `pass^3 = 100%`（连跑 3 次全部通过）。

2. **跑道 2 — 真实大模型效果评测（阶段摸底 / 改动验收必跑）**
   - 入口：`node scripts/eval/run-agent-live-eval.mjs`
   - 用途：连接真实大模型接口，验证 **30 题核心题库**（`docs/testing/agent-live-eval-cases.json`：8 红线 + 14 技能边界 + 8 高频体感）。
   - 预算护栏：日常跑高性价比模型并设单轮请求/费用熔断上限（默认 60 次请求 / ¥5）；重大版本前加跑旗舰强模型对照。

---

## 二、真模型实测五步安全流程（禁止跳过）

1. **退出本机应用并备份**：
   ```powershell
   node scripts/eval/eval-db-protect.mjs backup --tag <tag> --include-notes
   node scripts/eval/eval-db-protect.mjs status --tag <tag>
   ```
2. **注入固定日期评测种子**（不改历史 `run-eval.mjs` 外部契约）：
   ```powershell
   node scripts/eval/agent-eval-seed.mjs --db "$env:APPDATA\lifemanager\lifemanager.db" --notes "<notesRoot>" --backup-tag <tag>
   ```
3. **启动应用做跑前一键体检**：
   ```powershell
   node scripts/eval/agent-eval-smoke.mjs --backup-tag <tag> --live-ping
   ```
4. **运行真模型评测（小批复测用 `compact`，整轮摸底/对照用 `full`）**：
   ```powershell
   node scripts/eval/run-agent-live-eval.mjs --mode cdp --backup-tag <tag> --tag <tag> --k 1 --report-mode full
   ```
5. **关闭应用并恢复本机真实数据**：
   ```powershell
   node scripts/eval/eval-db-protect.mjs restore --tag <tag> --include-notes
   ```

---

## 三、问题登记与 6 类错因分类（R1–R6）

每次评测未通过或用户日常使用发现体验不佳，统一登记到 [ai-agent-eval-issue-ledger.md](./ai-agent-eval-issue-ledger.md)，按以下 6 类标准归因：

| 错因编码 | 名称 | 典型表现 |
| :--- | :--- | :--- |
| **R1** | 分流或技能选错 | 寒暄进了循环、该问澄清没问、14 个技能互相抢单或漏载 |
| **R2** | 工具或数据没查全 | 漏调查询工具、参数填错、检索没命中或返回字段缺失 |
| **R3** | 提示词规矩不清 | 模型未遵循日期、诚实声明（如 `<5` 天样本）、反说教或格式要求 |
| **R4** | 安全确认与撤销漏洞 | 隐私隔离失灵、跳过 Tier B 审批、锁死画像被改、缺 `undoToken` |
| **R5** | 界面或工作台联动问题 | 表格/公式/流程图乱版、按钮遮挡、右栏草稿改完未同步下轮 |
| **R6** | 大模型自身波动 | 同一提示词连续跑多次偶发超时、漏步或格式漂移（以 `pass^k` 衡量） |

---

## 四、测试 → 归因 → 沉淀 → 隔离修复 → 回归对比闭环

1. **先坏例沉淀，再动业务代码**：每确认一条真实缺陷，先在离线集（`agentEvalSuite.ts`）或实测集（`agent-live-eval-cases.json`）补入固定编号回归用例并确认可稳定复现失败。
2. **主控写计划 + 独立工作目录派子代理**：
   - 先汇总本轮问题清单交由用户拍板优先顺序；
   - 按模块拆批，主控编写原子实施计划后，在独立工作目录（`git worktree`）派发子代理定点修改，互不干扰。
3. **主控独立验收**：子代理交卷后，主控核查 diff、独立运行：
   - 离线 22+ 项快速门禁（`node scripts/eval/run-agent-eval.mjs`）
   - 受损专项 + 守护抽检真模型复跑（`--baseline <修前.json>` 生成修前修后对比）
   - `npm run test:electron`、`npm run lint`、`tsc -b` 与最终 `npm run dev` 启动验证。
4. **回填防复犯台账**：若涉及系统级规则或踩坑教训，同步回填 `docs/ai/GUARDRAILS.md` 与 `docs/ai/TESTING.md`。
