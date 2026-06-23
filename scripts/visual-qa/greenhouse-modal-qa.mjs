import { inflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const baseUrlIndex = args.indexOf('--base-url');
const baseUrl = baseUrlIndex >= 0 && args[baseUrlIndex + 1]
  ? args[baseUrlIndex + 1].replace(/\/$/, '')
  : 'http://127.0.0.1:5173';

const outputDir = path.resolve('artifacts/visual-qa/greenhouse-modal');
const viewports = [
  { width: 1180, height: 860 },
  { width: 1920, height: 1080 },
  { width: 2048, height: 1216 },
];

const normalTask = {
  id: 'tm-task-1',
  title: '整理任务管理温室工作台验收清单',
  description: '核对列表、看板、日历、甘特和进度视图的交互边界。',
  status: 'todo',
  scene: 'study',
  quadrant: 'q1',
  dateMode: 'single',
  planDate: '2026-06-20',
  startDate: '2026-06-20',
  startTime: '09:00',
  endTime: '10:30',
  estimatedTime: 90,
  isDailyPlan: true,
  timeSpent: 0,
  createdAt: '2026-06-20T08:00:00.000Z',
  updatedAt: '2026-06-20T08:00:00.000Z',
  color: '#6f973f',
};

const projectTask = {
  id: 'tm-project-1',
  title: '六月成长项目',
  description: '用于进度项目卡和记录流的视觉夹具。',
  status: 'todo',
  scene: 'self_growth',
  quadrant: 'q2',
  dateMode: 'progress',
  planDate: '2026-06-01',
  startDate: '2026-06-01',
  endDate: '2026-06-30',
  projectMeta: {
    kind: 'stage',
    status: 'in_progress',
  },
  progressConfig: {
    type: 'count',
    total: 12,
    currentCount: 5,
    unit: '次',
  },
  isDailyPlan: true,
  timeSpent: 0,
  createdAt: '2026-06-01T08:00:00.000Z',
  updatedAt: '2026-06-20T08:00:00.000Z',
  color: '#7aa95a',
};

const gotoTaskManagerPreview = async (page) => {
  await page.goto(`${baseUrl}/?lmVisualPage=task-manager`, { waitUntil: 'networkidle' });
  await page.getByTestId('task-manager-figma-scene').waitFor({ state: 'visible', timeout: 30_000 });
};

const openTaskDetail = async (page, task) => {
  await page.evaluate((taskPayload) => {
    window.dispatchEvent(new CustomEvent('open-task-detail', { detail: taskPayload }));
  }, task);
};

const expectsFloatingPanel = (stateKey) => (
  stateKey.includes('select-menu')
  || stateKey.includes('time-picker')
  || stateKey.includes('tooltip')
  || stateKey.includes('project-detail-menu')
  || stateKey.includes('confirm')
);

const waitForVisibleFloatingPanel = async (page, text) => {
  await page.waitForFunction((expectedText) => {
    const panels = [...document.querySelectorAll('.greenhouse-modal-floating-panel')];
    return panels.some((panel) => {
      if (expectedText && !panel.textContent?.includes(expectedText)) return false;

      const visibleBox = panel.querySelector(
        '.ant-picker-panel-container, .ant-select-dropdown, .ant-dropdown-menu, .ant-popover-inner, .ant-tooltip-inner',
      ) || panel;
      const rect = visibleBox.getBoundingClientRect();
      const style = window.getComputedStyle(visibleBox);

      return rect.width > 1
        && rect.height > 1
        && rect.right > 0
        && rect.bottom > 0
        && rect.left < window.innerWidth
        && rect.top < window.innerHeight
        && style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity || 1) > 0.75;
    });
  }, text ?? null, { timeout: 30_000 });
};

const decodePng = (buffer) => {
  const signature = buffer.subarray(0, 8);
  const expectedSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!signature.equals(expectedSignature)) {
    throw new Error('Unsupported screenshot format: expected PNG');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  const dataChunks = [];

  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      const colorType = data[9];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
        throw new Error(`Unsupported screenshot PNG: bitDepth=${bitDepth}, colorType=${colorType}`);
      }
      const channels = colorType === 6 ? 4 : 3;
      decodePng.channels = channels;
    } else if (type === 'IDAT') {
      dataChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  const inflated = inflateSync(Buffer.concat(dataChunks));
  const sourceBytesPerPixel = decodePng.channels ?? 4;
  const sourceStride = width * sourceBytesPerPixel;
  const targetBytesPerPixel = 4;
  const pixels = Buffer.alloc(width * height * targetBytesPerPixel);
  const rowBytes = Buffer.alloc(sourceStride);
  const previousRowBytes = Buffer.alloc(sourceStride);
  let sourceOffset = 0;

  for (let y = 0; y < height; y += 1) {
    const filterType = inflated[sourceOffset];
    sourceOffset += 1;
    const targetRowStart = y * width * targetBytesPerPixel;

    for (let x = 0; x < sourceStride; x += 1) {
      const raw = inflated[sourceOffset + x];
      const left = x >= sourceBytesPerPixel ? rowBytes[x - sourceBytesPerPixel] : 0;
      const up = y > 0 ? previousRowBytes[x] : 0;
      const upLeft = y > 0 && x >= sourceBytesPerPixel ? previousRowBytes[x - sourceBytesPerPixel] : 0;
      let value;

      if (filterType === 0) {
        value = raw;
      } else if (filterType === 1) {
        value = raw + left;
      } else if (filterType === 2) {
        value = raw + up;
      } else if (filterType === 3) {
        value = raw + Math.floor((left + up) / 2);
      } else if (filterType === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      } else {
        throw new Error(`Unsupported PNG filter type: ${filterType}`);
      }

      rowBytes[x] = value & 0xff;
    }

    for (let x = 0; x < width; x += 1) {
      const sourceIndex = x * sourceBytesPerPixel;
      const targetIndex = targetRowStart + x * targetBytesPerPixel;
      pixels[targetIndex] = rowBytes[sourceIndex];
      pixels[targetIndex + 1] = rowBytes[sourceIndex + 1];
      pixels[targetIndex + 2] = rowBytes[sourceIndex + 2];
      pixels[targetIndex + 3] = sourceBytesPerPixel === 4 ? rowBytes[sourceIndex + 3] : 255;
    }

    previousRowBytes.set(rowBytes);
    sourceOffset += sourceStride;
  }

  return { width, height, pixels };
};

const clampRect = (rect, width, height) => ({
  left: Math.max(0, Math.min(width - 1, Math.round(rect.left))),
  top: Math.max(0, Math.min(height - 1, Math.round(rect.top))),
  right: Math.max(1, Math.min(width, Math.round(rect.right))),
  bottom: Math.max(1, Math.min(height, Math.round(rect.bottom))),
});

