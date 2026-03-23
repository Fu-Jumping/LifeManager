# Trae 适配说明

适用工具：Trae

## 1. 推荐读取顺序

1. `.trae/rules/00-project-entry.md`
2. `AGENTS.md`
3. `docs/ai/README.md`
4. 当前文件
5. 按任务类型继续读取 `docs/ai/*`

## 2. 当前仓库中的 Trae 相关目录

- `.trae/rules/*`
- `.trae/documents/*`
- `.trae/specs/*`
- `.trae/skills/*`

## 3. 如何理解这些目录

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
