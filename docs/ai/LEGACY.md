# Legacy 说明

适用范围：识别哪些历史规则或历史资料仍可参考，但不再是当前权威入口

最后更新时间：2026-03-22

## 1. 已降级的入口文件

### `.cursorrules`

现状：

- 保留文件名
- 仅作为兼容旧版 Cursor 的转发入口

归档位置：

- `legacy/cursorrules-2026-03.md`

### 旧版 `AGENTS.md`

现状：

- 已被新的统一入口改写

归档位置：

- `legacy/AGENTS-2026-03-22-before-unification.md`

## 2. 历史任务资料

### `docs/plans/*`

地位：

- 重要的设计与实现档案
- 适合追溯决策
- 不适合作为第一次进入仓库时的总入口

### `.trae/documents/*`

地位：

- 历史任务文档
- 可帮助理解 Trae 时代的任务上下文
- 不是当前统一规则入口

### `.trae/specs/*`

地位：

- 历史 spec / tasks / checklist
- 适合追溯特定功能演化
- 不是当前项目级权威说明

## 3. 工具私有目录的地位

以下目录主要是工具资源，不应直接当作项目事实总源：

- `.claude/commands/*`
- `.claude/agents/*`
- `.claude/skills/*`
- `.cursor-plugin/skills/*`
- `.trae/skills/*`
- `.codex/skills/*`

它们的作用更接近：

- 工具能力扩展
- 历史 workflow 资源
- 平台级 skills 安装结果

如果这些目录中的内容与 `AGENTS.md` 或 `docs/ai/*` 冲突，以新的统一文档中心为准。