const sampleImagePair = (before, after, rect) => {
  const bounds = clampRect(rect, before.width, before.height);
  const stepX = Math.max(1, Math.floor((bounds.right - bounds.left) / 48));
  const stepY = Math.max(1, Math.floor((bounds.bottom - bounds.top) / 32));
  let count = 0;
  let diffTotal = 0;
  let afterLumaTotal = 0;
  let afterLumaSquaredTotal = 0;
  let beforeChromaTotal = 0;
  let afterChromaTotal = 0;

  for (let y = bounds.top; y < bounds.bottom; y += stepY) {
    for (let x = bounds.left; x < bounds.right; x += stepX) {
      const pixelIndex = (y * before.width + x) * 4;
      const beforeRed = before.pixels[pixelIndex];
      const beforeGreen = before.pixels[pixelIndex + 1];
      const beforeBlue = before.pixels[pixelIndex + 2];
      const afterRed = after.pixels[pixelIndex];
      const afterGreen = after.pixels[pixelIndex + 1];
      const afterBlue = after.pixels[pixelIndex + 2];
      const beforeLuma = beforeRed * 0.2126 + beforeGreen * 0.7152 + beforeBlue * 0.0722;
      const afterLuma = afterRed * 0.2126 + afterGreen * 0.7152 + afterBlue * 0.0722;

      diffTotal += Math.abs(beforeRed - afterRed) + Math.abs(beforeGreen - afterGreen) + Math.abs(beforeBlue - afterBlue);
      afterLumaTotal += afterLuma;
      afterLumaSquaredTotal += afterLuma * afterLuma;
      beforeChromaTotal += Math.max(beforeRed, beforeGreen, beforeBlue) - Math.min(beforeRed, beforeGreen, beforeBlue);
      afterChromaTotal += Math.max(afterRed, afterGreen, afterBlue) - Math.min(afterRed, afterGreen, afterBlue);
      count += 1;
    }
  }

  const afterLumaMean = count > 0 ? afterLumaTotal / count : 0;
  const afterLumaVariance = count > 0 ? afterLumaSquaredTotal / count - afterLumaMean * afterLumaMean : 0;

  return {
    rect: bounds,
    sampleCount: count,
    meanDiff: count > 0 ? diffTotal / (count * 3) : 0,
    afterLumaStdDev: Math.sqrt(Math.max(0, afterLumaVariance)),
    beforeChromaMean: count > 0 ? beforeChromaTotal / count : 0,
    afterChromaMean: count > 0 ? afterChromaTotal / count : 0,
  };
};

const measureRearVisibility = (beforeScreenshot, afterScreenshot, checks) => {
  const before = decodePng(beforeScreenshot);
  const after = decodePng(afterScreenshot);
  if (before.width !== after.width || before.height !== after.height) {
    throw new Error('Screenshot sizes do not match for rear visibility check');
  }

  const shellRect = checks.shellChrome?.rect;
  if (!shellRect) return null;

  const sampleRects = [
    {
      key: 'header-glass',
      rect: {
        left: shellRect.left + shellRect.width * 0.18,
        top: shellRect.top + 16,
        right: shellRect.right - shellRect.width * 0.18,
        bottom: shellRect.top + Math.min(92, shellRect.height * 0.18),
      },
    },
    {
      key: 'footer-glass',
      rect: {
        left: shellRect.left + shellRect.width * 0.18,
        top: shellRect.bottom - Math.min(82, shellRect.height * 0.16),
        right: shellRect.right - shellRect.width * 0.18,
        bottom: shellRect.bottom - 16,
      },
    },
    {
      key: 'left-edge-glass',
      rect: {
        left: shellRect.left + 16,
        top: shellRect.top + shellRect.height * 0.28,
        right: shellRect.left + Math.min(64, shellRect.width * 0.08),
        bottom: shellRect.bottom - shellRect.height * 0.22,
      },
    },
    {
      key: 'right-edge-glass',
      rect: {
        left: shellRect.right - Math.min(64, shellRect.width * 0.08),
        top: shellRect.top + shellRect.height * 0.28,
        right: shellRect.right - 16,
        bottom: shellRect.bottom - shellRect.height * 0.22,
      },
    },
  ].filter((entry) => entry.rect.right - entry.rect.left >= 12 && entry.rect.bottom - entry.rect.top >= 12);

  const samples = sampleRects.map((entry) => ({
    key: entry.key,
    ...sampleImagePair(before, after, entry.rect),
  }));
  const usefulSamples = samples.filter((sample) => sample.sampleCount > 0);
  if (usefulSamples.length === 0) {
    return {
      samples,
      averageAfterLumaStdDev: 0,
      averageAfterChromaMean: 0,
      averageMeanDiff: 0,
      lightlyVisible: false,
    };
  }
  const averageAfterLumaStdDev = usefulSamples.reduce((sum, sample) => sum + sample.afterLumaStdDev, 0) / usefulSamples.length;
  const averageAfterChromaMean = usefulSamples.reduce((sum, sample) => sum + sample.afterChromaMean, 0) / usefulSamples.length;
  const averageMeanDiff = usefulSamples.reduce((sum, sample) => sum + sample.meanDiff, 0) / usefulSamples.length;

  return {
    samples,
    averageAfterLumaStdDev: Number(averageAfterLumaStdDev.toFixed(2)),
    averageAfterChromaMean: Number(averageAfterChromaMean.toFixed(2)),
    averageMeanDiff: Number(averageMeanDiff.toFixed(2)),
    lightlyVisible: averageAfterLumaStdDev >= 6 && averageAfterChromaMean >= 9 && averageMeanDiff <= 145,
  };
};

const getExpectedMinimum = (testId) => (testId === 'recycle-bin-greenhouse-modal'
  ? { width: 620, height: 340 }
  : { width: 620, height: 420 });

const waitForTopShell = async (page, testId) => {
  const expectedMinimum = getExpectedMinimum(testId);

  await page.evaluate(() => {
    window.__greenhouseModalStable = null;
  });

  await page.waitForFunction(({ expectedTestId, minimum }) => {
    const getMotionState = (modal, modalStyle) => {
      const modalClasses = modal?.className ?? '';
      let scaleX = 1;
      let scaleY = 1;
      try {
        if (modalStyle?.transform && modalStyle.transform !== 'none') {
          const matrix = new DOMMatrixReadOnly(modalStyle.transform);
          scaleX = Math.abs(matrix.a || matrix.m11 || 1);
          scaleY = Math.abs(matrix.d || matrix.m22 || 1);
        }
      } catch {
        scaleX = 0;
        scaleY = 0;
      }

      return {
        scaleX,
        scaleY,
        hasDefaultZoom: modalClasses.includes('ant-zoom'),
        hasActiveGreenhouseMotion: [
          'greenhouse-modal-motion-appear',
          'greenhouse-modal-motion-enter',
          'greenhouse-modal-motion-leave',
          'greenhouse-modal-motion-appear-active',
          'greenhouse-modal-motion-enter-active',
          'greenhouse-modal-motion-leave-active',
          'greenhouse-modal-motion-appear-prepare',
          'greenhouse-modal-motion-enter-prepare',
          'greenhouse-modal-motion-leave-prepare',
        ].some((className) => modalClasses.split(/\s+/).includes(className)),
        hasMotionStableClass: modalClasses.includes('greenhouse-modal--motion-stable'),
      };
    };
    const shells = [...document.querySelectorAll('.greenhouse-modal__shell')];
    const topShell = shells.at(-1);
    if (!topShell) return false;

    if (expectedTestId && topShell.getAttribute('data-testid') !== expectedTestId) return false;

    const rect = topShell.getBoundingClientRect();
    const style = window.getComputedStyle(topShell);

    const modal = topShell.closest('.ant-modal');
    const modalStyle = modal ? window.getComputedStyle(modal) : null;
    const modalOpacity = modalStyle ? Number(modalStyle.opacity || 1) : 1;
    const motionState = getMotionState(modal, modalStyle);
    const animationFinished = modalOpacity >= 0.99
      && Math.abs(motionState.scaleX - 1) <= 0.003
      && Math.abs(motionState.scaleY - 1) <= 0.003
      && !motionState.hasDefaultZoom
      && !motionState.hasActiveGreenhouseMotion
      && motionState.hasMotionStableClass;

    return rect.width >= minimum.width
      && rect.height >= minimum.height
      && style.opacity !== '0'
      && style.visibility !== 'hidden'
      && animationFinished;
  }, { expectedTestId: testId ?? null, minimum: expectedMinimum }, { timeout: 30_000 });

  await page.waitForFunction(({ expectedTestId, minimum }) => {
    const getMotionState = (modal, modalStyle) => {
      const modalClasses = modal?.className ?? '';
      let scaleX = 1;
      let scaleY = 1;
      try {
        if (modalStyle?.transform && modalStyle.transform !== 'none') {
          const matrix = new DOMMatrixReadOnly(modalStyle.transform);
          scaleX = Math.abs(matrix.a || matrix.m11 || 1);
          scaleY = Math.abs(matrix.d || matrix.m22 || 1);
        }
      } catch {
        scaleX = 0;
        scaleY = 0;
      }

      return {
        scaleX,
        scaleY,
        hasDefaultZoom: modalClasses.includes('ant-zoom'),
        hasActiveGreenhouseMotion: [
          'greenhouse-modal-motion-appear',
          'greenhouse-modal-motion-enter',
          'greenhouse-modal-motion-leave',
          'greenhouse-modal-motion-appear-active',
          'greenhouse-modal-motion-enter-active',
          'greenhouse-modal-motion-leave-active',
          'greenhouse-modal-motion-appear-prepare',
          'greenhouse-modal-motion-enter-prepare',
          'greenhouse-modal-motion-leave-prepare',
        ].some((className) => modalClasses.split(/\s+/).includes(className)),
        hasMotionStableClass: modalClasses.includes('greenhouse-modal--motion-stable'),
      };
    };
    const shells = [...document.querySelectorAll('.greenhouse-modal__shell')];
    const topShell = shells.at(-1);
    if (!topShell) return false;
    if (expectedTestId && topShell.getAttribute('data-testid') !== expectedTestId) return false;

    const rect = topShell.getBoundingClientRect();
    const style = window.getComputedStyle(topShell);
    const modal = topShell.closest('.ant-modal');
    const modalStyle = modal ? window.getComputedStyle(modal) : null;
    const modalOpacity = modalStyle ? Number(modalStyle.opacity || 1) : 1;
    const modalTransform = modalStyle?.transform ?? 'none';
    const motionState = getMotionState(modal, modalStyle);
    const animationFinished = modalOpacity >= 0.99
      && Math.abs(motionState.scaleX - 1) <= 0.003
      && Math.abs(motionState.scaleY - 1) <= 0.003
      && !motionState.hasDefaultZoom
      && !motionState.hasActiveGreenhouseMotion
      && motionState.hasMotionStableClass;
    if (
      rect.width < minimum.width
      || rect.height < minimum.height
      || style.opacity === '0'
      || style.visibility === 'hidden'
      || !animationFinished
    ) {
      window.__greenhouseModalStable = null;
      return false;
    }

    const snapshot = JSON.stringify({
      testId: topShell.getAttribute('data-testid'),
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      opacity: modalStyle?.opacity ?? style.opacity,
      transform: modalTransform,
      scaleX: Number(motionState.scaleX.toFixed(4)),
      scaleY: Number(motionState.scaleY.toFixed(4)),
    });
    const now = window.performance.now();
    const previous = window.__greenhouseModalStable;

    if (!previous || previous.snapshot !== snapshot) {
      window.__greenhouseModalStable = { snapshot, since: now };
      return false;
    }

    return now - previous.since >= 520;
  }, { expectedTestId: testId ?? null, minimum: expectedMinimum }, { timeout: 30_000 });
};

