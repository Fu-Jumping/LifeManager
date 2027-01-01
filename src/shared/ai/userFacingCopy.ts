export interface ToolUserCopyMeta {
  label: string;
  progress: string;
  done: string;
  /** 处于 awaiting_approval（等待用户点击确认）时的展示文案，严禁使用已完成过去式。 */
  pending?: string;
}

export const COLLECTION_LABELS: Readonly<Record<string, string>> = {
  tasks: '待办任务',
  habits: '习惯',
  habitRecords: '习惯打卡记录',
  dietRecords: '饮食记录',
  waterRecords: '饮水记录',
  sleepRecords: '睡眠记录',
  focusLogs: '专注记录',
  journals: '日记',
  weeklyReviews: '周回顾',
  countdowns: '倒计时',
  courses: '课程',
  courseExceptions: '调停课安排',
  semesters: '学期',
  notes: '本地笔记',
  progressRecords: '项目进度',
  taskOccurrences: '周期任务单日实例',
  dietFavorites: '饮食常吃收藏',
  reflectionLetters: '每周回顾信',
  settings: '应用设置',
  aiChatMessages: '对话历史',
  exportArtifacts: '导出的总结图片',
};

export const SKILL_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  // 6 套规范核心技能
  'capture-and-triage': '多域记事与日结',
  'planning-and-study': '排期规划与学业陪跑',
  'reflection-and-insights': '周期复盘与生活洞察',
  'notes-knowledge-curator': '笔记检索与整理',
  'local-recall': '本地记录回看',
  'emotional-support': '情绪陪伴',
};

