import { SITE_CONFIG } from './site-config.js';
import { TRANSLATIONS } from './i18n.js';

let currentLang = 'zh';
const langListeners = [];
const themeListeners = [];

function getDict() {
  return TRANSLATIONS[currentLang] || TRANSLATIONS.zh;
}

function applyConfigValues() {
  const t = getDict();
  const valueMap = {
    version: SITE_CONFIG.version,
    installerFileName: SITE_CONFIG.installerFileName,
    platformSummary: currentLang === 'en' ? SITE_CONFIG.platformSummaryEn : SITE_CONFIG.platformSummary,
    packageSize: currentLang === 'en' ? SITE_CONFIG.packageSizeEn : SITE_CONFIG.packageSize,
  };

  for (const el of document.querySelectorAll('[data-config]')) {
    const key = el.getAttribute('data-config');
    if (key && Object.hasOwn(valueMap, key)) {
      el.textContent = valueMap[key];
    }
  }
  const editionStamp = document.querySelector('[data-i18n="editionStamp"]');
  if (editionStamp) {
    editionStamp.textContent = `WINDOWS · ${SITE_CONFIG.version}`;
  }
  void t;

  const filingEl = document.getElementById('site-filing');
  if (filingEl) {
    const fragments = [];
    if (SITE_CONFIG.filing.icpNumber) {
      const link = document.createElement('a');
      link.href = SITE_CONFIG.filing.icpUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = SITE_CONFIG.filing.icpNumber;
      fragments.push(link);
    }
    if (SITE_CONFIG.filing.policeRecordNumber) {
      const link = document.createElement('a');
      const code = encodeURIComponent(SITE_CONFIG.filing.policeRecordCode || '');
      link.href = `https://beian.mps.gov.cn/#/query/webSearch?code=${code}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = SITE_CONFIG.filing.policeRecordNumber;
      fragments.push(link);
    }
    if (fragments.length > 0) {
      filingEl.replaceChildren(...fragments);
      filingEl.hidden = false;
    }
  }
}

function renderDownloadChannels() {
  const list = document.getElementById('download-channel-list');
  if (!list) return;
  const t = getDict();

  const hasActiveDomestic = SITE_CONFIG.downloadChannels.some(
    (ch) => ch.id !== 'github-releases' && Boolean(ch.url),
  );

  const items = SITE_CONFIG.downloadChannels.map((channel) => {
    const loc = t.channels[channel.id] || {};
    const isAvailable = Boolean(channel.url);
    const isPrimary =
      (hasActiveDomestic && channel.id === 'domestic-direct' && isAvailable) ||
      (!hasActiveDomestic && channel.id === 'github-releases' && isAvailable);

    const li = document.createElement('li');
    li.className = isAvailable ? 'channel-item channel-item--available' : 'channel-item';

    const info = document.createElement('div');
    info.className = 'channel-info';

    const nameRow = document.createElement('div');
    nameRow.className = 'channel-name-row';

    const title = document.createElement('strong');
    title.className = 'channel-title';
    title.textContent = loc.title || channel.title;

    const badge = document.createElement('span');
    badge.className = isAvailable ? 'channel-badge' : 'channel-badge channel-badge--pending';
    badge.textContent = isAvailable ? (loc.badge || channel.badge) : t.channelPendingBadge;

    nameRow.append(title, badge);

    const desc = document.createElement('p');
    desc.className = 'channel-desc';
    desc.textContent = loc.desc || channel.description;

    info.append(nameRow, desc);

    let control;
    if (isAvailable) {
      control = document.createElement('a');
      control.className = isPrimary ? 'action-btn action-btn--accent' : 'action-btn action-btn--line';
      control.href = channel.url;
      control.target = '_blank';
      control.rel = 'noopener noreferrer';
      control.textContent = loc.action || channel.actionText;
    } else {
      control = document.createElement('button');
      control.type = 'button';
      control.className = 'action-btn';
      control.disabled = true;
      control.textContent = t.channelPendingBtn;
    }

    li.append(info, control);
    return li;
  });

  list.replaceChildren(...items);
}

/* ---- 0. Bilingual Switcher (ZH / EN) ---- */
function applyLanguage(lang) {
  currentLang = lang === 'en' ? 'en' : 'zh';
  const t = getDict();

  document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
  document.title = t.pageTitle;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) metaDesc.setAttribute('content', t.pageDesc);

  for (const el of document.querySelectorAll('[data-i18n]')) {
    const key = el.getAttribute('data-i18n');
    if (key && Object.hasOwn(t, key)) {
      el.textContent = t[key];
    }
  }
  for (const el of document.querySelectorAll('[data-i18n-aria-label]')) {
    const key = el.getAttribute('data-i18n-aria-label');
    if (key && Object.hasOwn(t, key)) {
      el.setAttribute('aria-label', t[key]);
    }
  }
  for (const el of document.querySelectorAll('[data-i18n-alt]')) {
    const key = el.getAttribute('data-i18n-alt');
    if (key && Object.hasOwn(t, key)) {
      el.setAttribute('alt', t[key]);
    }
  }
  applyConfigValues();

  const aiInput = document.getElementById('theater-ai-input');
  if (aiInput instanceof HTMLInputElement) {
    aiInput.placeholder = t.aiComposerPlaceholder;
  }
  const aiSend = document.getElementById('theater-ai-send');
  if (aiSend) aiSend.setAttribute('aria-label', t.aiComposerSendAria);
  const closeBtn = document.getElementById('download-dialog-close');
  if (closeBtn) closeBtn.setAttribute('aria-label', t.dialogCloseAria);
  const prevBtn = document.getElementById('deck-prev-btn');
  if (prevBtn) prevBtn.setAttribute('aria-label', t.prevScreenAria);
  const nextBtn = document.getElementById('deck-next-btn');
  if (nextBtn) nextBtn.setAttribute('aria-label', t.nextScreenAria);

  for (const btn of document.querySelectorAll('[data-lang-choice]')) {
    btn.setAttribute('aria-pressed', String(btn.getAttribute('data-lang-choice') === currentLang));
  }

  renderDownloadChannels();
  for (const listener of langListeners) listener(currentLang, t);

  try {
    window.localStorage.setItem('qz-site-lang', currentLang);
  } catch {
    // ignore storage restriction
  }
}

function initLanguageSwitcher() {
  let saved = 'zh';
  try {
    const stored = window.localStorage.getItem('qz-site-lang');
    if (stored === 'en' || stored === 'zh') saved = stored;
  } catch {
    // ignore
  }

  for (const btn of document.querySelectorAll('[data-lang-choice]')) {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-lang-choice') || 'zh';
      if (target !== currentLang) applyLanguage(target);
    });
  }

  applyLanguage(saved);
}

/* ---- 1. Signature Live 6-Daylight-Ink Dial + Warm Paper/Charcoal Mode ---- */
function initDaylightDial() {
  const root = document.documentElement;
  const swatches = [...document.querySelectorAll('[data-accent-choice]')];
  const modeToggle = document.getElementById('site-mode-toggle');
  const modeLabel = document.getElementById('site-mode-label');
  const theaterShell = document.getElementById('product-theater');

  const syncModeButton = () => {
    const isDark = root.dataset.colorMode === 'dark';
    const t = getDict();
    if (modeToggle) modeToggle.setAttribute('aria-pressed', String(isDark));
    if (modeLabel) modeLabel.textContent = isDark ? t.modeToggleLight : t.modeToggleDark;
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', isDark ? '#1A1916' : '#FBF9F6');
    }
  };

  for (const btn of swatches) {
    btn.addEventListener('click', () => {
      const accent = btn.getAttribute('data-accent-choice') || 'default';
      root.dataset.accent = accent;
      for (const s of swatches) {
        s.setAttribute('aria-pressed', String(s === btn));
      }
      for (const fn of themeListeners) fn();
    });
  }

  modeToggle?.addEventListener('click', () => {
    const nextDark = root.dataset.colorMode !== 'dark';
    root.dataset.colorMode = nextDark ? 'dark' : 'light';
    if (theaterShell) {
      theaterShell.dataset.stageTheme = nextDark ? 'dark' : 'light';
    }
    syncModeButton();
    for (const fn of themeListeners) fn();
  });

  langListeners.push(syncModeButton);
  syncModeButton();
}

/* ---- 2. Live Theme-Aware 35x35 Interactive Dot-Matrix Emblem Plate ---- */
function initHeroPointCloud() {
  const canvas = document.getElementById('hero-pointcloud');
  const plate = document.getElementById('hero-plate');
  const emblemSlot = document.getElementById('hero-emblem-slot');
  const coordsEl = document.getElementById('plate-coords');
  if (!(canvas instanceof HTMLCanvasElement) || !plate) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0;
  let height = 0;
  let dpr = 1;
  let emblemRect = { cx: 0, cy: 0, size: 280 };
  let emblemSamples = [];
  let rafId = 0;
  let isVisible = true;
  let rotX = 0.05;
  let rotY = -0.11;
  const pointer = { x: -9999, y: -9999, nx: 0, ny: 0, strength: 0, targetStrength: 0 };
  const ripples = [];

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const mixRgbTuple = (a, b, t) => [
    Math.round(lerp(a[0], b[0], t)),
    Math.round(lerp(a[1], b[1], t)),
    Math.round(lerp(a[2], b[2], t)),
  ];
  const mixRgb = (a, b, t) =>
    `${Math.round(lerp(a[0], b[0], t))}, ${Math.round(lerp(a[1], b[1], t))}, ${Math.round(lerp(a[2], b[2], t))}`;

  const parseRgb = (raw, fallback) => {
    const val = (raw || '').trim();
    const hex = val.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
      return [
        parseInt(hex[1].slice(0, 2), 16),
        parseInt(hex[1].slice(2, 4), 16),
        parseInt(hex[1].slice(4, 6), 16),
      ];
    }
    const rgb = val.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
    if (rgb) return [Math.round(Number(rgb[1])), Math.round(Number(rgb[2])), Math.round(Number(rgb[3]))];
    return fallback;
  };

  const rgbToHsl = ([r, g, b]) => {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    const l = (max + min) * 0.5;
    if (d === 0) return [0, 0, l];
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
    return [h, s, l];
  };

  const hslToRgb = (h, s, l) => {
    const hue = ((h % 360) + 360) % 360;
    const sat = clamp01(s);
    const light = clamp01(l);
    const c = (1 - Math.abs(2 * light - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = light - c * 0.5;
    let rn = 0;
    let gn = 0;
    let bn = 0;
    if (hue < 60) [rn, gn, bn] = [c, x, 0];
    else if (hue < 120) [rn, gn, bn] = [x, c, 0];
    else if (hue < 180) [rn, gn, bn] = [0, c, x];
    else if (hue < 240) [rn, gn, bn] = [0, x, c];
    else if (hue < 300) [rn, gn, bn] = [x, 0, c];
    else [rn, gn, bn] = [c, 0, x];
    return [Math.round((rn + m) * 255), Math.round((gn + m) * 255), Math.round((bn + m) * 255)];
  };

  const shiftHsl = (rgb, dh, ds, dl) => {
    const [h, s, l] = rgbToHsl(rgb);
    return hslToRgb(h + dh, Math.max(0.14, Math.min(0.9, s + ds)), Math.max(0.16, Math.min(0.86, l + dl)));
  };

  let palette = {
    isDark: false,
    deepStop: [16, 102, 58],
    midStop: [36, 134, 76],
    brightStop: [126, 194, 58],
    warmStop: [194, 152, 92],
    inkRgb: [24, 25, 23],
  };

  const syncPalette = () => {
    const styles = window.getComputedStyle(document.documentElement);
    const isDark = document.documentElement.dataset.colorMode === 'dark';
    const accent = parseRgb(styles.getPropertyValue('--qz-accent'), [36, 125, 74]);
    const ink = parseRgb(styles.getPropertyValue('--qz-ink'), isDark ? [236, 234, 230] : [24, 25, 23]);
    palette = {
      isDark,
      deepStop: shiftHsl(accent, 16, 0.08, isDark ? -0.04 : -0.13),
      midStop: shiftHsl(accent, -4, 0.06, isDark ? 0.10 : 0.02),
      brightStop: shiftHsl(accent, -42, 0.14, isDark ? 0.24 : 0.16),
      warmStop: shiftHsl(accent, -48, 0.16, isDark ? 0.34 : 0.28),
      inkRgb: ink,
    };
  };

  const sampleGradient = (t) => (
    t <= 0.52
      ? mixRgbTuple(palette.deepStop, palette.midStop, t / 0.52)
      : mixRgbTuple(palette.midStop, palette.brightStop, (t - 0.52) / 0.48)
  );

  const measureLayout = () => {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(240, Math.round(rect.width));
    height = Math.max(260, Math.round(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (emblemSlot) {
      const slotRect = emblemSlot.getBoundingClientRect();
      emblemRect = {
        cx: slotRect.left - rect.left + slotRect.width * 0.5,
        cy: slotRect.top - rect.top + slotRect.height * 0.5,
        size: Math.min(slotRect.width, slotRect.height) * 0.94,
      };
    } else {
      emblemRect = { cx: width * 0.5, cy: height * 0.5, size: Math.min(width, height) * 0.78 };
    }
  };

  const sampleRippleBoost = (x, y, now) => {
    let boost = 0;
    for (let i = 0; i < ripples.length; i += 1) {
      const rp = ripples[i];
      const age = (now - rp.born) * 0.001;
      const radius = age * 340;
      const dist = Math.hypot(x - rp.x, y - rp.y);
      const band = Math.abs(dist - radius);
      if (band < 48) {
        const life = Math.max(0, 1 - age / 1.3);
        boost = Math.max(boost, (1 - band / 48) * life);
      }
    }
    return boost;
  };

  const drawFrame = (timeMs) => {
    ctx.clearRect(0, 0, width, height);
    const t = timeMs * 0.001;
    const staticMode = reducedMotion.matches;

    for (let i = ripples.length - 1; i >= 0; i -= 1) {
      if (timeMs - ripples[i].born > 1350) ripples.splice(i, 1);
    }

    const ease = pointer.targetStrength > pointer.strength ? 0.18 : 0.1;
    pointer.strength = staticMode ? 0 : pointer.strength + (pointer.targetStrength - pointer.strength) * ease;

    // Layer 1: Architectural drafting micro-dot field inside plate
    const spacing = 18;
    const cols = Math.ceil(width / spacing);
    const rows = Math.ceil(height / spacing);
    const offsetX = (width - (cols - 1) * spacing) * 0.5;
    const offsetY = (height - (rows - 1) * spacing) * 0.5;
    const hoverR = 128;
    const hoverRSq = hoverR * hoverR;

    for (let r = 0; r < rows; r += 1) {
      const y = offsetY + r * spacing;
      const ey = (y - height * 0.5) / (height * 0.56);
      for (let c = 0; c < cols; c += 1) {
        const x = offsetX + c * spacing;
        const ex = (x - width * 0.5) / (width * 0.56);
        const rad = Math.min(1, Math.hypot(ex, ey));
        const fade = Math.max(0, 1 - rad * rad);
        if (fade < 0.08) continue;

        let hover = 0;
        if (!staticMode && pointer.strength > 0.01) {
          const dx = x - pointer.x;
          const dy = y - pointer.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < hoverRSq) {
            const k = 1 - Math.sqrt(dSq) / hoverR;
            hover = k * k * (3 - 2 * k) * pointer.strength;
          }
        }
        const wave = staticMode || ripples.length === 0 ? 0 : sampleRippleBoost(x, y, timeMs);
        const energy = Math.min(1, hover + wave * 0.85);
        const alpha = (palette.isDark ? 0.09 : 0.065) * fade + energy * 0.28;
        const dotR = 0.85 + fade * 0.2 + energy * 1.15;
        const rgb = energy > 0.02
          ? mixRgb(palette.inkRgb, palette.midStop, Math.min(1, energy * 0.92))
          : `${palette.inkRgb[0]}, ${palette.inkRgb[1]}, ${palette.inkRgb[2]}`;

        ctx.beginPath();
        ctx.arc(x, y, dotR, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
        ctx.fill();
      }
    }

    if (emblemSamples.length === 0) return;

    // Layer 2: Precision 35x35 3D-tilting Qingzhu Dot-Matrix Emblem
    const idleRotY = staticMode ? -0.14 : Math.sin(t * 0.62) * 0.14 - 0.08;
    const idleRotX = staticMode ? 0.05 : Math.cos(t * 0.48) * 0.05 + 0.03;
    const targetRotY = idleRotY + (pointer.targetStrength > 0 && !staticMode ? pointer.nx * 0.30 : 0);
    const targetRotX = idleRotX + (pointer.targetStrength > 0 && !staticMode ? -pointer.ny * 0.20 : 0);

    if (staticMode) {
      rotY = targetRotY;
      rotX = targetRotX;
    } else {
      rotY += (targetRotY - rotY) * 0.08;
      rotX += (targetRotX - rotX) * 0.08;
    }

    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);
    const fov = 540;
    const size = emblemRect.size;
    const scale = size / 224;
    const emblemHoverR = Math.max(90, size * 0.52);
    const emblemHoverSq = emblemHoverR * emblemHoverR;

    for (let i = 0; i < emblemSamples.length; i += 1) {
      const s = emblemSamples[i];
      const bx = (s.nx - 0.5) * size;
      const by = (s.ny - 0.5) * size;
      const bz = s.z * size + (staticMode ? 0 : Math.sin(t * 1.4 + s.phase) * 2.2);

      const rx = bx * cosY - bz * sinY;
      const rz1 = bx * sinY + bz * cosY;
      const ry = by * cosX - rz1 * sinX;
      const rz = by * sinX + rz1 * cosX;

      const persp = fov / (fov - rz);
      const sx = emblemRect.cx + rx * persp;
      const sy = emblemRect.cy + ry * persp;

      let hover = 0;
      let pushX = 0;
      let pushY = 0;
      if (!staticMode && pointer.strength > 0.01) {
        const dx = sx - pointer.x;
        const dy = sy - pointer.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < emblemHoverSq) {
          const dist = Math.sqrt(dSq);
          const k = 1 - dist / emblemHoverR;
          hover = k * k * (3 - 2 * k) * pointer.strength;
          if (dist > 0.5) {
            const push = hover * 4.8 * scale;
            pushX = (dx / dist) * push;
            pushY = (dy / dist) * push;
          }
        }
      }

      const wave = staticMode || ripples.length === 0 ? 0 : sampleRippleBoost(sx, sy, timeMs);
      const energy = Math.min(1, hover + wave);
      if (wave > 0.05) {
        const dx = sx - emblemRect.cx;
        const dy = sy - emblemRect.cy;
        const d = Math.hypot(dx, dy) || 1;
        pushX += (dx / d) * wave * 6.5 * scale;
        pushY += (dy / d) * wave * 6.5 * scale;
      }

      let radius;
      let alpha;
      let rgb;
      if (s.kind === 2) {
        alpha = (palette.isDark ? 0.06 : 0.045) + energy * 0.68;
        radius = (0.58 + energy * 1.5) * scale * persp;
        rgb = energy > 0.02
          ? mixRgb(palette.brightStop, palette.warmStop, Math.min(1, energy * 0.92))
          : `${palette.brightStop[0]}, ${palette.brightStop[1]}, ${palette.brightStop[2]}`;
      } else {
        const baseRgb = sampleGradient(s.tone);
        const hoverRgb = mixRgbTuple(palette.brightStop, palette.warmStop, 0.3 + s.tone * 0.4);
        alpha = Math.min(0.96, (0.58 + s.tone * 0.30) * Math.max(0.7, persp) + energy * 0.32);
        radius = (1.92 + s.tone * 0.34 + energy * 1.0) * scale * persp;
        rgb = energy > 0.02
          ? mixRgb(baseRgb, hoverRgb, Math.min(1, energy * 1.05))
          : `${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]}`;
      }

      ctx.beginPath();
      ctx.arc(sx + pushX, sy + pushY, radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
      ctx.fill();
    }
  };

  const loop = (timeMs) => {
    if (!isVisible || reducedMotion.matches) {
      rafId = 0;
      return;
    }
    drawFrame(timeMs);
    rafId = window.requestAnimationFrame(loop);
  };

  const startLoop = () => {
    if (reducedMotion.matches) {
      drawFrame(0);
      return;
    }
    if (!rafId && isVisible) {
      rafId = window.requestAnimationFrame(loop);
    }
  };

  const img = new Image();
  img.src = './assets/logo-128.webp';
  img.addEventListener('load', () => {
    const grid = 35;
    const off = document.createElement('canvas');
    off.width = grid;
    off.height = grid;
    const octx = off.getContext('2d', { willReadFrequently: true });
    if (!octx) return;
    octx.drawImage(img, 0, 0, grid, grid);
    const { data } = octx.getImageData(0, 0, grid, grid);

    const samples = [];
    for (let row = 0; row < grid; row += 1) {
      for (let col = 0; col < grid; col += 1) {
        const idx = (row * grid + col) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a < 80) continue;

        const nx = (col + 0.5) / grid;
        const ny = (row + 0.5) / grid;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const stalkZ = nx < 0.34 ? -0.07 : (nx < 0.65 ? 0.0 : 0.08);
        const phase = (col * 0.22 + row * 0.25) % (Math.PI * 2);

        if (lum > 200) {
          samples.push({ kind: 2, nx, ny, z: stalkZ + 0.02, tone: 0, phase });
        } else {
          const tone = clamp01(((g - 85) / 100) * 0.5 + (nx * 0.55 + (1 - ny) * 0.45) * 0.5);
          samples.push({ kind: 1, nx, ny, z: stalkZ, tone, phase });
        }
      }
    }

    emblemSamples = samples;
    syncPalette();
    measureLayout();
    startLoop();
  });

  plate.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
    pointer.nx = clamp01(pointer.x / Math.max(1, rect.width)) * 2 - 1;
    pointer.ny = clamp01(pointer.y / Math.max(1, rect.height)) * 2 - 1;
    pointer.targetStrength = 1;
    if (coordsEl) {
      const cx = String(Math.max(0, Math.min(35, Math.round((pointer.x / Math.max(1, rect.width)) * 35)))).padStart(2, '0');
      const cy = String(Math.max(0, Math.min(35, Math.round((pointer.y / Math.max(1, rect.height)) * 35)))).padStart(2, '0');
      coordsEl.textContent = `${cx}, ${cy}`;
    }
  });

  plate.addEventListener('pointerleave', () => {
    pointer.targetStrength = 0;
    pointer.nx = 0;
    pointer.ny = 0;
  });

  plate.addEventListener('click', (event) => {
    if (reducedMotion.matches) return;
    const rect = canvas.getBoundingClientRect();
    ripples.push({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      born: window.performance.now(),
    });
  });

  themeListeners.push(() => {
    syncPalette();
    if (reducedMotion.matches) drawFrame(0);
  });

  const resizeObserver = new ResizeObserver(() => {
    measureLayout();
    if (reducedMotion.matches) drawFrame(0);
  });
  resizeObserver.observe(canvas);
  if (emblemSlot) resizeObserver.observe(emblemSlot);

  const visObserver = new IntersectionObserver(
    ([entry]) => {
      isVisible = entry.isIntersecting;
      if (isVisible) startLoop();
    },
    { threshold: 0.05 },
  );
  visObserver.observe(plate);

  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) drawFrame(0);
    else startLoop();
  });
}

/* ---- 3. Scroll-Choreographed 4-Chapter Real Qingzhu Live Theater ---- */
function initProductTheater() {
  const shell = document.getElementById('product-theater');
  const cursor = document.getElementById('virtual-cursor');
  const cursorTip = document.getElementById('virtual-cursor-tip');
  const cursorRipple = document.getElementById('virtual-cursor-ripple');
  const autoToggleBtn = document.getElementById('theater-auto-toggle');
  const autoToggleLabel = autoToggleBtn?.querySelector('.dock-toggle-label');
  const modeHint = document.getElementById('theater-mode-hint');
  const actCounterEl = document.getElementById('stage-act-counter');
  const themeBtn = document.getElementById('theater-theme-btn');

  if (!shell || !cursor || !autoToggleBtn || !autoToggleLabel) return;

  const navBtns = [...shell.querySelectorAll('.qz-nav-item')];
  const navDailyBtn = document.getElementById('theater-nav-daily');
  const navFocusBtn = document.getElementById('theater-nav-focus');
  const navAiBtn = document.getElementById('theater-nav-ai');
  const sceneViews = [...shell.querySelectorAll('.theater-scene')];
  const storySteps = [...document.querySelectorAll('[data-story-step]')];
  const stepBtns = [...document.querySelectorAll('.story-step-btn')];

  const goalBtns = [...shell.querySelectorAll('.qz-goal-row')];
  const goalStat = document.getElementById('theater-goal-stat');
  const habitFocusBtn = document.getElementById('theater-habit-focus-btn');
  const waterAmountEl = document.getElementById('theater-water-amount');
  const waterPctEl = document.getElementById('theater-water-pct');
  const waterBarEl = document.getElementById('theater-water-bar');
  const waterCupsWrap = document.getElementById('theater-water-cups');
  const waterAdd200Btn = document.getElementById('theater-water-btn');
  const waterAdd350Btn = document.getElementById('theater-water-350');
  const waterUndoBtn = document.getElementById('theater-water-undo');

  const focusStartBtn = document.getElementById('theater-focus-start');
  const focusBtnText = document.getElementById('theater-focus-btn-text');
  const focusGuardBtn = document.getElementById('theater-focus-guard');
  const focusLockBtns = [...shell.querySelectorAll('.qz-lock-btn')];
  const focusModeBtns = [...shell.querySelectorAll('.qz-seg-item')];
  const focusTaskBtns = [...shell.querySelectorAll('.qz-focus-task-row')];
  const focusTargetLabel = document.getElementById('theater-focus-target-label');
  const timerReadout = document.getElementById('theater-timer-readout');
  const timerState = document.getElementById('theater-timer-state');
  const focusArc = document.getElementById('theater-focus-progress');

  const aiEmpty = document.getElementById('theater-ai-empty');
  const aiUserMsg = document.getElementById('theater-ai-user-msg');
  const aiThinking = document.getElementById('theater-ai-thinking');
  const aiStatusText = document.getElementById('theater-ai-status-text');
  const aiCard = document.getElementById('theater-ai-card');
  const aiTitle = document.getElementById('theater-ai-title');
  const aiBadge = document.getElementById('theater-ai-badge');
  const aiRow1Title = document.getElementById('theater-ai-row1-title');
  const aiRow1Sub = document.getElementById('theater-ai-row1-sub');
  const aiRow2Wrap = document.getElementById('theater-ai-row2-wrap');
  const aiChecks = [...shell.querySelectorAll('.qz-approval-check')];
  const aiConfirmBtn = document.getElementById('theater-ai-confirm');
  const aiConfirmText = document.getElementById('theater-ai-confirm-text');
  const aiInspectBtn = document.getElementById('theater-ai-inspect');
  const aiUndoBtn = document.getElementById('theater-ai-undo');
  const aiForm = document.getElementById('theater-ai-form');
  const aiInput = document.getElementById('theater-ai-input');
  const aiSendBtn = document.getElementById('theater-ai-send');

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let waterHistory = [1200];
  let focusRunning = false;
  let focusMode = 'pomodoro';
  let focusTaskIdx = 0;
  let focusSeconds = 25 * 60;
  let focusTickId = 0;

  let aiCustomPrompt = null;
  let aiConfirmedState = false;
  let aiFlowToken = 0;

  let autoPlaying = !reducedMotion.matches;
  let manualLocked = false;
  let currentAct = 0;
  let runToken = 0;
  let hoveredEl = null;

  const setScene = (name) => {
    shell.dataset.activeScene = name;
    for (const btn of navBtns) {
      btn.setAttribute('aria-pressed', String(btn.dataset.theaterNav === name));
    }
    for (const view of sceneViews) {
      view.hidden = view.dataset.sceneView !== name;
    }
  };

  const setTheme = (mode) => {
    shell.dataset.stageTheme = mode;
  };

  const syncGoalsStat = () => {
    const done = goalBtns.filter((b) => b.dataset.checked === 'true').length;
    if (goalStat) goalStat.textContent = `${done}/${goalBtns.length}`;
  };

  const syncWaterUi = () => {
    const ml = waterHistory[waterHistory.length - 1] ?? 1200;
    const pct = Math.min(100, Math.round((ml / 2000) * 100));
    if (waterAmountEl) waterAmountEl.textContent = String(ml);
    if (waterPctEl) waterPctEl.textContent = `${pct}%`;
    if (waterBarEl) waterBarEl.style.setProperty('--water-ratio', String(Math.min(1, ml / 2000)));
    if (waterCupsWrap) {
      const filled = Math.min(5, Math.round((ml / 2000) * 5));
      [...waterCupsWrap.querySelectorAll('.qz-glass')].forEach((img, i) => {
        img.classList.toggle('is-filled', i < filled);
      });
    }
  };

  const setLockMode = (mode) => {
    for (const btn of focusLockBtns) {
      btn.setAttribute('aria-pressed', String(btn.dataset.lockMode === mode));
    }
  };

  const syncFocusUi = () => {
    const t = getDict();
    const taskKeys = ['goal1', 'goal2', 'goal4'];
    const taskName = t[taskKeys[focusTaskIdx]] || t.goal1;
    const modeLabel = focusMode === 'stopwatch'
      ? t.focusModeStopwatch
      : (focusMode === 'countdown' ? t.focusModeCountdown : t.focusModePomodoro);
    const mins = String(Math.floor(focusSeconds / 60)).padStart(2, '0');
    const secs = String(focusSeconds % 60).padStart(2, '0');
    if (focusTargetLabel) focusTargetLabel.textContent = `${modeLabel} · ${taskName}`;
    if (timerReadout) timerReadout.textContent = `${mins}:${secs}`;
    if (focusBtnText) focusBtnText.textContent = focusRunning ? t.focusBtnPause : t.focusBtnStart;
    if (timerState) timerState.textContent = `${modeLabel} · ${focusRunning ? t.focusRunning : t.focusReady}`;
    if (focusArc) {
      const ratio = focusMode === 'stopwatch'
        ? Math.min(0.95, focusSeconds / 300)
        : (focusRunning ? Math.max(0.08, ((25 * 60 - focusSeconds) / (25 * 60)) * 12) : 0);
      const offset = Math.round(515 * (1 - Math.min(0.95, ratio)));
      focusArc.style.setProperty('--focus-dash', String(offset));
    }
  };

  const stopFocusTick = () => {
    if (focusTickId) {
      window.clearInterval(focusTickId);
      focusTickId = 0;
    }
    focusRunning = false;
    syncFocusUi();
  };

  const startFocusTick = () => {
    if (focusTickId) window.clearInterval(focusTickId);
    focusRunning = true;
    syncFocusUi();
    focusTickId = window.setInterval(() => {
      focusSeconds = focusMode === 'stopwatch' ? focusSeconds + 1 : Math.max(0, focusSeconds - 1);
      syncFocusUi();
    }, 1000);
  };

  const getActiveAiChecks = () => aiChecks.filter((c) => !c.closest('[hidden]'));

  const syncAiSelection = () => {
    const t = getDict();
    const activeChecks = getActiveAiChecks();
    const selected = activeChecks.filter((c) => c.checked).length;
    const total = activeChecks.length;
    const countStr = `${selected}/${total}`;
    if (!aiConfirmedState) {
      if (aiBadge) aiBadge.textContent = `${t.aiCardSelectedPrefix} ${countStr}${t.aiCardSelectedSuffix ? ` ${t.aiCardSelectedSuffix}` : ''}`;
      if (aiConfirmText) aiConfirmText.textContent = `${t.aiBtnConfirmPrefix} ${countStr}${t.aiBtnConfirmSuffix}`;
      if (aiConfirmBtn) aiConfirmBtn.disabled = selected === 0;
    }
  };

  const setAiConfirmed = (confirmed) => {
    const t = getDict();
    aiConfirmedState = confirmed;
    if (!aiCard || !aiTitle || !aiBadge || !aiConfirmBtn || !aiUndoBtn) return;
    const activeChecks = getActiveAiChecks();
    const selected = activeChecks.filter((c) => c.checked).length;
    aiCard.dataset.status = confirmed ? 'confirmed' : 'pending';
    aiTitle.textContent = confirmed ? `${t.aiCardDonePrefix} ${selected} ${t.aiCardDoneSuffix}` : t.aiCardPendingTitle;
    aiBadge.textContent = confirmed ? t.aiCardBadgeDone : `${t.aiCardSelectedPrefix} ${selected}/${activeChecks.length}${t.aiCardSelectedSuffix ? ` ${t.aiCardSelectedSuffix}` : ''}`;
    aiConfirmBtn.hidden = confirmed;
    if (aiInspectBtn) aiInspectBtn.hidden = confirmed;
    aiUndoBtn.hidden = !confirmed;
    for (const c of aiChecks) c.disabled = confirmed;
    if (!confirmed) syncAiSelection();
  };

  const resetAiConversation = () => {
    aiFlowToken += 1;
    aiCustomPrompt = null;
    aiConfirmedState = false;
    if (aiInput instanceof HTMLInputElement) aiInput.value = '';
    if (aiForm) aiForm.classList.remove('is-virtual-focus');
    if (aiEmpty) aiEmpty.hidden = false;
    if (aiUserMsg) {
      aiUserMsg.hidden = true;
      aiUserMsg.textContent = '';
    }
    if (aiThinking) aiThinking.hidden = true;
    if (aiCard) aiCard.hidden = true;
    if (aiRow2Wrap) aiRow2Wrap.hidden = false;
    const t = getDict();
    if (aiRow1Title) aiRow1Title.textContent = t.aiRow1Title;
    if (aiRow1Sub) aiRow1Sub.textContent = t.aiRow1Sub;
    for (const c of aiChecks) {
      c.checked = true;
      c.disabled = false;
    }
    setAiConfirmed(false);
  };

  const runLiveAiSubmission = async (promptText, isCustom, tokenCheckFn) => {
    const flow = ++aiFlowToken;
    const t = getDict();
    aiCustomPrompt = isCustom ? promptText : null;
    if (aiInput instanceof HTMLInputElement) aiInput.value = '';
    if (aiForm) aiForm.classList.remove('is-virtual-focus');
    if (aiEmpty) aiEmpty.hidden = true;
    if (aiCard) aiCard.hidden = true;

    if (aiUserMsg) {
      aiUserMsg.textContent = promptText;
      aiUserMsg.hidden = false;
    }

    if (aiThinking && aiStatusText) {
      aiThinking.hidden = false;
      const steps = [t.aiStep1, t.aiStep2, t.aiStep3];
      for (let i = 0; i < steps.length; i += 1) {
        aiStatusText.textContent = steps[i];
        await new Promise((r) => window.setTimeout(r, reducedMotion.matches ? 80 : 520));
        if (flow !== aiFlowToken || (tokenCheckFn && !tokenCheckFn())) return false;
      }
      aiThinking.hidden = true;
    }

    if (isCustom) {
      if (aiRow1Title) aiRow1Title.textContent = `${t.aiRowCustomTitlePrefix}${promptText}`;
      if (aiRow1Sub) aiRow1Sub.textContent = t.aiRowCustomSub;
      if (aiRow2Wrap) aiRow2Wrap.hidden = true;
    } else {
      if (aiRow1Title) aiRow1Title.textContent = t.aiRow1Title;
      if (aiRow1Sub) aiRow1Sub.textContent = t.aiRow1Sub;
      if (aiRow2Wrap) aiRow2Wrap.hidden = false;
    }

    for (const c of aiChecks) {
      c.checked = true;
      c.disabled = false;
    }
    setAiConfirmed(false);
    if (aiCard) aiCard.hidden = false;
    return true;
  };

  const syncStepHighlight = (idx) => {
    currentAct = idx;
    if (actCounterEl) actCounterEl.textContent = `${String(idx + 1).padStart(2, '0')} / 04`;
    storySteps.forEach((step, i) => {
      step.dataset.active = String(i === idx);
    });
    stepBtns.forEach((btn, i) => {
      if (i === idx) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });
  };

  const clearHover = () => {
    if (hoveredEl) {
      hoveredEl.classList.remove('is-virtual-hover');
      hoveredEl = null;
    }
  };

  const syncAutoButton = () => {
    const t = getDict();
    autoToggleBtn.dataset.state = autoPlaying ? 'playing' : 'paused';
    autoToggleLabel.textContent = autoPlaying ? t.dockPause : t.dockResume;
    if (modeHint) {
      modeHint.textContent = autoPlaying ? t.theaterStageStatusAuto : t.theaterStageStatusManual;
    }
    if (!autoPlaying) {
      cursor.classList.remove('is-visible', 'is-pressing');
      clearHover();
    }
  };

  const pauseForManualControl = () => {
    manualLocked = true;
    if (!autoPlaying) return;
    autoPlaying = false;
    runToken += 1;
    syncAutoButton();
  };

  const wait = (ms, token) =>
    new Promise((resolve) => {
      window.setTimeout(() => resolve(token === runToken && autoPlaying), ms);
    });

  const moveCursorTo = async (targetEl, tipText, token) => {
    if (!targetEl || token !== runToken || !autoPlaying) return false;
    const shellRect = shell.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();
    const x = Math.round(targetRect.left - shellRect.left + targetRect.width * 0.52);
    const y = Math.round(targetRect.top - shellRect.top + targetRect.height * 0.52);
    if (cursorTip) cursorTip.textContent = tipText;
    cursor.classList.toggle('is-tip-left', x > shellRect.width - 156);
    cursor.style.setProperty('--cx', `${x}px`);
    cursor.style.setProperty('--cy', `${y}px`);
    cursor.classList.add('is-visible');
    clearHover();
    const ok = await wait(620, token);
    if (!ok) return false;
    targetEl.classList.add('is-virtual-hover');
    hoveredEl = targetEl;
    return wait(190, token);
  };

  const virtualClick = async (targetEl, actionFn, token) => {
    if (token !== runToken || !autoPlaying) return false;
    cursor.classList.add('is-pressing');
    if (cursorRipple) {
      cursorRipple.classList.remove('is-popping');
      void cursorRipple.offsetWidth;
      cursorRipple.classList.add('is-popping');
    }
    if (actionFn) actionFn();
    const ok = await wait(160, token);
    cursor.classList.remove('is-pressing');
    clearHover();
    return ok;
  };

  const typeIntoAiInput = async (fullText, token) => {
    if (!(aiInput instanceof HTMLInputElement)) return false;
    if (aiForm) aiForm.classList.add('is-virtual-focus');
    aiInput.value = '';
    const chars = [...fullText];
    const stepMs = chars.length > 35 ? 24 : 42;
    for (let i = 0; i < chars.length; i += 1) {
      if (token !== runToken || !autoPlaying) return false;
      aiInput.value += chars[i];
      if (!(await wait(stepMs, token))) return false;
    }
    return wait(200, token);
  };

  const runActOnce = async (actIndex, token) => {
    const t = getDict();
    syncStepHighlight(actIndex);

    if (actIndex === 0) {
      setTheme(document.documentElement.dataset.colorMode === 'dark' ? 'dark' : 'light');
      if (shell.dataset.activeScene !== 'daily') {
        if (!(await moveCursorTo(navDailyBtn, t.tipOpenDaily, token))) return false;
        if (!(await virtualClick(navDailyBtn, () => setScene('daily'), token))) return false;
      } else {
        setScene('daily');
      }
      if (goalBtns[0]) goalBtns[0].dataset.checked = 'false';
      syncGoalsStat();
      waterHistory = [1200];
      syncWaterUi();
      if (!(await wait(360, token))) return false;
      if (!(await moveCursorTo(goalBtns[0], t.tipCheckGoal, token))) return false;
      if (!(await virtualClick(goalBtns[0], () => {
        if (goalBtns[0]) goalBtns[0].dataset.checked = 'true';
        syncGoalsStat();
      }, token))) return false;
      if (!(await wait(440, token))) return false;
      if (!(await moveCursorTo(waterAdd200Btn, t.tipAddWater, token))) return false;
      if (!(await virtualClick(waterAdd200Btn, () => {
        const prev = waterHistory[waterHistory.length - 1] ?? 1200;
        waterHistory.push(Math.min(2000, prev + 200));
        syncWaterUi();
      }, token))) return false;
      return true;
    }

    if (actIndex === 1) {
      stopFocusTick();
      focusMode = 'pomodoro';
      focusSeconds = 25 * 60;
      setLockMode('none');
      syncFocusUi();
      if (shell.dataset.activeScene !== 'focus') {
        if (!(await moveCursorTo(navFocusBtn, t.tipOpenFocus, token))) return false;
        if (!(await virtualClick(navFocusBtn, () => setScene('focus'), token))) return false;
      } else {
        setScene('focus');
      }
      if (!(await wait(340, token))) return false;
      if (!(await moveCursorTo(focusStartBtn, t.tipStartFocus, token))) return false;
      if (!(await virtualClick(focusStartBtn, () => startFocusTick(), token))) return false;
      if (!(await wait(420, token))) return false;
      if (!(await moveCursorTo(focusGuardBtn, t.tipWorkGuard, token))) return false;
      if (!(await virtualClick(focusGuardBtn, () => setLockMode('work'), token))) return false;
      return true;
    }

    if (actIndex === 2) {
      stopFocusTick();
      resetAiConversation();
      if (shell.dataset.activeScene !== 'ai') {
        if (!(await moveCursorTo(navAiBtn, t.tipOpenAi, token))) return false;
        if (!(await virtualClick(navAiBtn, () => setScene('ai'), token))) return false;
      } else {
        setScene('ai');
      }
      if (!(await wait(340, token))) return false;
      if (!(await moveCursorTo(aiInput, t.tipTypePrompt, token))) return false;
      if (!(await virtualClick(aiInput, null, token))) return false;
      if (!(await typeIntoAiInput(getDict().aiDemoPrompt, token))) return false;
      if (!(await moveCursorTo(aiSendBtn, getDict().tipSendMsg, token))) return false;
      let submitted = false;
      if (!(await virtualClick(aiSendBtn, () => { submitted = true; }, token))) return false;
      if (submitted) {
        const ok = await runLiveAiSubmission(
          getDict().aiDemoPrompt,
          false,
          () => token === runToken && autoPlaying,
        );
        if (!ok) return false;
      }
      if (!(await wait(340, token))) return false;
      if (!(await moveCursorTo(aiConfirmBtn, getDict().tipConfirmWrite, token))) return false;
      if (!(await virtualClick(aiConfirmBtn, () => setAiConfirmed(true), token))) return false;
      return true;
    }

    if (actIndex === 3) {
      setTheme('light');
      if (shell.dataset.activeScene !== 'daily') {
        if (!(await moveCursorTo(navDailyBtn, t.tipOpenDaily, token))) return false;
        if (!(await virtualClick(navDailyBtn, () => setScene('daily'), token))) return false;
      } else {
        setScene('daily');
      }
      if (!(await wait(340, token))) return false;
      if (!(await moveCursorTo(themeBtn, t.tipDarkMode, token))) return false;
      if (!(await virtualClick(themeBtn, () => setTheme('dark'), token))) return false;
      return true;
    }

    return false;
  };

  const triggerAct = async (actIndex) => {
    runToken += 1;
    const token = runToken;
    autoPlaying = !reducedMotion.matches;
    syncAutoButton();
    if (reducedMotion.matches) {
      syncStepHighlight(actIndex);
      if (actIndex === 0) { setTheme('light'); setScene('daily'); }
      else if (actIndex === 1) { setTheme('light'); setScene('focus'); }
      else if (actIndex === 2) {
        setTheme('light');
        setScene('ai');
        void runLiveAiSubmission(getDict().aiDemoPrompt, false, null);
      } else {
        setScene('daily');
        setTheme('dark');
      }
      return;
    }
    await runActOnce(actIndex, token);
  };

  // Scroll-driven Scrollytelling Observer: scrolling into each chapter triggers that act in the pinned desktop window!
  const stepObserver = new IntersectionObserver(
    (entries) => {
      if (manualLocked) return;
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
      if (visible.length === 0) return;
      const idx = Number(visible[0].target.getAttribute('data-story-step') ?? 0);
      if (idx !== currentAct || !autoPlaying) {
        void triggerAct(idx);
      }
    },
    { rootMargin: '-28% 0px -46% 0px', threshold: [0.15, 0.5] },
  );
  for (const step of storySteps) stepObserver.observe(step);

  // Interactive controls inside real desktop window
  for (const btn of navBtns) {
    btn.addEventListener('click', () => {
      pauseForManualControl();
      const target = btn.dataset.theaterNav || 'daily';
      setScene(target);
      const actMap = { daily: 0, focus: 1, ai: 2 };
      syncStepHighlight(actMap[target] ?? 0);
    });
  }

  themeBtn?.addEventListener('click', () => {
    pauseForManualControl();
    setTheme(shell.dataset.stageTheme === 'dark' ? 'light' : 'dark');
  });

  for (const btn of goalBtns) {
    btn.addEventListener('click', () => {
      pauseForManualControl();
      btn.dataset.checked = btn.dataset.checked === 'true' ? 'false' : 'true';
      syncGoalsStat();
    });
  }

  habitFocusBtn?.addEventListener('click', () => {
    pauseForManualControl();
    setScene('focus');
    syncStepHighlight(1);
    startFocusTick();
  });

  waterAdd200Btn?.addEventListener('click', () => {
    pauseForManualControl();
    const prev = waterHistory[waterHistory.length - 1] ?? 1200;
    waterHistory.push(Math.min(2000, prev + 200));
    syncWaterUi();
  });

  waterAdd350Btn?.addEventListener('click', () => {
    pauseForManualControl();
    const prev = waterHistory[waterHistory.length - 1] ?? 1200;
    waterHistory.push(Math.min(2000, prev + 350));
    syncWaterUi();
  });

  waterUndoBtn?.addEventListener('click', () => {
    pauseForManualControl();
    if (waterHistory.length > 1) waterHistory.pop();
    syncWaterUi();
  });

  for (const btn of focusModeBtns) {
    btn.addEventListener('click', () => {
      pauseForManualControl();
      stopFocusTick();
      focusMode = btn.dataset.timerMode || 'pomodoro';
      for (const b of focusModeBtns) b.setAttribute('aria-pressed', String(b === btn));
      focusSeconds = focusMode === 'stopwatch' ? 0 : (focusMode === 'countdown' ? 45 * 60 : 25 * 60);
      syncFocusUi();
    });
  }

  for (const btn of focusTaskBtns) {
    btn.addEventListener('click', () => {
      pauseForManualControl();
      focusTaskIdx = Number(btn.dataset.focusTaskIdx ?? 0);
      for (const b of focusTaskBtns) b.classList.toggle('is-selected', b === btn);
      syncFocusUi();
    });
  }

  focusStartBtn?.addEventListener('click', () => {
    pauseForManualControl();
    if (focusRunning) stopFocusTick();
    else startFocusTick();
  });

  for (const btn of focusLockBtns) {
    btn.addEventListener('click', () => {
      pauseForManualControl();
      setLockMode(btn.dataset.lockMode || 'none');
    });
  }

  aiInput?.addEventListener('focus', () => {
    pauseForManualControl();
  });

  aiForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    pauseForManualControl();
    if (!(aiInput instanceof HTMLInputElement)) return;
    const text = aiInput.value.trim() || getDict().aiDemoPrompt;
    const isCustom = Boolean(aiInput.value.trim()) && text !== getDict().aiDemoPrompt;
    void runLiveAiSubmission(text, isCustom, null);
  });

  for (const c of aiChecks) {
    c.addEventListener('change', () => {
      pauseForManualControl();
      syncAiSelection();
    });
  }

  aiConfirmBtn?.addEventListener('click', () => {
    pauseForManualControl();
    setAiConfirmed(true);
  });

  aiUndoBtn?.addEventListener('click', () => {
    pauseForManualControl();
    setAiConfirmed(false);
  });

  autoToggleBtn.addEventListener('click', () => {
    if (autoPlaying) {
      pauseForManualControl();
    } else {
      manualLocked = false;
      void triggerAct(currentAct);
    }
  });

  for (const btn of stepBtns) {
    btn.addEventListener('click', () => {
      manualLocked = false;
      const idx = Number(btn.dataset.actIndex ?? 0);
      void triggerAct(idx);
    });
  }

  langListeners.push((_lang, t) => {
    syncAutoButton();
    syncFocusUi();
    if (!aiCustomPrompt && aiUserMsg && !aiUserMsg.hidden) {
      aiUserMsg.textContent = t.aiDemoPrompt;
      if (aiRow1Title) aiRow1Title.textContent = t.aiRow1Title;
      if (aiRow1Sub) aiRow1Sub.textContent = t.aiRow1Sub;
    }
    setAiConfirmed(aiConfirmedState);
  });

  // Initial clean light state
  goalBtns.forEach((b, i) => { b.dataset.checked = i === 3 ? 'true' : 'false'; });
  syncGoalsStat();
  syncWaterUi();
  syncFocusUi();
  resetAiConversation();
  syncStepHighlight(0);
  syncAutoButton();
}

/* ---- 4. Tactile 1:1 Physics-Driven 3-Peek 6-Screen Real-Window Deck ---- */
function initScreenDeck() {
  const deck = document.getElementById('screen-deck');
  const viewport = document.getElementById('deck-viewport');
  const counterEl = document.getElementById('deck-counter');
  const captionEl = document.getElementById('deck-caption');
  const prevBtn = document.getElementById('deck-prev-btn');
  const nextBtn = document.getElementById('deck-next-btn');
  if (!deck || !viewport) return;

  const cards = [...deck.querySelectorAll('.deck-card')];
  const tabs = [...deck.querySelectorAll('.deck-index-item')];
  const captionKeys = ['capDaily', 'capFocus', 'capTasks', 'capCalendar', 'capHealth', 'capProjects'];
  const total = cards.length;
  if (total === 0) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wrapIndex = (n) => ((n % total) + total) % total;
  const shortestDelta = (from, to) => {
    let d = wrapIndex(to - from);
    if (d > total / 2) d -= total;
    return d;
  };

  let pos = 0;
  let velocity = 0;
  let targetPos = 0;
  let active = 0;
  let springRaf = 0;
  let springLastTime = 0;
  let springStiffness = 260;
  let springDamping = 32;
  let cardWidth = 820;
  let slotStep = 400;
  let isNarrow = false;

  const measureGeometry = () => {
    const first = cards[0];
    const vpWidth = viewport.clientWidth || 1000;
    cardWidth = first ? first.offsetWidth || vpWidth * 0.78 : vpWidth * 0.78;
    isNarrow = window.innerWidth <= 760;
    slotStep = Math.max(160, cardWidth * (isNarrow ? 0.88 : 0.47));
  };

  const syncChrome = (idx, force = false) => {
    const wrapped = wrapIndex(idx);
    if (!force && wrapped === active) return;
    active = wrapped;
    const t = getDict();

    tabs.forEach((tab, i) => {
      const sel = i === active;
      tab.setAttribute('aria-selected', String(sel));
      tab.tabIndex = sel ? 0 : -1;
    });

    if (counterEl) {
      counterEl.textContent = `${String(active + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    }
    if (captionEl) {
      captionEl.textContent = t[captionKeys[active]] || '';
    }
  };

  const renderAt = (currentPos) => {
    const nearestIdx = wrapIndex(Math.round(currentPos));
    const prevIdx = wrapIndex(nearestIdx - 1);
    const nextIdx = wrapIndex(nearestIdx + 1);
    const sideOpacity = isNarrow ? 0.28 : 0.72;

    cards.forEach((card, i) => {
      let d = ((i - currentPos) % total + total) % total;
      if (d > total / 2) d -= total;
      const absD = Math.abs(d);

      const txPx = d * slotStep;

      let scale;
      if (absD <= 1) {
        scale = 1 - absD * 0.14;
      } else {
        scale = Math.max(0.74, 0.86 - (absD - 1) * 0.10);
      }

      const rotDeg = isNarrow ? d * 0.6 : d * 1.45;

      let opacity;
      if (absD <= 1) {
        opacity = 1 - absD * (1 - sideOpacity);
      } else {
        opacity = Math.max(0, sideOpacity * (1 - (absD - 1) / 0.82));
      }

      const z = Math.max(1, Math.round((3.2 - absD) * 10));
      card.style.transform = `translate3d(calc(-50% + ${txPx.toFixed(2)}px), -50%, 0) scale(${scale.toFixed(4)}) rotate(${rotDeg.toFixed(3)}deg)`;
      card.style.opacity = opacity.toFixed(3);
      card.style.zIndex = String(z);

      let rolePos = 'far-right';
      if (i === nearestIdx) rolePos = 'active';
      else if (i === prevIdx) rolePos = 'prev';
      else if (i === nextIdx) rolePos = 'next';
      else if (d < 0) rolePos = 'far-left';
      card.dataset.pos = rolePos;
      card.tabIndex = i === nearestIdx || i === prevIdx || i === nextIdx ? 0 : -1;
    });

    syncChrome(nearestIdx);
  };

  const stopSpring = () => {
    if (springRaf) {
      window.cancelAnimationFrame(springRaf);
      springRaf = 0;
    }
  };

  const animateTo = (nextTarget, initialVelocity = 0, mode = 'click') => {
    stopSpring();
    targetPos = nextTarget;
    velocity = initialVelocity;

    if (reducedMotion.matches) {
      pos = wrapIndex(Math.round(targetPos));
      velocity = 0;
      targetPos = pos;
      renderAt(pos);
      return;
    }

    if (mode === 'drag') {
      springStiffness = 260;
      springDamping = 25;
    } else if (mode === 'snapback') {
      springStiffness = 380;
      springDamping = 34;
    } else {
      springStiffness = 250;
      springDamping = 32;
    }

    springLastTime = performance.now();
    const tick = (now) => {
      const frameDt = Math.min(0.05, Math.max(0.001, (now - springLastTime) / 1000));
      springLastTime = now;

      const subStep = 1 / 240;
      const steps = Math.max(1, Math.ceil(frameDt / subStep));
      const dt = frameDt / steps;

      for (let s = 0; s < steps; s += 1) {
        const force = (targetPos - pos) * springStiffness - velocity * springDamping;
        velocity += force * dt;
        pos += velocity * dt;
      }

      if (Math.abs(targetPos - pos) < 0.0008 && Math.abs(velocity) < 0.008) {
        pos = wrapIndex(Math.round(targetPos));
        targetPos = pos;
        velocity = 0;
        springRaf = 0;
        renderAt(pos);
        return;
      }

      renderAt(pos);
      springRaf = window.requestAnimationFrame(tick);
    };

    springRaf = window.requestAnimationFrame(tick);
  };

  const goToIndex = (idx) => {
    const base = Math.round(pos);
    const delta = shortestDelta(wrapIndex(base), wrapIndex(idx));
    animateTo(base + delta, 0, 'click');
  };

  const stepBy = (dir) => {
    const base = springRaf ? Math.round(targetPos) : Math.round(pos);
    animateTo(base + dir, 0, 'click');
  };

  // Drag state: true 1:1 pointer tracking + velocity-seeded spring + mid-flight interruptibility
  let activePointerId = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartPos = 0;
  let wasInFlight = false;
  let isDragging = false;
  let axisLocked = null;
  let suppressClickUntil = 0;
  const moveSamples = [];

  const recordSample = (x, t) => {
    moveSamples.push({ x, t });
    const cutoff = t - 95;
    while (moveSamples.length > 2 && moveSamples[0].t < cutoff) {
      moveSamples.shift();
    }
  };

  const computeReleaseVelocityPx = (now) => {
    if (moveSamples.length < 2) return 0;
    const last = moveSamples[moveSamples.length - 1];
    if (now - last.t > 120) return 0;
    const first = moveSamples[0];
    const dt = (last.t - first.t) / 1000;
    if (dt < 0.006) return 0;
    return (last.x - first.x) / dt;
  };

  viewport.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    wasInFlight = Boolean(springRaf);
    stopSpring();
    measureGeometry();
    activePointerId = e.pointerId;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartPos = pos;
    isDragging = false;
    axisLocked = null;
    moveSamples.length = 0;
    recordSample(e.clientX, e.timeStamp || performance.now());
  });

  viewport.addEventListener('pointermove', (e) => {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;

    if (!axisLocked) {
      if (Math.hypot(dx, dy) < 6) return;
      if (Math.abs(dx) >= Math.abs(dy) * 0.9) {
        axisLocked = 'x';
        isDragging = true;
        viewport.dataset.dragging = 'true';
        try {
          viewport.setPointerCapture(e.pointerId);
        } catch {
          // ignore if pointer already released
        }
      } else {
        axisLocked = 'y';
        activePointerId = null;
        if (wasInFlight) animateTo(Math.round(pos), 0, 'snapback');
        return;
      }
    }

    if (!isDragging) return;
    e.preventDefault();
    recordSample(e.clientX, e.timeStamp || performance.now());
    pos = dragStartPos - dx / slotStep;
    renderAt(pos);
  });

  const finishDrag = (e, cancelled) => {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    const wasDragging = isDragging;
    const pointerId = activePointerId;
    activePointerId = null;
    isDragging = false;
    axisLocked = null;
    delete viewport.dataset.dragging;

    if (wasDragging) {
      try {
        if (viewport.hasPointerCapture(pointerId)) {
          viewport.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }
      suppressClickUntil = performance.now() + 220;

      const now = e.timeStamp || performance.now();
      const vxPx = cancelled ? 0 : computeReleaseVelocityPx(now);
      const vPos = -vxPx / slotStep;
      const movedCards = pos - dragStartPos;

      let nextTarget;
      let mode = 'drag';
      if (cancelled) {
        nextTarget = Math.round(pos);
        mode = 'snapback';
      } else if (Math.abs(vxPx) > 340) {
        const flickSteps = Math.abs(vxPx) > 1550 ? 2 : 1;
        const dir = Math.sign(-vxPx);
        const base = dir > 0 ? Math.floor(pos) : Math.ceil(pos);
        nextTarget = base + dir * flickSteps;
      } else if (Math.abs(movedCards) >= 0.22) {
        nextTarget = Math.round(dragStartPos) + Math.sign(movedCards) * Math.max(1, Math.round(Math.abs(movedCards)));
      } else {
        nextTarget = Math.round(dragStartPos);
        mode = 'snapback';
      }

      animateTo(nextTarget, vPos, mode);
    } else if (wasInFlight) {
      animateTo(Math.round(pos), 0, 'snapback');
    }
  };

  viewport.addEventListener('pointerup', (e) => finishDrag(e, false));
  viewport.addEventListener('pointercancel', (e) => finishDrag(e, true));

  // Horizontal touchpad / trackpad two-finger swipe support (leaves vertical page scroll untouched)
  let wheelSnapTimer = 0;
  let wheelBasePos = null;
  viewport.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.25 || Math.abs(e.deltaX) < 3) return;
      e.preventDefault();
      stopSpring();
      measureGeometry();
      if (wheelBasePos === null) wheelBasePos = Math.round(pos);
      pos += e.deltaX / (slotStep * 1.15);
      renderAt(pos);

      window.clearTimeout(wheelSnapTimer);
      wheelSnapTimer = window.setTimeout(() => {
        const delta = pos - (wheelBasePos ?? Math.round(pos));
        let dest = Math.round(pos);
        if (Math.abs(delta) >= 0.18 && dest === wheelBasePos) {
          dest = wheelBasePos + Math.sign(delta);
        }
        wheelBasePos = null;
        animateTo(dest, 0, 'drag');
      }, 95);
    },
    { passive: false },
  );

  for (const card of cards) {
    card.addEventListener('click', (e) => {
      if (performance.now() < suppressClickUntil) {
        e.preventDefault();
        return;
      }
      const idx = Number(card.dataset.deckIdx ?? 0);
      if (idx !== active) goToIndex(idx);
    });
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      goToIndex(Number(tab.dataset.deckTab ?? 0));
    });
  }

  prevBtn?.addEventListener('click', () => stepBy(-1));
  nextBtn?.addEventListener('click', () => stepBy(1));

  deck.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepBy(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepBy(-1);
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      measureGeometry();
      renderAt(pos);
    });
    ro.observe(viewport);
  }

  langListeners.push(() => syncChrome(active, true));
  measureGeometry();
  syncChrome(0, true);
  renderAt(0);
}

