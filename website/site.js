'use strict';

const $ = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const icon = (name) => '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

// 以同一条曲线的亮面与背面形成层次。指针只移动已绘制的图层。
function drawLight() {
  const canvas = $('#silk');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = Math.min(3200, Math.ceil(canvas.clientWidth * Math.max(1.5,devicePixelRatio)));
  canvas.height = Math.round(canvas.width * 800 / 1440);
  ctx.scale(canvas.width/1440, canvas.height/800);
  function fold(path, gradient, colors) {
    const fill = ctx.createLinearGradient(...gradient);
    for (const [position, value] of colors) fill.addColorStop(position, '#' + value);
    ctx.fillStyle = fill;
    ctx.fill(new Path2D(path + ' L1440 800 H0 Z'));
  }
  fold('M0 152 C190 206 234 465 682 372 S1214 344 1440 217',
    [65,163,220,497],[[0,'d9eead24'],[.33,'c7e49c94'],[.71,'8dc77580'],[1,'ebf6dc00']]);
  fold('M0 175 C172 235 239 465 635 376 S1306 298 1440 122',
    [1382,173,1227,550],[[0,'fff5d78c'],[.4,'e7d18982'],[.47,'f6e7b87d'],[1,'fffdf800']]);
  fold('M0 216 C220 279 267 598 663 444 S1182 178 1440 368',
    [125,231,18,596],[[0,'ffffffc0'],[.25,'dcedb678'],[.55,'83b96292'],[.79,'8eb95231'],[1,'e6edbf00']]);
  fold('M0 339 C304 210 303 499 642 487 S1325 419 1440 157',
    [1160,320,1410,600],[[0,'ffffffbf'],[.24,'e2edaa91'],[.48,'98c16a73'],[.75,'dee7b67c'],[1,'f4f5e000']]);
  fold('M0 388 C233 302 372 611 839 420 S1337 313 1440 305',
    [80,315,199,720],[[0,'e1efac00'],[.24,'a3d27ea3'],[.4,'66ad687f'],[.74,'d8eac361'],[1,'ffffff00']]);
  fold('M0 262 C155 330 176 475 423 509 S1237 285 1440 460',
    [62,316,7,593],[[0,'ffffffdb'],[.24,'e8f6d55a'],[.56,'d8eeb629'],[1,'fafff200']]);
  fold('M0 516 C288 254 432 588 746 535 S1296 258 1440 295',
    [1350,300,1417,717],[[0,'ffffffd9'],[.12,'fbf5d585'],[.32,'b1cf7a90'],[.55,'88b45a42'],[1,'ffffff00']]);
  fold('M0 470 C186 320 361 478 719 399 S1233 606 1440 393',
    [733,383,752,692],[[0,'fffefbb3'],[.33,'ffffff0a'],[.82,'ffffff8a'],[1,'ffffff00']]);
  fold('M0 542 C198 407 254 383 686 474 S1218 587 1440 457',
    [87,458,44,684],[[0,'ffffffa8'],[.35,'ebf7d633'],[1,'ffffff00']]);

  // 折面的细小反射线只落在边缘。避免把密集纹理放在文字后方。
  for (let i = 0; i < 30; i++) {
    const t = i / 30;
    ctx.strokeStyle = 'rgba(255,255,255,' + (.46 * (1-t)) + ')';
    ctx.lineWidth = .65;
    ctx.beginPath();
    ctx.moveTo(0,260 + i * 4);
    ctx.bezierCurveTo(155,330 + i*2,176,475 - i*3,423,509);
    ctx.moveTo(1440,295 + i*4);
    ctx.bezierCurveTo(1296,258 + i*5,1218,446 - i*7,980,451);
    ctx.stroke();
  }
  const hero = $('.hero');
  if (!hero) return;
  hero.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || reduced.matches) return;
    const x = (event.clientX / innerWidth - .5) * 32;
    const y = (event.clientY / innerHeight - .5) * 22;
    canvas.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
  });
  hero.addEventListener('pointerleave', () => { canvas.style.transform = ''; });
}

