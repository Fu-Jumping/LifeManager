'use strict';

// 单页双语词典与语言切换管理，默认简体中文，兼容 file:// 离线打开与线上 HTTPS 访问。
(() => {
  const STORAGE_KEY = 'qingzhu-website-lang';
  const SUPPORTED = new Set(['zh', 'en']);

  const TEXT = {
    zh: {
      pageTitle: '青竹 Qingzhu · 让每一天，清晰有序',
      pageDesc: '在青竹桌面应用里规划任务、专注当下、写下日记，并通过 AI 助手整理安排，用一张长图回顾每天与每周的成长。',
      skip: '跳至正文',
      brand: '青竹',
      navAria: '网站导航',
      navOverview: '产品概览',
      navAssistant: 'AI 助手',
      navFeatures: '功能探索',
      navExport: '总结长图',
      navFaq: '常见问题',
      langToggleLabel: 'EN',
      langToggleAria: 'Switch to English',
      langToggleTitle: '切换到英文 / Switch to English',
      githubAria: '青竹的 GitHub 仓库',
      githubTitle: 'GitHub 仓库',
      menuAria: '导航菜单',
      heroSlogan: '让每一天，<span>清晰有序</span>',
      heroDesc: '<span>规划任务、保持专注、记录日常，</span><span>让每一天的成长清晰可见。</span>',
      downloadsAria: '下载青竹',
      downloadWin: '下载 Windows 版',
      downloadMac: '下载 macOS 版',
      downloadAndroid: '下载 Android 版',
      downloadNone: '暂未开放下载',
      downloadPending: '{platforms} 版暂未开放下载',
      heroShotAlt: '青竹桌面端每日总结，展示当天的记录、目标计划、习惯和专注',
      watchTour: '播放导览',
      aiTitle: '青竹 AI 助手',
      aiLede: '<span>一句话调整计划、查看专注时长，</span><span>或从日记里快速找回思路。</span>',
      topicsAria: '对话进度',
      topicPlan: '改计划',
      topicFocus: '查专注',
      topicJournal: '读日记',
      conversationAria: '青竹 AI 模拟对话',
      aiName: '青竹 AI',
      aiBadge: '模拟对话',
      aiPlanAsk: '<span>把校对报告和慢跑挪到明天，</span><span>避开已有安排。</span>',
      aiPlanInitial: '明天 16:30 结束年度回顾。之后先校对，再去慢跑，可以吗？',
      aiPlanApproved: '已批量改期。校对调研报告和傍晚慢跑都移到了明天。',
      aiPlanRejected: '已保留原计划。今天 15:30 校对报告，17:30 出门慢跑。',
      aiPlanUndone: '已撤销改期。校对调研报告和傍晚慢跑都恢复到今天。',
      aiTaskReport: '校对调研报告',
      aiReportOld: '今天 15:30',
      aiReportNew: '明天 16:30 – 17:30',
      aiTaskRun: '傍晚慢跑',
      aiRunOld: '今天 17:30',
      aiRunNew: '明天 17:30 – 18:15',
      aiReject: '取消操作',
      aiApprove: '确认执行',
      aiUndo: '撤销',
      aiRetry: '重新演示',
      aiFocusAsk: '这周我专注了多久？今天呢？',
      aiFocusReply: '这周累计专注 <strong>1 小时 35 分钟</strong>，今天的 <span>50 分钟</span>都用在梳理课程重点上。',
      aiBarTue: '周二',
      aiBarTueVal: '45 分钟',
      aiBarWed: '周三',
      aiBarWedVal: '50 分钟',
      aiFocusSummary: '查看两条专注记录',
      aiLog1Date: '12 月 29 日',
      aiLog1Time: '15:00 – 15:45',
      aiLog1Title: '摄影社选片',
      aiLog2Date: '12 月 30 日',
      aiLog2Time: '09:00 – 09:50',
      aiLog2Title: '梳理课程重点',
      aiJournalAsk: '翻一下今天的日记，下午访谈要留意什么？',
      aiJournalReply: '你在日记里记了两件事，下午可以对照着看。',
      aiJournalItem1: '<strong>在哪里停顿？</strong>记下受访者犹豫的那一步。',
      aiJournalItem2: '<strong>提示有用吗？</strong>对比界面的提示和他们实际做的动作。',
      aiJournalSummary: '查看 12 月 30 日的日记原文',
      aiJournalQuote: '下午的访谈笔记<br>· 标出大家操作时停顿的地方<br>· 把当时看到的提示和实际动作放在一起',
      featuresAria: '功能探索',
      weekTitle: '在周历上，<br>挪一挪计划。',
      weekDesc: '周三临时有事？把「整理访谈笔记」拖到周四的空档，时长还是 90 分钟。',
      weekAria: '周历交互示例，12 月 29 日至 31 日',
      weekDays: ['周二', '周三', '周四'],
      weekPhotos: '摄影社选片',
      weekReport: '校对调研报告',
      weekReview: '年度回顾',
      weekMoveTitle: '整理访谈笔记',
      weekMoveAria: '整理访谈笔记，{day} {time}',
      weekMovedFeedback: '任务已移动，{description}',
      weekHelp: '点击换到下一个空档，用左右方向键换天，上下方向键按十五分钟调整，也可以直接拖动。',
      boardTitle: '做完一件，<br>就划掉一件。',
      boardDesc: '在看板上勾选「整理访谈笔记」，<a href="#week">周历</a>里也会同步打勾。再点一次就能恢复。',
      boardAria: '任务看板交互示例',
      lanePending: '待办',
      laneDone: '已完成',
      cardNotesAria: '整理访谈笔记',
      cardNotesHtml: '整理访谈<wbr>笔记',
      cardNotesTag: '实习/项目',
      cardRunAria: '傍晚慢跑',
      cardRunText: '傍晚慢跑',
      cardRunTag: '个人生活',
      cardWalkAria: '晨间散步',
      cardWalkText: '晨间散步',
      cardWalkTag: '个人生活',
      markDone: '标记为完成',
      markUndone: '标记为未完成',
      boardMovedFeedback: '{title}已移入{status}',
      focusTitle: '留出 25 分钟，<br>只读这本书。',
      focusDesc: '从阅读任务开始一轮番茄钟。中途有事，按下暂停，回来后接着读。',
      focusAria: '番茄钟交互示例',
      focusRound: '第 1/4 轮',
      focusBook: '阅读《设计心理学》',
      focusTimeAria: '本轮剩余时间',
      focusResetAria: '重置番茄钟示例',
      focusStart: '开始专注',
      focusPause: '暂停',
      focusResume: '继续',
      focusAgain: '再来一轮',
      focusDone: '本轮已完成',
      focusEtaIdle: '预计 {time} 完成本轮',
      focusEtaRunning: '专注中 · 预计 {time} 完成',
      focusEtaPaused: '已暂停 · 预计 {time} 完成',
      exportTitleDaily: '<span>一天</span>的收获，<br>装进一张长图。',
      exportPeriodDaily: '一天',
      exportPeriodWeekly: '一周',
      exportDesc: '把日记、任务和专注记录印成一张纸面长图。<span>可以按日、周、月汇总，也可以自选日期。</span>',
      exportSwitchAria: '选择总结长图示例',
      exportDailyBtn: '每日总结',
      exportWeeklyBtn: '每周总结',
      printerReady: '已就绪',
      printerPrinting: '正在出纸…',
      printerDone: '已印好',
      printerReprint: '重新打印',
      printerReprintAria: '重新演示打印当前总结长图',
      exportDailyAlt: '青竹导出的 12 月 30 日每日总结示例，包含今日记录、专注、习惯和计划',
      exportWeeklyAlt: '青竹导出的 12 月 28 日至 1 月 3 日每周总结示例，包含一周活动与周回顾',
      faqTitle: '常见问题',
      faqQ1: '青竹适合用来做什么？',
      faqA1: '每天打开青竹，先看今天的任务，挑一件事专心做，再写下当天的收获。到周末，你可以在周回顾里查看统计、写总结、安排下周计划。',
      faqQ2: '记录会保存在什么地方？',
      faqA2: '桌面端默认把任务和日记保存在电脑本地，笔记使用本地文件夹。你可以导出完整备份，在需要时恢复。AI 与搜索服务的密钥不会随备份导出。',
      faqQ3: '不用 AI 也能正常使用吗？',
      faqA3: '可以。任务、专注和日记都能独立使用。主动使用在线 AI 功能时，请求所需的内容会发送给你配置的服务。',
      faqQ4: '在这里试用会改动我的数据吗？',
      faqA4: '不会。首屏和导览是青竹桌面端的完整截图。AI 对话和各项交互都使用虚构数据，不会调用 AI 服务或改动你的青竹记录。长图示例由青竹桌面端直接导出。',
      footerTop: '回到顶部',
      macTitle: '下载 macOS 版',
      macHelp: '在苹果菜单的「关于本机」中查看芯片或处理器。',
      macCloseAria: '关闭下载选择',
      macArm: 'Apple 芯片',
      macIntel: 'Intel 处理器',
      macPending: '暂未开放',
      viewerCloseAria: '关闭界面预览',
      viewerPrevAria: '上一张截图',
      viewerNextAria: '下一张截图',
      viewerTimelineAria: '导览进度',
      viewerActual: '查看原图',
      viewerActualTitle: '原始尺寸',
      viewerFit: '适应窗口',
      viewerFitTitle: '适应窗口',
      viewerPlay: '播放导览',
      viewerPause: '暂停导览',
      viewerReplay: '重新播放',
      viewerAlt: '青竹{title}界面截图',
      tourDailyTitle: '每日总结',
      tourDailyCaption: '打开每日总结，查看今天的计划、专注时长和习惯打卡，写下当天的收获。',
      tourCalendarTitle: '周历面板',
      tourCalendarCaption: '在周历里查看每天的安排，拖动任务就能调整时间。',
      tourTasksTitle: '任务管理',
      tourTasksCaption: '在任务看板里查看每件事的进度，选出接下来要做的事。',
      tourFocusTitle: '专注时钟',
      tourFocusCaption: '选中「阅读《设计心理学》」，开启一轮番茄钟。专注时长会记在这项任务下。',
      demoStop: '停止{name}演示',
      demoPlay: '播放{name}演示',
      demoNameWeek: '周历',
      demoNameBoard: '任务看板',
      demoNameFocus: '专注时钟',
      demoNameExport: '总结长图',
    },
    en: {
      pageTitle: 'Qingzhu · Calm, Clear Daily Planning',
      pageDesc: 'Plan tasks, stay focused, and journal in Qingzhu—a local-first desktop app with an AI assistant and shareable daily and weekly summary cards.',
      skip: 'Skip to content',
      brand: 'Qingzhu',
      navAria: 'Site navigation',
      navOverview: 'Overview',
      navAssistant: 'AI Assistant',
      navFeatures: 'Features',
      navExport: 'Summaries',
      navFaq: 'FAQ',
      langToggleLabel: '中文',
      langToggleAria: '切换到中文',
      langToggleTitle: '切换到中文 / Switch to Chinese',
      githubAria: 'Qingzhu on GitHub',
      githubTitle: 'GitHub repository',
      menuAria: 'Navigation menu',
      heroSlogan: 'Keep every day <span>clear and calm</span>',
      heroDesc: 'Plan your tasks, stay in flow, and reflect each evening—all in one quiet desktop workspace.',
      downloadsAria: 'Download Qingzhu',
      downloadWin: 'Download for Windows',
      downloadMac: 'Download for macOS',
      downloadAndroid: 'Download for Android',
      downloadNone: 'Downloads are not yet available',
      downloadPending: '{platforms} coming soon',
      heroShotAlt: 'Qingzhu desktop daily summary showing journal notes, planned tasks, habits, and focus time (Chinese interface screenshot)',
      watchTour: 'Play app tour',
      aiTitle: 'Qingzhu AI',
      aiLede: 'Reschedule tasks, check focus time, or revisit your journal with a single prompt.',
      topicsAria: 'Conversation steps',
      topicPlan: 'Reschedule',
      topicFocus: 'Focus',
      topicJournal: 'Journal',
      conversationAria: 'Qingzhu AI interactive demo',
      aiName: 'Qingzhu AI',
      aiBadge: 'Interactive demo',
      aiPlanAsk: 'Move proofreading and my evening jog to tomorrow, avoiding conflicts.',
      aiPlanInitial: 'Your annual review ends at 16:30 tomorrow. Schedule proofreading and your jog right after?',
      aiPlanApproved: 'Rescheduled. Proofread report and Evening jog have been moved to tomorrow.',
      aiPlanRejected: 'Original plan kept. Proofread report stays at 15:30 and Evening jog at 17:30 today.',
      aiPlanUndone: 'Changes undone. Both tasks are back on today’s schedule.',
      aiTaskReport: 'Proofread report',
      aiReportOld: 'Today 15:30',
      aiReportNew: 'Tomorrow 16:30–17:30',
      aiTaskRun: 'Evening jog',
      aiRunOld: 'Today 17:30',
      aiRunNew: 'Tomorrow 17:30–18:15',
      aiReject: 'Cancel',
      aiApprove: 'Apply changes',
      aiUndo: 'Undo',
      aiRetry: 'Replay',
      aiFocusAsk: 'How long have I focused this week, and today?',
      aiFocusReply: 'You’ve focused for <strong>1h 35m</strong> this week. Today’s <span>50 min</span> went to reviewing lecture notes.',
      aiBarTue: 'Tue',
      aiBarTueVal: '45 min',
      aiBarWed: 'Wed',
      aiBarWedVal: '50 min',
      aiFocusSummary: 'View 2 focus sessions',
      aiLog1Date: 'Dec 29',
      aiLog1Time: '15:00–15:45',
      aiLog1Title: 'Photo picks',
      aiLog2Date: 'Dec 30',
      aiLog2Time: '09:00–09:50',
      aiLog2Title: 'Review lecture notes',
      aiJournalAsk: 'Check today’s journal—what should I watch for in this afternoon’s interview?',
      aiJournalReply: 'You noted two reminders for this afternoon:',
      aiJournalItem1: '<strong>Where do they pause?</strong> Note each step where someone hesitates.',
      aiJournalItem2: '<strong>Do the cues help?</strong> Compare on-screen prompts with what they actually do.',
      aiJournalSummary: 'View Dec 30 journal entry',
      aiJournalQuote: 'Afternoon interview notes<br>· Mark every spot where people pause<br>· Pair what the prompt showed with what they did',
      featuresAria: 'Features',
      weekTitle: 'Shift your plan,<br>right on the week.',
      weekDesc: 'Plans changed on Wednesday? Drag “Interview notes” into Thursday’s open slot—its 90-minute duration moves right along.',
      weekAria: 'Interactive week calendar demo, Dec 29 to 31',
      weekDays: ['Tue', 'Wed', 'Thu'],
      weekPhotos: 'Photo picks',
      weekReport: 'Proofread report',
      weekReview: 'Annual review',
      weekMoveTitle: 'Interview notes',
      weekMoveAria: 'Interview notes, {day} {time}',
      weekMovedFeedback: 'Task moved to {description}',
      weekHelp: 'Click to move to the next open slot, use left and right arrows to change days, up and down arrows to adjust by 15 minutes, or drag directly.',
      boardTitle: 'Finish a task,<br>check it off.',
      boardDesc: 'Check off “Interview notes” here and it updates on the <a href="#week">week calendar</a> too. Click again to move it back.',
      boardAria: 'Interactive task board demo',
      lanePending: 'To-do',
      laneDone: 'Done',
      cardNotesAria: 'Interview notes',
      cardNotesHtml: 'Interview notes',
      cardNotesTag: 'Project',
      cardRunAria: 'Evening jog',
      cardRunText: 'Evening jog',
      cardRunTag: 'Personal',
      cardWalkAria: 'Morning walk',
      cardWalkText: 'Morning walk',
      cardWalkTag: 'Personal',
      markDone: 'Mark as done',
      markUndone: 'Mark as to-do',
      boardMovedFeedback: '{title} moved to {status}',
      focusTitle: 'Set 25 minutes,<br>just for this book.',
      focusDesc: 'Start a Pomodoro session for your reading task. Pause whenever you step away and pick up right where you left off.',
      focusAria: 'Interactive Pomodoro timer demo',
      focusRound: 'Round 1/4',
      focusBook: 'The Design of Everyday Things',
      focusTimeAria: 'Time remaining in session',
      focusResetAria: 'Reset timer demo',
      focusStart: 'Start focus',
      focusPause: 'Pause',
      focusResume: 'Resume',
      focusAgain: 'Start again',
      focusDone: 'Session complete',
      focusEtaIdle: 'Est. finish {time}',
      focusEtaRunning: 'Focusing · Ends {time}',
      focusEtaPaused: 'Paused · Ends {time}',
      exportTitleDaily: '<span>One day</span>, saved<br>as one image.',
      exportPeriodDaily: 'One day',
      exportPeriodWeekly: 'One week',
      exportDesc: 'Print your journal, tasks, and focus logs into one crisp long image. <span>Summarize by day, week, month, or any custom range.</span>',
      exportSwitchAria: 'Choose summary image sample',
      exportDailyBtn: 'Daily summary',
      exportWeeklyBtn: 'Weekly summary',
      printerReady: 'Ready',
      printerPrinting: 'Printing…',
      printerDone: 'Printed',
      printerReprint: 'Print again',
      printerReprintAria: 'Replay summary print animation',
      exportDailyAlt: 'Sample daily summary exported from Qingzhu for Dec 30, with journal notes, focus time, habits, and tasks (Chinese export)',
      exportWeeklyAlt: 'Sample weekly summary exported from Qingzhu for Dec 28 to Jan 3, with weekly activity and reflection (Chinese export)',
      faqTitle: 'FAQ',
      faqQ1: 'What is Qingzhu built for?',
      faqA1: 'Open Qingzhu to review today’s tasks, focus on one thing at a time, and jot down reflections. On weekends, revisit stats, write your weekly review, and plan ahead.',
      faqQ2: 'Where is my data stored?',
      faqA2: 'Tasks and journals are stored locally on your computer, and notes live in a local folder. You can export a full backup and restore it anytime. AI and search API keys are excluded from backups.',
      faqQ3: 'Can I use Qingzhu without AI?',
      faqA3: 'Yes. Tasks, focus timers, and journaling work completely on their own. Online AI features only send the content needed for a request to the provider you configure.',
      faqQ4: 'Does trying the demos affect my data?',
      faqA4: 'No. The hero and app tour use genuine screenshots of the desktop app, while the AI chat and interactive widgets use sample data—nothing calls an AI service or modifies your records.',
      footerTop: 'Back to top',
      macTitle: 'Download for macOS',
      macHelp: 'Open the Apple menu and choose “About This Mac” to check your chip.',
      macCloseAria: 'Close download options',
      macArm: 'Apple Silicon',
      macIntel: 'Intel processor',
      macPending: 'Coming soon',
      viewerCloseAria: 'Close app preview',
      viewerPrevAria: 'Previous screenshot',
      viewerNextAria: 'Next screenshot',
      viewerTimelineAria: 'Tour progress',
      viewerActual: 'Full size',
      viewerActualTitle: 'View full size',
      viewerFit: 'Fit window',
      viewerFitTitle: 'Fit to window',
      viewerPlay: 'Play tour',
      viewerPause: 'Pause tour',
      viewerReplay: 'Replay tour',
      viewerAlt: 'Qingzhu {title} interface screenshot',
      tourDailyTitle: 'Daily Summary',
      tourDailyCaption: 'Open Daily Summary to see today’s schedule, focus time, and habits, and write down reflections.',
      tourCalendarTitle: 'Week Calendar',
      tourCalendarCaption: 'View every day at a glance and drag tasks to reschedule.',
      tourTasksTitle: 'Task Board',
      tourTasksCaption: 'Track progress across your tasks and choose what to work on next.',
      tourFocusTitle: 'Focus Timer',
      tourFocusCaption: 'Pick “The Design of Everyday Things” and start a Pomodoro round. Time is logged under that task.',
      demoStop: 'Pause {name} demo',
      demoPlay: 'Play {name} demo',
      demoNameWeek: 'week calendar',
      demoNameBoard: 'task board',
      demoNameFocus: 'focus timer',
      demoNameExport: 'summary image',
    },
  };

  function readQueryLang() {
    try {
      const value = new URLSearchParams(window.location.search).get('lang');
      return SUPPORTED.has(value) ? value : null;
    } catch {
      return null;
    }
  }

  function readStoredLang() {
    try {
      const value = window.localStorage.getItem(STORAGE_KEY);
      return SUPPORTED.has(value) ? value : null;
    } catch {
      return null;
    }
  }

  function saveLang(lang) {
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // 忽略本地文件或无痕模式下的存储限制。
    }
    try {
      if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        const url = new URL(window.location.href);
        if (lang === 'en') url.searchParams.set('lang', 'en');
        else url.searchParams.delete('lang');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // 忽略地址同步限制。
    }
  }

  let currentLang = readQueryLang() || readStoredLang() || 'zh';

  function t(key, vars) {
    const dict = TEXT[currentLang] || TEXT.zh;
    const raw = dict[key];
    if (raw === undefined) return TEXT.zh[key] ?? key;
    if (typeof raw !== 'string' || !vars) return raw;
    return raw.replace(/\{(\w+)\}/g, (_, name) => (vars[name] !== undefined ? String(vars[name]) : ''));
  }

  function formatList(items) {
    if (currentLang === 'zh') return items.join('、');
    if (items.length <= 1) return items[0] || '';
    if (items.length === 2) return items[0] + ' and ' + items[1];
    return items.slice(0, -1).join(', ') + ', and ' + items[items.length - 1];
  }

  function setText(selector, key) {
    const el = document.querySelector(selector);
    if (el) el.textContent = t(key);
  }

  function setHtml(selector, key) {
    const el = document.querySelector(selector);
    if (el) el.innerHTML = t(key);
  }

  function setAttr(selector, attr, key) {
    const el = document.querySelector(selector);
    if (el) el.setAttribute(attr, t(key));
  }

  function applyStaticDom() {
    document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
    document.title = t('pageTitle');
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute('content', t('pageDesc'));

    setText('.skip', 'skip');
    document.querySelectorAll('.brand-name').forEach((el) => { el.textContent = t('brand'); });
    setAttr('#links', 'aria-label', 'navAria');
    setText('#links a[href="#top"]', 'navOverview');
    setText('#links a[href="#assistant"]', 'navAssistant');
    setText('#links a[href="#features"]', 'navFeatures');
    setText('#links a[href="#export"]', 'navExport');
    setText('#links a[href="#faq"]', 'navFaq');

    const toggle = document.getElementById('lang-toggle');
    if (toggle) {
      const label = toggle.querySelector('.lang-label');
      if (label) label.textContent = t('langToggleLabel');
      toggle.setAttribute('aria-label', t('langToggleAria'));
      toggle.setAttribute('title', t('langToggleTitle'));
      toggle.setAttribute('aria-pressed', String(currentLang === 'en'));
    }

    setAttr('.utilities .github', 'aria-label', 'githubAria');
    setAttr('.utilities .github', 'title', 'githubTitle');
    setAttr('#menu-toggle', 'aria-label', 'menuAria');

    setHtml('#slogan', 'heroSlogan');
    setHtml('.intro p', 'heroDesc');
    setAttr('#downloads', 'aria-label', 'downloadsAria');
    setText('#download-windows .btn-label', 'downloadWin');
    setText('#download-mac .btn-label', 'downloadMac');
    setText('#download-android .btn-label', 'downloadAndroid');
    setAttr('#hero-shot', 'alt', 'heroShotAlt');
    setText('#watch .btn-label', 'watchTour');

    setText('#ai-title span', 'aiTitle');
    setHtml('.ai-lede', 'aiLede');
    setAttr('.topics', 'aria-label', 'topicsAria');
    setText('.topics [data-topic="plan"] span', 'topicPlan');
    setText('.topics [data-topic="focus"] span', 'topicFocus');
    setText('.topics [data-topic="journal"] span', 'topicJournal');
    setAttr('.conversation', 'aria-label', 'conversationAria');
    document.querySelectorAll('.reply .ai-name').forEach((el) => { el.textContent = t('aiName'); });
    document.querySelectorAll('.reply .ai-badge').forEach((el) => { el.textContent = t('aiBadge'); });

    setHtml('#ai-plan .ask', 'aiPlanAsk');
    const rows = document.querySelectorAll('#ai-plan .schedule > div');
    if (rows[0]) {
      rows[0].querySelector('strong').textContent = t('aiTaskReport');
      rows[0].querySelector('span').textContent = t('aiReportOld');
      rows[0].querySelector('b').textContent = t('aiReportNew');
    }
    if (rows[1]) {
      rows[1].querySelector('strong').textContent = t('aiTaskRun');
      rows[1].querySelector('span').textContent = t('aiRunOld');
      rows[1].querySelector('b').textContent = t('aiRunNew');
    }
    setText('#reject', 'aiReject');
    setText('#approve .btn-label', 'aiApprove');
    setText('#undo .btn-label', 'aiUndo');
    setText('#retry .btn-label', 'aiRetry');

    setText('#ai-focus .ask', 'aiFocusAsk');
    setHtml('#ai-focus .reply > p', 'aiFocusReply');
    const bars = document.querySelectorAll('#ai-focus .focus-bars div');
    if (bars[0]) {
      bars[0].querySelector('.bar-day').textContent = t('aiBarTue');
      bars[0].querySelector('strong').textContent = t('aiBarTueVal');
    }
    if (bars[1]) {
      bars[1].querySelector('.bar-day').textContent = t('aiBarWed');
      bars[1].querySelector('strong').textContent = t('aiBarWedVal');
    }
    setText('#ai-focus summary span', 'aiFocusSummary');
    const logs = document.querySelectorAll('#ai-focus .focus-log');
    if (logs[0]) {
      const spans = logs[0].querySelectorAll('span');
      spans[0].textContent = t('aiLog1Date');
      spans[1].textContent = t('aiLog1Time');
      spans[2].textContent = t('aiLog1Title');
    }
    if (logs[1]) {
      const spans = logs[1].querySelectorAll('span');
      spans[0].textContent = t('aiLog2Date');
      spans[1].textContent = t('aiLog2Time');
      spans[2].textContent = t('aiLog2Title');
    }

    setText('#ai-journal .ask', 'aiJournalAsk');
    setText('#ai-journal .reply > p', 'aiJournalReply');
    const readingItems = document.querySelectorAll('#ai-journal .reading li');
    if (readingItems[0]) readingItems[0].innerHTML = t('aiJournalItem1');
    if (readingItems[1]) readingItems[1].innerHTML = t('aiJournalItem2');
    setText('#ai-journal summary span', 'aiJournalSummary');
    setHtml('#ai-journal blockquote', 'aiJournalQuote');

    setAttr('#features', 'aria-label', 'featuresAria');
    setHtml('#week-title', 'weekTitle');
    setText('article[aria-labelledby="week-title"] .feature-copy p', 'weekDesc');
    setAttr('#week', 'aria-label', 'weekAria');
    const weekHead = document.querySelectorAll('.week-head div');
    const dayNames = t('weekDays');
    weekHead.forEach((el, idx) => {
      if (!el.firstChild || !dayNames[idx]) return;
      el.firstChild.textContent = dayNames[idx];
    });
    setText('.appointment.photos b', 'weekPhotos');
    setText('.appointment.report b', 'weekReport');
    setText('.appointment.review b', 'weekReview');
    setText('#move-event b', 'weekMoveTitle');
    setText('#move-help', 'weekHelp');

    setHtml('#board-title', 'boardTitle');
    setHtml('article[aria-labelledby="board-title"] .feature-copy p', 'boardDesc');
    setAttr('.board', 'aria-label', 'boardAria');
    setText('.lane:has(#pending-tasks) .lane-title', 'lanePending');
    setText('.lane:has(#done-tasks) .lane-title', 'laneDone');
    setAttr('#notes-task', 'aria-label', 'cardNotesAria');
    setHtml('#notes-task b', 'cardNotesHtml');
    setText('#notes-task span', 'cardNotesTag');
    setAttr('#run-task', 'aria-label', 'cardRunAria');
    setText('#run-task b', 'cardRunText');
    setText('#run-task span', 'cardRunTag');
    setAttr('#walk-task', 'aria-label', 'cardWalkAria');
    setText('#walk-task b', 'cardWalkText');
    setText('#walk-task span', 'cardWalkTag');

    setHtml('#focus-title', 'focusTitle');
    setText('article[aria-labelledby="focus-title"] .feature-copy p', 'focusDesc');
    setAttr('.pomodoro', 'aria-label', 'focusAria');
    setText('.focus-target .focus-round', 'focusRound');
    setText('.focus-target .focus-book', 'focusBook');
    setAttr('#focus-time', 'aria-label', 'focusTimeAria');
    setAttr('#reset-focus', 'aria-label', 'focusResetAria');
    setAttr('#reset-focus', 'title', 'focusResetAria');

    setHtml('#export .feature-copy p', 'exportDesc');
    setAttr('.summary-switch', 'aria-label', 'exportSwitchAria');
    setText('[data-summary="daily"]', 'exportDailyBtn');
    setText('[data-summary="weekly"]', 'exportWeeklyBtn');
    setAttr('#summary-daily', 'alt', 'exportDailyAlt');
    setAttr('#summary-weekly', 'alt', 'exportWeeklyAlt');
    setText('#reprint-summary .btn-label', 'printerReprint');
    setAttr('#reprint-summary', 'aria-label', 'printerReprintAria');
    setAttr('#reprint-summary', 'title', 'printerReprintAria');

    setText('#faq-title', 'faqTitle');
    const faqItems = document.querySelectorAll('#faq details');
    const faqPairs = [
      ['faqQ1', 'faqA1'],
      ['faqQ2', 'faqA2'],
      ['faqQ3', 'faqA3'],
      ['faqQ4', 'faqA4'],
    ];
    faqPairs.forEach(([qKey, aKey], idx) => {
      const item = faqItems[idx];
      if (!item) return;
      item.querySelector('summary').textContent = t(qKey);
      item.querySelector('p').textContent = t(aKey);
    });

    setText('.footer-top-label', 'footerTop');

    setText('#mac-title', 'macTitle');
    setText('#mac-help', 'macHelp');
    setAttr('#mac-downloads form button', 'aria-label', 'macCloseAria');
    setText('#mac-arm64 .chip-name', 'macArm');
    setText('#mac-arm64 .chip-status', 'macPending');
    setText('#mac-x64 .chip-name', 'macIntel');
    setText('#mac-x64 .chip-status', 'macPending');

    setAttr('#viewer form button', 'aria-label', 'viewerCloseAria');
    setAttr('#viewer [data-dir="-1"]', 'aria-label', 'viewerPrevAria');
    setAttr('#viewer [data-dir="1"]', 'aria-label', 'viewerNextAria');
    setAttr('#viewer .timeline', 'aria-label', 'viewerTimelineAria');
  }

  function setLang(nextLang, options) {
    const persist = !options || options.persist !== false;
    const normalized = SUPPORTED.has(nextLang) ? nextLang : 'zh';
    currentLang = normalized;
    if (persist) saveLang(normalized);
    applyStaticDom();
    window.dispatchEvent(new CustomEvent('qingzhu:langchange', { detail: { lang: currentLang } }));
  }

  function toggleLang() {
    setLang(currentLang === 'zh' ? 'en' : 'zh', { persist: true });
  }

  const toggle = document.getElementById('lang-toggle');
  if (toggle) toggle.addEventListener('click', toggleLang);

  window.QingzhuI18n = {
    getLang: () => currentLang,
    setLang,
    toggleLang,
    t,
    formatList,
  };

  applyStaticDom();
})();