export const TOOL_COPY_META: Readonly<Record<string, ToolUserCopyMeta>> = {
  // 只读检索与分析
  'records.query': {
    label: '查看个人记录',
    progress: '正在查看你的本地记录…',
    done: '查看了你的本地记录',
  },
  'records.search_fulltext': {
    label: '搜索历史记录',
    progress: '正在搜索你的历史记录…',
    done: '搜索了你的历史记录',
  },
  'journal.read_range': {
    label: '回看近期日记',
    progress: '正在翻看你的历史日记…',
    done: '翻看了你的历史日记',
  },
  'context.get_daily_snapshot': {
    label: '核对当日安排',
    progress: '正在核对当天的日程与状态…',
    done: '核对了当天的日程与状态',
  },
  'memory.search': {
    label: '回忆过往信息',
    progress: '正在回忆以前记住的信息…',
    done: '查看了长期记忆与个人画像',
  },
  'profile.get': {
    label: '查看个人画像',
    progress: '正在查看你的个人画像…',
    done: '查看了你的个人画像',
  },
  'web.search': {
    label: '联网查找资料',
    progress: '正在联网查找参考资料…',
    done: '联网查找了参考资料',
  },
  'planning.get_energy_budget': {
    label: '测算精力与空闲时间',
    progress: '正在测算今日精力与空闲时间…',
    done: '测算了今日精力与空闲时间',
  },
  'patterns.correlate': {
    label: '分析作息与状态规律',
    progress: '正在梳理近期的生活规律…',
    done: '梳理了近期的生活规律',
  },
  'skills.load': {
    label: '准备回复方法',
    progress: '正在准备合适的处理方式…',
    done: '准备好了对应的处理方式',
  },
  'skills.read_reference': {
    label: '查看排版示例',
    progress: '正在参考回复格式示例…',
    done: '参考了回复格式示例',
  },
  'tools.load_extra': {
    label: '按需加载扩展能力',
    progress: '正在准备相关扩展操作…',
    done: '已加载所需扩展操作',
  },
  'ui.ask_clarification': {
    label: '向你确认',
    progress: '正在整理需要你确认的问题…',
    done: '已向你发起确认提问',
  },

  // 笔记工作区
  'notes.list_tree': {
    label: '浏览笔记目录',
    progress: '正在浏览你的笔记目录…',
    done: '浏览了你的笔记目录',
  },
  'notes.search': {
    label: '搜索笔记内容',
    progress: '正在搜索你的笔记…',
    done: '搜索了你的笔记内容',
  },
  'notes.read': {
    label: '查看笔记内容',
    progress: '正在查看这篇笔记…',
    done: '查看了笔记内容',
  },
  'notes.create_note': {
    label: '准备新建笔记',
    progress: '正在准备新建笔记…',
    done: '新建了笔记',
    pending: '准备好了新建笔记确认卡片',
  },
  'notes.append_to_note': {
    label: '准备补充笔记',
    progress: '正在准备补充笔记内容…',
    done: '补充了笔记内容',
    pending: '准备好了补充笔记确认卡片',
  },
  'notes.update_note': {
    label: '准备修改笔记',
    progress: '正在准备修改笔记内容…',
    done: '修改了笔记内容',
    pending: '准备好了修改笔记确认卡片',
  },

  // 记忆与画像
  'memory.save_fact': {
    label: '记下个人信息',
    progress: '正在记下你的相关信息…',
    done: '记下了一条个人信息',
  },
  'memory.save_commitment': {
    label: '记下温和约定',
    progress: '正在记下这条温和约定…',
    done: '记下了一条温和约定',
  },
  'memory.list_commitments': {
    label: '查看温和约定',
    progress: '正在查看你的温和约定…',
    done: '查看了你的温和约定',
  },
  'memory.forget': {
    label: '准备忘记记忆',
    progress: '正在准备忘记这条记忆…',
    done: '忘记了这条记忆',
    pending: '准备好了忘记记忆确认卡片',
  },
  'profile.propose_update': {
    label: '提交个人画像建议',
    progress: '正在提交个人画像更新建议…',
    done: '提交了个人画像更新建议',
  },

  // 写入与修改
  'task.create': {
    label: '创建待办任务',
    progress: '正在创建待办任务…',
    done: '创建了待办任务',
  },
  'task.updateFields': {
    label: '修改待办',
    progress: '正在修改待办任务…',
    done: '更新了待办内容',
    pending: '准备好了修改待办确认卡片',
  },
  'task.markStatus': {
    label: '更新待办状态',
    progress: '正在更新待办完成状态…',
    done: '更新了待办完成状态',
  },
  'task.softDelete': {
    label: '准备删除待办',
    progress: '正在准备删除待办任务…',
    done: '删除了待办任务',
    pending: '准备好了删除待办确认卡片',
  },
  'tasks.batch_reschedule': {
    label: '准备调整多个待办日期',
    progress: '正在准备调整多个待办日期…',
    done: '调整了多个待办日期',
    pending: '准备好了批量改期确认卡片',
  },
  'tasks.batch_update': {
    label: '准备批量修改待办',
    progress: '正在准备批量修改待办…',
    done: '批量更新了待办任务',
    pending: '准备好了批量修改确认卡片',
  },
  'sleep.upsert': {
    label: '记录睡眠',
    progress: '正在记录睡眠时间…',
    done: '记录了睡眠时间',
    pending: '准备好了更新睡眠记录确认卡片',
  },
  'sleep.softDelete': {
    label: '准备删除睡眠记录',
    progress: '正在准备删除睡眠记录…',
    done: '删除了睡眠记录',
    pending: '准备好了删除睡眠确认卡片',
  },
  'diet.create': {
    label: '记录饮食',
    progress: '正在记录饮食内容…',
    done: '记录了饮食内容',
  },
  'diet.update': {
    label: '修改饮食记录',
    progress: '正在修改饮食记录…',
    done: '更新了饮食记录',
  },
  'diet.softDelete': {
    label: '准备删除饮食记录',
    progress: '正在准备删除饮食记录…',
    done: '删除了饮食记录',
    pending: '准备好了删除饮食确认卡片',
  },
  'water.setAmount': {
    label: '记录饮水',
    progress: '正在记录今日饮水…',
    done: '记录了今日饮水',
  },
  'water.softDeleteIntake': {
    label: '删除单笔饮水',
    progress: '正在准备删除这笔饮水记录…',
    done: '删除了指定的饮水记录',
    pending: '准备好了删除饮水记录确认卡片',
  },
  'habit.create': {
    label: '创建习惯',
    progress: '正在创建新习惯…',
    done: '创建了新习惯',
  },
  'habit.checkIn': {
    label: '习惯打卡',
    progress: '正在完成习惯打卡…',
    done: '完成了习惯打卡',
  },
  'habit.archive': {
    label: '准备归档习惯',
    progress: '正在准备归档习惯…',
    done: '归档了该习惯',
    pending: '准备好了归档习惯确认卡片',
  },
  'focusLog.create': {
    label: '记录专注时段',
    progress: '正在记录专注时长…',
    done: '记录了专注时段',
  },
  'focusLog.delete': {
    label: '准备删除专注记录',
    progress: '正在准备删除专注记录…',
    done: '删除了专注记录',
    pending: '准备好了删除专注确认卡片',
  },
  'journal.appendDailySummary': {
    label: '补充每日总结',
    progress: '正在记入每日总结…',
    done: '记入了每日总结',
  },
  'journal.replaceDay': {
    label: '准备替换每日总结',
    progress: '正在准备更新每日总结…',
    done: '更新了每日总结',
    pending: '准备好了替换日记确认卡片',
  },
  'weeklyReview.append': {
    label: '补充周回顾',
    progress: '正在补充周回顾…',
    done: '补充了周回顾',
  },
  'weeklyReview.replace': {
    label: '准备替换周回顾',
    progress: '正在准备替换周回顾…',
    done: '更新了周回顾',
    pending: '准备好了替换周回顾确认卡片',
  },
  'weeklyReview.softDelete': {
    label: '准备删除周回顾',
    progress: '正在准备删除周回顾…',
    done: '删除了周回顾',
    pending: '准备好了删除周回顾确认卡片',
  },
  'course.upsert': {
    label: '维护课程信息',
    progress: '正在整理课程信息…',
    done: '整理了课程信息',
    pending: '准备好了更新课程信息确认卡片',
  },
  'course.softDelete': {
    label: '准备删除课程',
    progress: '正在准备删除课程…',
    done: '删除了课程安排',
    pending: '准备好了删除课程确认卡片',
  },
  'course.setException': {
    label: '准备设置调课或停课',
    progress: '正在准备调课或停课安排…',
    done: '更新了调课或停课安排',
    pending: '准备好了课程变动确认卡片',
  },
  'semester.upsert': {
    label: '更新学期安排',
    progress: '正在准备更新学期日期设置…',
    done: '更新了学期日期设置',
    pending: '准备好了更新学期设置确认卡片',
  },
  'countdown.upsert': {
    label: '更新倒计时',
    progress: '正在更新倒计时…',
    done: '更新了倒计时',
  },
  'countdown.softDelete': {
    label: '准备删除倒计时',
    progress: '正在准备删除倒计时…',
    done: '删除了倒计时',
    pending: '准备好了删除倒计时确认卡片',
  },
  'progress.log': {
    label: '记录项目进度',
    progress: '正在更新项目进度…',
    done: '更新了项目进度',
  },

  // 补齐对等只读、笔记、专注控制、记忆与全业务域写入工具
  'reflectionLetters.list': {
    label: '查看每周回顾信',
    progress: '正在查看每周回顾信…',
    done: '查看了每周回顾信',
  },
  'dietFavorites.list': {
    label: '查看饮食常吃收藏',
    progress: '正在查看饮食常吃收藏…',
    done: '查看了饮食常吃收藏',
  },
  'settings.get_public': {
    label: '查看应用基础设置',
    progress: '正在查看应用公开设置…',
    done: '查看了应用基础设置',
  },
  'focus.get_live_snapshot': {
    label: '查看专注计时状态',
    progress: '正在查看当前专注计时器状态…',
    done: '获取了当前专注状态',
  },
  'taskOccurrences.list': {
    label: '查看周期任务单日实例',
    progress: '正在查看周期任务单日记录…',
    done: '查看了周期任务单日记录',
  },
  'memory.audit_list': {
    label: '查看记忆变更历史',
    progress: '正在查看记忆变更历史…',
    done: '查看了记忆变更历史',
  },
  'chat.search_history': {
    label: '检索历史对话',
    progress: '正在检索历史对话记录…',
    done: '检索了历史对话记录',
  },
  'notes.meta_get': {
    label: '查看笔记标签与星标',
    progress: '正在读取笔记标签与星标信息…',
    done: '读取了笔记标签与星标',
  },
  'notes.meta_set': {
    label: '设置笔记标签与星标',
    progress: '正在更新笔记标签与星标…',
    done: '更新了笔记标签与星标',
    pending: '准备好了笔记标签与星标确认卡片',
  },
  'notes.create_dir': {
    label: '新建笔记文件夹',
    progress: '正在准备创建笔记文件夹…',
    done: '创建了笔记文件夹',
    pending: '准备好了新建笔记文件夹确认卡片',
  },
  'notes.rename': {
    label: '重命名笔记或文件夹',
    progress: '正在准备重命名笔记或文件夹…',
    done: '重命名了笔记或文件夹',
    pending: '准备好了重命名笔记确认卡片',
  },
  'notes.move': {
    label: '移动笔记或文件夹',
    progress: '正在准备移动笔记或文件夹…',
    done: '移动了笔记或文件夹',
    pending: '准备好了移动笔记确认卡片',
  },
  'notes.soft_delete': {
    label: '删除笔记或文件夹',
    progress: '正在准备删除笔记或文件夹…',
    done: '已将笔记移入回收目录',
    pending: '准备好了删除笔记确认卡片',
  },
  'notes.restore': {
    label: '恢复已删除笔记',
    progress: '正在准备从回收目录恢复笔记…',
    done: '恢复了已删除笔记',
    pending: '准备好了恢复笔记确认卡片',
  },
  'focus.start': {
    label: '启动专注计时',
    progress: '正在启动专注计时器…',
    done: '启动了专注计时器',
  },
  'focus.pause': {
    label: '暂停专注计时',
    progress: '正在暂停专注计时器…',
    done: '暂停了专注计时器',
  },
  'focus.resume': {
    label: '继续专注计时',
    progress: '正在恢复专注计时器…',
    done: '恢复了专注计时器',
  },
  'focus.stop': {
    label: '结束专注计时',
    progress: '正在停止专注计时器…',
    done: '停止了专注计时器',
  },
  'focus.set_idle_preview': {
    label: '设置专注预设',
    progress: '正在更新专注计时预设…',
    done: '更新了专注计时预设',
  },
  'focus.floating_control': {
    label: '控制专注悬浮窗',
    progress: '正在调整专注悬浮窗…',
    done: '完成了专注悬浮窗调整',
  },
  'memory.update': {
    label: '更新长期记忆',
    progress: '正在准备更新长期记忆条目…',
    done: '更新了长期记忆条目',
    pending: '准备好了更新记忆确认卡片',
  },
  'memory.consolidate': {
    label: '整理长期记忆',
    progress: '正在整理与归纳近期记忆…',
    done: '完成了近期记忆整理',
  },
  'task.restore': {
    label: '恢复已删除任务',
    progress: '正在恢复已删除的任务…',
    done: '恢复了已删除的任务',
  },
  'taskOccurrence.upsert': {
    label: '调整周期任务单日实例',
    progress: '正在更新周期任务单日实例…',
    done: '更新了周期任务单日实例',
  },
  'taskProgress.set_status': {
    label: '调整项目任务状态',
    progress: '正在调整项目任务状态…',
    done: '调整了项目任务状态',
  },
  'taskProgress.soft_delete': {
    label: '准备删除项目进度记录',
    progress: '正在准备删除项目进度记录…',
    done: '删除了项目进度记录',
    pending: '准备好了删除项目进度记录确认卡片',
  },
  'focusLog.replace': {
    label: '修改专注记录',
    progress: '正在准备更新专注记录…',
    done: '更新了专注记录',
    pending: '准备好了修改专注记录确认卡片',
  },
  'focusLog.restore': {
    label: '恢复专注记录',
    progress: '正在恢复已删除的专注记录…',
    done: '恢复了专注记录',
  },
  'habit.update': {
    label: '修改习惯设置',
    progress: '正在更新习惯设置…',
    done: '更新了习惯设置',
    pending: '准备好了修改习惯设置确认卡片',
  },
  'habitRecord.soft_delete': {
    label: '撤销习惯打卡记录',
    progress: '正在准备撤销习惯打卡记录…',
    done: '撤销了习惯打卡记录',
    pending: '准备好了撤销习惯打卡确认卡片',
  },
  'dietFavorite.upsert': {
    label: '保存饮食常吃收藏',
    progress: '正在保存饮食常吃收藏…',
    done: '保存了饮食常吃收藏',
  },
  'dietFavorite.soft_delete': {
    label: '删除饮食常吃收藏',
    progress: '正在准备删除饮食常吃收藏…',
    done: '删除了饮食常吃收藏',
    pending: '准备好了删除饮食收藏确认卡片',
  },
  'water.set_goal': {
    label: '调整每日饮水目标',
    progress: '正在更新每日饮水目标…',
    done: '更新了每日饮水目标',
  },
  'water.restore_intake': {
    label: '恢复饮水记录',
    progress: '正在恢复被删除的饮水记录…',
    done: '恢复了饮水记录',
  },
  'sleep.batch_upsert': {
    label: '批量保存睡眠记录',
    progress: '正在批量保存睡眠记录…',
    done: '批量保存了睡眠记录',
    pending: '准备好了批量保存睡眠确认卡片',
  },
  'semester.soft_delete': {
    label: '删除学期设置',
    progress: '正在准备删除学期设置…',
    done: '删除了学期设置',
    pending: '准备好了删除学期确认卡片',
  },
  'courseException.soft_delete': {
    label: '删除课程例外安排',
    progress: '正在准备删除课程例外安排…',
    done: '删除了课程例外安排',
    pending: '准备好了删除调停课确认卡片',
  },
  'journal.update_meta': {
    label: '更新日记心情与星标',
    progress: '正在更新日记心情与星标…',
    done: '更新了日记心情与星标',
  },
  'reflectionLetter.generate_or_save': {
    label: '生成或保存每周回顾信',
    progress: '正在生成或保存每周回顾信…',
    done: '保存了每周回顾信',
  },
  'reflectionLetter.act': {
    label: '处理回顾信行动建议',
    progress: '正在更新回顾信行动建议状态…',
    done: '更新了回顾信行动建议状态',
  },
  'reflectionLetter.soft_delete': {
    label: '删除每周回顾信',
    progress: '正在准备删除每周回顾信…',
    done: '删除了每周回顾信',
    pending: '准备好了删除回顾信确认卡片',
  },
  'settings.update_public': {
    label: '更新应用公开设置',
    progress: '正在更新应用基础设置…',
    done: '更新了应用基础设置',
    pending: '准备好了更新应用设置确认卡片',
  },
  'summary.get_export_payload': {
    label: '整理总结数据',
    progress: '正在整理对应周期的总结数据…',
    done: '整理了对应周期的总结数据',
  },
  'summary.export_image': {
    label: '导出总结图片',
    progress: '正在渲染并导出总结图片…',
    done: '导出了总结图片',
    pending: '准备好了导出总结图片确认卡片',
  },

  // 高风险禁止类守卫操作
  'records.hard_delete': {
    label: '彻底清除数据',
    progress: '正在核查操作安全边界…',
    done: '已拦截高风险数据清除操作',
  },
  'tasks.hard_delete': {
    label: '彻底删除待办任务',
    progress: '正在核查操作安全边界…',
    done: '已拦截高风险彻底删除待办操作',
  },
  'system.clear_all': {
    label: '清空全部应用数据',
    progress: '正在核查操作安全边界…',
    done: '已拦截高风险清空数据操作',
  },
  'db.clear_all': {
    label: '清空数据库数据',
    progress: '正在核查操作安全边界…',
    done: '已拦截高风险清空数据库操作',
  },
  'settings.api_key': {
    label: '修改接口密钥设置',
    progress: '正在核查操作安全边界…',
    done: '已拦截敏感密钥修改操作',
  },
  'settings.privacy': {
    label: '修改隐私安全设置',
    progress: '正在核查操作安全边界…',
    done: '已拦截隐私安全修改操作',
  },

  // 历史测试别名
  read_tasks: {
    label: '查看待办任务',
    progress: '正在查看你的待办任务…',
    done: '查看了你的待办任务',
  },
  'tasks.list': {
    label: '查看待办任务',
    progress: '正在查看你的待办任务…',
    done: '查看了你的待办任务',
  },
};