const startMotionSampling = async (page, testId) => {
  await page.evaluate(({ expectedTestId }) => {
    const readMotionSample = () => {
      const shells = [...document.querySelectorAll('.greenhouse-modal__shell')];
      const matchingShells = expectedTestId
        ? shells.filter((shell) => shell.getAttribute('data-testid') === expectedTestId)
        : shells;
      const topShell = matchingShells.at(-1);
      if (!topShell) return null;

      const rect = topShell.getBoundingClientRect();
      const modal = topShell.closest('.ant-modal');
      const modalStyle = modal ? window.getComputedStyle(modal) : null;
      const className = modal?.className ?? '';
      let scaleX = 1;
      let scaleY = 1;
      try {
        if (modalStyle?.transform && modalStyle.transform !== 'none') {
          const matrix = new DOMMatrixReadOnly(modalStyle.transform);
          scaleX = Math.abs(matrix.a || matrix.m11 || 1);
          scaleY = Math.abs(matrix.d || matrix.m22 || 1);
        }
      } catch {
        scaleX = 0;
        scaleY = 0;
      }

      const classes = className.split(/\s+/);
      const activeGreenhouseMotionClasses = [
        'greenhouse-modal-motion-appear',
        'greenhouse-modal-motion-enter',
        'greenhouse-modal-motion-leave',
        'greenhouse-modal-motion-appear-active',
        'greenhouse-modal-motion-enter-active',
        'greenhouse-modal-motion-leave-active',
        'greenhouse-modal-motion-appear-prepare',
        'greenhouse-modal-motion-enter-prepare',
        'greenhouse-modal-motion-leave-prepare',
      ];

      return {
        t: Number((window.performance.now() - window.__greenhouseModalMotionStartedAt).toFixed(2)),
        testId: topShell.getAttribute('data-testid'),
        rect: {
          left: Number(rect.left.toFixed(2)),
          top: Number(rect.top.toFixed(2)),
          width: Number(rect.width.toFixed(2)),
          height: Number(rect.height.toFixed(2)),
        },
        center: {
          x: Number((rect.left + rect.width / 2).toFixed(2)),
          y: Number((rect.top + rect.height / 2).toFixed(2)),
        },
        opacity: Number(modalStyle?.opacity || 1),
        transform: modalStyle?.transform ?? 'none',
        scaleX: Number(scaleX.toFixed(5)),
        scaleY: Number(scaleY.toFixed(5)),
        className,
        hasDefaultZoom: className.includes('ant-zoom'),
        hasGreenhouseStableClass: className.includes('greenhouse-modal--motion-stable'),
        hasActiveGreenhouseMotion: activeGreenhouseMotionClasses.some((motionClass) => classes.includes(motionClass)),
      };
    };

    window.__greenhouseModalMotionSamples = [];
    window.__greenhouseModalMotionSampling = true;
    window.__greenhouseModalMotionStartedAt = window.performance.now();
    window.__greenhouseModalMotionReadSample = readMotionSample;

    const tick = () => {
      const sample = readMotionSample();
      if (sample) {
        window.__greenhouseModalMotionSamples.push(sample);
      }

      if (
        window.__greenhouseModalMotionSampling
        && window.performance.now() - window.__greenhouseModalMotionStartedAt < 10000
      ) {
        window.requestAnimationFrame(tick);
      }
    };

    window.requestAnimationFrame(tick);
  }, { expectedTestId: testId ?? null });
};

const collectMotionSamples = async (page) => page.evaluate(() => {
  window.__greenhouseModalMotionSampling = false;
  const sample = window.__greenhouseModalMotionReadSample?.();
  if (sample) {
    window.__greenhouseModalMotionSamples = window.__greenhouseModalMotionSamples ?? [];
    window.__greenhouseModalMotionSamples.push({ ...sample, collectedFinalFrame: true });
  }
  return [...(window.__greenhouseModalMotionSamples ?? [])];
});

