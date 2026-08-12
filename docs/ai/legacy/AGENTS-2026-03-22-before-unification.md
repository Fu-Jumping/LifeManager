# LifeManager AI Agent 配置

本文件定义了项目中可用的 AI Skills 和开发工作流。

## 已安装的 Skills

### 核心开发工作流 (Superpowers)

#### 1. brainstorming
**用途**: 在编写任何代码前，通过对话细化需求和设计
- 探索项目上下文
- 逐个提问澄清需求
- 提出 2-3 种方案并推荐
- 分段展示设计并获得批准
- 保存设计文档到 `docs/plans/`

**触发时机**: 创建新功能、添加组件、修改行为前

#### 2. test-driven-development (TDD)
**用途**: 严格的测试驱动开发流程
- RED: 先写失败的测试
- GREEN: 写最小代码使测试通过
- REFACTOR: 重构优化代码
- 绝不在测试前写实现代码

**触发时机**: 实现任何功能或修复 bug

#### 3. writing-plans
**用途**: 将设计拆分为详细的实现计划
- 每个任务 2-5 分钟可完成
- 包含确切的文件路径和代码
- 明确的验证步骤

**触发时机**: 设计批准后，实现前

#### 4. systematic-debugging
**用途**: 系统化的 4 阶段调试流程
- 重现问题
- 隔离根因
- 实施修复
- 验证完成

**触发时机**: 遇到 bug 或异常行为

#### 5. subagent-driven-development
**用途**: 使用子代理快速迭代开发
- 每个任务派发新的子代理
- 两阶段审查（规范合规 + 代码质量）
- 适合大型任务并行处理

**触发时机**: 有详细计划的复杂功能

#### 6. executing-plans
**用途**: 批量执行任务计划
- 分批执行任务
- 人工检查点确认
- 适合中等规模任务

**触发时机**: 有明确计划的功能实现

#### 7. requesting-code-review
**用途**: 代码审查前的自检清单
- 对照计划检查实现
- 按严重程度报告问题
- 关键问题阻塞进度

**触发时机**: 任务完成后

#### 8. receiving-code-review
**用途**: 响应代码审查反馈
- 系统化处理审查意见
- 优先级排序
- 完整解决问题

**触发时机**: 收到审查反馈时

#### 9. using-git-worktrees
**用途**: 使用 Git worktree 并行开发
- 创建隔离的工作空间
- 在新分支上工作
- 验证干净的测试基线

**触发时机**: 设计批准后，开始实现前

#### 10. finishing-a-development-branch
**用途**: 完成开发分支的收尾工作
- 验证所有测试通过
- 提供合并/PR/保留/丢弃选项
- 清理 worktree

**触发时机**: 任务完成时

#### 11. verification-before-completion
**用途**: 确保问题真正解决
- 验证修复有效
- 检查无副作用
- 确认测试覆盖

**触发时机**: 声称完成任务前

#### 12. dispatching-parallel-agents
**用途**: 并发派发多个子代理
- 适合独立的并行任务
- 协调多个工作流
- 汇总结果

**触发时机**: 有多个独立任务需要并行处理

#### 13. writing-skills
**用途**: 创建新的自定义 Skills
- 遵循最佳实践
- 包含测试方法
- 标准化格式

**触发时机**: 需要创建项目特定的工作流

#### 14. using-superpowers
**用途**: Skills 系统使用指南
- 如何查找和调用 Skills
- 强制工作流，非建议
- 在任何响应前检查相关 Skills

**触发时机**: 每次对话开始时

### 项目特定 Skills

#### ui-ux-pro-max
**用途**: 综合 UI/UX 设计智能与规范查询
- 生成完整设计系统（配色、字体、组件风格）
- 查询特定领域规范（UX、无障碍、性能）
- 获取技术栈特定实现建议 (React, Tailwind 等)

**触发时机**: 需要设计新页面、选择配色字体、检查 UX 问题时

#### frontend-design
**用途**: 前端界面设计和实现指导
- React 组件设计
- UI/UX 最佳实践
- 响应式布局

**触发时机**: 设计或实现 UI 组件时

#### git-commit-helper
**用途**: 编写规范的 Git 提交信息
- 语义化提交格式
- 清晰的变更描述
- 遵循项目规范

**触发时机**: 准备提交代码时

## 工作流程图

```
用户请求
    ↓
检查相关 Skills (using-superpowers)
    ↓
头脑风暴设计 (brainstorming)
    ↓
创建实现计划 (writing-plans)
    ↓
设置工作环境 (using-git-worktrees)
    ↓
TDD 实现 (test-driven-development)
    ↓
代码审查 (requesting-code-review)
    ↓
完成分支 (finishing-a-development-branch)
    ↓
提交代码 (git-commit-helper)
```

## 调试流程

```
发现 Bug
    ↓
系统化调试 (systematic-debugging)
    ↓
TDD 修复 (test-driven-development)
    ↓
验证完成 (verification-before-completion)
```

## Skills 优先级

1. **流程 Skills 优先** (brainstorming, debugging) - 决定如何处理任务
2. **实现 Skills 其次** (frontend-design, tdd) - 指导执行

## 关键原则

- [强制] **强制使用** - Skills 不是建议，是必须遵循的工作流
- [强制] **先检查后行动** - 任何响应前先检查相关 Skills
- [强制] **TDD 无例外** - 所有代码必须测试先行
- [强制] **设计先于实现** - 永远先头脑风暴再编码
- [强制] **系统化优于临时** - 使用流程而非猜测

## 项目特定规则

### Electron + React 开发
- 主进程和渲染进程分离
- 使用 contextBridge 安全通信
- 数据通过 IPC 通道访问

### 数据库操作
- 使用 lowdb (ESM-only)
- 通过 `window.electronAPI` 访问
- 保持数据不可变性

### 测试要求
- Vitest + @testing-library/react
- 所有新功能必须有测试
- E2E 测试覆盖关键流程

### 代码规范
- TypeScript 严格模式
- ESLint 无警告无错误
- 函数式组件 + Hooks

### Git 提交规范
- 提交标题（subject）可沿用现有规范
- 提交的具体内容描述部分（commit body / 详细说明）必须使用中文
- 若使用多行提交信息，正文中的变更说明、原因、影响范围等内容均需使用中文
- 若使用多行提交信息，正文中的具体内容描述必须使用中文无序列表逐条编写（以 `- ` 开头）
- 若只有单行提交标题且没有正文，则不额外施加正文语言要求

## 验证 Skills 配置

在 Cursor 中询问："为什么 rules 不生效？"

如果 AI 引用了 `@skills/...` 或提到具体的 skill 名称，说明配置成功。

## 更新 Skills

```bash
# 更新 Superpowers
cd temp_superpowers
git pull
xcopy /E /I /Y .cursor-plugin\skills ..\\.cursor-plugin\skills
```

## 自定义 Skills

新的项目特定 Skills 应放置在：
- `.cursor-plugin/skills/<skill-name>/SKILL.md`

格式参考 `writing-skills` skill 的指导。
