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

const timeProjectTask = {
  id: 'tm-project-2',
  title: '长期阅读计划',
  description: '用于连续型项目和进度补录视觉夹具。',
  status: 'todo',
  scene: 'study',
  quadrant: 'q2',
  dateMode: 'progress',
  planDate: '2026-06-05',
  startDate: '2026-06-05',
  projectMeta: {
    kind: 'continuous',
    status: 'in_progress',
  },
  progressConfig: {
    type: 'time',
    total: 30,
    currentCount: 8,
    unit: '小时',
  },
  timeSpent: 480,
  createdAt: '2026-06-05T08:00:00.000Z',
  updatedAt: '2026-06-20T08:00:00.000Z',
  color: '#5e9fb4',
};

const gotoTaskManagerPreview = async (page) => {
  await page.goto(`${baseUrl}/?lmVisualPage=task-manager`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('task-manager-figma-scene').waitFor({ state: 'visible', timeout: 30_000 });
};

const openTaskDetail = async (page, task) => {
  await page.evaluate((taskPayload) => {
    window.dispatchEvent(new CustomEvent('open-task-detail', { detail: taskPayload }));
  }, task);
};

const openTaskForm = async (page) => {
  await page.getByRole('button', { name: /新建任务/ }).click();
  const editModal = page.getByTestId('task-edit-greenhouse-modal');
  await editModal.waitFor({ state: 'visible', timeout: 30_000 });
  await waitForTopShell(page, 'task-edit-greenhouse-modal');
  return editModal;
};

const openTaskDateConfig = async (page) => {
  const editModal = await openTaskForm(page);
  await editModal.getByRole('button', { name: /无日期|今天|明天|项目|循环|\d{1,2}\/\d{1,2}/ }).click();
  await page.getByTestId('task-date-config-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
  await waitForTopShell(page, 'task-date-config-greenhouse-modal');
  return page.getByTestId('task-date-config-greenhouse-modal');
};

const clickTaskDateMode = async (dateConfigModal, label) => {
  await dateConfigModal
    .locator('.task-date-config-greenhouse__mode .ant-radio-button-wrapper')
    .filter({ hasText: label })
    .click();
};

const openProgressView = async (page) => {
  await page.getByTestId('task-manager-view-progress').click();
  await page.getByTestId('task-manager-progress-scroll').waitFor({ state: 'visible', timeout: 30_000 });
};

const expectsFloatingPanel = (stateKey) => (
  stateKey.includes('select-menu')
  || stateKey.includes('time-picker')
  || stateKey.includes('date-panel')
  || stateKey.includes('supplement-panel')
  || stateKey.includes('tooltip')
  || stateKey.includes('project-detail-menu')
  || stateKey.includes('confirm')
);

const expectsCloseMotionProbe = (stateKey) => (
  stateKey === 'task-form-create'
);

const expectedTopShellForState = (key) => {
  if (key === 'recycle-readonly-detail') return 'task-info-greenhouse-modal';
  if (key === 'project-detail-menu' || key === 'progress-card-supplement-panel') return 'progress-task-greenhouse-modal';
  if (key === 'project-detail-supplement-modal') return 'progress-task-supplement-greenhouse-modal';
  if (key.startsWith('task-date-config')) return 'task-date-config-greenhouse-modal';
  if (key.startsWith('task-detail')) return 'task-info-greenhouse-modal';
  if (key.startsWith('recycle')) return 'recycle-bin-greenhouse-modal';
  return 'task-edit-greenhouse-modal';
};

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

  const hasLumaStructure = averageAfterLumaStdDev >= 5.8;
  const hasColorStructure = averageAfterChromaMean >= 20 && averageMeanDiff <= 80;

  return {
    samples,
    averageAfterLumaStdDev: Number(averageAfterLumaStdDev.toFixed(2)),
    averageAfterChromaMean: Number(averageAfterChromaMean.toFixed(2)),
    averageMeanDiff: Number(averageMeanDiff.toFixed(2)),
    lightlyVisible: (
      (hasLumaStructure || hasColorStructure)
      && averageAfterChromaMean >= 9
      && averageMeanDiff <= 145
    ),
  };
};

const getExpectedMinimum = (testId) => {
  if (testId === 'recycle-bin-greenhouse-modal') return { width: 620, height: 340 };
  if (testId === 'task-date-config-greenhouse-modal') return { width: 560, height: 300 };
  if (testId === 'progress-task-supplement-greenhouse-modal') return { width: 420, height: 260 };
  return { width: 620, height: 420 };
};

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
      const shellStyle = window.getComputedStyle(topShell);
      const modal = topShell.closest('.ant-modal');
      const modalStyle = modal ? window.getComputedStyle(modal) : null;
      const className = modal?.className ?? '';
      const shellClassName = topShell.className ?? '';
      let scaleX = 1;
      let scaleY = 1;
      const transformSource = modalStyle?.transform;
      try {
        if (transformSource && transformSource !== 'none') {
          const matrix = new DOMMatrixReadOnly(transformSource);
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
        transform: transformSource ?? 'none',
        scaleX: Number(scaleX.toFixed(5)),
        scaleY: Number(scaleY.toFixed(5)),
        className,
        shellClassName,
        hasDefaultZoom: className.includes('ant-zoom'),
        hasGreenhouseStableClass: className.includes('greenhouse-modal--motion-stable'),
        hasActiveGreenhouseMotion: activeGreenhouseMotionClasses.some((motionClass) => classes.includes(motionClass))
          || className.includes('greenhouse-modal--closing')
          || shellClassName.includes('greenhouse-modal__shell--closing'),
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
  const stableSamples = visibleSamples.filter((sample) =>
    !sample.hasActiveGreenhouseMotion
    && !sample.hasDefaultZoom
    && sample.hasGreenhouseStableClass
    && Math.abs(sample.scaleX - 1) <= 0.004
    && Math.abs(sample.scaleY - 1) <= 0.004
  );
  const settledSample = visibleSamples.find((sample) =>
    compareSample
    && sample.t >= compareSample.t
    && !sample.hasActiveGreenhouseMotion
    && !sample.hasDefaultZoom
    && sample.hasGreenhouseStableClass
    && Math.abs(sample.scaleX - 1) <= 0.004
    && Math.abs(sample.scaleY - 1) <= 0.004,
  ) ?? finalSample;
  const firstStableSample = stableSamples.at(0) ?? settledSample;
  const lastStableSample = stableSamples.at(-1) ?? finalSample;
  const stableTailStart = lastStableSample ? lastStableSample.t - 500 : null;
  const stableTailSamples = stableTailStart == null
    ? stableSamples.slice(-5)
    : stableSamples.filter((sample) => sample.t >= stableTailStart);
  const stableTailHeights = stableTailSamples
    .map((sample) => sample.rect.height)
    .filter((height) => Number.isFinite(height));
  const centerDrift = settledSample && compareSample
    ? Math.hypot(settledSample.center.x - compareSample.center.x, settledSample.center.y - compareSample.center.y)
    : null;
  const widthDrift = settledSample && compareSample
    ? Math.abs(settledSample.rect.width - compareSample.rect.width)
    : null;
  const heightDrift = stableTailHeights.length >= 2
    ? Math.max(...stableTailHeights) - Math.min(...stableTailHeights)
    : null;
  const opacityDrop = settledSample && compareSample
    ? compareSample.opacity - settledSample.opacity
    : null;
  const defaultZoomSamples = visibleSamples.filter((sample) => sample.hasDefaultZoom);
  const activeSamples = visibleSamples.filter((sample) => sample.hasActiveGreenhouseMotion);
  const activeStart = activeSamples.at(0) ?? null;
  const activeEnd = activeSamples.at(-1) ?? null;
  const activeMotionDuration = activeStart && activeEnd
    ? activeEnd.t - activeStart.t
    : null;
  const activeScaleValues = activeSamples.flatMap((sample) =>
    [sample.scaleX, sample.scaleY].filter((value) => Number.isFinite(value)),
  );
  const activeOpacityValues = activeSamples
    .map((sample) => sample.opacity)
    .filter((value) => Number.isFinite(value));
  const activeScaleRange = activeScaleValues.length > 0
    ? Math.max(...activeScaleValues) - Math.min(...activeScaleValues)
    : null;
  const activeOpacityRange = activeOpacityValues.length > 0
    ? Math.max(...activeOpacityValues) - Math.min(...activeOpacityValues)
    : null;

  return {
    expectedTestId: testId,
    sampleCount: samples.length,
    visibleSampleCount: visibleSamples.length,
    activeSampleCount: activeSamples.length,
    activeMotionDuration: activeMotionDuration == null ? null : Number(activeMotionDuration.toFixed(2)),
    activeScaleRange: activeScaleRange == null ? null : Number(activeScaleRange.toFixed(5)),
    activeOpacityRange: activeOpacityRange == null ? null : Number(activeOpacityRange.toFixed(3)),
    defaultZoomSampleCount: defaultZoomSamples.length,
    lateMotionSample,
    settledSample,
    firstStableSample,
    stableSampleCount: stableSamples.length,
    stableTailSampleCount: stableTailSamples.length,
    finalSample,
    centerDrift: centerDrift == null ? null : Number(centerDrift.toFixed(2)),
    widthDrift: widthDrift == null ? null : Number(widthDrift.toFixed(2)),
    heightDrift: heightDrift == null ? null : Number(heightDrift.toFixed(2)),
    opacityDrop: opacityDrop == null ? null : Number(opacityDrop.toFixed(3)),
    scaleXFinalDelta: finalSample ? Number(Math.abs(finalSample.scaleX - 1).toFixed(5)) : null,
    scaleYFinalDelta: finalSample ? Number(Math.abs(finalSample.scaleY - 1).toFixed(5)) : null,
  };
};

const summarizeCloseMotionStability = (samples, testId, triggered) => {
  const visibleSamples = samples.filter((sample) =>
    (!testId || sample.testId === testId)
    && sample.rect.width >= 100
    && sample.rect.height >= 100
    && Number.isFinite(sample.center.x)
    && Number.isFinite(sample.center.y),
  );
  const activeSamples = visibleSamples.filter((sample) => sample.hasActiveGreenhouseMotion);
  const activeStart = activeSamples.at(0) ?? null;
  const activeEnd = activeSamples.at(-1) ?? null;
  const activeMotionDuration = activeStart && activeEnd
    ? activeEnd.t - activeStart.t
    : null;
  const activeOpacityValues = activeSamples
    .map((sample) => sample.opacity)
    .filter((value) => Number.isFinite(value));
  const activeOpacityRange = activeOpacityValues.length > 0
    ? Math.max(...activeOpacityValues) - Math.min(...activeOpacityValues)
    : null;
  const defaultZoomSamples = visibleSamples.filter((sample) => sample.hasDefaultZoom);

  return {
    expectedTestId: testId,
    triggered,
    sampleCount: samples.length,
    visibleSampleCount: visibleSamples.length,
    activeSampleCount: activeSamples.length,
    activeMotionDuration: activeMotionDuration == null ? null : Number(activeMotionDuration.toFixed(2)),
    activeOpacityRange: activeOpacityRange == null ? null : Number(activeOpacityRange.toFixed(3)),
    defaultZoomSampleCount: defaultZoomSamples.length,
    firstActiveSample: activeStart,
    lastActiveSample: activeEnd,
  };
};

const collectCloseMotionStability = async (page, testId) => {
  await waitForTopShell(page, testId);
  await page.waitForTimeout(120);
  await startMotionSampling(page, testId);
  const triggered = await page.evaluate(({ expectedTestId }) => {
    const shells = [...document.querySelectorAll('.greenhouse-modal__shell')];
    const topShell = shells.at(-1);
    const closeButton = topShell?.querySelector('.greenhouse-modal__header-action--close');
    if (expectedTestId && topShell?.getAttribute('data-testid') !== expectedTestId) return false;
    if (!(closeButton instanceof HTMLElement)) return false;
    closeButton.click();
    return true;
  }, { expectedTestId: testId ?? null });

  const startedAt = Date.now();
  while (Date.now() - startedAt < 760) {
    await page.waitForTimeout(40);
    await page.evaluate(() => {
      const sample = window.__greenhouseModalMotionReadSample?.();
      if (sample) {
        window.__greenhouseModalMotionSamples = window.__greenhouseModalMotionSamples ?? [];
        window.__greenhouseModalMotionSamples.push({ ...sample, polledCloseFrame: true });
      }
    });
  }
  const samples = await collectMotionSamples(page);
  return summarizeCloseMotionStability(samples, testId, triggered);
};

const collectFloatingPanelStability = async (page) => {
  const samples = [];

  for (let index = 0; index < 4; index += 1) {
    samples.push(await page.evaluate(() => {
      const panel = [...document.querySelectorAll('.greenhouse-modal-floating-panel')]
        .find((item) => {
          const rect = item.getBoundingClientRect();
          const style = window.getComputedStyle(item);
          return rect.width > 1
            && rect.height > 1
            && style.display !== 'none'
            && style.visibility !== 'hidden'
            && Number(style.opacity || 1) > 0.01;
        });

      if (!panel) return null;

      const visibleBox = panel.querySelector(
        '.ant-picker-panel-container, .ant-select-dropdown, .ant-dropdown-menu, .ant-popover-inner, .ant-tooltip-inner',
      ) || panel;
      const rect = visibleBox.getBoundingClientRect();
      const style = window.getComputedStyle(visibleBox);

      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        opacity: Number(style.opacity || 1),
        transform: style.transform,
        filter: style.filter,
        animationName: style.animationName,
      };
    }));

    await page.waitForTimeout(80);
  }

  const visibleSamples = samples.filter(Boolean);
  if (visibleSamples.length < 2) {
    return {
      sampleCount: visibleSamples.length,
      maxPositionDrift: null,
      maxSizeDrift: null,
      hasGreenhousePanelAnimation: false,
      hasBlurFilter: false,
    };
  }

  const first = visibleSamples[0];
  const maxPositionDrift = visibleSamples.reduce((max, sample) => Math.max(
    max,
    Math.abs(sample.left - first.left),
    Math.abs(sample.top - first.top),
  ), 0);
  const maxSizeDrift = visibleSamples.reduce((max, sample) => Math.max(
    max,
    Math.abs(sample.width - first.width),
    Math.abs(sample.height - first.height),
  ), 0);

  return {
    sampleCount: visibleSamples.length,
    maxPositionDrift: Number(maxPositionDrift.toFixed(2)),
    maxSizeDrift: Number(maxSizeDrift.toFixed(2)),
    hasGreenhousePanelAnimation: visibleSamples.some((sample) =>
      typeof sample.animationName === 'string' && sample.animationName.includes('greenhouse-modal-panel'),
    ),
    hasBlurFilter: visibleSamples.some((sample) =>
      typeof sample.filter === 'string' && sample.filter !== 'none' && sample.filter.includes('blur'),
    ),
  };
};

const collectHeightTransitionProbe = async (page) => {
  const dateConfigModal = page.getByTestId('task-date-config-greenhouse-modal');
  await page.evaluate(() => {
    window.__greenhouseHeightSamples = [];
    window.__greenhouseHeightSampling = true;
    window.__greenhouseHeightPhase = 'initial';
    const startedAt = window.performance.now();

    const tick = () => {
      const shell = [...document.querySelectorAll('.greenhouse-modal__shell')].at(-1);
      if (shell) {
        const rect = shell.getBoundingClientRect();
        const style = window.getComputedStyle(shell);
        window.__greenhouseHeightSamples.push({
          t: Number((window.performance.now() - startedAt).toFixed(2)),
          height: Number(rect.height.toFixed(2)),
          transitionProperty: style.transitionProperty,
          transitionDuration: style.transitionDuration,
          measuredHeight: shell.style.getPropertyValue('--greenhouse-modal-measured-height'),
          phase: window.__greenhouseHeightPhase,
        });
      }

      if (window.__greenhouseHeightSampling && window.performance.now() - startedAt < 5600) {
        window.requestAnimationFrame(tick);
      }
    };

    window.requestAnimationFrame(tick);
  });

  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    window.__greenhouseHeightPhase = 'grow';
  });
  await clickTaskDateMode(dateConfigModal, '项目');
  await dateConfigModal.getByText('项目类型').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    window.__greenhouseHeightPhase = 'shrink';
  });
  await clickTaskDateMode(dateConfigModal, '单日');
  await dateConfigModal.locator('label[for="singleDate"]').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(1500);
  return page.evaluate(() => {
    window.__greenhouseHeightSampling = false;
    return [...(window.__greenhouseHeightSamples ?? [])];
  });
};