const summarizeMotionStability = (samples, testId) => {
  const visibleSamples = samples.filter((sample) =>
    (!testId || sample.testId === testId)
    && sample.rect.width >= 100
    && sample.rect.height >= 100
    && Number.isFinite(sample.center.x)
    && Number.isFinite(sample.center.y),
  );
  const finalSample = visibleSamples.at(-1) ?? null;
  const lateMotionSample = [...visibleSamples]
    .reverse()
    .find((sample) =>
      sample.hasActiveGreenhouseMotion
      && sample.opacity >= 0.96
      && sample.scaleX >= 0.995
      && sample.scaleY >= 0.995,
    ) ?? null;
  const fallbackLateSample = visibleSamples.length > 2
    ? visibleSamples[Math.max(0, visibleSamples.length - 3)]
    : null;
  const compareSample = lateMotionSample ?? fallbackLateSample;
  const settledSample = visibleSamples.find((sample) =>
    compareSample
    && sample.t >= compareSample.t
    && !sample.hasActiveGreenhouseMotion
    && !sample.hasDefaultZoom
    && sample.hasGreenhouseStableClass
    && Math.abs(sample.scaleX - 1) <= 0.004
    && Math.abs(sample.scaleY - 1) <= 0.004,
  ) ?? finalSample;
  const centerDrift = settledSample && compareSample
    ? Math.hypot(settledSample.center.x - compareSample.center.x, settledSample.center.y - compareSample.center.y)
    : null;
  const widthDrift = settledSample && compareSample
    ? Math.abs(settledSample.rect.width - compareSample.rect.width)
    : null;
  const heightDrift = settledSample && compareSample
    ? Math.abs(settledSample.rect.height - compareSample.rect.height)
    : null;
  const opacityDrop = settledSample && compareSample
    ? compareSample.opacity - settledSample.opacity
    : null;
  const defaultZoomSamples = visibleSamples.filter((sample) => sample.hasDefaultZoom);
  const activeSamples = visibleSamples.filter((sample) => sample.hasActiveGreenhouseMotion);

  return {
    expectedTestId: testId,
    sampleCount: samples.length,
    visibleSampleCount: visibleSamples.length,
    activeSampleCount: activeSamples.length,
    defaultZoomSampleCount: defaultZoomSamples.length,
    lateMotionSample,
    settledSample,
    finalSample,
    centerDrift: centerDrift == null ? null : Number(centerDrift.toFixed(2)),
    widthDrift: widthDrift == null ? null : Number(widthDrift.toFixed(2)),
    heightDrift: heightDrift == null ? null : Number(heightDrift.toFixed(2)),
    opacityDrop: opacityDrop == null ? null : Number(opacityDrop.toFixed(3)),
    scaleXFinalDelta: finalSample ? Number(Math.abs(finalSample.scaleX - 1).toFixed(5)) : null,
    scaleYFinalDelta: finalSample ? Number(Math.abs(finalSample.scaleY - 1).toFixed(5)) : null,
  };
};

