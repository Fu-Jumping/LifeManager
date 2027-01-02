'use strict';

const $ = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const icon = (name) => '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const i18n = window.QingzhuI18n;

// 仅在发布者配置了对应平台的直链后启用，离线打开时也不查询发行服务。
function setupDownloads() {
  const {windows, macArm64, macX64, android} = $('#downloads').dataset;
  function connect(link, address, extension) {
    if (!address) return false;
    let url;
    try { url = new URL(address); } catch { return false; }
    if (url.protocol !== 'https:' || !url.pathname.toLowerCase().endsWith(extension)) return false;
    link.href = url.href;
    link.download = '';
    link.removeAttribute('role');
    link.removeAttribute('aria-disabled');
    link.removeAttribute('aria-describedby');
    return true;
  }
  const win = $('#download-windows');
  const windowsReady = connect(win, windows, '.exe');
  const appleReady = connect($('#mac-arm64'), macArm64, '.dmg');
  const intelReady = connect($('#mac-x64'), macX64, '.dmg');
  const mac = $('#download-mac');
  const mobile = $('#download-android');
  const androidReady = connect(mobile, android, '.apk');
  const status = $('#download-status');
  if (appleReady || intelReady) {
    const chooser = $('#mac-downloads');
    chooser.querySelector('a[href]').autofocus = true;
    mac.disabled = false;
    mac.removeAttribute('aria-describedby');
    mac.addEventListener('click', () => chooser.showModal());
  }
  const platforms = [
    { button: win, name: 'Windows', ready: windowsReady },
    { button: mac, name: 'macOS', ready: appleReady || intelReady },
    { button: mobile, name: 'Android', ready: androidReady },
  ];
  const primary = platforms.find(platform => platform.ready);
  if (primary) {
    win.classList.replace('green', 'light');
    primary.button.classList.replace('light', 'green');
  }
  function renderStatus() {
    if (!primary) {
      status.hidden = false;
      status.textContent = i18n.t('downloadNone');
      return;
    }
    const pending = platforms.filter(platform => !platform.ready).map(platform => platform.name);
    status.hidden = pending.length === 0;
    if (pending.length) {
      status.textContent = i18n.t('downloadPending', { platforms: i18n.formatList(pending) });
    }
  }
  renderStatus();
  window.addEventListener('qingzhu:langchange', renderStatus);
}
setupDownloads();

// 以同一条曲线的亮面与背面形成层次。指针只移动已绘制的图层。
function drawLight() {
  const canvas = $('#silk');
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
  hero.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || reduced.matches) return;
    const x = (event.clientX / innerWidth - .5) * 32;
    const y = (event.clientY / innerHeight - .5) * 22;
    canvas.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
  });
  hero.addEventListener('pointerleave', () => { canvas.style.transform = ''; });
  reduced.addEventListener('change', () => { if (reduced.matches) canvas.style.transform = ''; });
}

