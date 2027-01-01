# 青竹移动端 M1-B-Proto 实施计划与自检

2027-01-01 · feat/mobile-main · 起点 0ac74aa2 · 仅前置比稿

## 目标与边界

林青竹的同一天，在手机上读、记、查。用户在浏览器里切换三个可操作的手机画框，比较回顾、执行与按时间补记哪种更适合天天用。验收截至 B 轨 10%。路线由用户拍板，本轮不进入正式页面、原生相册、真实 AI、持久化或合流。

开发位置仅限 mobile/src/tracks/trackB/prototypes/。以下新文件均相对这个目录。唯一额外写入为指定打卡脚本管理的 docs/plans/progress/track-b.json。不改主工作树、冻结入口、桌面源码、包依赖或 A 轨。此处记录本轮偏好与限制，原型不变更正式产品说明。

## 架构取舍

1. 三个静态网页复制数据虽快，但日期、勾选和长图数字容易偏离。直接改原生外壳会提前固化路线，超出比稿范围。
2. 采用独立浏览器入口，复用 mobile 已安装的 React、Vite 和现有测试工具。用 createDemoSeedDBData 生成会话内副本，通过 mobile/src/shared/desktopCore.ts 的 buildDailySummaryPayload 汇总，复用桌面饮水模型、任务象限命名和图标。预览构建隔离真实平台入口，禁止访问真实用户资料。
3. 只共享日期、记录、按钮语义、录入校验及浮层。三套首页分别以手账、量化安排和时间线组织。长图独立按 1080 像素宽排版，按内容自然增长。只预览，不宣称存入相册。使用已有寒蝉锦书宋和本地无衬线中文，插图用随主题变化的矢量图形，避免外部资源。

## 原子步骤与文件职责

1. 核对工作树、空白改动清单、四份指定文档、演示数据、桌面统计、脚本白名单。写本计划并复核。
2. 新建 model.test.ts，先写锚定 2027-01-01 周五的断言，覆盖跨年、独立日期、单次重复任务、睡眠跨夜、饮食和饮水；model.ts 负责不可变演示数据变更和每日展示模型。
3. 新建 index.html、main.jsx、vite.config.mjs 和 .gitignore。开发服务仅监听本机回环地址，专用构建设置隔离原生依赖，自动化截图和构建缓存均放本目录并忽略。
4. 新建 App.tsx、ui.tsx、art.tsx 与 style.css。实现顶部切换、宽屏并排、深浅色、手机安全区、五标签、通用按钮和矢量插画。统一动效减弱、键盘焦点和窄屏适配。
5. 新建 Home.tsx 与各路线样式。竹笺可翻日、读日记和展开底部快记；刻度以周历、分项进展和一按喝水为先；拾光按时间点继续记录。三套均能操作任务、习惯、健康、专注、日记。
6. 新建 Records.tsx、Sheets.tsx 与相关样式。实现记录中心、任务清单和四象限、饮食常吃与自填、加水和撤销、睡眠时间与质量。让其他标签有可试用的本地内容，避免误认为已接入正式服务。
7. 新建 Poster.tsx 和长图样式。实现三种排版、浅深色跟随、按实际内容测高、缩放滚动和返回。新建 verify.mjs 进行浏览器回归，检查真实宽度、日期、页面、按钮、录入反馈、键盘、窄宽屏和中文。
8. 写 DESIGN_COMPARISON.md，列出体验路径、优缺点、适用人群、产品取舍与原型限制。按下方验证，通过后只运行指定同步脚本并停工。

## 验证与提交切片

均在移动工作树根目录用 pwsh 执行。浏览器脚本使用本机已有 Playwright，未在仓库安装时通过 PLAYWRIGHT_PATH 指到本机可用模块。

    $p = 'mobile/src/tracks/trackB/prototypes'
    npm --prefix mobile run test -- src/tracks/trackB/prototypes
    npm run dev -- $p --configLoader native --host 127.0.0.1 --port 4387 --strictPort
    node "$p/verify.mjs"
    npm --prefix mobile run typecheck && npm --prefix mobile run lint && npm --prefix mobile run test
    git diff --check
    git status --short -uall
    node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M1-B-Proto --percent=10 --type=feat --summary="完成移动端多版本可交互界面原型比稿"


开发启动使用原型目录，避免启动有真实数据的桌面程序。确认本机预览 http://127.0.0.1:4387/ 持续可用。验证后仅一个提交切片，脚本统一记录计划、原型、说明、测试与 B 轨进度，正常拉取、推送 feat/mobile-main，遇冲突不强推。

## 验收清单

- [x] 三种首屏结构、常用动作与长图各有差别，顶部直达每套方案和浅深两态。
- [x] 以同份演示数据联动更改，跨年切换、取消、撤销、恢复均可验证。
- [x] 完成五标签、清单与四象限、快记三类代表动作，导出预览 1080 像素且末行可见。
- [x] 核查中文、触控、无横向溢出、键盘可用，宽屏与窄屏均可完成主流程。
- [ ] 项目检查无错误警告，改动列表无越界，预览在线。打卡提交与推送完成后暂停等选型。

自检已核对基线、演示函数、共享出口、根启动脚本、移动端三项命令、预览端口及 B 轨白名单。以上将创建的本地文件与已有依赖分列，没有待选产品规则，方案名只用于本轮比稿。
