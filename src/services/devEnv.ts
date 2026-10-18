// src/services/devEnv.ts

// 集中承载「是否 Vite 开发运行时」判断。import.meta 语法在 jest 的 CJS 环境
// 不可解析，而服务端 desktop-sync 测试会经 services 引入链加载本目录模块，
// 该环境下本文件由 apps/server/test/support/devEnvStub.cjs 经 moduleNameMapper 桩替换。
export const isDevRuntime = (): boolean => import.meta.env.DEV;