// 复用桌面端 AI 助手新对话页的 35×35 青竹图标点云矩阵，淡化铺在首屏大标题下方并随指针轻推。
function drawHeroDotCloud() {
  const canvas = $('#hero-dots');
  const hero = $('.hero');
  const slogan = $('#slogan');
  if (!canvas || !hero || !slogan) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const HERO_LOGO_ROWS_35 = [
    '...................................',
    '.........................3333333...',
    '........................33333333...',
    '........................33333333...',
    '........................33333333...',
    '........................33333333...',
    '........................33333333...',
    '...............3333333..33333333...',
    '..............33333333..33333333...',
    '.............133333333..33333333...',
    '.............222333333..33333333...',
    '.............222233333..33333333...',
    '.............222223333..33333333...',
    '.............222223333..33333333...',
    '....2222222..222222333..LL333333...',
    '...11222222..222222222.LLL333333...',
    '...11212222..2222222LLLLLL333333...',
    '...11112222..2222LLLLLLLLL333333...',
    '...11111222..22LLLLLLLLLLL333333...',
    '...11111122..1LLLLLLLLLLLL333333...',
    '...11111112..LLLLLLLLLLLL2233333...',
    '...11111111.LLLLLL2LLLLLL2233333...',
    '...11111111LLLLL22LLLLLLL2222333...',
    '...11111111LLLL22LLLLLLL22223333...',
    '...11111111LLL22LLLLLLLL22222223...',
    '...11111111LL11LLLLLLLL.22222222...',
    '...11111111L11LLLLLLLL..22222222...',
    '...1111111111LLLLLLLL2..22222222...',
    '...1111111111LLLLLLL22..22222222...',
    '...111111111LLLLL11112..22222222...',
    '...111111111.111111111..22222222...',
    '...11111111..111111111..22222222...',
    '...11111111..111111111..22222222...',
    '....1111111..111111111..2222222....',
    '...................................',
  ];

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const mixTuple = (a, b, t) => [Math.round(lerp(a[0], b[0], t)), Math.round(lerp(a[1], b[1], t)), Math.round(lerp(a[2], b[2], t))];
  const deepStop = [22, 86, 51];
  const midStop = [42, 136, 81];
  const brightStop = [134, 190, 69];
  const warmStop = [182, 138, 76];
  const inkRgb = '27, 28, 26';

  const samples = [];
  const gridSize = HERO_LOGO_ROWS_35.length;
  for (let row = 0; row < gridSize; row++) {
    const line = HERO_LOGO_ROWS_35[row];
    for (let col = 0; col < gridSize; col++) {
      const ch = line[col];
      if (ch === '.') continue;
      const nx = (col + 0.5) / gridSize;
      const ny = (row + 0.5) / gridSize;
      if (ch === 'L') {
        samples.push({ kind: 2, nx, ny, tone: 0 });
      } else {
        const diag = clamp01(nx * 0.58 + (1 - ny) * 0.52 - 0.1);
        const tier = ch === '1' ? 0.15 : ch === '2' ? 0.52 : 0.92;
        samples.push({ kind: 1, nx, ny, tone: clamp01(diag * 0.68 + tier * 0.32) });
      }
    }
  }

  let width = 0;
  let height = 0;
  let dpr = 1;
  let emblem = { left: 0, top: 0, size: 0 };
  let rafId = null;
  const pointer = { tx: -9999, ty: -9999, x: -9999, y: -9999, target: 0, strength: 0 };

  function measure() {
    const heroRect = hero.getBoundingClientRect();
    const sloganRect = slogan.getBoundingClientRect();
    width = Math.max(0, Math.floor(heroRect.width));
    height = Math.max(0, Math.floor(heroRect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));

    const size = width < 520
      ? Math.max(168, Math.min(216, width * 0.6))
      : Math.max(210, Math.min(316, width * 0.235));
    const sloganCenterY = (sloganRect.top + sloganRect.bottom) * 0.5 - heroRect.top;
    const top = Math.max(8, sloganCenterY - size * 0.42);
    emblem = { left: (width - size) * 0.5, top, size };
  }

  function render() {
    if (width <= 0 || height <= 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // 底层极稀疏环境微点，围绕首屏标题区域向四周柔淡消散。
    const spacing = width < 640 ? 22 : 24;
    const centerX = width * 0.5;
    const centerY = emblem.top + emblem.size * 0.55;
    const maxDX = width * 0.46;
    const maxDY = Math.max(220, emblem.size * 1.15);
    const ambientBuckets = new Map();
    const cols = Math.ceil(width / spacing);
    const rows = Math.ceil(Math.min(height, centerY + maxDY) / spacing);
    const offsetX = (width - (cols - 1) * spacing) * 0.5;
    const hoverRad = Math.max(130, Math.min(190, width * 0.16));
    const hoverRadSq = hoverRad * hoverRad;

    for (let row = 0; row < rows; row++) {
      const y = row * spacing + 10;
      const ey = (y - centerY) / maxDY;
      if (Math.abs(ey) > 1) continue;
      for (let col = 0; col < cols; col++) {
        const x = offsetX + col * spacing;
        const ex = (x - centerX) / maxDX;
        const radial = Math.min(1, Math.hypot(ex, ey));
        const fade = Math.max(0, 1 - radial * radial);
        let hover = 0;
        if (!reduced.matches && pointer.strength > 0.006) {
          const dx = x - pointer.x;
          const dy = y - pointer.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < hoverRadSq) {
            const t = 1 - Math.sqrt(dSq) / hoverRad;
            hover = t * t * (3 - 2 * t) * pointer.strength;
          }
        }
        if (fade < 0.08 && hover < 0.05) continue;
        const alpha = (0.042 * fade + hover * 0.11).toFixed(3);
        const radius = 0.8 + fade * 0.2 + hover * 0.65;
        const color = hover > 0.04 ? '42, 136, 81' : inkRgb;
        const key = 'rgba(' + color + ',' + alpha + ')';
        let list = ambientBuckets.get(key);
        if (!list) { list = []; ambientBuckets.set(key, list); }
        list.push([x, y, radius]);
      }
    }
    for (const [fill, dots] of ambientBuckets) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      for (let i = 0; i < dots.length; i++) {
        const [x, y, r] = dots[i];
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // 主体 35×35 青竹图标点云：刻意压淡透明度，确保大标题文字清晰锐利。
    const size = emblem.size;
    const scale = size / 224;
    const eHoverRad = Math.max(96, size * 0.56);
    const eHoverSq = eHoverRad * eHoverRad;
    const emblemBuckets = new Map();

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const bx = emblem.left + s.nx * size;
      const by = emblem.top + s.ny * size;
      let hover = 0;
      let pushX = 0;
      let pushY = 0;
      if (!reduced.matches && pointer.strength > 0.006) {
        const dx = bx - pointer.x;
        const dy = by - pointer.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < eHoverSq) {
          const dist = Math.sqrt(dSq);
          const t = 1 - dist / eHoverRad;
          hover = t * t * (3 - 2 * t) * pointer.strength;
          if (dist > 0.5) {
            const push = hover * 2.8 * scale;
            pushX = (dx / dist) * push;
            pushY = (dy / dist) * push;
          }
        }
      }
      const qHover = Math.round(hover * 12) / 12;
      const qTone = Math.round(s.tone * 10) / 10;
      let alpha;
      let radius;
      let rgb;
      if (s.kind === 2) {
        alpha = 0.025 + qHover * 0.34;
        radius = (0.55 + qHover * 1.1) * scale;
        rgb = qHover > 0.02 ? mixTuple(brightStop, warmStop, Math.min(1, qHover * 0.85)) : brightStop;
      } else {
        const base = qTone <= 0.52
          ? mixTuple(deepStop, midStop, qTone / 0.52)
          : mixTuple(midStop, brightStop, (qTone - 0.52) / 0.48);
        const lit = mixTuple(brightStop, warmStop, 0.25 + qTone * 0.35);
        alpha = Math.min(0.62, 0.16 + qTone * 0.13 + qHover * 0.3);
        radius = (1.42 + qTone * 0.26 + qHover * 0.72) * scale;
        rgb = qHover > 0.02 ? mixTuple(base, lit, Math.min(1, qHover)) : base;
      }
      const key = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(2) + ')';
      let list = emblemBuckets.get(key);
      if (!list) { list = []; emblemBuckets.set(key, list); }
      list.push([bx + pushX, by + pushY, radius]);
    }
    for (const [fill, dots] of emblemBuckets) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      for (let i = 0; i < dots.length; i++) {
        const [x, y, r] = dots[i];
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }

  function tick() {
    const ease = pointer.target > pointer.strength ? 0.22 : 0.12;
    pointer.strength += (pointer.target - pointer.strength) * ease;
    if (pointer.x < -5000 && pointer.tx > -5000) {
      pointer.x = pointer.tx;
      pointer.y = pointer.ty;
    } else if (pointer.tx > -5000) {
      pointer.x += (pointer.tx - pointer.x) * 0.24;
      pointer.y += (pointer.ty - pointer.y) * 0.24;
    }
    render();
    const dx = Math.abs(pointer.tx - pointer.x);
    const dy = Math.abs(pointer.ty - pointer.y);
    const ds = Math.abs(pointer.target - pointer.strength);
    if (ds > 0.005 || (pointer.target > 0 && (dx > 0.4 || dy > 0.4))) {
      rafId = requestAnimationFrame(tick);
    } else {
      pointer.strength = pointer.target;
      if (pointer.target === 0) {
        pointer.x = -9999;
        pointer.y = -9999;
      }
      render();
      rafId = null;
    }
  }

  function ensureLoop() {
    if (reduced.matches || rafId !== null) return;
    rafId = requestAnimationFrame(tick);
  }

  function refresh() {
    measure();
    render();
  }

  refresh();
  const observer = new ResizeObserver(refresh);
  observer.observe(hero);
  observer.observe(slogan);
  window.addEventListener('qingzhu:langchange', () => requestAnimationFrame(refresh));
  reduced.addEventListener('change', () => {
    if (reduced.matches && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
      pointer.target = 0;
      pointer.strength = 0;
    }
    render();
  });
  hero.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || reduced.matches) return;
    const rect = hero.getBoundingClientRect();
    pointer.tx = event.clientX - rect.left;
    pointer.ty = event.clientY - rect.top;
    pointer.target = 1;
    ensureLoop();
  });
  hero.addEventListener('pointerleave', () => {
    pointer.target = 0;
    ensureLoop();
  });
}

