# M1-B-Proto 三条移动原型彻底返修计划

首稿日期 2027-01-01，验收更新 2027-01-02（北京时间）
工作区：E:\project\code\LifeManager-mobile
阶段：M1-B-Proto，返修后仍保持 B 轨 10%，完成比稿即停下等用户选线。

## 1. 目标与边界

恢复这轮比稿的目的：让用户能在同一份演示数据上实际体验三套有不同信息顺序、版式和拇指操作路径的青竹手机方案，再决定正式开发采用哪套。三套都要有完整可信的日常流程，不让静态演示文案冒充真实能力。

用户已明确拒绝当前三稿。可观察的问题是：内容与操作像文字图标平铺，卡片和线条太多，分区缺少层次；首页和记录看不出各自用途；AI、专注和健康表单显得粗浅。当前稿件不作为可选成品，必须重新做信息结构和视觉表达，不能让用户在未达标稿件间勉强选线。

复核源码后还发现：部分页面结构已改名，但旧样式规则仍占据较多空间，造成样式责任分散；验证脚本也有过期选择器。此次应以明确的页面组成和三条路线合同收束实现，删除仅在原型目录内确认无人使用的旧样式规则，不靠无限追加覆盖层来修图。

用户体验验收目标如下。

- 首页只回答“今天怎么样、接下来做什么”；记录中心只回答“过去留下了什么、怎样找回来”。
- 每套都有底部 首页 / AI 助手 / 记录 / 专注 / 我的 五个标签，以及日期切换、每日总结、今日任务、习惯、专注、记录与日记。
- 每套均能看 1080px 长图预览、记录饮食/饮水/睡眠、进入任务清单和四象限、与助手进行多轮会话。
- AI 输入、发送、消息流和本地模拟回复可连续体验。演示状态与数据范围清楚可见；提案确认前不写演示数据，已确认的可撤销。不连接模型、没有外发请求。
- 三套在布局、信息层级、导航入口和单手高频操作路径上区分明确，实际截图能看出不同阅读节奏。温暖克制的阅读气质保持清晰，浅深两态均可读。通过标题字级、留白、内容宽度、少量纸张纹理和有来源意义的浮层建立层次；一个内容单元只有确实独立时才使用卡片，连续项目不逐条加边框，组与组之间不重复画线。
- 主视觉不依赖一排相似的小图标或孤立数字撑场；按钮图标只表达真实动作，内容层次由排版和可辨识的页面区域承担。不得增加无数据根据的状态、插画说明或 AI 功能文案。

不得开始 M1-B、M2-B、M3-B、M4-B 或 M8。实现、说明、测试脚本只能写入 mobile/src/tracks/trackB/prototypes/。自动同步脚本维护 docs/plans/progress/track-b.json 是本轮唯一同步侧写例外。不碰主工作树 E:\project\code\LifeManager、正式页面、合同、共享核心、A 轨、存储、同步、AI 正式运行时、package 文件或其他轨道。不得删除既有截图、缓存或用户文件。忽略素材不进提交。

## 2. 设计调研和产品依据

2027-01-01 复核。证据按项目约定分级。A 为平台规范、论文、馆方或产品官网，B 为产品方帮助中心，C 为专业从业者文章。以下分开写明资料能支持的事实和本轮设计判断。没有做访谈或真机可用性排名。

