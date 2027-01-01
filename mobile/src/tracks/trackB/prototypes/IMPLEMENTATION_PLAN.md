# 青竹移动端 · 三套手机原型返修计划

2027-01-01　|　feat/mobile-main　|　开始时 2325a88020b43a15dee74ccefb269c5b59751e47　|　M1-B-Proto，B 轨 10%

## 目标与边界

让试用的人拿同一份生活记录，分别试一次读日记、安排任务和随手补记，比较页面层次、拇指路径、夜间阅读和分享图。保留三个名字以便复试，不预选路线。用户确认前在比稿关停止，M1-B 到 M4-B 及 M8 保持原状。

只改本目录。唯一额外写入是最终指定打卡脚本自动维护的 docs/plans/progress/track-b.json。主工作树、移动端正式页面、共用入口与契约、两轨其余目录、依赖、桌面端、真实资料均保持原状。复用已开的原型专用服务，不启动桌面默认配置。不调模型、不取密钥、不连接设备、不花费生成额度。预览仅在本页内存变化，刷新或确认重置后复原，不宣称存入相册。

## 基线核对与纠偏记录

- 2027-01-01，原型对照总计划第 2.2、3、4、5 节。旧版的 AI 助手只有三项固定问答，不能输入或继续聊。原型可以模拟回复，但用户完成一轮交互所需的控件、状态和可核验的结果必须保留。验收用自填文字、追问、切换会话、修改后确认、取消与撤销，禁止只断言页面存在。
- 旧版进度行像按钮却点不动，点任务标题会直接改状态，常吃在一套里直接记账，水杯不能按，离开专注页计时归零。各套可改变动作位置，三套的落笔结果、撤销对象和日期归属必须一致。复核每个主入口和长图，不能用换色或插画替代交互差异。
- 查询口径按本工作树实装优先，并核对 docs/product/modules 下的 ai-assistant、daily-summary、task-manager、health-records、app-shell-and-global-entry、focus-timer 与 habit-tracker-and-countdown 说明。桌面端按侧栏分散组织记录，手机记录中心六个入口来自 mobile/src/tracks/trackB/index.tsx。五标签按 mobile/app/(tabs)/_layout.tsx。
- 对话参照 src/pages/AIAssistant/index.tsx 和 src/components/AIAssistant 下的 ComposerBar、ChatMessageList、AgentPendingApprovalCard、CompletedActionsCard、ConversationSidebar。快捷模式只挂到输入框，显式发送后单轮使用，记录查询只读。工作台有停止、引用、复制、待确认、依据、历史和撤销。仅演示有数据依据的子集，其他请求说明边界。冻结适配器的 runTurn 对任何消息均提议建任务，种子历史里也有固定推断，不能作为当前查询回复。
- 首页对照 src/pages/DailySummary.tsx、src/pages/home 下的 HomeHero、HomeGoalsCard、HomeHabitsCard、HomeDietCard、HomeJournalCard 以及 src/shared/summaryAggregation/daily.ts。今日记录与日记库共用正文。普通计划不含进度项目。任务管理采用 src/pages/task-manager/components/TaskManagerQuadrantView.tsx 的四象限加待定，列表与象限读同一笔任务。
- 健康记录按 src/pages/HealthRecord/components 下的 DietHealthSection、SleepHealthSection 与 src/pages/DietRecord/components/WaterTracker.tsx。常吃只填表，快捷量为 200、350 或 500 mL，点杯子置量，撤回最近一笔。睡眠按醒来日，质量五档具名。按本轮限制在此留存纠偏，不改仓库公共台账与正式产品说明。

## 架构取舍

只补输入框会让对话与当天数据分离，三个页面仍难以比较。拆成三份应用会重复计算日期、计划、饮水与撤销。采用一个原型会话管理数据、导航和计时，分别实现三套首页、记录入口、助手入口与长图结构。宽屏联动主页面与数据，独立滚动，浮层只在操作的手机打开。切单套继续读同份记录，提供可直达的方案链接。

数据来自 mobile/src/contracts/MockPlatformAdapter.ts 的 createDemoSeedDBData 与只读演示资料，必要的文字润色只在副本进行。统一经 mobile/src/shared/desktopCore.ts 和 @desktop-core 只读纯函数获取日期、计划、课表、睡眠、习惯、字数、饮水及图标。原型局部状态只承担演示输入、审批与展示，不实现另一套正式业务层。撤销只针对相应变化，避免用旧记录覆盖后来修改。用本地字体、原有品牌图标、为内容绘制的矢量画面和真实进度图形。两态有独立纸色、文字与操作对比。

## 原子步骤与文件职责

下列相对文件均在 mobile/src/tracks/trackB/prototypes/，新增项已注明。