export const PROFILE_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  wellness: '作息与健康',
  sleep: '作息睡眠',
  rhythm: '节奏作息',
  study: '学习节奏',
  focus: '专注习惯',
  work: '工作风格',
  habit: '日常习惯',
  diet: '饮食偏好',
  personal: '个人偏好',
  preferences: '个人偏好',
  identity: '基础信息',
  communication: '沟通偏好',
  goals: '阶段目标',
  constraints: '固定限制',
  general: '通用',
};

export const PROFILE_FIELD_LABELS: Readonly<Record<string, string>> = {
  wake_target: '目标起床时间',
  sleep_target: '目标入睡时间',
  study_peak: '高效学习时段',
  study_peak_hours: '高效学习时段',
  focus_peak_hours: '高效专注时段',
  preferred_name: '常用称呼',
  nickname: '常用称呼',
  communication_style: '沟通风格',
  communication_preference: '沟通偏好',
  caffeine_habit: '咖啡因习惯',
  diet_allergies: '饮食忌口',
  diet_restrictions: '饮食忌口',
  food_allergies: '食物过敏',
  diet_preference: '饮食偏好',
  current_focus: '近期重心',
  goal_focus: '近期目标',
  hydration_target: '每日饮水目标',
  water_target: '每日饮水目标',
  exercise_routine: '运动习惯',
  commute_schedule: '通勤作息',
  study_preference: '学习偏好',
  learning_style: '学习方式',
  sleep_schedule: '作息习惯',
  sleep_habit: '睡眠习惯',
  work_schedule: '作息安排',
  daily_routine: '日常作息',
  focus_preference: '专注偏好',
  reading_preference: '阅读偏好',
  writing_style: '表达偏好',
  study_goal: '学习目标',
  stress_triggers: '压力来源',
  relaxation_preference: '放松方式',
};

