# Agent 工作流

适用范围：为 Claude / Codex / Cursor / Trae 在本仓库中的任务执行提供统一流程

最后更新时间：2026-03-22

## 1. 总原则

所有 AI 工具进入仓库后，先做：

1. 读 `AGENTS.md`
2. 读 `docs/ai/README.md`
3. 按任务类型跳转文档
4. 只读取当前任务必要的模块文档

## 2. 任务分流

### 2.1 信息查询 / 代码定位

适用场景：

- “这个功能在哪里”
- “目前实现是怎样的”
- “解释某个模块”

推荐流程：

1. `using-superpowers`
2. `docs/ai/LOCATIONS.md`
3. `docs/ai/FEATURE_MAP.md`
4. 必要时再读模块文档和源码

通常不要求进入 TDD。

### 2.2 新功能 / 行为修改

适用场景：

- 新增功能
- 添加组件
- 修改交互或数据流

推荐流程：

1. `using-superpowers`
2. `brainstorming`
3. `writing-plans`
4. 视风险决定是否启用 `using-git-worktrees`
5. `test-driven-development`
6. 根据任务叠加领域 skill
7. `requesting-code-review`
8. `verification-before-completion`
9. 需要分支收尾时再走 `finishing-a-development-branch`

### 2.3 Bug 修复 / 异常行为

适用场景：

- 白屏
- 回归
- 状态错误
- 布局错乱
- 数据不同步

推荐流程：

1. `using-superpowers`
2. `systematic-debugging`
3. `test-driven-development`
4. 必要时叠加领域 skill
5. `requesting-code-review`
6. `verification-before-completion`

注意：修 bug 时优先走调试流程，不先强制走 brainstorming。

### 2.4 代码审查反馈处理

适用场景：

- 收到 review comments
- 需要判断反馈是否成立

推荐流程：

1. `using-superpowers`
2. `receiving-code-review`
3. 若反馈本质是 bug，再进入 `systematic-debugging`
4. 若要改代码，再进入 `test-driven-development`
5. 最后走 `verification-before-completion`

### 2.5 完成态检查 / 收尾

推荐流程：

1. `requesting-code-review`
2. `verification-before-completion`
3. 需要整理分支时再走 `finishing-a-development-branch`
4. 需要生成提交说明时再用 `git-commit-helper`

### 2.6 特殊任务

按场景触发：

- 中文乱码：`fix-chinese-mojibake`
- OpenAI 产品/API：`openai-docs`
- PDF：`pdf`
- Docx：`doc`
- 浏览器自动化：`playwright`
- 截图：`screenshot`

## 3. Skill 分层

### L1 流程控制

- `using-superpowers`
- `brainstorming`
- `systematic-debugging`
- `writing-plans`

这些技能决定“先怎么做”，优先级最高。

### L2 执行与协作

- `test-driven-development`
- `executing-plans`
- `subagent-driven-development`
- `dispatching-parallel-agents`
- `using-git-worktrees`

### L3 领域技能

- `frontend-design`
- `ui-ux-pro-max`
- `react-antd-development`
- `electron-development`
- `fullstack-developer`
- `fix-chinese-mojibake`
- `pdf`
- `doc`
- `playwright`

### L4 质量闭环

- `requesting-code-review`
- `receiving-code-review`
- `verification-before-completion`
- `finishing-a-development-branch`
- `git-commit-helper`

## 4. 子代理使用边界

### 主代理必须负责

- 读取统一入口和共享文档
- 任务分类
- 设计与计划
- 最终集成
- 最终验证和结论

### 适合启用子代理的场景

- 已有明确计划
- 任务边界清晰
- 文件改动范围可切开
- 主代理不需要立刻等待该结果才能继续下一步工作

### 不适合启用子代理的场景

- 设计未完成
- 计划未写
- 根因未定位
- 下一步必须依赖该结果

## 5. 本项目默认法则

- 改行为先 `brainstorming`
- 修 bug 先 `systematic-debugging`
- 有代码改动时走 `test-driven-development`
- 中大型任务优先 `writing-plans`
- 完成前必须走 `requesting-code-review + verification-before-completion`
- 默认直接在主工作树改动
- 只有明确需要隔离时才建议 `using-git-worktrees`
