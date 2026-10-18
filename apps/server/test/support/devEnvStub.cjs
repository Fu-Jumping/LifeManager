// 服务端 desktop-sync jest 环境的 devEnv 桩：CJS 环境无法解析真实模块里的
// import.meta 语法，由 jest-desktop-sync-e2e.json 的 moduleNameMapper 映射到此。
// 返回值取 false（非 Vite 开发运行时），desktop-sync 链路实际不会触达视觉预览分支。
module.exports = {
  isDevRuntime: () => false,
};
