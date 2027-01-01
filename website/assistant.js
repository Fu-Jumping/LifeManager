'use strict';

// 三个例子共用实拍时的虚构记录。切换场景保留访客上一次的选择。
(() => {
  const section = document.querySelector('#assistant');
  const i18n = window.QingzhuI18n;
  const topics = [...section.querySelectorAll('[data-topic]')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const plan = document.getElementById('ai-plan');
  const status = document.getElementById('ai-status');
  const STATUS_KEYS = {
    initial: 'aiPlanInitial',
    approved: 'aiPlanApproved',
    rejected: 'aiPlanRejected',
    undone: 'aiPlanUndone',
  };
  let planState = 'initial';
  const approve = document.getElementById('approve');
  const reject = document.getElementById('reject');
  const undo = document.getElementById('undo');
  const retry = document.getElementById('retry');
  function updatePlan(result, nextState) {
    planState = nextState;
    plan.dataset.result = result;
    status.textContent = i18n.t(STATUS_KEYS[planState]);
    approve.hidden = reject.hidden = result !== 'pending';
    undo.hidden = result !== 'approved';
    retry.hidden = result !== 'restored';
    const next = plan.querySelector('button:not([hidden])');
    next.focus({ preventScroll: true });
    if (!reduced.matches) {
      status.animate([{opacity: .5, transform: 'translateY(4px)'}, {opacity: 1, transform: 'none'}], {duration: 250});
    }
  }
  approve.onclick = () => updatePlan('approved', 'approved');
  reject.onclick = () => updatePlan('restored', 'rejected');
  undo.onclick = () => updatePlan('restored', 'undone');
  retry.onclick = () => updatePlan('pending', 'initial');
  status.textContent = i18n.t(STATUS_KEYS[planState]);

  const canvas = document.getElementById('threads');
  const frame = section.querySelector('.ai-frame');
  const dialogues = [...section.querySelectorAll('.dialogue')];
  const header = document.querySelector('.mast');
  let active = -1;
  let pinTop = 0;
  let travel = 0;

  function select(index) {
    if (active === index) return;
    section.style.setProperty('--direction', index < active ? -1 : 1);
    section.style.setProperty('--topic', index);
    dialogues.forEach((dialogue, i) => {
      dialogue.inert = i !== index;
      if (i === index) topics[i].setAttribute('aria-current', 'step');
      else topics[i].removeAttribute('aria-current');
    });
    active = index;
  }

  function track() {
    if (travel <= 0) return;
    const progress = (pinTop - section.getBoundingClientRect().top) / travel;
    // 两端各留出一段完整的阅读时间。反向滚动使用相同的边界。
    select(progress < .31 ? 0 : progress < .69 ? 1 : 2);
  }

  function measure() {
    const height = frame.offsetHeight;
    // 矮屏先让标题滑出，保证最后一行回复和操作仍在视口内。
    pinTop = Math.min(header.offsetHeight, innerHeight - height);
    section.style.setProperty('--pin-top', pinTop + 'px');
    travel = section.offsetHeight - height;
    track();
  }

  function layout() {
    // 极矮的横屏或高倍缩放下，直接跟随页面依次阅读所有对话。
    const room = innerHeight - header.offsetHeight;
    const pinned = innerHeight >= 560 && dialogues.every(item => item.offsetHeight + 32 <= room);
    section.classList.toggle('story', pinned);
    if (pinned) measure();
    else {
      travel = 0;
      active = -1;
      for (const dialogue of dialogues) dialogue.inert = false;
    }
  }

  layout();
  const geometry = new ResizeObserver(layout);
  geometry.observe(frame);
  geometry.observe(header);
  window.addEventListener('resize', layout);
  window.addEventListener('scroll', track, {passive: true});
  window.addEventListener('pageshow', layout);
  window.addEventListener('qingzhu:langchange', () => {
    status.textContent = i18n.t(STATUS_KEYS[planState]);
    layout();
  });

  // 背景只绘制一次，后续位移由页面滚动进度控制。
  function drawThreads() {
    const context = canvas.getContext('2d');
    if (!context) return;
    canvas.width = 2880;
    canvas.height = 1600;
    context.scale(2, 2);
    function strand(points, start, end, intensity) {
      const color = context.createLinearGradient(0,0,1440,0);
      color.addColorStop(0,start);
      color.addColorStop(.46,'#a7c476');
      color.addColorStop(1,end);
      context.strokeStyle = color;
      for (let i = 0; i < 74; i++) {
        const t = i / 73;
        const [y1,y2,y3,y4,y5,y6] = points.map(([a,b]) => a + (b-a)*t);
        context.globalAlpha = intensity * (.16 + .84 * Math.sin(Math.PI*t));
        context.lineWidth = .65 + .6 * t;
        context.beginPath();
        context.moveTo(0, y1);
        context.bezierCurveTo(238,y2,367,y3,720,y4);
        context.bezierCurveTo(1073,2*y4-y3,1202,y5,1440,y6);
        context.stroke();
      }
    }
    strand([[220,484],[224,591],[625,319],[475,541],[95,494],[334,617]], '#69ab4c','#d9a552',.22);
    strand([[390,650],[618,288],[345,564],[457,435],[566,518],[252,377]], '#458e55','#99b953',.18);
    strand([[235,315],[379,584],[643,267],[510,464],[335,236],[520,470]], '#ffffff','#ffffff',.55);
  }
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) {
      drawThreads();
      observer.disconnect();
    }
  }, {threshold: 0});
  observer.observe(section);
})();
