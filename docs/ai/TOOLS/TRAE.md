# Trae 适配说明

适用工具：Trae

## 1. 推荐读取顺序

1. `.trae/rules/00-project-entry.md`
2. `AGENTS.md`
3. `docs/ai/README.md`
4. 当前文件
5. 按任务类型继续读取 `docs/ai/*`

## 2. 当前仓库中的 Trae 相关目录

- `.trae/rules/*`: 适配规则
- `.trae/documents/*`: 历史任务文档
- `.trae/specs/*`: 历史任务规格
- `.trae/skills/*`: 工具技能资源（已大幅扩展）
- `.trae/commands/*`: 自定义斜杠命令
- `.trae/agents/*`: 自定义智能体定义
- `.trae/plugins/*`: 扩展插件
- `.trae/plugins.json`: 插件配置索引

## 3. 扩展功能索引

### 3.1 自定义命令 (.trae/commands/)
- `act`: 本地执行 GitHub Actions
- `feature`: 创建功能开发分支
- `flow-status`: 查看 Git Flow 状态
- `hotfix`: 创建热修复分支
- `release`: 创建发布分支

### 3.2 自定义智能体 (.trae/agents/)
包含 20+ 专业领域的智能体定义，如：
- `ai-engineer`: AI 工程师
- `product-strategist`: 产品策略专家
- `task-decomposition-expert`: 任务分解专家
- `graphql-architect`: GraphQL 架构师
- 等等...

### 3.3 核心技能资源 (.trae/skills/)
除了基础流程技能外，新增了大量领域技能：
- **开发增强**: `test-generator`, `refactoring-expert`, `devops-automator`, `security-audit`, `webapp-testing`
- **生活管理**: `habit-coach`, `wellness-tracker`, `knowledge-bridge`, `smart-scheduler`
- **通用能力**: `api-design-principles`, `architecture-patterns`, `docx`, `pdf`, `xlsx`, `markitdown`

## 4. 如何理解这些目录

### `.trae/rules/*`

现在用于放薄适配入口，不再承载完整项目事实。

### `.trae/documents/*`

历史任务文档，可作为背景资料。

### `.trae/specs/*`

历史 spec / tasks / checklist，可帮助追溯以前的设计与实现过程。

### `.trae/skills/*`

工具技能资源，不是项目事实总源。

## 4. 使用建议

- 默认以 `AGENTS.md` 和 `docs/ai/*` 为项目真相
- 只有在需要追溯历史任务时再打开 `.trae/documents/*` 或 `.trae/specs/*`