const summarizeHeightTransition = (samples) => {
  const summarizeSteps = (heights) => {
    if (heights.length < 2) return { maxStep: null, uniqueCount: heights.length };

    const steps = heights.slice(1).map((height, index) => Math.abs(height - heights[index]));
    const uniqueHeights = [...new Set(heights.map((height) => Math.round(height)))];
    return {
      maxStep: Number(Math.max(...steps).toFixed(2)),
      uniqueCount: uniqueHeights.length,
    };
  };

  const heights = samples
    .map((sample) => sample.height)
    .filter((height) => Number.isFinite(height));
  const growHeights = samples
    .filter((sample) => sample.phase === 'grow')
    .map((sample) => sample.height)
    .filter((height) => Number.isFinite(height));
  const shrinkHeights = samples
    .filter((sample) => sample.phase === 'shrink')
    .map((sample) => sample.height)
    .filter((height) => Number.isFinite(height));
  const initialHeights = samples
    .filter((sample) => sample.phase === 'initial')
    .map((sample) => sample.height)
    .filter((height) => Number.isFinite(height));

  if (heights.length < 4) {
    return {
      sampleCount: heights.length,
      changed: false,
      maxStep: null,
      totalDelta: null,
      hasHeightTransition: false,
    };
  }

  const allSteps = summarizeSteps(heights);
  const growSteps = summarizeSteps(growHeights);
  const shrinkSteps = summarizeSteps(shrinkHeights);
  const totalDelta = Math.max(...heights) - Math.min(...heights);
  const initialHeight = initialHeights.at(-1) ?? heights[0];
  const peakBeforeShrink = growHeights.length > 0 ? Math.max(...growHeights) : Math.max(...heights);
  const finalHeight = heights.at(-1);
  const growDelta = peakBeforeShrink - initialHeight;
  const shrinkDelta = peakBeforeShrink - finalHeight;
  const finalHeightDelta = Math.abs(finalHeight - initialHeight);

  return {
    sampleCount: heights.length,
    changed: totalDelta >= 16,
    grew: growDelta >= 16,
    shrunk: shrinkDelta >= 16,
    finalHeightNearInitial: finalHeightDelta <= 10,
    intermediateHeightCount: allSteps.uniqueCount,
    growIntermediateHeightCount: growSteps.uniqueCount,
    shrinkIntermediateHeightCount: shrinkSteps.uniqueCount,
    maxStep: allSteps.maxStep,
    growMaxStep: growSteps.maxStep,
    shrinkMaxStep: shrinkSteps.maxStep,
    totalDelta: Number(totalDelta.toFixed(2)),
    growDelta: Number(growDelta.toFixed(2)),
    shrinkDelta: Number(shrinkDelta.toFixed(2)),
    finalHeightDelta: Number(finalHeightDelta.toFixed(2)),
    initialHeight: Number(initialHeight.toFixed(2)),
    peakBeforeShrink: Number(peakBeforeShrink.toFixed(2)),
    finalHeight: Number(finalHeight.toFixed(2)),
    hasHeightTransition: samples.some((sample) => String(sample.transitionProperty).includes('height')),
  };
};