/* ---- 5. Scroll Progress Bar + Left Book Spine Live Depth + Auto-Hide Header + Active Nav ---- */
function initScrollChrome() {
  const root = document.documentElement;
  const bar = document.getElementById('scroll-progress-bar');
  const spineDepth = document.getElementById('spine-progress');
  const headerWrap = document.querySelector('.site-header-wrap');

  let lastScrollY = window.scrollY;
  let downAccum = 0;
  let upAccum = 0;
  let headerHidden = false;

  const setHeaderHidden = (hidden) => {
    if (headerHidden === hidden) return;
    headerHidden = hidden;
    root.dataset.headerHidden = hidden ? 'true' : 'false';
  };
  root.dataset.headerHidden = 'false';

  const updateScroll = () => {
    const y = Math.max(0, window.scrollY);
    const maxScroll = Math.max(1, root.scrollHeight - window.innerHeight);
    const ratio = Math.max(0, Math.min(1, y / maxScroll));
    if (bar) bar.style.setProperty('--scroll-progress', ratio.toFixed(4));
    if (spineDepth) spineDepth.textContent = `${String(Math.round(ratio * 100)).padStart(2, '0')}%`;

    const dy = y - lastScrollY;
    lastScrollY = y;

    if (y <= 72) {
      downAccum = 0;
      upAccum = 0;
      setHeaderHidden(false);
    } else if (dy > 0) {
      upAccum = 0;
      downAccum += dy;
      if (downAccum >= 14) {
        setHeaderHidden(true);
      }
    } else if (dy < 0) {
      downAccum = 0;
      upAccum += -dy;
      if (upAccum >= 10) {
        setHeaderHidden(false);
      }
    }
  };

  // Reveal header gently if desktop pointer moves near the very top edge
  window.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType !== 'mouse') return;
      if (headerHidden && event.clientY <= 28) {
        setHeaderHidden(false);
      }
    },
    { passive: true },
  );

  // Never hide while pointer is hovering over the header itself
  headerWrap?.addEventListener('pointerenter', () => {
    setHeaderHidden(false);
  });

  window.addEventListener('scroll', updateScroll, { passive: true });
  window.addEventListener('resize', updateScroll, { passive: true });
  updateScroll();

  const navLinks = [...document.querySelectorAll('.site-nav .nav-link[href^="#"]')];
  const pairs = navLinks
    .map((link) => {
      const id = link.getAttribute('href')?.slice(1);
      const section = id ? document.getElementById(id) : null;
      return section ? { link, section } : null;
    })
    .filter(Boolean);

  if (pairs.length === 0) return;

  const sectionObserver = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
      if (visible.length === 0) return;
      const topId = visible[0].target.id;
      for (const { link, section } of pairs) {
        if (section.id === topId) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      }
    },
    { rootMargin: '-20% 0px -55% 0px', threshold: [0.1, 0.35] },
  );

  for (const { section } of pairs) sectionObserver.observe(section);
}