| 资料与等级 | 可核实的依据 | 本轮选择与验证方式 |
| --- | --- | --- |
| [Apple 底栏](https://developer.apple.com/design/human-interface-guidelines/tab-bars.md) · [Android 导航](https://developer.android.com/develop/ui/compose/components/navigation-bar) A | 底栏切换稳定的顶级目的地，Android 紧凑窗口建议 3 到 5 项 | 固定五标签与顺序，快记留在内容层。计时中也保留「专注」二字。 |
| [Apple 列表](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables.md) · [文字](https://developer.apple.com/design/human-interface-guidelines/typography.md) · [输入](https://developer.apple.com/design/human-interface-guidelines/text-fields.md) A | 列表要便于扫读，长内容适合按需展开。文字比例传达主次，输入后仍需能识别字段。 | 搜索结果可读摘要再开原文，水量、时间、状态保留标签，练习输入、报错和纠正。 |
| [Material 卡片](https://developer.android.com/develop/ui/compose/components/card) A · [NN/g 信息层级](https://www.nngroup.com/articles/visual-hierarchy-ux-definition/) 与 [卡片](https://www.nngroup.com/articles/cards-component/) C | 单卡一般对应一个独立对象。间距、对比、比例能引导视线。 | 一张展开的日记、一处当前任务或一条时间轴成为主区。列表无需每行加边线；截图里检查重复标题与相邻多重边框。 |
| [Android 触控](https://developer.android.com/develop/ui/compose/accessibility/api-defaults) · [WCAG 对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) 与 [目标尺寸](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) A | 48 dp 是 Android 建议。WCAG 2.2 AA 的一般下限为 24 CSS px，常规文字对比为 4.5∶1，均有例外。 | 首要动作约 44 至 48 CSS px，抽查实际可点范围、明暗正文与键盘缩短后的发送栏。没有宣称整体达标。 |
| [Microsoft 人机交互研究](https://www.microsoft.com/en-us/research/wp-content/uploads/2019/01/Guidelines-for-Human-AI-Interaction-camera-ready.pdf) A | 提前说明能力与局限，让人可以纠正错误、追溯原因。 | 对话强调演示状态、实际日期与依据，用户先改草稿再确认，测试停止、空结果和撤销。Google PAIR 指南为延伸阅读，此轮不依赖其动态页面。 |
| [Day One 检索](https://dayoneapp.com/guides/tips-and-tutorials/filters/) 和 [月历](https://dayoneapp.com/guides/tips-and-tutorials/calendar-view-in-day-one/) B | 日历可标出有条目的日期，也可按关键词找内容。 | 竹笺按天翻阅，拾光按月找日。两者均能查跨日内容、打开原记录、清除条件。 |
| [Things 的 Today](https://culturedcode.com/things/support/articles/4001304/) B · [Structured 时间轴](https://structured.app/) A | Things 把当日清单和以后要做的事分开。Structured 用时间线组织日程。 | 刻度把接下来能做的任务放在前面；拾光时间线只显示有时刻的事件，习惯和日记另看。 |
| [Chrome 键盘与视口](https://developer.chrome.com/blog/viewport-resize-behavior) · [WebKit 安全区](https://webkit.org/blog/7929/designing-websites-for-iphone-x/) A | 软键盘可能只收缩可视区域，贴边交互要考虑安全区。 | 预览监听可视高度，底栏和弹层为安全区留空，缩小窗口检查输入和发送。仅为浏览器检查。 |

### 2.1 版面素材与纠偏记录

对照 390×844 和并排截图发现旧版首页用同形双按钮、图标、文字抢同一级，记录页曾漏掉业务入口，四象限只剩四行字。后续验收以首屏主次、二级页面可达性、搜索命中后能打开、一次完整输入到结果为准。记录在此原型内，遵守本轮白名单。

[大都会艺术博物馆开放使用说明](https://www.metmuseum.org/policies/image-resources)（A，2027-01-01）与馆藏页均核准公有领域。只提交两幅实际使用的原图作为界面源素材，取自馆方 Open Access API 的 primaryImageSmall 字段，本地加载。竹笺日期题头用[叶欣《山水图》](https://www.metmuseum.org/art/collection/search/65625)（assets/landscape.jpg），拾光用 [Kensett《Sunset on the Sea》](https://www.metmuseum.org/art/collection/search/11325)（assets/sea.jpg）。画面是版面主题，不代表用户照片、真实天气或演示时刻。纸纹取自桌面端纸面资产。禁用在线素材引用和付费生成。保留未采用的研究截图及缓存于已忽略的 .checks 内。

2027-01-02 再次核查了[叶欣馆藏数据](https://collectionapi.metmuseum.org/public/collection/v1/objects/65625)和[Kensett 馆藏数据](https://collectionapi.metmuseum.org/public/collection/v1/objects/11325)。两项 isPublicDomain 均为 true，逐份比对 primaryImageSmall 的文件摘要与本地 JPG 一致。水彩功能图使用桌面端已有的 src/assets/generated-icons/emoji-replacements，纸纹来自 src/assets/paper-noise-tile.png，本版未使用叶影样图。

已对照的青竹本地产品资料与实现基线

- 每日总结：docs/product/modules/daily-summary.md、src/pages/DailySummary.tsx、src/pages/home/HomeDailySummaryPage.tsx。它聚合选定日期的睡眠、目标任务、饮食与饮水、习惯、专注和日记；日期支持今日、昨日、自选；图片长图保持 1080px 固定宽度、高度随内容增长。
- AI 助手：docs/product/modules/ai-assistant.md、docs/ai/MODULES/ai-assistant.md、src/pages/AIAssistant/index.tsx 和组件目录。真实工作台包括会话切换/新建、单一消息输入、对话流、上下文与依据、快捷模式、候选确认和可撤销动作。原型只借用可见工作流，不宣称拥有真实 AI、桌面详情面板、联网或正式写入能力。
- 任务管理：docs/product/modules/task-manager.md、docs/ai/MODULES/task-and-progress.md、src/pages/TaskManager.tsx 和 src/pages/task-manager/components/TaskManagerQuadrantView.tsx。清单和四象限使用同一任务；完成、状态、场景、时间和优先级遵循共享类型。
- 健康记录：docs/product/modules/health-records.md、src/pages/HealthRecord/components/HealthRecordScene.tsx、DietHealthSection.tsx、SleepHealthSection.tsx 与 src/components/Sleep/SleepRecordModal.tsx。包含饮食餐次、时间、常吃填入、感受和花费；饮水目标、快捷量、逐笔撤回和水杯总量；睡眠按醒来日期、睡眠质量、晨间精力、入睡/醒来、影响因素等呈现。原型应覆盖当前共享类型支持的字段，并说明没有实现的独立桌面能力。
- 专注时钟：docs/product/modules/focus-timer.md、src/pages/FocusTimer.tsx、src/pages/focus-timer/FocusTimerPaperScene.tsx、useFocusTimerController.ts 和 FocusRecentRecords.tsx。用户选择任务/习惯/自定义内容，选正计时/番茄钟/自定义倒计时，开始、暂停、继续和结束并核对保存；正式版另有音频、背景、全屏和悬浮窗，原型逐项说明仅模拟或尚未实现。
- 日记与历史：docs/product/modules/notes-and-journal-library.md、src/pages/JournalLibrary/JournalLibraryWorkspace.tsx。日记属于每日记录，笔记属于独立文件区；本轮仅提供清晰的日记历史检索和只读演示笔记，不冒充正式文件管理。
- 演示数据只从 mobile/src/contracts/MockPlatformAdapter.ts 读取；日期、摘要、饮水和状态沿用 mobile/src/shared/desktopCore.ts 和既有桌面纯函数。两篇日记、心情文字在原型内调整，初次打开助手时清空演示会话。演示数据固定锚定 2027-01-01，不新增独立业务规则。

## 3. 三套路线合同

### 1 竹笺：日记带路的一天

首页以大日期和当日日记作开场，靠版心宽度、页边留白、衬线日期字和一张有纸面质感的正文区域形成编辑式阅读。读完日记才到下一件事，再往下看任务、习惯和健康，不用一排同形卡片概括所有内容。快记入口和日记入口靠近拇指，不遮住下方任务。专注页保留大数字和少量控制，强调安静地开始一段工作。

记录中心采用按月翻阅的旧日索引：搜索、月份和日期先于记录正文；点进日期才看那天的完整内容。它不再复刻首页摘要。只在日期题头和对应阅读场景借用馆藏画页，正文留出干净的版心。

适合愿意打开首页慢慢回顾的人；代价是信息往下展开，健康快记入口较深。

### 2 刻度：执行与计时优先

首页顶部用周轴定位日期，接下来只突出「下一项任务」和「开始专注」；完成进度、当日专注及习惯/健康入口沿轴线排列，图表用有刻度的连续图形解释趋势，不把图标和数字逐格塞进卡片。专注页明确给出目标、正计时/番茄钟/自定义倒计时、时长、当前状态和开始/暂停/继续/结束；常用参数在计时器附近修改。

记录中心是一张可搜索的索引台：范围、类型筛选和结果计数在同一区域，记录结果不再重复首页指标；从结果可直接回到日记、健康表单、任务或专注历史。清单和四象限是同一份任务的两种观察方式，切换后立即看到相同任务状态。

适合先看待办并立刻开始的人；代价是页面密度较高，长日记需要滚动。

### 3 拾光：按时间浏览一天

首页用当前日期下的连续时间轴串起吃饭、喝水、专注和睡眠，实际发生的时间是主要阅读锚点。任务、习惯和日记以清楚的栏目入口切换，不与事件混成一条假记录；空白时间不补造虚构条目。添加记录从日期下方的一排水彩入口进入，表单回到用户刚才的日期。

记录中心以月份日期密度找到要看的那天，再展示该日时间线；搜索和类别筛选作为辅助。专注页保留可视的当前倒计时、关联任务与最近记录，方便从当天片段回到完整执行。

适合回想事件何时发生、顺手补记的人；代价是查看完整任务或日记需要先选内容类别。

三套共享「首页 / AI 助手 / 记录 / 专注 / 我的」五个顶层标签、同一字段和演示数据。首页与记录的职责在三套中保持一致；路线差异落实到首页和记录的版式、默认顺序、日期入口、内容导航、固定操作位置、专注显示方式和长图阅读结构。助手在三条路线都保留真实输入与连续对话、来源清楚的本地模拟标记和可确认的候选反馈。

## 4. 架构取舍与文件职责

保留原型 React 预览壳、共享的演示数据状态和跨路线对比能力。局部补几条颜色或边框规则无法改变同构页面，也不能修复首页/历史中心的职责冲突；采用路线级 JSX 编排与样式清理，统一交互状态，拆分三条实际阅读/操作路径。对可共用的按钮、表单、日期和反馈只保留一个行为实现，路线样式不复制业务规则。只清理原型目录内确认无人引用的旧规则，不动共享真实产品或数据层。

- App.tsx：桌面并排展台、手机直达 URL、五标签、浅深主题、日期、共享操作反馈、模拟 AI、撤销和预览状态。
- Home.tsx、Records.tsx、RecordHub.tsx、archive.ts、archive.test.ts、Stills.tsx：三路首屏与历史归档的不同编排，逐路核对可达入口。
- AssistantView.tsx、assistant.ts、useConversation.ts、assistant.css：可连续输入、发送、查看会话、快捷模式、受控回复与确认/取消/撤销状态。
- Focus.tsx、useClock.ts、Health.tsx、Tasks.tsx、Sheets.tsx：计时、任务、习惯、饮食/饮水/睡眠的真实字段、交互过程和结果反馈。
- Poster.tsx、poster.css：三条不同长图阅读顺序，宽度 1080px，高度不截断。
- style.css、routes.css、records.css、meter.css、forms.css、focus.css、health.css、direction-system.css：尺寸、字阶、响应式、浅深色和材料分层。优先通过内容关系建立层级，不使用重复外框、分割线或无意义装饰。
- testClock.mjs：仅在显式加载的 Vitest 测试进程提供 2027-01-01 13:30 +08:00 基准时间，按 §2.9 解决跨午夜后历史演示记录过期。保留所有测试、断言、真实超时和外层脚本时间。
- verify.mjs：按现在的可见文字和控件走真实点按路径；覆盖三套主流程、宽屏并排、390×844、明暗态、长图、触控、键盘/底栏可见性、错误和外部请求，并将截图留在被忽略的 .checks/。
- DESIGN_COMPARISON.md：完成后按真实页面写明路线主张、流程、优势、代价与模拟边界。
- IMPLEMENTATION_PLAN.md：本轮返修方案、自检和实际验证结论。

不增加外部运行时资源、生成调用、依赖、正式存储或 API。原型本地的设计源图见 2.1，截图、调研样张和缓存都不进入提交。ui.tsx 与 main.jsx 负责通用导航组件和样式加载，model.ts 及相关测试只改样本演示与状态校验。

## 5. 原子实施步骤

1. 以 E:\project\code\LifeManager-mobile 的实际分支、HEAD、Git 状态与当前服务为基线；不重置未提交内容，不覆盖用户文件。
2. 阅读 AGENTS.md、docs/ai/TOOLS/CODEX.md、GUARDRAILS 和双端计划 M1-B-Proto 合同；核对桌面端产品说明、关键页面、数据模型与共享算法入口。上一轮已有本地 UI 修改作为返修底稿，如实记录。
3. 完成这份计划并自检范围、结构、文件、验证、提交和验收，再继续改界面。本文件的本轮自检见最后一节。
4. 重新画三条首页/记录的 JSX 阅读骨架并清理过时样式。竹笺是编辑式长页，刻度是下一任务驱动的执行台，拾光是实际数据时间线。按路线分开日期组件、主摘要位置、操作锚点和 archive 浏览方式；再重排助手、专注、任务和健康页面的内容顺序。
5. 为首页和记录中心设单独审查问题：打开首页先能说出“今天的状态”和“下一步”，打开记录先能说出“怎样找过去的记录”；同一天摘要不同时重复填满两页。每条路线具体体验返回/直达、翻日期、搜索、类别筛选和打开结果。
6. 重画 AI 体验的空会话、消息流、输入器、消息状态、会话抽屉和动作提案区域。检查任意用户输入、连续追问、历史会话切换/新建、快捷模式、超出样本范围、提案确认/取消/撤销；演示边界随时可见，不发生外部请求。
7. 把饮食表单的餐次/时间/名称/标签/感受/花费与演示数据对齐；把饮水目标/逐笔快捷记录/手动量/杯量/撤回做成清晰步骤；睡眠展示日期、入睡、醒来、质量、影响因素、备注和类型可支持的附加字段，晨间精力、入睡耗时、夜醒与午睡若未填则显示空值而不编造。任务清单和四象限同源；计时完整覆盖正计时/番茄钟/自定义倒计时、目标、时长、计时中/暂停/继续/结束和记录回看。
8. 重排三张长图，使每套都含真实演示日期、当日指标、任务、习惯、日记、睡眠、饮食/饮水和专注；用不同内容顺序区分，检查宽 1080px 且高度自然增长。
9. 更新 verify.mjs 到当前结构，逐项验证所有必需路径。检查中文、可访问名称、醒目的操作线索、390×844 无横向溢出、键盘打开时输入与发送可见、底栏不压内容、弹层可关闭、浏览器无错、没有外部网络请求。
10. 用最新宽屏并排和三台 390×844 截图人工审阅首页、记录、助手、健康、任务、专注和长图。逐项检查视觉路线是否可分辨、首屏阅读顺序、首页/历史职责、字体层级、真实信息密度、阴影/表面是否有语义、卡片/分割线是否过量、主按钮是否在拇指范围、表单是否可用。发现一个可见问题就修正并重拍，保留旧截图。
11. 将 DESIGN_COMPARISON.md 改为普通用户能理解的真实路线介绍。只描述通过截图和交互确认的内容，并列出本地模拟范围。
12. 收尾执行用户点名的移动端 typecheck、lint、完整 test 和 verify.mjs；按 screenshot 审核后执行 git diff --check、最终 Git 状态与白名单 dry-run。超出白名单立即停下且不提交。
13. 只在所有验收通过后运行 M1-B-Proto 指定的 mobile/scripts/auto-sync-milestone.mjs 正式流程，让脚本自动提交和同步。不强推，不更改远端其他内容。确认 B 轨仍为 10%，其余里程碑仍等待决定。
14. 交付本地预览与三路线比较，询问用户选择 1、2、3 或说明组合路线，然后停止。不得启动任何后续正式页面开发。

## 6. 测试与验证命令

在 PowerShell 7 的移动工作树中执行。下列设置限于本次命令进程，测试时钟的使用条件见第 8 节。预览与浏览器都使用原型专用配置，不加载测试时钟补丁。

    $env:PATH='E:\software\develop\envs\nodejs-24.22.1;'+$env:PATH
    $clock = [uri]::new((Resolve-Path -LiteralPath 'mobile/src/tracks/trackB/prototypes/testClock.mjs').Path).AbsoluteUri
    $env:NODE_OPTIONS = "--import=$clock"
    node --version
    Write-Host '移动端测试锚定 2027-01-01 星期五 13:30 +08:00'
    npm --prefix mobile run typecheck && npm --prefix mobile run lint && npm --prefix mobile run test
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Remove-Item Env:NODE_OPTIONS
    $env:PLAYWRIGHT_EXECUTABLE_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
    node mobile/src/tracks/trackB/prototypes/verify.mjs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    git diff --check
    git status --short --branch -uall
    git branch --show-current
    git rev-parse HEAD
    node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M1-B-Proto --percent=10 --dry-run

预览地址固定为 http://127.0.0.1:4387/；继续使用由 mobile/src/tracks/trackB/prototypes/vite.config.mjs 提供的实例。服务不存在时，从仓库 mobile/node_modules/vite/bin/vite.js 使用该配置、127.0.0.1、4387 和 --strictPort 启动。截图写入原型目录 .checks，永不添加到提交。

在完整检查、截图核对和目录审查通过后，以下命令为正式同步留档。脚本会再次运行全部移动检查，使用上面同一 Node 与测试日期环境。同步脚本本身、进度时间戳和 Git 使用真实时钟。

    $env:NODE_OPTIONS = "--import=$clock"
    node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M1-B-Proto --percent=10 --type=fix --summary="重构青竹移动端三套交互原型" --details="按日记、任务和时间线重排首页，分开当日操作与跨日检索|补充分段专注核对、多轮对话、健康快记和三种长图预览|按演示日完成移动端全量检查及宽窄屏截图复核，保持 10% 等待选型"

## 7. 一次提交切片与验收清单

一次完整原型提交，不拆独立视觉碎片。只包括 mobile/src/tracks/trackB/prototypes/** 与脚本自动维护的 docs/plans/progress/track-b.json。提交标题遵循项目的英文关键字与中文摘要格式，正文中文无序列表。

- [x] 三路线首屏、内容顺序、记录浏览与高频操作路径从实际截图就能分辨；不同路线不是只换配色。
- [x] 首页明确汇总当前日期并给下一步；记录页明确负责搜索、筛选和回看过去。
- [x] 每套五标签名称与顺序准确，首页、记录、AI、任务、四象限、习惯、健康、专注和日记入口可点且有反馈。
- [x] 日期切换能反映到首页、记录结果、健康和日记；每天总结字段与记录日期一致。
- [x] AI 可输入和发送任意短文本、连续多轮、浏览和新建会话、使用受控快捷模式。用户输入确实留在消息流；回复明确标为本地模拟，支持范围与样本不足时反馈正确；候选确认/取消/撤销正确；无网络请求。
- [x] 饮食字段含餐次、时间、名称、常吃填入、感受和花费；饮水能选目标、逐笔快记、自填、点杯置量和撤回；睡眠包含所选日期、入睡/醒来、质量、备注与产品数据模型可支持的附加字段，并准确区分模拟范围。
- [x] 任务清单与四象限同一份数据，新增、编辑和勾选结果可见；专注模式、时长、目标、开始、暂停、继续、结束核对、保存和历史记录可体验。
- [x] 三张长图实际渲染宽度为 1080px，内容自然增高且信息次序不同。
- [x] 390×844 和并排宽屏无横向溢出、表单遮挡、底栏挡住正文或不可辨识的按钮；文字中文正常；浅深两态有清楚对比，主要点击区域目标约 48px。
- [x] 人工已看最新截图；typecheck、lint、test、verify、git diff --check 与白名单 dry-run 均通过。
- [ ] 自动同步后 B 轨保持 10%，M1-B、M2-B、M3-B、M4-B、M8 均未启动；交付后停下等用户选线。

## 8. 计划自检

- 目标是可比较的三套交互原型，边界严格锁在 M1-B-Proto 与 B 轨专属目录；未包含正式页面开发或任何超范围文件。
- 数据取自 MockPlatformAdapter，日期、汇总、饮水和类型遵循 desktopCore。UI 重排不复制业务算法，不发起真实 AI、存储和网络调用。
- 方案级比较后保留统一数据与交互状态，重新组织三条信息骨架和样式。局部补色、阴影或边框无法解除首页/记录混淆，也无法改变所有路线相似的问题。
- 研究来源有平台规范、设计系统、独立可用性研究与无障碍标准，且每类研究都映射到导航、分组、表单、触控或信息层次等本轮决策。
- 每条路线说明了视觉结构、默认阅读顺序、首页与记录责任、快操作位置、优点和代价；没有用仅换颜色的方式伪造路线差别。
- 涉及文件、逐项修改、命令、单一提交切片与逐条验收均有明确说明；浏览器证据不进入 Git。
- 当前工作树里已有多处原型本地改动，都是起始返修底稿。本计划真实记录它们的先后关系；自本轮计划自检后才继续改 UI。
- 现有预览图确认首页一、三的主区域样式未命中当前 JSX，文字挤成一平面；拾光记录页另因日期偏移函数未导入而运行时报错。它们是当前必须修复的可见缺陷，不靠先前命令通过推定已经正常。
- 计划明确把卡片、边线从默认容器改成少量表达真实内容关系的层级工具，并按三个使用目标重排首页与记录职责。

本次返修的实测起点为 feat/mobile-main 的 82ae0902。北京时间 2027-01-02 00:33 复核 origin/feat/mobile-main 到达 af41f097，新增六笔提交均未动 B 轨原型、B 进度、共享合同、移动依赖或同步脚本。由用户指定的自动同步流程统一变基，不单独改动其他轨道。

补充检查计划（北京时间 2027-01-02 零点后）

- Node 26.15.1 下原有存储测试在初始化时遇到 localStorage 不可用。本轮仅在运行命令的进程选择已安装的 Node 24.22.1。
- 原有 A 轨 aiWorkbench 测试使用截至 2027-01-01 23:59:59 +08:00 的固定演示确认卡，却按机器当前时间筛选。真实时间到达 1 月 2 日后，有两条检查收不到卡片。根据总计划 §3 和 GUARDRAILS §2.9，给 Vitest 子进程提供统一的演示日期，使用 Node 内置测试时钟，保留全量检查。先针对原失败用例验证，再重跑移动端完整命令、浏览器与同步脚本自带检查。只在当前命令内显式加载，不改时区、系统时间、Vitest 配置、A 轨、包或同步程序。
- 浏览器报告显式输出参考日期、星期、回顾区间和长图日期。睡眠样本计五晚，共 2,310 分钟，均值为 462 分钟。修改当晚入睡耗时后另验 460 分钟，区分编辑前后。
- 补充自检通过，所需文件 testClock.mjs、verify.mjs 与说明均在原型白名单内，无跳过、删除或替换用例步骤。

### 8.1 截图复核后的收尾计划

1. 320×630 截图里拾光的开始按钮被底栏遮住一部分，竹笺的进度数字也被截断。先在 verify.mjs 增加首屏可见性断言，再收紧 focus.css 和 routes.css 的短屏纵向空间，保留按钮热区，复核小桌面并排及窄屏。竹笺纸页标题改成「日记」，消除与底栏「记录」的歧义。
2. 助手查到多段专注时，纯文字的时刻、目标和时长连在一起，且只能跳到整天。把本次回复涉及的分段和原记录 ID 一并留在消息里，保留可复制的纯文本和本地模拟提示，分段可点回该天的原记录；竹笺按正文读，刻度可对照时长，拾光按发生时刻看。近七天回顾补上可点按日期的专注分布，遵循同一区间，无记录不补造。涉及 assistant.ts、assistant.test.ts、AssistantView.tsx、assistant.css、useConversation.ts 与 verify.mjs。
3. 核查计时期间切日期后从首页回到正在计时的路径，确保打开的是今天的表盘；复核日记、助手、记录及计时在三台手机之间切换时的状态和文字。涉及 App.tsx、Home.tsx、verify.mjs。完成后更新 DESIGN_COMPARISON.md。
4. 自检通过。以上均在原目标内，只调整原型展示与样本操作，沿用第 6 节全部命令和第 7 节一次提交，无新增依赖或正式页面改动。

## 9. 同步前实测（北京时间 2027-01-02）

- Node 24.22.1、PowerShell 7.7.0。无测试时钟时，独立复跑 aiWorkbench.test.tsx 为 9 过、2 失败，未出现已到期的固定演示审批操作。显式按项目日期运行后，移动端类型检查和 ESLint 均通过，23 个文件共 162 项测试通过，包括原型 3 个文件的 21 项。无用例被排除。Expo 已安装包另有源映射缺少源文件的提示，未改动依赖。
- Chrome 回归的演示日为 2027-01-01 星期五。近七天是含演示日在内的 2026-12-26 至 2027-01-01，当周周条为 2026-12-28 至 2027-01-03。以 1600×1080 和 1100×745 检查并排，以 390×844 检查三条主要路径，补测 320×630 深色和 390×452 输入场景。浏览器报错和外部页面请求均为零。此为浏览器模拟，未在实体手机验证输入法或系统安全区。
- 最终一次同步前浏览器回归输出 179 张截图。按屏幕和流程审看图集，修订后比对未变图片及重看变化部分。短屏可完整看到竹笺进度、刻度自定义时长的表盘、拾光开始按钮。回复中的专注片段、七天图表均能打开对应明细。计时跨页不丢，历史时长和当前表盘可分开访问。
- 2027-01-01 的三张长图均宽 1080px。竹笺、刻度、拾光默认高度依次为 3887、4273、4442px；替换长日记后分别为 5258、5439、5607px，均可看到尾部。抽查正文、次要文字及主按钮的配色对比，浅色最低 5.36∶1，深色最低 8.65∶1。没有对所有图文背景宣称无障碍达标。
- git diff --check 与 B 轨白名单预检通过，38 个改动文件均在原型目录。最后一项属于同步完成后的独立复核，通过 Git 和进度文件在交付时确认，不为勾选清单再造一次提交。
