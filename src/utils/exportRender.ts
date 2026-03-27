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
  },
) {
  const minFrames = options?.minFrames ?? 2;
  const maxFrames = options?.maxFrames ?? 12;

  for (let frame = 0; frame < maxFrames; frame += 1) {
    await waitForNextFrame();

    const element = ref.current;
    if (!element) {
      continue;
    }

    if (frame + 1 < minFrames) {
      continue;
    }

    if (element.childElementCount > 0 || element.textContent?.trim()) {
      return element;
    }
  }

  if (!ref.current) {
    throw new Error('Export container is not ready');
  }

  return ref.current;
}