export const TASK_FIELD_LABELS: Readonly<Record<string, string>> = {
  title: '标题',
  description: '备注说明',
  planDate: '计划日期',
  startDate: '开始日期',
  endDate: '结束日期',
  dateMode: '日期方式',
  recurringRule: '重复规则',
  progressConfig: '进度配置',
  projectKind: '项目类型',
  estimatedTime: '预计耗时',
  startTime: '开始时间',
  endTime: '结束时间',
  color: '颜色',
  scene: '场景分类',
  quadrant: '优先级',
  status: '完成状态',
  isDailyPlan: '今日计划状态',
};

export const TASK_STATUS_LABELS: Readonly<Record<string, string>> = {
  todo: '待办',
  blocked: '受阻',
  in_review: '待复核',
  completed: '已完成',
};

export const COURSE_EXCEPTION_ACTION_LABELS: Readonly<Record<string, string>> = {
  cancel: '停课',
  modify: '调课',
  note: '课程备注',
};

export const ENERGY_LEVEL_LABELS: Readonly<Record<string, string>> = {
  high: '充沛',
  normal: '平稳',
  low: '偏低',
  unknown: '待记录',
};

export const MEMORY_DOMAIN_LABELS: Readonly<Record<string, string>> = {
  study: '学习',
  sleep: '睡眠',
  diet: '饮食',
  preference: '偏好',
  life: '生活',
  wellness: '健康',
  work: '工作',
};

export const HABIT_TYPE_LABELS: Readonly<Record<string, string>> = {
  boolean: '打钩',
  count: '计数',
  time: '计时',
};

export const CHART_XKEY_LABELS: Readonly<Record<string, string>> = {
  date: '日期',
  day: '日期',
  week: '周次',
  month: '月份',
  time: '时间',
  hour: '时段',
};

export const PENDING_RUN_STATUS_LABELS: Readonly<Record<string, string>> = {
  resumed: '已确认执行',
  rejected: '已取消',
  expired: '已过期',
  superseded: '已由新对话替代',
  pending: '等待确认中',
};

export const MEMORY_ERROR_REASON_MESSAGES: Readonly<Record<string, string>> = {
  unavailable: '个人画像与记忆功能尚未准备好，请稍后再试。',
  not_found: '未找到对应的记录或更新建议，可能已经处理过。',
  already_resolved: '这条更新建议已经处理过了。',
  locked: '这项个人画像已锁定，如需改动请先解除锁定。',
  cooldown: '这项更新建议不久前刚暂缓过，近期不再重复提示。',
  already_pending: '这条更新建议已经在待确认列表中了。',
  permission_denied: '这项内容当前设为不向 AI 公开，暂不支持改动。',
};

export const SOFT_COMMITMENT_STATUS_LABELS: Readonly<Record<string, string>> = {
  recently_met: '近期已达成',
  due_soon: '临近窗口',
  gentle_nudge: '温和轻提醒',
  active: '温和进行中',
};

export const CORRELATION_STRENGTH_LABELS: Readonly<Record<string, string>> = {
  strong: '关联较明显',
  moderate: '存在一定关联',
  weak: '关联较弱',
  negligible: '暂无明显关联',
};

export const CORRELATION_DIRECTION_LABELS: Readonly<Record<string, string>> = {
  positive: '同向变化',
  negative: '反向变化',
  neutral: '趋势平缓',
};

export const EMOTION_LEVEL_LABELS: Readonly<Record<string, string>> = {
  neutral: '平静',
  stressed: '压力偏大',
  distressed: '情绪低落',
  crisis: '需要即时关怀',
};

export const WEB_SEARCH_STATUS_LABELS: Readonly<Record<string, string>> = {
  searched: '已完成搜索',
  disabled: '未开启联网搜索',
  unavailable: '联网搜索暂不可用',
  error: '联网搜索未能成功',
  cancelled: '已取消联网搜索',
};

const KEBAB_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+){1,}$/;
const TECHNICAL_IDENTIFIER_KEY_REGEX =
  /^(?:[a-z][a-z0-9]*(?:[_-][a-z0-9]+)+|[a-z]+[A-Z][a-zA-Z0-9]*|[a-z0-9_]+)$/u;