const menu = $('#menu-toggle');
function toggleMenu(show) {
  menu.setAttribute('aria-expanded', String(show));
  $('#links').classList.toggle('open', show);
}
menu.onclick = () => {
  const opening = menu.getAttribute('aria-expanded') === 'false';
  toggleMenu(opening);
  if (opening) $('#links a').focus({preventScroll:true});
};
document.addEventListener('focusin', event => {
  if (event.target !== menu && !$('#links').contains(event.target)) toggleMenu(false);
});
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) toggleMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#links').classList.contains('open')) {
    toggleMenu(false);
    menu.focus();
  }
});
const navLinks = all('#links a');
const sections = all('main > section');
function updateNav() {
  // 快速跳转时浏览器的 :target-current 可能仍指向前一段。以当前视口内的位置同步标记。
  const bottom = Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight;
  const current = bottom ? sections.at(-1) : sections.findLast(section => section.getBoundingClientRect().top <= innerHeight * .4);
  for (const link of navLinks) {
    if (link.hash === '#' + current?.id) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
const navObserver = new IntersectionObserver(updateNav, {threshold: [0, .25, .5, .75, 1]});
for (const section of sections) navObserver.observe(section);
document.addEventListener('scrollend', updateNav);
window.addEventListener('pageshow', updateNav);

drawLight();
drawHeroDotCloud();

// 这些窗口必须取自 website-capture.mjs。浏览控件和解说在原图外，不能重画桌面 UI。
const tour = [
  { file: 'daily', titleKey: 'tourDailyTitle', captionKey: 'tourDailyCaption' },
  { file: 'calendar', titleKey: 'tourCalendarTitle', captionKey: 'tourCalendarCaption' },
  { file: 'tasks', titleKey: 'tourTasksTitle', captionKey: 'tourTasksCaption' },
  { file: 'focus', titleKey: 'tourFocusTitle', captionKey: 'tourFocusCaption' },
];
const viewer = $('#viewer');
const full = $('#full-shot');
const photo = $('.photo');
const playback = $('#playback');
const timeline = $('.timeline');
const stepTime = 6000;
let current = 0;
let playing = false;
let remaining = stepTime;
let deadline;
let timer;

function displayImage(element, scene, animate = true) {
  element.src = 'assets/' + scene.file + '.webp';
  element.alt = i18n.t('viewerAlt', { title: i18n.t(scene.titleKey) });
  if (animate && !reduced.matches) {
    element.animate([{ opacity:.55, transform:'translateY(4px)' }, { opacity:1, transform:'none' }],
      { duration: 260, easing:'ease-out' });
  }
}

function syncPlaybackLabel(on) {
  const ended = remaining === 0 && current === tour.length - 1;
  const label = i18n.t(on ? 'viewerPause' : ended ? 'viewerReplay' : 'viewerPlay');
  playback.title = label;
  playback.setAttribute('aria-label', label);
  playback.innerHTML = icon(on ? 'pause' : ended ? 'refresh' : 'play');
}

function setPlaying(on) {
  clearTimeout(timer);
  if (playing && !on) remaining = Math.max(0,deadline - performance.now());
  playing = on;
  syncPlaybackLabel(on);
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

function syncActualButton(actual) {
  const btn = $('#actual');
  btn.setAttribute('aria-pressed', String(actual));
  btn.title = i18n.t(actual ? 'viewerFitTitle' : 'viewerActualTitle');
  btn.innerHTML = icon(actual ? 'minimize' : 'expand') + '<span>' + i18n.t(actual ? 'viewerFit' : 'viewerActual') + '</span>';
}

function actualSize(actual, x = 0, y = 0) {
  photo.classList.toggle('actual', actual);
  syncActualButton(actual);
  photo.scrollTo(x * full.clientWidth - photo.clientWidth / 2, y * full.clientHeight - photo.clientHeight / 2);
  if (actual) setPlaying(false);
}

function syncTimelineLabels() {
  [...timeline.children].forEach((button, i) => {
    const title = i18n.t(tour[i].titleKey);
    button.setAttribute('aria-label', title);
    button.title = title;
  });
}

function showSlide(index, animate = true) {
  current = (index + tour.length) % tour.length;
  const scene = tour[current];
  displayImage(full, scene, animate);
  if (animate) photo.scrollTo(0,0);
  $('#viewer-title').textContent = i18n.t(scene.titleKey);
  $('#viewer-caption').textContent = i18n.t(scene.captionKey);
  [...timeline.children].forEach((button,i) => {
    if (i === current) button.setAttribute('aria-current','step');
    else button.removeAttribute('aria-current');
  });
  if (animate) {
    remaining = stepTime;
    setPlaying(playing);
  }
}
tour.forEach((scene,i) => {
  const button = document.createElement('button');
  button.onclick = () => showSlide(i);
  timeline.append(button);
});
syncTimelineLabels();
syncActualButton(false);
syncPlaybackLabel(false);
window.addEventListener('qingzhu:langchange', () => {
  syncTimelineLabels();
  syncActualButton(photo.classList.contains('actual'));
  syncPlaybackLabel(playing);
  if (viewer.open || $('#viewer-title').textContent) {
    const scene = tour[current];
    full.alt = i18n.t('viewerAlt', { title: i18n.t(scene.titleKey) });
    $('#viewer-title').textContent = i18n.t(scene.titleKey);
    $('#viewer-caption').textContent = i18n.t(scene.captionKey);
  }
});
playback.onclick = () => {
  if (playing) return setPlaying(false);
  if (remaining === 0) showSlide(0);
  actualSize(false);
  setPlaying(true);
};
$('#actual').onclick = () => actualSize(!photo.classList.contains('actual'));
// 在小屏上可直接点感兴趣的文字，原图围绕点击位置展开。
function togglePhotoAt(point) {
  const rect = full.getBoundingClientRect();
  if (photo.classList.contains('actual')) actualSize(false);
  else actualSize(true, (point.clientX - rect.left) / rect.width, (point.clientY - rect.top) / rect.height);
}
full.onclick = togglePhotoAt;
$('#watch').onclick = () => {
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
function arrows(event, navigate) {
  if (event.key === 'ArrowLeft') navigate(-1);
  if (event.key === 'ArrowRight') navigate(1);
}
viewer.onkeydown = event => {
  if (event.target !== photo || !photo.classList.contains('actual')) arrows(event, dir => showSlide(current + dir));
};

// 查看细节时仍使用同一张原图，缩放不改变布局。
{
  const preview = $('#hero-zoom');
  const lens = preview.querySelector('.lens');
  const image = preview.querySelector('img');
  let frame;
  let pointerScrollY;
  const clearLens = () => {
    cancelAnimationFrame(frame);
    lens.hidden = true;
  };
  preview.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || reduced.matches || !image.complete || !image.naturalWidth || innerWidth < 900) return clearLens();
    pointerScrollY = window.scrollY;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const rect = image.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height || viewer.open) return clearLens();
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
  window.addEventListener('resize', clearLens);
}
function enableViewerSwipe() {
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
