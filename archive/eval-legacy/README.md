# 历史 AI 评测资产归档（Eval Legacy Archive）

本目录保存 LifeManager 在 **2026-12-22 精简四层发布门禁** 上线前积累的历史评测脚本、旧架构用例与 V2–V9 阶段性报告生成工具。全部文件均以保留 Git 历史的方式移入归档，未做物理删除，便于日后追溯。

## 归档目录结构

1. **`old-orchestrator/`（34 份）**：
   - 旧版 `aiChatOrchestrator.ts` 时期的评测驱动、种子脚本与 6 组探索性研究题库/结论（`ai-assistant-eval-suite-*`、`*-explore-*`、`run-eval.mjs`、`run-explore-*.mjs`、`finalize*`、`smoke.mjs`）。
2. **`v2-v9-snapshots/`（27 份）**：
   - V2–V9 历史阶段性题库快照与一次性汇总报告脚本（`agent-live-eval-cases-v2..v7*.json`、`generate-v4..v9-*.mjs`、`run-v6-memory-reflection-eval.mjs`、`run-v8-large-db-stress.mjs`）。
3. **`ui-e2e-source-batches/`（6 份）**：
   - 旧版基于源码态 `electron .` 运行的 6 批 UI 验收脚本（`run-agent-ui-e2e*.mjs`），已由真正启动打包成品 `win-unpacked/LifeManager.exe` 的 **L4 成品包冒烟门禁** 取代。

## 当前活跃的四层发布门禁入口

- **L1 离线空库生命链门禁**：`npm run eval:l1`（~15 秒 / ¥0）
- **L2 主力渠道硬探针（6 支流式 + 原生调用零退化）**：`npm run eval:l2`（干跑：`npm run eval:l2 -- --mode dry-run`）
- **L3 精选 14 组多轮真人剧本**：`npm run eval:l3`（干跑：`npm run eval:l3 -- --mode dry-run`）
- **L4 成品安装包实机冒烟验收**：`npm run eval:l4`（~16 秒 / ¥0，支持 `--live`）
