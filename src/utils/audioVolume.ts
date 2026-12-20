/**
 * 将百分比音量（0–100）安全规范化为 HTMLAudioElement.volume 所需的 [0, 1] 浮点数。
 * 遇到 NaN、Infinity 或非数字时回退至默认音量，防止 audio.volume 抛 TypeError。
 */
export const clampAudioVolume = (percent: unknown, fallback = 50): number => {
  const safeFallback = typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : 50;
  const numeric = typeof percent === 'number' && Number.isFinite(percent) ? percent : safeFallback;
  return Math.max(0, Math.min(1, numeric / 100));
};
