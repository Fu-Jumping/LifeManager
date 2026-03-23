# Claude 适配说明

适用工具：Claude / Claude Code

## 1. 推荐读取顺序

1. `AGENTS.md`
2. `docs/ai/README.md`
3. 当前文件
4. 按任务类型跳转到 `docs/ai/*`

## 2. 当前仓库中的 Claude 相关目录

- `.claude/commands/*`
- `.claude/agents/*`
- `.claude/skills/*`

这些内容主要是：

- 工具级命令
- 历史 agent 配置
- 已安装 skill 资源

它们不是当前项目事实的权威来源。

## 3. 使用建议

- 把 `AGENTS.md` 与 `docs/ai/*` 视为项目真相
- 只在需要某个工具命令或历史 agent 提示时再看 `.claude/*`
- 如果 `CLAUDE.md` 与历史 `.claude/*` 内容冲突，以统一入口为准