const menu = $('#menu-toggle');
const navMenu = $('#links');
if (menu && navMenu) {
  const toggleMenu = (show) => {
    menu.setAttribute('aria-expanded', String(show));
    navMenu.classList.toggle('open', show);
  };
  menu.onclick = () => {
    const opening = menu.getAttribute('aria-expanded') === 'false';
    toggleMenu(opening);
    const firstLink = navMenu.querySelector('a');
    if (opening && firstLink) firstLink.focus({preventScroll:true});
  };
  document.addEventListener('focusin', event => {
    if (event.target !== menu && !navMenu.contains(event.target)) toggleMenu(false);
  });
  document.addEventListener('click', event => {
    if (!menu.contains(event.target)) toggleMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && navMenu.classList.contains('open')) {
      toggleMenu(false);
      menu.focus();
    }
  });
}
const navLinks = all('#links a');
const sections = all('main > section');
function updateNav() {
  if (!sections.length || !navLinks.length) return;
  // 快速跳转时浏览器的 :target-current 可能仍指向前一段。以当前视口内的位置同步标记。
  const lastSection = sections.at(-1);
  const bottom = Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight;
  const hashTarget = location.hash ? sections.find(section => '#' + section.id === location.hash) : null;
  const hashTargetActive = Boolean(
    hashTarget && hashTarget !== lastSection &&
    hashTarget.getBoundingClientRect().top >= 0 &&
    hashTarget.getBoundingClientRect().top <= innerHeight * .4
  );
  const forceLast = bottom && !hashTargetActive && (
    lastSection.getBoundingClientRect().top <= innerHeight * .55 ||
    location.hash === '#' + lastSection.id
  );
  const current = forceLast
    ? lastSection
    : (sections.findLast(section => section.getBoundingClientRect().top <= innerHeight * .4) || sections[0]);
  for (const link of navLinks) {
    if (link.hash === '#' + current?.id) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
if (navLinks.length && sections.length) {
  let navFrame = 0;
  const scheduleNavUpdate = () => {
    if (navFrame) return;
    navFrame = requestAnimationFrame(() => {
      navFrame = 0;
      updateNav();
    });
  };
  const navObserver = new IntersectionObserver(updateNav, {threshold: [0, .25, .5, .75, 1]});
  for (const section of sections) navObserver.observe(section);
  window.addEventListener('scroll', scheduleNavUpdate, {passive: true});
  window.addEventListener('hashchange', updateNav);
  document.addEventListener('scrollend', updateNav);
  window.addEventListener('pageshow', updateNav);
  updateNav();
}

drawLight();

// 这些窗口必须取自 website-capture.mjs。浏览控件和解说在原图外，不能重画桌面 UI。
const tour = [
  { file: 'daily', title: '每日总结', caption: '打开每日总结，查看今天的计划、专注时长和习惯打卡，写下当天的收获。' },
  { file: 'calendar', title: '周历面板', caption: '在周历里查看每天的安排，拖动任务就能调整时间。' },
  { file: 'tasks', title: '任务管理', caption: '在任务看板里查看每件事的进度，选出接下来要做的事。' },
  { file: 'focus', title: '专注时钟', caption: '选中「阅读《设计心理学》」，开启一轮番茄钟。专注时长会记在这项任务下。' },
];
const viewer = $('#viewer');
const full = $('#full-shot');
const photo = $('.photo');
const playback = $('#playback');
const timeline = $('.timeline');
const actualBtn = $('#actual');
const watchBtn = $('#watch');
const stepTime = 6000;
let current = 0;
let playing = false;
let remaining = stepTime;
let deadline;
let timer;

function displayImage(element, scene) {
  element.src = 'assets/' + scene.file + '.webp';
  element.alt = '青竹' + scene.title + '界面截图';
  if (!reduced.matches) {
    element.animate([{ opacity:.55, transform:'translateY(4px)' }, { opacity:1, transform:'none' }],
      { duration: 260, easing:'ease-out' });
  }
}

function setPlaying(on) {
  clearTimeout(timer);
  if (!playback) return;
  if (playing && !on) remaining = Math.max(0,deadline - performance.now());
  playing = on;
  const ended = remaining === 0 && current === tour.length - 1;
  const label = on ? '暂停导览' : ended ? '重新播放' : '播放导览';
  playback.title = label;
  playback.setAttribute('aria-label', label);
  playback.innerHTML = icon(on ? 'pause' : ended ? 'refresh' : 'play');
  if (!on) return;
  deadline = performance.now() + remaining;
  timer = setTimeout(() => {
    if (current === tour.length - 1) {
      remaining = 0;
      playing = false;
      setPlaying(false);
    } else showSlide(current + 1);
  }, remaining);
}

function actualSize(actual, x = 0, y = 0) {
  if (!photo || !full || !actualBtn) return;
  photo.classList.toggle('actual', actual);
  actualBtn.setAttribute('aria-pressed', String(actual));
  actualBtn.title = actual ? '适应窗口' : '原始尺寸';
  actualBtn.innerHTML = icon(actual ? 'minimize' : 'expand') + (actual ? '适应窗口' : '查看原图');
  photo.scrollTo(x * full.clientWidth - photo.clientWidth / 2, y * full.clientHeight - photo.clientHeight / 2);
  if (actual) setPlaying(false);
}
function showSlide(index) {
  if (!full || !photo || !timeline) return;
  current = (index + tour.length) % tour.length;
  const scene = tour[current];
  displayImage(full, scene);
  photo.scrollTo(0,0);
  const viewerTitle = $('#viewer-title');
  if (viewerTitle) viewerTitle.textContent = scene.title;
  const viewerCaption = $('#viewer-caption');
  if (viewerCaption) viewerCaption.textContent = scene.caption;
  [...timeline.children].forEach((button,i) => {
    if (i === current) button.setAttribute('aria-current','step');
    else button.removeAttribute('aria-current');
  });
  remaining = stepTime;
  setPlaying(playing);
}
// 在小屏上可直接点感兴趣的文字，原图围绕点击位置展开。
function togglePhotoAt(point) {
  if (!full || !photo) return;
  const rect = full.getBoundingClientRect();
  if (photo.classList.contains('actual')) actualSize(false);
  else actualSize(true, (point.clientX - rect.left) / rect.width, (point.clientY - rect.top) / rect.height);
}
function arrows(event, navigate) {
  if (event.key === 'ArrowLeft') navigate(-1);
  if (event.key === 'ArrowRight') navigate(1);
}
if (viewer && full && photo && playback && timeline && actualBtn && watchBtn) {
  tour.forEach((scene,i) => {
    const button = document.createElement('button');
    button.setAttribute('aria-label',scene.title);
    button.title = scene.title;
    button.onclick = () => showSlide(i);
    timeline.append(button);
  });
  playback.onclick = () => {
    if (playing) return setPlaying(false);
    if (remaining === 0) showSlide(0);
    actualSize(false);
    setPlaying(true);
  };
  actualBtn.onclick = () => actualSize(!photo.classList.contains('actual'));
  full.onclick = togglePhotoAt;
  watchBtn.onclick = () => {
    actualSize(false);
    playing = !reduced.matches;
    viewer.showModal();
    showSlide(0);
  };
  for (const button of all('#viewer [data-dir]')) button.onclick = () => showSlide(current + Number(button.dataset.dir));
  viewer.onclose = () => setPlaying(false);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && viewer.open) setPlaying(false);
  });
  viewer.onkeydown = event => {
    if (event.target !== photo || !photo.classList.contains('actual')) arrows(event, dir => showSlide(current + dir));
  };
}