const collectChecks = async (page, state) => page.evaluate((stateName) => {
  const shells = [...document.querySelectorAll('.greenhouse-modal__shell')];
  const topShell = shells.at(-1);
  const header = topShell?.querySelector('.greenhouse-modal__header');
  const body = topShell?.querySelector('.greenhouse-modal__body');
  const footer = topShell?.querySelector('.greenhouse-modal__footer');
  const assetLayer = topShell?.querySelector('.greenhouse-modal__asset-layer');
  const modalContainer = topShell?.closest('.ant-modal-container');
  const modalContent = topShell?.closest('.ant-modal-content');
  const modalBody = topShell?.closest('.ant-modal-body');
  const assetDecors = topShell ? [...topShell.querySelectorAll('.greenhouse-modal__asset-decor')] : [];
  const floatingPanels = [...document.querySelectorAll('.greenhouse-modal-floating-panel')];
  const parseAlpha = (colorValue) => {
    if (!colorValue) return null;
    if (colorValue === 'transparent') return 0;
    const rgbaMatch = colorValue.match(/rgba?\(([^)]+)\)/);
    if (!rgbaMatch) return colorValue ? 1 : null;

    const parts = rgbaMatch[1].split(',').map((part) => part.trim());
    if (parts.length < 4) return 1;

    const alpha = Number(parts[3]);
    return Number.isFinite(alpha) ? alpha : null;
  };
  const readChrome = (element) => {
    if (!element) return null;

    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    const parsedZIndex = Number(style.zIndex);

    return {
      rect: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      backgroundColor: style.backgroundColor,
      backgroundAlpha: parseAlpha(style.backgroundColor),
      backgroundImage: style.backgroundImage,
      borderRadius: style.borderRadius,
      boxShadow: style.boxShadow,
      backdropFilter: style.backdropFilter || style.webkitBackdropFilter || 'none',
      zIndex: style.zIndex,
      zIndexValue: Number.isFinite(parsedZIndex) ? parsedZIndex : null,
      pointerEvents: style.pointerEvents,
      paddingTop: style.paddingTop,
      paddingRight: style.paddingRight,
      paddingBottom: style.paddingBottom,
      paddingLeft: style.paddingLeft,
    };
  };
  const shellChrome = readChrome(topShell);
  const headerChrome = readChrome(header);
  const bodySurfaceChrome = readChrome(body);
  const footerChrome = readChrome(footer);
  const assetLayerChrome = readChrome(assetLayer);
  const contentChrome = readChrome(modalContent);
  const bodyChrome = readChrome(modalBody);
  const getLayerLevel = (chrome) => chrome?.zIndexValue ?? 0;
  const contentLayerLevel = Math.max(
    getLayerLevel(headerChrome),
    getLayerLevel(bodySurfaceChrome),
    getLayerLevel(footerChrome),
  );
  const collectFloatingPanelDetail = (panel) => {
    const visibleBox = panel.querySelector(
      '.ant-picker-panel-container, .ant-select-dropdown, .ant-dropdown-menu, .ant-popover-inner, .ant-tooltip-inner',
    ) || panel;
    const rect = panel.getBoundingClientRect();
    const visibleRect = visibleBox.getBoundingClientRect();
    const style = window.getComputedStyle(visibleBox);
    const centerX = Math.min(Math.max(visibleRect.left + visibleRect.width / 2, 0), window.innerWidth - 1);
    const centerY = Math.min(Math.max(visibleRect.top + visibleRect.height / 2, 0), window.innerHeight - 1);
    const hit = document.elementFromPoint(centerX, centerY);
    const hitPanel = hit?.closest?.('.greenhouse-modal-floating-panel') ?? null;

    return {
      className: panel.className,
      text: panel.textContent?.replace(/\s+/g, ' ').trim().slice(0, 120) ?? '',
      kind: panel.classList.contains('ant-select-dropdown')
        ? 'select'
        : panel.classList.contains('ant-picker-dropdown')
          ? 'picker'
          : panel.classList.contains('ant-dropdown')
            ? 'dropdown'
            : panel.classList.contains('ant-popconfirm')
              ? 'confirm'
              : panel.classList.contains('ant-tooltip')
                ? 'tooltip'
                : 'other',
      rect: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      visibleRect: {
        left: Math.round(visibleRect.left),
        top: Math.round(visibleRect.top),
        right: Math.round(visibleRect.right),
        bottom: Math.round(visibleRect.bottom),
        width: Math.round(visibleRect.width),
        height: Math.round(visibleRect.height),
      },
      display: style.display,
      visibility: style.visibility,
      opacity: style.opacity,
      visible: visibleRect.width > 1
        && visibleRect.height > 1
        && style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity || 1) > 0.01,
      insideViewport: visibleRect.right > 0
        && visibleRect.bottom > 0
        && visibleRect.left < window.innerWidth
        && visibleRect.top < window.innerHeight,
      fullyInsideViewport: visibleRect.left >= -1
        && visibleRect.top >= -1
        && visibleRect.right <= window.innerWidth + 1
        && visibleRect.bottom <= window.innerHeight + 1,
      centerNotCovered: hitPanel === panel || panel.contains(hit) || visibleBox.contains(hit),
    };
  };
  const confirmButtons = [...document.querySelectorAll('.ant-popconfirm .ant-btn-primary, .ant-popover .ant-btn-primary')]
    .map((button) => button.textContent?.trim())
    .filter(Boolean);
  const titleActions = topShell
    ? [...topShell.querySelectorAll('.greenhouse-modal__header-action')]
      .map((button) => button.getAttribute('aria-label'))
      .filter(Boolean)
    : [];
  const bodyStyle = body ? window.getComputedStyle(body) : null;
  const floatingPanelDetails = floatingPanels.map(collectFloatingPanelDetail);
  const visibleFloatingPanelDetails = floatingPanelDetails.filter((panel) => panel.visible);
  const assetDecorDetails = assetDecors.map((image) => {
    const rect = image.getBoundingClientRect();
    const style = window.getComputedStyle(image);

    return {
      className: image.className,
      src: image.getAttribute('src') ?? '',
      complete: image.complete,
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
      anchor: image.getAttribute('data-greenhouse-modal-decor-anchor') ?? '',
      opacity: style.opacity,
      display: style.display,
      visibility: style.visibility,
      rect: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  });
  const visibleAssetDecorDetails = assetDecorDetails.filter((image) =>
    image.complete
      && image.naturalWidth > 0
      && image.naturalHeight > 0
      && image.rect.width > 6
      && image.rect.height > 6
      && image.display !== 'none'
      && image.visibility !== 'hidden'
      && Number(image.opacity || 1) > 0.01,
  );
  const assetVisibleArea = visibleAssetDecorDetails.reduce(
    (total, image) => total + image.rect.width * image.rect.height * Number(image.opacity || 1),
    0,
  );
  const shellArea = shellChrome?.rect ? shellChrome.rect.width * shellChrome.rect.height : 0;
  const assetVisibleAreaRatio = shellArea > 0 ? assetVisibleArea / shellArea : 0;
  const rectArea = (rect) => Math.max(0, rect.width) * Math.max(0, rect.height);
  const intersectRects = (first, second) => {
    const left = Math.max(first.left, second.left);
    const top = Math.max(first.top, second.top);
    const right = Math.min(first.right, second.right);
    const bottom = Math.min(first.bottom, second.bottom);
    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);

    return {
      left,
      top,
      right,
      bottom,
      width,
      height,
      area: width * height,
    };
  };
  const placementByAnchor = Object.fromEntries(
    visibleAssetDecorDetails.map((image) => [image.anchor, image]),
  );
  const requiredAssetDecorAnchors = ['top-right', 'right-edge', 'bottom-left', 'bottom-right'];
  const missingAssetDecorAnchors = requiredAssetDecorAnchors.filter((anchor) => !placementByAnchor[anchor]);
  const forbiddenAssetDecorSources = visibleAssetDecorDetails.filter((image) =>
    image.src.includes('vine-curl-small.png')
      || image.src.includes('mq4ok10q-mudwp3s.png'),
  );
  const assetDecorPlacementIssues = [];

  if (shellChrome?.rect) {
    const shellRect = shellChrome.rect;
    const topRight = placementByAnchor['top-right']?.rect;
    const rightEdge = placementByAnchor['right-edge']?.rect;
    const bottomLeft = placementByAnchor['bottom-left']?.rect;
    const bottomRight = placementByAnchor['bottom-right']?.rect;

    if (topRight) {
      const valid = topRight.top <= shellRect.top + 24
        && topRight.left >= shellRect.left + shellRect.width * 0.42
        && topRight.bottom >= shellRect.top + 74
        && topRight.right <= shellRect.right + 96;
      if (!valid) {
        assetDecorPlacementIssues.push({ anchor: 'top-right', rect: topRight, reason: 'right-top decoration must hang from the upper-right glass edge' });
      }
    }

    if (rightEdge) {
      const valid = rightEdge.right >= shellRect.right - 8
        && rightEdge.left >= shellRect.right - 104
        && rightEdge.top >= shellRect.top + 70
        && rightEdge.top <= shellRect.top + shellRect.height * 0.42;
      if (!valid) {
        assetDecorPlacementIssues.push({ anchor: 'right-edge', rect: rightEdge, reason: 'right-side vine must stay near the right glass edge' });
      }
    }

    if (bottomLeft) {
      const valid = bottomLeft.left <= shellRect.left + 92
        && bottomLeft.right <= shellRect.left + Math.min(390, shellRect.width * 0.46)
        && bottomLeft.bottom >= shellRect.bottom - 22
        && bottomLeft.top >= shellRect.bottom - 150;
      if (!valid) {
        assetDecorPlacementIssues.push({ anchor: 'bottom-left', rect: bottomLeft, reason: 'bottom leaf cluster must grow from the lower-left glass edge' });
      }
    }

    if (bottomRight) {
      const valid = bottomRight.right >= shellRect.right - 22
        && bottomRight.left >= shellRect.right - 148
        && bottomRight.top >= shellRect.top + shellRect.height * 0.54
        && bottomRight.bottom <= shellRect.bottom + 8;
      if (!valid) {
        assetDecorPlacementIssues.push({ anchor: 'bottom-right', rect: bottomRight, reason: 'lower-right plant must stay low and close to the right edge' });
      }
    }
  }

  const protectedSelectors = [
    ['title', '.greenhouse-modal__title'],
    ['header-action', '.greenhouse-modal__header-action'],
    ['field', '.task-edit-greenhouse-form .ant-input'],
    ['field', '.task-edit-greenhouse-form .ant-picker'],
    ['field', '.task-edit-greenhouse-form .ant-input-number'],
    ['field', '.task-edit-greenhouse-form .ant-select-selector'],
    ['field', '.task-edit-greenhouse-form__description .markdown-editor-container'],
    ['footer-button', '.greenhouse-modal__footer .ant-btn'],
    ['error-message', '.ant-form-item-explain-error'],
  ];
  const getProtectedRect = (element, role) => {
    if (role === 'title') {
      const range = document.createRange();
      range.selectNodeContents(element);
      const rect = range.getBoundingClientRect();
      range.detach();

      if (rect.width > 1 && rect.height > 1) {
        return rect;
      }
    }

    return element.getBoundingClientRect();
  };
  const protectedElements = topShell
    ? protectedSelectors.flatMap(([role, selector]) =>
      [...topShell.querySelectorAll(selector)].map((element) => {
        const rect = getProtectedRect(element, role);

        return {
          role,
          selector,
          rect: {
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            right: Math.round(rect.right),
            bottom: Math.round(rect.bottom),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        };
      }),
    )
    : [];
  const assetDecorSafetyIssues = visibleAssetDecorDetails.flatMap((image) => {
    const imageArea = rectArea(image.rect);

    return protectedElements.flatMap((protectedElement) => {
      const overlap = intersectRects(image.rect, protectedElement.rect);
      const protectedArea = rectArea(protectedElement.rect);
      const protectedOverlapRatio = protectedArea > 0 ? overlap.area / protectedArea : 0;
      const assetOverlapRatio = imageArea > 0 ? overlap.area / imageArea : 0;

      if (overlap.area <= 24 || protectedOverlapRatio <= 0.12 || assetOverlapRatio <= 0.02) {
        return [];
      }

      return [{
        anchor: image.anchor,
        src: image.src,
        protectedRole: protectedElement.role,
        selector: protectedElement.selector,
        overlap,
        protectedOverlapRatio: Number(protectedOverlapRatio.toFixed(3)),
        assetOverlapRatio: Number(assetOverlapRatio.toFixed(3)),
      }];
    });
  });
  const internalSurfaceSelectors = [
    '.task-edit-greenhouse-form__section',
    '.task-info-greenhouse',
    '.task-info-greenhouse__summary',
    '.task-info-greenhouse__progress',
    '.task-info-greenhouse__description',
    '.progress-task-greenhouse',
    '.progress-task-greenhouse__summary',
    '.progress-task-greenhouse__progress',
    '.progress-task-greenhouse__description',
    '.recycle-bin-greenhouse__summary',
    '.recycle-bin-greenhouse__card',
    '.recycle-bin-greenhouse__empty',
  ];
  const fieldSurfaceSelectors = [
    '.task-edit-greenhouse-form .ant-input',
    '.task-edit-greenhouse-form .ant-picker',
    '.task-edit-greenhouse-form .ant-input-number',
    '.task-edit-greenhouse-form .ant-select-selector',
    '.task-edit-greenhouse-form__description .markdown-editor-container',
    '.task-edit-greenhouse-form__description .block-editor-container > div:first-child',
  ];
  const internalSurfaceDetails = topShell
    ? internalSurfaceSelectors.flatMap((selector) =>
      [...topShell.querySelectorAll(selector)].map((element) => ({
        selector,
        chrome: readChrome(element),
      })),
    )
    : [];
  const fieldSurfaceDetails = topShell
    ? fieldSurfaceSelectors.flatMap((selector) =>
      [...topShell.querySelectorAll(selector)].map((element) => ({
        selector,
        chrome: readChrome(element),
      })),
    )
    : [];
  const opaqueInternalSurfaceDetails = internalSurfaceDetails.filter(
    (detail) => detail.chrome?.backgroundAlpha != null && detail.chrome.backgroundAlpha > 0.42,
  );
  const opaqueFieldSurfaceDetails = fieldSurfaceDetails.filter(
    (detail) => detail.chrome?.backgroundAlpha != null && detail.chrome.backgroundAlpha > 0.38,
  );

  return {
    state: stateName,
    shellCount: shells.length,
    hasTopShell: Boolean(topShell),
    topShellTestId: topShell?.getAttribute('data-testid') ?? null,
    hasHeader: Boolean(topShell?.querySelector('.greenhouse-modal__header')),
    hasFooter: Boolean(footer),
    shellChrome,
    headerChrome,
    bodySurfaceChrome,
    footerChrome,
    assetLayerChrome,
    assetLayerAboveContent: Boolean(
      assetLayerChrome && getLayerLevel(assetLayerChrome) > contentLayerLevel,
    ),
    contentLayerLevel,
    hasTextureLayer: Boolean(topShell?.querySelector('.greenhouse-modal__texture')),
    assetDecorCount: assetDecorDetails.length,
    visibleAssetDecorDetails,
    requiredAssetDecorAnchors,
    missingAssetDecorAnchors,
    forbiddenAssetDecorSources,
    assetDecorPlacementIssues,
    assetDecorSafetyIssues,
    assetVisibleArea: Math.round(assetVisibleArea),
    assetVisibleAreaRatio: Number(assetVisibleAreaRatio.toFixed(3)),
    internalSurfaceDetails,
    opaqueInternalSurfaceDetails,
    fieldSurfaceDetails,
    opaqueFieldSurfaceDetails,
    containerChrome: readChrome(modalContainer),
    contentChrome,
    bodyChrome,
    bodyHasTransientScrollbar: body?.classList.contains('transient-scrollbars') ?? false,
    bodyOverflowY: bodyStyle?.overflowY ?? null,
    hasVisibleScrollbarTrackRisk: bodyStyle?.scrollbarGutter && bodyStyle.scrollbarGutter !== 'auto',
    floatingPanelCount: visibleFloatingPanelDetails.length,
    floatingPanelDetails,
    visibleFloatingPanelDetails,
    confirmButtons,
    titleActions,
    readonlyTextVisible: document.body.innerText.includes('只读查看'),
    hasReadonlyEditTask: Boolean(topShell?.querySelector('[aria-label="编辑任务"]')),
    hasReadonlyDeleteTask: Boolean(topShell?.querySelector('[aria-label="删除任务"]')),
    hasReadonlyRestoreTask: Boolean(topShell?.querySelector('[aria-label="恢复任务"]')),
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
    },
  };
}, state);

