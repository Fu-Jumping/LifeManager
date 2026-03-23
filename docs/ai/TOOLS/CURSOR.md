# Cursor 适配说明

适用工具：Cursor

## 1. 推荐读取顺序

1. `.cursor/rules/00-project-entry.mdc`
2. `AGENTS.md`
3. `docs/ai/README.md`
4. 当前文件
5. 按任务类型继续读取 `docs/ai/*`

## 2. 当前仓库中的 Cursor 相关目录

- `.cursor/rules/*`
- `.cursor-plugin/skills/*`
- `.cursor-plugin/plugin.json`

## 3. Legacy 兼容

- `.cursorrules` 仍保留，但只用于兼容旧版 Cursor
- 旧内容已经归档到 `docs/ai/legacy/cursorrules-2026-03.md`

## 4. 使用建议

- 新版 Cursor 优先使用 `.cursor/rules/00-project-entry.mdc`
- 项目事实统一以 `AGENTS.md` 和 `docs/ai/*` 为准
- `.cursor-plugin/skills/*` 是技能资源，不是项目总入口
