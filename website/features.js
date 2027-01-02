'use strict';

// 取自同一周的虚构日程，只维护这些片段的页面状态。
(() => {
  const find = selector => document.querySelector(selector);
  const i18n = window.QingzhuI18n;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const two = value => String(value).padStart(2, '0');
  const task = find('#move-event');

  // 同屏只出现一支指针。多个片段同时入镜时，只播放靠近视口中心的片段。
  const scenes = new Map();
  const inView = new Set();
  let active;
  function chooseScene() {
    let next;
    let best = Infinity;
    const center = (innerHeight + 64) / 2;
    for (const element of inView) {
      const rect = element.getBoundingClientRect();
      const distance = Math.abs(rect.top + rect.height / 2 - center);
      if (distance < best) {
        best = distance;
        next = element;
      }
    }
    if (next === active) return;
    const previous = active;
    active = next;
    scenes.get(previous)?.();
    scenes.get(active)?.();
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.intersectionRatio >= .55) inView.add(entry.target);
      else inView.delete(entry.target);
    }
    chooseScene();
  }, {threshold: [.55,.75,.95,1], rootMargin: '-64px 0px 0px'});
  document.addEventListener('scrollend', chooseScene);

  // 每一步等待指针动画完成或停留指定时长，离开时取消当前步骤。
  function autoplay(root, nameKey, script, reset) {
    root.append(find('#demo-tools').content.cloneNode(true));
    const arrow = root.querySelector('.demo-cursor');
    const control = root.querySelector('.demo-toggle');
    const easing = 'cubic-bezier(.35,0,.18,1)';
    let enabled = true;
    let sequence;
    let timer;
    let aimed;
    let point;

    function locate(element, x = .5, y = .5) {
      const space = root.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return { x: rect.left - space.left + rect.width*x, y: rect.top - space.top + rect.height*y };
    }
    const translate = ({x,y}) => 'translate3d(' + x + 'px,' + y + 'px,0)';
    function glide(to, duration, arc = 14) {
      const from = point ?? {x: root.clientWidth * .81, y: root.clientHeight * .75};
      const mid = {x: (from.x + to.x)/2, y: (from.y + to.y)/2 - arc};
      arrow.classList.add('visible');
      arrow.style.transform = translate(to);
      point = to;
      return arrow.animate([from,mid,to].map(p => ({transform: translate(p)})), {duration, easing});
    }
    arrow.addEventListener('animationend', () => arrow.classList.remove('pulse'));
    function release() {
      arrow.classList.remove('pressed');
      aimed?.classList.remove('aimed');
      aimed = null;
    }
    function* press(element) {
      aimed = element;
      element.classList.add('aimed');
      yield 160;
      arrow.classList.add('pressed','pulse');
      yield 145;
    }
    function* click(element, action) {
      yield glide(locate(element,.58,.55), 680);
      yield* press(element);
      release();
      action();
      yield 210;
    }
    function withdraw(dx, dy) {
      const motion = glide({x: point.x+dx, y: point.y+dy}, 520, -6);
      arrow.classList.remove('visible');
      return motion;
    }
    function* loop() {
      const cursor = {locate, glide, press, release, click, withdraw, easing};
      yield 320;
      while (true) {
        yield* script(cursor);
        point = null;
        yield 950;
      }
    }
    function advance() {
      const run = sequence;
      const step = run.next().value;
      if (typeof step === 'number') {
        timer = setTimeout(advance, step);
        return;
      }
      // 等合成器绘制到落点再按下，低帧率下也不会提前点击。取消后的旧回调不得驱动新一轮。
      const next = () => { if (sequence === run) advance(); };
      step.finished.then(next, next);
    }
    function stop(keepState) {
      if (!sequence) return;
      clearTimeout(timer);
      sequence.return();
      sequence = null;
      release();
      point = null;
      arrow.getAnimations().forEach(animation => animation.cancel());
      arrow.classList.remove('visible','pulse');
      if (!keepState) reset?.();
      root.removeAttribute('data-playing');
    }
    function sync() {
      control.hidden = enabled && active !== root;
      if (!enabled || active !== root || reduced.matches || document.hidden) return stop(false);
      if (sequence) return;
      root.setAttribute('data-playing','');
      sequence = loop();
      advance();
    }
    function syncControlLabel() {
      control.title = i18n.t(enabled ? 'demoStop' : 'demoPlay', { name: i18n.t(nameKey) });
      control.setAttribute('aria-label', control.title);
      control.querySelector('use').setAttribute('href', enabled ? '#i-pause' : '#i-play');
    }
    function setEnabled(value) {
      enabled = value;
      syncControlLabel();
      sync();
    }
    window.addEventListener('qingzhu:langchange', syncControlLabel);
    // 不向网页派发模拟点击。真实的按下或键盘聚焦直接接管当前状态。
    function takeOver(event) {
      const button = event.target.closest('button');
      if (!enabled || !button || button === control) return;
      stop(true);
      setEnabled(false);
    }
    root.addEventListener('pointerdown', takeOver, true);
    root.addEventListener('focusin', takeOver);
    root.addEventListener('click', takeOver, true);
    control.onclick = () => {
      if (!enabled) {
        reset?.();
        if (root !== active) root.scrollIntoView({block:'center', behavior:'instant'});
      }
      setEnabled(!enabled);
    };
    setEnabled(true);
    scenes.set(root, sync);
    observer.observe(root);
    let width = root.clientWidth;
    new ResizeObserver(() => {
      if (width === root.clientWidth) return;
      width = root.clientWidth;
      stop(false);
      sync();
    }).observe(root);
    reduced.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return {
      stopManual() {
        if (!enabled) return;
        stop(true);
        setEnabled(false);
      },
    };
  }

  function setupWeek() {
    const grid = find('#week-grid');
    // 从 13:00 起每刻钟一格。只展示三个下午，给已有任务留出时间。
    const openings = [
      { min: 0, max: 2, suggested: 0 },
      { min: 0, max: 4, suggested: 2 },
      { min: 0, max: 0, suggested: 0 },
    ];
    const clock = quarter => (13 + Math.floor(quarter/4)) + ':' + two(quarter % 4 * 15);
    const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
    let day = 1;
    let start = 2;
    let drag = null;
    let suppressClick = false;

    function render(col, quarter, commit, announce = true) {
      const days = i18n.t('weekDays');
      const time = clock(quarter) + ' – ' + clock(quarter + 6);
      const description = i18n.t('weekMoveAria', { day: days[col], time });
      task.style.setProperty('--day', col);
      task.style.setProperty('--slot', quarter);
      task.querySelector('time').textContent = time;
      task.setAttribute('aria-label', description);
      if (commit) {
        if (announce && (day !== col || start !== quarter)) {
          find('#week-feedback').textContent = i18n.t('weekMovedFeedback', { description });
        }
        day = col;
        start = quarter;
      }
    }
    function move(col, quarter, commit = true) {
      const next = clamp(col, 0, openings.length - 1);
      const {min,max} = openings[next];
      render(next, clamp(quarter, min, max), commit);
    }
    render(day, start, true);
    window.addEventListener('qingzhu:langchange', () => render(day, start, false, false));

    function nextGap() {
      const next = (day + 1) % openings.length;
      move(next, openings[next].suggested);
    }
    task.onclick = event => {
      if (!suppressClick || !event.detail) nextGap();
    };
    task.onkeydown = event => {
      if (event.key === 'Escape' && drag) return cancelDrag();
      if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key) || drag) return;
      event.preventDefault();
      const horizontal = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
      const vertical = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
      move(day + horizontal, start + vertical);
    };

    task.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick = false;
      task.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, bounds: grid.getBoundingClientRect() };
    };
    task.onpointermove = event => {
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!suppressClick && Math.hypot(dx,dy) < 5) return;
      suppressClick = true;
      task.classList.add('dragging');
      drag.day = day + Math.round(dx * 3 / drag.bounds.width);
      drag.slot = start + Math.round(dy * 16 / drag.bounds.height);
      move(drag.day, drag.slot, false);
    };
    task.onpointerup = event => {
      if (!drag || drag.id !== event.pointerId) return;
      if (suppressClick) {
        move(drag.day, drag.slot);
      } else if (event.pointerType === 'touch') {
        // 连续拖动后浏览器可能不再派发 click，在抬指时完成单击且避免重复触发。
        suppressClick = true;
        nextGap();
      }
      drag = null;
      task.classList.remove('dragging');
    };
    function cancelDrag() {
      if (!drag) return;
      drag = null;
      suppressClick = true;
      task.classList.remove('dragging');
      render(day, start, false);
    }
    task.onpointercancel = task.onlostpointercapture = cancelDrag;

    function* dragTo(cursor, col, slot) {
      const grip = cursor.locate(task.querySelector('.icon'));
      yield cursor.glide(grip, 730);
      yield* cursor.press(task);
      const bounds = grid.getBoundingClientRect();
      const dx = (col-day)*bounds.width/3;
      const dy = (slot-start)*bounds.height/16;
      grid.dataset.drop = col;
      // 指针和卡片经过同一个中点，落下时换到实际时间格。
      const motion = task.animate([
        {transform:'translate(0,0)'},
        {transform:'translate(' + dx/2 + 'px,' + (dy/2-13) + 'px) scale(1.045) rotate(-1.5deg)'},
        {transform:'translate(' + dx + 'px,' + dy + 'px)'},
      ], {duration:920, easing:cursor.easing, fill:'forwards'});
      try {
        yield cursor.glide({x: grip.x+dx, y: grip.y+dy}, 920, 13);
        render(col, slot, true, false);
      } finally {
        motion.cancel();
        delete grid.dataset.drop;
      }
      cursor.release();
      yield 260;
      yield cursor.withdraw(col === 2 ? -48 : 50, 36);
    }
    autoplay(find('#week'), 'demoNameWeek', function* (cursor) {
      yield* dragTo(cursor, 2, openings[2].suggested);
      yield 1300;
      yield* dragTo(cursor, 1, openings[1].suggested);
    }, () => render(1, openings[1].suggested, true, false));
  }

  function setupBoard() {
    const cards = [...document.querySelectorAll('.board-card')];
    const pending = find('#pending-tasks');
    const done = find('#done-tasks');
    function syncCardText(card, completed) {
      const button = card.querySelector('button');
      button.title = i18n.t(completed ? 'markUndone' : 'markDone');
      button.setAttribute('aria-label', button.title);
      card.querySelector('small').textContent = i18n.t(completed ? 'laneDone' : 'lanePending');
    }
    function changeColumn(card, button, manual = true, animate = true) {
      const before = cards.map(item => item.getBoundingClientRect());
      const completed = card.parentElement === pending;
      const column = completed ? done : pending;
      column.prepend(card);
      syncCardText(card, completed);
      const status = i18n.t(completed ? 'laneDone' : 'lanePending');
      find('#pending-count').textContent = pending.childElementCount;
      find('#done-count').textContent = done.childElementCount;
      if (manual) {
        find('#board-feedback').textContent = i18n.t('boardMovedFeedback', {
          title: card.querySelector('b').textContent,
          status,
        });
        button.focus({preventScroll:true});
      }
      if (card.id === 'notes-task') task.classList.toggle('finished', completed);
      if (reduced.matches || !animate) return;

      const after = cards.map(item => item.getBoundingClientRect());
      cards.forEach((item,i) => {
        const dx = before[i].left - after[i].left;
        const dy = before[i].top - after[i].top;
        item.getAnimations().forEach(anim => anim.cancel());
        if (!dx && !dy) return;
        item.animate([
          { transform: 'translate(' + dx + 'px,' + dy + 'px)', zIndex: item === card ? 2 : 1 },
          { transform: 'translate(0,0)', zIndex: item === card ? 2 : 1 },
        ], {duration: 390, easing: 'cubic-bezier(.18,.85,.24,1)'});
      });
    }
    for (const card of cards) {
      const button = card.querySelector('button');
      syncCardText(card, card.parentElement === done);
      button.onclick = () => changeColumn(card, button);
    }
    window.addEventListener('qingzhu:langchange', () => {
      for (const card of cards) syncCardText(card, card.parentElement === done);
    });
    const notes = find('#notes-task');
    const mark = notes.querySelector('button');
    autoplay(find('.board'), 'demoNameBoard', function* (cursor) {
      yield* cursor.click(mark, () => changeColumn(notes, mark, false));
      yield cursor.withdraw(-42, 55);
      yield 1600;
      yield* cursor.click(mark, () => changeColumn(notes, mark, false));
      yield cursor.withdraw(-45, 64);
      yield 670;
    }, () => {
      if (notes.parentElement === done) changeColumn(notes, mark, false, false);
    });
  }

  function setupFocus() {
    const toggle = find('#toggle-focus');
    const reset = find('#reset-focus');
    const timer = find('#focus-time');
    const ring = find('#remaining-ring');
    const status = find('#focus-status');
    const total = 25 * 60 * 1000;
    let left = total;
    let end = null;
    let started = false;
    let tick;

    // 以结束时刻计算，避免切换浏览器标签页让计时变慢。
    function paint() {
      clearTimeout(tick);
      const now = Date.now();
      if (end !== null) {
        left = Math.max(0, end - now);
        if (!left) {
          end = null;
          updateControls();
        }
      }
      const seconds = Math.ceil(left / 1000);
      timer.textContent = two(Math.floor(seconds / 60)) + ':' + two(seconds % 60);
      ring.style.strokeDashoffset = 1 - left / total;
      const eta = new Date(now + left);
      const etaTime = two(eta.getHours()) + ':' + two(eta.getMinutes());
      const statusKey = end !== null ? 'focusEtaRunning' : started ? 'focusEtaPaused' : 'focusEtaIdle';
      const text = left === 0 ? i18n.t('focusDone') : i18n.t(statusKey, { time: etaTime });
      if (status.textContent !== text) status.textContent = text;
      if (left) tick = setTimeout(paint, end === null ? 60000 - ((now + left) % 60000) : left % 1000 || 1000);
    }
    function updateControls() {
      const running = end !== null;
      const label = i18n.t(running ? 'focusPause' : !left ? 'focusAgain' : started ? 'focusResume' : 'focusStart');
      toggle.querySelector('use').setAttribute('href', running ? '#i-pause' : '#i-play');
      toggle.querySelector('span').textContent = label;
      reset.hidden = !started;
      find('.pomodoro').classList.toggle('running', running);
    }
    function toggleTimer() {
      if (end === null) {
        started = true;
        if (!left) left = total;
        end = Date.now() + left;
      } else {
        left = Math.max(0, end - Date.now());
        end = null;
      }
      updateControls();
      paint();
    }
    function resetTimer() {
      left = total;
      started = false;
      end = null;
      updateControls();
      paint();
    }
    toggle.onclick = toggleTimer;
    reset.onclick = () => {
      resetTimer();
      toggle.focus({preventScroll:true});
    };
    autoplay(find('.pomodoro'), 'demoNameFocus', function* (cursor) {
      yield* cursor.click(toggle, toggleTimer);
      yield cursor.withdraw(70, -38);
      yield 1660;
      yield* cursor.click(toggle, toggleTimer);
      yield cursor.withdraw(52, -34);
      yield 500;
      yield* cursor.click(toggle, toggleTimer);
      yield cursor.withdraw(76, -32);
      yield 1250;
      yield* cursor.click(reset, resetTimer);
      yield cursor.withdraw(44, -40);
    }, resetTimer);
    document.addEventListener('visibilitychange', paint);
    window.addEventListener('qingzhu:langchange', () => {
      updateControls();
      paint();
    });
    updateControls();
    paint();
  }

  function setupExport() {
    const options = [...document.querySelectorAll('[data-summary]')];
    const posters = [...document.querySelectorAll('#paper img')];
    const paper = find('#paper');
    const printer = find('#summary-printer');
    const statusEl = find('#printer-status');
    const reprint = find('#reprint-summary');
    const titleEl = find('#export-title');
    const STATUS_KEYS = {
      ready: 'printerReady',
      printing: 'printerPrinting',
      done: 'printerDone',
    };
    let printerState = 'ready';
    let printRun = 0;

    function syncPrinterStatus() {
      if (statusEl) statusEl.textContent = i18n.t(STATUS_KEYS[printerState]);
    }
    function renderTitle(period) {
      titleEl.innerHTML = i18n.t('exportTitleDaily');
      titleEl.querySelector('span').textContent = i18n.t(period === 'weekly' ? 'exportPeriodWeekly' : 'exportPeriodDaily');
    }
    function printSheet(poster, animate = true) {
      const run = ++printRun;
      paper.getAnimations().forEach(anim => anim.cancel());
      posters.forEach(img => img.getAnimations().forEach(anim => anim.cancel()));
      printer.classList.remove('printing');
      if (reduced.matches || !animate) {
        printerState = animate ? 'done' : 'ready';
        syncPrinterStatus();
        return;
      }
      printerState = 'printing';
      syncPrinterStatus();
      printer.classList.add('printing');
      const duration = 980;
      const paperMotion = paper.animate([
        { transform: 'translate3d(0,-92%,0)' },
        { transform: 'translate3d(0,-66%,0)', offset: 0.28 },
        { transform: 'translate3d(0,-34%,0)', offset: 0.6 },
        { transform: 'translate3d(0,-10%,0)', offset: 0.84 },
        { transform: 'translate3d(0,0,0)' },
      ], { duration, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'none' });
      const imgMotion = poster.animate([
        { opacity: 0.88 },
        { opacity: 1 },
      ], { duration, easing: 'ease-out', fill: 'none' });
      Promise.allSettled([paperMotion.finished, imgMotion.finished]).then(() => {
        if (printRun !== run) return;
        printer.classList.remove('printing');
        printerState = 'done';
        syncPrinterStatus();
      });
    }
    function show(button, animate = true) {
      if (button.getAttribute('aria-pressed') === 'true') return;
      const period = button.dataset.summary;
      renderTitle(period);
      for (const option of options) option.setAttribute('aria-pressed', String(button === option));
      for (const poster of posters) poster.hidden = poster.id !== 'summary-' + period;
      const target = posters.find(poster => poster.id === 'summary-' + period);
      if (target) printSheet(target, animate);
    }
    for (const button of options) button.onclick = () => show(button, true);
    const activeOption = options.find(button => button.getAttribute('aria-pressed') === 'true') || options[0];
    renderTitle(activeOption.dataset.summary);
    syncPrinterStatus();
    window.addEventListener('qingzhu:langchange', () => {
      const currentOption = options.find(button => button.getAttribute('aria-pressed') === 'true') || options[0];
      renderTitle(currentOption.dataset.summary);
      syncPrinterStatus();
    });
    const loop = autoplay(find('.summary-switch'), 'demoNameExport', function* (cursor) {
      // 保留离开开关时选择的图片，向下看页脚时不再切换。
      const current = options.find(button => button.getAttribute('aria-pressed') === 'true');
      const next = options.find(button => button !== current);
      for (const button of [next,current]) {
        yield* cursor.click(button, () => show(button, true));
        yield cursor.withdraw(60, 30);
        yield 2350;
      }
    });
    if (reprint) {
      reprint.onclick = () => {
        loop?.stopManual();
        const activePoster = posters.find(poster => !poster.hidden) || posters[0];
        if (activePoster) printSheet(activePoster, true);
      };
    }
  }

  setupExport();
  setupWeek();
  setupBoard();
  setupFocus();
})();