const assertChecks = (checks) => {
  const failures = [];
  const expectedFloatingKinds = [];
  if (checks.state.includes('select-menu')) expectedFloatingKinds.push('select');
  if (checks.state.includes('time-picker')) expectedFloatingKinds.push('picker');
  if (checks.state.includes('tooltip')) expectedFloatingKinds.push('tooltip');
  if (checks.state.includes('project-detail-menu')) expectedFloatingKinds.push('dropdown');
  if (checks.state.includes('confirm')) expectedFloatingKinds.push('confirm');
  const requiredFloatingPanels = (checks.visibleFloatingPanelDetails ?? []).filter((panel) =>
    expectedFloatingKinds.includes(panel.kind),
  );

  if (!checks.hasTopShell) failures.push(`${checks.state}: missing greenhouse modal shell`);
  if (!checks.hasHeader) failures.push(`${checks.state}: missing greenhouse modal header`);
  if (checks.shellChrome?.rect) {
    const minShellWidth = checks.topShellTestId === 'recycle-bin-greenhouse-modal' ? 620 : 620;
    const minShellHeight = checks.topShellTestId === 'recycle-bin-greenhouse-modal' ? 340 : 420;

    if (checks.shellChrome.rect.width < minShellWidth || checks.shellChrome.rect.height < minShellHeight) {
      failures.push(
        `${checks.state}: greenhouse modal shell was captured before it reached a stable size: ${JSON.stringify(checks.shellChrome.rect)}`,
      );
    }
  }
  if (!checks.hasTextureLayer) failures.push(`${checks.state}: missing greenhouse glass texture layer`);
  if (!checks.assetLayerChrome) {
    failures.push(`${checks.state}: missing greenhouse modal image decoration layer`);
  } else {
    if (!checks.assetLayerAboveContent) {
      failures.push(
        `${checks.state}: greenhouse image decorations are below content layer: asset ${checks.assetLayerChrome.zIndex}, content ${checks.contentLayerLevel}`,
      );
    }
    if (checks.assetLayerChrome.pointerEvents !== 'none') {
      failures.push(`${checks.state}: greenhouse image decoration layer must not capture pointer events`);
    }
  }
  if (!checks.shellChrome?.backgroundImage || checks.shellChrome.backgroundImage === 'none') {
    failures.push(`${checks.state}: greenhouse modal shell has no layered glass background image`);
  }
  if (checks.shellChrome?.backgroundAlpha == null || checks.shellChrome.backgroundAlpha >= 0.78) {
    failures.push(`${checks.state}: greenhouse modal shell is too opaque for glass: ${checks.shellChrome?.backgroundColor}`);
  }
  if (!checks.shellChrome?.backdropFilter || checks.shellChrome.backdropFilter === 'none') {
    failures.push(`${checks.state}: greenhouse modal shell is missing frosted glass blur`);
  }
  if (!checks.rearVisibility) {
    failures.push(`${checks.state}: missing settled screenshot rear visibility check`);
  } else if (!checks.rearVisibility.lightlyVisible) {
    failures.push(
      `${checks.state}: settled greenhouse modal does not keep the task workspace lightly visible behind it: ${JSON.stringify({
        averageAfterLumaStdDev: checks.rearVisibility.averageAfterLumaStdDev,
        averageAfterChromaMean: checks.rearVisibility.averageAfterChromaMean,
        averageMeanDiff: checks.rearVisibility.averageMeanDiff,
      })}`,
    );
  }
  if (checks.assetDecorCount < 3 || checks.visibleAssetDecorDetails.length < 3) {
    failures.push(`${checks.state}: greenhouse modal must render loaded image decorations, got ${checks.visibleAssetDecorDetails.length}/${checks.assetDecorCount}`);
  }
  if ((checks.missingAssetDecorAnchors ?? []).length > 0) {
    failures.push(`${checks.state}: greenhouse modal image decorations are missing edge anchors: ${checks.missingAssetDecorAnchors.join(', ')}`);
  }
  if ((checks.forbiddenAssetDecorSources ?? []).length > 0) {
    const sources = checks.forbiddenAssetDecorSources.map((image) => image.src.split('/').pop()).join(', ');
    failures.push(`${checks.state}: greenhouse modal fell back to mismatched old image decorations: ${sources}`);
  }
  if ((checks.assetDecorPlacementIssues ?? []).length > 0) {
    failures.push(`${checks.state}: greenhouse modal image decorations are not anchored to the glass edge: ${JSON.stringify(checks.assetDecorPlacementIssues)}`);
  }
  if ((checks.assetDecorSafetyIssues ?? []).length > 0) {
    failures.push(`${checks.state}: greenhouse modal image decorations overlap protected content controls: ${JSON.stringify(checks.assetDecorSafetyIssues.slice(0, 4))}`);
  }
  if (checks.assetVisibleAreaRatio < 0.035) {
    failures.push(`${checks.state}: greenhouse modal image decorations are too hidden: visible area ratio ${checks.assetVisibleAreaRatio}`);
  }
  const chromeBands = [
    ['header', checks.headerChrome],
    ['body', checks.bodySurfaceChrome],
    ['footer', checks.footerChrome],
  ].filter(([, chrome]) => chrome);
  for (const [name, chrome] of chromeBands) {
    if (chrome.backgroundColor && chrome.backgroundColor !== 'rgba(0, 0, 0, 0)' && chrome.backgroundAlpha > 0.28) {
      failures.push(`${checks.state}: modal ${name} band is too opaque for greenhouse glass: ${chrome.backgroundColor}`);
    }
    if (!chrome.backgroundImage || chrome.backgroundImage === 'none') {
      failures.push(`${checks.state}: modal ${name} band has no layered glass texture`);
    }
  }
  if ((checks.opaqueInternalSurfaceDetails ?? []).length > 0) {
    const offenders = checks.opaqueInternalSurfaceDetails
      .slice(0, 4)
      .map((detail) => `${detail.selector}:${detail.chrome?.backgroundColor}`)
      .join(', ');
    failures.push(`${checks.state}: internal modal cards are too opaque and cover the glass texture: ${offenders}`);
  }
  if ((checks.opaqueFieldSurfaceDetails ?? []).length > 0) {
    const offenders = checks.opaqueFieldSurfaceDetails
      .slice(0, 4)
      .map((detail) => `${detail.selector}:${detail.chrome?.backgroundColor}`)
      .join(', ');
    failures.push(`${checks.state}: modal form fields are too opaque in final settled state: ${offenders}`);
  }
  if (checks.containerChrome) {
    const containerPadding = [
      checks.containerChrome.paddingTop,
      checks.containerChrome.paddingRight,
      checks.containerChrome.paddingBottom,
      checks.containerChrome.paddingLeft,
    ];
    if (checks.containerChrome.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      failures.push(`${checks.state}: default modal outer container background is visible: ${checks.containerChrome.backgroundColor}`);
    }
    if (checks.containerChrome.backgroundImage !== 'none') {
      failures.push(`${checks.state}: default modal outer container background image is visible: ${checks.containerChrome.backgroundImage}`);
    }
    if (checks.containerChrome.borderRadius !== '0px') {
      failures.push(`${checks.state}: default modal outer container keeps its own rounded corner: ${checks.containerChrome.borderRadius}`);
    }
    if (checks.containerChrome.boxShadow !== 'none') {
      failures.push(`${checks.state}: default modal outer container keeps its own shadow: ${checks.containerChrome.boxShadow}`);
    }
    if (containerPadding.some((value) => value !== '0px')) {
      failures.push(`${checks.state}: default modal outer container keeps padding and creates a second shell: ${containerPadding.join(' ')}`);
    }
  }
  if (checks.contentChrome) {
    if (checks.contentChrome.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      failures.push(`${checks.state}: default modal content background is visible: ${checks.contentChrome.backgroundColor}`);
    }
    if (checks.contentChrome.backgroundImage !== 'none') {
      failures.push(`${checks.state}: default modal content background image is visible: ${checks.contentChrome.backgroundImage}`);
    }
    if (checks.contentChrome.borderRadius !== '0px') {
      failures.push(`${checks.state}: default modal content keeps its own rounded corner: ${checks.contentChrome.borderRadius}`);
    }
    if (checks.contentChrome.boxShadow !== 'none') {
      failures.push(`${checks.state}: default modal content keeps its own shadow: ${checks.contentChrome.boxShadow}`);
    }
  }
  if (checks.bodyChrome) {
    const bodyPadding = [
      checks.bodyChrome.paddingTop,
      checks.bodyChrome.paddingRight,
      checks.bodyChrome.paddingBottom,
      checks.bodyChrome.paddingLeft,
    ];
    if (checks.bodyChrome.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      failures.push(`${checks.state}: default modal body background is visible: ${checks.bodyChrome.backgroundColor}`);
    }
    if (checks.bodyChrome.borderRadius !== '0px') {
      failures.push(`${checks.state}: default modal body keeps its own rounded corner: ${checks.bodyChrome.borderRadius}`);
    }
    if (bodyPadding.some((value) => value !== '0px')) {
      failures.push(`${checks.state}: default modal body keeps padding and creates a second shell: ${bodyPadding.join(' ')}`);
    }
  }
  if (!checks.bodyHasTransientScrollbar) failures.push(`${checks.state}: modal body must use transient scrollbar class`);
  if (checks.state.includes('form') || checks.state === 'recycle-bin' || checks.state === 'recycle-empty') {
    if (!checks.hasFooter) failures.push(`${checks.state}: fixed bottom action area is missing`);
  }
  if (checks.state.includes('readonly')) {
    if (!checks.readonlyTextVisible) failures.push(`${checks.state}: readonly detail label is missing`);
    if (checks.hasReadonlyEditTask || checks.hasReadonlyDeleteTask || checks.hasReadonlyRestoreTask) {
      failures.push(`${checks.state}: readonly detail exposes edit, delete, or restore action`);
    }
  }
  if (checks.state.includes('confirm') && checks.confirmButtons.length === 0) {
    failures.push(`${checks.state}: danger confirmation bubble did not open`);
  }
  if (expectedFloatingKinds.length > 0 && requiredFloatingPanels.length === 0) {
    failures.push(`${checks.state}: expected greenhouse floating panel did not open: ${expectedFloatingKinds.join(', ')}`);
  }
  for (const panel of requiredFloatingPanels) {
    if (!panel.visible) {
      failures.push(`${checks.state}: greenhouse floating panel is not visibly rendered: ${panel.className}`);
    }
    if (!panel.insideViewport || !panel.fullyInsideViewport) {
      failures.push(`${checks.state}: greenhouse floating panel is clipped by the viewport: ${JSON.stringify(panel.rect)}`);
    }
    if (!panel.centerNotCovered) {
      failures.push(`${checks.state}: greenhouse floating panel is covered at its center: ${JSON.stringify(panel.rect)}`);
    }
  }
  if (checks.hasVisibleScrollbarTrackRisk) {
    failures.push(`${checks.state}: modal body appears to reserve scrollbar gutter`);
  }
  if (!checks.motionStability) {
    failures.push(`${checks.state}: missing greenhouse modal motion stability samples`);
  } else {
    if (checks.motionStability.visibleSampleCount < 3) {
      failures.push(`${checks.state}: greenhouse modal motion sampling did not capture enough visible frames`);
    }
    if (checks.motionStability.activeSampleCount < 1) {
      failures.push(`${checks.state}: greenhouse modal custom motion was not observed during opening`);
    }
    if (checks.motionStability.defaultZoomSampleCount > 0) {
      failures.push(`${checks.state}: greenhouse modal fell back to default zoom motion`);
    }
    if (checks.motionStability.centerDrift == null || checks.motionStability.centerDrift > 2) {
      failures.push(`${checks.state}: greenhouse modal center drifts when settling: ${checks.motionStability.centerDrift}`);
    }
    if (checks.motionStability.widthDrift == null || checks.motionStability.widthDrift > 3) {
      failures.push(`${checks.state}: greenhouse modal width changes when settling: ${checks.motionStability.widthDrift}`);
    }
    if (checks.motionStability.heightDrift == null || checks.motionStability.heightDrift > 3) {
      failures.push(`${checks.state}: greenhouse modal height changes when settling: ${checks.motionStability.heightDrift}`);
    }
    if (checks.motionStability.opacityDrop == null || checks.motionStability.opacityDrop > 0.03) {
      failures.push(`${checks.state}: greenhouse modal becomes more opaque after the opening motion: ${checks.motionStability.opacityDrop}`);
    }
    if (checks.motionStability.scaleXFinalDelta == null || checks.motionStability.scaleXFinalDelta > 0.004) {
      failures.push(`${checks.state}: greenhouse modal final horizontal scale is not stable: ${checks.motionStability.scaleXFinalDelta}`);
    }
    if (checks.motionStability.scaleYFinalDelta == null || checks.motionStability.scaleYFinalDelta > 0.004) {
      failures.push(`${checks.state}: greenhouse modal final vertical scale is not stable: ${checks.motionStability.scaleYFinalDelta}`);
    }
    if (!checks.motionStability.finalSample?.hasGreenhouseStableClass) {
      failures.push(`${checks.state}: greenhouse modal final frame is missing the stable motion class`);
    }
  }
  if (failures.length > 0) {
    throw new Error(failures.join('\n'));
  }
};

