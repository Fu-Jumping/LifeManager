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
