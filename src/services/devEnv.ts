// src/services/devEnv.ts

// 集中承载「是否 Vite 开发运行时」判断。
export const isDevRuntime = (): boolean => import.meta.env.DEV;