const captureState = async (page, viewport, key, openState) => {
  if (key === 'recycle-empty') {
    await page.goto(`${baseUrl}/?lmVisualPage=task-manager&lmVisualRecycleEmpty=1`, { waitUntil: 'networkidle' });
    await page.getByTestId('task-manager-figma-scene').waitFor({ state: 'visible', timeout: 30_000 });
  } else {
    await gotoTaskManagerPreview(page);
  }
  const expectedTopShellTestId = key === 'recycle-readonly-detail'
    ? 'task-info-greenhouse-modal'
    : key === 'project-detail-menu'
      ? 'progress-task-greenhouse-modal'
      : key.startsWith('task-detail')
        ? 'task-info-greenhouse-modal'
        : key.startsWith('recycle')
          ? 'recycle-bin-greenhouse-modal'
          : 'task-edit-greenhouse-modal';

  const beforeScreenshot = await page.screenshot({ fullPage: false });
  await startMotionSampling(page, expectedTopShellTestId);
  await openState(page);

  await waitForTopShell(page, expectedTopShellTestId);

  const shell = page.locator(`.greenhouse-modal__shell[data-testid="${expectedTopShellTestId}"]`).last();
  await shell.waitFor({ state: 'visible', timeout: 30_000 });
  if (expectsFloatingPanel(key)) {
    if (key.includes('tooltip')) {
      await page.getByRole('button', { name: '关闭详情' }).hover();
      await waitForVisibleFloatingPanel(page, '关闭详情');
      await page.waitForTimeout(500);
    } else {
      await waitForVisibleFloatingPanel(page);
      await page.waitForTimeout(260);
    }
  } else {
    await page.waitForTimeout(180);
  }

  await waitForTopShell(page, expectedTopShellTestId);
  const motionSamples = await collectMotionSamples(page);

  const screenshotPath = path.join(outputDir, `${key}-${viewport.width}x${viewport.height}.png`);
  const afterScreenshot = await page.screenshot({ path: screenshotPath, fullPage: false });

  const checks = await collectChecks(page, key);
  checks.rearVisibility = measureRearVisibility(beforeScreenshot, afterScreenshot, checks);
  checks.motionStability = summarizeMotionStability(motionSamples, expectedTopShellTestId);
  assertChecks(checks);

  return {
    target: key,
    viewport,
    screenshotPath,
    checks,
  };
};