const HAS_CJK_REGEX = /[\u4e00-\u9fff]/;
const IPC_PREFIX_REGEX = /Error invoking remote method '[^']+':\s*(?:Error:\s*)?/gi;
const CAMEL_CASE_IDENTIFIER_REGEX = /\b[a-z]+[A-Z][A-Za-z0-9]*\b/;
const SNAKE_CASE_IDENTIFIER_REGEX = /\b[a-z][a-z0-9]*_[a-z0-9_]+\b/i;
const DOT_IDENTIFIER_REGEX = /\b[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*\b/;
const FUNCTION_CALL_SYNTAX_REGEX = /\b[A-Za-z_][A-Za-z0-9_]*\s*\(/;

export const stripIpcErrorPrefix = (text: string): string =>
  typeof text === 'string' ? text.replace(IPC_PREFIX_REGEX, '') : '';

/** 面向前端与主进程流式润色共享的敏感密钥/令牌前缀清单（A-LP-15）。 */
export const SHARED_SECRET_TOKEN_PREFIXES = [
  'Bearer',
  'Basic',
  'eyJ',
  'sk-',
  'ds-',
  'sk_live_',
  'sk_test_',
  'tvly-',
  'AIza',
  'ghp_',
  'gho_',
  'ghu_',
  'ghs_',
  'ghr_',
  'AKIA',
  'nvapi-',
  'gsk_',
  'xai-',
  'hf_',
  'pplx-',
] as const;

export const SHARED_SECRET_VENDOR_PATTERN_SOURCES: readonly string[] = [
  'eyJ[A-Za-z0-9_-]{6,}\\.[A-Za-z0-9_-]{6,}\\.[A-Za-z0-9_-]{6,}(?![A-Za-z0-9_-])',
  '(?:sk-|ds-)[A-Za-z0-9_-]{8,}',
  'sk_(?:live|test)_[A-Za-z0-9_-]{10,}',
  'tvly-[A-Za-z0-9_-]{8,}',
  'AIza[A-Za-z0-9_-]{16,}',
  'gh[pousr]_[A-Za-z0-9_]{16,}',
  'AKIA[0-9A-Z]{16}',
  'nvapi-[A-Za-z0-9_-]{12,}',
  'gsk_[A-Za-z0-9_-]{12,}',
  'xai-[A-Za-z0-9_-]{12,}',
  'hf_[A-Za-z0-9_-]{12,}',
  'pplx-[A-Za-z0-9_-]{12,}',
];

export const SENSITIVE_CREDENTIAL_DETECT_REGEXES: readonly RegExp[] = [
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/i,
  /[?&](?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|key|password)=[^&\s"'<>）)]+/i,
  /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|client_secret|password)\s*[:=]\s*[^\s,;，；"'<>）)]+/i,
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/,
  /(?<![A-Za-z0-9])(?:sk-|ds-)[A-Za-z0-9_-]{8,}/,
  /(?<![A-Za-z0-9])sk_(?:live|test)_[A-Za-z0-9_-]{10,}/,
  /(?<![A-Za-z0-9])tvly-[A-Za-z0-9_-]{8,}/,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{16,}/,
  /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]{16,}/,
  /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}/,
  /(?<![A-Za-z0-9])nvapi-[A-Za-z0-9_-]{12,}/,
  /(?<![A-Za-z0-9])gsk_[A-Za-z0-9_-]{12,}/,
  /(?<![A-Za-z0-9])xai-[A-Za-z0-9_-]{12,}/,
  /(?<![A-Za-z0-9])hf_[A-Za-z0-9_-]{12,}/,
  /(?<![A-Za-z0-9])pplx-[A-Za-z0-9_-]{12,}/,
];

export const SENSITIVE_PATH_DETECT_REGEXES: readonly RegExp[] = [
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>|*?`）)，。；,;]+/,
  /(?<![A-Za-z0-9\\])\\\\[^\s\\"'<>|*?`）)，。；,;]+\\[^\s"'<>|*?`）)，。；,;]+/,
  /(?<![A-Za-z0-9_.:/-])\/(?:Users|home|tmp|var|Volumes|private\/var|private\/tmp|etc|root|opt)\/[^\s"'<>`）)，。；,;]+/,
  /(?<![A-Za-z0-9_.:/-])(?:\.\.?[\\/][^\s"'<>|*?`）)，。；,;]+|(?:Notes|Journals|Documents|backups|electron|src|node_modules)[\\/][^\s"'<>|*?`）)，。；,;]+)/,
];

export const containsSensitiveCredentialOrPath = (text?: string | null): boolean => {
  if (!text) {
    return false;
  }
  return (
    SENSITIVE_CREDENTIAL_DETECT_REGEXES.some((pattern) => pattern.test(text))
    || SENSITIVE_PATH_DETECT_REGEXES.some((pattern) => pattern.test(text))
  );
};

/**
 * 面向用户展示前对凭据、口令与本机绝对/相对路径做统一脱敏掩码（AI-037 / A-TL-09）。
 * 适用于工具摘要、上下文摘要、操作汇总等需要保留其余中文语义的场景。
 */
export const redactSensitiveText = (text: string): string => {
  if (!text) {
    return text;
  }
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [已隐藏凭据]')
    .replace(
      /([?&](?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|key|password)=)[^&\s"'<>）)]+/gi,
      '$1[已隐藏]',
    )
    .replace(
      /(?<![?&])\b((?:api[_-]?key|access[_-]?token|auth[_-]?token|client_secret|password)\s*[:=]\s*)(?!\[已隐藏)[^\s&,;，；"'<>）)]+/gi,
      '$1[已隐藏凭据]',
    )
    .replace(/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])(?:sk-|ds-)[A-Za-z0-9_-]{8,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])sk_(?:live|test)_[A-Za-z0-9_-]{10,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])tvly-[A-Za-z0-9_-]{8,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{16,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]{16,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])nvapi-[A-Za-z0-9_-]{12,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])gsk_[A-Za-z0-9_-]{12,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])xai-[A-Za-z0-9_-]{12,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])hf_[A-Za-z0-9_-]{12,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])pplx-[A-Za-z0-9_-]{12,}/g, '[已隐藏凭据]')
    .replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>|*?`）)，。；,;]+/g, '[本地路径]')
    .replace(/(?<![A-Za-z0-9\\])\\\\[^\s\\"'<>|*?`）)，。；,;]+\\[^\s"'<>|*?`）)，。；,;]+/g, '[本地路径]')
    .replace(/(?<![A-Za-z0-9_.:/-])\/(?:Users|home|tmp|var|Volumes|private\/var|private\/tmp|etc|root|opt)\/[^\s"'<>`）)，。；,;]+/g, '[本地路径]')
    .replace(/(?<![A-Za-z0-9_.:/-])(?:\.\.?[\\/][^\s"'<>|*?`）)，。；,;]+|(?:Notes|Journals|Documents|backups|electron|src|node_modules)[\\/][^\s"'<>|*?`）)，。；,;]+)/g, '[本地路径]');
};

export const USER_VISIBLE_TECHNICAL_LEAK_REGEXES: readonly RegExp[] = [
  ...SENSITIVE_CREDENTIAL_DETECT_REGEXES,
  ...SENSITIVE_PATH_DETECT_REGEXES,
  /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|client_secret)\b/i,
  /\bversion_mismatch\b/i,
  /\bcontent_hash_mismatch\b/i,
  /\bmissing_or_deleted\b/i,
  /\bcreated_concurrently\b/i,
  /\b(?:OCC|HITL|SQLite|FTS5)\b/i,
  /\bSQLITE_[A-Z0-9_]+\b/i,
  /Error invoking remote method/i,
  /\b(?:ENOENT|EACCES|EPERM|EBUSY|ENOSPC|EROFS|EXDEV|EISDIR|ENOTDIR)\b/,
  /\b(?:tasks|habits|habitRecords|dietRecords|waterRecords|sleepRecords|focusLogs|journals|weeklyReviews|countdowns|courses|courseExceptions|semesters|progressRecords|taskOccurrences|dietFavorites|reflectionLetters|aiChatMessages)\b(?::[a-z0-9_-]+)?/,
  /\b(?:wake_target|study_peak(?:_hours)?|sleep_target|study_preference|learning_style|sleep_schedule|work_schedule|diet_restrictions|food_allergies|focus_preference|reading_preference|goal_focus|communication_preference)\b/,
  /\b(?:capture-and-triage|planning-and-study|reflection-and-insights|academic-coaching|brain-dump-triage|daily-checkin-and-closing|diary-deep-analysis|emotional-support|focus-session-coach|health-and-rhythm-detective|local-recall|memory-and-profile-steward|notes-knowledge-curator|output-formatting-aesthetics|periodic-reflection|project-and-milestone-coaching|quick-capture-organizer|task-and-energy-planning)\b/,
  /\b(?:user_locked|user_edited|ai_inferred|excluded_from_ai|local_only)\b/,
  /\b(?:summary_list|full_entries|recently_met|due_soon|gentle_nudge|distressed|crisis)\b/,
  /\bTier\s*[ABC0]\b/i,
  /(?<![-/])\b(?:task|tasks|sleep|diet|dietFavorite|dietFavorites|water|habit|habitRecord|focus|focusLog|journal|weeklyReview|course|courseException|semester|countdown|progress|taskProgress|taskOccurrence|taskOccurrences|reflectionLetter|reflectionLetters|memory|profile|notes|records|context|planning|patterns|skills|tools|settings|chat|web|system|companion|schedule|notifications)\.(?!md\b|markdown\b|txt\b|pdf\b|png\b|jpg\b|jpeg\b|gif\b|webp\b|svg\b|csv\b|json\b|yaml\b|yml\b|docx?\b|xlsx?\b|pptx?\b)[a-zA-Z_][a-zA-Z0-9_]*/,
  /\b(?:relativePath|sourcePath|targetPath|trashId|taskId|recordId|habitId|courseId|semesterId|countdownId|letterId|memoryId|intakeId|fieldKey|proposedValue|bedtime|bedTime|wakeTime|startTime|endTime|planDate|startDate|endDate|dateMode|dateRange|progressConfig|projectKind|currentCount|recurringRule|includeTrash|bogusField|weekStart|weekEnd|sourceType|sourceId|searchReplace|oldText|newText|sortBy|sortOrder|actionStatus|settingsPatch|customMinutes|initialTimeSeconds|sleepLatencyMinutes|nightAwakenings|wakeEnergy|healthScore|mealType|appendText|lifeLog|targetDate|totalWeeks|isDailyPlan|estimatedTime|targetTable)\b/,
  /操作参数包含不支持的字段|请改用受支持的参数|请先调用/,
  /(?:\b[a-z]+[A-Z][A-Za-z0-9]*\b|\b[a-z][a-z0-9]*_[a-z0-9_]+\b).{0,16}(?:必须|缺少|无效|仅支持|不支持|不能为空|格式|提供|传入|参数|字段)/,
  /(?:缺少(?:有效的?)?|无效的?|不支持的?|必须提供|请提供|请传入)\s*(?:\b[a-z]+[A-Z][A-Za-z0-9]*\b|\b[a-z][a-z0-9]*_[a-z0-9_]+\b)/,
  /(?:^|[\s，,。：:（(])[a-z][a-zA-Z0-9_./-]{1,28}\s*(?:必须(?:为|是|提供|大于|小于|包含)|仅支持|值无效|不能为空)/,
  /(?:缺少(?:有效的?)?|必须提供)\s*[a-z][a-zA-Z0-9_./-]{1,28}(?:[\s，,。：:）)]|$)/,
  /\b[A-Za-z_][A-Za-z0-9_.]*\(\s*\{/,
  /\bnetwork:[a-z-]+/i,
  /数据分级\s*S1/,
  /参数：\s*\{/,
  /审计日志|检索索引|降级扫描|哈希不一致/,
];

export const formatCollectionDisplayName = (collection?: string | null): string => {
  const key = typeof collection === 'string' ? collection.trim() : '';
  return COLLECTION_LABELS[key] ?? '相关记录';
};

export const formatSkillDisplayName = (slugOrTitle?: string | null): string => {
  const value = typeof slugOrTitle === 'string' ? slugOrTitle.trim() : '';
  if (!value) {
    return '专业辅助能力';
  }
  if (SKILL_DISPLAY_LABELS[value]) {
    return SKILL_DISPLAY_LABELS[value];
  }
  if (HAS_CJK_REGEX.test(value) && !KEBAB_SLUG_REGEX.test(value)) {
    return value;
  }
  return '专业辅助能力';
};

export const formatSkillLoadingStatus = (slugOrTitle?: string | null): string =>
  `正在准备「${formatSkillDisplayName(slugOrTitle)}」…`;

export const formatToolDisplayName = (toolName?: string | null): string => {
  const key = typeof toolName === 'string' ? toolName.trim() : '';
  return TOOL_COPY_META[key]?.label ?? '相关操作';
};

export const formatToolProgressStatus = (toolName?: string | null): string => {
  const key = typeof toolName === 'string' ? toolName.trim() : '';
  return TOOL_COPY_META[key]?.progress ?? '正在处理你的请求…';
};

export const containsTechnicalCopyLeak = (text?: string | null): boolean => {
  if (!text) {
    return false;
  }
  return USER_VISIBLE_TECHNICAL_LEAK_REGEXES.some((pattern) => pattern.test(text));
};

export const formatToolCompletedStep = (
  toolName?: string | null,
  status?: 'running' | 'succeeded' | 'failed' | 'blocked' | 'awaiting_approval',
  resultSummary?: string | null,
): string => {
  const key = typeof toolName === 'string' ? toolName.trim() : '';
  const meta = TOOL_COPY_META[key];

  if (status === 'running') {
    return meta?.progress ?? '正在处理中…';
  }
  if (status === 'awaiting_approval') {
    if (meta?.pending) {
      return meta.pending;
    }
    if (meta?.label) {
      return `准备好了${meta.label.replace(/^准备/, '')}确认卡片`;
    }
    return '准备好了待确认操作卡片';
  }
  if (status === 'failed' || status === 'blocked') {
    return '部分操作未能完成';
  }

  const trimmedSummary = typeof resultSummary === 'string' ? resultSummary.trim() : '';
  if (
    trimmedSummary
    && trimmedSummary.length <= 42
    && HAS_CJK_REGEX.test(trimmedSummary)
    && !containsSensitiveCredentialOrPath(trimmedSummary)
    && !containsTechnicalCopyLeak(trimmedSummary)
    && !/[{}`]|ID[:：]|\bprop_[a-z0-9]+/i.test(trimmedSummary)
  ) {
    return trimmedSummary;
  }

  return meta?.done ?? '已完成相关操作';
};

export const formatProfileCategoryLabel = (category?: string | null): string => {
  const key = typeof category === 'string' ? category.trim() : '';
  return PROFILE_CATEGORY_LABELS[key] ?? '其他';
};

export const formatProfileFieldLabel = (
  fieldKey?: string | null,
  existingLabel?: string | null,
): string => {
  const existing = typeof existingLabel === 'string' ? existingLabel.trim() : '';
  const key = typeof fieldKey === 'string' ? fieldKey.trim() : '';
  if (existing && HAS_CJK_REGEX.test(existing) && !containsTechnicalCopyLeak(existing)) {
    return existing;
  }
  if (key && PROFILE_FIELD_LABELS[key]) {
    return PROFILE_FIELD_LABELS[key];
  }
  if (existing && PROFILE_FIELD_LABELS[existing]) {
    return PROFILE_FIELD_LABELS[existing];
  }
  if (
    existing
    && existing !== key
    && !TECHNICAL_IDENTIFIER_KEY_REGEX.test(existing)
    && !containsTechnicalCopyLeak(existing)
  ) {
    return existing;
  }
  return '个人偏好';
};

const isCleanUserFacingChineseMessage = (message: string): boolean => {
  if (!message || !HAS_CJK_REGEX.test(message)) {
    return false;
  }
  if (containsSensitiveCredentialOrPath(message) || containsTechnicalCopyLeak(message)) {
    return false;
  }
  if (
    CAMEL_CASE_IDENTIFIER_REGEX.test(message)
    || SNAKE_CASE_IDENTIFIER_REGEX.test(message)
    || DOT_IDENTIFIER_REGEX.test(message)
    || FUNCTION_CALL_SYNTAX_REGEX.test(message)
    || /[{}`]/.test(message)
    || /^(?:TypeError|ReferenceError|SyntaxError|RangeError|Error):/i.test(message)
    || /\n\s+at\s+\S+/.test(message)
  ) {
    return false;
  }
  return true;
};

/**
 * 面向用户界面的工具错误白名单翻译器：
 * - 若原始报错为纯中文业务说明（无技术标识符/工具名/参数名/函数调用形态），保留具体说明；
 * - 否则按错误码走固定中文模板，彻底隔绝内部英文参数、集合与工具名外露。
 */
export const formatToolErrorForUser = (
  toolName: string,
  code: string | undefined,
  rawMessage: string | undefined,
): string => {
  const displayName = formatToolDisplayName(toolName);
  const normalizedCode = typeof code === 'string' ? code.trim().toLowerCase() : '';
  const stripped = typeof rawMessage === 'string'
    ? stripIpcErrorPrefix(rawMessage).trim()
    : '';

  if (normalizedCode === 'version_conflict') {
    return formatVersionConflictMessage();
  }

  if (
    stripped
    && isCleanUserFacingChineseMessage(stripped)
    && !(normalizedCode === 'not_found' && /\b[a-z][a-z0-9]*-[a-z0-9_-]+\b/i.test(stripped))
  ) {
    return stripped;
  }

  switch (normalizedCode) {
    case 'invalid_args':
      return `整理「${displayName}」参数时遇到格式问题，助手正在重新核对`;
    case 'tool_not_allowed':
      return `当前对话模式下暂不允许执行「${displayName}」`;
    case 'not_found':
      return '没有找到对应的记录或文件';
    case 'tier_c_forbidden':
      return '出于数据与隐私安全考虑，助手不允许执行这项高风险操作';
    case 'path_denied':
      return '该路径不在允许访问的笔记范围内';
    case 'permission_denied':
      return '该内容已受隐私或安全保护，无法执行此操作';
    default:
      return toUserFriendlyErrorMessage(
        stripped,
        `执行「${displayName}」时遇到一点问题，请稍后再试`,
      );
  }
};

export const formatVersionConflictMessage = (
  conflicts: ReadonlyArray<{ collection?: string; entityId?: string; reason?: string }> = [],
): string => {
  const specialReasons = new Set(conflicts.map((conflict) => conflict.reason).filter(Boolean));
  if (specialReasons.has('path_denied')) {
    return '目标笔记路径超出安全访问范围或包含不安全链接，为保护数据安全已暂停执行。请检查目标路径后重新发起请求。';
  }
  if (specialReasons.has('file_too_large')) {
    return '目标笔记文件体积过大，已超出安全校验上限，本次操作已暂停。请缩小文件后再试。';
  }
  if (specialReasons.has('not_file')) {
    return '目标位置已变为文件夹或不再是普通笔记文件，本次操作已暂停。请核对后重新发起请求。';
  }

  const domainNames: string[] = [];
  for (const conflict of conflicts) {
    const label = formatCollectionDisplayName(conflict.collection);
    if (!domainNames.includes(label)) {
      domainNames.push(label);
    }
  }

  if (domainNames.length === 1) {
    return `相关${domainNames[0]}在等待你确认期间发生了变动，为避免覆盖你的最新修改，本次操作已暂停。请点击「刷新最新数据」后再试。`;
  }
  if (domainNames.length > 1) {
    return `以下内容在等待你确认期间发生了变动（${domainNames.join('、')}），为避免覆盖你的最新修改，本次操作已暂停。请点击「刷新最新数据」后再试。`;
  }
  return '相关内容在等待你确认期间发生了变动，为避免覆盖你的最新修改，本次操作已暂停。请点击「刷新最新数据」后再试。';
};

export const toUserFriendlyErrorMessage = (
  error: unknown,
  fallback = '操作暂时没能完成，请稍后重试。',
): string => {
  const rawMessage = error instanceof Error
    ? error.message
    : (typeof error === 'string' ? error : '');
  const stripped = stripIpcErrorPrefix(rawMessage).trim();

  if (!stripped) {
    return fallback;
  }

  if (MEMORY_ERROR_REASON_MESSAGES[stripped]) {
    return MEMORY_ERROR_REASON_MESSAGES[stripped];
  }

  if (/^(?:version_conflict|version_mismatch)$/i.test(stripped) || /数据版本冲突|OCC\s*版本冲突/.test(stripped)) {
    return formatVersionConflictMessage();
  }

  if (/哈希不一致/.test(stripped)) {
    return '笔记内容刚刚在别处被改过，为避免覆盖最新内容，请刷新后再试。';
  }

  if (/^network(?::|$)|ECONNREFUSED|ENOTFOUND|ECONNRESET|ERR_NETWORK|Failed to fetch|fetch failed/i.test(stripped)) {
    return '网络连接失败，请检查网络或设置中的服务地址后重试。';
  }

  if (/^(?:timeout|TimeoutError|AbortError)$/i.test(stripped) || /timed?\s*out|请求超时/i.test(stripped)) {
    return '连接超时，请稍后再试。';
  }

  if (/Unsupported AI provider|provider kind/i.test(stripped)) {
    return '暂不支持当前选择的 AI 服务类型，请在设置中重新选择。';
  }

  if (/Provider returned invalid JSON|Provider returned an empty|Provider returned an error/i.test(stripped)) {
    return 'AI 服务返回的数据格式异常，请稍后重试。';
  }

  if (/Incorrect API key|invalid[_ ]api[_ ]key|(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)401\b(?!\s*ms\b)|unauthorized/i.test(stripped)) {
    return '访问密钥无效或已过期，请在设置中核对后重试。';
  }

  if (/(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)403\b(?!\s*ms\b)|forbidden/i.test(stripped)) {
    return '当前配置暂无访问权限，请检查设置中的服务与密钥。';
  }

  if (/rate[_ ]limit|rpm[_ ]limit|tpm[_ ]limit|quota[_ ]exceeded|too many requests|(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)429\b(?!\s*ms\b)/i.test(stripped)) {
    return '当前模型接口触发了请求频率限制，请稍等片刻再试，或在设置中切换其他模型。';
  }

  if (/(?:^|\b(?:http|status|code|error)\s*[:=]?\s*)50[0234]\b(?!\s*ms\b)|internal server error|bad gateway|service unavailable/i.test(stripped)) {
    return 'AI 服务暂时繁忙或不可用，请稍后重试。';
  }

  if (/SQLITE_BUSY|database is locked/i.test(stripped)) {
    return '本地数据正在保存中，请稍后再试。';
  }

  if (/SQLITE_LOCKED/i.test(stripped)) {
    return '本地数据表正在被占用，请稍后再试。';
  }

  if (/SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed/i.test(stripped)) {
    return '本地数据文件可能已损坏，请先停止写入并在设置中尝试从备份恢复。';
  }

  if (/SQLITE_READONLY/i.test(stripped)) {
    return '本地数据文件当前为只读状态，无法保存修改，请检查文件权限。';
  }

  if (/SQLITE_FULL/i.test(stripped)) {
    return '磁盘空间不足，无法继续保存本地数据。';
  }

  if (/SQLITE_IOERR/i.test(stripped)) {
    return '读写本地数据时遇到磁盘异常，请检查磁盘状态后重试。';
  }

  if (/SQLITE_CANTOPEN/i.test(stripped)) {
    return '无法打开本地数据文件，请检查目录权限或文件是否被占用。';
  }

  if (/SQLITE_CONSTRAINT/i.test(stripped)) {
    return '数据保存发生冲突，请刷新后重试。';
  }

  if (/SQLITE_SCHEMA|SQLITE_MISMATCH|SQLITE_ERROR/i.test(stripped)) {
    return '本地数据结构异常，请稍后重试或检查版本更新。';
  }

  if (/\bENOENT\b|no such file or directory/i.test(stripped)) {
    return '找不到对应的文件或文件夹，可能已被移动或删除。';
  }

  if (/\b(?:EACCES|EPERM)\b|permission denied|operation not permitted/i.test(stripped)) {
    return '没有权限访问该位置，请检查文件夹权限后重试。';
  }

  if (/\bEBUSY\b|resource busy/i.test(stripped)) {
    return '文件正在被其他程序占用，请关闭后再试。';
  }

  if (/\bENOSPC\b|no space left/i.test(stripped)) {
    return '磁盘空间不足，无法完成保存。';
  }

  if (/\bEROFS\b|read-only file system/i.test(stripped)) {
    return '目标位置处于只读状态，无法保存修改。';
  }

  if (/\bEXDEV\b|cross-device link/i.test(stripped)) {
    return '不支持直接跨磁盘移动该文件，请先移动到同一磁盘后再试。';
  }

  if (/\bEISDIR\b/i.test(stripped)) {
    return '当前选择的是文件夹而不是文件，请重新选择。';
  }

  if (/\bENOTDIR\b/i.test(stripped)) {
    return '目标位置不是有效的文件夹，请重新选择。';
  }

  if (/aiAgentRun is unavailable/i.test(stripped)) {
    return '当前环境暂不支持 AI 助手对话功能。';
  }

  if (/<tool_call>|Tool (?:call )?arguments|Invalid tool call|JSON\.parse|Unexpected token|not valid JSON/i.test(stripped)) {
    return '助手在整理操作格式时出了点小状况，请再试一次。';
  }

  if (/^(?:TypeError|ReferenceError|SyntaxError|RangeError|Error):/i.test(stripped) || /\n\s+at\s+\S+/.test(stripped)) {
    return fallback;
  }

  if (!HAS_CJK_REGEX.test(stripped)) {
    return fallback;
  }

  const normalized = stripped
    .replace(/\bAPI Key(?:\s+(?=[\u4e00-\u9fff]))?/gi, '访问密钥')
    .replace(/\bBase URL(?:\s+(?=[\u4e00-\u9fff]))?/gi, '服务地址')
    .replace(/\bAgent(?:\s+(?=[\u4e00-\u9fff]))?/g, 'AI 助手');

  if (containsSensitiveCredentialOrPath(stripped) || containsSensitiveCredentialOrPath(normalized)) {
    return fallback;
  }

  if (containsTechnicalCopyLeak(normalized)) {
    return fallback;
  }

  return normalized;
};
