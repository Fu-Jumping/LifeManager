type ReadyRef<T extends HTMLElement> = {
  current: T | null;
};

function waitForNextFrame() {
  return new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
      return;
    }

    setTimeout(resolve, 16);
  });
}

export async function waitForExportContainerReady<T extends HTMLElement>(
  ref: ReadyRef<T>,
  options?: {
    minFrames?: number;
    maxFrames?: number;
    selector?: string;
  },
) {
  const minFrames = options?.minFrames ?? 2;
  const maxFrames = options?.maxFrames ?? 12;
  const selector = options?.selector;

  for (let frame = 0; frame < maxFrames; frame += 1) {
    await waitForNextFrame();

    const host = ref.current;
    if (!host) {
      continue;
    }

    if (frame + 1 < minFrames) {
      continue;
    }

    const target = selector
      ? host.querySelector<HTMLElement>(selector)
      : host;

    if (!target) {
      continue;
    }

    if (selector || target.childElementCount > 0 || target.textContent?.trim()) {
      return target;
    }
  }

  throw new Error('Export container is not ready');
}