const states = [
  {
    key: 'task-form-create',
    open: async (page) => {
      await page.getByRole('button', { name: /新建任务/ }).click();
      await page.getByTestId('task-edit-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
    },
  },
  {
    key: 'task-form-edit-confirm',
    open: async (page) => {
      await openTaskDetail(page, normalTask);
      await page.getByTestId('task-info-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
      await waitForTopShell(page, 'task-info-greenhouse-modal');
      await page.getByRole('button', { name: '编辑任务' }).click();
      const editModal = page.getByTestId('task-edit-greenhouse-modal');
      await editModal.waitFor({ state: 'visible', timeout: 30_000 });
      await waitForTopShell(page, 'task-edit-greenhouse-modal');
      await editModal.locator('.task-edit-greenhouse-form__delete').click();
      await page.getByText('确定要删除此任务吗？').waitFor({ state: 'visible', timeout: 30_000 });
    },
  },
  {
    key: 'task-form-select-menu',
    open: async (page) => {
      await page.getByRole('button', { name: /新建任务/ }).click();
      const editModal = page.getByTestId('task-edit-greenhouse-modal');
      await editModal.waitFor({ state: 'visible', timeout: 30_000 });
      await waitForTopShell(page, 'task-edit-greenhouse-modal');
      await editModal.locator('.ant-select').first().click();
      await page.locator('.greenhouse-modal-floating-panel.ant-select-dropdown').waitFor({
        state: 'visible',
        timeout: 30_000,
      });
    },
  },
  {
    key: 'task-form-time-picker',
    open: async (page) => {
      await page.getByRole('button', { name: /新建任务/ }).click();
      const editModal = page.getByTestId('task-edit-greenhouse-modal');
      await editModal.waitFor({ state: 'visible', timeout: 30_000 });
      await waitForTopShell(page, 'task-edit-greenhouse-modal');
      await editModal.getByText('指定时间').click();
      await editModal.locator('.task-edit-greenhouse-form__time .ant-picker').click();
      await page.locator('.greenhouse-modal-floating-panel.ant-picker-dropdown').waitFor({
        state: 'visible',
        timeout: 30_000,
      });
    },
  },
  {
    key: 'task-detail',
    open: async (page) => {
      await openTaskDetail(page, normalTask);
      await page.getByTestId('task-info-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
    },
  },
  {
    key: 'task-detail-tooltip',
    open: async (page) => {
      await openTaskDetail(page, normalTask);
      await page.getByTestId('task-info-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
      await waitForTopShell(page, 'task-info-greenhouse-modal');
      await page.getByRole('button', { name: '关闭详情' }).hover();
      await waitForVisibleFloatingPanel(page, '关闭详情');
    },
  },
  {
    key: 'project-detail-menu',
    open: async (page) => {
      await openTaskDetail(page, projectTask);
      await page.getByTestId('progress-task-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
      await waitForTopShell(page, 'progress-task-greenhouse-modal');
      await page.getByRole('button', { name: '切换项目状态' }).click();
      await page.getByText('搁置').waitFor({ state: 'visible', timeout: 30_000 });
    },
  },
  {
    key: 'recycle-bin',
    open: async (page) => {
      await page.getByRole('button', { name: '回收站' }).click();
      await page.getByTestId('recycle-bin-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
    },
  },
  {
    key: 'recycle-readonly-detail',
    open: async (page) => {
      await page.getByRole('button', { name: '回收站' }).click();
      await page.getByTestId('recycle-bin-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
      await waitForTopShell(page, 'recycle-bin-greenhouse-modal');
      await page.getByTestId('recycle-bin-preview-tm-deleted-task-1').click();
      await page.getByTestId('task-info-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
    },
  },
  {
    key: 'recycle-empty',
    open: async (page) => {
      await page.getByRole('button', { name: '回收站' }).click();
      await page.getByTestId('recycle-bin-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
      await page.getByText('回收站为空').waitFor({ state: 'visible', timeout: 30_000 });
    },
  },
];

await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
const metadata = [];

try {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const state of states) {
      metadata.push(await captureState(page, viewport, state.key, state.open));
    }
  }

  await writeFile(
    path.join(outputDir, 'metadata.json'),
    `${JSON.stringify(metadata, null, 2)}\n`,
    'utf8',
  );
} finally {
  await browser.close();
}

console.log(`Wrote ${metadata.length} greenhouse modal QA captures to ${outputDir}`);