const probeRippleDisposal = async (page) => {
  const triggerResult = await page.evaluate(() => {
    const shell = [...document.querySelectorAll('.greenhouse-modal__shell')].at(-1);
    if (!shell) return { triggered: false, reason: 'missing shell' };

    const target = shell.querySelector(
      [
        '.greenhouse-modal__footer .ant-btn',
        '.greenhouse-modal__header-action',
        '.ant-input',
        '.ant-select-selector',
        '.ant-picker',
        '.ant-input-number',
        '.markdown-editor-container',
      ].join(', '),
    );
    if (!target) return { triggered: false, reason: 'missing interactive target' };

    const rect = target.getBoundingClientRect();
    const clientX = rect.left + Math.max(1, Math.min(rect.width / 2, 12));
    const clientY = rect.top + Math.max(1, Math.min(rect.height / 2, 12));
    const EventCtor = window.PointerEvent || window.MouseEvent;
    target.dispatchEvent(new EventCtor('pointerdown', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
    }));

    return { triggered: true, reason: null };
  });

  if (!triggerResult.triggered) {
    return {
      ...triggerResult,
      initialRippleCount: 0,
      afterCleanupRippleCount: 0,
    };
  }

  await page.waitForTimeout(60);
  const initialRippleCount = await page.locator('.greenhouse-modal__ripple').count();
  await page.waitForTimeout(820);
  const afterCleanupRippleCount = await page.locator('.greenhouse-modal__ripple').count();

  return {
    ...triggerResult,
    initialRippleCount,
    afterCleanupRippleCount,
  };
};