1. 复读以上基线和脚本，确认本机专用预览与原有忽略目录。先完成本计划自检，记录复发场景。
2. 扩展 model.test.ts，新增 assistant.test.ts，先写跨年、单次重复任务、饮水置量与撤回、睡眠、对话只读与待确认动作断言，在实现前确认能发现缺口。
3. 更新 model.ts，集中演示副本、可见记录筛选、周条、任务单次覆盖、健康编辑和时间线，校验并保留原对象其余字段。新增 assistant.ts 做本地输入识别、上下文追问、引用依据和可逆的演示动作，未知输入如实反馈。
4. 更新 App.tsx、ui.tsx、main.jsx、style.css。五标签、主页面联动、返回来源、每套链接、日期、通知、重置与主题走同一入口。输入区避让键盘、安全区，支持触控、焦点、退出和减少动画。沿用 index.html、vite.config.mjs、.gitignore 的独立预览边界。
5. 重做 Home.tsx、art.tsx、routes.css、meter.css。竹笺以完整日记和页边快记为先，刻度优先下一项任务和单按喝水，拾光从最近一笔沿时间补记。分别试翻日、周条、日期选择、任务、习惯、专注、日记和健康快记。
6. 重做 Records.tsx、records.css、Sheets.tsx，按需新增 Health.tsx、Focus.tsx、useClock.ts、Tasks.tsx、forms.css。实现六入口、可读的样本详情、任务清单与象限编辑、习惯勾选、明日计划、日记保存、饮食常吃填入和编辑、逐笔饮水、跨夜睡眠与短时计时。高级编辑、设备与同步明确只在正式版范围。
7. 新增 AssistantView.tsx、useConversation.ts、assistant.css。实现消息输入、发送与停止、阅读历史、新对话、模式、引用与复制，查询日期和依据。明确可编辑的写入建议，确认后可到对应记录查看并撤销。用自填消息检查没有暗中落笔或发送网络请求。
8. 重做 Poster.tsx、poster.css，保留 1080 像素实宽与自适应测高。分别使用日记排版、任务与时间分布、按时刻编年。逐一检查超长正文末尾、原尺寸查看、页脚与主题。
9. 更新 verify.mjs。扩展三套宽屏与 390×844 触控回归、跨日、五标签、两种任务视图、真实键入与多轮、快记、撤回、长图、键盘和窄屏。输出存到 .checks 的新子目录，保留原图与缓存。人工看图排查遮挡、错字、信息密度与无效操作。
10. 依据实测改写 DESIGN_COMPARISON.md，给出同题试用路径与代价。跑全套检查，确认变化逐个在本目录，预览仍在线，最后只交一组返修并核对远端。

## 验证与提交切片

在指定移动工作树根目录使用 pwsh。日期固定 2027-01-01 星期五，周条跨 2026-12-28 至 2027-01-03。自选日也按日历实际星期计算。

    $p = 'mobile/src/tracks/trackB/prototypes'
    npm --prefix mobile run test -- src/tracks/trackB/prototypes
    npm --prefix mobile run typecheck && npm --prefix mobile run lint && npm --prefix mobile run test
    $env:PLAYWRIGHT_EXECUTABLE_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
    node "$p/verify.mjs"
    git diff --check
    git status --short --branch -uall
    node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M1-B-Proto --percent=10 --dry-run
    (Invoke-WebRequest 'http://127.0.0.1:4387/').StatusCode

预览缺失时使用下列命令。根 dev 脚本为 vite，启动时只传专用配置。若 4387 已有正确服务，保留进程，额外启动验证使用另一空闲回环端口并只结束验证进程。

    $env:Path = (Resolve-Path 'mobile/node_modules/.bin').Path + ';' + $env:Path
    npm run dev -- $p --config "$p/vite.config.mjs" --configLoader native --host 127.0.0.1 --port 4387 --strictPort

仅一个同步切片。先核对分支、状态、白名单及远端，出现范围外文件停止。所有检查通过后执行一次，不跳检查、不强推，随后核对状态、远端提交、打卡及预览。

    node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M1-B-Proto --percent=10 --type=fix --summary="返修青竹移动端三套交互原型与本地对话体验" --details="重做三套首页、记录路径与总结长图|按桌面交互补齐多轮演示、确认与撤销，校正健康和任务反馈|核验移动端检查与宽窄屏操作，B 轨保留 10% 等待选型"
    git status --short --branch
    git rev-parse HEAD
    git ls-remote --heads origin feat/mobile-main

## 验收清单

- [ ] 比稿页面三种层次与单手路径可分辨，五标签、日历与六个记录入口逐套可达。
- [ ] 真实键入、多轮、切换、新对话、停止、确认与撤销可体验，显式标出演示，不进真实模型与数据。
- [ ] 首页、清单、四象限、勾选、习惯、专注、快记、日记、长图的同一日期数据一致。
- [ ] 两态中文清晰，无按钮遮挡；三套长图 1080 像素随内容增长，窄屏与宽屏均已看图复核。
- [ ] 指定三项工程检查和浏览器验证通过，变更无越界，专用预览在线。
- [ ] 脚本仅同步本轮原型与 B 轨打卡。返回试用链接与选项，停在 10%。

实施前自检通过。已核对 2325a880、轨道进度、指定命令、参考文件、已安装工具、专用端口和忽略目录。未发现未定占位，新增文件均在原型范围内。
