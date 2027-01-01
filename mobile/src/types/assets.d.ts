declare module '*.svg' {
  const src: string;
  export default src;
}

declare module '*.ico' {
  const src: string;
  export default src;
}

declare module '*.png' {
  const src: string;
  export default src;
}

declare module '*.webp' {
  const src: string;
  export default src;
}

/**
 * 兼容桌面纯 TS 模块中偶发的 Vite `import.meta.glob` 与浏览器 `window.electronAPI` 类型引用，
 * 避免移动端在独立检查共享核心时产生跨端误报（运行时移动端绝不调用二者）。
 */
interface ImportMeta {
  glob: (pattern: string, options?: Record<string, unknown>) => Record<string, unknown>;
}

interface Window {
  electronAPI?: import('@desktop-core/types/electronApi').ElectronAPI;
}