// 查看细节时仍使用同一张原图，缩放不改变布局。
{
  const preview = $('#hero-zoom');
  const lens = preview ? preview.querySelector('.lens') : null;
  const image = preview ? preview.querySelector('img') : null;
  if (preview && lens && image) {
    let frame;
    let pointerScrollY;
    const clearLens = () => {
      cancelAnimationFrame(frame);
      lens.hidden = true;
    };
    preview.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse' || reduced.matches || !image.complete || innerWidth < 900) return clearLens();
      pointerScrollY = window.scrollY;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = image.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        if (x < 0 || y < 0 || x > rect.width || y > rect.height || viewer?.open) return clearLens();
        const radius = 103;
        const scale = 1.86;
        lens.style.backgroundImage = 'url("' + image.src + '")';
        lens.style.backgroundSize = rect.width * scale + 'px auto';
        lens.style.backgroundPosition = (radius - x*scale) + 'px ' + (radius - y*scale) + 'px';
        lens.style.transform = 'translate3d(' + (x-radius) + 'px,' + (y-radius) + 'px,0)';
        lens.hidden = false;
      });
    });
    preview.onpointerleave = clearLens;
    // 自动滚动结束的通知可能晚于鼠标移入，只在图片确实又移动时收起。
    window.addEventListener('scroll', () => {
      if (window.scrollY !== pointerScrollY) clearLens();
    }, {passive:true});
  }
}
function enableViewerSwipe() {
  if (!full || !photo) return;
  let start;
  let moved;
  full.addEventListener('touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null;
    moved = false;
  }, { passive:true });
  full.addEventListener('touchmove', event => {
    if (!start || moved) return;
    const touch = event.touches[0];
    moved = Math.hypot(touch.clientX - start.clientX, touch.clientY - start.clientY) > 10;
  }, { passive:true });
  full.addEventListener('touchcancel', () => { start = null; }, { passive:true });
  full.addEventListener('touchend', event => {
    if (!start) return;
    const point = event.changedTouches[0];
    const dx = point.clientX - start.clientX;
    const dy = point.clientY - start.clientY;
    start = null;
    // 滑动后浏览器可能吞掉下一次轻点产生的 click。单指轻点只处理一次。
    if (!moved && Math.hypot(dx,dy) < 10 && event.cancelable) {
      event.preventDefault();
      togglePhotoAt(point);
      return;
    }
    if (photo.classList.contains('actual')) return;
    if (Math.abs(dx) > Math.max(42,Math.abs(dy)*1.6)) {
      if (event.cancelable) event.preventDefault();
      showSlide(current + (dx < 0 ? 1 : -1));
    }
  }, { passive:false });
}
enableViewerSwipe();