/* ---- 6. Top-Layer Dialog + Smooth Exit Fallbacks ---- */
let supportsDisplayTransition;

function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  window.getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = window.getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeDialogSmoothly(dialog) {
  if (!dialog.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((resolve) => window.setTimeout(resolve, 1500)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  dialog.close();
}

function initDownloadDialog() {
  const dialog = document.getElementById('download-dialog');
  if (!(dialog instanceof HTMLDialogElement)) return;

  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    document.addEventListener('click', (event) => {
      const trigger = event.target instanceof Element
        ? event.target.closest('button[commandfor][command]')
        : null;
      if (!trigger) return;
      const targetId = trigger.getAttribute('commandfor');
      const command = trigger.getAttribute('command');
      const target = targetId ? document.getElementById(targetId) : null;
      if (!(target instanceof HTMLDialogElement)) return;

      if (command === 'show-modal' && !target.open) {
        target.removeAttribute('data-closing');
        target.showModal();
      } else if (command === 'close' && target.open) {
        void closeDialogSmoothly(target);
      }
    });
  } else {
    document.addEventListener('click', (event) => {
      if (supportsTopLayerExit()) return;
      const closeBtn = event.target instanceof Element
        ? event.target.closest('button[commandfor="download-dialog"][command="close"]')
        : null;
      if (!closeBtn) return;
      event.preventDefault();
      void closeDialogSmoothly(dialog);
    });
  }

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) {
        void closeDialogSmoothly(dialog);
      }
    });
  }

  dialog.addEventListener('cancel', (event) => {
    if (supportsTopLayerExit()) return;
    event.preventDefault();
    void closeDialogSmoothly(dialog);
  });
}

applyConfigValues();
initDaylightDial();
initHeroPointCloud();
initProductTheater();
initScreenDeck();
initScrollChrome();
initDownloadDialog();
initLanguageSwitcher();