const collectChecks = async (page, state) => page.evaluate((stateName) => {
  const shells = [...document.querySelectorAll('.greenhouse-modal__shell')];
  const topShell = shells.at(-1);
  const header = topShell?.querySelector('.greenhouse-modal__header');
  const body = topShell?.querySelector('.greenhouse-modal__body');
  const footer = topShell?.querySelector('.greenhouse-modal__footer');
  const modalContainer = topShell?.closest('.ant-modal-container');
  const modalContent = topShell?.closest('.ant-modal-content');
  const modalBody = topShell?.closest('.ant-modal-body');
  const assetDecors = topShell ? [...topShell.querySelectorAll('.greenhouse-modal__asset-decor')] : [];
  const shellImages = topShell ? [...topShell.querySelectorAll('img')] : [];
  const mistLayer = topShell?.querySelector('.greenhouse-modal__mist-layer');
  const specularLayer = topShell?.querySelector('.greenhouse-modal__specular-layer');
  const condensationLayer = topShell?.querySelector('.greenhouse-modal__condensation-layer');
  const rippleSurface = topShell?.querySelector('.greenhouse-modal__ripple-surface');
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
  const parseRgba = (colorValue) => {
    if (!colorValue || colorValue === 'transparent') return null;
    const rgbaMatch = colorValue.match(/rgba?\(([^)]+)\)/);
    if (!rgbaMatch) return null;

    const parts = rgbaMatch[1].split(',').map((part) => Number(part.trim()));
    if (parts.length < 3 || parts.slice(0, 3).some((part) => !Number.isFinite(part))) return null;

    return {
      r: parts[0],
      g: parts[1],
      b: parts[2],
      a: Number.isFinite(parts[3]) ? parts[3] : 1,
    };
  };
  const hasSolidWhiteRisk = (colorValue) => {
    const rgba = parseRgba(colorValue);
    return Boolean(rgba && rgba.r >= 245 && rgba.g >= 245 && rgba.b >= 245 && rgba.a >= 0.82);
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
      solidWhiteRisk: hasSolidWhiteRisk(style.backgroundColor),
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
  const mistLayerChrome = readChrome(mistLayer);
  const specularLayerChrome = readChrome(specularLayer);
  const condensationLayerChrome = readChrome(condensationLayer);
  const rippleSurfaceChrome = readChrome(rippleSurface);
  const contentChrome = readChrome(modalContent);
  const bodyChrome = readChrome(modalBody);
  const materialChromeEntries = [
    shellChrome,
    headerChrome,
    bodySurfaceChrome,
    footerChrome,
    mistLayerChrome,
    specularLayerChrome,
    condensationLayerChrome,
  ].filter(Boolean);
  const joinedMaterialBackgrounds = materialChromeEntries
    .map((chrome) => chrome.backgroundImage ?? '')
    .join('\n');
  const realisticCondensationMaterial = {
    hasMistTexture: joinedMaterialBackgrounds.includes('condensation-mist'),
    hasDropletTexture: joinedMaterialBackgrounds.includes('condensation-droplets'),
    hasStreakTexture: joinedMaterialBackgrounds.includes('condensation-streaks'),
    hasMechanicalDotPattern: /radial-gradient\(circle at [^)]*,\s*rgba\([^)]*\)\s*0px\s+0\.\d+px,\s*transparent\s+1\.\d+px\)/.test(joinedMaterialBackgrounds)
      || /radial-gradient\(circle at [^)]*,\s*rgba\([^)]*\)\s*0\s+0\.\d+px,\s*transparent\s+1\.\d+px\)/.test(joinedMaterialBackgrounds),
    textureLayerCount: ['condensation-mist', 'condensation-droplets', 'condensation-streaks']
      .filter((name) => joinedMaterialBackgrounds.includes(name)).length,
  };
  const reducedMotionProbe = topShell
    ? (() => {
      const probe = document.createElement('div');
      probe.className = 'greenhouse-modal__mist-layer';
      probe.style.position = 'absolute';
      probe.style.width = '1px';
      probe.style.height = '1px';
      probe.style.opacity = '0';
      probe.style.pointerEvents = 'none';
      probe.style.setProperty('animation', 'greenhouse-modal-mist-drift 10s linear infinite');
      topShell.append(probe);
      const animationName = window.getComputedStyle(probe).animationName;
      probe.remove();
      return {
        animationName,
        mediaMatches: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      };
    })()
    : null;
  const collectFloatingPanelDetail = (panel) => {
    const visibleBox = panel.querySelector(
      '.ant-picker-panel-container, .ant-select-dropdown, .ant-dropdown-menu, .ant-popover-inner, .ant-tooltip-inner',
    ) || panel;
    const rect = panel.getBoundingClientRect();
    const visibleRect = visibleBox.getBoundingClientRect();
    const style = window.getComputedStyle(visibleBox);
    const scrollNodes = [...panel.querySelectorAll('.rc-virtual-list-holder, .ant-picker-time-panel-column, .ant-dropdown-menu')];
    const scrollDetails = scrollNodes.map((node) => {
      const nodeStyle = window.getComputedStyle(node);
      const trackStyle = window.getComputedStyle(node, '::-webkit-scrollbar-track');
      const cornerStyle = window.getComputedStyle(node, '::-webkit-scrollbar-corner');

      return {
        className: node.className,
        scrollbarGutter: nodeStyle.scrollbarGutter,
        scrollbarColor: nodeStyle.scrollbarColor,
        trackBackgroundColor: trackStyle.backgroundColor,
        cornerBackgroundColor: cornerStyle.backgroundColor,
        offsetWidth: node.offsetWidth,
        clientWidth: node.clientWidth,
        hasVerticalScroll: node.scrollHeight > node.clientHeight + 1,
      };
    });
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
      animationName: style.animationName,
      transform: style.transform,
      filter: style.filter,
      backgroundColor: style.backgroundColor,
      backgroundAlpha: parseAlpha(style.backgroundColor),
      solidWhiteRisk: hasSolidWhiteRisk(style.backgroundColor),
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
      scrollDetails,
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
  const shellImageDetails = shellImages.map((image) => {
    const rect = image.getBoundingClientRect();
    const style = window.getComputedStyle(image);

    return {
      className: image.className,
      src: image.getAttribute('src') ?? '',
      complete: image.complete,
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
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
  const selectClearArrowIssues = topShell
    ? [...topShell.querySelectorAll('.greenhouse-modal__shell .ant-select-allow-clear')].flatMap((select) => {
      const clear = select.querySelector('.ant-select-clear');
      const arrow = select.querySelector('.ant-select-arrow');
      if (!clear || !arrow) return [];

      const clearStyle = window.getComputedStyle(clear);
      const arrowStyle = window.getComputedStyle(arrow);
      if (
        clearStyle.display === 'none'
        || clearStyle.visibility === 'hidden'
        || arrowStyle.display === 'none'
        || arrowStyle.visibility === 'hidden'
      ) {
        return [];
      }

      const clearRect = clear.getBoundingClientRect();
      const arrowRect = arrow.getBoundingClientRect();
      const overlap = intersectRects(clearRect, arrowRect);
      if (overlap.area <= 0) return [];

      return [{
        selectClassName: select.className,
        clearRect: {
          left: Math.round(clearRect.left),
          top: Math.round(clearRect.top),
          right: Math.round(clearRect.right),
          bottom: Math.round(clearRect.bottom),
        },
        arrowRect: {
          left: Math.round(arrowRect.left),
          top: Math.round(arrowRect.top),
          right: Math.round(arrowRect.right),
          bottom: Math.round(arrowRect.bottom),
        },
        overlap,
      }];
    })
    : [];
  const internalSurfaceSelectors = [
    '.task-edit-greenhouse-form__section',
    '.task-date-config-greenhouse__section',
    '.task-info-greenhouse',
    '.task-info-greenhouse__summary',
    '.task-info-greenhouse__progress',
    '.task-info-greenhouse__description',
    '.progress-task-greenhouse',
    '.progress-task-greenhouse__summary',
    '.progress-task-greenhouse__progress',
    '.progress-task-greenhouse__description',
    '.progress-task-supplement-greenhouse',
    '.recycle-bin-greenhouse__summary',
    '.recycle-bin-greenhouse__card',
    '.recycle-bin-greenhouse__empty',
  ];
  const fieldSurfaceSelectors = [
    '.greenhouse-modal__shell .ant-input',
    '.greenhouse-modal__shell .ant-picker',
    '.greenhouse-modal__shell .ant-input-number',
    '.greenhouse-modal__shell .ant-select',
    '.greenhouse-modal__shell .ant-select-content',
    '.greenhouse-modal__shell .ant-select-content-value',
    '.greenhouse-modal__shell .ant-select-selector',
    '.greenhouse-modal__shell .ant-radio-button-wrapper',
    '.greenhouse-modal__shell .markdown-editor-container',
    '.greenhouse-modal__shell .block-editor-container > div:first-child',
  ];
  const taskFormSelectLabels = ['任务状态', '四象限', '场景', '颜色'];
  const taskFormSelectDetails = topShell
    ? taskFormSelectLabels.flatMap((label) => {
      const labelNode = [...topShell.querySelectorAll('.ant-form-item-label label')]
        .find((node) => node.textContent?.trim() === label);
      const item = labelNode?.closest('.ant-form-item');
      const select = item?.querySelector('.ant-select');
      if (!item || !select) {
        return [{
          label,
          missing: true,
          selectChrome: null,
          contentChrome: null,
          valueChrome: null,
          tagDetails: [],
        }];
      }

      const tags = [...select.querySelectorAll('.ant-tag')];
      const valueNode = select.querySelector('.ant-select-content-value');
      const selectedItem = select.querySelector('.ant-select-selection-item');
      const valueTextNode = selectedItem?.querySelector('span') ?? selectedItem;
      const measureClipping = (node) => {
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return {
          text: node.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          clientWidth: Math.round(node.clientWidth),
          scrollWidth: Math.round(node.scrollWidth),
          rectWidth: Math.round(rect.width),
          clipped: node.scrollWidth > node.clientWidth + 1,
        };
      };

      return [{
        label,
        missing: false,
        selectChrome: readChrome(select),
        contentChrome: readChrome(select.querySelector('.ant-select-content')),
        valueChrome: readChrome(valueNode),
        valueClipping: measureClipping(valueNode),
        selectedItemClipping: measureClipping(selectedItem),
        valueTextClipping: measureClipping(valueTextNode),
        tagDetails: tags.map((tag) => ({
          text: tag.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          chrome: readChrome(tag),
          clipping: measureClipping(tag),
          textClipping: measureClipping(tag.querySelector('span') ?? tag),
        })),
      }];
    })
    : [];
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
  const inlineEditorDetails = [...document.querySelectorAll('.progress-task-inline-editor-greenhouse')]
    .map((element) => ({
      className: element.className,
      chrome: readChrome(element),
      fieldDetails: [...element.querySelectorAll('.ant-input-number, .ant-input-number-input, .ant-radio-wrapper')]
        .map((field) => ({
          selector: field.className,
          chrome: readChrome(field),
        })),
    }));
  const opaqueInlineEditorDetails = inlineEditorDetails.flatMap((editor) => {
    const editorOffenders = editor.chrome?.solidWhiteRisk
      || (editor.chrome?.backgroundAlpha != null && editor.chrome.backgroundAlpha > 0.62)
      ? [{ selector: editor.className, chrome: editor.chrome }]
      : [];
    const fieldOffenders = editor.fieldDetails.filter((detail) =>
      detail.chrome?.solidWhiteRisk || (detail.chrome?.backgroundAlpha != null && detail.chrome.backgroundAlpha > 0.72),
    );

    return [...editorOffenders, ...fieldOffenders];
  });
  const opaqueInternalSurfaceDetails = internalSurfaceDetails.filter(
    (detail) => detail.chrome?.backgroundAlpha != null && detail.chrome.backgroundAlpha > 0.42,
  );
  const opaqueFieldSurfaceDetails = fieldSurfaceDetails.filter(
    (detail) => detail.chrome?.solidWhiteRisk
      || (detail.chrome?.backgroundAlpha != null && detail.chrome.backgroundAlpha > 0.62),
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
    hasTextureLayer: Boolean(topShell?.querySelector('.greenhouse-modal__texture')),
    hasMistLayer: Boolean(mistLayer),
    hasSpecularLayer: Boolean(specularLayer),
    hasCondensationLayer: Boolean(condensationLayer),
    hasRippleSurface: Boolean(rippleSurface),
    mistLayerChrome,
    specularLayerChrome,
    condensationLayerChrome,
    rippleSurfaceChrome,
    realisticCondensationMaterial,
    reducedMotionProbe,
    assetDecorCount: assetDecors.length,
    shellImageCount: shellImageDetails.length,
    shellImageDetails,
    selectClearArrowIssues,
    internalSurfaceDetails,
    opaqueInternalSurfaceDetails,
    fieldSurfaceDetails,
    opaqueFieldSurfaceDetails,
    inlineEditorDetails,
    opaqueInlineEditorDetails,
    taskFormSelectDetails,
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
  const isStandaloneFloatingPanelState = checks.state === 'progress-card-supplement-panel';
  const expectedFloatingKinds = [];
  if (checks.state.includes('select-menu')) expectedFloatingKinds.push('select');
  if (checks.state.includes('time-picker')) expectedFloatingKinds.push('picker');
  if (checks.state.includes('date-panel')) expectedFloatingKinds.push('picker');
  if (checks.state.includes('supplement-panel')) expectedFloatingKinds.push('other');
  if (checks.state.includes('tooltip')) expectedFloatingKinds.push('tooltip');
  if (checks.state.includes('project-detail-menu')) expectedFloatingKinds.push('dropdown');
  if (checks.state.includes('confirm')) expectedFloatingKinds.push('confirm');
  const requiredFloatingPanels = (checks.visibleFloatingPanelDetails ?? []).filter((panel) =>
    expectedFloatingKinds.includes(panel.kind),
  );

  if (!isStandaloneFloatingPanelState && !checks.hasTopShell) failures.push(`${checks.state}: missing greenhouse modal shell`);
  if (!isStandaloneFloatingPanelState && !checks.hasHeader) failures.push(`${checks.state}: missing greenhouse modal header`);
  if (checks.state === 'task-date-config-height-transition' && checks.viewport?.width === 1180) {
    if (!checks.heightTransition?.hasHeightTransition) {
      failures.push(`${checks.state}: modal shell does not declare height transition`);
    }
    if (!checks.heightTransition?.changed) {
      failures.push(`${checks.state}: modal height did not change during the probe`);
    }
    if (!checks.heightTransition?.grew) {
      failures.push(`${checks.state}: modal height did not grow when switching to project mode`);
    }
    if (!checks.heightTransition?.shrunk) {
      failures.push(`${checks.state}: modal height did not shrink after switching back to single-day mode`);
    }
    if (!checks.heightTransition?.finalHeightNearInitial) {
      failures.push(`${checks.state}: modal height did not return near the initial size: ${checks.heightTransition?.finalHeightDelta}`);
    }
    if ((checks.heightTransition?.growIntermediateHeightCount ?? 0) < 4) {
      failures.push(`${checks.state}: modal grow transition did not expose enough intermediate heights`);
    }
    if ((checks.heightTransition?.shrinkIntermediateHeightCount ?? 0) < 4) {
      failures.push(`${checks.state}: modal shrink transition did not expose enough intermediate heights`);
    }
    if (checks.heightTransition?.maxStep != null && checks.heightTransition.maxStep > 190) {
      failures.push(`${checks.state}: modal height changes in a visible jump: ${checks.heightTransition.maxStep}`);
    }
  }
  if (checks.shellChrome?.rect) {
    const { width: minShellWidth, height: minShellHeight } = getExpectedMinimum(checks.topShellTestId);

    if (checks.shellChrome.rect.width < minShellWidth || checks.shellChrome.rect.height < minShellHeight) {
      failures.push(
        `${checks.state}: greenhouse modal shell was captured before it reached a stable size: ${JSON.stringify(checks.shellChrome.rect)}`,
      );
    }
  }
  if (!isStandaloneFloatingPanelState && !checks.hasTextureLayer) failures.push(`${checks.state}: missing greenhouse glass texture layer`);
  if (!isStandaloneFloatingPanelState && !checks.hasMistLayer) failures.push(`${checks.state}: missing quiet greenhouse mist layer`);
  if (!isStandaloneFloatingPanelState && !checks.hasSpecularLayer) failures.push(`${checks.state}: missing greenhouse glass highlight layer`);
  if (!isStandaloneFloatingPanelState && !checks.hasCondensationLayer) failures.push(`${checks.state}: missing greenhouse condensation material layer`);
  if (!isStandaloneFloatingPanelState && !checks.hasRippleSurface) failures.push(`${checks.state}: missing greenhouse ripple surface layer`);
  if (!isStandaloneFloatingPanelState && !checks.realisticCondensationMaterial?.hasMistTexture) {
    failures.push(`${checks.state}: missing irregular greenhouse mist texture asset`);
  }
  if (!isStandaloneFloatingPanelState && !checks.realisticCondensationMaterial?.hasDropletTexture) {
    failures.push(`${checks.state}: missing irregular condensation droplet texture asset`);
  }
  if (!isStandaloneFloatingPanelState && !checks.realisticCondensationMaterial?.hasStreakTexture) {
    failures.push(`${checks.state}: missing condensation streak texture asset`);
  }
  if (!isStandaloneFloatingPanelState && checks.realisticCondensationMaterial?.hasMechanicalDotPattern) {
    failures.push(`${checks.state}: greenhouse condensation material still uses a regular dot-grid pattern`);
  }
  if (!isStandaloneFloatingPanelState && (checks.realisticCondensationMaterial?.textureLayerCount ?? 0) < 3) {
    failures.push(`${checks.state}: greenhouse condensation material does not combine mist, droplets, and streaks`);
  }
  const materialLayers = [
    ['mist', checks.mistLayerChrome],
    ['specular', checks.specularLayerChrome],
    ['condensation', checks.condensationLayerChrome],
    ['ripple', checks.rippleSurfaceChrome],
  ];
  for (const [name, chrome] of materialLayers) {
    if (!chrome) continue;
    if (chrome.pointerEvents !== 'none') {
      failures.push(`${checks.state}: greenhouse ${name} layer can intercept clicks`);
    }
    if (name !== 'ripple' && (!chrome.backgroundImage || chrome.backgroundImage === 'none')) {
      failures.push(`${checks.state}: greenhouse ${name} layer has no generated material background`);
    }
  }
  if (!isStandaloneFloatingPanelState && checks.reducedMotionProbe?.mediaMatches && checks.reducedMotionProbe.animationName !== 'none') {
    failures.push(`${checks.state}: greenhouse mist animation does not stop when reduced motion is requested`);
  }
  if (checks.assetDecorCount !== 0) {
    failures.push(`${checks.state}: greenhouse modal must not render image decoration nodes in this refinement pass`);
  }
  if (checks.shellImageCount !== 0) {
    const imageSources = (checks.shellImageDetails ?? [])
      .map((image) => image.src.split('/').pop())
      .filter(Boolean)
      .join(', ');
    failures.push(`${checks.state}: greenhouse modal shell must not contain image decorations, got ${checks.shellImageCount}: ${imageSources}`);
  }
  if (!isStandaloneFloatingPanelState && (!checks.shellChrome?.backgroundImage || checks.shellChrome.backgroundImage === 'none')) {
    failures.push(`${checks.state}: greenhouse modal shell has no layered glass background image`);
  }
  if (!isStandaloneFloatingPanelState && (checks.shellChrome?.backgroundAlpha == null || checks.shellChrome.backgroundAlpha >= 0.78)) {
    failures.push(`${checks.state}: greenhouse modal shell is too opaque for glass: ${checks.shellChrome?.backgroundColor}`);
  }
  if (!isStandaloneFloatingPanelState && (!checks.shellChrome?.backdropFilter || checks.shellChrome.backdropFilter === 'none')) {
    failures.push(`${checks.state}: greenhouse modal shell is missing frosted glass blur`);
  }
  if (isStandaloneFloatingPanelState) {
    // This state verifies the quick progress panel that floats above the task board, not a full modal shell.
  } else if (!checks.rearVisibility) {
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
  if (checks.state === 'progress-card-supplement-panel') {
    if ((checks.inlineEditorDetails ?? []).length === 0) {
      failures.push(`${checks.state}: progress card greenhouse supplement panel is missing`);
    }
    if ((checks.opaqueInlineEditorDetails ?? []).length > 0) {
      const offenders = checks.opaqueInlineEditorDetails
        .slice(0, 4)
        .map((detail) => `${detail.selector}:${detail.chrome?.backgroundColor}`)
        .join(', ');
      failures.push(`${checks.state}: progress card supplement panel fields are too opaque: ${offenders}`);
    }
  }
  if (checks.state === 'task-form-create') {
    const taskFormSelectDetails = checks.taskFormSelectDetails ?? [];
    const missingSelects = taskFormSelectDetails.filter((detail) => detail.missing).map((detail) => detail.label);
    if (missingSelects.length > 0) {
      failures.push(`${checks.state}: missing greenhouse task form selects: ${missingSelects.join(', ')}`);
    }

    const whiteSelects = taskFormSelectDetails.filter((detail) =>
      !detail.missing && (
        detail.selectChrome?.solidWhiteRisk
        || detail.contentChrome?.solidWhiteRisk
        || detail.valueChrome?.solidWhiteRisk
      ),
    );
    if (whiteSelects.length > 0) {
      failures.push(
        `${checks.state}: task attribute selects still expose solid white controls: ${whiteSelects.map((detail) => detail.label).join(', ')}`,
      );
    }

    const opaqueSelects = taskFormSelectDetails.filter((detail) =>
      !detail.missing && (
        (detail.selectChrome?.backgroundAlpha != null && detail.selectChrome.backgroundAlpha > 0.62)
        || (detail.contentChrome?.backgroundAlpha != null && detail.contentChrome.backgroundAlpha > 0.62)
        || (detail.valueChrome?.backgroundAlpha != null && detail.valueChrome.backgroundAlpha > 0.62)
      ),
    );
    if (opaqueSelects.length > 0) {
      failures.push(
        `${checks.state}: task attribute selects are too opaque for greenhouse glass: ${opaqueSelects.map((detail) => detail.label).join(', ')}`,
      );
    }

    const whiteTags = taskFormSelectDetails.flatMap((detail) =>
      (detail.tagDetails ?? [])
        .filter((tag) => tag.chrome?.solidWhiteRisk || (tag.chrome?.backgroundAlpha != null && tag.chrome.backgroundAlpha > 0.72))
        .map((tag) => `${detail.label}:${tag.text}:${tag.chrome?.backgroundColor}`),
    );
    if (whiteTags.length > 0) {
      failures.push(`${checks.state}: task attribute select tags still look like opaque white pills: ${whiteTags.slice(0, 4).join(', ')}`);
    }

    const clippedSelects = taskFormSelectDetails.flatMap((detail) => {
      if (detail.missing || !['四象限', '场景'].includes(detail.label)) return [];
      const clippedParts = [
        ['value', detail.valueClipping],
        ['selected', detail.selectedItemClipping],
        ['text', detail.valueTextClipping],
        ...(detail.tagDetails ?? []).flatMap((tag) => [
          [`tag:${tag.text}`, tag.clipping],
          [`tagText:${tag.text}`, tag.textClipping],
        ]),
      ].filter(([, clipping]) => clipping?.clipped);

      return clippedParts.map(([part, clipping]) => ({
        label: detail.label,
        part,
        text: clipping.text,
        clientWidth: clipping.clientWidth,
        scrollWidth: clipping.scrollWidth,
        rectWidth: clipping.rectWidth,
      }));
    });
    if (clippedSelects.length > 0) {
      failures.push(`${checks.state}: task attribute select text is clipped: ${JSON.stringify(clippedSelects.slice(0, 6))}`);
    }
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
  if (!isStandaloneFloatingPanelState && !checks.bodyHasTransientScrollbar) failures.push(`${checks.state}: modal body must use transient scrollbar class`);
  if (
    checks.state.includes('form')
    || checks.state.startsWith('task-date-config')
    || checks.state === 'project-detail-supplement-modal'
    || checks.state === 'recycle-bin'
    || checks.state === 'recycle-empty'
  ) {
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
    if (panel.solidWhiteRisk) {
      failures.push(`${checks.state}: greenhouse floating panel still has a solid white background: ${panel.backgroundColor}`);
    }
    if (typeof panel.animationName === 'string' && panel.animationName.includes('greenhouse-modal-panel')) {
      failures.push(`${checks.state}: greenhouse floating panel still uses a transform-style opening animation: ${panel.animationName}`);
    }
    if (typeof panel.filter === 'string' && panel.filter !== 'none' && panel.filter.includes('blur')) {
      failures.push(`${checks.state}: greenhouse floating panel still uses blur during open state: ${panel.filter}`);
    }
    for (const detail of panel.scrollDetails ?? []) {
      if (!detail.hasVerticalScroll) continue;
      const trackColor = detail.trackBackgroundColor ?? '';
      const cornerColor = detail.cornerBackgroundColor ?? '';
      const hasTrackBackground = trackColor !== 'rgba(0, 0, 0, 0)' && trackColor !== 'transparent';
      const hasCornerBackground = cornerColor !== 'rgba(0, 0, 0, 0)' && cornerColor !== 'transparent';

      if (detail.scrollbarGutter && detail.scrollbarGutter !== 'auto') {
        failures.push(`${checks.state}: floating panel scrollbar reserves gutter: ${detail.scrollbarGutter}`);
      }
      if (hasTrackBackground || hasCornerBackground) {
        failures.push(
          `${checks.state}: floating panel scrollbar track or corner is not transparent: ${JSON.stringify({
            className: detail.className,
            trackBackgroundColor: detail.trackBackgroundColor,
            cornerBackgroundColor: detail.cornerBackgroundColor,
          })}`,
        );
      }
    }
  }
  if (expectedFloatingKinds.length > 0 && checks.floatingPanelStability) {
    if (checks.floatingPanelStability.sampleCount < 2) {
      failures.push(`${checks.state}: floating panel stability check did not capture enough samples`);
    }
    if (checks.floatingPanelStability.maxPositionDrift != null && checks.floatingPanelStability.maxPositionDrift > 1.5) {
      failures.push(`${checks.state}: floating panel position drifts after open: ${checks.floatingPanelStability.maxPositionDrift}`);
    }
    if (checks.floatingPanelStability.maxSizeDrift != null && checks.floatingPanelStability.maxSizeDrift > 1.5) {
      failures.push(`${checks.state}: floating panel size drifts after open: ${checks.floatingPanelStability.maxSizeDrift}`);
    }
    if (checks.floatingPanelStability.hasGreenhousePanelAnimation) {
      failures.push(`${checks.state}: floating panel still uses removed greenhouse panel animation`);
    }
    if (checks.floatingPanelStability.hasBlurFilter) {
      failures.push(`${checks.state}: floating panel still uses blur filter while opened`);
    }
  }
  if (checks.rippleDisposal) {
    if (!checks.rippleDisposal.triggered) {
      failures.push(`${checks.state}: greenhouse ripple disposal probe could not trigger: ${checks.rippleDisposal.reason}`);
    } else if (checks.rippleDisposal.initialRippleCount < 1) {
      failures.push(`${checks.state}: greenhouse click did not create a short-lived ripple`);
    } else if (checks.rippleDisposal.afterCleanupRippleCount !== 0) {
      failures.push(`${checks.state}: greenhouse ripple did not disappear after cleanup window`);
    }
  }
  if ((checks.selectClearArrowIssues ?? []).length > 0) {
    failures.push(`${checks.state}: select clear button overlaps dropdown arrow: ${JSON.stringify(checks.selectClearArrowIssues.slice(0, 4))}`);
  }
  if (checks.hasVisibleScrollbarTrackRisk) {
    failures.push(`${checks.state}: modal body appears to reserve scrollbar gutter`);
  }
  if (isStandaloneFloatingPanelState) {
    // The progress card quick panel is checked through floating panel stability instead of full modal motion.
  } else if (!checks.motionStability) {
    failures.push(`${checks.state}: missing greenhouse modal motion stability samples`);
  } else {
    if (checks.motionStability.visibleSampleCount < 3) {
      failures.push(`${checks.state}: greenhouse modal motion sampling did not capture enough visible frames`);
    }
    if (checks.motionStability.activeSampleCount < 1) {
      failures.push(`${checks.state}: greenhouse modal custom motion was not observed during opening`);
    }
    if (checks.motionStability.activeMotionDuration == null || checks.motionStability.activeMotionDuration < 210) {
      failures.push(`${checks.state}: greenhouse modal opening motion is too fast to read: ${checks.motionStability.activeMotionDuration}`);
    }
    if (checks.motionStability.activeScaleRange == null || checks.motionStability.activeScaleRange < 0.006) {
      failures.push(`${checks.state}: greenhouse modal opening scale change is not visibly sampled: ${checks.motionStability.activeScaleRange}`);
    }
    if (checks.motionStability.activeScaleRange != null && checks.motionStability.activeScaleRange > 0.04) {
      failures.push(`${checks.state}: greenhouse modal opening scale change is too strong: ${checks.motionStability.activeScaleRange}`);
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
  const shouldCheckCloseMotion = expectsCloseMotionProbe(checks.state) && checks.viewport?.width === 1180;
  if (!checks.closeMotionStability && shouldCheckCloseMotion) {
    failures.push(`${checks.state}: missing greenhouse modal close motion samples`);
  } else if (checks.closeMotionStability) {
    if (!checks.closeMotionStability.triggered) {
      failures.push(`${checks.state}: greenhouse modal close button could not be triggered for motion check`);
    }
    if (checks.closeMotionStability.activeSampleCount < 2) {
      failures.push(`${checks.state}: greenhouse modal close motion was not visibly sampled`);
    }
    if (checks.closeMotionStability.activeMotionDuration == null || checks.closeMotionStability.activeMotionDuration < 150) {
      failures.push(`${checks.state}: greenhouse modal close motion is too abrupt: ${checks.closeMotionStability.activeMotionDuration}`);
    }
    if (checks.closeMotionStability.activeOpacityRange == null || checks.closeMotionStability.activeOpacityRange < 0.08) {
      failures.push(`${checks.state}: greenhouse modal close fade is not visibly sampled: ${checks.closeMotionStability.activeOpacityRange}`);
    }
    if (checks.closeMotionStability.defaultZoomSampleCount > 0) {
      failures.push(`${checks.state}: greenhouse modal fell back to default zoom motion while closing`);
    }
  }
  if (failures.length > 0) {
    throw new Error(failures.join('\n'));
  }
};

const captureState = async (page, viewport, key, openState) => {
  if (key === 'recycle-empty') {
    await page.goto(`${baseUrl}/?lmVisualPage=task-manager&lmVisualRecycleEmpty=1`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('task-manager-figma-scene').waitFor({ state: 'visible', timeout: 30_000 });
  } else {
    await gotoTaskManagerPreview(page);
  }
  const expectedTopShellTestId = expectedTopShellForState(key);

  if (key === 'progress-card-supplement-panel') {
    await openState(page);
    await waitForVisibleFloatingPanel(page, '补录');
    await page.waitForTimeout(260);

    const floatingPanelStability = await collectFloatingPanelStability(page);
    const screenshotPath = path.join(outputDir, `${key}-${viewport.width}x${viewport.height}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: false });
    const checks = await collectChecks(page, key);
    checks.rearVisibility = null;
    checks.motionStability = null;
    checks.floatingPanelStability = floatingPanelStability;
    checks.rippleDisposal = null;
    checks.closeMotionStability = null;
    assertChecks(checks);

    return {
      target: key,
      viewport,
      screenshotPath,
      checks,
    };
  }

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
  const floatingPanelStability = expectsFloatingPanel(key)
    ? await collectFloatingPanelStability(page)
    : null;
  const heightTransitionSamples = key === 'task-date-config-height-transition'
    ? await collectHeightTransitionProbe(page)
    : null;
  const rippleDisposal = await probeRippleDisposal(page);

  const screenshotPath = path.join(outputDir, `${key}-${viewport.width}x${viewport.height}.png`);
  const afterScreenshot = await page.screenshot({ path: screenshotPath, fullPage: false });

  const checks = await collectChecks(page, key);
  checks.rearVisibility = measureRearVisibility(beforeScreenshot, afterScreenshot, checks);
  checks.motionStability = summarizeMotionStability(motionSamples, expectedTopShellTestId);
  checks.floatingPanelStability = floatingPanelStability;
  checks.heightTransition = heightTransitionSamples ? summarizeHeightTransition(heightTransitionSamples) : null;
  checks.rippleDisposal = rippleDisposal;
  checks.closeMotionStability = expectsCloseMotionProbe(key) && viewport.width === 1180
    ? await collectCloseMotionStability(page, expectedTopShellTestId)
    : null;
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
    key: 'task-date-config-single',
    open: async (page) => {
      await openTaskDateConfig(page);
    },
  },
  {
    key: 'task-date-config-project',
    open: async (page) => {
      const dateConfigModal = await openTaskDateConfig(page);
      await clickTaskDateMode(dateConfigModal, '项目');
      await dateConfigModal.getByText('项目类型').waitFor({ state: 'visible', timeout: 30_000 });
    },
  },
  {
    key: 'task-date-config-height-transition',
    open: async (page) => {
      await openTaskDateConfig(page);
    },
  },
  {
    key: 'task-date-config-date-panel',
    open: async (page) => {
      const dateConfigModal = await openTaskDateConfig(page);
      await dateConfigModal.locator('.ant-picker').first().click();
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
    key: 'progress-card-supplement-panel',
    open: async (page) => {
      await openProgressView(page);
      const projectCard = page
        .locator('.task-manager-progress__project-card')
        .filter({ hasText: timeProjectTask.title })
        .first();
      await projectCard.waitFor({ state: 'visible', timeout: 30_000 });
      await projectCard.getByRole('button', { name: 'project-supplement-trigger' }).click();
      await waitForVisibleFloatingPanel(page, '补录');
    },
  },
  {
    key: 'project-detail-supplement-modal',
    open: async (page) => {
      await openTaskDetail(page, timeProjectTask);
      await page.getByTestId('progress-task-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
      await waitForTopShell(page, 'progress-task-greenhouse-modal');
      await page.getByTestId('progress-task-greenhouse-modal')
        .getByRole('button', { name: 'project-detail-supplement-trigger' })
        .click();
      await page.getByTestId('progress-task-supplement-greenhouse-modal').waitFor({ state: 'visible', timeout: 30_000 });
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
page.setDefaultTimeout(30_000);
page.setDefaultNavigationTimeout(30_000);
const metadata = [];

try {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const state of states) {
      console.log(`Checking ${state.key} at ${viewport.width}x${viewport.height}`);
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