// 多端下载与双端同步演示槽位配置（M8 仅需在此处填入 android.apkUrl 与 demoVideo.src）。
const DEFAULT_PENDING_STATUS_TEXT = '即将开放（开发中）';
const DEFAULT_MOBILE_RELEASE_CONFIG = {
  windows: { label: 'Windows', format: '安装包（.exe）', url: 'https://github.com/Fu-Jumping/LifeManager/releases', status: 'available' },
  macos: { label: 'macOS', format: 'Apple Silicon / Intel（.dmg）', url: 'https://github.com/Fu-Jumping/LifeManager/releases', status: 'available' },
  android: { label: 'Android', format: '安装包（.apk）', apkUrl: null, status: 'coming_soon', statusText: DEFAULT_PENDING_STATUS_TEXT },
  demoVideo: { src: null, poster: null },
};

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function nonEmptyText(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function mergePlatformRelease(base, override) {
  const raw = isPlainObject(override) ? override : {};
  const merged = { ...base, ...raw };
  merged.label = nonEmptyText(merged.label, base.label);
  merged.format = nonEmptyText(merged.format, base.format);
  if ('statusText' in base || 'statusText' in raw) {
    merged.statusText = nonEmptyText(merged.statusText, base.statusText || DEFAULT_PENDING_STATUS_TEXT);
  }
  return merged;
}

function mergeMobileReleaseConfig(override) {
  const src = isPlainObject(override) ? override : {};
  return {
    windows: mergePlatformRelease(DEFAULT_MOBILE_RELEASE_CONFIG.windows, src.windows),
    macos: mergePlatformRelease(DEFAULT_MOBILE_RELEASE_CONFIG.macos, src.macos),
    android: mergePlatformRelease(DEFAULT_MOBILE_RELEASE_CONFIG.android, src.android),
    demoVideo: {
      ...DEFAULT_MOBILE_RELEASE_CONFIG.demoVideo,
      ...(isPlainObject(src.demoVideo) ? src.demoVideo : {}),
    },
  };
}

function hasDisallowedUrlChars(raw) {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

function sanitizeSafeUrl(raw) {
  if (typeof raw !== 'string') return '';
  if (hasDisallowedUrlChars(raw)) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('?')) return '';
  const schemeStop = trimmed.search(/[/?#]/);
  const head = schemeStop === -1 ? trimmed : trimmed.slice(0, schemeStop);
  if (!head.includes(':')) {
    if (trimmed.startsWith('/')) return '';
    const pathPart = trimmed.split(/[?#]/, 1)[0];
    const segments = [];
    for (const segment of pathPart.split('/')) {
      let decoded = segment;
      try { decoded = decodeURIComponent(segment); } catch { return ''; }
      if (hasDisallowedUrlChars(decoded)) return '';
      if (decoded === '..' || decoded.includes('/') || decoded.includes('\\')) return '';
      if (decoded && decoded !== '.') segments.push(decoded);
    }
    if (!segments.length || /^[a-zA-Z][:|]$/.test(segments[0])) return '';
    try {
      const baseDir = new URL('./', document.baseURI);
      const resolved = new URL(trimmed, baseDir);
      if (
        resolved.protocol !== baseDir.protocol ||
        resolved.origin !== baseDir.origin ||
        !resolved.href.startsWith(baseDir.href) ||
        resolved.pathname === baseDir.pathname
      ) return '';
    } catch {
      return '';
    }
    return trimmed;
  }
  if (!/^https:\/\/[^/]/i.test(trimmed)) return '';
  if (trimmed.slice(8).split(/[/?#]/, 1)[0].includes('@')) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) return '';
    if (parsed.hostname.startsWith('.') || parsed.hostname.includes('..')) return '';
    return parsed.href;
  } catch {
    return '';
  }
}

function resolvePlatformUrl(key, item) {
  if (!isPlainObject(item)) return '';
  if (key !== 'android' && item.status !== 'available') return '';
  const raw = key === 'android' ? item.apkUrl : item.url;
  return sanitizeSafeUrl(raw);
}

function detectPrimaryPlatform(config) {
  if (!isPlainObject(config)) return null;
  const ua = navigator.userAgent || '';
  const isReady = (key) => Boolean(resolvePlatformUrl(key, config[key]));
  if (/Android/i.test(ua) && isReady('android')) return 'android';
  if (/Mac OS X|Macintosh/i.test(ua) && !/iPhone|iPad|iPod/i.test(ua) && isReady('macos')) return 'macos';
  if (/Windows/i.test(ua) && isReady('windows')) return 'windows';
  return ['windows', 'macos', 'android'].find(isReady) || null;
}

function createSymbolSvg(name, extraClass) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', extraClass ? 'icon ' + extraClass : 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

const initialDemoSlot = $('#mobile-sync-demo');
const initialSyncSchematic = initialDemoSlot ? initialDemoSlot.querySelector('.sync-schematic') : null;
const initialDemoCaptionEl = $('.mobile-demo-caption');
const DEFAULT_DEMO_CAPTION = initialDemoCaptionEl
  ? initialDemoCaptionEl.textContent
  : '双端同 Wi-Fi 无线同步演示 · 实机录制完成后上线';

function stopSlotVideo(slot) {
  const prev = slot ? slot.querySelector('video') : null;
  if (prev) {
    prev.pause();
    prev.removeAttribute('src');
    prev.load();
  }
}

function restoreSyncSchematic(slot) {
  if (!slot) return;
  stopSlotVideo(slot);
  if (initialSyncSchematic) {
    if (!slot.contains(initialSyncSchematic)) {
      slot.replaceChildren(initialSyncSchematic);
    }
  } else {
    slot.replaceChildren();
  }
  slot.dataset.mediaMode = 'schematic';
  const caption = $('.mobile-demo-caption');
  if (caption) caption.textContent = DEFAULT_DEMO_CAPTION;
}

const MOBILE_RELEASE_CONFIG = mergeMobileReleaseConfig(window.QINGZHU_MOBILE_RELEASE);
window.QINGZHU_MOBILE_RELEASE = MOBILE_RELEASE_CONFIG;

function renderMobileReleaseSection(inputConfig) {
  const sourceConfig = isPlainObject(inputConfig)
    ? inputConfig
    : (isPlainObject(window.QINGZHU_MOBILE_RELEASE)
      ? window.QINGZHU_MOBILE_RELEASE
      : MOBILE_RELEASE_CONFIG);
  const activeConfig = mergeMobileReleaseConfig(sourceConfig);

  for (const key of ['windows', 'macos', 'android']) {
    activeConfig[key].status = resolvePlatformUrl(key, activeConfig[key]) ? 'available' : 'coming_soon';
  }
  window.QINGZHU_MOBILE_RELEASE = activeConfig;

  const list = $('#mobile-platforms');
  if (list && activeConfig) {
    const primaryKey = detectPrimaryPlatform(activeConfig);
    const entries = [
      { key: 'windows', iconName: 'desktop', item: activeConfig.windows },
      { key: 'macos', iconName: 'laptop', item: activeConfig.macos },
      { key: 'android', iconName: 'smartphone', item: activeConfig.android },
    ];
    const fragment = document.createDocumentFragment();
    for (const { key, iconName, item } of entries) {
      if (!item) continue;
      const safeHref = resolvePlatformUrl(key, item);
      const ready = Boolean(safeHref);
      const row = document.createElement('li');
      row.className = ready ? 'platform-row' : 'platform-row is-pending';
      row.dataset.platform = key;

      const meta = document.createElement('div');
      meta.className = 'platform-meta';
      meta.append(createSymbolSvg(iconName, 'platform-icon'));

      const info = document.createElement('div');
      info.className = 'platform-info';
      const nameEl = document.createElement('strong');
      nameEl.className = 'platform-name';
      nameEl.textContent = item.label;
      const formatEl = document.createElement('span');
      formatEl.className = 'platform-format';
      formatEl.textContent = item.format;
      info.append(nameEl, formatEl);
      meta.append(info);
      row.append(meta);

      if (ready) {
        const link = document.createElement('a');
        link.className = key === primaryKey ? 'mobile-action is-primary' : 'mobile-action';
        link.href = safeHref;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.setAttribute('aria-label', '获取 ' + item.label + ' 安装包');
        const labelSpan = document.createElement('span');
        labelSpan.textContent = '获取安装包';
        link.append(createSymbolSvg('download'), labelSpan);
        row.append(link);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mobile-action is-disabled';
        btn.disabled = true;
        btn.textContent = nonEmptyText(item.statusText, DEFAULT_PENDING_STATUS_TEXT);
        row.append(btn);
      }
      fragment.append(row);
    }
    list.replaceChildren(fragment);
  }

  const slot = $('#mobile-sync-demo');
  const videoSrc = activeConfig && activeConfig.demoVideo ? sanitizeSafeUrl(activeConfig.demoVideo.src) : '';
  const posterSrc = activeConfig && activeConfig.demoVideo ? sanitizeSafeUrl(activeConfig.demoVideo.poster) : '';
  if (slot) {
    if (videoSrc) {
      const video = document.createElement('video');
      video.className = 'mobile-demo-video';
      video.controls = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.preload = 'metadata';
      video.autoplay = false;
      video.setAttribute('aria-label', '青竹电脑与手机同 Wi-Fi 无线同步实机演示视频');
      video.src = videoSrc;
      if (posterSrc) video.poster = posterSrc;
      const fallbackText = document.createElement('p');
      fallbackText.textContent = '当前浏览器暂不支持播放演示视频。';
      video.append(fallbackText);
      video.addEventListener('error', () => {
        if (slot.contains(video)) restoreSyncSchematic(slot);
      });
      stopSlotVideo(slot);
      slot.replaceChildren(video);
      slot.dataset.mediaMode = 'video';
      const caption = $('.mobile-demo-caption');
      if (caption) caption.textContent = '双端同 Wi-Fi 无线同步实机演示';
    } else {
      restoreSyncSchematic(slot);
    }
  }
}

window.renderMobileReleaseSection = renderMobileReleaseSection;
renderMobileReleaseSection(MOBILE_RELEASE_CONFIG);
