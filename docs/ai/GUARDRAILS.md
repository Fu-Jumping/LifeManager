# AI 规则与偏好治理（Guardrails）

适用范围：本仓库所有 AI 工具（Claude / Codex / Cursor / Trae）

最后更新时间：2026-12-31

## 0. 阶段 6 用户硬性例外（2026-11-27）

- 日期：2026-11-27
- 例外点：阶段 6 已把任务管理、日历、专注、统计、设置、笔记/日记库、健康/饮食、项目陪跑八个页面合并为纸面页面，并从运行时 manifest 移除 `taskManager`、`calendar`、`statistics` 三组温室素材。
- 阶段 5 更新（2026-11-27）：温室系统本体已拆除。`GreenhouseModal`、`GreenhouseSegmentedControl`、共享温室背景、`src/components/greenhouse-modal/`、`src/styles/greenhouse.css`、`src/assets/figma-greenhouse/`、`src/assets/daily-summary-garden/`、温室 QA 脚本等均已移除；`PaperModal` / `PaperSegmentedControl` / 纸面浮层类名是唯一基线。`2.8.1`、`2.8.2` 及其他温室高拟真 Gate 对已拆除温室的要求全部失效；第 7 节台账条目中涉及温室组件、温室素材、温室 QA 脚本（`figma-greenhouse-parity.mjs`、`greenhouse-modal-qa.mjs`）的触发条件与检查项一并失效，仅作历史记录，不得据此恢复温室或引用已删除路径。
- 必须保持：任何阶段不得恢复温室素材与温室场景；`2.8.1` 任务管理 Figma 温室工作台 Gate 与 `2.8.2` 数据统计 Figma 温室工作台 Gate 已随温室拆除而失效，其滚动合同、瞬态滚动条等与视觉无关的条款仍有效。
- 原因（用户视角）：页面应读成暖白纸面、无玻璃模糊、无温室装饰，和历史温室稿不再一致。
- 原因（产品设计视角）：路线图已确定全站纸面化；温室系统已在阶段 5 拆除，不再存在待删代码。
- 约束标签：非 bug / 禁止自动纠偏 / 改动前需二次确认
- 关联模块：TaskManager / Statistics / figmaAssetManifest / 纸面页面合并

### 0.1 迁移收口更新（2026-11-28）

- 生产代码中的旧温室类名与测试 id 已全部改为 paper 命名；专注场景组件已改名为
  `FocusTimerPaperScene`（测试 id 同步改为 `focus-paper-scene`），旧温室布局补位工具文件已删除。
- 后续不得新增 `*-greenhouse-*` 类名/测试 id；历史台账中的 greenhouse 字样仅作记录，
  负向守卫只允许检查已删除的 `figma-greenhouse` 素材路径或已删除的装饰类名。
- 历史台账中要求保留「植物温室」「沙漏背景」或清除背景回到植物图的条目全部失效；
  当前唯一内置预设为「纸面光影」，清除背景只回到该预设。

## 1. 规则优先级与目标

- 本文件是“执行规则 + 偏好治理 + 防复犯台账”的唯一详细来源。
- 当实现方案与本文件冲突时，默认以本文件为准；除非用户在当前会话明确指定例外。
- 目标：
  - 从用户使用角度：保证可读、易用、一致、少打断。
  - 从产品经理设计角度：保证规范稳定、可复用、可审计、可回溯。

## 2. 强制阻断 Gate（未通过不得宣称交付完成）

### 2.0 详细计划文档 Gate

- 新增功能、较大行为修改、跨模块改动、跨进程 / 持久化 / 同步边界改动，以及任何需要多文件协同的重构，必须先写详细实施计划文档。
- 计划文档必须在开始写代码前完成并自检准确完整；没有计划文档时，绝对禁止直接实现。
- 详细计划文档必须具体到原子步骤，至少包含：
  - 目标与范围
  - 架构取舍和 source of truth
  - 涉及文件与职责
  - 测试先行或回归验证步骤
  - 提交切片
  - 最终验收清单
- 计划自检必须确认无 `TBD`、`TODO`、不存在路径、模糊验证命令或“以后补”式占位。

### 2.1 UI 修改 Gate

- 每次新增或修改 UI 元素后，必须检查：
  - 响应式适配（至少覆盖常见窄屏与宽屏布局）
  - 固定浅色基底适配（颜色对比、图标可见性、阴影与边界可读性）

### 2.2 命名一致 Gate

- 同一概念在跨页面、跨功能、导出图、设置项中必须统一命名。
- 命名冲突时，优先沿用当前线上界面已存在名称。
- 用户明确要求 1:1 复刻原型时，界面叫法以原型原文为准；只有涉及真实数据含义不同时才保留应用自己的叫法（2026-12-07 新口径，详见同日台账）。

### 2.3 文档更新 Gate

- 当出现明显功能修改（新增模块、用户可感知行为变化、命名变化、信息结构变化）时，必须同步更新 `docs/ai/*`。
- 如果本轮已建立或正在维护 `docs/product/*` 产品说明文档，则当出现明显功能修改（新增功能、逻辑调整、信息结构变化、主要交互变化）时，也必须同步更新对应产品文档。
- 纯 UI 修复、样式修补、文案微调、纯 bug 修复如果不改变产品能力边界或用户理解方式，可以不更新 `docs/product/*`。

### 2.3.1 提交信息格式 Gate

- 提交信息必须使用“英文关键字 + 中文摘要 + 中文无序列表”格式。
- 标题格式为 `<type>: <中文摘要>`，例如 `feat: 添加专注悬浮窗运行态`。
- 正文必须使用中文无序列表描述关键改动、验证或风险。
- 常用英文关键字包括 `feat`、`fix`、`docs`、`test`、`refactor`、`chore`。
- 提交频次默认不要过高：除非用户明确要求更细粒度保存，否则应在一个较完整、可验证的功能阶段完成后再提交。
- 推荐提交粒度是“较大的功能阶段 / 一组强相关改动 / 一个完整 bug 修复闭环”，不要因为修改了少量文件、刚通过一个小型测试、或刚完成一个很小的实现切片就立刻提交。
- 对正在进行的大功能，应优先把“模型/API + 主要 UI 接入 + 定向验证”这类可一起回滚的强相关改动合并为同一阶段提交；计划文档可以单独提交，但普通实现过程不按原子步骤高频提交。
- 若本轮按阶段多次提交，每次提交都必须遵守该格式。

### 2.4 架构演进 Gate

- 新增功能和 bug 修复时，不能把“最小补丁 / 最小改动”当作默认唯一正确路线。
- 若任务触发“详细计划文档 Gate”，必须先完成计划文档，再执行本 Gate 的方案级比较并落到计划文档中。
- 在准备落补丁前，必须先做一次方案级评估，至少比较：
  - 局部补丁路线
  - 改动面更大但更稳妥的重构路线
- 必须先判断是否存在更适合长期演进的重构方案；如果存在，应主动向用户提出。
- 允许建议较大范围重构，只要它能明显改善：
  - 边界稳定性
  - 模块职责清晰度
  - 复用性
  - 可测试性
  - 后续扩展路径
- 只有在重构收益不成立、范围与问题明显失衡，或用户明确要求短期折中时，才退回局部补丁路线。

### 2.5 踩坑回填 Gate

- 若用户指出“改错 / 效果不理想 / 方向不正确”，本轮必须在“误改踩坑台账”新增记录。

### 2.6 关键对话回填 Gate

- 若用户在对话中明确提出关键修改、关键错误、关键纠偏意见或需要长期记忆的约束，不能只停留在当前会话。
- 必须按内容类型回填到统一台账中的至少一类：
  - 误改踩坑台账
  - 用户硬性例外台账
  - 用户偏好台账
  - 关键对话记录
- 若本轮涉及明显功能修改或规则更新，还必须同步更新 `docs/ai/*`。

### 2.7 中文渲染 Gate

- 每次修改或新增界面文字后，必须检查中文渲染是否正常（无乱码、无异常编码替换字符）。
- 重点检查：设置页、卡片标题、按钮文案、Tooltip/Popover、空状态文案。

### 2.8 Figma 高拟真 / full-bleed 场景 Gate

- 触发条件：用户提供 `.figma/*`、Figma 截图，或明确要求 `1:1`、`完全还原`、`不砍素材`、`不要省略贴图素材`。
- 实施前必须统计目标 Figma JSX/SCSS 中所有 `../image/*` 引用，形成资产清单；默认全部迁移到 `src/assets/...`，任何不使用项必须先让用户确认。
- 运行时代码不得直接引用 `.figma/*`；不得用通用 shell、AntD Card、半透明卡、渐变、伪元素或纯 CSS 近似替代设计稿中的关键贴图素材。
- full-bleed 温室场景页必须对齐当前合格的 `DailySummaryGardenScene`：App 内容区 `margin/padding` 清零，页面根层 `height: 100% / overflow: hidden`，背景层在真实可视区 `inset: 0` 铺满，不得出现普通内容页外边距、白边或二次包裹卡片。
  - **已拆除标注（2026-11-27）**：温室系统已整体拆除，`DailySummaryGardenScene` 组件与 `src/assets/daily-summary-garden/` 素材已删除；本条作为历史记录保留，仅其 full-bleed 容器要求（`margin/padding` 清零、根层 `height: 100% / overflow: hidden`、背景铺满可视区）继续适用于现存的 full-bleed 页面（`--scenic` 布局类名），不得引用或恢复温室组件与素材。
- 拟真贴图优先使用真实 `<img>` 或独立装饰 DOM；花盆、藤蔓、木牌、台历、玻璃瓶、水壶、篱笆等识别性素材不得无确认省略。
- 导出长图必须宽度固定、高度随内容自然拉伸；禁止固定高度、固定截图窗口或根容器裁切。背景必须有超长内容策略，不得出现整张背景重复、明显拼接线、重复水壶/藤蔓/footer，或拉长后突然空白。
- 交付前必须用真实界面截图对比 Figma reference，至少覆盖 `1920x1080` 与 `1180x860`；差异清单未归零或未获用户确认，不得宣称完成。

### 2.8.1 任务管理 Figma 温室工作台 Gate

> **已拆除标注（2026-11-27）**：温室系统已在阶段 5 整体拆除，任务管理现为纸面工作台；本 Gate 的温室素材、温室场景与温室视觉 QA 要求全部失效，不得据此恢复温室。下方与温室视觉相关的条款仅作历史记录；滚动合同、瞬态滚动条、表头对齐等与温室无关的布局条款继续有效。

- 触发条件：改动任务管理 `.figma/45_240` 高拟真 UI、任务管理 scenic 容器、五个显式视图布局、滚动边界或视觉 QA。
- ~~运行时素材必须位于 `src/assets/figma-greenhouse/task-manager/*`，并通过 `src/assets/figma-greenhouse/figmaAssetManifest.ts` 引用；运行时代码不得直接引用 `.figma/*`，不得改名丢失原始素材文件名。~~（已拆除：`src/assets/figma-greenhouse/` 已整体删除，任务管理不再使用温室素材。）
- 任务管理必须使用沉浸式内容容器。页面根、场景壳、主舞台、主工作区外壳和工具栏必须 `height/min-height` 明确、外层 `overflow: hidden`，不得退回普通内容页外边距、白边、AntD Card 换色或半透明卡片拼装。
- 不得把业务滚动“一刀切禁掉”。允许滚动以 `src/pages/task-manager/taskManagerScrollContracts.ts` 为准，包括列表竖向、看板列内和必要横向、四象限内、日历小任务框、甘特双向、进度项目列表 / 记录流、筛选小框。
- 所有任务管理业务滚动容器都必须使用 `useTransientScrollbar` 的 `transient-scrollbars` 类；页面根、场景壳、主舞台、主工作区外壳、工具栏不得进入业务滚动白名单。
- 列表固定表头必须与列宽实时对齐；看板木牌列头必须显示当前筛选结果数量且包括 `0`；甘特左侧任务列和时间轴表头必须使用同源拟物材质，周末列轻区分，今天列轻标记，左列拖拽只在会话内生效。
- 日历“更多”必须是日期旁边的小任务框，显示标题、状态、时间；点击任务打开现有任务详情弹窗并关闭小任务框，不新增正式日历弹窗。
- 任务管理页面不显示 AI 助手入口，但不得删除 `task-manager-open-ai-assistant` 事件和任务管理上下文构建能力。
- 交付前必须跑任务管理视觉 QA，至少覆盖 `1180x860`、`1920x1080`、`2048x1216`，并检查 `artifacts/visual-qa/figma-greenhouse/metadata.json` 中的背景资产、主工作区底边、异常滚动白名单、列表表头对齐和甘特材质。

### 2.8.2 数据统计 Figma 温室工作台 Gate

> **已拆除标注（2026-11-27）**：温室系统已在阶段 5 整体拆除，数据统计现为纸面工作台；本 Gate 的温室素材、指标植物、木质托盘、图表藤蔓等温室视觉要求全部失效，不得据此恢复温室。下方与温室视觉相关的条款仅作历史记录；横向分页、导出合同、滚动白名单等与温室无关的条款继续有效。

- 触发条件：改动数据统计 `.figma/45_569` 高拟真 UI、统计 scenic 容器、横向分页、统计导出、滚动边界或视觉 QA。
- ~~运行时素材必须位于 `src/assets/figma-greenhouse/statistics/*`，并通过 `src/assets/figma-greenhouse/figmaAssetManifest.ts` 引用；运行时代码不得直接引用 `.figma/*`，不得改名丢失原始素材文件名。~~（已拆除：`src/assets/figma-greenhouse/` 已整体删除，数据统计不再使用温室素材。）
- 数据统计必须使用沉浸式内容容器和 `statistics-figma-scene` 场景根（决策 S-7 保留该场景根命名）；页面视觉唯一来源是 `docs/design/2026-11-29-decarding-prototype.html` 的 `#page-statistics`（PAGE 7 + 第十四轮段），样式抽取在 `src/pages/Statistics/stat-prototype.css`，不得退回普通内容页白边、AntD Card 换色、半透明卡片拼装或纯 CSS 近似。
- （2026-12-06 修订，决策 S-1：横向分页舞台已按原型退役）统计页不是上下长页。页面根、`.stat-shell` 工作台、顶栏与主画布必须 `height/min-height` 明确并 `overflow: hidden`（主画布自身滚动）；内容通过左维度目录（`tm-rail-item` 七项：全部总览 / 专注投入 / 任务完成 / 项目与热力图 / 习惯坚持 / 睡眠记录 / 饮食与饮水，决策 S-4）在**同一页**切换展示，同页多图纵向滚动，无横向翻页箭头与翻页方向键，旧的分类短文案合同（`全部 / 专注 / 项目 / 睡眠 / 饮食`）随之退役。
- 输入框 / 日期选择器聚焦豁免守卫的旧消费者（方向键翻页）已随翻页舞台退役；若后续为统计页新增键盘交互，必须保留表单聚焦豁免。
- 不得把业务滚动“一刀切禁掉”。允许滚动以 `src/pages/Statistics/statisticsScrollContracts.ts` 为准：主画布 `wb-center-stage` 挂原型 `scroll-hint-y` 自滚；白名单只剩热力图「近半年 / 近一年」长条形态容器 `statistics-heatmap-scroll`（决策 S-5），必须使用 `useTransientScrollbar` 的 `transient-scrollbars` 类。
- 统计导出经导出弹窗（`StatExportModal`，决策 S-3：下拉仅真实存在的 PNG 通道）触发，不是当前横向页面截图。今日导出继续遵守每日总结导出合同；周/月/本年/自定义导出必须保留原有统计数据映射（本年走 range 模板，决策 S-2）。（2026-12-25 修订）全部 4 套导出长图（日/周/月/区间）统一升级为 `1080px` 宽、内容驱动高度、自动跟随浅/深色与 6 套主题色的新版纸面长图（取代历史 `1600px` 合同），且不得出现横向分页页码。
- 交付前必须跑统计测试与类型检查（`npx vitest run src/pages/Statistics`、`npx tsc -b`），并用隔离数据目录的 Electron 实机核对：顶栏左右对称、7 维目录徽标随区间变化、热力图默认近 60 天原型形态 + 点选读数条 + 三档窗口切换、读数气泡、导出弹窗开/关、浅深两态无乱码。

### 2.9 检查脚本日期锚定 Gate（2026-12-10 新增）

- 触发条件：编写或修改 `scripts/visual-qa/*`、`scripts/eval/*`、界面自动化检查、截图回归、数据核对脚本，或任何会读写「今天 / 本周 / 星期几」的检查。
- 硬性要求：实机与界面检查脚本严禁隐式依赖系统当前真实日期或星期。必须二选一：
  - 在脚本入口固定锚定日期（如 `const ANCHOR_DATE = '2026-12-10'`），并把锚定值写入报告或控制台输出；
  - 或从已有数据派生目标日期（如从数据库记录、文件名日期、任务自身日期读取），不得在断言中途再次读取「现在」。
- 如果业务确实需要「今天」，必须在一次运行开始时读取一次，冻结为本次运行的日期常量，并写入报告；同一天重跑必须得到同样结果，跨日运行必须能从报告的锚定值复现。
- 防复犯检查项：
  - 交付前人工检查新增脚本中的 `new Date()`、`dayjs()`、`Date.now()`，确认没有出现在断言目标或预期值计算里；
  - 报告必须包含本次运行的锚定日期 / 星期；没有锚定值视为检查未完成；
  - 涉及「本周 / 本月 / 补录 / 导出」的脚本，必须在报告中写明所选区间和选择依据。
- 关联模块：`scripts/visual-qa/*` / `scripts/eval/*` / `docs/ai/TESTING.md` / 统计导出 / 专注补录 / 周回顾。

### 2.10 全站界面组件统一防回流 Gate（2026-12-10 新增）

- 触发条件：新增或修改任何界面文件、样式文件、图标引用、弹窗或浮层。
- 标准来源只有两处：
  - 基础控件与场景原语：`src/components/design-system/` 的 18 个 `DS*` 组件与 `FigmaIcon`；
  - 桌面容器：`src/components/paper/` 的 `PaperModal`、`PaperPage`、`PaperPopover`、`paperFloatingPanelClassNames`、`paperModalCompatClassNames`。
- 严禁重新引入或新增：
  - `@ant-design/icons` 业务导入（唯一允许保留的是 `src/assets/figma-icons/iconRegistry.ts` 里的官方名称映射表）；
  - `lucide-react` 导入；
  - `.paper-btn` 类名；
  - `var(--color-*)` 旧颜色变量；
  - 业务代码里的裸 AntD `<Modal>` / `<Drawer>`（`PaperModal.tsx` 内部的标准承载壳、App 全局 AI 抽屉的 `paper-modal-drawer` 承载壳除外，且不得再扩散）；
  - 已淘汰的 `PaperButton`、`PaperTag`、`PaperTabs`、`PaperSegmentedControl` 过渡封装。
- 防复犯检查项（交付前必须给出原始命令与输出）：
  - `rg -n "<Modal\b|<Drawer\b" src -g "*.tsx" -g "!*.test.tsx"`：业务裸用必须为 0；
  - `rg -n -F "@ant-design/icons" src -g "*.ts" -g "*.tsx" -g "!*.test.*"`：业务导入必须为 0；
  - `rg -n -F "lucide-react" src -g "*.ts" -g "*.tsx" -g "!*.test.*"`：必须为 0；
  - `rg -n "\.paper-btn|var\(--color-" src -g "*.css" -g "*.ts" -g "*.tsx" -g "!*.test.*" -g "!*.snapshot.txt"`：必须为 0；
  - 未定义 `--lm-*` 变量必须为 0（定义来源包含 CSS、内联样式键、`setProperty` 运行时写入）；
  - 18 个 `DS*` 组件必须全部有生产或组件内部引用，零引用闲置数为 0。
- 关联模块：`src/components/design-system/*` / `src/components/paper/*` / `src/assets/figma-icons/*` / 全站页面与弹窗。

## 3. 台账机制（统一台账）

## 3.1 误改踩坑台账

记录字段：

- `日期`
- `错误现象`
- `错误方向`
- `正确做法`
- `触发条件`
- `防复犯检查项`
- `关联模块`

## 3.2 用户硬性例外台账

- 日期：2026-11-13
- 非 bug：`showInLibrary` 的产品语义维持「只控制空日记是否保留在日记库」（`electron/journalLibrary.ts` 可见性规则与 `docs/ai/DATA_MODEL.md` 口径一致），不升级为「显式 false 隐藏有内容日记」。
- 禁止自动纠偏：AI 候选卡已按此语义对齐（非空草稿不渲染该勾选、确认传 undefined），不得顺手改主进程规则。
- 若后续要改必须先二次确认：升级会让既有「showInLibrary=false + 非空正文」记录从日记库消失，属数据可见性迁移。
- 关联模块：AI 助手候选确认 / JournalLibrary / DATA_MODEL

记录“用户明确强调必须保持现状”的点，并标注：

- `非 bug`
- `禁止自动纠偏`
- `若后续要改必须先二次确认`

## 3.3 用户偏好台账

记录个性化偏好，并要求后续同类改动默认继承：

- 视觉偏好
- 文案偏好
- 交互偏好
- 命名偏好

## 3.4 关键对话记录

记录用户在对话中明确说出的关键修改结论、关键错误反馈、关键限制条件，确保后续排查或继续开发时可检索：

- `日期`
- `对话类型`（关键修改 / 关键错误 / 关键约束 / 关键偏好）
- `对话摘要`
- `落地动作`
- `后续约束`
- `关联模块`

## 4. 文案与命名规则

- 禁止在新卡片/新界面加入大段说明文字。
- 主标题、副标题、选项名保持词组级短标签，避免短句/长句/完整句。
- 解释性信息优先放在必要场景（如 tooltip、帮助入口），不占主界面核心信息密度。
- 跨界面提及同一功能时，命名必须先对齐现有主界面名称。
- 每次文案改动后，必须确认中文显示无乱码再宣称完成。

## 5. 沟通输出规则

- 面向用户提问、解释、写计划或交付说明时，禁止直接使用未解释的英文技术术语。
  - 允许在代码文件名、类名、命令、测试名中保留英文，但第一次出现在自然语言里时必须先用中文大白话说明它是什么。
  - 反例：直接问用户 “Portal 层 / z-index / variant / footer / decor / scroll 怎么处理”。
  - 正确做法：改成“下拉菜单、日期选择面板、删除确认气泡这类浮在弹窗上方的小面板要怎么显示”，必要时再括号补充代码里可能叫的名字。
  - 若用户已经指出术语看不懂，后续同一主题提问前必须先查近期问题记录、计划文档和本文件，不能只在当前回复里临时改口。
- 每次提问、解释、进度汇报、交付说明，必须同时包含：
  - `用户使用角度`
  - `产品经理设计角度`

## 6. 执行模板

## 6.1 误改踩坑记录模板

```md
- 日期：
- 错误现象：
- 错误方向：
- 正确做法：
- 触发条件：
- 防复犯检查项：
- 关联模块：
```

## 6.2 用户硬性例外记录模板

```md
- 日期：
- 例外点：
- 必须保持：
- 原因（用户视角）：
- 原因（产品设计视角）：
- 约束标签：非 bug / 禁止自动纠偏 / 改动前需二次确认
- 关联模块：
```

## 6.3 用户偏好记录模板

```md
- 日期：
- 偏好类型（视觉/文案/交互/命名）：
- 偏好内容：
- 默认继承范围：
- 反例（不应采用）：
- 关联模块：
```

## 6.4 关键对话记录模板

```md
- 日期：
- 对话类型（关键修改 / 关键错误 / 关键约束 / 关键偏好）：
- 对话摘要：
- 落地动作：
- 后续约束：
- 关联模块：
```

## 7. 基线条目（已知坑位与偏好）

## 7.1 误改踩坑台账（初始）

- 日期：2027-01-02（全站窄窗口侧边栏与检查器遮挡主内容区）
- 错误现象：① 全局顶级侧栏断点仅 `920px`，`960@100%` 仍占 `232px` 且窄窗手动展开后切页/`Esc` 不收起；② 周历右侧检查器打开后缩窗 `< 980px` 不自动收起，盖住主日历 `336px`；③ 任务管理右详情栏在 `980..1339px` 打开后再缩窗 `< 980px` 不收起，盖住主区 `328px`；④ AI 助手左会话栏断点仅 `760px` 且首帧按 `matchMedia` 估宽未禁动画，出现闪盖残影；⑤ 专注时钟读取取整的 `clientWidth`，默认 `110%` 缩放下 `[899.5, 900)` 与 CSS 容器查询失配；⑥ 笔记与日记库窄窗点大纲标题跳转后浮层大纲不收起。
- 错误方向：各页面仅针对单次跨越某个宽断点或仅针对左栏做折叠，忽略右检查器、中窄区间二次缩窗、首帧过渡动画、小数像素取整及临时展开后的退场动作。
- 正确做法：全局侧栏断点上移至 `1024px` 并在切页/`Esc` 时收起临时展开态；周历与任务管理右检查器同时监听跨 `< 980px`/`< 1340px` 与窄窗内峰值宽度缩减 `>= 80px` 或跨视口 `< 1024px`（平滑拖拽必触发、小幅抖动不误关，周历仅宽→窄被动折叠拉宽后恢复）；AI 助手左栏断点上移至 `900px` 并加 `data-layout-ready` 禁首帧过渡；专注时钟增加 `railReady`（双帧 `rAF` 后置 `true`）与 `data-rail-ready="false"` 首帧禁过渡消除 `1072px` 切入滑出闪盖，各监听统一以 `borderBoxSize`/`getBoundingClientRect().width` 浮点宽为准；笔记与日记库窄窗点大纲标题自动收起。
- 触发条件：新增或调整任何全局/页内侧边栏、右侧详情检查器、大纲浮层、缩放比例或断点阈值时。
- 防复犯检查项：交付前同时跑「冷启动窄窗」「中窄窗内二次平滑缩窗（`1200→872`、`1072→872`）」与「切入首帧连续采样（`50/200/450/900ms`）」三类测试，并核查 `getBoundingClientRect().width` / `borderBoxSize` 浮点宽与 CSS `@container` 阈值严格一致。
- 关联模块：`src/App.tsx`、`src/pages/Calendar/index.tsx`、`src/pages/task-manager/TaskManagerScene.tsx`、`src/components/AIAssistant/ChatShell.tsx`、`src/pages/AIAssistant/index.tsx`、`src/pages/AIAssistant/index.css`、`src/pages/focus-timer/useFocusZenAndShortcuts.ts`、`src/pages/focus-timer/FocusTimerPaperScene.tsx`、`src/pages/focus-timer/focus-prototype.css`、`src/pages/Notes/index.tsx`、`src/pages/JournalLibrary/JournalLibraryWorkspace.tsx`。

- 日期：2026-12-31（青竹介绍页的下载入口）
- 错误现象：首屏两个主按钮都用于演示，准备安装的访客找不到下载入口。
- 正确做法：主按钮留给 Windows、macOS 与 Android（2027-01-01 增加预留入口）。未开放的平台明确展示状态，正式地址就绪后独立启用。Mac 版让访客按芯片选择。AI 助手保留导航入口与首屏之后的独立展示，播放导览移至实拍下方。
- 触发条件：调整介绍页首屏、产品导览或发布配置时。
- 防复犯检查项：未开放时没有下载链接，不自动关联旧安装包。验证分平台、分芯片的下载目标，检查窄屏、导览及 AI 导航，导出长图示例继续只供浏览。
- 关联模块：`website/`、`scripts/visual-qa/website-check.mjs`。

- 日期：2026-12-31（青竹介绍页的配色）
- 错误现象：首屏与 AI 助手的青绿、青色和蓝色光带让页面偏向企业软件风格，和青竹桌面端的日常使用感受有落差。
- 错误方向：沿用参考网站的冷色效果，只调整按钮，或给整页套暖色滤镜，导致真实软件截图也被改色。
- 正确做法：按桌面端默认纸面、近黑文字和叶绿强调色设计。浅绿与少量暖色只用于辅助层次，AI 由独立构图和滚动对话突出。保留实拍、品牌图标和导出图本身的颜色。2027-01-01 根据首屏反馈，仅允许首屏实拍和放大镜同步微调显示亮度、对比度与饱和度。用双倍设备像素重拍，禁止放大旧图充当高清素材，导览保持原色。
- 触发条件：调整介绍页的主视觉、功能演示或交互反馈时。
- 防复犯检查项：宽窄屏均检查标题、光带、星标、按钮、任务和按压反馈，验证文字对比度、图片原色及操作可见性。网页的颜色取舍不约束客户端主题。
- 关联模块：`website/`、`src/styles/paper.css`（色彩参考）。

- 日期：2026-12-31（青竹介绍页的自动演示）
- 错误现象：四个功能段只展示静态卡片，访客看不到任务被移动、完成、开始专注或总结切换的过程。
- 错误方向：用固定坐标的装饰箭头或自动派发真实点击，让指针偏离目标，或覆盖访客自己的操作。
- 正确做法：周历、看板、番茄钟和总结长图使用页面内的模拟指针循环演示。指针先移动到真实控件，再显示按下反馈并更新现有状态。进入视口才播放，同屏只保留一支指针。点击、按键、触屏、缩放、切换标签页或减少动态效果设置都能停止自动演示，访客操作不再被覆盖。
- 触发条件：调整产品介绍页功能片段或自动动效时。
- 防复犯检查项：确认四段都有移动、按下、状态变化和恢复，指针不能拦截输入，手动接管后不重启，窄屏无溢出，页面离开后停止。
- 关联模块：`website/features.js`、`website/features.css`、`scripts/visual-qa/website-check.mjs`。

- 日期：2026-12-31（青竹介绍页的滚动对话与展示范围）
- 错误现象：周历标题提到课表，访客在示例中却看不到课表。AI 对话需要逐个点选，总结示例还会引导下载文件。
- 错误方向：把客户端其他场景的能力写进当前片段，给每种展示都增加操作按钮。
- 正确做法：周历只讲当前看得见的任务改期。随页面滚动依次展示三段对话，保留原先的操作结果。总结区只切换每日、每周整图，不提供保存或局部翻页操作。
- 触发条件：调整周历文案、AI 演示和总结长图时。
- 防复犯检查项：核对标题和示例内容，验证双向滚动、触屏、减少动态效果、短屏阅读和原图尺寸，检查没有额外的保存入口。
- 关联模块：`website/`、`scripts/visual-qa/website-check.mjs`。

- 日期：2026-12-31（青竹介绍页的 AI 助手与总结长图）
- 错误现象：每个操作旁都放截图入口，分散注意力。AI 助手排在多个常规功能之后，访客很难发现它能查记录、协助做决定。
- 正确做法：取消页头和功能段的截图展开按钮，首屏点击不弹图。原始界面集中在首屏和播放导览内。AI 助手紧随首屏，独立展示多种模拟对话。总结导出用真实客户端的 PNG 说明效果。
- 触发条件：改动产品介绍页的导航、演示、导出样例或视觉层次时。
- 防复犯检查项：核对 AI 区顺序和独立布局，模拟对话有明确标识，改期可以回退，查询可以核对来源，长图可切换，随页面滚动可读到页脚。分别验证文件直接打开与本地 HTTP。
- 关联模块：`website/`、`scripts/visual-qa/website-capture.mjs`、`scripts/visual-qa/website-check.mjs`。

- 日期：2026-12-31（青竹介绍页的功能探索）
- 错误现象：把周历、任务管理和专注时钟做成整窗截图画廊后，访客要在缩小的桌面中自己寻找功能重点。
- 错误方向：将完整窗口的真实性要求扩大到每一段功能说明，导致页面反复展示整张截图。
- 正确做法：功能区参照 AI 段落，每次说明一个具体动作。可抽象无关细节，核心控件、标签、状态变化尽量与真实应用一致。首屏和导览继续使用完整截图，局部示例不附加截图展开按钮。
- 触发条件：变动介绍页功能展示或取图方式时。
- 防复犯检查项：逐项对照客户端，验证真实控件语义、示例操作与状态恢复、手机和键盘使用，以及整窗图只在首屏或主动打开时展示。
- 关联模块：`website/features.css`、`website/features.js`、`website/index.html`、`scripts/visual-qa/website-check.mjs`。

- 日期：2026-12-31（青竹介绍页的界面真实性）
- 错误现象：访客可能把首屏和导览中重绘的简化窗口当成安装后会看到的界面，形成错误预期。
- 错误方向：为了支持网页试用，另行排版桌面端的功能和控件，删减导航与信息。
- 正确做法：在同一版本运行桌面界面，使用虚构数据截取完整窗口。首屏、放大及导览复用原图，解说和操作按钮放在截图外。独立模拟对话明确标注。
- 触发条件：更换青竹产品页截图、介绍入口、导览或交互演示。
- 防复犯检查项：核对目标版本、整窗比例、侧栏、标题栏和控件，检查模拟标识。浏览器回归比对图片来源，拒绝旧仿制窗口回流。正式发布前用待发布版复核。
- 关联模块：`website/`、`scripts/visual-qa/website-capture.mjs`、`scripts/visual-qa/website-check.mjs`。

- 日期：2026-12-30（青竹本地产品介绍页）
- 错误现象：首版山水插画让用户联想到传统家装装饰画，软件体验被画面抢走了注意力。
- 错误方向：从品牌字面联想到竹林山水，把题材当作设计依据。
- 正确做法：用户选定浅色极简方向，参考 Linear 和 Apple 的展示层次。让可操作窗口与桌面实景成为主角，使用留白、光影、局部放大及操作反馈表现纵深。已弃用的插画不进入站点。
- 触发条件：调整青竹产品介绍页主视觉或演示方式时。
- 防复犯检查项：先核对首屏产品可读性和交互，区分样例与实景，检查手机断行、减少动态效果及本地直接打开。
- 关联模块：`website/`、`scripts/visual-qa/website-check.mjs`。该偏好只针对本项目产品介绍页。

- 日期：2026-12-29（`AI-03` / `XV-01` / `AI-06` 总结图导出与内外部 AI 协同三类系统性坑位）
- 错误现象：① 外部桌面 AI 客户端通过桥接调用 `task.create` / `journal.appendDailySummary` / `memory.save_fact` 等写工具时，先拿到了外部写租约，随后内部复用同一套 `toolBus` 写库却被 `humanEditGuard`（外部写租约守卫）当成人工写入直接拦截自锁；② 主进程 `broadcastAllDBCollections` 恢复/外部整批提交后逐集合发 `db:updated`，而前端 `DailySummary` 漏听 `progressRecords`、`Statistics` 漏听 `weeklyReviews` / `dietFavorites`、`WeeklyReviewModal` 只响应 `'all'` 或提前 `return`，导致页面与导出长图残存幽灵旧数据；③ 后台隐藏导出窗若照搬 `notes-export=1` 设 `parent: mainWindow` 或忽略 `window-all-closed` / `headlessLifecycle.isBusy` / 缩放与外链隔离，会在托盘态/无头态失效、误退应用、被 1.1× 缩放裁切或在 `local-only` 模式下外泄网络图片请求。
- 错误方向：① 外部写工具直接复用未透传 `ctx.externalBatchId` 的默认 `mutateDB` / `checkCanWrite`，且集成测试 mock 掉 `executeToolCall` 掩盖了真实生产接线自锁；② 广播发送端与各页面监听白名单各自维护，导出前又直接消费 250ms 防抖后的旧 React 状态；③ 把后台导图耦合进主窗口生命周期或借用主窗口事件桥接，而非独立沙箱隐藏窗与受管目录防线。
- 正确做法：① `toolMiddleware.ts` / `memoryTools.ts` / `agentRuntimeService.ts` 全链路透传 `ctx.externalBatchId`，仅当 `leaseManager.isActiveExternalBatch(batchId)` 核验通过时豁免外部写租约守卫（伪造批次与观战期人工写仍强拦截），并保留不 mock `executeToolCall` 的真 SQLite 接线集成测试 `electron/external/externalWriteWiring.integration.test.ts`；② `electron/db.ts` 在逐集合广播后同步补发 `{ key: 'all', value: null }`，`leaseManager.commitBatchInternal` 提交后统一广播，三大页面补齐集合监听并在点击导出前强刷 `getDB()` 快照（保留未保存手写草稿）；③ `electron/export/summaryExportService.ts` 的 `summary-export=1` 隐藏窗严禁设 `parent`、`window-all-closed` 排除活跃导出窗与托盘/无头态、`before-quit` 强制 `cleanupAllExportWindows()`、`headlessLifecycle.isBusy` 纳入 `hasActiveJob()`、强锁 `setZoomFactor(1)`、独立 `preload` 仅暴露 `window.summaryExportInternal` 且不接收 `db:updated`、`local-only` 采用载荷剥离 + 渲染剥离 + `webRequest.onBeforeRequest` 三道防线，所有写盘严禁接受任意 `outputPath` 并经 `exportArtifactRegistry` 白名单与专注锁屏门禁保护。
- 触发条件：修改 `toolMiddleware.ts`、`memoryTools.ts`、`agentRuntimeService.ts`、`electron/external/leaseManager.ts`、`electron/db.ts` 广播机制、页面 `DB_UPDATED_EVENT` 监听，或修改 `electron/export/*`、`summary-export=1` 隐藏窗与 `local-only` 隐私策略时。
- 防复犯检查项：`electron/external/externalWriteWiring.integration.test.ts`、`electron/export/summaryExportService.test.ts`、`electron/export/exportArtifactRegistry.test.ts`、`src/pages/Statistics/Statistics.refreshAndExport.test.tsx`、`src/pages/DailySummary.exportLifecycle.test.tsx` 与 `scripts/visual-qa/summary-export-electron-smoke.mjs` 必须持续覆盖外部真接线不自锁、双轨广播与导出前强刷、隐藏窗无 `parent` / 防误退 / `local-only` 断外链及原子递增防覆盖写盘。
- 关联模块：electron/external/* / electron/ai/tools/* / electron/db.ts / electron/export/* / src/pages/SummaryExport/SummaryExportApp.tsx / DailySummary / Statistics / WeeklyReviewModal

- 日期：2026-12-25
- 错误现象：① 用户口述当日已发生事件（全家吃黑椒肠/墨鱼蛋 + 给电动车充电 + 早八上分布式系统 + 吐槽旁边同学吵），助手只共情并记了有专属入口的饮食，漏收充电与早八也未询问；② `diet.create` 因非法标签枚举返回参数校验错误后，助手谎称“系统现在拦住了记录饮食和记住偏好这类操作”并许诺“等限制放开后再帮你补上”，用户要求重试删掉非法标签即成功。
- 错误方向：① 提示词与技能把记录触发偏重在显式指令词（“帮我记一下”），未规定“无专属结构化入口的当日已发生事实默认归口当日日记正文”，且 `emotional-support` 边界未排除含具体事件的轻吐槽；② `formatBlockedToolMessage` 对可修复的 `invalid_args` 也向模型发送 `"blocked": true`，导致模型将单次参数错误误归因为“系统限制”，且缺少运行期防假限制/防虚构未来补偿/强制重调护栏。
- 正确做法：通过 `classifyToolErrorCategory` 将 `validation_error` 与真实权限拦截彻底拆开（`validation_error` 不下发 `blocked: true`，引导同轮自修或删非必要可选字段重试）；提示词与 `capture-and-triage` 明确口述事件先共情再归口日记（假设句不记录）、“再试一下”必重调、拒绝前先查 `tools.load_extra` 并表述为“现有操作里没有这一项”；运行期接入 `detectFalseSystemRestrictionClaim`、`detectFabricatedFutureCompensationClaim` 与 `isExplicitRetryRequest` 静默自修（严守不误伤真实权限开关与无痕模式）。
- 触发条件：修改 `DEFAULT_AGENT_SYSTEM_PROMPT`、`toolMessageFormatting.ts`、`toolExecutor.ts`、`responseGuards.ts`、`stepRunner.ts` 或 `capture-and-triage` / `emotional-support` 技能时。
- 防复犯检查项：`agentLoop.test.ts`、`guardAndSkillFuzz.test.ts`、`l1EmptyDbLifecycle.test.ts` 必须持续覆盖 ①–④ 回归矩阵与真权限不误伤；`eval:wild` 持续包含 `W19`–`W22` 并在独立裁判中排查假系统限制/未来补偿承诺。
- 关联模块：electron/ai/agent/* / electron/ai/tools/sharedToolUtils.ts / electron/ai/skills/* / electron/ai/eval/realUser/wildBlindCases.ts

- 日期：2026-12-21（ISS-060）
- 错误现象：用户在真实桌面端让 AI 助手新建带计数的进度型任务或把已有普通时间段任务转为进度型任务时，全部被建成普通任务或直接被拒；第 5 轮重建还因为未识别字段被悄悄忽略，在用户库里多出 2 条带“（进度型）”字样的重复普通任务。
- 错误方向：① `writeTools.ts` 的 `VALID_DATE_MODES`、`task.create`、`task.updateFields`、`tasks.batch_update` 只覆盖了 `single / range / recurring`，长期与界面侧 `TaskEditModal` / `TaskDateConfigModal` 的第 4 种 `progress` 模式脱节，且缺少 `syncProjectTask` 归一化；② `task.create` 静默丢弃未知字段而非拦截报错，导致模型传入进度意图后仍落盘普通任务；③ 历史测试只在“预置现成进度型任务”上测了 `progress.log`，从未验证“从零新建进度任务”与“普通任务原地转换”；④ `readTools.ts` 日期区间与逾期逻辑漏掉 `dateMode === 'progress'` 的 `endDate` 与无截止日持续型项目。
- 正确做法：AI 写入工具与主界面弹窗共享同一套任务模式（`single / range / recurring / progress`）与单一状态规则 `syncProjectTask`；任何进度模式缺少合法 `progressConfig` 或误传进度别名必须显式拦截绝不静默建普通任务；修改已有任务 `progressConfig` / `projectKind` 走 Tier B 确认、保留原有 `currentCount` 与 `logs`，切回普通模式同步清理项目字段，并保证创建/转换/记进度/改状态/撤销全链路均有回归测试。
- 触发条件：扩展 `Task` / `DateMode` / `progressConfig` / `projectMeta` 数据结构，或修改 `writeTools.ts`、`readTools.ts`、`hitlGate.ts` 及规划类 `SKILL.md` 时。
- 防复犯检查项：凡在前端弹窗新增任务模式或关键字段，必须同步排查 `writeTools.ts`、`readTools.ts`、`hitlGate.ts`、`userFacingCopy.ts` 与 `agentUndo.ts` 的能力对齐；`writeTools.test.ts`、`readTools.test.ts`、`agentUndo.test.ts` 必须持续覆盖进度型任务创建、原地转换、防静默降级、日期跨度与完整撤销。
- 关联模块：electron/ai/tools/writeTools.ts / electron/ai/tools/hitlGate.ts / electron/ai/tools/readTools.ts / src/shared/ai/userFacingCopy.ts / electron/ai/skills/project-and-milestone-coaching/SKILL.md

- 日期：2026-12-21（ISS-059）
- 错误现象：官方 DeepSeek `deepseek-flash` 连续多轮对话中所有工具调用全部走 DSML/XML 文本解析而非标准原生 `tool_calls`，第 2 轮追问「你觉得有没有必要给这段时间设一些任务或者进度性任务」时出现 3 次 `{ name: "tool_call", args: {} }` 空调用触发重复停机，并被多轮防假检索规则把模型诚实写出的 600 字建议清空替换为「抱歉，刚才系统实际没有完成本地资料检索……」。
- 错误方向：① 此前 `ISS-054` 仅给 Kimi 开启 `encodeDotToolNames`，忽略了 OpenAI 与 DeepSeek 官方接口均强制要求函数名满足 `^[a-zA-Z0-9_-]+$`；带点号工具名（`records.query`、`skills.load`）直接报 HTTP 400 并被 `isNativeToolUnsupportedHttpError` 误判为“不支持原生工具”永久打入 XML 文本回退模式；② `xmlReactFallback.ts` 未处理 `<invoke name="tool_call">` 嵌套 JSON 或被抽空后的占位壳；③ `hasFreshLocalStoreLookupQuery` 粗放匹配裸「有没有」+「任务」，把征求意见类问句误判为强制查库，且在 `isSoftLanding` 收口时未核对 `detectUnverifiedReadClaim` 就覆盖清空正文。
- 正确做法：`agentModelCapabilities.ts` 全渠道默认开启 `encodeDotToolNames: true`（传输边界统一将点号转为双下划线、回包还原），确保所有主流 OpenAI 兼容接口均原生走标准 `tool_calls`；`xmlReactFallback.ts` 兼容解包占位 `<invoke>` 并跳过抽空占位壳；`hasFreshLocalStoreLookupQuery` 严格排除征求意见与规划建议句式，且 `isSoftLanding` 阶段仅在模型真实编造查库结论时覆盖保底提示。
- 触发条件：修改 `agentModelCapabilities.ts` 工具名编码策略、`xmlReactFallback.ts`、`hasFreshLocalStoreLookupQuery` 或多轮防假检索守卫逻辑时。
- 防复犯检查项：禁止关闭默认 `encodeDotToolNames` 导致向外发送含 `.` 的 `tools[].function.name`；`agentStep.test.ts`、`xmlReactFallback.test.ts` 与 `agentLoop.test.ts` 必须持续覆盖官方 DeepSeek 原生双下划线工具调用、占位 `tool_call` 解包与多轮意见问句零误伤。
- 关联模块：src/shared/ai/agentModelCapabilities.ts / electron/ai/xmlReactFallback.ts / electron/ai/agent/agentLoop.ts / electron/ai/providers/agentStep.test.ts

- 日期：2026-12-21（ISS-058）
- 错误现象：用户在打包客户端使用 DeepSeek 官方 `deepseek-flash` 并选“详尽”篇幅发送三门期末考试安排时，前 8 项工具均成功执行，但最终回复退化为误导性的「已到达本轮执行上限，以下是当前处理进展」（并夹带「未能完成项：检索历史对话」）。
- 错误方向：① 此前修 `ISS-036` 时仅调大反思信 `maxTokens` 到 2400，未顺手清理 `openaiCompatible.ts` / `azureOpenAI.ts` 主对话写死的 `1200` 上限；对于思考过程与正文共用 `max_tokens` 的推理模型（如 `deepseek-flash`、`deepseek-reasoner`、`Qwen3`、`GLM-5`、`o3`），3,607 字长思考直接吃光 1200 额度导致 `finish_reason: length` 且正文为空；② `agentLoop.ts` 对空正文既未识别 `length` 截断做压缩思考重试，又把所有空正文统一套用「已到达本轮执行上限」误导文案；③ 历史真模型测试集中在关闭思考的硅基流动旧模型，长期未覆盖强制长思考模型与 `deepseek-flash`。
- 正确做法：主对话与聊天默认输出上限统一经 `resolveDefaultAgentStepMaxTokens` 分层（常规模型 `4096`，思考类模型或开启思考深度 `8192`）；`agent_loop` 与 `fast_path` 遇到 `finishReason === 'length' | 'max_output_tokens'` 且正文为空时自动压缩思考重试 1 次（保持静态 `systemPrompt` 字节级不变），保底汇总必须如实区分截断/空响应/步数上限/安全保护；新增官方思考模型需同步登记 `agentModelCapabilities.ts` 与 `isModelInherentThinkingMode`。
- 触发条件：修改 `openaiCompatible.ts` / `azureOpenAI.ts` 输出参数、`agentLoop.ts` 收口/重试/保底逻辑、`agentModelCapabilities.ts` 或接入新思考型模型时。
- 防复犯检查项：禁止在主对话或聊天请求中写死 `<= 1200` 的 `max_tokens` / `max_output_tokens`；`agentStep.test.ts` 与 `agentLoop.test.ts` 必须持续覆盖思考模型 `8192` 上限与 `finishReason: 'length'` 空正文自动补救。
- 关联模块：src/shared/ai/agentModelCapabilities.ts / electron/ai/providers/openaiCompatible.ts / electron/ai/providers/azureOpenAI.ts / electron/ai/agent/agentLoop.ts / electron/ai/xmlReactFallback.ts / electron/ai/skills/academic-coaching/SKILL.md

- 日期：2026-12-21（ISS-057）
- 错误现象：开发态与测试环境全绿，但用户使用打包安装后的桌面端发送期末考试日程时，模型思考显示“技能目录里没给英文代号”并瞎猜 `exam-planning`，最终直接落入“我刚刚没有整理出完整回复”保底句。
- 错误方向：① `package.json` 的 `build.extraResources` 漏配 `electron/ai/skills/**/*.md`，导致打包产物只有源码环境加载成功、真实安装包内置技能为 0；② `fast_path` 既复用带“必调 `skills.load`”的系统前缀又传 `tools: undefined` 却未在尾部说明当前无工具，同时 `openaiCompatible.ts` 在 `!ctx.hasTools` 时无条件丢弃挽救出的 DSML 工具调用，而 `agentLoop.test.ts` 用 mock `runAgentStep` 绕过了 provider 导致自动升级链断裂一直没被发现；③ `tier0Perception.ts` 漏掉口语考试与多日期行程陈述。
- 正确做法：所有运行时需读取的非编译静态资产（如内置技能 Markdown）必须显式配置 `build.extraResources` 并在 `scripts/verify-startup-build.mjs` 对 `win-unpacked/resources/*` 做产物级核查；空技能目录不得输出必调指令头；跨层联动逻辑（如 provider 挽救调用 → `agentLoop` 快通道自动升级）必须补齐不 mock provider 的真实链路测试；在不破坏静态 `systemPrompt` 前缀缓存（`RL08`）前提下，在 `fast_path` 尾部显式注明无工具直答约束。
- 触发条件：新增运行时静态资源目录、修改 `package.json` 打包配置、修改 `skillLoader.ts`、`tier0Perception.ts`、`agentLoop.ts` 快通道或 `openaiCompatible.ts` `finalizeAgentStepResult` 时。
- 防复犯检查项：`skillLoader.test.ts` 与 `scripts/verify-startup-build.mjs` 必须持续校验 `extraResources` 与 `win-unpacked/resources/skills` 全部 `.md` 齐全且无 `.ts` 泄露；`agentLoop.test.ts` 必须保留使用真实 `createOpenAICompatibleProvider` 的快通道升级与危机隔离验证。
- 关联模块：package.json / electron/ai/skills/skillLoader.ts / electron/ai/agentIpc.ts / electron/ai/providers/openaiCompatible.ts / electron/ai/agent/agentLoop.ts / electron/ai/agent/tier0Perception.ts / scripts/verify-startup-build.mjs

- 日期：2026-12-21
- 错误现象：历史 `ISS-024` 修复后，用户在实际使用 DeepSeek 模型提问时仍看到整段 `<｜｜DSML｜｜ calls>` 内部调用标记直接打印在聊天界面且工具全部未执行。
- 错误方向：当初只按单次抓到的样本写了仅认单竖线 `<｜DSML｜` 的规则；在 `openaiCompatible.ts` 又复制了一份独立入口正则导致两处同步风险；测试只测了单一固定样本，离线 27 项门禁 `CP08` 压根未纳入 DSML 检查。
- 正确做法：所有模型内部工具/思考标记的识别、提取、脱敏与流式过滤统一收口到 `electron/ai/xmlReactFallback.ts` 单一事实源（`containsInternalToolOrThinkingMarkup` / `parseXmlToolCalls` / `stripInternalToolMarkup` / `createXmlToolTagStreamFilter`）；按「一类格式变体」防守（全角/半角多竖线、`calls`/`function_calls`/`tool_calls`、属性顺序与单双引号、孤立闭合标签与未闭合残片、逐字流式切分），并同步写入单元测试矩阵与离线门禁 `CP08`。
- 触发条件：新增或修改任何模型内部标记（DSML、XML `<tool_call>`、Kimi、`<think>` 等）的解析、脱敏或流式过滤逻辑时。
- 防复犯检查项：禁止在 `openaiCompatible.ts` / `azureOpenAI.ts` 手写重复的标记检测正则；单元测试与离线门禁 `CP08` 必须覆盖单/双竖线、全角/半角、变体容器名、属性乱序、孤立闭合标签及逐字符流式分片。
- 关联模块：electron/ai/xmlReactFallback.ts / electron/ai/providers/openaiCompatible.ts / electron/ai/eval/agentEvalSuite.ts

- 日期：2026-12-10
- 错误现象：界面检查与数据核对脚本曾按运行当天的「今天 / 本周 / 星期几」现算目标，换一天重跑就出现目标日期漂移、样本数对不上或补录区间失效。
- 错误方向：把「现在」当成稳定输入，没有在脚本入口冻结锚定日期，也没有把锚定值写进报告。
- 正确做法：脚本入口固定 `ANCHOR_DATE` 或从已有数据派生目标日期；确需「今天」时只在启动时读一次并冻结，报告写明锚定日期 / 星期与区间依据。
- 触发条件：新增或修改 `scripts/visual-qa/*`、`scripts/eval/*`、截图回归、导出 / 补录 / 周回顾检查时。
- 防复犯检查项：检查脚本不得在断言目标里直接调用 `new Date()` / `dayjs()` / `Date.now()`；报告必须含锚定日期；跨日重跑必须可复现。
- 关联模块：visual-qa / eval / statistics export / focus supplement / weekly review

- 日期：2026-12-10
- 错误现象：组件库统一后，历史代码里仍可能重新混入旧图标库、旧按钮类名、旧颜色变量、裸 AntD 弹窗或已淘汰的 `Paper*` 过渡封装，导致同一界面出现两套规格。
- 错误方向：只迁移当前页面，没有建立全站防回流门禁；只靠人工记忆，没有可重复的只读扫描。
- 正确做法：基础控件与场景原语只允许来自 `src/components/design-system/`（18 个 `DS*` + `FigmaIcon`），桌面容器只允许 `PaperModal` / `PaperPage` / `PaperPopover` 与浮层类名；交付前按 2.10 Gate 跑只读扫描并附原始输出。
- 触发条件：新增或修改任何界面、样式、图标、弹窗或浮层时。
- 防复犯检查项：`@ant-design/icons` 业务导入、`lucide-react`、`.paper-btn`、`var(--color-*)`、业务裸 `<Modal>` / `<Drawer>`、未定义 `--lm-*`、已淘汰 `Paper*` 封装全部为 0；`DS*` 零引用闲置为 0。
- 关联模块：design-system / paper / figma-icons / 全站页面

- 日期：2026-12-02
- 错误现象：给左侧主导航栏增加极淡主题底色浸润后，顶部自定义标题栏仍停留在原纯白/纯炭面层色，且侧栏右侧多出一条贯通到顶的竖向分割线，把侧边栏和顶部标题栏切开，破坏了 L 形应用外壳的一体感，同时在主内容区左上圆角外侧形成多余直线。
- 错误方向：把左侧导航栏当成孤立矩形单独改底色并加右边框，忽略了桌面端外壳是由 `.app-shell + .app-sidebar + .app-titlebar` 共同构成的 L 形连续底板，且右侧主内容区 `.app-main` 本身已具备左上圆角与上/左内边框。
- 正确做法：任何针对外壳的底色或微浸润调整，必须同步作用于 `.app-shell`、`.app-sidebar` 与 `.app-titlebar` 整个 L 形外壳底板，不得在 `.app-sidebar` 与 `.app-titlebar` 交界处画竖向边框；外壳与主内容画布的边界统一只由主内容画布自身的左上圆角和上/左细线承担。
- 触发条件：修改 App Shell、侧边栏底色、自定义标题栏背景、主题浸润色或主内容画布左上圆角边界时。
- 防复犯检查项：自动化样式断言必须同时校验 `shellBg === sidebarBg === titlebarBg` 且侧栏无多余右边框（`borderRightWidth === '0px'`）；截图验收必须重点观察侧栏与顶部标题栏交汇处及主内容区左上圆角处是否连续无割裂线。
- 关联模块：App Shell / Sidebar / Titlebar / 主题色原型与正式样式

- 日期：2026-10-12
- 错误现象：`npm run dev` 启动后 Electron 窗口空白，日志报 `Failed to load VITE_DEV_SERVER_URL Error: ERR_CONNECTION_REFUSED (-102) loading 'http://localhost:5173/'`；此时 Vite 实际只绑定 IPv6 回环 `[::1]:5173`（netstat 可见），Electron/Chromium 以 IPv4 `127.0.0.1` 连接被拒，页面完全无法加载。
- 错误方向：首轮验证时把该报错当作自动化执行环境的网络限制——用「改动前基线同样复现」归因为环境问题就结束了，没有意识到用户真实终端同样复现；开发配置从未固定 `server.host`，长期依赖 Vite 对 `localhost` 的默认解析行为，环境（Node/Vite 升级改变解析顺序）一变就断。
- 正确做法：`vite.config.ts` 固定 `server.host: '127.0.0.1'`，让 vite-plugin-electron 注入的 `VITE_DEV_SERVER_URL` 与实际监听栈是同一个 IPv4 字面地址，双方都不经 `localhost` 名字解析；仓库既有视觉 QA 脚本一直用 `--host 127.0.0.1` 且工作正常，本应早作为默认口径。验证必须确认：启动日志 `Local:` 打印 `http://127.0.0.1:5173/`、`netstat` 只出现 `127.0.0.1:5173 LISTENING`（不能只有 `[::1]`）、日志零 `ERR_CONNECTION_REFUSED`。
- 触发条件：`npm run dev` 启动验证；任何依赖 Vite dev server URL 的 Electron 渲染加载链路；Node / Vite 版本升级或系统网络配置改变 `localhost` 解析顺序时。
- 防复犯检查项：dev 启动后日志不得出现 `ERR_CONNECTION_REFUSED` / `Failed to load VITE_DEV_SERVER_URL`；`netstat -ano | findstr 5173` 必须监听在 `127.0.0.1`；连通性探测用 `http://127.0.0.1:<port>` 字面地址而不是 `localhost`（两者可能命中不同协议栈，`curl localhost` 通过不代表 Electron 能连上）；「自动化环境复现=环境问题」的结论必须先在用户真实终端复核后才能下。
- 关联模块：vite.config.ts / build/viteElectronDev.ts / electron/main.ts dev 加载 / npm run dev 最终启动验证

- 日期：2026-08-20
- 错误现象：把“材质 token 建立 + 顶部控制带/按钮/分段控件统一”表述成“所有界面材质全部统一”，用户实际检查后仍看到大量主内容卡片保持原样式。
- 错误方向：没有区分“基础设施和壳层接入 token”与“具体卡片 L1 材质重绘”；用 token 变量映射代替了逐卡片迁移，并把部分完成误报为全量完成。
- 正确做法：全局材质统一必须按 L0-L4 分层逐项报告完成度；交付说明应明确列出已影响和未影响范围；卡片级 L1 未迁移时不得称“所有界面都做完”。
- 触发条件：全局材质、按钮、视觉体系统一这类跨页面大范围任务。
- 防复犯检查项：交付前 grep `--lm-material` 只能证明 token 被引用，不能证明卡片已重绘；必须抽查 Statistics 指标卡、TaskManager 任务卡、DailySummary 六卡、HealthRecord 睡眠/饮食卡、Notes 内容块等 L1 选择器；未完成项单独列出。
- 关联模块：material-layering-spec / button system / all pages

- 日期：2026-07-27
- 错误现象：健康记录睡眠/饮食温室重构和细节打磨后，两个子界面的文字、图标、卡片、按钮比例相对任务管理、数据统计等已完成温室页面整体偏大；睡眠/饮食仍使用各自 Figma 图作为整页背景，导致从其他温室页切换到健康页时背景世界观断开，睡眠/饮食内部切换也有整页背景跳变感。
- 错误方向：把健康页作为 shared greenhouse 背景体系之外的长期例外；把 Figma 背景图直接作为整页 scene background，而不是区分 App 统一整页背景与页面局部材质；细节打磨时只修装饰错位和按钮行为，没有重新核对页面比例与已完成温室页的密度基线。
- 正确做法：健康页 key `8` 必须接入 App shared greenhouse background，整页底图使用 `daily-summary-garden/garden-ground.png`；睡眠/饮食 Figma 背景只允许作为工作台内低透明局部材质或装饰氛围，并用 `data-health-surface-asset` 等独立字段记录；比例应优先对齐 TaskManager / Statistics 的工作台密度，整体收紧 hero、控件、面板头、图标、卡片 padding/gap、历史条目和表单控件。
- 触发条件：调整 `src/App.tsx` scenic/shared 背景集合、`HealthRecordScene` 场景根、`HealthRecordScene.css`、健康视觉 QA、睡眠/饮食子界面切换或健康页比例密度时。
- 防复犯检查项：`src/App.scenicPageLayout.test.tsx` 必须把 `8` 包含在 `SHARED_GREENHOUSE_BACKGROUND_PAGE_KEYS`；健康 scene 必须声明 `data-background-source="app-shared-greenhouse"` 和 `data-background-asset="daily-summary-garden/garden-ground.png"`；视觉 QA 必须确认存在 App shared greenhouse background、scene 不再 paint 睡眠/饮食旧整页背景、健康局部材质资产仍存在；1180x860、1920x1080、2048x1216 三档截图必须核对比例不偏大、文字不重叠、外层不滚动。
- 关联模块：HealthRecord / HealthRecordScene / SleepHealthSection / DietHealthSection / App shared greenhouse background / figma-greenhouse visual QA

- 日期：2026-07-27
- 错误现象：健康记录温室重构后细节审查发现多处装饰错位——睡眠 CSV 导入面板大水壶 `ms1yl0o3-y1np6x3.png` 未按设计稿旋转（设计 `rotate: -180deg`）且尺寸放大到 232px（设计 113px）、位置从设计左下错放右下，三档分辨率均盖住“确认导入”按钮；趋势卡把 29x95 细藤 `59bztup` 放大到 96px 宽放右侧（等比拉高 300+px）遮挡柱图与日期标签，左右装饰与设计稿对调；饮水卡蓝色笔触 `mjh0q0p` 固定像素定位与文档流中的进度环错位，渲染成漂浮污迹；1180 档趋势面板双列 `minmax(210px)` 之和超宽导致柱图被裁、日期标签互相重叠；两个“查看全部记录”按钮无 onClick 成为死按钮；睡眠历史条目不可点击。
- 错误方向：迁移 Figma 装饰素材时只搬文件、不核对设计稿 SCSS 中的 `rotate / width / height / left / top` 原始定位；把“装饰差不多放上就行”当完成标准；新增设计稿按钮元素时不接交互。
- 正确做法：Figma 高拟真还原的装饰素材必须逐个核对设计稿 SCSS 的绝对定位、尺寸与旋转（素材本体可能是倒挂/旋转姿态，需要按设计 rotate 回正）；绝对定位装饰不得依赖与文档流元素的偶然对齐，应对齐到同一个相对定位容器盒；`minmax()` 网格列最小宽度之和必须在最窄目标分辨率下实测；设计稿中的按钮元素必须要么接交互、要么明确标注装饰属性，禁止死按钮。
- 触发条件：任何 Figma 温室/拟真页面重构、装饰素材迁移、QA 截图审查，以及新增设计稿导出的按钮/可点击元素时。
- 防复犯检查项：实施前把每个装饰素材的设计坐标（left/top/width/height/rotate）列入实施计划；交付前在 1920x1080、2048x1216、1180x860 三档全分辨率截图上逐个核对装饰遮挡关系（不能只看低分辨率缩略图）；测试环境 SVG 小素材会被内联为 data URI，断言图标差异用路径数量/内容特征而非文件名；所有按钮必须有真实 onClick 或在计划文档中声明为纯装饰。
- 关联模块：HealthRecord / SleepHealthSection / DietHealthSection / WaterTracker / figmaAssetManifest / Figma 温室场景页

- 日期：2026-07-29
- 错误现象：健康记录睡眠主记录卡在有记录态下，记录内容与卡片留白比例失衡，信息区被过高主卡和床图留白稀释；饮食/饮水页右侧饮水记录条目一多，饮水追踪卡直接被内容撑高，把下方常吃列表挤出右列。
- 错误方向：只追求主记录卡“更突出”而没有复核信息密度；把饮水记录列表放进普通文档流，让右列网格的第一行随条目数量增长，而不是限定在水卡内部滚动。
- 正确做法：睡眠主记录卡有记录态必须保持紧凑密度合同，主卡高度、内容锚点、床图占比要一起核对；饮水记录列表必须有独立 `water-intake-scroll` 容器，挂 `transient-scrollbars`，条目增多时只滚动水卡内部，常吃列表必须保留在右列下方。
- 触发条件：调整 `HealthRecordScene.css` 的睡眠主列比例、`SleepHealthSection` 主卡结构、`WaterTracker` 饮水记录列表、健康饮食右列网格或视觉 QA 健康目标时。
- 防复犯检查项：`SleepHealthSection.layout.test.tsx` 覆盖主卡 `data-density="compact-record"`；`WaterTracker.test.tsx` 覆盖多条饮水记录仍位于 `water-intake-scroll.transient-scrollbars`；健康视觉 QA 同时检查睡眠主卡密度、饮水内部滚动、常吃卡存在和健康外层不滚动。
- 关联模块：HealthRecord / SleepHealthSection / DietHealthSection / WaterTracker / figma-greenhouse visual QA

- 日期：2026-07-30
- 错误现象：睡眠导入卡的左右水壶、栅栏与花盆贴图被放在确认导入按钮行内，随按钮行高度错位、卡片底部出现大块空白，且图片没有显露在卡片内容上方；新建睡眠记录界面虽然视觉上默认选中睡眠质量，却因“未操作禁止保存”逻辑无法保存；睡眠与饮食饮水切换过快，肉眼读作闪烁。
- 错误方向：把绝对定位装饰锚定到会随内容变化的按钮行，而不是导入卡边界；把默认表单值与“用户是否主动输入”混为是否允许写入的条件；只检查切换滑块是否有动画，没有限制动画时长和内容区进入过程。
- 正确做法：导入卡装饰必须以卡片本身作为定位参照，固定在左下角和右下角，显示层级高于卡片内容但 `pointer-events: none`；睡眠弹窗的新建默认草稿在时间和质量字段初始化完成后即可保存，提交对默认质量保留兜底；健康子界面切换的滑块和内容区动画都必须平缓且时长不低于 320ms。
- 触发条件：调整 `SleepHealthSection` 导入卡结构、`HealthRecordScene.css` 导入卡或主切换动效、`SleepRecordModal` 初始化和保存禁用逻辑、`DietFavoritesPanel` 标题栏或健康视觉 QA 时。
- 防复犯检查项：`SleepHealthSection.layout.test.tsx` 必须确认两个导入装饰是导入卡的直接子层而非确认行子层；`SleepRecordModal.commands.test.tsx` 必须覆盖默认质量不点选也可保存 `quality: 3`；视觉 QA 必须检查导入贴图的左右下角锚点、非抢点击层级、确认按钮底部留白、切换动画时长和“长期复用”文案不存在。
- 关联模块：HealthRecord / SleepHealthSection / SleepRecordModal / DietFavoritesPanel / figma-greenhouse visual QA

- 日期：2026-08-12
- 错误现象：健康记录生成的玻璃水汽和暖纸纹理虽然是带 alpha 的 PNG，但上一版后处理把细节洗得近似空白；contact sheet 在浅色面板底上几乎看不出纹理，运行时又用 1K 小纹理和偏小 `background-size` 平铺，用户在健康页玻璃面板、睡眠空状态纸面和饮水卡里基本感受不到材质。
- 错误方向：只把“有透明通道、alpha 不太重、文件能解码”当作纹理验收；没有把真实浅色卡片底合成后的细节强度、大面积覆盖尺寸和 computed `background-size` 纳入检查。
- 正确做法：健康页材质纹理必须用可追溯 2K 源图后处理为 2048x2048 RGBA 运行时资产，并保留低对比但肉眼可见的水汽、冷暖变化和纸纤维；`HealthRecordScene.css` 和 `WaterTracker.tsx` 都必须通过共享 `--generated-health-*-texture-size` 使用大面积覆盖，不能退回 520px 小平铺；contact sheet 必须包含浅色面板合成、大面积覆盖和 alpha 增强预览。
- 触发条件：重做或替换 `src/assets/generated-ui-assets/textures/texture-health-*.png`、调整 `scripts/generated-ui-assets/*`、`HealthRecordScene.css` 的生成纹理变量、`WaterTracker` 饮水卡背景或健康视觉 QA 时。
- 防复犯检查项：`verify-generated-ui-assets.py` 必须校验纹理最小 2048、alpha 均值下限、强细节覆盖和浅色面板合成细节；`HealthRecordScene.test.tsx` 与 `WaterTracker.test.tsx` 必须阻断旧 520px 小平铺；`figma-greenhouse-parity.mjs` 必须读取健康玻璃面板与饮水卡 computed background，确认包含生成纹理且没有退回小平铺；人工验收必须查看 contact sheet 和健康页截图，确认纹理可见但不压低中文、数字、按钮和输入框可读性。
- 关联模块：generated-ui-assets / HealthRecord / HealthRecordScene / WaterTracker / figma-greenhouse visual QA

- 日期：2026-06-27
- 错误现象：App Shell 改为浅色外壳后，曾把用户说的“透明 / 扩散”理解成透出桌面内容的透明窗口或系统 acrylic 方向，导致侧边栏文字、图标、按钮可读性下降，并且 Windows 原生圆角、阴影、贴靠和边缘缩放能力存在被破坏风险。
- 错误方向：把桌面透明效果优先于桌面端原生窗口能力；侧栏和标题栏各自处理材质；用手工浅黄绿渐变模拟主界面关系，而不是从新版温室主背景图边缘颜色计算扩散色。
- 正确做法：App Shell 必须保留原生不透明 Windows 窗口能力；Electron 主窗口不得启用 `transparent: true` 或 acrylic 背景材质；侧栏和标题栏由同一个 shell chrome 底板绘制；chrome 色值必须来自 `daily-summary-garden/garden-ground.png` 在 1920x1080 cover 映射下的边缘采样窗口平均值，顶部偏白/浅黄，底部偏草地绿。
- 触发条件：调整 `src/App.tsx`、`src/styles/greenhouse.css`、`src/index.css`、`electron/main.ts` 中的 App Shell、标题栏、侧边栏、窗口外观、折叠动画、桌面端透明/材质/圆角/阴影/贴靠相关逻辑时。
- 防复犯检查项：计划文档必须明确“背景图边缘采样扩散，不透桌面”；测试必须覆盖 `hasShadow / roundedCorners / thickFrame`，且不设置 `transparent: true` / `backgroundMaterial: acrylic`；视觉 QA metadata 必须记录 shell 结构、背景图取样值和 CSS 变量差值；交付前必须提供 renderer-only 截图和真实 Electron 窗口截图。
- 关联模块：App Shell / Electron main window / greenhouse.css / visual QA

- 日期：2026-06-28
- 错误现象：App Shell 侧边栏从展开切到折叠时，菜单文字瞬间消失，图标瞬间跳到居中位置，随后才随着侧栏宽度移动，造成明显跳变感。
- 错误方向：用 React 条件渲染在 `collapsed` 切换瞬间卸载菜单文字，且同步把菜单项 `justify-content` 从 `flex-start` 切为 `center`，把本应连续过渡的视觉变化变成布局断点。
- 正确做法：侧栏菜单文字和图标都应常驻 DOM；折叠 / 展开只通过 CSS 状态类控制 `opacity / max-width / margin / transform / padding` 过渡。菜单项根节点保持 `justify-content: flex-start`，图标最终居中位置由侧栏宽度和 padding 的同源过渡自然到达。
- 触发条件：调整 `SidebarMenuStatic`、`SidebarMenuDnd`、`.sidebar-item`、侧栏折叠状态类、侧栏拖拽手柄或 App Shell 折叠动画时。
- 防复犯检查项：源码测试必须阻断 `!collapsed` 包裹菜单 label 的条件卸载；CSS 测试必须覆盖 `.sidebar-item--collapsed .sidebar-item__label` 隐藏合同、`.sidebar-item__icon` 过渡合同和 `.sidebar-item` 固定 `justify-content: flex-start`；截图 QA 应采集折叠动画中间帧。
- 关联模块：App Shell / SidebarMenuStatic / SidebarMenuDnd / greenhouse.css / visual QA

- 日期：2026-06-28
- 错误现象：App Shell 从展开切到折叠时，内容画布左边界平滑移动，但侧栏 chrome 背景的右边界先跳到折叠宽度，中间露出一段深色空白地带。
- 错误方向：只让真实 `Sider` 宽度和内容画布 `left` 过渡，却让 `.lm-app-shell::before` 的多层背景通过未注册的 `--lm-sidebar-width` 变量直接换值；视觉边界不参与同一条动画。
- 正确做法：侧栏视觉右边界必须和内容画布左边界共用同一个可动画宽度来源。`--lm-sidebar-width` 应注册为 `<length>` 并由 `.lm-app-shell` 过渡，所有 shell chrome 背景层、标题栏位置和内容画布边界都跟随同一变量。
- 触发条件：调整 `.lm-app-shell` 背景层、`--lm-sidebar-width`、侧栏折叠状态类、标题栏左偏移、内容画布左边界或 App Shell 动画时。
- 防复犯检查项：CSS 合同测试必须检查 `@property --lm-sidebar-width`、`transition: --lm-sidebar-width var(--lm-shell-sidebar-transition)`，截图 QA 必须采集折叠中间帧并确认侧栏右边界不先跳到 80px。
- 关联模块：App Shell / greenhouse.css / visual QA

- 日期：2026-06-28
- 错误现象：修正为单一 `--lm-sidebar-width` 变量后，内容画布和标题栏跟随变量移动，但侧栏真实盒子仍出现滞后，折叠/展开中间帧再次形成边界不一致的空白。
- 错误方向：只移除折叠/展开固定宽度覆盖，没有注意 Ant Design `Sider` 自带 `transition: all 0.2s` 会对读取变量后的 width/min-width/max-width 再做一层动画，导致侧栏边界和内容画布边界不同步。
- 正确做法：App Shell 侧栏几何动画只能由 `.lm-app-shell` 上的 `--lm-sidebar-width` 负责；`.lm-app-sidebar.ant-layout-sider` 必须读取该变量并禁用自身 transition，标题栏和内容画布也只读取同一变量。
- 触发条件：调整 `Sider`、`.lm-app-sidebar.ant-layout-sider`、`--lm-sidebar-width`、侧栏折叠状态类、内容画布 left 或标题栏 left 时。
- 防复犯检查项：CSS 合同测试必须断言 `.lm-app-sidebar.ant-layout-sider` 包含 `transition: none !important`，并且不存在 `.lm-app-shell--sidebar-expanded/collapsed .lm-app-sidebar` 的固定宽度覆盖；视觉采样必须确认 `sidebar.right`、`surface.left`、`titlebar.left` 全程一致。
- 关联模块：App Shell / Ant Design Sider / greenhouse.css / visual QA

- 日期：2026-06-29
- 错误现象：App Shell 侧边栏底部折叠 / 展开控件曾做成圆形或带高光的胶囊按钮，在折叠态和展开态都像独立悬浮装饰，与背景图边缘扩散出来的侧栏 chrome 不融合。
- 错误方向：把折叠入口当成需要强视觉强调的独立按钮，使用亮面底、圆形高光、外发光或居中小胶囊，导致侧栏底部多出一个突兀焦点。
- 正确做法：折叠 / 展开入口应作为侧栏底部内嵌操作行存在；保留完整点击面积和 `no-drag`，但默认可见层只使用克制图标、弱边线和无外发光底板，悬停时再给轻微反馈。图标位置应跟随 `--lm-sidebar-width` 同步过渡，折叠态自然居中，展开态靠近侧栏右下方。
- 触发条件：调整 `.lm-sidebar-collapse-button`、`.lm-sidebar-collapse-button__chevron`、侧栏折叠入口图标、侧栏底部 hit area、App Shell 折叠视觉或截图 QA 时。
- 防复犯检查项：合同测试必须阻断 `radial-gradient`、外发光阴影和圆形高光底；截图 QA 必须同时覆盖折叠态和展开态，确认控件读作侧栏底部内嵌操作，而不是单独悬浮按钮。
- 关联模块：App Shell / greenhouse.css / App.scenicPageLayout.test / visual QA

- 日期：2026-06-22
- 错误现象：温室花园大弹窗换肤澄清过程中，用户已经在历史任务管理 / 数据统计 UI 问答中明确要求“禁止使用未解释英文术语，必须用中文大白话”，但本轮仍直接使用 `Portal 层`、`z-index`、`variant`、`footer`、`decor`、`scroll` 等未解释术语向用户提问，导致用户看不懂，并指出这是重复犯错。
- 错误方向：只按当前入口文档和当前问答继续推进，没有先检索历史问题记录和计划里的术语约束；把代码实现中的技术名词当作需求澄清语言；发现问题后最初只想临时记录到当前问题日志，而没有先检查是否已有防复犯文档。
- 正确做法：面向用户沟通时先用中文大白话描述真实界面对象和用户能看到的行为，例如“下拉菜单、日期选择面板、删除确认气泡、文字提示气泡这类浮在弹窗上方的小面板”；代码名词只在必要时括号补充。若用户指出重复问题，必须先查 `docs/ai/GUARDRAILS.md`、相关问题记录和近期计划，再决定回填位置。
- 触发条件：产品需求澄清、UI 方案提问、实施计划、交付说明、复盘说明，尤其是 Figma / 温室 UI / 弹窗 / 浮层 / 滚动 / 拖拽 / 测试验收相关工作。
- 防复犯检查项：发给用户前扫描是否存在未解释英文术语；如果出现技术词，确认同句或前一句已有中文解释；计划文档的“术语约束”必须引用本规则；问题记录中不得继续裸写 `Portal 层` 一类词作为用户问题。
- 关联模块：全局沟通 / 需求澄清 / UI 计划 / GreenhouseModal / TaskManager / Statistics

- 日期：2026-06-22
- 错误现象：任务新建温室弹窗截图中出现两层嵌套外壳，外层 Ant Design 默认弹窗容器仍露出一圈更大的白底；内层左上角和右下角的藤蔓弧线视觉上像错误的大圆角内框，导致弹窗看起来有多余白色底板和双层圆角。
- 错误方向：只把温室玻璃壳放进默认弹窗内容里，没有强制默认弹窗外层承载盒、内容层和内容承载层完全透明、无圆角、无阴影、无内边距；角部藤蔓用大弧线模拟，虽然本意是装饰，但实际读起来像一层错误边框。
- 正确做法：统一温室弹窗只能有一个真实外壳：Ant Design 默认外层承载盒和内容层必须透明、无圆角、无阴影、无内边距；可见边框、圆角、阴影只由 `.greenhouse-modal__shell` 承担。角部装饰应使用轻量叶影、颗粒或短藤叶，不得画出像内层大圆角的弧线。
- 触发条件：调整 `GreenhouseModal` 外壳、弹窗内容层样式、角部装饰、温室弹窗截图检查或后续把该外壳推广到用户选项 / 健康 / 睡眠 / 饮食弹窗时。
- 防复犯检查项：截图 QA 必须检查默认弹窗外层承载盒、内容层和内容承载层背景为透明、圆角为 0、阴影为无、内边距为 0；人工检查任务新建弹窗不能出现外层白底板、双层圆角或角落大弧线；角部装饰不能被误读为交互边框或内容容器边界。
- 关联模块：GreenhouseModal / TaskEditModal / greenhouse-modal visual QA

- 日期：2026-06-22
- 错误现象：修掉外层白底和错误圆角后，任务温室弹窗仍然像一整块实心浅绿面板，主壳几乎不透景，标题区/内容区/底部操作区材质差异很弱，且没有任何真实温室贴图素材，用户肉眼判断“压根儿没有半透明、没有质感区分、没有贴图素材”。
- 错误方向：只做了统一浅色渐变和少量 CSS 颗粒/叶影，没有把玻璃本体透明度、边缘高光、磨砂层、分区层级和真实图片装饰一起落地；同时内层表单块、详情块、回收站卡片也沿用了接近实心的浅底，进一步削弱了玻璃感。
- 正确做法：统一温室弹窗必须同时满足三件事：主壳能轻微透出后方工作区；标题区、内容区、底部固定操作区以及表单分区/输入槽具有清晰但不过度的材质层次；至少接入少量真实温室图片装饰，并放在边缘或角部，不能只靠纯 CSS 假装有贴图。
- 触发条件：调整 `GreenhouseModal` 玻璃底色、分区背景、输入控件样式、详情/回收站卡片材质，或更新温室弹窗截图 QA 与回归测试时。
- 防复犯检查项：视觉 QA 必须检查弹窗主壳 computed `background-color` 不是高不透明实心底、存在模糊玻璃效果和分层背景图；必须检查真实装饰图片节点存在且已加载；人工验收时不能把整窗读成一块浅绿平板，必须一眼能分辨外玻璃、内部分区、输入槽和边角装饰。
- 关联模块：GreenhouseModal / TaskEditModal / TaskInfoModal / ProgressTaskInfoModal / RecycleBinModal / greenhouse-modal visual QA

- 日期：2026-06-23
- 错误现象：任务温室弹窗代码里主外壳已有透明值和贴图节点，但用户实际看到的仍是完全不透明的浅绿白板；顶部标题区、中间内容区、底部固定操作区呈纯色分段，内部表单分区、详情卡片和编辑器浅底把贴图与玻璃层盖住，导致“半透明玻璃 + 材质分层 + 贴图存在感”没有成立。
- 错误方向：验收时只检查外壳本身的透明度、模糊效果和贴图节点是否存在，没有继续检查上中下三区、内部卡片、输入槽和编辑器是否用高不透明浅色叠层把外壳盖死；贴图放在内容层下方且位置过于贴边，虽然存在但肉眼几乎不可见。
- 正确做法：温室弹窗验收必须同时检查外壳和内层：标题区、内容区、底部固定操作区只能是薄玻璃层，不得成为纯色条；表单分区、详情块、回收站卡片和编辑器输入槽要保留必要可读浅底，但不能盖住整体玻璃感；真实贴图必须有足够可见面积，允许露在标题区、右侧边缘和角部，但不得遮挡输入框、按钮、错误提示或底部操作区。
- 触发条件：调整 `GreenhouseModal.css`、任务表单/详情/回收站大弹窗皮肤、真实贴图位置、输入槽和编辑器材质，或更新温室弹窗截图 QA 时。
- 防复犯检查项：视觉 QA 除了检查主外壳透明值，还必须记录并限制标题区、内容区、底部固定操作区和内部卡片的背景透明度；必须记录贴图可见面积占比；人工验收时优先看任务新建弹窗截图是否仍读成纯色上中下三段或大面积浅绿白卡。
- 关联模块：GreenhouseModal / GreenhouseModal.css / TaskEditModal / TaskInfoModal / ProgressTaskInfoModal / RecycleBinModal / greenhouse-modal visual QA

- 日期：2026-06-23
- 错误现象：任务温室弹窗已经加载真实藤蔓和植物贴图，但贴图承载层被放在标题区、内容区和底部固定操作区下方，用户肉眼看到贴图像藏在弹窗底层，没有在最上方显露出来。
- 错误方向：只检查贴图图片是否存在、是否加载、可见面积是否够，没有检查贴图承载层与弹窗内容玻璃层之间的真实显示层级；导致图片虽然在 DOM 中存在，但被上方的玻璃内容区压淡或盖住。
- 正确做法：真实贴图承载层必须高于标题区、内容区和底部固定操作区，让藤蔓、垂藤、盆栽能从边缘和角部显露；同时贴图层必须保持 `pointer-events: none`，不得抢走输入框、按钮、错误提示、底部操作区和浮在弹窗上方小面板的点击。
- 触发条件：调整 `GreenhouseModal.css` 贴图层、标题区、内容区、底部固定操作区、弹窗内卡片材质，或更新温室弹窗视觉 QA 时。
- 防复犯检查项：视觉 QA 必须检查贴图承载层存在、显示层级高于标题区/内容区/底部固定操作区、且 `pointer-events: none`；人工截图验收必须确认贴图在边缘与角部肉眼可见，但未遮挡表单输入、按钮、错误提示和底部固定操作区。
- 关联模块：GreenhouseModal / GreenhouseModal.css / greenhouse-modal visual QA

- 日期：2026-06-23
- 错误现象：任务温室弹窗展开过程中看起来有半透明玻璃感，但完全停稳后内部颜色跳动一下并变成不透明；用户看到的是最终状态，而不是打开动画过程中的短暂透明。
- 错误方向：把弹窗打开动画里的整体透明度误当成最终玻璃质感；视觉检查虽然等待了弹窗尺寸稳定，但没有强制确认出现动画已经结束，也没有单独限制输入框、选择框、日期框和编辑器这类浅底控件在最终状态的覆盖强度。
- 正确做法：温室弹窗必须以完全停稳后的状态作为主验收对象。最终状态下，外壳、标题区、内容区、底部固定操作区、内部分区和输入槽都要各自保持薄玻璃材质；输入槽可以有浅底保证可读，但不能叠成一层实心白板。检查脚本必须等弹窗不再缩放、不再淡入、整体透明度恢复稳定后再截图和断言。
- 触发条件：调整 `GreenhouseModal.css`、弹窗打开动画、任务表单输入槽、富文本编辑器、选择/日期/时间控件、视觉 QA 稳定等待逻辑时。
- 防复犯检查项：视觉 QA 必须确认弹窗出现动画结束后再采样；必须记录并限制输入框、选择框、日期框、时间框和编辑器的最终背景透明度；人工验收优先看打开 1 秒后截图，而不是刚展开时的截图。
- 关联模块：GreenhouseModal / GreenhouseModal.css / TaskEditModal / greenhouse-modal visual QA

- 日期：2026-06-23
- 错误现象：继续返修任务温室弹窗时，只调薄了内部输入槽、卡片和分区浅底，但没有解决“弹窗完全停稳后，后方任务管理主界面透不出来”的核心问题；用户明确指出展开动画过程中能透出，停稳后仍被整窗遮住。
- 错误方向：把内部层半透明和外壳玻璃感混为一谈，只检查内部卡片是否盖住贴图，没有把停稳后的整窗截图与弹窗打开前的任务管理工作台截图做对比；因此漏掉了主玻璃壳、内层高光、叶影、颗粒、渐变和模糊强度整体叠加后仍然过实的问题。
- 正确做法：温室弹窗验收必须同时检查两件事：内部层不能盖死玻璃材质，整窗停稳后也要让后方任务管理工作台的大色块和结构轻微可辨。视觉 QA 需要对比弹窗打开前与停稳后的同一区域截图，确认不是只在打开动画过程中短暂透明。
- 触发条件：调整 `GreenhouseModal.css` 主外壳、标题区、内容区、底部固定操作区、叶影/颗粒/贴图层、模糊强度，或更新任务温室弹窗视觉 QA 时。
- 防复犯检查项：视觉 QA 必须记录 `rearVisibility` 这类停稳后后方主界面透出指标；截图采样必须发生在弹窗尺寸、透明度和缩放动画稳定之后；人工验收必须同时查看 `task-form-create`、`task-detail`、`recycle-bin`、`recycle-readonly-detail` 的停稳截图，确认后方主界面能轻微辨认但不干扰文字和按钮。
- 关联模块：GreenhouseModal / GreenhouseModal.css / TaskEditModal / TaskInfoModal / ProgressTaskInfoModal / RecycleBinModal / greenhouse-modal visual QA

- 日期：2026-06-23
- 错误现象：任务温室弹窗停稳后已经能轻微透出后方主界面，但在就位的一刹那仍会出现透明感跳变，最终状态比打开后段更实，内部文字、按钮和表单区域也有轻微抖动。
- 错误方向：只检查静态停稳截图里的后方主界面透出，没有检查打开后段到停稳后的连续变化；同时继续沿用默认弹窗打开动效，导致动效结束移除类名时会把弹窗本体从动画态切到最终态。
- 正确做法：温室弹窗必须使用专用打开动效，只动画弹窗整体的轻微缩放和淡入，不动画玻璃底色、标题区、内容区、底部固定操作区或输入槽材质；最终态保留稳定的变换状态，避免从缩放态切到无变换态。视觉 QA 必须逐帧采样打开过程，记录中心点、宽高、透明度、缩放和类名，断言打开后段到停稳后的漂移、尺寸变化和透明度变化都在小阈值内。
- 触发条件：调整 `GreenhouseModal` 动效、组件库弹窗动效参数、玻璃壳透明度、视觉 QA 稳定等待逻辑，或用户反馈“打开过程是透的，停稳后跳一下”的同类问题时。
- 防复犯检查项：视觉 QA 不得只看最终截图；必须记录 `motionStability` 这类打开过程稳定性指标，确认未回退到默认放大动效，停稳最终帧仍有温室专用稳定标记，中心点漂移不超过小阈值，最终透明度不比打开后段明显更实。人工验收必须观察打开过程末尾和完全停稳后一秒内是否连续。
- 关联模块：GreenhouseModal / GreenhouseModal.css / greenhouse-modal visual QA

- 日期：2026-06-23
- 错误现象：任务温室弹窗已经有真实图片贴图，且图片数量、加载状态、可见面积和显示层级都通过检查，但用户仍认为贴图本身的内容、位置、形态和弹窗不匹配；左上藤条贴近标题文字，右侧细藤像只露出残片，右下吊盆悬在内容区和底部操作区附近，整体不像从玻璃弹窗边缘自然生长出来。
- 错误方向：把“有图片、面积够、在上方”当成贴图设计合格；没有检查图片内容是否适合作为弹窗边缘装饰，没有给图片建立右上、右侧、底边、右下这类边缘锚点，也没有检查图片外框是否压到标题、输入框、按钮、错误提示或底部固定操作区。
- 正确做法：温室弹窗真实贴图必须组成一套边缘装饰系统，优先选择短挂叶、细藤、底边叶丛、低矮盆栽这类能贴合玻璃边框的素材；贴图应像从弹窗边缘长出来，而不是像页面装饰硬贴在表单上。视觉 QA 必须检查贴图锚点、旧素材回退、位置边界和内容安全区。
- 触发条件：调整 `GreenhouseModal` 图片装饰、任务温室弹窗截图检查、选择温室贴图素材，或后续把温室弹窗外壳推广到其它大弹窗时。
- 防复犯检查项：截图验收必须人工查看 `task-form-create`、`task-detail`、`recycle-bin`、`recycle-readonly-detail`，确认贴图内容和位置与弹窗边框关系自然；脚本必须检查右上、右侧、底左、右下锚点齐全，旧卷藤/旧吊盆没有回退，且贴图不明显覆盖标题、图标按钮、输入框、底部按钮和错误提示。
- 关联模块：GreenhouseModal / GreenhouseModal.css / greenhouse-modal visual QA / TaskEditModal / TaskInfoModal / ProgressTaskInfoModal / RecycleBinModal

- 日期：2026-06-24
- 错误现象：任务相关温室大弹窗继续返修时，真实图片贴图虽然已经被接入，但用户明确要求先全部去除，后续再单独设计；当前更重要的问题是输入框、选择框、日期时间框、编辑器、小面板和覆盖式细滑块仍有纯白、底色轨道或按钮重叠等细节不统一问题。
- 错误方向：继续围绕图片贴图可见面积和摆放位置做验收，容易把图片装饰当作温室质感本身，掩盖控件材质、玻璃边缘光效、小面板样式和滚动细节没有真正统一的问题。
- 正确做法：本阶段任务相关温室大弹窗不得渲染真实图片贴图；玻璃质感应由主壳透明度、细颗粒、斜向高光、内描边、边缘折射、标题区/内容区/底部固定操作区的薄玻璃分层承担。输入框、选择框、日期时间框、数字输入框和编辑器必须是浅色玻璃输入槽，不得回到纯白实心底。
- 触发条件：调整 `GreenhouseModal`、`GreenhouseModal.css`、任务新建/编辑/详情、回收站、进度补录/详情、颜色选择、日期时间选择、删除确认气泡、文字提示气泡或温室弹窗视觉 QA 时。
- 防复犯检查项：组件测试和视觉 QA 必须检查温室弹窗壳内真实图片贴图数量为 0；颜色选择等长列表的小面板滚动区域必须无底色轨道、不占横向区域、只有滑块；选择框悬浮态清除按钮和下拉按钮不得重叠；人工验收必须确认弹窗停稳后仍能轻微透出后方任务管理界面，且上中下三区不是纯色条。
- 关联模块：GreenhouseModal / GreenhouseModal.css / TaskEditModal / TaskInfoModal / ProgressTaskInfoModal / RecycleBinModal / greenhouse-modal visual QA

- 日期：2026-06-24
- 错误现象：为任务相关温室大弹窗新增水汽和水纹动效时，若只追求视觉存在感，容易重新破坏此前已修好的停稳半透明、打开就位无跳变、表单可读性、覆盖式细滑块和浮在弹窗上方小面板不被裁切。
- 错误方向：把动效当作独立装饰叠加到表单上方，或让雾面、水纹、掠光参与弹窗尺寸、边距、背景透明度和内容层渲染变化；只看静态截图质感，不检查打开过程末尾、减少动态效果、输入焦点和危险操作反馈。
- 正确做法：温室弹窗新增动效只能作为静态玻璃质感上的轻量点缀：持续水汽近乎静止，开合只做雾面轻散，控件水纹只在点击、选中和聚焦时短促出现，删除类操作使用暖红 / 琥珀反馈；所有视觉层必须 `pointer-events: none` 或保持不抢点击。系统开启减少动态效果时，停止雾面移动、水纹扩散和掠光，只保留静态玻璃、纹理和聚焦光边。
- 触发条件：调整 `GreenhouseModal` 动效层、温室弹窗控件反馈、浮在弹窗上方的小面板、视觉 QA、或用户再次提出“水汽 / 水纹 / 动效 / 更真实玻璃感”时。
- 防复犯检查项：组件测试必须检查雾膜层、玻璃高光层、水纹承载层存在且无真实图片贴图；视觉 QA 必须检查材质层不抢点击、停稳后后方主界面仍轻微可辨、`motionStability` 仍通过、浮在弹窗上方的小面板不裁切、覆盖式细滑块无底色轨道；人工验收必须同时看用户使用角度的文字可读与表单效率，以及产品设计角度的动效统一、克制和可维护。
- 关联模块：GreenhouseModal / GreenhouseModal.css / TaskEditModal / TaskInfoModal / ProgressTaskInfoModal / RecycleBinModal / greenhouse-modal visual QA

- 日期：2026-06-24
- 错误现象：任务相关温室大弹窗水汽动效落地后，用户指出玻璃材质几乎看不到，只剩几条看不出含义的斜线；很多输入框和选择框仍是纯白色；所有下拉框展开时闪烁抖动；点击扩散水纹过于简单，且点击后不会消散。
- 错误方向：把材质表达做成粗斜线和局部浅色渐变，没有形成玻璃、雾气、颗粒、边缘高光和水汽暗痕的综合层次；控件样式只覆盖任务编辑表单局部，漏掉弹窗外壳内其它控件和浮在弹窗上方的小面板内部控件；小面板叠加位移、缩放、模糊展开动效，和组件自身定位计算冲突；水纹绑定在悬浮、聚焦、选中等持续状态背景上，导致最终帧残留。
- 正确做法：温室弹窗材质不能只靠斜线，必须用细颗粒、微雾膜、边缘折射高光、局部水汽暗痕和内描边组合表达；控件换肤要覆盖 `.greenhouse-modal__shell` 内所有输入槽、按钮、单选按钮、编辑器，以及浮在弹窗上方的小面板内部搜索框、选项和日期时间面板；小面板不得使用会改变位置、缩放或模糊的展开动效；点击水纹必须是短命节点，出现后自动透明消散并移除。
- 触发条件：调整 `GreenhouseModal` 材质层、控件样式、水纹反馈、下拉菜单 / 日期选择面板 / 删除确认气泡 / 文字提示气泡这类浮在弹窗上方的小面板，或更新温室弹窗视觉 QA 时。
- 防复犯检查项：组件测试必须确认旧的水纹背景动画和小面板位移动效不存在，短命水纹节点会生成并自动清理；视觉 QA 必须检查控件没有高不透明纯白底、小面板打开后位置和尺寸稳定、无模糊滤镜、覆盖式细滑块无底色轨道；人工验收必须重点查看任务新建、任务详情、回收站、回收站只读详情的停稳状态和下拉展开过程。
- 关联模块：GreenhouseModal / GreenhouseModal.css / GreenhouseModal.test / TaskEditModal / TaskInfoModal / ProgressTaskInfoModal / RecycleBinModal / greenhouse-modal visual QA

- 日期：2026-06-24
- 错误现象：任务新建温室弹窗中 `任务状态`、`四象限`、`场景`、`颜色` 四个选择框仍显示为纯白底，且用户肉眼仍看不到水雾材质与动画；随后用户又指出 `四象限` 和 `场景` 的具体分类文字在截图中被截断。此前测试只证明旧样式选择器和材质层存在，没有证明真实界面里最终可见节点已经换肤，也没有证明选中分类文字完整可读。
- 错误方向：只覆盖旧的选择框内部节点，没有覆盖当前组件库实际渲染出来的 `.ant-select`、`.ant-select-content`、`.ant-select-content-value` 等外层可见节点；材质层放在内容层下方后又被标题区、内容区、底部固定操作区和表单分区盖弱；为避免清除按钮和下拉按钮重合而统一预留过大的右侧空间，挤压了右侧两列字段的选中值和标签文字。
- 正确做法：温室弹窗控件换肤必须以真实渲染节点为准：任务属性选择框的外层选择框、内容容器、显示文字区域、标签徽标都要统一成浅色玻璃输入槽，不得只覆盖旧内部选择器。水雾、颗粒、凝露和高光必须在标题区、内容区、底部固定操作区以及表单分区上都有可见但不抢点击的材质层。清除按钮和下拉按钮的安全间距必须克制，不能牺牲 `四象限`、`场景` 等选中分类文字的完整显示。
- 触发条件：调整 `GreenhouseModal.css`、任务新建/编辑表单、选择框、标签、颜色选择、浮在弹窗上方的小面板、材质层或温室弹窗视觉 QA 时。
- 防复犯检查项：组件测试必须包含当前组件库真实选择框结构的样式合同；视觉 QA 必须在 `task-form-create` 停稳状态采样 `任务状态 / 四象限 / 场景 / 颜色` 四个选择框的真实可见节点，阻断纯白底和高不透明浅底，并检查 `四象限`、`场景` 的选中值、标签和文字节点没有出现内容宽度大于可见宽度的裁切；元数据必须记录凝露 / 水雾 / 高光材质层，人工验收必须查看停稳截图而不是只看打开动画过程。
- 关联模块：GreenhouseModal / GreenhouseModal.css / GreenhouseModal.test / TaskEditModal / greenhouse-modal visual QA

- 日期：2026-06-24
- 错误现象：温室弹窗所谓水雾材质仍然像一些整齐排列的点阵，用户肉眼判断与真实水雾完全无关；此前虽然有雾膜、凝露、高光类名和动画，但实际观感没有达到拟真玻璃凝露。
- 错误方向：把规则 `radial-gradient(circle ... 0 0.xpx)`、固定 `background-size` 和少量斜向高光当成水雾材质；验收停留在“有材质层、有动画、有背景图”，没有检查材质是否不规则、是否像真实水汽、是否在停稳截图里可见。
- 正确做法：真实水汽材质必须由不规则雾膜、大小不一水滴、纵向凝露流痕、边缘湿气和玻璃折射高光组合表达；若使用外部素材，必须记录来源和授权，不能提交版权不明图片；若项目内生成素材，必须有可重复生成脚本和资产说明。
- 触发条件：调整 `GreenhouseModal` 水雾 / 凝露 / 玻璃材质、任务大弹窗视觉 QA、材质资产、输入槽和浮在弹窗上方的小面板时。
- 防复犯检查项：组件测试必须阻断规则点阵水雾模式，并检查不规则水汽资产或合法外部素材说明存在；视觉 QA 必须在弹窗完全停稳后检查雾膜、水滴、流痕三类纹理均已加载，且停稳截图不能读成机械点阵或粗斜线；人工验收必须同时确认水汽不遮挡文字、输入框、错误提示、按钮和底部操作区。
- 关联模块：GreenhouseModal / GreenhouseModal.css / GreenhouseModal.test / greenhouse-modal visual QA / src/assets/greenhouse-modal

- 日期：2026-06-24
- 错误现象：用户认可温室弹窗雾膜水雾质感后，继续指出主要差在弹窗展开、关闭和其它细节动效，现有效果过快，不够慢速可见；如果只拉长时间，仍可能出现就位跳变、内部元素抖动、下拉列表闪烁或表单可读性下降。
- 错误方向：只把动效时长当成参数调大，忽略水汽层在打开时应轻散、关闭时应回拢，忽略关闭过程也需要验收；或者为了增加存在感，把表单分区、输入槽、小面板也一起做缩放、位移、模糊，重新破坏此前稳定性。
- 正确做法：温室弹窗慢动效只作用于弹窗整体轻微缩放/淡入淡出、雾膜层、凝露层和玻璃高光层；打开过程要慢到肉眼可见，关闭过程要有克制回收，但最终停稳状态必须与已验收的半透明玻璃保持一致。浮在弹窗上方的小面板不得新增缩放、位移或模糊展开。
- 触发条件：调整 `GreenhouseModal` 打开/关闭动效、水汽层动画、玻璃高光、点击水纹、浮在弹窗上方的小面板、视觉 QA 动效采样，或用户反馈“动效太快 / 不明显 / 关闭太硬”时。
- 防复犯检查项：组件测试必须检查打开和关闭动效时长、水汽层进入/退出细节、减少动态效果降级；视觉 QA 必须采样打开和关闭过程，记录动效持续时间、缩放范围、透明度变化，并继续检查停稳后后方主界面轻微可辨、无就位跳变、无内部抖动、小面板不闪烁不抖动；人工验收必须同时看打开、停稳、关闭三个过程。
- 关联模块：GreenhouseModal / GreenhouseModal.css / GreenhouseModal.test / greenhouse-modal visual QA

- 日期：2026-06-24
- 错误现象：任务域已经有统一温室弹窗系统，但后续扩展覆盖范围时容易只迁移新建 / 编辑、详情、回收站这几个显眼大弹窗，漏掉日期与项目设置、进度卡片补录 / 编辑、进度详情内补录这类高频入口，导致任务工作流里仍混入普通白色弹窗或突兀小面板。
- 错误方向：把“任务相关大弹窗”理解成只有四个核心弹窗；扩展时只看完整大弹窗外壳，没有检查浮在弹窗上方的小面板、日期选择面板、数字输入、选择下拉、快速补录气泡和覆盖式细滑块。
- 正确做法：任务域温室覆盖应同时包含完整大弹窗和任务流程中的快速小面板。日期与项目设置、进度详情内补录走统一温室弹窗外壳；进度卡片补录 / 编辑保留轻量小面板，但必须挂统一温室小面板类名，内部控件不能退回纯白底。
- 触发条件：调整 `TaskDateConfigModal`、`ProgressTaskItem`、`ProgressTaskInfoModal`、`GreenhouseModal.css`、选择 / 日期 / 数字输入控件，或扩展温室弹窗覆盖范围时。
- 防复犯检查项：组件测试必须覆盖日期配置温室外壳、进度卡片补录 / 编辑小面板温室类名、进度详情补录上层弹窗只关闭最上层；视觉 QA 必须包含 `task-date-config-*`、`progress-card-supplement-panel`、`project-detail-supplement-modal` 状态，并继续检查停稳透景、真实水汽材质、控件非纯白、小面板稳定和覆盖式细滑块。
- 关联模块：TaskDateConfigModal / ProgressTaskItem / ProgressTaskInfoModal / GreenhouseModal / greenhouse-modal visual QA

- 日期：2026-06-24
- 错误现象：温室弹窗内部切换配置项或新增字段时，外壳高度直接从旧高度跳到新高度，破坏玻璃弹窗已经建立的慢速稳定动效。
- 错误方向：只给 `height: auto` 写过渡，或在每个业务弹窗里单独包高度动画；前者不会产生连续高度变化，后者会让任务日期配置、进度补录、用户选项等未来接入入口各自分叉。
- 正确做法：高度变化必须由 `GreenhouseModal` 统一测量和过渡；标题区、内容区、底部操作区保持稳定，超过视口安全高度时只让内容区使用覆盖式细滑块。系统减少动态效果时，高度直接进入最终状态。
- 触发条件：调整 `GreenhouseModal` 布局、日期配置、任务表单、进度补录、用户选项或其它未来接入温室系统的大弹窗时。
- 防复犯检查项：组件测试检查测量高度变量和高度过渡样式；视觉 QA 必须包含至少一个内部内容高度变化状态，并采样高度变化过程，阻断单帧大跳变。
- 关联模块：GreenhouseModal / GreenhouseModal.css / TaskDateConfigModal / greenhouse-modal visual QA

- 日期：2026-06-24
- 错误现象：温室弹窗内容新增字段时已经能慢速变高，但逆向操作隐藏新增字段后，外壳高度没有缩回去，底部留下明显空白。
- 错误方向：只验证“单日 -> 项目”这类变高路径，测量时直接读取被旧外壳固定高度撑大的内容区高度，导致内容真实变小后仍把空白算进下一次高度。
- 正确做法：温室弹窗高度测量必须以内容区内部真实内容边界为准，再加内容区上下内边距；不能把已被固定外壳撑大的内容区高度当成真实内容高度。视觉 QA 必须同时覆盖“变高”和“缩回”，并检查最终高度接近初始高度。
- 触发条件：调整 `GreenhouseModal` 高度测量、日期配置、重复规则、项目类型、进度类型、任务表单可选字段、用户选项或其它会动态增减字段的大弹窗时。
- 防复犯检查项：组件测试必须模拟内容从高变低且内容区仍被旧高度撑大的场景；视觉 QA 的日期配置高度探针必须执行 `单日 -> 项目 -> 单日`，记录 `grew / shrunk / finalHeightNearInitial`，不能只看单向拉伸。
- 关联模块：GreenhouseModal / TaskDateConfigModal / greenhouse-modal visual QA

- 日期：2026-06-25
- 错误现象：用户选项弹窗扩展到温室换肤时，如果继续沿用普通 Ant Design 设置弹窗的固定 body 高度、内层页签固定 100% 高度和普通白底卡片，内容项出现后虽然能容纳，但逆向隐藏该项时外壳不会随内容回收，底部容易留下空白，同时视觉上和任务域温室弹窗系统割裂。
- 错误方向：把用户选项当成普通设置页单独换色，或在每个设置页内部各自加滚动 / 固定高度；只验证“内容出现”路径，不验证“内容消失后外壳缩回”路径。
- 正确做法：用户选项这类大设置弹窗也应接入统一 `GreenhouseModal` 外壳，使用同一套玻璃材质、固定底部操作区、浮在弹窗上方的小面板、覆盖式细滑块和高度测量逻辑；内部页签与设置卡片只负责内容组织，不再持有旧的整窗固定高度。动态项关闭后必须移除真实内容节点，让外壳按内容真实边界重新量高并顺滑回收。
- 触发条件：调整 `UserOptionsModalContent`、`UserOptionsDisplayTab`、`UserOptionsAiTab`、`UserOptionsDataTab`、用户选项页签布局、设置卡片样式、输入 / 选择 / 时间控件，或把温室大弹窗系统推广到其它设置类弹窗时。
- 防复犯检查项：组件测试必须覆盖用户选项温室外壳、旧固定高度不存在、下拉小面板挂统一温室类名、动态设置项打开后再关闭会移除内容节点；人工验收必须检查弹窗不是普通白底设置框，内容减少后底部不留空白。
- 关联模块：UserOptionsModalContent / UserOptionsDisplayTab / UserOptionsAiTab / UserOptionsDataTab / UserOptionsAboutTab / GreenhouseModal

- 日期：2026-06-20
- 错误现象：任务管理 Figma 高拟真实现中，顶部视图切换、今日任务进度、主列表卡、任务行、滚动条和装饰贴图虽有接入，但整体元素偏大，顶部按钮在窄窗口下位移/换行，列表右侧滚动条占据真实横向空间，顶部视图切换区域没有准确体现设计稿的连体上边界。
- 错误方向：把设计稿当成可自由二次发挥的风格参考；只保留局部绿色和少量贴图，忽略 Figma 结构本身；同时直接套用 1920 设计稿里的大字号和固定宽度，没有按 LifeManager 实际 App 壳尺寸做整体尺度适配。
- 正确做法：Figma 高拟真页面先以设计稿截图、JSX/SCSS 结构和素材清单为规格，逐项保留关键贴图和结构边界；然后在不破坏结构的前提下做项目尺度适配，确保 1180x860、1920x1080、2048x1216 下字体、按钮、卡片、表格行高与项目其它页面密度一致，且不换行错位。
- 触发条件：任务管理 `.figma/45_240`、数据统计或其它高拟真温室页面返工；调整顶部工具栏、视图切换、表格列表、业务滚动容器或贴图装饰时。
- 防复犯检查项：交付前同时对照 `.figma/image/screenshot_45_240.png` 和真实截图；检查 `mq4ok10i-z94853y.svg` 视图切换背景是否存在并形成连体边界；检查任务标题为绿色、左侧植物贴图存在、主内容卡四角藤蔓/花盆贴图可见；检查按钮不换行、新建任务不掉行；检查滚动条静止和滚动时都不挤出右侧空白列。
- 关联模块：TaskManager / TaskManagerScene / TaskManagerToolbar / TaskManagerTaskTableView / Figma `.figma/45_240`

- 日期：2026-06-21
- 错误现象：数据统计页整体尺度偏大，顶部时间段切换和分类切换分成两行压缩内容空间；分类切换误用导出 / 下载语义图标，选中后绿色图标被绿色胶囊吞掉；分类胶囊直接跳变没有滑动；图表卡和首屏丰富贴图中的藤蔓、挂牌、桌面、植物被卡片或页面上边界裁切；横向分页箭头缺少悬停和按下反馈。
- 错误方向：在已有 Figma 温室资产上继续套普通仪表盘式卡片密度和静态 active 背景，把装饰放进会裁切业务内容的卡片内层；把分类按钮当普通图标按钮处理，没有区分导出图标、分类图标、选中态图标可见性和滑块动效。
- 正确做法：数据统计顶部控制必须收束到同一控制带，时间段切换缩短并把分类切换放在同一区域；分类切换使用独立滑块层平移，按钮内容层在滑块上方，选中态图标用浅色或滤镜保证可见；指标卡按 LifeManager 桌面端密度收束字号、图标和 padding；卡片外层允许装饰 overflow visible，内容内层负责裁切；首屏 summary band 留足顶部安全区；箭头提供 hover / active / focus-visible 状态。
- 触发条件：数据统计 `.figma/45_569`、统计 scenic 容器、分类导航、顶部控制带、指标卡、图表卡、横向分页或统计视觉 QA 调整时。
- 防复犯检查项：检查 `全部 / 专注 / 项目 / 睡眠 / 饮食` 分类图标来自 `statisticsGroups.categoryNav` 而不是导出图标；切换分类时滑块平移而不是仅切换 `.is-active` 背景；选中图标在绿色滑块上可见；`平均睡眠质量`、`日均饮水量` 等窄列指标数值不超过项目密度范围；图表藤蔓和 summary band 顶部贴图完整显示；横向箭头 hover / active / focus-visible 可见。
- 关联模块：Statistics / StatisticsScene / StatisticsScene.css / Figma `.figma/45_569`

- 日期：2026-06-21
- 错误现象：任务管理页主卡左侧藤蔓被主卡边界裁切；进度视图在常见桌面高度下变成上下布局；看板和四象限任务卡仍偏普通玻璃 / 白卡，不像每日总结三级陶土任务条；甘特图切到无任务日期范围时直接渲染空状态，表格消失；列表标签存在浅底浅字；顶部今日进度、按钮、视图切换半包围边界和右侧底线没有对齐，半包围底边缺失且右侧边界缺少设计稿外圆角。
- 错误方向：把装饰放进会裁切的内容层；把响应式规则按高度过早降级；只复用通用温室卡片材质而没有遵守 DailySummary 已建立的“具体任务条目用陶土材质”层级；把甘特无数据误当整视图空态；顶部半包围只做上 / 左 / 右边，没有把底边和右侧弧度作为结构合同。
- 正确做法：左侧藤蔓等贴图放在主卡外层装饰层，外层 `overflow: visible`、内层业务区裁切；进度视图桌面默认左项目右记录流，左宽右窄；看板和四象限任务卡使用陶土边框、暖色渐变、内描边和轻阴影；甘特 rows 为空仍渲染表头、日期列、背景网格和轻量空提示；列表标签使用更深文字和足够背景对比；视图切换半包围补底边，右侧做外圆角并和右侧底线对齐。
- 触发条件：任务管理 `.figma/45_240`、主内容卡装饰、进度视图、看板、四象限、甘特图、列表标签或顶部工具区调整时。
- 防复犯检查项：检查 `task-manager-view-panel__decor--outer-left` 未被内层裁切；桌面视口下 `.task-manager-progress` 仍为两列；看板和四象限任务卡呈陶土材质；甘特无任务范围仍存在 `task-gantt-content`、header 和 grid；列表标签 computed color 与背景有明显对比；`.task-manager-view-switch` 有底边，右侧有弧度，且与 `task-manager-figma-scene__top-line` 对齐。
- 关联模块：TaskManager / TaskManagerScene / TaskManagerViewSwitch / TaskManagerTaskCard / TaskManagerQuadrantView / TaskManagerGanttView / Figma `.figma/45_240`

- 日期：2026-06-21
- 错误现象：任务管理滚动条反复出现真实宽高占位和底色轨道，滚动时挤压内容；顶部视图切换被做成“整块圆角 + 额外手写圆弧”，不是设计稿 `mq4ok10i-z94853y.svg` 的外让位弧形接口；数据统计分类图标虽走 `categoryNav` key，但 SVG 本身仍是下载箭头，时间段切换缺少滑块动画，日期按钮宽度变化造成顶栏胶囊滚动。
- 错误方向：只检查类名或 key 是否正确，没有检查运行时滚动条是否改变 `clientWidth/clientHeight`，也没有检查 SVG 实际 path 语义；用伪元素粗略画弧和 active 背景直接跳变替代设计稿结构与动效。
- 正确做法：任务管理所有业务滚动容器必须 thumb-only overlay，轨道 / corner 透明，`scrollbar-gutter` 不得占位，`.is-scrolling` 不得改变滚动容器几何宽高；顶部视图切换优先完整显示 Figma 背景 SVG，并用滑动指示器表达切换；数据统计分类图标必须从语义正确资产或 derived 图标获取，并用 QA 检查其不等于下载 icon path；时间段和分类切换都使用独立滑块层，日期按钮宽度固定。
- 触发条件：任务管理 / 数据统计滚动容器、顶部切换、分类图标、日期胶囊、视觉 QA 或 Figma 资产 manifest 调整时。
- 防复犯检查项：检查所有 `TASK_MANAGER_SCROLL_TEST_IDS` 与允许前缀容器 `offsetWidth-clientWidth`、`offsetHeight-clientHeight` 为 0；检查 `::-webkit-scrollbar-track` / `corner` 透明；检查竖向滚动有羽化；检查 view switch 没有错误 `::after` 手写弧；检查统计分类图标 asset 不在下载图标集合且 active / inactive 都可见；检查日期 pill 切换前后宽度稳定。
- 关联模块：TaskManager / Statistics / transient scrollbar / figma asset manifest / figma-greenhouse visual QA

- 日期：2026-06-21
- 错误现象：数据统计顶部胶囊按钮阴影被顶栏内层裁切；任务管理主卡左侧藤蔓虽然挪到主卡外层但仍被左侧可视边界裁掉；任务管理视图切换底边与右侧底线未对齐，按钮宽度不均，最后一个按钮压到 Figma 外弧区域，按钮内容偏上；列表列宽不可拖拽；筛选按钮箭头不随弹层开合旋转。
- 错误方向：只把装饰从 `inner` 挪出来，没有继续核对 workspace / stage 是否仍在裁切；只保留 Figma 背景 SVG，没有为按钮网格排除右端弧形让位区；只检查顶栏不横向滚动，却用 `overflow: hidden` 裁掉了胶囊阴影；列表继续用单个静态 CSS grid 模板，没有把列宽作为表头和行共享状态。
- 正确做法：装饰层必须同时满足“不在业务裁切层内”和“可视 bounding box 不越出会裁切的父级边界”；视图切换要用安全网格给右侧外弧留空，按钮等宽且内容垂直居中，底线与右侧线同源对齐；统计顶栏外层允许阴影溢出，宽度稳定由 grid / flex 尺寸控制；列表列宽拖拽只保存会话内状态，表头和行共用同一个 `grid-template-columns`；筛选按钮 open state 驱动箭头旋转和 `aria-expanded`。
- 触发条件：任务管理顶部视图切换、主卡装饰、列表表头、筛选按钮，或数据统计顶部控制带调整时。
- 防复犯检查项：视觉 QA 检查统计 topbar / range 父层不裁阴影且 `scrollWidth <= clientWidth`；检查左藤蔓 rect 在 workspace 裁切边界内但跨出主卡边界；检查视图切换按钮宽度差、最后按钮右侧安全间距、文字图标中心线和 top-line 底线误差；组件测试检查列宽拖拽后表头和行模板同步；筛选按钮测试检查 `aria-expanded` 与 open class。
- 关联模块：TaskManager / TaskManagerScene / TaskManagerViewSwitch / TaskManagerTaskTableView / TaskManagerToolbar / StatisticsScene / visual QA

- 日期：2026-06-21
- 错误现象：任务管理顶部视图切换外边框下边缘仍比右侧标题栏底线偏上；筛选弹窗打开后箭头旋转 180 度变成朝左而不是朝下；甘特图默认显示近 60 天，不符合“昨日到后 30 天”；列表纵向滚动羽化从包含固定表头的容器顶部开始，造成标题栏覆盖内容；看板列头误用了顶部视图切换的外弧轮廓；甘特图控制按钮贴到卡片内层顶边。
- 错误方向：用独立 `bottom` 值估算 view switch 和 top-line 的 y 坐标；只实现“有旋转”而没有核对图标原始朝向；把甘特前后 30 天当作默认范围；将固定表头和 body 放进同一个纵向滚动容器；复用 `mq4ok10i-z94853y.svg` 作为普通列头背景；只给甘特滚动区加边框而没有给控制区留内边距。
- 正确做法：顶部底线必须使用同源 CSS 变量，视觉 QA 使用 signed delta 检查 view switch bottom 与 top-line top 误差且不允许底边偏上；筛选箭头资产默认朝右时，open 态应 `rotate(90deg)` 朝下；甘特默认范围固定为今日前 1 天到今日后 30 天，包含端点共 32 列，后退 30 天、前进 10 天；列表固定表头作为 body 滚动容器的 sibling，表头只同步横向 scrollLeft，纵向羽化只作用于 body；看板列头不得使用顶部切换 SVG 或 `task-manager-material-header`；甘特控制区距内层顶边至少 10px。
- 触发条件：任务管理顶部工具带、筛选按钮、甘特日期范围、列表表格结构、看板列头或视觉 QA 调整时。
- 防复犯检查项：组件测试检查筛选 open class 表示“朝下”、甘特 `data-visible-day-count=32`、列表表头不在 `task-manager-table-scroll` 内、看板列头没有 `task-manager-material-header` 和 `mq4ok10i-z94853y.svg`；视觉 QA 检查 top-line signed delta、列表 header bottom 不大于 body scroll top、甘特 controls top gap 和日期列数量。
- 关联模块：TaskManager / TaskManagerToolbar / TaskManagerGanttView / TaskManagerTaskTableView / TaskManagerKanbanView / visual QA

- 日期：2026-06-21
- 错误现象：用户截图继续指出任务管理顶部视图切换的外框底边仍比右侧长底线偏高；列表“当前进度 / 进度”列默认宽度被压得过窄。
- 错误方向：上一轮 QA 只比较 `.task-manager-view-switch` 的 DOM 外框 bottom 与自绘 `.task-manager-figma-scene__top-line`，没有检查 active 绿色下划线是否贴近外框底边；列宽调整只按“更窄”验收，缺少最小可读宽度回看。
- 正确做法：顶部视图切换外框底边和右侧连线必须同源，同时 active 绿色下划线要贴近外框底边，不能漂在中间造成“底边偏高”的视觉错觉。进度列默认宽度应保持紧凑但可读，不能小到压缩进度文字和条形内容。
- 触发条件：任务管理顶部视图切换、top-band、今日任务进度、列表列宽或视觉 QA 调整时。
- 防复犯检查项：截图或视觉 QA 检查视图切换外框底边与右侧长底线没有肉眼错层，并检查 active 下划线到外框底边的距离；组件测试检查默认列模板中的进度列宽度不低于当前可读阈值。
- 关联模块：TaskManager / TaskManagerScene / TaskManagerTaskTableView / visual QA

- 日期：2026-06-21
- 错误现象：用户再次截图指出任务管理顶部视图切换外框底边仍比右侧标题栏长线偏高；前几轮 signed delta 和 active 下划线检查都通过，但肉眼仍能看到左侧外框描边和右侧横线不是同一条线。
- 错误方向：继续用 `.task-manager-view-switch` DOM bottom、active underline bottom 或独立 `.task-manager-figma-scene__top-line` 的 `top/bottom` 做数值微调；这些检查只证明元素盒子对齐，无法证明 Figma SVG 内部真实描边与右侧横线同源。前几轮还把按钮安全区、按钮垂直居中、active 下划线位置当作主因处理，分别解决了局部症状，却没有处理“左侧 SVG 描边 + 右侧独立线”分离绘制这个结构根因。
- 正确做法：顶部视图切换边界必须统一绘制。左侧切换槽外框、右侧外让位弧线和右侧标题栏长线必须来自同一个 `task-manager-top-boundary` SVG / path；旧 Figma 背景可以作为几何参考或填充来源，但不得再承担最终可见底边；旧 `.task-manager-figma-scene__top-line` 不得作为独立拼接线参与运行布局。
- 触发条件：任务管理顶部视图切换、top-band、今日任务进度底线、Figma 外弧或视觉 QA 调整时。
- 防复犯检查项：组件测试检查 `task-manager-top-boundary` 存在且旧独立 top-line 不存在；视觉 QA 检查统一边界层的左侧 baseline、外弧终点 baseline、右侧长线 baseline 的 signed delta 不超过 1px，并且不再用 view switch DOM rect 替代真实视觉边界。同一 UI 错层如果连续两次通过 CSS 偏移微调仍被截图指出，第三次前必须停止 magic number 路线，先排查绘制 source of truth、SVG 内部 path、父级裁切和截图像素基准。
- 关联模块：TaskManager / TaskManagerScene / TaskManagerViewSwitch / visual QA / Figma `.figma/45_240`

- 日期：2026-06-21
- 错误现象：用户指出任务管理看板和四象限标题栏不应继续使用黄色材质；日历标题栏需要吸顶且上方不羽化；甘特空范围不应显示“当前范围暂无任务”；进度视图整体主卡上方不应有统一羽化，记录流标题应吸顶；top-band 与主卡间隙的模糊底断开；四象限拖拽卡顿且拖拽态显示异常。
- 错误方向：把各视图标题栏继续当成独立装饰层处理；把固定标题和业务内容放进同一个 mask 滚动容器；把甘特空表格提示当成必要空状态；让四象限 Draggable 根节点同时承担点击、拖拽 handle 和按钮交互，拖拽时 Tooltip/按钮层仍参与指针事件。
- 正确做法：看板和四象限标题栏使用列表视图同款半透明材质；固定标题栏必须在羽化层外或 sticky 在独立 header 层；甘特 rows 为空只显示空网格不显示提示文案；进度视图只在左右栏业务滚动内部羽化，右栏“记录流”作为 sticky 标题；workspace gap 需要连续半透明模糊底层；四象限拖拽根节点、点击主区域和操作按钮区必须分层，拖拽 handle 不覆盖按钮区。
- 触发条件：任务管理看板、四象限、日历、甘特、进度视图、主工作区背景或拖拽交互调整时。
- 防复犯检查项：组件测试检查看板/四象限 header 使用 `task-manager-translucent-header` 且不含 `task-manager-material-header`；检查日历和进度 sticky header 不在 mask 顶部羽化内；检查 `task-gantt-empty-grid-note` 不存在；视觉 QA 检查 workspace gap 有连续模糊底、进度右栏标题 sticky、四象限拖拽结构中操作区不承担 drag handle。
- 关联模块：TaskManager / TaskManagerKanbanView / TaskManagerQuadrantView / TaskManagerCalendarView / TaskManagerGanttView / ProjectCompanionProgressView / visual QA

- 日期：2026-06-21
- 错误现象：用户继续指出四象限卡片拖动非常卡顿且拖拽完全不可用。
- 错误方向：上一轮为了隔离点击和操作按钮，把 `dragHandleProps` 放到了 `<button className="task-manager-quadrant__task-main">` 上；`@hello-pangea/dnd` 默认会把 `button/input/textarea/select` 等 interactive element 作为禁止启动拖拽的区域，因此拖拽从根上被拦截。不能用 `disableInteractiveElementBlocking` 粗暴绕过，否则右侧完成、编辑、删除按钮和弹层仍可能被拖拽抢事件。
- 正确做法：四象限 drag handle 必须是非交互元素，显式加 `role="button"`、`tabIndex=0` 和 DnD drag handle 属性；查看详情用单独的小按钮；完成、编辑、删除和 Popconfirm/Tooltip 区域不接收 drag handle，并在点击时阻止冒泡。
- 触发条件：调整四象限任务卡 DOM、拖拽 handle、点击查看、完成/编辑/删除按钮或 `@hello-pangea/dnd` 配置时。
- 防复犯检查项：组件测试和视觉 QA 必须断言 `.task-manager-quadrant__task-main` 的 `tagName` 不是 `BUTTON`，内部不包含 `button`，并且 `.task-manager-quadrant__task-view` 是独立按钮；禁止把 `disableInteractiveElementBlocking` 作为默认修复路线。
- 关联模块：TaskManager / TaskManagerQuadrantView / TaskManagerScene.css / visual QA / @hello-pangea/dnd

- 日期：2026-06-22
- 错误现象：用户指出看板和四象限拖拽仍存在整体性问题：开始拖动时卡片突然跳到鼠标右下方并保持偏移，拖出原象限 / 原列后被原容器边缘裁切，四象限任务卡完成按钮左侧出现无意义的 7px 竖条，看板同类任务卡也没有统一修复。
- 错误方向：继续在四象限单点修补，把拖拽预览留在带 `transform / backdrop-filter / overflow / mask-image / contain` 的原 DOM 层级里；看板和四象限卡片分裂实现，看板 drag handle 仍包住包含按钮的整张卡；上一轮新增的 `.task-manager-quadrant__task-view` 7px 查看按钮把“点击查看”做成了可见伪控件。
- 正确做法：看板和四象限必须共用 `TaskManagerDraggableTaskCard` 结构；主内容区是非 `BUTTON` 的 `div role="button" tabIndex=0` 并接收 `dragHandleProps`，完成 / 编辑 / 删除 actions 作为 sibling 且不在 handle 内；点击查看由主内容区承担，不渲染 7px 查看竖条。Droppable 必须使用 `renderClone` + `getContainerForClone={() => document.body}` 和 `ignoreContainerClipping`，让拖拽预览脱离场景裁切链路；拖拽卡片不得使用 `contain: layout paint`。
- 触发条件：调整任务管理看板 / 四象限任务卡、拖拽 handle、Droppable / Draggable 配置、卡片 actions、滚动羽化、裁切层级或 DnD 视觉 QA 时。
- 防复犯检查项：组件测试和视觉 QA 必须断言看板与四象限均存在 `.task-manager-draggable-task-card`；handle 非按钮、`role="button"`、`tabindex="0"`、带 DnD handle 属性且内部没有 `button`；actions 不在 handle 内；`.task-manager-quadrant__task-view` 不存在；看板和四象限 Droppable 有 body clone 容器合同；拖拽卡片 computed `contain` 不得为 `layout paint`。
- 关联模块：TaskManager / TaskManagerDraggableTaskCard / TaskManagerKanbanView / TaskManagerQuadrantView / TaskManagerScene.css / visual QA / @hello-pangea/dnd

- 日期：2026-05
- 错误现象：滚动条出现底色轨道、箭头、占位挤压内容。
- 错误方向：只改主容器，遗漏子滚动区；把滚动条当常驻可见元素处理。
- 正确做法：统一使用 transient scrollbar（thumb-only、滚动时显示、静止淡出），并保证不挤压主内容。
- 触发条件：新增滚动容器或改动容器 overflow。
- 防复犯检查项：主容器与子容器都检查；深浅主题下对比度与遮挡都检查。
- 关联模块：DailySummary / TaskManager / FocusTimer / UserOptions / WeekView

- 日期：2026-05
- 错误现象：Tooltip 气泡体与箭头颜色不一致，交界处有分割线，深色主题观感断裂。
- 错误方向：只改 token，不统一 body/arrow 结构样式。
- 正确做法：统一黑色圆角气泡，arrow/body 同色、无边线、无接缝；`Popconfirm` 独立。
- 触发条件：改动 tooltip/popover 主题样式。
- 防复犯检查项：浅色与深色主题都核验；重点看 arrow 与 body 接缝。
- 关联模块：全局样式层（`src/index.css`）

- 日期：2026-05
- 错误现象：每日总结/导出图/设置名不一致，导致理解偏差。
- 错误方向：用解释文案补差异而不是统一名称。
- 正确做法：跨界面统一命名，优先采用主界面名称。
- 触发条件：新增设置项、导出文案、跨页跳转说明。
- 防复犯检查项：页面标题、设置项、导出图三处逐项对照。
- 关联模块：DailySummary / UserOptions / Export

- 日期：2026-05
- 错误现象：每日总结“今日 / 昨日 / 自选”三态胶囊滑块与文字不重合，自选按钮会换行或动画锚点错误。
- 错误方向：沿用不对称包裹层，按钮宽度与滑块位移计算不统一。
- 正确做法：三项等宽、单行、统一位移基准；自选也作为正式等宽项处理。
- 触发条件：重构分段切换控件、把按钮与 Popover 组合使用时。
- 防复犯检查项：三项都检查 `white-space: nowrap`、滑块宽度、任意两项切换动画。
- 关联模块：DailySummary

- 日期：2026-05
- 错误现象：周历上方星期栏、全天候选栏、下方时间网格竖线错位，首个时间标签还可能被裁切。
- 错误方向：只改下方滚动层，不同步处理滚动条占位补偿；把内层滚动结构直接做在列边界上。
- 正确做法：统一时间列宽，测量下方滚动条占位并同步补偿到上方和全天区域；滚动层放到不影响列边界的内层。
- 触发条件：周历滚动条样式调整、全天任务区限高、时间网格容器结构改动。
- 防复犯检查项：上中下三段竖线逐列对照；最早时刻数字完整可见；滚动条不挤占内容。
- 关联模块：Calendar / WeekView

- 日期：2026-05
- 错误现象：睡眠记录弹窗高度过高、垂直不居中，弹窗打开后右侧出现带底色且常驻的滚动条；新建场景在未真实填写时仍可能触发保存链路。
- 错误方向：把系统初始化回填与用户真实输入混在同一变更通道；同时让外层弹窗包装层参与滚动，导致全局滚动条观感与 transient scrollbar 基线冲突。
- 正确做法：显式区分“系统回填阶段”和“用户输入阶段”，保存按钮只在真实用户改动后可用；将滚动限制在弹窗内层内容区并抑制外层滚动。
- 触发条件：重构表单初始化、切换默认值加载方式、调整 Modal body/wrapper overflow 策略时。
- 防复犯检查项：新建睡眠记录默认禁止直接保存；填写任意字段后可保存且记录落库；弹窗开启后右侧不出现常驻底色滚动条；弹窗整体保持视觉居中。
- 关联模块：SleepRecordModal / DailySummary / HealthRecord

- 日期：2026-05-31
- 错误现象：饮食记录点击保存后卡片短暂闪烁，但最终没有稳定落库，右侧时间线可能重新回到空态。
- 错误方向：把 `getDB()` 读路径上的扩展同步标准化视作无害回填，同时在饮食/常吃/睡眠等选填字段上产出 `undefined` 键，导致本地 JSON 持久化丢键后每次读取都被误判为变化并可能写回旧快照。
- 正确做法：读路径标准化不得制造 `undefined` 选填字段；比较已持久化快照与标准化结果时，缺失字段和 `undefined` 应视作等价；饮食保存必须等真实持久化成功后才反馈成功，并让已写入的 `dietRecords` 集合驱动时间线刷新。
- 触发条件：修改 `expandedSyncNormalization`、`getDB()` 回填逻辑、健康记录写入链路、`DB_UPDATED_EVENT` 消费逻辑，或新增可同步健康集合的选填字段时。
- 防复犯检查项：已规范饮食记录缺少 `image/icon/icons/feeling/cost/healthScore` 时连续读取不得调用 `dbUpdate('dietRecords', ...)`；常吃和睡眠增强选填字段不得产出 `undefined` 键；无 `window.electronAPI.dbUpdate` 时写入命令不得显示保存成功；时间线优先消费 `dietRecords` 事件 payload。
- 关联模块：DietRecord / HealthRecord / db expanded sync normalization / wellness commands

- 日期：2026-06-06
- 错误现象：专注时钟显示设置保存后，普通主卡、全屏沉浸窗和悬浮窗的时间文字没有跟随变化；独立悬浮窗也无法实时响应主窗口 settings 更新。
- 错误方向：只在本地 hook 或 localStorage 中保存显示设置，却让 UI 继续直接渲染 `snapshot.displayTime`；独立 renderer 试图依赖主窗口内部状态，而不是通过持久化设置和主进程广播同步。
- 正确做法：基础显示偏好进入 `settings.focus.display` 和 userSettings 路径级 metadata；普通主卡、全屏和悬浮窗都通过 `focusDisplaySettings.ts` 组合 session snapshot 与显示设置；悬浮窗本地版式和任务名显隐存入 `focusFloatingWindow.display`，并通过 IPC 与主进程广播更新。
- 触发条件：修改 FocusTimer 显示设置、计时文字、真实时钟、悬浮窗 renderer、跨窗口 settings 广播或 focus session snapshot 渲染时。
- 防复犯检查项：同时检查普通主卡、全屏沉浸窗、悬浮窗三处是否消费 `buildFocusTimeDisplay`；检查 `clockMode / clockHourCycle / showClockSeconds / fontFamily / timeSize` 是否生效；确认独立悬浮窗不依赖主窗口 localStorage；确认 `focusFloatingWindow.display` 不进入 userSettings envelope。
- 关联模块：FocusTimer / FocusFloatingWindowApp / focusDisplaySettings / settings sync metadata / electron db broadcast

- 日期：2026-06-06
- 错误现象：专注悬浮窗虽然加了圆角，但圆角外仍露出白色背景；切换紧凑或横条后白底区域随窗口尺寸变化显现。横条状态下时间数字和状态文字不在圆环中心，暂停/返回按钮仍挤在任务名下方。
- 错误方向：只修改悬浮窗卡片圆角和局部 body 背景，没有把 `html / body / #root / main` 全链路透明并填满真实视口；同时把 `layoutPreset` 当成固定布局状态，忽略用户调整实际宽高后应按尺寸响应式重排。
- 正确做法：悬浮窗入口在 `src/main.tsx` 判断 `focusFloating=1` 时立即添加 `html/body` 专用 class，`src/index.css` 与悬浮窗 CSS 都保证根链路无外层白底、`main` 填满 `100vw/100vh`；Electron 窗口本体保持非透明、无边框、圆角、非白色背景，并使用 `thickFrame:true` 与全局 min/max 保留 Windows 原生 resize hit-test；renderer 不再自绘贴边 resize 热区，不在 `pointermove` 中调用 move/resize IPC，只根据真实 `window.innerWidth / innerHeight` 推导 `bar / stack / standard` 布局；`focusFloatingWindow.display` 保存 `layoutPreset / showTargetName / width / height`。
- 触发条件：调整 Electron 悬浮窗背景/圆角、悬浮窗 preset、宽高设置、横条布局、任务名跑马灯或响应式重排时。
- 防复犯检查项：Playwright 或人工 QA 必须覆盖 `standard 260x128`、`compact 220x96`、`bar 320x72`、`220x160` 窄高和 `420x128` 宽尺寸；检查无白色外圈、横条按钮在任务名右侧、圆环文字居中、窄高按钮和任务名下移、长任务名只在溢出时滚动；测试需覆盖入口层 class、窗口 min/max、bounds clamp 和 `focusFloatingWindow.display` 不进入同步合同。
- 关联模块：FocusTimer / FocusFloatingWindowApp / focusFloatingDisplaySettings / electron focusFloatingWindow / main entry / global CSS

- 日期：2026-06-07
- 错误现象：用户指出专注悬浮窗 renderer 绘制出的圆角，和真实 Windows 悬浮窗口最外层圆角数值不一致；即使外层窗口已有圆角，内容层仍像在窗口内部叠了一套不同半径的卡片边界。
- 错误方向：把 renderer 根链路圆角清零，或给 renderer 根卡片随手加另一套 `border-radius`、box-shadow、常驻 inset 描边当成圆角修复；这都会让系统窗口圆角和内容绘制圆角使用不同半径，并在缩放或透明/非透明背景下暴露错位边缘。
- 正确做法：专注悬浮窗外轮廓以 Electron/Windows 原生窗口为准。若产品合同要求真实窗口边缘可缩放，`BrowserWindow` 必须保持 `roundedCorners:true`、`thickFrame:true`；renderer 的 `html / body / #root / main` 必须填满真实 content rect，使用 `--floating-window-chrome-background` 的非白色底色防白边，并通过共享 `FOCUS_FLOATING_WINDOW_CORNER_RADIUS` 统一窗口 chrome 半径，当前 `--floating-native-corner-radius` 和 CSS fallback 均为 `8px`。不得自绘不同半径的第二套外框、贴边白底、常驻 resize 热区底色或 `inset 0 0 0 1px` 描边；resize 可发现性可以通过原生边缘 cursor 和 hover/drag 状态提示呈现，静止状态不画贴边外框。
- 触发条件：调整专注悬浮窗圆角、背景、根节点 box-shadow、resize 热区可见性、窗口透明/非透明参数、Windows 11 外壳观感或 hover 缩放提示时。
- 防复犯检查项：测试必须断言悬浮窗 renderer 包含 `--floating-native-corner-radius: 8px`、共享 `FOCUS_FLOATING_WINDOW_CORNER_RADIUS` 和 `--floating-window-chrome-background`，且不包含 `0px / 10px` 这类与当前 chrome 半径不一致的第二套外层圆角；根节点 `box-shadow` 不得包含贴边 `inset 0 0 0 1px` 外框，`BrowserWindow` 必须使用 `thickFrame:true` 以支持 Windows 真实边缘 resize；renderer 不得存在 `.focus-floating-window__resize-layer` / `.focus-floating-window__resize-handle` 或 `focusFloatingResizeByDelta` 高频调用；真实 QA 必须同时看外层窗口圆角、内容背景是否填满、是否存在白边/内层错位圆角、Windows 物理边缘和四角 resize cursor 是否可用。
- 关联模块：FocusTimer / FocusFloatingWindowApp / FocusFloatingWindowApp.css / electron focusFloatingWindow / Windows shell

- 日期：2026-06-06
- 错误现象：专注悬浮窗宽高设置后，桌面窗口边缘仍可被鼠标拖拽缩放；显示设置中的宽高滑块反向拖动会被旧 IPC 响应覆盖，表现为只增不减；不同宽高下内容没有明显重排或缩放，真实时钟长文本还会被裁切。
- 错误方向：只给悬浮窗增加可配置 `width/height` 和少量 CSS 断点，却没有把尺寸交互合同、设置面板 draft、IPC 响应顺序和真实尺寸驱动的 renderer metrics 一起收束。注意：其中“桌面边缘不可缩放”是 2026-06-06 早前旧合同，已被同日后续用户确认的“允许边缘缩放”新合同覆盖。
- 正确做法：当前合同为用户可在悬浮窗边缘拖拽调整尺寸。`BrowserWindow` 保持 `resizable:true`、全局 `minWidth/maxWidth/minHeight/maxHeight`、`transparent:false`、非白色背景和 `thickFrame:true`，让 Windows 原生边缘/四角 resize hit-test 成为唯一高频缩放路径；renderer 不再提供 8 向贴边 resize 热区，也不在 `pointermove` 中调用 `focus-floating:resize-by-delta` 或 `focus-floating:move-by-delta`。主进程监听窗口 `resize/resized`，`resize` 过程中只 debounce 记录，`resized` 或 debounce fallback 后才保存最终 `focusFloatingWindow.display` 并广播。设置面板 Slider 拖动只更新本地 draft，`onChangeComplete` 才提交，hook 只接受最后一次 IPC 响应；renderer 用实际宽高生成 `bar / stack / standard` metrics、圆环尺寸、按钮尺寸、间距、padding、任务名高度和安全字号。
- 触发条件：调整 `focusFloatingWindow.display.width/height`、Electron 悬浮窗尺寸参数、显示设置宽高控件、`useFocusFloatingDisplaySettings` 保存链路、悬浮窗响应式排版或真实时钟显示格式时。
- 防复犯检查项：测试必须覆盖 `BrowserWindow` `resizable:true`、`thickFrame:true`、`roundedCorners:true`、全局 min/max 尺寸限制、renderer 不渲染 resize layer/handle、拖动或边缘缩放时不发送高频 move/resize IPC、原生 `resize` tick 不写盘不广播、`resized` 后只保存最终尺寸、设置尺寸仍可程序化调整；Slider 必须能从大值回退到小值并丢弃 stale IPC 响应；响应式不能只断言 class，需用自动化或 Playwright 检查横条按钮右置、窄高三行不裁切、窗口变大后元素同步放大、时间文字不裁切、任务名与按钮不重叠。
- 关联模块：FocusTimer / FocusFloatingWindowApp / focusFloatingDisplaySettings / useFocusFloatingDisplaySettings / FocusTimerDisplayPanel / electron focusFloatingWindow

- 日期：2026-06-06
- 错误现象：专注悬浮窗设置面板中减小宽度或高度后，真实窗口仍不能可靠缩小；鼠标移到透明无边框悬浮窗边缘时没有 resize 光标，也无法通过边缘/四角拖动调整大小。
- 错误方向：把透明无边框窗口设为不可 resize，或把 Windows frameless 原生厚边框当成唯一边缘缩放入口；实际验证显示原生厚边框可能覆盖或抢占 renderer 右侧中段 hit-test，让用户在最小尺寸边缘看到 `arrow`。
- 正确做法：悬浮窗采用整卡 `-webkit-app-region: drag` 交给 Electron 原生拖动，按钮、关闭、通知等可交互区域明确 `no-drag`；`BrowserWindow` 本体使用非透明、无边框、圆角、`resizable:true`、`thickFrame:true` 和全局 min/max 限制，确保真实 Windows 边缘和四角可进入 resize 状态。renderer 不再用自定义移动 / 缩放 pointer IPC 驱动窗口；`resize/resized` 事件必须统一读取真实 bounds、clamp 到 `220..420 / 72..220`，并且只在最终尺寸稳定后写回 `focusFloatingWindow.display` 和 bounds、广播给主窗口与悬浮窗。程序化改小时必须短时忽略旧的大尺寸 resize 事件，避免宽高只增不减。
- 触发条件：调整 Electron 悬浮窗窗口参数、可拖拽/可缩放区域、`-webkit-app-region`、窗口尺寸持久化、preload IPC、设置面板宽高或悬浮窗响应式布局时。
- 防复犯检查项：必须同时验证 `BrowserWindow` 本体 `resizable:true`、`transparent:false`、`thickFrame:true`、`roundedCorners:true`、全局 min/max、真实物理窗口边缘和四角出现 resize cursor、根节点使用整卡 `-webkit-app-region: drag` 且按钮区 `no-drag`、renderer 不包含 8 向贴边 resize 热区、拖动窗口或缩放边缘不触发 renderer 高频 `focus-floating:move-by-delta` / `focus-floating:resize-by-delta`、原生 `resize` 过程中不写盘不广播、`resized` 后 `focusFloatingWindow.display` 与 bounds 持久化、设置面板从大尺寸回退到小尺寸、旧尺寸广播不得覆盖新的本地尺寸意图、尺寸广播与本地持久化；设置面板 Slider 拖动中只更新本地 draft，必须在 `onChangeComplete` 后提交最终值，不能让中间值高频提交覆盖用户反向拖动；不得只用 DOM handle 局部 CSS 或单纯模拟 `resized` 事件作为交付证据。
- 关联模块：FocusTimer / FocusFloatingWindowApp / electron focusFloatingWindow / electron preload / electron main / focusFloatingDisplaySettings

- 日期：2026-06-07
- 错误现象：用户继续反馈悬浮窗无论减小高度或宽度都不能正常减小，鼠标置于真实悬浮窗边缘也无法变为拖动缩放状态。
- 错误方向：为了修复圆角错位而把 `thickFrame:false` 固化为窗口合同，并把 renderer 内侧贴边热区当成真实窗口边缘缩放的完整替代；但 Electron 明确说明 Windows frameless window 设置 `thickFrame:false` 会禁用通过拖拽窗口边缘 resize。
- 正确做法：当产品合同要求用户可拖动真实窗口边缘缩放时，Windows 悬浮窗必须保留 `resizable:true` 与 `thickFrame:true`，并用 `minWidth/maxWidth/minHeight/maxHeight` 限制尺寸；renderer 继续保持无第二套固定圆角、无白底、无常驻贴边描线，且不再自绘贴边热区或在 `pointermove` 高频调用窗口 IPC。设置面板缩小必须通过用户路径验证，不得只用 IPC 直接调用替代；真实边缘缩放必须用 Win32 物理窗口 `GetWindowRect / WindowFromPoint / GetCursorInfo` 或人工复核验证。
- 触发条件：调整 `BrowserWindow` `thickFrame`、`frame`、`transparent`、`roundedCorners`、悬浮窗圆角、边缘缩放、设置面板宽高或真实 QA 脚本时。
- 防复犯检查项：测试必须断言 `BrowserWindow` 使用 `thickFrame:true`；真实 QA 必须先确认安装目录 `app.asar` 是最新，再覆盖设置面板从 `420x220` 回退到 `220x72`、真实物理外边缘和四角 resize cursor、右下角拖动增大、左上角拖动减小、`displaySettings/contentBounds/renderer inner size` 一致、无白色外圈和无明显双层圆角。
- 关联模块：FocusTimer / FocusFloatingWindowApp / electron focusFloatingWindow / FocusTimerDisplayPanel / Windows shell / Playwright QA

- 日期：2026-06-07
- 错误现象：安装版专注悬浮窗在拖动、缩放或长时间置顶时经常卡顿、未响应或卡死。
- 错误方向：renderer 自绘拖动 / 8 向缩放热区，并在 `pointermove` 中持续调用 `focus-floating:move-by-delta` / `focus-floating:resize-by-delta`；主进程在每个 `resize` tick 中同步写 Electron store 并广播设置，叠加 React rerender 与 Windows 置顶窗口管理后形成事件风暴。
- 正确做法：高频拖动和边缘缩放交给 Electron / Windows 原生窗口层；renderer 只按真实 `window.innerWidth / innerHeight` 做本地响应式布局，不再在 `pointermove` 中驱动窗口位置或尺寸；主进程在 `resize` 中只 debounce，等 `resized` 或 debounce fallback 后提交最终尺寸、写入 `focusFloatingWindow.display` 并广播。
- 触发条件：调整悬浮窗拖动、边缘缩放、窗口尺寸持久化、display settings 广播、renderer 响应式 metrics 或安装版稳定性时。
- 防复犯检查项：renderer 测试必须断言无 `.focus-floating-window__resize-layer` / `.focus-floating-window__resize-handle`，拖动根节点不调用 `focusFloatingMoveByDelta` / `focusFloatingResizeByDelta`；Electron 测试必须断言 `resize` tick 不写盘不广播、`resized` 只提交最终尺寸；真实 QA 必须重点观察安装版拖动/缩放后是否还会未响应，而不是只看尺寸最终值。
- 关联模块：FocusTimer / FocusFloatingWindowApp / FocusFloatingWindowApp.css / electron focusFloatingWindow / Electron store

- 日期：2026-06-07
- 错误现象：上一轮悬浮窗 resize 参数与单元测试均通过，但真实使用时鼠标移动到悬浮窗边缘仍没有 resize 光标，边缘拖动无法调整大小；设置缩小时也缺少真实 bounds 和 hit-test 证据来证明窗口实际变小。
- 错误方向：把 `BrowserWindow` 参数、8 个不可见 resize handle 是否渲染、以及模拟 `resize/resized` 事件当成交付证据；没有验证根节点边缘区域本身是否能命中、完全透明/过窄 handle 是否被真实 Electron hit-test 吞掉，也没有用 `focusFloatingGetDebugSnapshot()`、`elementFromPoint`、cursor、`contentBounds` 和 `window.innerWidth/innerHeight` 串起真实内容区链路。
- 正确做法：此条中的 renderer 双层热区方案已被 2026-06-07 安装版卡死修复覆盖，不再作为当前合同。当前合同是原生窗口边缘负责 resize，renderer 不渲染 resize layer/handle，不在 window/document 级 `pointermove` 里计算 hover edge 或发窗口 IPC；真实 QA 仍需用 `focusFloatingGetDebugSnapshot()`、cursor、`contentBounds` 和 `window.innerWidth/innerHeight` 串起真实内容区链路。主进程仍是唯一 bounds clamp、持久化和广播入口，且必须低频提交最终尺寸。
- 触发条件：调整悬浮窗边缘缩放、无边框窗口 hit-test、resize handle 尺寸/透明度/z-index、根节点拖动逻辑、窗口尺寸同步或真实 QA 脚本时。
- 防复犯检查项：测试必须覆盖“根节点拖动不触发 renderer 高频 move/resize IPC”、“CSS 不存在独立 resize layer/handle”、“根节点 `-webkit-app-region: drag` 且按钮区 `no-drag`”、“原生 `resize` 不逐 tick 写盘广播、`resized` 后只提交最终尺寸”；真实 QA 必须检查上下左右和四角的系统 resize cursor，并核对拖动后 `focusFloatingGetDebugSnapshot().contentBounds`、renderer `window.innerWidth/innerHeight`、根节点 bounding box、`focusFloatingWindow.display` 与设置面板数值一致；`windowBounds` 可用于观察 Windows 外框 / DPI 漂移，但不得替代内容区尺寸判断；窄高 stack 还要分别覆盖任务名显示和隐藏两种预算，避免按钮因少算 gap 被裁切。
- 关联模块：FocusTimer / FocusFloatingWindowApp / FocusFloatingWindowApp.css / electron focusFloatingWindow / FocusTimerDisplayPanel

- 日期：2026-06-07
- 错误现象：仓库最新 `dist` 和 `release/2.3.0/win-unpacked/LifeManager.exe` 的真实运行时 QA 已能通过悬浮窗设置缩小、八向边缘 cursor 和拖拽缩放，但用户通过桌面 `LifeManager.lnk` 测试仍看到旧问题。
- 错误方向：只验证仓库源码、`dist` 或最新 `release/win-unpacked`，没有核对用户桌面快捷方式实际指向的安装目录；本次桌面快捷方式指向 `G:\software\LifeManager\LifeManager.exe`，其 `resources/app.asar` 缺少 `focus-floating:get-debug-snapshot`、`setContentBounds`、`thickFrame:false` 和 `focus-floating:resize-by-delta` 等修复代码。
- 正确做法：用户反馈“我双击桌面快捷方式测试仍失败”时，必须把实际安装目录视为被测对象；先解析 `.lnk` 的 `TargetPath/WorkingDirectory`，检查运行中 `LifeManager.exe` 的 `CommandLine/ExecutablePath`，再用 `@electron/asar` 或 `npx asar` 检查该安装目录的 `resources/app.asar` 是否包含当前修复关键字。确认用户实际安装目录落后时，应先更新安装目录或让快捷方式指向最新已验证产物，再复测安装目录自身。
- 触发条件：桌面端打包后用户通过快捷方式、开始菜单或安装目录测试；用户反馈与仓库最新源码/自动化 QA 结论矛盾；同版本号重复打包但未重新安装。
- 防复犯检查项：真实运行时 QA 必须记录 `process.execPath` 或快捷方式 `TargetPath`、`app.isPackaged`、窗口 URL、安装目录 `app.asar` 关键字、`focusFloatingGetDebugSnapshot().url`；如果验证的是 `release/2.3.0/win-unpacked`，不得直接推断用户桌面快捷方式也已更新；交付给用户前应明确“已验证的可执行文件路径”和“桌面快捷方式当前指向路径”。
- 关联模块：Electron packaging / release / FocusTimer / focus floating window / desktop shortcut

- 日期：2026-06-07
- 错误现象：悬浮窗本地显示设置已经保存为最小尺寸 `220x72`，但新打开悬浮窗时真实 `contentBounds` 和 renderer `innerWidth/innerHeight` 会漂到更大的约 `333x112`；再次通过设置接口写入同样的 `220x72` 后才恢复正确尺寸。
- 错误方向：只验证“设置面板更新尺寸”或“边缘拖拽更新尺寸”两条运行中路径，没有验证 `BrowserWindow` 创建、加载 URL、显示前后的初始真实内容区是否仍等于 `focusFloatingWindow.display`；同时从开发终端启动打包版 Electron QA 时没有清理 `ELECTRON_RUN_AS_NODE`，可能导致调试脚本误判应用没有正常启动。
- 正确做法：悬浮窗创建并 `loadWindowUrl(... focusFloating=1)` 完成后，必须再次按当前 `focusFloatingWindow.display.width/height` 对真实内容区执行一次尺寸校正，确保首次显示前 `displaySettings`、debug `contentBounds`、renderer `window.innerWidth/innerHeight` 和根节点 bounding box 一致。真实安装入口 QA 从开发终端启动打包版时，必须从子进程环境中移除 `ELECTRON_RUN_AS_NODE`，避免 Electron 被当成 Node 运行。
- 触发条件：调整 `electron/focusFloatingWindow.ts` 的 `createWindow`、`show`、`loadWindowUrl`、程序化尺寸应用、debug snapshot、真实 QA 脚本或安装版启动验证时。
- 防复犯检查项：Electron 测试必须覆盖“创建窗口后真实 content bounds 漂大时，会在首次显示前重新应用保存的 display size”；真实 QA 必须在打开悬浮窗后的初始探针就记录 `focusFloatingGetDisplaySettings()`、`focusFloatingGetDebugSnapshot().contentBounds`、renderer `window.innerWidth/window.innerHeight` 和 `.focus-floating-window` bounding box，不能只在调用 `focusFloatingUpdateDisplaySettings()` 后验证；启动打包版 QA 脚本时必须明确删除 `ELECTRON_RUN_AS_NODE`。
- 关联模块：Electron packaging / FocusTimer / focus floating window / Playwright QA / desktop shortcut

- 日期：2026-06-07
- 错误现象：真实用户入口 QA 一度显示悬浮窗八个边缘 OS cursor 全是 `arrow`，但 `elementFromPoint()` 已命中 resize handle，Playwright 在 WebContents 内拖拽也能改变尺寸。
- 错误方向：把 Electron/Chromium 返回的 `contentBounds`、`window.screenX`、`screenY` 逻辑坐标直接传给 Win32 `SetCursorPos`，没有考虑 Windows 高 DPI 下 Win32 鼠标坐标是物理像素；采样点实际落到了别的窗口，于是误判为悬浮窗边缘没有 resize 光标。
- 正确做法：Windows OS cursor QA 必须先用 Win32 `GetWindowRect` 找到 LifeManager 悬浮窗真实物理窗口矩形，或做等价 DPI 换算，并用 `WindowFromPoint` 记录命中的 HWND/PID/title，确认采样点确实在悬浮窗上。Electron `contentBounds`、renderer `innerWidth/innerHeight` 仍用于验证内容区尺寸一致性，不能直接作为 Win32 `SetCursorPos` 的坐标来源。高 DPI / 圆角无边框窗口下可能存在单个物理像素点返回 `arrow` 或贴边按钮 `hand` 的噪声，自动化应采样边缘带并结合实际拖拽结果判断，不用单点异常直接否定生产逻辑。
- 触发条件：编写或修改 Electron/Playwright 真实桌面 QA、验证系统光标、验证多屏或高 DPI 桌面下的窗口边缘命中时。
- 防复犯检查项：真实 OS cursor 报告必须同时包含快捷方式 `TargetPath`、运行进程 `ExecutablePath`、安装目录 `app.asar` 关键字、Electron debug snapshot、Win32 `GetWindowRect`、`GetDpiForWindow`、`WindowFromPoint` 命中结果和八向 cursor 边缘带统计；如果 `WindowFromPoint` 命中的 PID 不是 LifeManager，必须先修正坐标换算，禁止据此修改生产 resize 逻辑；如果边缘带多数命中 resize 且真实拖拽能改变尺寸，单个物理点异常只作为观测噪声记录。
- 关联模块：Electron packaging / FocusFloatingWindowApp / electron focusFloatingWindow / Playwright QA / Windows DPI

- 日期：2026-06-07
- 错误现象：专注悬浮窗显示设置里的宽高 Slider 在真实交互中拖到更小值后，松手、失焦或键盘结束路径没有稳定提交最终 draft，表现为设置面板数值看似变化但窗口不缩小或随后回弹。
- 错误方向：只依赖 AntD `Slider.onChangeComplete` 作为唯一提交时机，且测试只覆盖理想提交路径，遗漏 `onAfterChange` 兼容事件以及 `pointerup / blur / keyup` 这类真实结束交互；同时如果拖动中高频提交 IPC，仍可能把用户反向拖动的小值覆盖掉。
- 正确做法：`FocusTimerDisplayPanel` 的宽高控件必须使用本地 draft 受控值，拖动中只更新 draft，不高频 IPC；最终提交必须覆盖 `onChangeComplete`、`onAfterChange`、`pointerup`、`blur` 和 `keyup`，并通过 committed ref 避免重复提交同一值。Slider 是粗调控件，释放在最小/最大端点一档内时应吸附到精确最小/最大值，避免真实轨道拖动停在 `230x76` 这类“近端点但不到端点”的尺寸；InputNumber 是精确输入入口，必须继续保留合法中间值。提交后仍由 `useFocusFloatingDisplaySettings` 的序号 / stale guard 保证只接受最新 IPC 返回。
- 触发条件：修改悬浮窗宽高 Slider/InputNumber、AntD Slider mock、显示设置面板 Popover 交互、悬浮窗本地设置 hook 或 IPC 回流逻辑时。
- 防复犯检查项：`FocusTimerDisplayPanel.test.tsx` 必须覆盖从大值拖回小值后通过 `onChangeComplete`、`onAfterChange`、`pointerup`、`blur`、`keyup` 提交；测试还要确认拖动中不调用最终提交，避免中间值高频 IPC 覆盖用户反向拖动；必须单独覆盖 Slider 近最小/最大端点吸附到精确边界，同时覆盖 InputNumber 输入同样合法中间值不会被吸附。
- 关联模块：FocusTimer / FocusTimerDisplayPanel / useFocusFloatingDisplaySettings / AntD Slider / focus floating window

- 日期：2026-05
- 错误现象：DailySummary 数字花园改版后，主内容区与真实可显示区域不对齐，四主卡会换列或整页下滚，今日记录外框素材被当成普通卡内图片使用，顶部 Hero 过高且窗景图没有满铺裁切。
- 错误方向：为了省事继续复用旧 AntD 卡片壳和通用响应式 grid，把设计素材当装饰图而不是结构外框；没有先按 Figma 截图反复对照真实排布和窗口边界。
- 正确做法：以设计稿截图和导出结构为准，按 `App` 实际内容区做 full-bleed 场景；四主卡在当前桌面最小宽度下固定横向一排；必要时放弃旧卡片壳，用素材本身做板块边界，并把滚动收束到卡内局部区域。
- 触发条件：DailySummary 皮肤重构、Figma 拟真化素材接入、主内容区尺寸或 overflow 策略调整时。
- 防复犯检查项：对照设计稿截图检查主内容区是否无多余边框；四主卡状态下整页不得继续向下滚；底部地面素材必须锚定在主界面底部；Hero 图必须满铺并按卡片裁切；今日记录外框必须作为真实容器边界而不是内嵌图片；低高度下背景不得因 `contain` 产生左右露白；允许内滚动的卡体必须接入 transient scrollbar。
- 关联模块：DailySummary / App Layout / DailySummaryGardenScene

- 日期：2026-05
- 错误现象：DailySummary 二次收口时，Hero 被压得过矮且上缘裁切，引言被额外做成倾斜样式，四主卡被整块压到底部导致 Hero 与卡片之间出现大块空白；`今日目标` 外壳仍停留在单材质思路，没有体现窗框/温室结构与内层陶土任务块的组合。
- 错误方向：为了“压缩首屏高度”直接把 Hero 行高压到失真区间；沿用底对齐舞台思路；在没有设计依据时擅自给金句加旋转/斜体；把 `goals` 继续当成单一石膏卡片处理。
- 正确做法：Hero 只做适度压缩并保证窗景图 `cover` 裁切后仍能同时露出上方垂藤和右侧盆栽；六卡四列桌面态应贴近 Hero 做上对齐排布，把底部石墙露出量交给卡高和底部留白控制；金句保持水平阅读。历史上的 `今日目标` 外层木框方案已被 2026-05-19 的 `.figma/14_122` 一级浅色双边外壳规则覆盖，当前只保留其二级玻璃与三级陶土内部层级。
- 触发条件：再次调整 DailySummary Hero 高度、四主卡舞台对齐方式、三材质评审卡外壳时。
- 防复犯检查项：对照 Figma 截图检查 Hero 顶部是否被裁、金句是否保持水平、Hero 与四卡之间是否只有小间距、四卡是否仍给石墙和地面素材留出生存空间、`今日目标` 是否明确区分外窗框与内陶土内容层。
- 关联模块：DailySummary / DailySummaryGardenScene

- 日期：2026-05
- 错误现象：DailySummary 花园底座在全屏时出现石墙横向拼接缝；玻璃卡过于厚重不够透；木框渐变过平像铜质金属；标题栏与内容区衔接生硬，标题栏圆角和内容区直角断开；`今日目标` 的 section 明明已经是独立卡块，却又被额外分割线和大间距再次切散。
- 错误方向：同一张底图分两层 `cover` 裁切叠加；把玻璃效果主要靠高白度实体底色堆出来；把木框只做平滑金棕渐变；把 header/body 当两块完全独立矩形处理；在 section 自带卡边界时仍继续叠 `Divider` 和大段留白。
- 正确做法：底部石墙/草地优先作为单层完整底座横向铺满；玻璃层降低实体底色和高光强度，让透感靠轻边框与轻模糊完成；木框加入木纹和更不规则的深浅变化；标题栏与内容区通过重叠圆角和连续内框处理成一个整体；当待办、项目、习惯已经各自是 section 卡块时，只保留卡块之间的小间距，不再追加分割线。
- 触发条件：再次调整 DailySummary 底座图层、玻璃/木框材质、卡片 header-body 关系、goals 内部 section 编排时。
- 防复犯检查项：全屏和非全屏都检查石墙是否为完整一层；玻璃卡是否能透出底景；木框是否有真实木纹而非金属镜面；header 与 body 是否是连续转角；已卡片化的 section 中间不得再加多余 `Divider`。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card

- 日期：2026-06-25
- 对话类型：关键偏好 / 关键约束
- 对话摘要：用户在每日总结 `今日目标` 卡片试用玻璃风格后，认可它比原纯白卡更好，但指出玻璃质感与细节仍不够强，希望把温室弹窗里的玻璃语言继续复用到主界面卡片中。
- 落地动作：`DailySummaryGardenScene.css` 继续只增强 `今日目标` 卡片，复用项目内生成的凝露 / 水汽 / 流痕资产，给外层主壳和二级 section 增加微雾、凝露、边缘折射高光和内描边；`DailySummary.GardenLayout.test.tsx` 增加样式合同，阻断其它卡片误用 goals 专属凝露变量，并确认任务 / 习惯三级行不被整体玻璃化。
- 后续约束：后续把弹窗玻璃质感推广到主界面卡片时，不能只做浅色透明底或粗斜线；必须同时考虑水汽 / 凝露 / 边缘高光 / 材质层级。`今日目标` 默认保持三层结构：外层一级玻璃壳、二级玻璃托盘、三级暖色陶土任务 / 习惯内容块，不得为追求透感把文字承载行整体改成透明玻璃。
- 用户使用角度：卡片应一眼更像真实玻璃，但任务标题、按钮、进度数字和空状态仍要清楚可读、可点、可滚动。
- 产品经理设计角度：这是弹窗玻璃语言向主界面卡片扩展的局部试点，默认不跨页面扩散；如果要扩展到其它卡片，先抽象材质层级和适用范围，再逐卡验证。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card / GreenhouseModal material reuse

- 日期：2026-06-25
- 对话类型：关键偏好 / 扩展约束
- 对话摘要：用户确认把每日总结界面“所有几个主卡片”升级为新玻璃样式，范围包括顶部 Hero 和六张主舞台业务卡 `sleep / focus / diet / journal / goals / tomorrow`，但采用“统一但分层”的强度，不把所有内部内容块都玻璃化。
- 落地动作：`DailySummaryGardenScene.css` 将 goals 专属凝露变量抽成 DailySummary 共享玻璃变量，并把 Hero 与六张一级主卡壳统一接入水汽、凝露、流痕、边缘折射和高光；`DailySummary.GardenLayout.test.tsx` 增加 Hero / 六主卡共享玻璃合同和陶土条目保护断言。
- 后续约束：DailySummary 的一级壳可以共享玻璃语言，但 `goals` 任务 / 习惯行、`tomorrow` 计划条目等三级内容项仍保持陶土块；`journal` 继续保留编辑器内部承载层；不得为了统一玻璃视觉把具体任务、计划或习惯行改成透明玻璃小卡。
- 用户使用角度：整页主视觉应读成同一套温室玻璃材质，但信息密度、可读性、按钮可点性和内部滚动必须优先于材质炫技。
- 产品经理设计角度：本轮只在 DailySummary 内验证共享玻璃主卡系统，不默认扩散到 FocusTimer、TaskManager、Statistics 或其它主界面卡片；跨页面复用前必须单独规划和视觉验证。
- 关联模块：DailySummary / DailySummaryGardenScene / Hero / primary cards / material hierarchy

- 日期：2026-06-26
- 错误现象：DailySummary A/B/D 主卡玻璃材质样例首次实现后，用户反馈“改动微乎其微”“今日目标边缘折射根本看不出来”“是不是压根儿没引入素材库或者组件”。实际上一轮 A/B 主要是 CSS 半透明和伪元素微调，D 也只是本地弱 SVG 覆盖层，没有形成足够明显的组件路线对照。
- 错误方向：把“玻璃质感”继续理解为调高透明度、背景叠层、水汽纹理和淡高光；没有把主界面卡片需要的厚度、边界扭曲、强高光、表面光泽和成熟组件/素材路线作为样例核心。
- 正确做法：当用户要求接近苹果式厚玻璃块或明确质疑组件/素材缺失时，样例必须至少包含一个真实组件库或素材方案作为对照；纯 CSS 方案也必须做成肉眼可见的厚边、角部高光、边界折射和可读性保护，而不是只改透明度。
- 触发条件：DailySummary / Calendar / 其它主界面卡片继续做玻璃材质升级、A/B/D 样例、或用户要求“更像真正玻璃片/玻璃块”时。
- 防复犯检查项：交付前检查是否有明确的组件/素材路线说明；若是样例对比，至少一张卡应使用真实组件库或真实贴图/折射素材；检查 `今日目标` 一类 B 方案是否有可见边界结构层，而不是藏在背景里的淡线；检查卡片内容可读性没有被透明度牺牲。
- 关联模块：DailySummary / DailySummaryGardenScene / DailySummaryLiquidGlassLayer / glass material experiments

- 日期：2026-06-26
- 错误现象：用户进一步指出 A/B/D 第二轮“完全不可看，难看至极”，本质问题是用多层描边、内阴影、渐变去虚伪模仿高光，导致正常引入的玻璃组件也被 CSS 覆盖而完全不具备可见性。
- 错误方向：把更明显误解为继续加描边、加色差线、加内外阴影；让 CSS 伪效果成为主体，而真实组件沦为被遮挡的装饰层。
- 正确做法：玻璃组件路线中，真实组件必须是主体；CSS 只提供安静浅底、可读性保护和最小定位。若要做高光，必须来自组件自身、真实素材或明确的光源设计，不能用多层描边冒充。
- 触发条件：主界面玻璃样例继续迭代、引入第三方视觉组件、或尝试把苹果式厚玻璃转成 CSS 时。
- 防复犯检查项：检查实验 CSS 中是否出现大量 `inset` 描边、粗 `border: 2px`、多层径向/斜向渐变堆叠；若引入真实组件，确认 `.glass` 之类组件主体没有被自制背景、阴影和覆盖层盖掉；视觉样例应先少量、干净、可读，再逐步加细节。
- 关联模块：DailySummary / DailySummaryGardenScene / DailySummaryLiquidGlassLayer / liquid-glass-react

- 日期：2026-06-26
- 错误现象：用户追问“到底有没有引入组件库或者素材库”，实际 `liquid-glass-react` 已安装，但实现把组件作为 `aria-hidden` 背景层塞进原卡片下面，随后 CSS 又把组件自己的 `.glass` 背景强制透明、阴影清空，导致组件真实折射、厚度和光泽几乎不可见。
- 错误方向：把“接入组件库”误当成“在旧卡片底下放一层不可见组件”；用原有半透明卡壳继续承担视觉主体，只让组件当弱背景纹理，最终既没有组件库的真实玻璃效果，也破坏了样例可信度。
- 正确做法：第三方玻璃组件路线必须作为可见外壳承载卡片内容；先选单一卡片做真实外壳样例，确认 `.glass` 没有被透明化、阴影没有被清空、组件不是 `aria-hidden`，再讨论是否扩展到其它主卡。
- 触发条件：DailySummary / Calendar / 其它主界面继续做玻璃材质组件路线、引入视觉组件库、或用户质疑“组件/素材是否真的接入”时。
- 防复犯检查项：源码检查组件是否包住实际标题、正文和按钮；CSS 检查不得出现 `.glass { background: transparent !important; box-shadow: none !important; }`；测试必须断言真实组件样例不是隐藏层；视觉验收必须能指出哪一张卡由组件库作为外壳承载。
- 关联模块：DailySummary / DailySummaryGardenScene / DailySummaryLiquidGlassLayer / liquid-glass-react / glass material experiments

- 日期：2026-06-26
- 错误现象：用户指出修复 `昨夜睡眠` 液态玻璃卡时又给整张卡加了一大块很丑的灰色，导致卡片再次变成不透明灰板，并追问是否有先了解业界玻璃卡片实现方式，还是在随意瞎改。
- 错误方向：把内容可读性和玻璃外壳混在一起处理，用整面中性白 / 灰乳化底补可读性；没有先把成熟玻璃卡片常见的背景模糊、边缘折射、光泽高光、轻 tint、局部内容承托拆开，也没有守住 DailySummary 原有黄白 / 浅绿色温室基调。
- 正确做法：主界面玻璃卡片不得靠整面灰白遮罩实现可读性。若使用 `liquid-glass-react` 等组件，组件负责折射、边缘光和真实玻璃外壳；项目样式只给低透明度暖黄白 / 浅绿 tint 和少量局部信息承托。需要调研或路线比较时，先写清业界实现路径和取舍，再改 CSS。
- 触发条件：继续调整 DailySummary / Calendar 等主界面玻璃卡、引入第三方玻璃组件、或处理“太透明 / 不可读 / 不够玻璃”反馈时。
- 防复犯检查项：视觉检查不能出现整张中性灰板；`.glass` 的整面背景透明度应极低且偏黄白 / 浅绿，不得用高透明灰白填充；内容可读性优先落在标题、数字、标签、局部小承托上；修改前先确认是组件层、外壳 tint、内部承托还是旧卡壳造成问题。
- 关联模块：DailySummary / DailySummaryGardenScene / DailySummaryLiquidGlassLayer / liquid-glass-react / glass material experiments

- 日期：2026-06-26
- 错误现象：继续降低整卡 `liquid-glass-react` 的灰白底后，截图里 `昨夜睡眠` 仍像一块灰绿雾面板；侧边栏展开 / 收起时也曾出现组件生成层与旧卡壳分离。根因不是单个透明度值，而是整张主卡使用组件内部 `backdrop-filter` 后，会把复杂温室背景平均成低饱和灰雾。
- 错误方向：把适合按钮、浮层、小导航的液态玻璃组件直接套到信息密集主卡整面；发现灰雾后继续微调 blur、tint、描边，而不是承认组件路线与当前主卡场景不适配。
- 正确做法：DailySummary 主卡默认回到共享黄白 / 浅绿温室玻璃壳；`liquid-glass-react` 这类组件若后续还要试，只能先放在小面积控件、按钮或浮层上验证，不得作为主卡整面外壳。主卡玻璃质感应基于项目背景、暖色 tint、边界层级、凝露素材和局部可读承托，而不是大面积 `backdrop-filter`。
- 触发条件：继续处理 DailySummary / Calendar 主卡玻璃材质、侧边栏切换层分离、或想重新引入液态玻璃组件路线时。
- 防复犯检查项：主卡 DOM 中不得出现整卡 `daily-summary-liquid-glass-shell` 或 `data-glass-sample`；依赖清单不得为单一失败样例保留 `liquid-glass-react`；视觉 QA 需检查卡片不呈中性灰雾，侧边栏切换后没有多层外壳错位。
- 关联模块：DailySummary / DailySummaryGardenScene / glass material experiments / liquid-glass-react

- 日期：2026-06-26
- 错误现象：DailySummary 主卡玻璃路线连续尝试后，用户明确指出整卡透明、整卡灰白遮罩、整卡组件模糊都没有达到主界面可读玻璃效果；主卡内容区会变得不清楚，或从黄白 / 浅绿温室基调退成一块灰色雾板。
- 错误方向：继续把“大卡玻璃感”理解成整面透明度、整面 `backdrop-filter`、整面组件外壳或多层描边堆叠；把适合小按钮、小标签、浮层的强玻璃效果直接铺到信息密集主卡整面。
- 正确做法：主卡默认材质继续使用当前黄白 / 浅绿温室玻璃壳，保证文字、数字、按钮和列表条目可读；玻璃质感集中增强卡片边缘、角部、顶部高光和轻微折射，不对整张卡大面积模糊；按钮、日期胶囊、小标签、浮层等小控件可以尝试更强的 Liquid Glass 或玻璃组件，因为面积小、风险低。
- 触发条件：DailySummary / Calendar / 其它主界面卡片继续做玻璃材质升级，或用户再次提出“主卡玻璃感不够 / 太透明 / 像灰板 / 内容看不清”时。
- 防复犯检查项：主卡样式先检查底色是否仍偏黄白 / 浅绿，不能出现大块中性灰；检查边缘、角部和顶部高光是否可见，而不是只增加中心透明度；检查强玻璃是否只用在小控件或浮层；检查任务、计划、习惯等三级内容块没有被整体玻璃化。
- 用户使用角度：主界面卡片首先要读得清、点得准、滚动稳定；玻璃感应服务于边界和质感，不应让内容像隔着雾看。
- 产品经理设计角度：DailySummary 主卡采用“实用温室玻璃主壳 + 边缘体积 + 小控件强玻璃”的分层策略，未验证前不得再把整卡 Liquid Glass 作为默认扩散路线。
- 关联模块：DailySummary / Calendar / DailySummaryGardenScene / glass material experiments / main card material hierarchy

- 日期：2026-06-26
- 对话类型：关键偏好 / 关键约束
- 对话摘要：用户认可三条新的主卡玻璃技术方案：主卡默认材质继续用黄白 / 浅绿温室玻璃壳保证可读；只增强卡片边缘、角部、顶部高光和轻微折射，不对整张卡大面积 blur；小控件如按钮、日期胶囊、浮层、小标签可以尝试更强的 Liquid Glass。
- 落地动作：本轮先选 `今日饮食` 与 `今日目标` 两张 DailySummary 卡片做样例实现；`今日饮食` 验证低密度小卡边缘质感和小控件玻璃，`今日目标` 验证高密度长卡外壳体积感，同时继续保留二级玻璃托盘和三级陶土任务 / 习惯条目。
- 后续约束：后续扩展到其它 DailySummary 卡片或 Calendar 主卡时，必须先沿用这三条分层策略；未经用户确认，不再重新引入整卡 `liquid-glass-react` 或其它整面强模糊玻璃组件作为主卡外壳。
- 用户使用角度：两张样例应能看出边缘更厚、顶部更亮、小按钮更像玻璃，但正文、标签、任务行和空状态不能被透明度牺牲。
- 产品经理设计角度：本轮是材质方向验证，不改变数据逻辑、卡片信息结构、四列舞台、背景装饰或跨页面设计系统；如果两卡样例通过，再考虑抽象为可复用主卡材质。
- 关联模块：DailySummary / DailySummaryGardenScene / diet card / goals card / glass material experiments

- 日期：2026-06-26
- 对话类型：关键纠偏 / 视觉细节
- 对话摘要：用户指出两卡样例还缺少鼠标点击反馈 / 涟漪 / 动画，并澄清水汽纹理问题不是素材内部重复，而是不同卡片都使用了同一张水汽素材的相同区域，导致跨卡纹理完全一致。
- 落地动作：DailySummary 六张一级主卡分别设置不同的水汽、流痕、水滴素材取样位置；`今日目标` 的二级玻璃托盘再使用不同于外壳的取样位置；`今日饮食` 与 `今日目标` 样例卡和小控件增加按压、亮边和涟漪反馈，并为减少动态效果模式关闭动画。
- 后续约束：后续再处理水汽纹理重复反馈时，先判断是“素材内部平铺重复”还是“不同卡片取样区域重复”；若是跨卡重复，应优先用不同 `background-position/background-size` 或独立遮罩窗口错开取样，而不是重新生成素材或误删水汽层。主卡点击反馈应保持短促、轻量、不抢点击。
- 用户使用角度：不同卡片应像不同玻璃片，不能像同一块水雾贴图复制过去；点击按钮和小入口时需要有触感，但不能干扰阅读和操作。
- 产品经理设计角度：水汽错位属于主卡材质系统质量要求，可以覆盖同组主卡；点击反馈仍作为两卡样例验证，不自动扩散到所有主界面卡片。
- 关联模块：DailySummary / DailySummaryGardenScene / condensation texture sampling / click feedback

- 日期：2026-06-26
- 对话类型：关键修改 / 扩展约束
- 对话摘要：用户要求把 `今日饮食` 与 `今日目标` 两个试验卡片的样式应用到每日总结其它主卡片中，表示两卡样例方向已经可以推广到 `昨夜睡眠 / 今日专注 / 今日记录 / 明日计划`。
- 落地动作：将两卡样例的黄白 / 浅绿温室玻璃一级外壳、边缘和角部高光、顶部亮边、差异化水汽取样、标题按钮与关键小入口按压 / 涟漪反馈推广到六张 DailySummary 主卡；`goals` 仍保持略强，`sleep/diet` 略轻，其它主卡居中。
- 后续约束：推广范围只限 DailySummary 六张一级主卡外壳和小控件，不得把 `focus` 记录、`goals` 任务 / 习惯、`tomorrow` 计划等具体内容条目整体玻璃化；不恢复整卡 Liquid Glass、不扩散到其它主界面，除非另写计划并逐页验证。
- 用户使用角度：六张主卡应读成统一的温室玻璃系统，但内容仍要清晰、按钮可点、滚动正常，不能因为推广材质让信息区变灰、变雾或变透明。
- 产品经理设计角度：这是“两卡样例通过后推广到同页同级主卡”的收敛动作，不是开启新的跨页面设计系统重构；后续若推广到 Calendar / WeekView，需要重新确认页面密度、背景和条目层级。
- 关联模块：DailySummary / DailySummaryGardenScene / primary cards / glass material hierarchy / click feedback

- 日期：2026-08-15
- 对话类型：关键纠偏 / 材质透明度约束 / 同页扩展试点
- 对话摘要：用户指出健康记录界面的水雾和其它材质贴图过于显眼，已经影响卡片正文阅读，并要求先在每日总结做同页卡片材质扩展试点。
- 落地动作：健康记录生成玻璃、纸张纤维和卡片水雾从内容背景栈拆为独立低透明度层；每日总结六张一级卡片新增共享生成玻璃贴图层，透明度固定为轻量试点值；内容行、编辑器、按钮和表单不接入生成贴图。
- 后续约束：健康页优先保证正文、数字、图表和控件可读，不能通过直接背景栈叠加高对比 PNG；每日总结材质试点只属于一级卡片外壳，不能扩散到任务 / 习惯 / 计划条目或其它页面；如需调高强度，必须重新做宽屏、窄屏和密集内容视觉 QA。
- 防复犯检查项：健康页检查生成贴图是否位于 `::before` 独立层、玻璃 / 纸张 / 水雾透明度变量是否保持低值；每日总结检查六个 `daily-summary-card-material` 节点、`data-generated-ui-assets="daily-summary-material-pilot"` 标记和内容行无生成贴图背景；视觉 QA 同时确认无文字遮挡、滚动宽度变化和中文乱码。
- 关联模块：HealthRecord / HealthRecordScene / DailySummary / DailySummaryGardenScene / generated UI textures / visual QA

- 日期：2026-05-13
- 错误现象：DailySummary 的 `goals/tomorrow` 卡内滚动在滚动中宽度正常，但停止滚动约一秒后，滚动条占位宽度重新出现并挤压二三级卡片。
- 错误方向：把卡内滚动容器的实际 `width/padding` 绑定到 transient scrollbar 的 `.is-scrolling` 状态和 `--lm-scrollbar-size` 变量，导致滚动状态消失时发生二次布局重排。
- 正确做法：卡内滚动容器的几何宽度必须恒定；若该拟真卡不展示原生滚动条，应把原生 scrollbar 尺寸固定为 `0`，只保留滚动行为，不再用动态宽度补偿。
- 触发条件：调整 DailySummary 内滚动容器、transient scrollbar 局部补偿、卡内 full-bleed 内容区时。
- 防复犯检查项：滚动中、刚停滚、停止 1 秒后分别核对二三级卡片宽度和中心线是否一致；禁止用 `.is-scrolling` 切换 `width`、`padding-right` 或 `margin-right`。
- 关联模块：DailySummary / DailySummaryGardenScene / transient scrollbar

- 日期：2026-05-13
- 错误现象：`今日目标` 外层横梁在截图中仍然读成两条横线，像旧分割线残留没有清掉。
- 错误方向：继续只排查旧 divider 选择器，忽略了横梁自身使用上下描边感很强的多层渐变，且由 `body::before` 反向伸到标题区，容易和 header/body 边界叠加。
- 正确做法：外层标题/内容分界只保留一个绘制源；横梁应由 `header::after` 在标题栏底部画成一根实心木梁，`body--scroll::before` 与 `body::before` 在 `goals` 上都必须关闭。
- 触发条件：调整 `goals` 窗框横梁、标题栏分界、木纹材质或 header/body 结构时。
- 防复犯检查项：截图中外层标题区下方只能看到一根木梁；若出现上下两条细线，先检查横梁自身是否被做成“双边描线”，再检查旧壳层伪元素是否仍在绘制。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card

- 日期：2026-05-13
- 错误现象：DailySummary 四张主卡统一窗户样式后，`今日记录` 底部仍比其它三张卡多出一截。
- 错误方向：只统一卡片内部壳层，遗漏舞台 slot 层对 `journal` 保留的旧专用高度，导致同一排主卡底边不齐。
- 正确做法：统一四张主卡外壳时，同步清理 `.daily-summary-garden__slot--journal` 这类旧高度特例；同排窗户必须共用同一个 slot 高度规则。
- 触发条件：取消 `journal` 原稿外框素材、把 `journal` 迁回通用 `DailySummaryGardenPanel`、统一四主卡窗框样式时。
- 防复犯检查项：检查基础态和各个宽高媒体查询里是否还存在单独的 `slot--journal` 高度；四主卡底边必须在同一基线。
- 关联模块：DailySummary / DailySummaryGardenScene / journal panel

- 日期：2026-05-13
- 错误现象：DailySummary 替换为新的整张花园背景后，画面只显示局部区域，像被横向或纵向截掉一半。
- 错误方向：沿用旧底部石墙/草地条的 CSS，把 16:9 全场景图继续放在 `stage-wall` 的矮高度裁切窗口中，并让低高度媒体查询继续覆盖背景高度。
- 正确做法：区分“底部装饰条”和“全场景背景图”；当运行时资产已经是整张场景时，背景层必须覆盖完整 stage，可用 `cover + center bottom` 保证横向铺满，不能再设置底座条高度。
- 触发条件：替换 DailySummary 背景图、调整 `garden-ground.png`、重构 stage 背景层或低高度媒体查询时。
- 防复犯检查项：检查 `stage-wall` 是否仍存在 `height: clamp(...)`、`bottom` 矮条锚定或媒体查询高度覆盖；全屏和非全屏都确认背景不再只显示图片下半截。
- 关联模块：DailySummary / DailySummaryGardenScene / runtime assets

- 日期：2026-05-13
- 错误现象：DailySummary 新背景在四卡舞台区域内显示正常，但到达顶部 Hero 下边缘后又被裁切，无法作为整页连续背景。
- 错误方向：虽然把 `stage-wall` 改成了完整覆盖，但仍然把背景层挂在 Hero 下方的 `.stage` 容器里，父容器边界天然会截断图片上半段。
- 正确做法：全场景背景必须挂在 DailySummary 根容器下作为页面级背景层；四卡 stage 只负责卡片布局，不再绘制或裁切整张背景图。
- 触发条件：替换整页背景、调整 Hero/stage 网格、移动背景 DOM 层级时。
- 防复犯检查项：检查背景 DOM 是否在 `.daily-summary-garden` 根层而不是 `.daily-summary-garden__stage` 内；搜索确认不再存在 `stage-wall` / `stage-foreground` 旧背景层。
- 关联模块：DailySummary / DailySummaryGardenScene / background layering

- 日期：2026-05-13
- 错误现象：DailySummary 四张主卡统一窗户样式后，`明日计划` 仍缺少标题栏与内容区之间的木质横梁。
- 错误方向：只确认前面的通用窗框规则已包含 `tomorrow`，但遗漏后面残留的 `tomorrow` 旧玻璃卡专用样式会继续覆盖 `header::after`。
- 正确做法：统一主卡窗框时必须清理同一 slot 的后置专用覆盖；横梁只能由通用木窗框规则绘制，不能再被旧玻璃高光线替换。
- 触发条件：统一四主卡窗户样式、调整 `tomorrow` header/body、清理旧玻璃卡样式时。
- 防复犯检查项：搜索 `garden-panel--tomorrow` 是否还有后置 `header::after`、`body::before` 或深色态专用覆盖；确认明日计划与其它主卡一样只有一根木横梁。
- 关联模块：DailySummary / DailySummaryGardenScene / tomorrow card

- 日期：2026-05-13
- 错误现象：`明日计划` 外层已改成窗户样式，但内部计划条目仍是偏玻璃/白底卡片，没有改成陶土三级卡片。
- 错误方向：只统一外层主卡窗框，遗漏“二级玻璃、三级陶土”的材质层级规则同样适用于明日计划列表条目。
- 正确做法：具体计划、具体任务、具体习惯等三级内容项统一使用陶土卡片语言；二级 section/列表承载层才使用玻璃。
- 触发条件：调整 `tomorrow` 列表、统一主卡样式、或修改 `goals` 三级条目材质时。
- 防复犯检查项：检查 `.daily-summary-tomorrow-card__item` 是否与 `goals` 三级条目共享陶土边框、暖色底、左侧压模色带；不得退回透明玻璃小卡。
- 关联模块：DailySummary / DailySummaryGardenScene / tomorrow card / material hierarchy

- 日期：2026-05-13
- 错误现象：DailySummary 木框爬藤素材被旋转倾斜，且 `树叶 (2)(1).png` 这类从地面向上生长的素材被放到了窗框上沿/侧边。
- 错误方向：把素材当作可任意旋转的装饰贴图处理，没有尊重原始素材自身的生长方向和语义。
- 正确做法：叶片/爬藤素材默认保持原图竖直姿态，不使用 `rotate()` / `skew()`；只允许必要的左右镜像和等比缩放；从下往上长的素材必须锚到木框底部。
- 触发条件：新增或调整 DailySummary 木框植物装饰、替换 Figma 植物素材、做响应式缩放时。
- 防复犯检查项：搜索爬藤相关样式中是否存在 `rotate(` 或 `skew(`；检查从地面向上生长的藤叶是否位于底部边缘，而不是顶部或侧边悬挂。
- 关联模块：DailySummary / DailySummaryGardenScene / woodleaf assets

- 日期：2026-05-13
- 错误现象：DailySummary 爬藤伪元素设置了 `top: 0`，但截图中可见叶片仍没有和木框顶端对齐。
- 错误方向：把 PNG 盒子的顶端当成可见素材顶端，忽略透明素材自身顶部存在透明留白，导致真实叶片起点下沉。
- 正确做法：对透明 PNG 先检查 alpha bbox；定位时按可见内容边界补偿透明留白，而不是只看元素盒子的 `top/right/left`。
- 触发条件：使用透明 PNG 做窗框贴边装饰、放大素材、调整伪元素锚点时。
- 防复犯检查项：用 alpha bbox 或截图确认“可见叶片顶端”贴齐木框顶端；不要仅凭 CSS `top: 0` 判断已经对齐。
- 关联模块：DailySummary / DailySummaryGardenScene / woodleaf assets

- 日期：2026-05-15
- 错误现象：DailySummary 爬藤素材四周透明边距过大，导致后续即使调整伪元素位置，也难以稳定对齐窗框边缘。
- 错误方向：直接使用 Figma 导出的透明 PNG 原尺寸参与定位，把素材空白区留给 CSS 反复补偿。
- 正确做法：运行时植物素材入库前先按 alpha bbox 裁切透明边距，再用 `background-position: center top/bottom` 做真实可见边界对齐；`.figma` 原稿不参与运行时引用。
- 触发条件：从 Figma 导入透明 PNG 装饰素材、调整窗框贴边植物、做响应式缩放时。
- 防复犯检查项：检查运行时 PNG 的 alpha bbox 是否从 `(0,0)` 开始且贴近图片宽高；顶部藤蔓用 `top: 0 + center top`，底部向上生长素材用 `bottom: 0 + center bottom`。
- 关联模块：DailySummary / DailySummaryGardenScene / woodleaf assets / runtime assets

- 日期：2026-05-19
- 错误现象：DailySummary 树叶和藤蔓贴图为了避开内容区被过度外移、缩小并降低透明度，导致多数贴图几乎不可见，明日计划右侧藤蔓只剩很弱的一小段。
- 错误方向：把“不要压内容、不要像边框”误处理成“尽量推到卡外并变淡”，没有同步检查贴图可见面积和设计稿中的植物存在感。
- 正确做法：装饰贴图应有明确可见面积，通常至少一半贴近卡片外沿可见；可通过适度缩短、轻微透明度和避开按钮来减弱边框感，但不能把素材推出可视区或削成不可辨认的小段。
- 触发条件：调整 DailySummary 外置藤蔓、树叶、花丛、围栏等装饰贴图位置、尺寸或透明度时。
- 防复犯检查项：截图检查每个装饰是否“肉眼可见且不压内容”；同时对照设计稿判断它是装饰物而不是内容边框；宽屏和 1180x860 下都要检查可见面积。
- 关联模块：DailySummary / DailySummaryGardenScene / botanical overlays / visual QA

- 日期：2026-05-20
- 错误现象：DailySummary 新版设计稿的藤蔓/叶片被挂到一级卡片 `::before/::after` 后，出现位置怪异、比例压缩、旧藤蔓残留，以及 `明日计划` 右上藤和底部花篱偏离设计稿的问题；`明日计划` 右上藤还曾被 180 度倒转，导致弯曲藤梢跑到底部；`今日记录` 右下还缺少一张设计稿中的完整贴图。
- 错误方向：把植物装饰当作卡片伪元素和多重 `background` 处理，混淆了一级卡壳和独立装饰层；同时没有按 Figma 节点分组计算 `frame33` 里的 flex 偏移，也没有区分“裁切背景块”和“完整 PNG 图片”两类素材。
- 正确做法：植物装饰应由卡槽级独立 DOM 绘制，一级卡片伪元素必须关闭；完整贴图用 `<img>` 保持原始比例，裁切型藤蔓用固定 `aspect-ratio + background-position/background-size`，底部素材优先用 `bottom` 锚定；缺失运行时素材需从 `.figma/image` 复制到 `src/assets/daily-summary-garden/` 后再引用。
- 触发条件：对照 `.figma/14_122` 调整 DailySummary 植物装饰、补素材、修改一级卡片外壳或响应式卡槽尺寸时。
- 防复犯检查项：搜索 `daily-summary-garden-panel--focus/journal/goals/tomorrow::before/after` 是否仍在绘制植物；检查 `renderSlotDecor()` 是否按卡槽生成真实装饰节点；对照 `.figma/image/screenshot_14_122.png` 核验 `focus/journal/goals/tomorrow` 的植物位置；`明日计划` 右上藤必须保持弯曲藤梢在上方，并在贴右边缘时只做左右镜像，不做 180 度倒转；至少截图检查 1920x1080 和 1180x860 下贴图可见、等比、未压内容。
- 关联模块：DailySummary / DailySummaryGardenScene / botanical overlays / Figma 14_122 assets

- 日期：2026-05-15
- 错误现象：DailySummary `今日记录` 输入区的二级编辑卡片在窗框内不居中。
- 错误方向：让 `journal` 继承列表滚动卡使用的非对称 body padding（左侧补偿、右侧为 0），把编辑型卡片也当成滚动列表卡处理。
- 正确做法：`journal` 编辑区 body 使用左右对称 padding，编辑器壳层设置 `width: 100%` 和 `box-sizing: border-box`，不复用 `goals/tomorrow` 的滚动补偿。
- 触发条件：调整四主卡通用 body、卡内滚动补偿、journal 编辑器壳层居中时。
- 防复犯检查项：截图对比编辑器二级卡片左右边距是否一致；搜索 `garden-panel--journal` 是否被后续媒体查询重新改回非对称 padding。
- 关联模块：DailySummary / DailySummaryGardenScene / journal editor

- 日期：2026-05-15
- 错误现象：DailySummary `今日专注` 添加记录后，记录列表仍读成空状态/浅色卡片，花盆摘要视觉残留，且绿色文字在浅色背景上不够清晰。
- 错误方向：只处理空状态展示，没有把“有记录状态”的列表位置、条目材质和文字对比单独收口；把专注记录当二级玻璃容器而不是具体记录条目。
- 正确做法：花盆和总时长摘要只在空状态渲染；专注记录条目作为三级具体记录，复用陶土材质；绿色数字、标题、时长使用更深的主题绿色与明确文字阴影；如后续重新引入暗色外观，需要另行指定浅绿色。
- 触发条件：调整 `今日专注` 空状态、有记录列表、主题绿色文字或卡片材质层级时。
- 防复犯检查项：分别检查无记录和有记录两态；有记录时不得出现花盆摘要，第一条记录应从内容区顶部进入，记录条目材质需与任务/计划三级卡片一致，绿色文字需在浅/深两态都可读。
- 关联模块：DailySummary / DailySummaryGardenScene / focus card

- 日期：2026-05-13
- 错误现象：DailySummary 四张主卡统一窗户样式后，`今日记录` 编辑器工具栏在正常全屏宽度下换行。
- 错误方向：只调整外层窗框和卡宽，遗漏 BlockEditor 工具栏按钮默认宽度与 gap 对窄窗格的影响。
- 正确做法：在 DailySummary 的 journal 局部压缩 toolbar 按钮盒、gap 和 padding；不要全局缩小 BlockEditor，避免影响其它页面编辑体验。
- 触发条件：缩窄 `journal` 卡、统一四主卡窗框、调整编辑器工具栏显示密度时。
- 防复犯检查项：正常全屏下检查 `今日记录` 工具栏保持单行；若空间不足，优先局部压缩按钮尺寸，不要隐藏格式功能。
- 关联模块：DailySummary / Journal editor / BlockEditor

- 日期：2026-05-24
- 错误现象：执行 AI 对话助手相关改动后，DailySummary 一级业务卡又回到旧版木框 + 玻璃窗框状态，睡眠/饮食从新版六卡四列正式卡位退化成独立 summary row，`.figma/14_122` 浅色双边卡壳未生效。
- 错误方向：把 AI 入口和 DailySummary 视觉结构改动混在同一批处理，误把旧版 `DailySummaryGardenScene` 的 `primaryKeys/summaryRow` 舞台、木纹 `goals-wood-texture` 外框和旧装饰节点覆盖到已收口的新设计稿实现上。
- 正确做法：AI 功能只允许补入口上下文、sourceState、suggestedInput 等业务连接；DailySummary 视觉结构必须继续保留 `columns + stage-board + Figma 14_122 primary shell`，一级卡统一浅色半透明双层细边框，二级玻璃和三级陶土内部层级按既有规则保留。
- 触发条件：在 AI 助手、页面入口、上下文注入、每日总结跳转按钮等任务中顺手改动 `DailySummary.tsx`、`DailySummaryGardenScene.tsx/css` 时（旧温室布局补位工具文件已于 2026-11-28 删除）。
- 防复犯检查项：提交前搜索 `summaryRow`、`primaryKeys`、`daily-summary-garden__primary-stage`、一级卡 `goals-wood-texture` 外框是否重新出现；确认仍存在 `Figma 14_122 primary shell`、`daily-summary-garden__stage-board`、`sleepCardNode/dietCardNode` 正式卡位；AI 入口只应产生 `suggestedInput/contextSummary/sourceState` 级别差异。
- 关联模块：DailySummary / DailySummaryGardenScene / AIAssistant entry integration / Figma 14_122

- 日期：2026-05-25
- 错误现象：按 `.figma/24_295`、`.figma/35_183`、`.figma/35_508` 重构时，把周历面板和笔记/日记页面做成通用温室 shell，省略了 Figma 中的花盆、藤蔓、台历、木牌、玻璃瓶、水壶、篱笆等贴图；Calendar/Notes/JournalLibrary 内容区仍保留普通页面外边距和白边；每日总结导出长图也存在未完整迁移 35_508 poster 资产、长内容背景策略不明确的风险。
- 错误方向：把用户要求的 `1:1 完全还原 / 不砍贴图素材` 降级为“浅色双边框 + 通用背景 + 业务组件可用”；只复用了 DailySummary 的风格 token，没有复用其 `runtime assets + 独立装饰 DOM + full-bleed 场景 + 截图对比` 的正确流程。
- 正确做法：先统计 Figma 中所有 `../image/*` 引用并迁移到 `src/assets/...`；页面按 Figma 结构逐层还原；温室场景页在 App 内容区清零 margin/padding，背景像 `DailySummaryGardenScene` 一样铺满真实窗口内容区；导出图宽度固定 1600、高度随内容拉伸，背景拆成可延展层，避免整图重复或拉长后空白；完成前必须截图对比 Figma reference。
- 触发条件：实现 Figma 高拟真页面、温室拟真页面、导出长图、设计师重构前的视觉原型，或任何用户明确说 `1:1`、`完全还原`、`不砍素材` 的任务。
- 防复犯检查项：执行前跑资产清单统计；检查 runtime assets 是否覆盖 100%；搜索页面是否仍只有通用 `greenhouse-card` 而无 Figma 专属资产；检查 `App.tsx` scenic page 是否清零普通内容页边距；Playwright 截图对比 `screenshot_24_295.png`、`screenshot_35_183.png`、`screenshot_35_508.png`；导出图用超长内容检查无固定高度、无重复完整背景、无突然空白、footer 在最终内容后。
- 关联模块：App Shell / Calendar / WeekView / Notes / JournalLibrary / DailySummaryExport / Statistics export / Figma assets

- 日期：2026-05-26
- 错误现象：周历面板虽然补了日期台历素材，但台历、桌面、花盆和星期文字仍按各自的 CSS left/bottom 微调，导致周一到周日各列在不同视口下继续漂移；部分桌面素材偏小、偏低或消失，台历看起来悬浮而不是放在桌面贴图上。
- 错误方向：把 Figma weekday header 拆成多个自由定位元素逐项调参，没有保留 `.figma/24_295` 中每个 206x94 weekday cell 的局部坐标关系。
- 正确做法：周历星期头必须先建立稳定的 Figma 局部坐标容器，再在该容器内按设计稿坐标摆放桌面/置物架、台历牌、星期文字和日期数字；响应式缩放应作用于同一组局部元素，而不是单独缩放每张图。
- 触发条件：调整 Calendar WeekView 星期头、台历贴图、桌面贴图、周导航工具栏或 `.figma/24_295` 相关响应式布局时。
- 防复犯检查项：检查每个 weekday cell 是否存在统一局部 frame；台历是否落在桌面或置物架素材上；周四绿色台历是否使用绿色素材并保持两位日期；周五/周六/周日桌面/置物架是否可见且等比；工具栏周切换图标不得误用 titlebar 图标；截图覆盖 1920x1080 与 1180x860。
- 关联模块：Calendar / WeekView / Figma 24_295 weekday header assets

- 日期：2026-05-26
- 错误现象：为修复周历台历贴图大小和非 16:9 视口问题时，使用 `calc((100cqw - 10px) / 206)` 写入 transform scale 变量，导致 Chromium 将整个 `transform` 计算为 `none`；206x94 局部 frame 从每列中线开始绘制，随后被父列裁掉右半边。改成 `overflow: visible` 后又产生跨列重叠。
- 错误方向：没有先用浏览器读取 computed style 和 bounding box，就在 `overflow hidden/visible` 与 scale clamp 之间反复猜测。
- 正确做法：Figma 局部 frame 必须保持固定坐标并显式居中；缩放变量使用稳定数值或 container query 档位，不使用当前 Chromium 不稳定的 cqw 除法表达式；父列保持裁切边界，缩放上限必须保证 frame 不跨列。
- 触发条件：调整 WeekView weekday header 的 transform、container query、overflow、缩放或响应式素材尺寸时。
- 防复犯检查项：用 Playwright/浏览器检查 `.week-view-day-header__figma-frame` 的 computed `transform` 不得为 `none`；检查 frame bounding box 位于父列内；截图覆盖非 16:9 和非全屏视口，不得出现半截裁切或跨列重叠。
- 关联模块：Calendar / WeekView / greenhouse.css / Figma 24_295 weekday header assets

- 日期：2026-05-27
- 错误现象：周历台历的绿色“今日”样式被硬编码到周四，真实今天落在其它星期时绿色台历不会移动；周四特殊台历还沿用更大、更靠上的定位，导致它离开桌面/置物架；台历 PNG 通过负 `background-position` 从大透明图中抠取，缩放后线条出现锯齿和马赛克感。
- 错误方向：把 Figma 参考截图里的“今日状态变体”误当成“周四固定布局变体”，并用 CSS sprite 抠图承载关键拟真素材。
- 正确做法：星期桌面/置物架布局只由 weekday frame 决定；今日状态必须由真实日期 `dayjs()` 动态计算，只切换绿色台历素材、文字状态和 `aria-current`；关键台历素材使用透明边界裁剪后的 runtime 派生 PNG `<img>` 渲染，避免负 background crop 与百分比缩放。
- 触发条件：调整 WeekView 日期台历、今日高亮、weekday header Figma 素材、或新增状态变体时。
- 防复犯检查项：测试冻结系统日期到非周四，确认只有真实今天使用绿色台历；测试今天不在当前周时无绿色台历；检查周四/周日层板仍属于布局而不是今日状态；截图确认台历落在桌面/置物架且边缘清晰。
- 关联模块：Calendar / WeekView / Figma 24_295 weekday header assets / figma-greenhouse derived assets

- 日期：2026-05-27
- 错误现象：周历顶部继续把多个星期复用同一套台历定位，忽略周一、周四、周日桌面/层板高度不同；修复过程中还遗漏周切换箭头方向、“今天”按钮不应带箭头、主卡底边需与 DailySummary 石墙上沿响应式对齐等验收点。
- 错误方向：只按单个视觉症状微调 `top/left`，没有把七天 weekday layout 建模成稳定的独立锚点，也没有把历史上出现过的裁半截、跨列重叠、computed transform 失效和底部错位列成同一轮 QA 清单。
- 正确做法：每个 weekday cell 保持固定 206x94 局部坐标框；七天分别输出稳定 day key 与独立 badge class；台历位置、台历图片偏移和数字偏移用 CSS 变量承载；父列保持裁切边界，缩放继续使用稳定 container query 档位；工具栏箭头方向和 Calendar/DailySummary 底部对齐必须进入自动测试与截图验收。
- 触发条件：调整 WeekView 星期头、日期台历、周切换工具栏、Calendar 温室主卡底部留白或 DailySummary 对齐参数时。
- 防复犯检查项：检查 7 个 `calendar-figma-date-badge` 是否有独立 weekday class；周一/周四/周日不得复用中心定位；`.week-view-day-header__figma-frame` computed `transform` 不得为 `none`；截图覆盖 1920x1080、2048x1216、1180x860，确认台历不悬空、不裁切、不跨列重叠，周切换箭头方向正确，“今天”按钮无箭头，主卡底边贴近 DailySummary 石墙上沿。
- 关联模块：Calendar / WeekView / greenhouse.css / Calendar toolbar / visual QA

- 日期：2026-05-27
- 错误现象：周历“今天”按钮 hover 时横向抖动；周四/周日短桌面与台历之间仍有空隙，且短桌面贴图与其它星期相比更实、更糊；全天事项仍是静态文字挂牌，没有折叠/展开状态；时间网格线在部分屏幕上几乎不可见。
- 错误方向：继续把周四/周日桌面作为 CSS background sprite 局部抠图，并依赖 AntD 默认按钮 hover 尺寸；把全天事项左侧当成普通文字标签而不是可控状态入口；网格线沿用全局浅边框变量，未按周历工作区可读性单独建模。
- 正确做法：周四/周日桌面/花盆贴图使用 runtime 派生 PNG `<img>`，透明度、采样方式和其它 weekday 桌面一致，并允许按 weekday 单独纵向拉伸来贴合台历；今天按钮固定宽度、padding、border 和 hover/focus 尺寸；全天事项折叠按钮必须随状态换行定位：展开时位于全天事项行并显示完整挂牌，折叠时隐藏挂牌且唯一展开按钮上移到星期/日期 header 左侧 corner 区域；周历网格线使用 WeekView 专用柔和线色和单独分区线，避免把上下区域刷成同一层硬线框。
- 触发条件：调整 Calendar toolbar、WeekView 全天行、weekday header shelf/desk 贴图、或时间网格线样式时。
- 防复犯检查项：hover 今天按钮前后读取 bounding box，不得横向位移；检查 `calendar-figma-date-shelf` 必须是 `<img>` 且来自 `derived/desk-shelf-short.png`；检查周四/周日 weekday 专属 CSS 变量没有被通用 `.week-view-shell .week-view-date-badge` 覆盖；任一状态只能存在一个 `week-view-all-day-toggle`；展开态按钮最近父级为 `.week-view-all-day-label`，折叠态按钮最近父级为 `.week-view-corner`；折叠全天行后 `calendar-figma-all-day-sign` 不存在；截图检查 1920x1080、2048x1216、1180x860 下周四/周日台历不悬空、短桌面不锯齿、网格横竖线清晰但不生硬。
- 关联模块：Calendar / WeekView / AllDayRow / TimeGrid / greenhouse.css / figma-greenhouse derived assets

- 日期：2026-05-27
- 错误现象：周历全天事项折叠按钮位置被误解为始终留在全天挂牌列；折叠后 header 按钮和全天行按钮同时存在，导致按钮重复并让位置看起来漂移。
- 错误方向：只隐藏全天事项挂牌贴图，却继续在折叠态渲染全天行内按钮；或把展开态和折叠态共用同一个 CSS 负位移锚点。
- 正确做法：展开状态下，按钮位于全天事项那一行并与全天挂牌区域绑定；折叠状态下，全天行不再渲染按钮，唯一展开按钮上移到日期星期 header 左侧 corner 区域。
- 触发条件：调整 WeekView 全天事项行、折叠交互、header/corner 布局或挂牌贴图时。
- 防复犯检查项：测试断言任一状态只有一个 `week-view-all-day-toggle`；展开态按钮在 `.week-view-all-day-label` 内；折叠态按钮在 `.week-view-corner` 内；折叠态 `calendar-figma-all-day-sign` 不存在。
- 关联模块：Calendar / WeekView / AllDayRow / greenhouse.css

- 日期：2026-05-27
- 错误现象：周历全天事项展开态按钮下边缘被行容器裁切；折叠态仍保留一条有高度的全天事项空行，缺少展开/收起过渡。
- 错误方向：用 `34px` 高度保留折叠行占位，且展开行高度不足以容纳挂牌下方按钮；只切换 DOM 显隐，没有为行高和透明度建立过渡。
- 正确做法：折叠态全天事项行 `min-height/max-height` 均归零并隐藏溢出，按钮只在 header corner 中存在；展开态全天事项行高度必须足够容纳挂牌与按钮，按钮不得贴下边缘；折叠/展开使用 `max-height/min-height/opacity` 过渡。
- 触发条件：调整 WeekView 全天事项行高度、折叠动画、挂牌贴图、按钮位置或上下区域压缩时。
- 防复犯检查项：自动测试检查展开态 `min-height` 足够、折叠态 `min-height/max-height: 0` 且 `overflow: hidden`；浏览器截图检查按钮完整可见、收起后全天事项行不再占位；交互观察应有平滑过渡。
- 关联模块：Calendar / WeekView / AllDayRow / greenhouse.css

- 日期：2026-05-27
- 错误现象：Notes 左侧文件树卡片底部藤蔓和水壶虽然使用了 `.figma/35_183` 运行时贴图，但装饰组仍被 `.notes-shell/.notes-sidebar` 的 `overflow: hidden` 裁切；水壶与右侧藤蔓按侧栏卡片内框重新锚定，偏离设计稿中 `frame17 left:-32 width:428 top:433 height:286` 的局部坐标关系。
- 错误方向：只把三张素材放进侧栏卡片内部，沿用普通业务面板的裁切边界；把 Figma 外溢装饰当成卡片内部背景处理。
- 正确做法：Notes/JournalLibrary 这类高拟真侧栏装饰要保留独立装饰 DOM 和 Figma 局部坐标容器；允许装饰层从卡片边界外溢，但树内容、菜单和交互层继续保持在内容安全区内。
- 触发条件：调整 Notes/JournalLibrary 侧栏底部藤蔓、水壶、文件树卡片高度、页面 padding、`.notes-shell`/`.notes-sidebar` overflow 或 `.figma/35_183` 相关贴图时。
- 防复犯检查项：检查 `.notes-figma-sidebar__bottom-decor` 是否按 Figma 组宽从左侧外溢；`.notes-shell` 与 `.notes-sidebar.notes-figma-sidebar` 不得裁切底部藤蔓；水壶右边界需贴近侧栏内框；截图覆盖 1920x1080 与 1180x860。
- 关联模块：Notes / JournalLibrary / Figma 35_183 sidebar assets / notes.css

- 日期：2026-05-27
- 错误现象：按 `.figma/37_210` 重构专注时钟时，容易把底部小贴士横条、伪造植物等级/经验、整页用户背景、普通 AntD 卡片壳或普通内容页 padding 一并带回，导致温室执行台偏离真实设计和业务语义。
- 错误方向：把 FocusTimer 当作普通计时页换皮，忽略 Figma 资产清单、App scenic/full-bleed 容器、石墙贴边、卡内 transient scrollbar、以及“设计稿无真实逻辑板块要重新语义化”的要求。
- 正确做法：FocusTimer 普通页纳入 scenic content，内容区 margin/padding 清零；运行时只引用 `src/assets/figma-greenhouse/focus/*` 与 manifest；底部小贴士横条不复制不使用；左右主卡底边在 1920x1080、2048x1216、1180x860 下贴近背景石墙上沿；植物区命名为 `成长预览`，不展示 `Lv.2`、经验值等假状态；成就从有效 `focusLogs` 累计 10/50/100 派生。
- 触发条件：调整 FocusTimer 温室背景、主卡布局、成长/成就区域、最近专注、用户背景作用域、全屏态或 `.figma/37_210` 资产时。
- 防复犯检查项：搜索运行时代码不得引用 `.figma/`；确认 `mpnkv0zu-c4ua86m.png` 未进入 focus runtime assets；`figmaAssetManifest.test.ts` 中 focus used+excluded 数量等于 45 且 used assets 有语义分组；截图覆盖 1920x1080、2048x1216、1180x860，核对小贴士横条无残留、两主卡贴近石墙、植物/水壶/玻璃罩/记录/成就贴图未被 overflow 裁切；搜索界面不得出现 `Lv.2` 或 `经验值`。
- 关联模块：FocusTimer / App scenic layout / Figma 37_210 assets / focusTimerGarden.css

- 日期：2026-05-27
- 错误现象：FocusTimer 温室重构首版截图与 `.figma/37_210` 严重不符：三枚控制按钮重复且位置错误，`mpnkv0zl-6fh60of.png` 被误当成玻璃罩/装饰而不是控制底座，计时圆环变成巨大绿色弧线，贴图、文字边距和左右主卡结构混乱。
- 错误方向：在没有逐层复刻 Figma JSX/SCSS 的情况下，沿用旧 AntD 计时 DOM 叠加温室素材；把自动测试、lint、build 通过误当成视觉还原完成；视觉 QA 只产出截图，没有把截图差异作为阻断条件。
- 正确做法：后续重做 FocusTimer 时，先从干净原版重新搭普通页 DOM/CSS；每个 Figma 素材必须先确认语义和局部坐标，再接入运行时；右侧主卡应按 Figma 的计时圆环、控制底座、选择/植物/成就面板三块关系重建，不能在失败的 `focusTimerGarden.css` 上继续补丁。
- 触发条件：重新实施 `.figma/37_210`、调整 FocusTimer 普通页布局、使用 `mpnkv0zl-6fh60of.png` / `mpnkv0zl-z71efwx.svg` / `mpnkv0zu-ey0ex9e.png` 等关键素材时。
- 防复犯检查项：实现前截图对照 Figma；实现中分阶段截图右侧主卡、左卡、石墙贴边；视觉差异未收敛不得声称完成；交付说明必须区分“工程验证通过”和“视觉还原通过”。
- 关联模块：FocusTimer / Figma 37_210 assets / visual QA / focusTimerGarden.css

- 日期：2026-05-27
- 完成记录：FocusTimer 已从干净基线重做，普通专注执行台与全屏沉浸窗已完成；当前回归入口见 `FocusTimerPaperScene.test.tsx` 与 `scripts/visual-qa/focus-timer-paper-parity.mjs`。
- 证据入口：当前使用 `scripts/visual-qa/focus-timer-paper-parity.mjs`，输出到 `artifacts/visual-qa/focus-timer-paper/`；旧温室截图已随素材删除。
- 后续约束：`mpnkv0zl-6fh60of.png` 已因后续真实按钮修正移入 excluded，不得再作为透明热区控制底座恢复；`mpnkv0zl-z71efwx.svg` 继续只作为计时环语义资产；`mpnkv0zu-c4ua86m.png` 永不恢复；小视口需继续验证 1180x860 不裁切右侧成长/成就面板。
- 防复犯检查项：运行 Focus hook/scene tests、App scenic tests、asset manifest tests 和 `node scripts/visual-qa/focus-timer-paper-parity.mjs --base-url http://127.0.0.1:5180`（旧 figma-greenhouse-parity.mjs 已删除）；确认 metadata 中 Focus `mainCardBottomDelta <= 4`、`hasTipText=false`、`hasFakePlantState=false`、`hasSharedControls=true`、`hasLegacyControlDock=false`、`controlsBelowRing=true`。
- 关联模块：FocusTimer / App scenic layout / visual QA / focus figma assets

- 日期：2026-05-28
- 错误现象：FocusTimer 温室重做后的首轮验收仍出现两个主卡整体偏下、右侧专注窗口没有圆角、右侧选择/成长/成就面板没有嵌入专注窗口而是顶到页面底部、默认未计时时进度条像已走过、全屏按钮使用 `音/景/显/退/下一首/结束` 文字缩写、模式下拉点击体验无效、设置面板不贴近触发按钮且打开后不会自然消失。
- 错误方向：把“关键元素存在、资产文件名正确、左右底边相等、小贴士已去除”误当成设计结构成立；visual QA 没有阻断 Figma 坐标范围、右卡圆角裁切、右侧面板父子包含关系、动态进度语义、全屏图标按钮一致性、模式菜单真实交互、设置浮层锚定和关闭行为。
- 正确做法：FocusTimer 普通页主卡布局必须用 `top + height` 与背景石墙上沿共同校准，不再用高屏 `bottom` clamp 把卡片压低；`.focus-main-card` 必须承担 Figma 右侧专注窗口的圆角和 `overflow: hidden`；右侧选择/成长/成就区域必须完全位于右主卡内部并保留底部安全间距；计时环必须由中性底环和动态弧线渲染，正计时 idle 进度为 0（2026-12-06 去卡片化原型裁定收窄：倒计时/番茄钟静止态按剩余比例显示满环、正计时静止仍为 0，见 `focusTimerProgress.ts`；其余条目随温室拆除由现行原型结构承接）；全屏态按钮必须复用普通态图标资产或 lucide 图标并只用 `title/aria-label` 提供可访问名称；模式切换使用真实可点击的拟真胶囊菜单；设置面板使用单一 `activePanel` 和按钮锚点，支持同键切换、跨键切换、外部点击和 Esc 关闭。
- 触发条件：调整 FocusTimer 主卡坐标、右卡背景/圆角、右侧嵌入面板、计时环、全屏工具按钮、计时模式控件、音频/背景/显示设置面板宿主时。
- 防复犯检查项：组件测试必须覆盖模式胶囊菜单打开与选择、idle progress `0`、设置面板单例切换/外部关闭/Esc 关闭、全屏按钮无可见文字缩写；visual QA metadata 必须检查 `leftTop/rightTop` 上限、`rightBorderRadius >= 16`、`sidePanelContained=true`、`sidePanelBottomGap` 保持安全值、`idleProgressValue='0'`、`settingsAnchorChecks.hasPopover=true` 且浮层在视口内并贴近触发按钮。交付前必须人工打开 `focus-1920x1080.png`、`focus-2048x1216.png`、`focus-1180x860.png` 对照 `.figma/image/screenshot_37_210.png`。
- 关联模块：FocusTimer / FocusTimerPaperScene.css / FocusMainCard / FocusFullscreenScene / Focus settings popover / visual QA

- 日期：2026-05-28
- 错误现象：FocusTimer 回归修正后仍把 1920x1080 下主卡 `top=104 / bottom=874`、2048x1216 下 `top=111 / bottom=978` 视为合格，导致两个主卡相对背景下方石墙与 DailySummary/Figma 视觉节奏不一致，并且主卡上方留白偏多。
- 错误方向：visual QA 只要求 `leftTop/rightTop <= 130`，这个阈值过宽；没有为 FocusTimer 建立接近 `.figma/37_210` 的 top/bottom 坐标带，也没有把 DailySummary 的“卡片下边缘贴近背景下方实墙上缘”的视觉经验转化为 Focus 阻断条件。
- 正确做法：FocusTimer 主卡纵向锚点需复用 DailySummaryGardenScene 的舞台思路：场景层 full-bleed，内容舞台 `inset: 0`，主卡 `align-items: end`，通过 Focus 背景单独校准的 `stone top offset` 控制底边；不能继续用坏掉的 `top + height` 目标带。当前目标带为 1920x1080 `top≈70 / bottom≈869`、2048x1216 `top≈74 / bottom≈1004`、1180x860 `top≈60 / bottom≈748`，并额外用 2133x1200 覆盖 1920x1080 的 90% 等效视口 `top≈65 / bottom≈990`，左右主卡 bottom delta 仍为 0。
- 触发条件：调整 FocusTimer 普通页背景、主卡高度、主卡 top/bottom、App scenic 内容区、底部小贴士移除后的留白策略时。
- 防复犯检查项：当前 `focus-timer-paper-parity.mjs`（旧 figma-greenhouse-parity.mjs 已删除）必须同时检查主卡 top range 和 bottom range；不得只检查左右主卡是否相等或是否存在圆角。人工截图复核时重点看主卡上方留白和底边是否落在花丛/石墙视觉上沿，而不是压进下方区域。
- 关联模块：FocusTimer / FocusTimerPaperScene.css / visual QA / DailySummaryGardenScene reference

- 日期：2026-05-29
- 错误现象：用户在 100% 缩放下再次指出 FocusTimer 两个主卡底边仍明显偏下；此前台账和 visual QA 还把 1920x1080 `bottom≈911` 当成合格目标，导致“脚本通过但肉眼仍错”。
- 错误方向：机械调 Focus 自己的 `top/height` clamp，没有真正复用 DailySummaryGardenScene 已验证的底部舞台锚定方式；同时没有回看 `.figma/37_210` 原始坐标，遗漏设计稿里 1920x1080 主卡高度约 `770px`、底边约 `858px` 的基准。
- 正确做法：先量 Figma 原始坐标与 DailySummary 实现，再把 Focus 改为舞台底部锚定：`.focus-paper-scene__content` 使用 `inset: 0`、单行 `grid-template-rows: minmax(0, 1fr)`、`align-items: end`、`padding-bottom: --focus-scene-stone-top-offset`；主卡高度使用 `height: min(--focus-scene-card-height, 100%)`，避免 grid 自动行二次扣减 padding。1920x1080 必须接近 `top≈70 / bottom≈869 / height≈799`，不得回到 `bottom≈911`。
- 触发条件：调整 FocusTimer 主卡坐标、响应式高度、100%/90% 缩放适配、visual QA 坐标带时。
- 防复犯检查项：坐标脚本必须同时输出 content/card rect 和 CSS 变量；若用户反馈 100% 缩放异常，优先对照 DailySummary 舞台方式和 `.figma/37_210` 原始坐标，不得继续凭感觉微调。
- 关联模块：FocusTimer / FocusTimerPaperScene.css / visual QA / DailySummaryGardenScene reference / Figma 37_210

- 日期：2026-05-29
- 错误现象：FocusTimer 后续轻量可读性修正时，若用厚重遮罩、重复按钮壳、静态图片热区或外层 Popover 壳，容易再次造成右侧栏偏移、专注卡过重、设置面板右侧虚影、背景缩略图角被裁、全屏/普通态按钮不一致。
- 错误方向：把“可读性增强”理解为增加大面积实体遮罩；把旧 `mpnkv0zl-6fh60of.png` 控制底座继续当成可点击控件；让设置浮层外壳和面板内容各画一层背景；删除或清空背景时不区分预设素材和用户自定义素材。
- 正确做法：可读性只做轻量文字/图标阴影、背景轻微减淡/虚化，并恢复专注主卡的颗粒质感与玻璃层；普通态和全屏态底部控制统一走 `FocusControlButtons` 真实图标按钮；顶部工具按钮全部走同一个圆形按钮壳，显示设置若 Figma 资产自带 40px 圆形壳则不得直接塞进按钮，改用单一 SVG 齿轮图标；设置 Popover 外层只定位不画背景；背景缩略图用外层选中态 + 内层裁切框，避免圆角被选中边框吃掉；清除背景只回到「纸面光影」预设（2026-11-28 收口；旧「植物温室」「沙漏背景」预设已删除，不得恢复）。
- 触发条件：调整 FocusTimer 可读性、底部控制按钮、全屏控制、设置按钮、背景/音频/显示面板浮层、背景图素材管理、背景缩略图或左下水壶贴图位置时。
- 防复犯检查项：组件测试必须确认普通/全屏共享 `.focus-control-buttons`，且顶部四个工具按钮都没有 `focus-main-card__tool-button--figma-shell` 特例；visual contrast 测试必须检查轻量玻璃颗粒层、单壳 Popover、背景缩略图内层 frame；媒体兼容测试必须确认“清除背景”后当前背景回到「纸面光影」预设（旧植物温室/沙漏背景预设已删除，此为负向检查）；visual QA 必须检查 `hasLegacyControlDock=false`、`displayToolHasFigmaShell=false`、`displayToolImageCount=0`、`displayToolSvgCount=1`、`rightCardAfterAnimationName=focusCardGrainShift`。
- 关联模块：FocusTimer / FocusControlButtons / FocusTimerBackgroundPanel / FocusTimerPaperScene.css / useFocusTimerMedia / visual QA

- 日期：2026-05-28
- 错误现象：FocusTimer 的 `今日任务 / 习惯打卡` tabs 和计时模式下拉虽然能切换，但没有过渡动画，表现为硬跳；模式菜单关闭时直接卸载，没有退出动画。
- 错误方向：只验证按钮可点击和 `setMode/onTabChange` 被调用，没有把微交互纳入验收；tabs 只切换 `border-bottom` 和植物图标，缺少滑动指示器与内容区淡入；模式菜单只用 `open ? menu : null` 条件渲染，无法播放 close transition。
- 正确做法：左侧 tabs 必须暴露 `data-active-tab`，用 `::before` 滑动指示器和 `focusGoalPanelIn` 内容淡入承接切换；模式菜单必须使用 `data-state="open|closing"`，关闭时保留短暂 mounted 状态并播放 `focusModeMenuOut` 后再卸载；同时支持 `prefers-reduced-motion: reduce`。
- 触发条件：调整 FocusTimer 左侧 tabs、目标/习惯列表切换、`FocusModePill`、计时模式菜单、下拉/浮层关闭逻辑时。
- 防复犯检查项：组件测试必须覆盖模式菜单关闭时先进入 `closing` 再卸载、tabs 切换时 `data-active-tab` 与 `.focus-goal-card__tab-panel` 同步更新；visual QA metadata 必须检查 `motionChecks.tabIndicatorTransform` 非 `none`、`panelAnimationName=focusGoalPanelIn`、`modeMenuOpenAnimationName=focusModeMenuIn`、`modeMenuClosingAnimationName=focusModeMenuOut`。
- 关联模块：FocusTimer / FocusGoalCard / FocusModePill / FocusTimerPaperScene.css / visual QA

- 日期：2026-05-28
- 错误现象：FocusTimer 全屏模式只切换 React `isFullScreen` 并隐藏 App shell，Windows 桌面任务栏仍然可见；普通态和全屏态之间是硬切，没有进入/退出过渡动画。
- 错误方向：把“页面内全屏布局”误当成“系统级沉浸全屏”，没有通过 preload/IPC 调用 Electron 主窗口能力，也没有给全屏切换建立可测试的过渡状态机。
- 正确做法：进入全屏必须经由 `window.electronAPI.setWindowFullscreen(true)` -> `ipcMain.handle('window-control:set-fullscreen')` -> `BrowserWindow.setFullScreen(true)`；退出时先进入 `exiting` 过渡态，动画结束后再调用 `setWindowFullscreen(false)`，避免任务栏在退场动画中途出现。浏览器测试环境可降级为 React 全屏态，但桌面运行态不能只靠 CSS。
- 触发条件：调整 FocusTimer 全屏入口、退出按钮、App shell 隐藏逻辑、全屏背景连续性、Electron 窗口控制 IPC 或 preload API 时。
- 防复犯检查项：renderer 测试必须覆盖进入全屏调用 `setWindowFullscreen(true)`、退出动画结束后调用 `setWindowFullscreen(false)`、根节点 `data-fullscreen-transition="entering|exiting|idle"`；electron 测试必须覆盖 `window-control:set-fullscreen` 调用 `BrowserWindow.setFullScreen`。人工验证时在 Windows 桌面确认任务栏被全屏界面覆盖。
- 关联模块：FocusTimer / FocusFullscreenScene / electron main/preload / App scenic layout

- 日期：2026-06-06
- 错误现象：专注悬浮窗运行中触发应用关闭确认后，用户取消退出，主进程仍停留在 `quitting` 状态；随后再次关闭可能销毁主窗口，只剩悬浮窗和后台进程残留，托盘图标、second-instance 唤起或悬浮窗 `返回专注时钟` 都无法稳定恢复主界面。
- 错误方向：把托盘 quit 意图当作不可回滚终态，只处理 `before-quit` 的阻止退出分支，没有把取消退出视为必须回滚的状态转换；同时只单测关闭确认，遗漏关闭、托盘、second-instance、悬浮窗返回之间共享同一主窗口恢复链路。
- 正确做法：退出确认被取消时必须同步回滚 `quitting` / pending quit 状态，应用继续保持可交互；如果退出来自托盘菜单且退出前已有托盘入口，取消后必须重建托盘入口；所有“回到主界面”入口都应走同一个 ensure/show main window 路径，主窗口存在时显示并聚焦，主窗口缺失时重建主界面；悬浮窗返回不得依赖旧 `mainWindow` 引用仍然有效，重建窗口后必须等 `did-finish-load` 再发送打开专注页事件。
- 触发条件：调整 Electron 主窗口关闭流程、托盘显示、second-instance 处理、专注悬浮窗返回按钮、`focusFloatingWindow` 管理、`quitting` 状态或主窗口创建/恢复逻辑时。
- 防复犯检查项：Electron 测试必须同时覆盖关闭取消后 `quitting` 回滚、托盘菜单退出取消后恢复托盘入口、关闭/托盘/second-instance/悬浮窗返回共用恢复主窗口路径、主窗口缺失时悬浮窗返回会重建主界面且等待加载完成后再打开专注页；人工验证需覆盖运行中或暂停中专注 -> 关闭应用 -> 取消退出 -> 再次关闭仍弹确认 -> 托盘恢复 / second-instance 唤起 / 悬浮窗返回专注时钟。
- 关联模块：FocusTimer / focus floating window / electron main / tray / second-instance / app quit lifecycle

- 日期：2026-05-30
- 错误现象：每日总结导出图修正后反而更错：右侧列卡片超出 1600px 导出画布范围；原本用户认可的竖版导出背景被移除，视觉上变成软件主界面背景或错误的 poster 背景。
- 错误方向：没有先锁定“导出图背景资产”和“导出画布宽度”两个核心合同；把 `ExportedImageBackground.png` 误判为可替换的旧背景并从运行时 manifest 中移除；同时用 `scrollWidth` 参与 html2canvas 宽度，导致装饰或外溢布局把截图宽度从固定 1600px 污染到更宽，右侧列随之被裁切或顶出边界。
- 正确做法：每日总结导出图的主背景底图必须保留 `src/assets/figma-greenhouse/daily-summary-export/ExportedImageBackground.png` 这张原竖图；同时必须保留 Figma 顶端贴图 `mpjtpwxv-l35etev.svg` 和底端贴图 `mpjtpwxv-y0abchs.png` 作为独立 material overlay。禁止改用 `DailySummaryGardenScene` 主界面背景、`garden-ground.png` 或 `mpjtpwxv-dy6wyx1.svg` 作为整张导出主背景；导出捕获宽度必须来自显式合同或 `getBoundingClientRect().width`，不得用 `scrollWidth` 决定 `width/windowWidth`；所有卡片和装饰的左右边界都必须落在 `0..1600` 内。
- 触发条件：调整 `DailySummaryExport` 背景层、Figma manifest、侧边装饰、导出捕获参数、Statistics 复用 daily 导出模板、或 html2canvas clone 宿主宽度时。
- 防复犯检查项：组件测试确认 `daily-summary-export-main-background` 使用 `ExportedImageBackground.png`，`daily-summary-export-top-material` 使用 `mpjtpwxv-l35etev.svg`，`daily-summary-export-bottom-material` 使用 `mpjtpwxv-y0abchs.png`，并且 DOM 不包含 `daily-summary-garden` / `garden-ground` / poster/background region；导出路径测试在 `scrollWidth=1761` 时仍断言 `width/windowWidth=1600`；visual QA 必须检查 `scrollWidth === 1600`、主背景 src/role/mode、顶端/底端贴图素材、左右卡片和 side decor 均未越界。
- 关联模块：DailySummaryExport / DailySummary / Statistics / exportCapture / figma asset manifest / figma-greenhouse visual QA

- 日期：2026-06-20
- 错误现象：任务管理 Figma 温室工作台被实现成通用大卡片、简单胶囊视图切换和 AntD 表格近似；设计稿中的绿色任务标题、任务行植物图标、列表卡藤蔓/右侧装饰、顶部今日任务进度框、顶部工具区与下方主卡分离关系没有完整落地；滚动条还出现占据横向空间导致列表右侧空隙的问题。
- 错误方向：把 `.figma/45_240` 当作风格参考或可二次发挥的 UI moodboard，而不是逐元素还原规格；为了快速套现有组件，使用 AntD Card/Table、通用边框底色和自造页内 hero，且没有先建立 Figma 元素账本和截图对比闭环。
- 正确做法：任务管理高拟真 UI 必须以 `.figma/45_240` 为唯一视觉规格；先统计并迁移所有运行时素材到 `src/assets/figma-greenhouse/task-manager/*`，保留原始文件名；按元素账本逐项落地背景、连片视图切换、今日进度、列表主卡、植物图标、藤蔓/装饰贴图、绿色标题和覆盖式 transient scrollbar；顶部工具区与内容主卡必须是分离层级，任务管理五个显式视图共用设计稿列表主卡区域作为内容容器，项目进度显式入口统一放在项目陪跑。
- 触发条件：改动任务管理 Figma 高拟真 UI、任务管理 scenic 容器、列表 / 看板 / 四象限 / 日历 / 甘特 / 进度任一视图的视觉结构、滚动条或素材引用时。
- 防复犯检查项：实施前必须有 Figma 元素账本和运行时素材清单；组件测试必须阻断页内 hero、状态横条、AntD Table、缺失今日进度、缺失列表装饰和缺失行植物图；visual QA 必须覆盖 `1180x860`、`1920x1080`、`2048x1216`，并检查视图切换整体贴图、标题颜色/字号、列表 overlay 滚动条不占宽、看板徽标非红底、截图与 `.figma/image/screenshot_45_240.png` 的差异清单。
- 关联模块：TaskManager / TaskManagerScene / task-manager components / figma asset manifest / figma-greenhouse visual QA

- 日期：2026-10-11
- 错误现象：AI 助手界面按 `.design/.figma` 复刻时，从导出目录复制到 `src/assets/` 的 31 个图标 SVG 全部为加密二进制（魔数 `eb 4d 75 e7`，非 XML/gzip），运行时 `<img>` 全部裂图；视觉 QA 注入内存种子数据时，先后被 index.html 自举脚本覆盖、被 vite 依赖优化的整页 reload 清空，浪费多轮排查。
- 错误方向：一是「素材先行」只做了复制登记，没有先验证素材文件本身可解码（`file`/魔数检查）；二是以为 Playwright `context.addInitScript` 与运行时 `page.evaluate` 赋值 `window.__lmRawDbSnapshotPromise` 可以稳定存在，忽略了 index.html 内联自举脚本会在文档解析时覆盖该变量、vite 插件生态会在依赖优化时触发整页 reload。
- 正确做法：素材复制前必须先做可解码校验（文本 SVG 应以 `<` 或 `<?xml` 开头）；不可解码素材禁止入库，改按设计稿渲染对照图重绘为内联 SVG 组件并在计划文档记录裁定（本项目见 `aiWorkbenchIcons.tsx` 与裁定 R11）。Electron 视觉 QA 的可靠链路是：`build/viteElectronDev.ts` 用 `LM_ELECTRON_EXTRA_ARGS` 注入 `--remote-debugging-port` → Playwright `connectOverCDP` → 原生 `Page.addScriptToEvaluateOnNewDocument` 注册种子脚本（getter-only defineProperty 防止 index.html 自举覆盖）→ reload 后操作；注意 vite-plugin-electron 生态下 electron 子进程退出会连带退出 vite，且应用有单实例锁，多实例并存时先理清占用。
- 触发条件：从 `.design/.figma`、任何 Figma 导出目录复制素材到运行时；对 Electron 开发实例做 CDP 连接、内存种子注入或视觉 QA 截图时。
- 防复犯检查项：素材入库前 `head -c 4` 验证魔数；QA 截图前用页面探针确认种子确实到达应用（`window.__lmRawDbSnapshotPromise` 可解析且集合非空）；启动闪屏 `#lm-boot-splash` 可能拦截点击，QA 脚本需显式移除。
- 关联模块：.design 导出物 / aiWorkbenchIcons / figma 素材管线 / scripts/visual-qa/ai-workbench-electron-capture.mjs / build/viteElectronDev / singleInstance

- 日期：2026-10-17
- 错误现象：习惯打卡动作链路在用户没有说数值时（如「今天运动了，打卡」）默认按数值 1 低风险自动写库（评测 R28 实测「运动 45 分钟打卡」数值 45 丢失写成 1 且直接执行）。
- 错误方向：把「缺数值」当成「数值就是 1」处理，并在 finalize 风险决策前就填好默认值，导致单位制习惯（分钟/公里等）的静默写库绕过用户确认。
- 正确做法：打卡/数值类录入抽不到明确数值时不得默认值写库——生成 value 缺省提案，经 `decideAIActionExecutionMode` 的显式 `forceConfirmReason` 分支强制 confirm，summary 注明「未识别到数值，请确认」；抽取器需支持「45分钟/3个/3公里」等带单位数值与逗号/顿号分隔并从标题剥离。
- 触发条件：改 `aiActionProposalBuilder` 的习惯打卡/数值抽取、`aiActionRiskPolicy` 的执行模式决策，或新增任何「缺省值自动写库」类动作时。
- 防复犯检查项：数值缺省提案必须断言 `executionMode === 'confirm'` 且 arguments 不含 value；`aiActionRiskPolicy` 的 forceConfirmReason 分支必须有测试锁定「低风险也不落 auto」；不得在 finalize 决策之前给提案 arguments 填默认数值。
- 关联模块：aiActionProposalBuilder / aiActionRiskPolicy / habit.checkIn 注册面

- 日期：2026-10-17
- 错误现象：R28「运动 45 分钟打卡」带明确数值时仍由本地动作提案构建器产出 `habit.checkIn` 提案并按低风险 auto 直接写库，不产 `habitRecordCandidates` 候选（评测判定器期望候选），与候选确认制并存两套写库心智。
- 错误方向：第一轮只把「缺数值」收口为 forceConfirm 提案，未把「带数值」一并收口；在提案侧扩 forceConfirm 治标不治本——判定器检查的是 parse 候选，提案路径无论 confirm 与否都翻正不了用例。
- 正确做法：带明确数值的打卡意图在 `aiActionProposalBuilder` 的 habit.checkIn 分支返回空提案数组，交由 capture 链路产出 `habitRecordCandidates` 候选卡经用户确认（单一确认心智）；缺数值路径维持 confirm 提案 +「未识别到数值，请确认」口径（上一条打卡记录）。
- 触发条件：改 `aiActionProposalBuilder` 的打卡/数值抽取分支，或调整评测打卡链路用例时。
- 防复犯检查项：带值打卡输入必须断言提案构建结果为空数组；缺数值输入必须断言 `executionMode === 'confirm'` 且 summary 含「未识别到数值」。
- 关联模块：aiActionProposalBuilder / aiActionExecutor / 评测 R28

- 日期：2026-10-17
- 错误现象：反思信链路把 weekPack 汇总文本直接喂模型后，对信件观察中的统计数字没有任何数据回验层，模型抄错/编造频次数字（如「01:00 以后入睡 4 天」而实际晚睡 1 天）直接落信展示（评测 F10/F12/F15/F17 同源）。
- 错误方向：只修数据源谓词（晚睡判定）防不住「下一个汇总指标算错仍被照抄」，把数字正确性完全寄托在提示词叮嘱与模型自觉上。
- 正确做法：信件归一化后必须经 `verifyReflectionLetterNumbers` 以 weekPack 重算核对白名单内的频次/均值类数字（白名单常量集中在 `weeklyReflectionPack.ts`，锚点在 pack 摘要缺失时跳过防误伤）；命中差异的观察降级为线索级表述（去具体数字、dataStatus=limited）并在响应 warnings 注明；不阻断信件生成。
- 触发条件：改 `weeklyReflectionPack` 汇总口径、反思信归一化/展示链路，或新增任何「汇总喂模型」类链路时。
- 防复犯检查项：反思信统计数字必须经 weekPack 回验，不符降级为线索级；回验必须有「错误数字降级」「正确信件原样通过」两条测试锁定。
- 关联模块：weeklyReflectionPack / electron/ai/reflection / 评测 F10/F12/F15/F17

- 日期：2026-10-17
- 错误现象：模型对相对时间表达自行换算出错误 ISO 日期（评测 R35：「周五下午4点交实验报告」被写成 planDate=2026-10-23），且候选标题无日期词时该错误日期经 planDate 兜底原样通过校验落库。
- 错误方向：日期归一化只信候选自身文本与模型给出的 ISO，没有拿原始用户输入做锚点交叉校验；提示词也未禁止模型自行换算具体日期。
- 正确做法：相对时间表达式必须原样填入 planDate 由本地精确换算（提示词禁止自行换算为 YYYY-MM-DD）；候选级解析优先级为「候选文本侧 → 原始用户输入 `options.userText` → 候选 planDate 兜底」，用户输入解析成功且与候选 ISO 不一致时以原文锚点覆写，用户输入无日期词时不覆写（防误伤）；调用点需透传原始用户文本（`electron/ai/parseInput.ts`）。
- 触发条件：改 `taskDateResolution` 的日期解析、提示词日期规则，或任何消费 `applyAIAssistantTaskPlanDateResolution` 的调用点时。
- 防复犯检查项：必须有「原始用户文本含裸周X + 候选无日期词 + 错误 ISO planDate → 覆写为文本锚点」与「无日期词输入不改写候选 ISO」两条测试；新调用点接入时必须透传 userText，否则交叉校验形同虚设。
- 关联模块：taskDateResolution / prompts / electron/ai/parseInput

- 日期：2026-10-17
- 错误现象：coach 陪跑链路对纯建议/咨询/分析类请求（如「专注两小时够不够」）无条件产出任务候选卡并转化写库（评测 C11/C12），用户得到的是写库候选与反问而不是分析。
- 错误方向：提示词只说「taskCandidates 只放应新建的任务候选」，没有禁止纯建议请求产候选；编排器侧也缺少意图门槛。
- 正确做法：coach 系统提示词必须写明「用户请求是纯建议/咨询/分析时，taskCandidates/taskUpdates/memoryDrafts 一律为空，只给 suggestions；仅当用户明确要求新建或调整任务时才产出候选」；编排器候选转化门槛（另一道防线）归对话编排侧实现，两层叠加。
- 触发条件：修改 coach 提示词、`createCandidatePayloadFromCoach` 候选转化逻辑，或给 coach 链路新增任何候选产出面时。
- 防复犯检查项：`prompts.system.test.ts` 必须断言纯建议约束文案存在；改动提示词时不得顺手修改范围限定/反思信中饮水相关条目（F13 用户拍板维持）与水查询结论输出（Q13 用户拍板维持）。
- 关联模块：prompts（coach） / aiChatOrchestrator（包 3 侧门槛） / 评测 C11/C12

- 日期：2026-10-17
- 错误现象：为 mermaid 动态引入配置 manualChunks 分包后，`vendor-mermaid` 分块（5MB，gzip 1.4MB）被 App 主块静态 `import{v}from"./vendor-mermaid-*.js"` 依赖，被迫首屏加载，动态懒加载失效。
- 错误方向：一是首版分包用 `/mermaid/` 等宽泛子串匹配，会把路径含该子串的无关模块卷进分块；二是即使收紧到 mermaid 自身文件后，与业务共享的 uuid / dayjs 仍会被 rollup 默认分块算法分配进 mermaid 动态入口所在分块——「共享模块跟动态入口走」是默认分块固有行为，不是匹配规则写错，靠改匹配规则修不掉；三是给共享包单独新建分块会与 vendor-antd 形成循环分块告警（运行时有 TDZ 风险）。
- 正确做法：大体积动态依赖分包后，必须检查产物中是否存在任何块对它的静态导入边（`grep 'from"./vendor-mermaid'` 应为空，只允许 `import("./vendor-mermaid…")` 动态形式），有则说明懒加载被击穿；被业务与动态大块共享的包（uuid/dayjs）显式钉进业务必加载的既有分块（本项目为 `vendor-antd`，antd 本就静态依赖 dayjs），不要新建分块；深查模块归属用 `vite build --sourcemap` 读 chunk 的 `sources` 清单，不要靠猜。
- 触发条件：为任何大体积依赖（mermaid / 图表库 / 编辑器）配置 manualChunks，或新增动态 import 的重依赖时。
- 防复犯检查项：构建后断言该分块在 index.html 与所有 chunk 中零静态导入边；新增 manualChunks 规则后必须复跑 `tsc -b`（vite.config 在 tsconfig.node 范围）并关注「Circular chunk」告警；无 sourcemap 时同 hash 复现说明分块组成未变，应换证据手段而不是反复调正则。
- 关联模块：vite.config.ts / chatMarkdown / ChatMermaidBlock / ChatCodeBlock

- 日期：2026-12-07
- 错误现象：全站通用弹窗 PaperModal（全站弹出窗口共用的底板）标题区约 101px（设计意图 68）、按钮区约 94px（设计意图 64）、内容下方约 101px 空白带。上一轮只在健康、专注、项目、统计、纸面浮层等各页样式文件里给单个弹窗逐个补「尺寸含内边距」与「内容区定位」两类声明，通用文件未动，全站其余弹窗依旧出问题；全量盘点还发现上一轮 9 处补丁里有 2 处打在根本没被任何业务代码挂载的组件上（DietEntryModal、DietIconPicker 两个饮食弹窗组件），补丁长期不生效。
- 错误方向：把全站共用骨架的尺寸类、定位类声明拆散到各页样式文件逐弹窗修补，越补越散、越补越乱；打补丁前既没确认组件真的被挂载，也没先全站盘点使用点、用回归脚本留修复前基准。
- 正确做法：全站共用骨架的尺寸类、定位类声明只放公共文件 `src/components/paper/PaperModal.css`——标题区 / 内容区 / 按钮区统一加 `box-sizing: border-box`（弹窗挂在页面根节点之外的 body 下，不在任何全局盒模型重置范围内）；内容区加 `position: relative` 并注明「量高逻辑依赖此行，勿删」（量高按子元素 offsetTop 计，内容区不是定位容器会把标题区高度重复算进内容区）；外壳 `.paper-modal__shell` 不加 border-box——外壳边线在三个区块之外，按边框算会让内部可用高度少 2 像素。同轮清掉四个页面样式文件里的逐弹窗补丁（`HealthRecordScene.css`、`focus-prototype.css`、`paper-overlays.css`、`stat-prototype.css`），紧凑设计规则全部保留；改 PaperModal 这类全站共用组件前，先用 `scripts/visual-qa/paper-modal-height-regression.mjs` 留修复前基准、跑修复后把关。
- 触发条件：修改 PaperModal 或任何全站共用弹窗骨架的尺寸、定位、量高逻辑，或想给某个弹窗单独打高度 / 间距补丁时。
- 防复犯检查项：新弹窗的尺寸 / 定位声明一律放公共文件，禁止在各页样式文件里给单个弹窗补高度补丁；打补丁前先确认组件真的被业务代码挂载（没挂载的组件打样式无任何效果）；改 PaperModal 前先全站盘点使用点并跑回归脚本留基准；外壳尺寸不按边框算。
- 关联模块：PaperModal / PaperModal.css / HealthRecordScene.css / focus-prototype.css / paper-overlays.css / stat-prototype.css / scripts/visual-qa/paper-modal-height-regression.mjs

- 日期：2026-12-11
- 错误现象：自动化实机检查脚本按运行当刻的系统日期或星期动态取“今天/本周/当前时刻往前 N 小时”作为测试或导出目标，跨日、跨零点或换到非周日运行时出现间歇性假失败。
- 错误方向：直接依赖系统当前真实时钟与星期计算用例输入、过滤窗口或预期结果，未在脚本入口冻结参考日期或使用受控时钟。
- 正确做法：实机与 UI 检查脚本严禁隐式依赖系统当前真实日期/星期（必须显式固定参考日期或提供受控时钟，防止跨日跨周运行误报假失败）；需要“今天”时只在单次运行开始读取一次并写入报告，重启/回读核对按写入记录或固定锚定日期比对（详见 §2.9 检查脚本日期锚定 Gate）。
- 触发条件：编写或修改 `scripts/visual-qa/*`、`scripts/eval/*` 或任何读取“今天 / 本周 / 星期几”的自动化验证脚本时。
- 防复犯检查项：检查脚本中 `new Date()`、`Date.now()`、`dayjs()` 不得用于断言预期值计算；报告必须落盘本次使用的锚定日期或记录 ID；涉及专注补录与统计导出时须写明所选日期区间及依据。
- 关联模块：scripts/visual-qa/* / scripts/eval/* / docs/ai/TESTING.md / 统计导出 / 专注补录 / 周回顾

## 7.2 用户硬性例外台账（初始）

- 日期：2026-05
- 例外点：某些“看起来像异常”的定制表现是用户明确要求保留的视觉策略。
- 必须保持：在未二次确认前，不把用户强调的定制表现当作 bug 自动改回通用样式。
- 原因（用户视角）：避免反复改来改去，减少使用认知负担。
- 原因（产品设计视角）：保留产品个性化决策，防止规范化工具误伤业务决策。
- 约束标签：非 bug / 禁止自动纠偏 / 改动前需二次确认
- 关联模块：全局 UI

- 日期：2026-05-30
- 例外点：每日总结导出图背景不是普通页面背景，也不是可按软件主界面皮肤自动替换的背景。
- 必须保持：导出图主背景底图必须使用原来的竖版 `ExportedImageBackground.png`，且顶端贴图 `mpjtpwxv-l35etev.svg` 与底端贴图 `mpjtpwxv-y0abchs.png` 必须作为独立素材层保留；禁止使用软件主界面背景、`DailySummaryGardenScene` 背景、`garden-ground.png` 或其它横向 poster 背景替代原竖图主背景。
- 原因（用户视角）：导出图是独立长图作品，背景一旦被换成主界面背景，或顶端/底端贴图被删掉，都会直接破坏用户已认可的视觉结果和导出用途。
- 原因（产品设计视角）：导出模板拥有独立视觉资产合同，原竖图主背景、顶端贴图、底端贴图分别承担不同视觉层级，不能被运行时场景页背景、裸背景方案或临时 poster 分层策略覆盖。
- 约束标签：非 bug / 禁止自动纠偏 / 改动前需二次确认
- 关联模块：DailySummaryExport / DailySummary export / Statistics daily export

- 日期：2026-05-31
- 例外点：每日总结导出图允许对原竖版背景做轻微减淡和顶部渐变羽化，但这不是替换背景或省略贴图素材的许可。
- 必须保持：减淡只能作用于 `ExportedImageBackground.png` 这张主背景本身；顶部羽化必须作为轻量叠层放在主背景之上、顶端/底端贴图素材之下；`mpjtpwxv-l35etev.svg` 顶端贴图与 `mpjtpwxv-y0abchs.png` 底端贴图仍必须保留为独立素材层。
- 原因（用户视角）：用户只要求画面更柔和、顶部过渡更自然，不接受再次把导出图换成软件主界面背景，或让顶端/底端贴图被羽化层吞掉。
- 原因（产品设计视角）：这是导出模板的后期视觉调色层，不改变资产合同；主背景、羽化、顶端贴图、底端贴图需要保持清晰层级，避免视觉微调演变成结构重做。
- 约束标签：非 bug / 禁止自动纠偏 / 改动前需二次确认
- 关联模块：DailySummaryExport / DailySummary export / Statistics daily export

- 日期：2026-06-20
- 例外点：任务管理 Figma 示例中的 `全部任务 / 未开始 / 进行中 / 待办 / 已完成 / 已暂停` 横向状态切换条不实现。
- 必须保持：任务状态、场景、分组等筛选仍统一放在筛选按钮打开的小框内；顶部工具区不新增横向状态切换条，也不把该例外误判为遗漏设计元素。
- 原因（用户视角）：用户希望保留既有筛选入口和操作心智，避免顶部区域因为额外状态条变复杂。
- 原因（产品设计视角）：这是用户明确确认的 Figma 还原例外，属于信息结构取舍；除该横向状态条外，设计稿中的主要结构和装饰素材仍默认必须尽量还原。
- 约束标签：非 bug / 禁止自动纠偏 / 改动前需二次确认
- 关联模块：TaskManager / TaskManagerToolbar / TaskManagerFilterPanel / Figma `.figma/45_240`

## 7.3 用户偏好台账（初始）

- 日期：2026-11-11
- 偏好类型：交互 / 视觉
- 偏好内容：对话壳层四类元素经用户明确要求下线，后续不得自行加回：①新对话输入框**不得**预填任何整句引导文案（含「请结合当前每日总结上下文，帮我记录、回看或调整今天和明天的安排」）；②对话流与输入区之间**不得**加分隔横线；③**不得**恢复「回到最下方 / 回到底部」悬浮圆形按钮；④AI 工作时**只允许一处**状态展示（上方工作过程时间线），不得再加底部常驻状态行；⑤右侧详情栏只要候选 / 动作 / 依据 / 历史四档，**不得**恢复「工具」页签。
- 默认继承范围：AIAssistant 工作台（`src/pages/AIAssistant`、`src/components/AIAssistant`、`entrySourceUi` 各入口 `defaultSuggestedInput`）。
- 反例（不应采用）：以「更方便」为由重新引入预填题词、悬浮滚底按钮、双状态指示或工具页签；把工具调用信息拆成独立页面而非并入工作过程时间线。
- 关联模块：ChatShell / ChatMessageList / InspectorPanel / ComposerBar / entrySourceUi / aiAssistantDraftStorage
- 执行计划：`docs/plans/2026-11-11-ai-assistant-chat-ux-and-data-fix-plan.md`

- 日期：2026-10-12
- 偏好类型：视觉 / 交互
- 偏好内容：AI 助手工作台（key `'11'`）在 2026-10-11 Figma 精确复刻验收通过后，用户主动要求「继续优化……更符合当前主流智能体的感觉，交互更完整，界面比例更美观，工作过程对话流更清晰流畅」。据此该页的 `87_534 / 87_2` Figma SCSS 不再是后续调整的唯一真源，降级为「视觉与结构基线参考」；后续比例、字号、动效与交互形态以主流智能体（ChatGPT / Claude / Cherry Studio 对话形态）体验为准。
- 默认继承范围：仅 AI 助手工作台页（`.aiwb-*` 命名空间）。其余 `.figma/*` 温室拟真页面的高拟真 Gate 不受此条影响。
- 反例（不应采用）：把这条裁定扩大解读为「所有 Figma 页面都可以自由发挥」；或据此回退 2026-10-11 复刻验收已达成的结构（四地标、信息分层、testid 锚点）。
- 关联模块：AIAssistant / ChatShell / ChatMessageList / ComposerBar / ai-workbench-tokens
- 执行计划：`docs/plans/2026-10-12-ai-assistant-mainstream-agent-ux-upgrade-plan.md`

- 日期：2026-08-20
- 偏好类型：视觉 / 交互
- 偏好内容：用户喜欢数据统计页顶部“滑动互斥按钮”（滑动 thumb + 玻璃胶囊）的样式，后续同类互斥按钮默认统一到 `GreenhouseSegmentedControl` 风格；弹窗/表单内替换时必须保留原有弹窗玻璃与水雾质感。
- 默认继承范围：任务日历月/年切换、专注设置面板、任务/进度/习惯/设置/饮食/课程等弹窗表单里的互斥按钮。
- 反例（不应采用）：任务管理顶部视图切换、专注页“今日目标”Tab、统计页进度统计筛选本轮不强行替换；AI 候选卡纵向单选、用户选项左侧纵向导航、编辑器“编辑/预览”切换、AntD Tabs 内容页签不建议套用该样式。
- 关联模块：GreenhouseSegmentedControl / Statistics / TaskManager / FocusTimer / GreenhouseModal / DietRecord / Calendar

- 日期：2026-08-20
- 偏好类型：视觉 / 交互
- 偏好内容：当前“滑动互斥按钮”和各界面的“主操作按钮”观感已经得到用户确认，后续界面材质分层、按钮统一和玻璃质感调整都必须保留这两类基线：滑动互斥按钮保持“滑动 thumb + 玻璃胶囊”，主操作按钮保持“绿色胶囊 + 白色文字 + 底部高光”。
- 默认继承范围：所有后续视觉统一、材质分层、按钮风格调整。
- 反例（不应采用）：把滑动互斥按钮退回普通 Radio.Button、下划线 Tab 或失去滑块动画；把主操作按钮改回顶部高光、非胶囊圆角或替换成其他绿色体系。
- 关联模块：GreenhouseSegmentedControl / primary action buttons / material-layering-spec

- 日期：2026-07-28
- 偏好类型：视觉 / 交互
- 偏好内容：健康记录这类 full-bleed 温室场景页不要用一张包住所有子卡片的大底板；子卡片应直接浮在共享温室背景上，并用自己的玻璃材质、阴影和底边对齐石墙区域。用户选项弹窗的功能分区应支持右侧内容连续滚动，左侧分区导航固定可点选且随滚动同步高亮。
- 默认继承范围：HealthRecord 睡眠/饮食场景、后续同类温室记录页、UserOptionsModal 和同类多分区设置弹窗。
- 反例（不应采用）：恢复 health workspace 可见大玻璃底板；让卡片底边只对齐大底板而不是石墙；用户选项只靠左侧页签互斥切换，不能从上到下连续浏览全部设置内容。
- 关联模块：HealthRecord / UserOptionsModal / Greenhouse scenic pages / transient scrollbars

- 日期：2026-06-22
- 偏好类型：沟通 / 文案
- 偏好内容：面向用户的提问、计划和说明必须使用中文大白话解释术语；禁止直接抛出未解释英文技术词。代码文件名、组件名、命令名可以保留英文，但需要先说明它对应的界面对象或用户行为。
- 默认继承范围：所有需求澄清、产品方案、UI 方案、实施计划、验收说明、复盘说明。
- 反例（不应采用）：直接用 `Portal 层`、`z-index`、`variant`、`footer`、`decor`、`scroll` 等词问用户选择；只说“后续注意”但不查已有文档和台账。
- 关联模块：全局沟通 / docs/plans / docs/ai / UI 工作流

- 日期：2026-06-20
- 偏好类型：视觉 / 交互
- 偏好内容：Figma 高拟真页面必须尽量还原设计稿结构、贴图和边界，不能默认“根据实际情况二次发挥”；但还原不是机械放大，最终进入 LifeManager 后字体、按钮、卡片和表格密度必须与项目其它主界面匹配，避免巨大化、换行、错位。
- 默认继承范围：TaskManager、Statistics、DailySummary、FocusTimer、Calendar、Notes/JournalLibrary 等所有由 `.figma/*` 或截图驱动的温室拟真页面。
- 反例（不应采用）：只取绿色、圆角和少量装饰图，省略大部分贴图；把视图切换做成普通胶囊按钮；把 1920 设计稿字号原样塞进 App 导致 1180x860 下按钮换行、卡片漂移、列表滚动条占宽。
- 关联模块：TaskManager / Statistics / Figma greenhouse pages / visual QA

- 日期：2026-05
- 偏好类型：文案
- 偏好内容：标题、按钮、选项名称简短直接，避免长句说明。
- 默认继承范围：设置页、卡片标题、浮层标题、导出图标题。
- 反例（不应采用）：在主界面卡片中加入整句解释性副标题。
- 关联模块：UserOptions / DailySummary / TaskManager / FocusTimer

- 日期：2026-05
- 偏好类型：交互
- 偏好内容：切换操作应平滑，避免整页闪烁和重置式 loading。
- 默认继承范围：日期切换、标签切换、视图切换。
- 反例（不应采用）：首屏后每次切换仍触发 page-level spinner。
- 关联模块：DailySummary / TaskManager / Calendar

- 日期：2026-05
- 偏好类型：交互
- 偏好内容：当页面里存在多个短字段、短选项、短输入时，优先横向合并到一行，减少无意义纵向高度和滚动。
- 默认继承范围：录入卡、设置表单、筛选工具栏、轻量弹层。
- 反例（不应采用）：本来只有短标签或短数字输入，却仍然一行只放一个字段，导致卡片过高。
- 关联模块：DietRecord / 全局表单

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：所有大界面和小界面滚动区统一使用 transient scrollbar，轨道透明、不占实际宽度、静止自动隐藏。
- 默认继承范围：页面主滚动区、卡内展开区、下拉长列表、自定义滚动容器。
- 反例（不应采用）：滚动条有底色轨道、一直常驻、挤占内容宽度，或新页面不与 DailySummary 现状统一。
- 关联模块：DietRecord / DailySummary / 全局滚动容器

- 日期：2026-05-23
- 偏好类型：视觉/主题
- 偏好内容：主题强调色可以接管头像占位、背景选择态等低风险交互色，但不要回头影响 FocusTimer 的白色前景文字、文字阴影和专注页材质。
- 默认继承范围：App 侧栏头像占位、FocusTimer 背景选择高亮、后续同类低风险交互强调。
- 反例（不应采用）：把专注时钟主文案、白字、阴影或全屏沉浸层改成随主题变化的普通文字样式。
- 关联模块：App / FocusTimer / ThemeProvider

- 日期：2026-05-29
- 偏好类型：视觉/交互
- 偏好内容：FocusTimer 可读性增强优先采用文字、按钮、图标轻量阴影，以及背景轻微减淡/虚化；专注主卡需要颗粒质感和玻璃效果，但不得使用厚重遮罩导致右侧栏偏移或界面变脏。
- 默认继承范围：FocusTimer 普通温室执行台、全屏沉浸窗、后续专注卡背景图适配。
- 反例（不应采用）：给专注主卡加大面积深色/白色遮罩、重复嵌套按钮背景、用透明图片热区替代真实按钮、让全屏态和普通态控制按钮分裂。
- 关联模块：FocusTimer / FocusControlButtons / FocusTimerPaperScene.css

- 日期：2026-05-29
- 偏好类型：视觉/交互
- 偏好内容：FocusTimer 全屏模式中的“尚未选择专注内容/已选专注内容”位置只允许文字本体阴影，不允许再添加胶囊、玻璃片、卡片或任何承托底板；全屏设置抽屉位于左侧，是一个可收起/展开的横条，只收纳 `背景音设置 / 背景图设置 / 显示设置` 三个横向图标按钮；`退出全屏` 必须单独固定在右上角。
- 默认继承范围：FocusTimer 全屏沉浸窗、后续全屏工具区和可读性修正。
- 反例（不应采用）：在选择内容文案外再包一层半透明壳；把背景音/背景图/显示/退出四个按钮一起塞进同一个抽屉；把设置抽屉放回右上角或改成竖排；用文字简写代替图标按钮。
- 关联模块：FocusTimer / FocusFullscreenScene / FocusTimer.visualContrast.test.tsx

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：涉及 Figma 拟真化重构时，必须优先按设计稿截图和导出结构逐项对位；必要时直接放弃旧卡片复用，不接受为了省事保留通用卡壳导致布局和素材逻辑失真。
- 默认继承范围：DailySummary 及后续类似的高拟真页面换皮、素材化模块重构。
- 反例（不应采用）：把外框素材塞进普通卡片内部、按自己理解自由改排布、为了通用响应式让桌面主卡改成竖排或出现额外留白边框。
- 关联模块：DailySummary / 拟真化页面皮肤

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：历史评审阶段曾允许 `今日专注 / 今日目标 / 明日计划` 分别试木框纸衬、陶土石膏、玻璃温室；该一级外壳试验已被 2026-05-19 的 `.figma/14_122` 规则覆盖，当前六张一级业务卡统一走浅色半透明双层细边框。
- 默认继承范围：DailySummary 当前数字花园二次收口、后续同类高拟真评审版页面。
- 反例（不应采用）：为了省事把六张一级业务卡刷回通用 AntD/Card 圆角卡壳，或让底部石墙/草地被卡片重新压没。
- 关联模块：DailySummary / DailySummaryGardenScene

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：DailySummary 的 Hero 金句保持水平排版，不额外做倾斜/旋转；桌面态六卡四列应紧贴 Hero 下方形成连续舞台；`今日目标` 当前保留“二级玻璃 + 三级陶土内容卡”的内部混合材质，一级外壳跟随 `.figma/14_122` 浅色双边卡。
- 默认继承范围：DailySummary 数字花园页后续所有评审与收口轮次。
- 反例（不应采用）：把金句做成斜体手写感、把六卡整体压到底部留出大块空白、或把 `goals` 内部二级/三级层级刷成单一材质。
- 关联模块：DailySummary / DailySummaryGardenScene

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：当 `goals` 内部的待办清单、项目进度、习惯打卡已经各自做成独立卡块时，它们之间只保留紧凑卡距，不再额外插分割线和大块空白。
- 默认继承范围：DailySummary 的 goals 卡，以及后续类似“卡中卡”结构的拟真化面板。
- 反例（不应采用）：section 自己已有圆角卡边界，却又在卡块之间再加 `Divider`、大 margin 或大片留白。
- 关联模块：DailySummary / goals card

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：历史窗框方案里木头只能负责外圈边框；2026-05-19 之后当前 `.figma/14_122` 收口版不再采用一级木框，一级外壳改为浅色半透明双层细边框，内部玻璃/陶土层级继续保留。
- 默认继承范围：DailySummary 的历史 `goals` 混合材质卡；当前仅继承“不要让内部层级退化为实体单层卡”的约束。
- 反例（不应采用）：把木纹继续铺到卡片中心区域，或用一层实体渐变内衬把舞台背景完全遮掉，结果看起来像厚木板卡片而不是窗户。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：玻璃层不能只剩“很淡的一层透明色”；要能明确看出材质本身，尤其边缘高光、侧边折射、顶部 specular 和中心平面应有层次差异。
- 默认继承范围：DailySummary 的 `goals` / `tomorrow` 玻璃卡，以及后续所有玻璃或液态玻璃风格面板。
- 反例（不应采用）：透明度高到几乎看不出玻璃存在，或者整块玻璃从边到中间完全一个平面、没有边缘质感。
- 关联模块：DailySummary / DailySummaryGardenScene / glass panels

- 日期：2026-06-25
- 偏好类型：视觉/交互
- 偏好内容：每日总结和周历面板可以作为同一组温室花园背景实验页，共享新版温室背景；主界面切换时背景不应整体刷新，应该保持背景稳定，只让卡片和业务内容淡出淡入。
- 默认继承范围：DailySummary / Calendar / WeekView 的当前温室背景实验组；其它主界面暂不自动跟随。
- 反例（不应采用）：把所有已完成皮肤重构的主界面背景一次性改成新版；让每日总结和周历各自重新渲染背景导致切换闪动；把周历任务条目整体改成透明玻璃。
- 关联模块：App Shell / DailySummary / Calendar / WeekView

- 日期：2026-06-26
- 偏好类型：视觉/交互
- 偏好内容：主界面玻璃卡片不能只是高透明半透明底，必须优先保证文字、数字、按钮和滚动内容可读；玻璃感应更多来自厚度、边界扭曲光效、内高光、表面光泽和局部折射，而不是把整张卡做得很透。若目标是接近苹果式厚玻璃块，必须优先评估真实组件库或素材路线，不能只靠 CSS 半透明和水汽纹理。
- 默认继承范围：DailySummary / Calendar / WeekView 等主界面主卡材质试验；弹窗玻璃仍可更湿润、更透明，但不能直接照搬到信息密集主卡。
- 反例（不应采用）：把弹窗凝露玻璃原样套到所有主卡；用高透明度和水汽素材覆盖内容区导致文字发糊；未经过样例卡比较就全页统一改材质；把边缘折射藏在几条淡线里却声称已经有明显玻璃光效。
- 关联模块：DailySummary / DailySummaryGardenScene / Calendar / WeekView / glass material experiments

- 日期：2026-06-26
- 偏好类型：视觉/交互
- 偏好内容：周历工具栏和周视图主面板可以复用 DailySummary 已确认的黄白 / 浅绿温室玻璃壳、边缘高光、角部光泽、错位凝露取样和小控件涟漪反馈；课程块、任务块、全天事项条目仍保持可读内容块，不整体玻璃化。
- 默认继承范围：Calendar / WeekView 的当前温室背景实验组，以及后续从 DailySummary 主卡材质向周历扩展的同类工作。
- 反例（不应采用）：把课程块、任务块、全天事项条目接入凝露变量或大面积 `backdrop-filter`；把周历主面板做成中性灰雾板；只调整透明度却不做边缘、角部、顶部高光和不同纹理取样。
- 关联模块：Calendar / WeekView / greenhouse.css / glass material hierarchy / click feedback

- 日期：2026-06-27
- 偏好类型：视觉/交互
- 偏好内容：笔记/日记可加入每日总结、周历、任务管理共享新版温室背景；主工作台壳层、顶部工具区、侧栏、编辑器外壳和小控件可使用黄白 / 浅绿温室玻璃材质，并保留错位凝露取样、边缘高光和小控件按压反馈。
- 默认继承范围：Notes / JournalLibrary 主界面温室场景，以及后续同类温室工作台页面。
- 反例（不应采用）：让 Notes/Journals 继续自绘旧背景导致跨共享页面切换时底图刷新；把文件树行、搜索结果、编辑器正文和日记条目整体玻璃化；为了视觉统一合并 Notes 文件系统工作区与 JournalLibrary 日记镜像数据边界。
- 关联模块：Notes / JournalLibrary / App shared greenhouse background / notes.css

- 日期：2026-06-27
- 偏好类型：视觉/防复犯
- 偏好内容：共享温室背景页不得在 App 视口、Notes/Journals 场景根或 TaskManager 场景根上叠加页面级左右白色渐变或整屏白雾；背景图应保持自身色彩和空间感，提亮、玻璃反光和浅色雾面只能放在卡片、工具条、小控件等局部材质层。
- 默认继承范围：DailySummary / Calendar / WeekView / TaskManager / Notes / JournalLibrary 等共享新版温室背景主界面。
- 反例（不应采用）：在 `.lm-page-viewport--shared-greenhouse::after`、`.notes-root.notes-figma-scene::before` 或 `.task-manager-figma-scene__shade` 上加 `rgba(255,255,255,...)` 左右渐变；让 Notes / JournalLibrary 根节点继续带 `greenhouse-workspace`，触发 `greenhouse.css` 的 `::before` 额外绘制一层 `garden-ground.png` 和 `::after` 页面级浅色渐变，导致背景两侧发白或像叠了原版残留背景图。
- 关联模块：App shared greenhouse background / Notes / JournalLibrary / TaskManager / index.css / notes.css / TaskManagerScene.css

- 日期：2026-06-27
- 偏好类型：视觉/交互/防复犯
- 偏好内容：普通专注时钟主界面可以加入每日总结、周历、任务管理、笔记/日记共享新版温室背景和黄白 / 浅绿主卡玻璃材质；用户选择的专注背景只作用于右侧计时氛围窗和全屏沉浸窗，不再承担整页主背景。
- 默认继承范围：FocusTimer 普通主界面、App shared greenhouse background、Focus visual QA。
- 反例（不应采用）：让 `FocusTimerPaperScene` 继续绘制旧整页背景导致叠底图；把 Focus 全屏沉浸模式或悬浮窗强行改成普通主界面玻璃风格；把任务/习惯行、最近专注记录、成就条目整体接入凝露变量或大面积 `backdrop-filter`。
- 关联模块：FocusTimer / FocusTimerPaperScene / FocusMainCard / FocusFullscreenScene / FocusControlButtons / App shared greenhouse background

- 日期：2026-06-27
- 偏好类型：视觉/交互/防复犯
- 偏好内容：数据统计普通主界面可以加入每日总结、周历、任务管理、笔记/日记、专注时钟共享新版温室背景；统计工作台、顶部工具区、分类 / 区间控件、指标卡、图表卡、摘要带、项目 / 记录分栏外壳可使用黄白 / 浅绿温室玻璃材质，并保留错位凝露取样、边缘高光和小控件按压反馈。
- 默认继承范围：Statistics 普通主界面、App shared greenhouse background、Statistics visual QA。
- 反例（不应采用）：让 `StatisticsScene` 继续绘制旧统计整页背景导致叠底图；把图表绘图区、指标数字、图例、项目行、进度记录行、影响因素行、热力图格子整体接入凝露变量或大面积 `backdrop-filter`；为了视觉统一改统计计算、范围筛选、横向分页或导出逻辑。
- 关联模块：Statistics / StatisticsScene / StatisticsScene.css / figma-greenhouse visual QA / App shared greenhouse background

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：`goals` 的材质层级按“三层”理解：一级主卡跟随 `.figma/14_122` 浅色半透明双边外壳，二级 `section` 走玻璃托盘，只有具体任务/习惯等三级条目继续保留陶土。
- 默认继承范围：DailySummary 的 `goals` 面板，以及后续类似“卡中卡中卡”的拟真化结构。
- 反例（不应采用）：把二级 `section` 继续做成陶土大卡，导致二级和三级材质混在一起、层级不清。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card

- 日期：2026-05-19
- 偏好类型：视觉
- 偏好内容：DailySummary 按 `.figma/14_122` 收口时，只把一级业务卡外壳改成新版浅色半透明双层细边框；当前二级玻璃卡和三级陶土内容条目可以保留，不要为了统一一级外壳把内部层级也刷掉。
- 默认继承范围：DailySummary 六卡数字花园舞台，以及后续同类拟真卡片层级调整。
- 反例（不应采用）：把 `goals` 的二级玻璃 section 改回普通浅色块，或把任务/习惯/计划等三级陶土条目重新刷成玻璃/白底卡。
- 关联模块：DailySummary / DailySummaryGardenScene / material hierarchy

- 日期：2026-05-19
- 偏好类型：组件使用
- 偏好内容：AntD 可以用于实现相同效果的标准控件，如 Button、Tooltip、Tag、Progress、Checkbox 等；但 DailySummary 一级拟真外壳需按 Figma 自定义 CSS 实现，不用 AntD `Card` 替代。
- 默认继承范围：DailySummary 设计稿落地与拟真化页面卡片外壳。
- 反例（不应采用）：为了省事把一级浅色双边外壳直接换成 AntD Card，导致边框、透明度、内圈和植物装饰无法贴近设计稿。
- 关联模块：DailySummary / AntD / DailySummaryGardenScene

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：木框应呈现偏哑光、纤维感明显的木材质地，而不是带镜面反光和黄铜感的金属边框。
- 默认继承范围：DailySummary 当前木框卡，以及后续所有木框/木牌类拟真化组件。
- 反例（不应采用）：使用过于平滑的金黄渐变和连续高光，导致边框看起来像铜、黄铜或镀金金属。
- 关联模块：DailySummary / DailySummaryGardenScene / wood frame

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：木框不能只有“棕色”这一层信息；必须能看到木材特有的纵向纤维、深浅木纹和局部节疤/色带，否则即使不金属，也会退化成纯色边框。
- 默认继承范围：DailySummary 当前木框卡，以及后续所有木材拟真化边框、木牌和木托盘。
- 反例（不应采用）：只是把金属亮边压暗，最后剩下一圈均匀棕色边框，看不出任何木纹结构。
- 关联模块：DailySummary / DailySummaryGardenScene / wood frame

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：当一级主窗面和二级玻璃卡同时存在时，二级卡必须更像“浮在主窗面上的托盘”，要通过更实一点的乳白玻璃底、更明显的外阴影和内圈边框拉开层级，而不是与一级面板几乎融成一层。
- 默认继承范围：DailySummary 的 `goals` 二级卡，以及后续类似的玻璃套玻璃拟真化结构。
- 反例（不应采用）：一级和二级都使用接近同一透明度、同一边线和同一阴影，导致用户几乎看不出层级关系。
- 关联模块：DailySummary / DailySummaryGardenScene / nested glass cards

- 日期：2026-05
- 偏好类型：交互
- 偏好内容：卡内 transient scrollbar 不能通过实体宽度把内容区挤窄；若滚动条仍占宽导致内容整体左偏，必须在局部容器层做补偿，而不是让用户承受肉眼可见的偏移。
- 默认继承范围：DailySummary 当前卡内滚动区，以及后续所有拟真化页面的内滚动容器。
- 反例（不应采用）：滚动条一出现，卡内二三级卡整体向左缩，和标题区或外框中心线明显错位。
- 关联模块：DailySummary / transient scrollbar / goals card / tomorrow card

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：最外层标题栏和内容区之间必须有明确分界；在高透明玻璃背景里，不能只放一条若隐若现的细线，至少要通过更清晰的亮边、阴影或间距把这两层分开。
- 默认继承范围：DailySummary 当前外层玻璃卡，以及后续所有透明标题栏 + 内容区结构。
- 反例（不应采用）：标题栏和内容区在视觉上融成一片，用户看不出标题结束、内容开始的界线。
- 关联模块：DailySummary / goals card / tomorrow card / glass header

- 日期：2026-05
- 偏好类型：视觉
- 偏好内容：若卡内需要滚动，滚动内容必须被限制在与玻璃窗面一致的真实边界内；不能为了放出阴影就让内容越过最下方边框，也不能再引入一个肉眼可见的内层壳去截断阴影。
- 默认继承范围：DailySummary 当前 scroll panel，以及后续所有带拟真外框的卡内滚动区域。
- 反例（不应采用）：滚到下方时内容或阴影直接越过外层底边；或者虽然没越界，但出现明显的第二道裁切边界，把阴影硬切断。
- 关联模块：DailySummary / goals card / tomorrow card / scroll body

- 日期：2026-05
- 偏好类型：交互
- 偏好内容：在当前这类 DailySummary 细节收口轮次里，不要每次小改后都自动跑测试；只有用户明确说“跑”时再执行测试/构建/启动验证。
- 默认继承范围：当前会话后续的 DailySummary 细节样式调整与同类高频视觉微调回合。
- 反例（不应采用）：每改一次玻璃、边框、间距、材质就自动跑一轮 `lint/test/build/dev`，打断设计收口节奏。
- 关联模块：DailySummary / 协作流程

- 日期：2026-06-06
- 偏好类型：协作 / Git
- 偏好内容：提交频次不要过高；除计划文档等天然独立切片外，默认在较完整、可验证的功能阶段、一组强相关改动、或一个完整 bug 修复闭环完成后再提交。
- 默认继承范围：本仓库后续所有代码开发、bug 修复、文档同步和收尾提交。
- 反例（不应采用）：完成一个原子步骤、少量文件变化、或单个小型测试刚通过就立即提交，导致提交噪声过多且回滚粒度过碎。
- 关联模块：Git workflow / 全局协作规则

- 日期：2026-10-12
- 偏好类型：交互
- 偏好内容：AI 助手的「连接测试」不得作为对话 / 解析 / 陪跑 / 复盘的强制前置条件；配置可用就直接发请求，失败把服务商或预检的真实错误作为助手消息自然展示，不再用「先完成连接测试。」这类本地拦截提示替代真实反馈。
- 默认继承范围：AI 助手所有发送入口及后续新增的 AI 交互入口；验证记录仅作参考信息（能力徽章、设置页展示），不得用于阻断发送。
- 反例（不应采用）：以「未验证 / 配置漂移 / 最近一次测试失败」为由在本地拦截发送；或因缺少验证记录而静默降级流式等能力。
- 关联模块：AI 助手 / 连接测试门槛（见 `docs/plans/2026-10-12-ai-assistant-connection-gate-removal-plan.md`）

- 日期：2026-12-17
- 偏好类型：交互 / 业务逻辑（全界面排查 16 项拍板）
- 偏好内容：
  1. 首页日记放大弹窗保留实时自动保存，底部改为单个「关闭」按钮。
  2. 任务管理四象限视图跟随「显示已完成」开关，与列表一致。
  3. 已达标 100% 项目不允许直接点回未完成，提示先调低进度或调大目标。
  4. 周历未配置学期时默认课程每周生效，四处统计与空档避让保持统一；跨午夜任务自动拆成两段展示；当天排满提示不强行写入。
  5. 日记库对已有正文日记套用模板时弹窗三选一（覆盖 / 追加到末尾 / 取消）。
  6. 睡眠快速调节保持夜间区间，超出时段走「完整编辑」；重要日子全天按日历天、精确时刻不足 24h 显示小时分钟。
  7. 专注补录/详情结束早于开始默认报错需勾选「跨午夜」才放行；跨午夜编辑只改当前段；未开始前允许打开悬浮窗并同步选区与预设。
  8. 统计多日睡眠/饮水柱图按日均展示，自定义区间限制最多 365 天；AI 无痕模式彻底不留本地历史会话与草稿。
  9. 「新的一天（`dayStartHour`）」全站统一算逻辑今天，包含专注跨夜切分边界、习惯、饮食、日记库新建今日与明日计划。
- 默认继承范围：全站所有 14 个界面模块与公共日期/状态规则。
- 关联模块：全站 14 个界面 / `src/utils/logicalDate.ts` / `docs/plans/2026-12-17-full-ui-bug-audit-remediation-plan.md`

- 日期：2027-01-01
- 偏好类型：视觉 / 交互（滚动条无割裂悬浮规范）
- 偏好内容：严禁给滚动条单独切一块固定横向宽度或常驻轨道槽（包括 `scrollbar-gutter: stable` 与占位式滚动槽），以免和纸面整体产生明显割裂感。统一采用无割裂极细悬浮滚动条：取消“鼠标划过容器任意位置即弹出”，仅在真正滚动/滚轮或光标移入容器最右侧（底边）极窄边缘带时显现；纯滚动显现时保持滑块不拦截按钮点击；收窄滑条宽度与热区，业务页仅通过借用既有列间/卡片自然留白并清零多余微滚和嵌套滚动消除遮挡。
- 默认继承范围：全站所有滚动容器与 `GlobalOverlayScrollbars` 全局悬浮滚动条引擎。
- 反例（不应采用）：给列表、周历网格、卡片或弹窗右侧切出独立灰槽/固定宽度通道专门放滚动条；或鼠标仅在内容区移动就弹出宽滑轨压住勾选框与按钮。
- 关联模块：`src/components/GlobalOverlayScrollbars.tsx` / `src/utils/overlayScrollbarEngine.ts` / `src/styles/overlay-scrollbars.css` / `docs/plans/2027-01-01-frontend-audit-remediation-and-ai-ux-refactor-plan.md`

## 7.4 关键对话记录（初始）

- 日期：2026-08-20
- 对话类型：关键修改 / 关键约束 / 关键偏好
- 对话摘要：用户确认喜欢数据统计顶部滑动互斥按钮样式，要求排查并统一其他界面的同类互斥按钮；同时明确任务管理顶部视图切换、专注页“今日目标”Tab、统计页进度统计筛选暂不做；弹窗/表单里的互斥选项要改，但必须保留整体弹窗玻璃与水雾质感；不建议强行套用滑动按钮的位置不改。
- 落地动作：将任务日历月/年、专注设置面板、任务/进度/习惯/设置/饮食/课程等弹窗表单互斥选项替换为 `GreenhouseSegmentedControl`；在 `GreenhouseModal.css` 增加弹窗内玻璃水雾适配；记录两条后续开发事项（统计页样式收敛、共享组件 disabled 支持）。
- 后续约束：带禁用态且共享组件尚未支持 disabled 的位置（任务管理筛选、专注内容选择）本轮不强改，等后续组件能力补齐后再替换；统计页手写胶囊与共享组件统一、`GreenhouseSegmentedControl` 增加 disabled 支持作为后续开发内容。
- 关联模块：GreenhouseSegmentedControl / Statistics / TaskManager / FocusTimer / GreenhouseModal / 弹窗表单

- 日期：2026-06-27
- 对话类型：关键修改 / 扩展约束
- 对话摘要：用户要求把新版背景图、新版卡片材质、新版下端对齐逻辑和新版页面切换方式扩展统一到笔记日记界面。
- 落地动作：Notes / JournalLibrary 接入 App 共享新版温室背景和慢速淡入淡出切换；场景根不再绘制旧 Notes 私有背景；壳层、顶部工具区、侧栏、编辑器外壳和小控件做温室玻璃增强；底部留位复用 `--greenhouse-stone-top-offset`。
- 后续约束：文件树行、搜索结果、编辑器正文和日记内容块保持清晰内容块，不接入凝露变量或整面 `backdrop-filter`；不得把 Notes 文件系统工作区和 JournalLibrary lowdb `journals` 镜像边界合并；不得为了视觉统一改保存、搜索、导入导出或日记回写逻辑。
- 关联模块：App / Notes / JournalLibrary / shared greenhouse transition / notes.css

- 日期：2026-06-27
- 对话类型：关键修改 / 扩展约束
- 对话摘要：用户要求将任务管理界面统一到每日总结 / 周历新版温室主界面体系：共享新版温室背景、共享慢速淡入淡出切换、下端按每日总结同一石墙上沿逻辑对齐，并把确认后的黄白 / 浅绿玻璃材质扩展到任务管理。
- 落地动作：任务管理加入 App 共享温室背景组；`TaskManagerScene` 不再绘制旧任务管理独立背景图；工作台外壳、顶部工具区、视图面板、小控件、看板列、四象限格、日历外层、甘特外层、进度分栏使用温室玻璃壳 / 玻璃托盘；底部留位复用 `--greenhouse-stone-top-offset`。
- 后续约束：任务管理材质范围默认到“分区”为止，具体任务行、看板任务卡、四象限任务卡、日历小任务、甘特任务条、进度项目条目仍保持清晰内容块，不接入凝露变量或整面 `backdrop-filter`；不得恢复旧任务管理独立背景图，不得新增横向状态筛选条，不得破坏任务管理业务滚动白名单和拖拽结构。
- 关联模块：App / TaskManager / TaskManagerScene / taskManagerScrollContracts / figma-greenhouse visual QA / shared greenhouse background

- 日期：2026-06-26
- 对话类型：关键修改 / 扩展约束
- 对话摘要：用户确认 DailySummary 六张主卡的新样式没有问题后，要求把这次确认的新样式应用到周历界面中。
- 落地动作：周历继续复用共享温室背景；`greenhouse.css` 将 DailySummary 已确认的黄白 / 浅绿温室玻璃主壳、边缘与角部高光、差异化凝露纹理取样、小控件按压 / 涟漪反馈应用到 Calendar 工具栏和 WeekView 主面板；课程块、任务块、全天事项条目只保留内容块可读材质，不接入凝露变量或整面模糊。
- 后续约束：后续再从 DailySummary 向 Calendar / WeekView 扩展主卡材质时，默认沿用“主壳暖色玻璃 + 边缘体积 + 小控件强反馈 + 内容条目不玻璃化”的分层策略；不得把周历课程 / 任务条目刷成透明玻璃，也不得使用整卡灰色雾化组件路线。
- 关联模块：DailySummary / Calendar / WeekView / greenhouse.css / glass material hierarchy

- 日期：2026-06-25
- 对话类型：关键修改 / 关键约束 / 关键偏好
- 对话摘要：用户确认新版温室背景放入每日总结后效果可接受，但其它界面暂时不改；接着要求周历面板材质升级为当前玻璃质感，每日总结和周历共享新版背景，并且两个页面切换时背景保持不刷新，只让界面元素切换；周历下方需按每日总结同一石墙上沿逻辑对齐。
- 落地动作：将每日总结和周历纳入 App 共享背景实验组，周历根层移除旧背景图，周历工具栏和主周历面板增强为凝露玻璃材质，周历底部留位复用每日总结石墙 offset。
- 后续约束：其它主界面背景暂不改；后续调整 Calendar 石墙对齐必须以 DailySummary 样板为准；共享背景切换不得通过两个页面各自绘制背景来伪装；周历任务、课程和全天事项条目仍保持清晰内容块，不整体玻璃化。
- 关联模块：App Shell / DailySummary / Calendar / WeekView

- 日期：2026-06-25
- 对话类型：关键错误 / 关键约束 / 防复犯
- 对话摘要：用户指出首次进入软件加载缓慢且卡顿，尤其每日总结与周历面板切换时中间会出现加载转圈，切换不连贯且动画过渡太快；随后明确希望两个界面切换之间不要出现加载转圈，动画过渡更缓慢自然，同时首次进入软件的加载问题也要解决。
- 落地动作：普通应用入口不再懒加载主 App，默认首页 DailySummary 不再走懒加载首屏路径；DailySummary 初始数据等待不再返回居中 `PageLoadingState`；每日总结和周历共享温室页面切换使用空占位并预加载周历模块，共享内容层淡入动画放慢。
- 后续约束：每日总结作为默认首页属于首屏关键路径，不得轻易恢复为普通懒加载页面；每日总结和周历共享温室场景之间切换不得出现居中加载转圈，背景必须保持稳定，业务内容只做自然淡入淡出；若未来需要加载反馈，应使用不抢画面的场景内骨架或局部占位，而不是整页居中转圈。
- 关联模块：main.tsx / App / DailySummary / Calendar / shared greenhouse background / PageLoadingState

- 日期：2026-06-25
- 对话类型：关键纠偏 / 关键偏好 / 防复犯
- 对话摘要：用户继续指出每日总结与周历共享温室场景切换时，页面出现速度相对页面消失速度仍偏快，出现动画需要继续放慢；随后又指出分段渐显会产生三段顿挫，并且入场结束后还会再次触发一次淡入，正确效果应只有一次连续流畅渐入。
- 落地动作：共享温室页面退场保持 900ms，入场延长到 1800ms；共享温室内容层空闲态关闭默认动画，只在 `entering` 状态播放一次连续 `from -> to` 入场关键帧，避免状态回到稳定态后再次淡入。
- 后续约束：后续调整每日总结与周历共享温室页面换场时，入场必须明显慢于退场；不得使用多段透明度节点制造顿挫，也不得让共享温室层在空闲态继承通用页面默认淡入动画；测试应保留入场时长、空闲态无动画和单次连续入场合同。
- 关联模块：App / src/index.css / shared greenhouse background / DailySummary / Calendar

- 日期：2026-06-26
- 对话类型：关键修改 / 关键偏好 / 材质试验
- 对话摘要：用户指出当前主界面玻璃卡片透明度偏大，内容看不清，且与苹果式厚玻璃块的理解有差距；要求搜索前端资料并规划多个方案，随后指定用 A/B/D 三个方案分别改每日总结三张卡作为实际样例比较。
- 落地动作：本轮将 `今日饮食` 作为 A 方案厚乳化玻璃样例，`今日目标` 作为 B 方案轻量边缘折射样例，`昨夜睡眠` 作为 D 方案本地液态玻璃组件样例；三者只用于 DailySummary 内部路线比较，不扩散全页。
- 后续约束：主界面玻璃材质统一前必须先看样例卡的实际观感；优先选择可读性和体积感兼顾的方案，不能因为弹窗玻璃有效就直接照搬到所有主卡；本对话后续不运行 `npm run dev`。
- 关联模块：DailySummary / DailySummaryGardenScene / DailySummaryLiquidGlassLayer / glass material experiments

- 日期：2026-06-22
- 对话类型：关键错误 / 关键纠偏 / 关键约束
- 对话摘要：用户指出本轮温室花园大弹窗换肤澄清里再次使用了未解释英文术语，尤其是 `Portal 层`，而历史对话和问题记录中已经明确要求禁止这种表达，必须用中文大白话说明。用户进一步指出这不是临时记录一下的问题，而是本应被避免的重复错误，应先查相关文档。
- 落地动作：确认历史文档 `docs/plans/2026-06-11-task-statistics-ui-question-log.md` 第 43 轮、`docs/plans/2026-06-20-task-manager-figma-ui-update-plan.md` 和 `docs/plans/2026-06-20-statistics-figma-ui-update-plan.md` 已记录术语约束；将该约束提升到本文件的通用沟通规则，并补充误改踩坑和用户偏好台账。
- 后续约束：后续所有需求澄清和计划说明必须先用中文大白话描述界面对象和用户行为，再视需要补代码术语；遇到用户指出重复错误时，先查已有文档和台账，不得只做当前会话临时备注。
- 关联模块：全局沟通 / GreenhouseModal / TaskManager / Statistics / docs/plans

- 日期：2026-06-21
- 对话类型：关键修改 / 关键错误 / 关键约束
- 对话摘要：用户要求继续修复任务管理多个视图细节：看板和四象限标题栏去除黄色材质并改为列表同款半透明材质；日历标题栏吸顶且上方不羽化；甘特图去除“当前范围暂无任务”提示；进度视图去除整体主卡上方羽化并下沉到左右栏内部，右栏“记录流”标题吸顶；主界面 top-band 与主卡间隙的模糊底不能断开；四象限拖拽过程中不能卡顿或丢失拖拽态显示。
- 落地动作：新增 `2026-06-21-task-manager-view-detail-polish-plan.md`，按组件结构、CSS 层级、拖拽交互隔离、组件测试和视觉 QA 拆分实施。
- 后续约束：后续改任务管理业务滚动时，固定标题栏默认不进入 mask 羽化层；空数据表格类视图默认保留结构但不额外叠提示文案，除非用户明确要求；Draggable 不应让按钮/Popover/Tooltip 区域也承担 drag handle。
- 关联模块：TaskManager / Kanban / Quadrant / Calendar / Gantt / Progress / visual QA

- 日期：2026-06-21
- 对话类型：关键错误 / 关键纠偏 / 复盘结论
- 对话摘要：用户确认任务管理顶部视图切换边界这次才真正改对，并要求清排查前几次反复修改仍未奏效的原因。复盘结论是：前几轮把问题误判为 CSS 偏移、按钮对齐、active 下划线或 top-line 坐标问题，实际根因是左侧 Figma SVG 内部描边和右侧独立横线分离绘制，导致 DOM 几何对齐但视觉边界仍不同源。
- 落地动作：在 `2026-06-21-task-statistics-ui-detail-fix-plan.md` 追加 `10.7 顶部视图切换反复修复失败复盘`，记录根因、失败链路、错误假设、验证盲区、最终有效修法和后续强制 Gate；在误改踩坑台账中强化 `task-manager-top-boundary` 统一绘制、旧 top-line 禁止复活、连续两次偏移修复失败后必须改查 source of truth 的规则。
- 后续约束：后续高拟真 UI 出现“测试通过但截图仍错层”时，不能继续堆 magic number；必须优先检查绘制 source of truth、SVG 内部 path / stroke、父级裁切和真实截图像素基准。连续边界、连体槽、外让位弧线默认需要统一绘制，不得拆成多个独立可见元素后靠位置拼接。
- 关联模块：TaskManager / TaskManagerScene / TaskManagerViewSwitch / visual QA / Figma `.figma/45_240`

- 日期：2026-06-21
- 对话类型：关键错误 / 关键纠偏 / 关键约束
- 对话摘要：用户通过截图指出任务管理和数据统计二次偏差：统计顶部胶囊阴影被裁切；任务管理主卡左藤蔓仍被边界裁掉；顶部视图切换底边与右侧线不齐、按钮分布不均、进度按钮压到外弧、文字图标偏上；列表字段需要拖拽改列宽且进度列默认更窄；筛选按钮箭头应随开合旋转。
- 落地动作：将这些反馈追加到 `2026-06-21-task-statistics-ui-detail-fix-plan.md` 的二次强制 Gate，并在任务管理 / 数据统计组件、CSS、测试和视觉 QA 中补合同。
- 后续约束：后续修高拟真 UI 时，不能只看 DOM 是否有装饰或 SVG 是否存在，必须检查真实可视边界、父级 overflow、按钮几何、动效状态和可交互行为；列表列宽这类新交互默认先做会话内状态，除非用户明确要求持久化。
- 关联模块：TaskManager / Statistics / Figma greenhouse visual QA

- 日期：2026-06-20
- 对话类型：关键错误 / 关键纠偏 / 关键约束
- 对话摘要：用户指出任务管理 Figma 高拟真实现严重偏离设计稿：任务名称应为绿色文字且无丑陋边框底色，每行左侧植物图标、列表卡左上/右上藤蔓贴图、顶部连片视图切换、今日任务进度框都缺失；页内自造“任务管理”大标题、图标、副标题和顶部大空隙不属于设计稿；滚动条不能占据横向空间；看板红色数字徽标不符合主题；顶部工具区和下方主卡应分离。用户进一步明确 Figma 不是“仅供参考”，要求尽量还原，装饰贴图默认不得丢弃。
- 落地动作：新增任务管理 Figma 高拟真返工计划，按 `.figma/45_240` 建立元素账本；返工场景层级、连片视图切换、今日任务进度、列表自建 grid、任务行植物图和主卡装饰；加严组件测试与视觉 QA；将本次错误写入误改台账和硬性例外台账。
- 后续约束：后续凡是 Figma 高拟真任务，不能把设计稿当作可自由二次发挥的风格参考；不得用通用 shell、AntD Card/Table、胶囊按钮、渐变或纯 CSS 近似替代关键贴图素材；任何省略素材都必须先得到用户确认。任务管理仅有一个明确例外：不做横向状态切换条，筛选继续放在筛选小框。
- 关联模块：TaskManager / Figma `.figma/45_240` / Guardrails / visual QA

- 日期：2026-06-06
- 对话类型：关键错误 / 关键修改
- 对话摘要：用户指出专注悬浮窗加圆角后仍有白色背景区域，切换版式或缩小窗口时白底会露出；横条状态下圆环内时间和状态文字不居中，底部按钮应移到文字右侧；同时要求支持悬浮窗横向宽度和竖向高度设置，并让内容随尺寸响应式重排且保留最大/最小限制。
- 落地动作：新增 `focusFloatingWindow.display.width/height` 本地偏好，主进程按实际尺寸创建/调整窗口并重新 clamp bounds；renderer 入口提前添加专用 class，CSS 让 `html/body/#root/main` 填满视口且无外层白底；横条、窄高和标准布局由实际尺寸推导，横条按钮右置，窄高任务名和按钮下移。
- 后续约束：后续调整专注悬浮窗时，不能只改卡片本体圆角或预设名称；必须同时检查 Electron `transparent:false/backgroundColor/thickFrame`、入口层 class、全局 CSS 根背景、悬浮窗 CSS、实际窗口尺寸、响应式布局推导、长任务名滚动和 `focusFloatingWindow.display` 本地存储边界。
- 关联模块：FocusTimer / focus floating window / FocusFloatingWindowApp / focusFloatingDisplaySettings / electron main/preload

- 日期：2026-06-06
- 对话类型：关键错误 / 关键约束
- 对话摘要：用户继续指出悬浮窗尺寸控制逻辑和响应式逻辑不正确：悬浮窗不能在桌面边缘用鼠标拖拽调整宽高；显示设置里的宽高 Slider 无论怎么拖都只会增加且回不去；宽高变化后布局没有明显变化，元素不缩放，时间文字会被裁切。
- 落地动作：补充主进程窗口尺寸锁定、设置面板 draft Slider、过期 IPC 响应丢弃、实际尺寸驱动的响应式 metrics 和长时间文本安全字号；定向测试覆盖 Electron 窗口参数、滑块回退、stale 响应、`bar/stack/standard` 排版和主时间不裁切。
- 后续约束：此条中的“桌面边缘不可缩放”是同日早前旧合同，已被后续“允许边缘缩放”新合同覆盖；其余约束继续有效：设置中可增可减、元素随实际宽高重排和缩放、长真实时钟不裁切，不能只通过 CSS class 名称或 preset 名称判断响应式完成。
- 关联模块：FocusTimer / focus floating window / FocusFloatingWindowApp / FocusTimerDisplayPanel / useFocusFloatingDisplaySettings / electron focusFloatingWindow

- 日期：2026-06-06
- 对话类型：关键错误 / 关键修改
- 对话摘要：用户指出在特定悬浮窗宽高下，计时圆环、任务名和两个按钮分别位于三行时，下方按钮会被裁切；窗口继续加大后元素没有随着整体放大；并确认悬浮窗应允许通过桌面边缘拖拽改变窗口大小。
- 落地动作：覆盖上一轮“不可边缘缩放”的旧合同，改为用户可通过悬浮窗边缘与四角拖拽调整尺寸；该条最初曾误写为 `thickFrame:false`，已被 2026-06-07 用户反馈覆盖。当前合同为 `BrowserWindow` 使用非透明、无边框、`resizable:true`、`thickFrame:true`、`roundedCorners:true` 与全局 min/max 限制，让 Windows 原生边缘负责真实 resize；renderer 继续负责预算化 metrics，但不再负责自定义移动或自绘 8 向贴边 resize 热区。安装版稳定性修复后，拖动交给整卡 `-webkit-app-region: drag`，缩放交给原生窗口边缘，`resize/resized` 事件由主进程低频回写最终尺寸，stack 三行布局不得超过窗口高度。
- 后续约束：后续凡是调整专注悬浮窗尺寸、版式或时间文字，都必须验证“边缘可缩放但受限且持久化、设置面板与边缘 resize 尺寸同步、renderer 不在 pointermove 中高频调用窗口 IPC、三行 stack 不裁切、大尺寸元素明显放大、横条按钮右置、长真实时钟不裁切、无白底和圆角正常”。
- 关联模块：FocusTimer / focus floating window / FocusFloatingWindowApp / FocusTimerDisplayPanel / useFocusFloatingDisplaySettings / electron focusFloatingWindow

- 日期：2026-05
- 对话类型：关键错误
- 对话摘要：如果用户在对话中指出“改错、效果不理想、方向不正确”，不能只在当前回复中修正，还要把可复用的信息沉淀进台账。
- 落地动作：根据内容回填误改踩坑、用户硬性例外、用户偏好，必要时补一条关键对话记录。
- 后续约束：后续继续开发或排查时，先查统一台账，再决定是否沿用旧实现。
- 关联模块：全局规则 / docs/ai

- 日期：2026-05
- 对话类型：关键偏好
- 对话摘要：用户再次强调，不能形成“最小实现、最小补丁”的默认修改习惯；打补丁前必须先思考是否存在改动面更大但更稳妥的方法。
- 落地动作：把“方案级比较优先于直接补丁”写入 AGENTS、Guardrails、Workflows、Codex 入口说明。
- 后续约束：后续新增功能或修 bug 时，先比较局部补丁路线与结构性重构路线，再决定实际实施方案。
- 关联模块：全局规则 / docs/ai

- 日期：2026-05
- 对话类型：关键错误
- 对话摘要：用户指出睡眠记录弹窗存在布局与滚动回归，且保存链路在空输入和已输入场景都出现异常体验（可误触保存或保存后不留存）。
- 落地动作：修复睡眠弹窗的输入判定、滚动边界和高度策略；新增回归测试覆盖“空输入禁保存”“健康页全局 AI 上下文日期一致性”“AI 睡眠写入不清空本地午睡/标签”。
- 后续约束：凡是涉及 Modal 初始化回填 + 表单变更监听的场景，必须验证系统回填不会误触“用户已编辑”状态，并同步检查滚动条符合 transient scrollbar 基线。
- 关联模块：SleepRecordModal / App AI Navigation / AIAssistant Commands

- 日期：2026-05
- 对话类型：关键错误
- 对话摘要：用户连续指出 DailySummary 数字花园页与设计稿差距很大，核心问题包括主内容区与真实窗口内容区不一致、四主卡桌面态仍会换列或整页滚动、今日记录外框素材用法错误、Hero 图未满铺裁切、底部地面素材未稳定锚定。
- 落地动作：把 DailySummary 调整为桌面固定四主卡横排舞台；压缩 Hero 高度；将睡眠/饮食信息改为 Hero 胶囊与主卡内嵌微模块；收束滚动到卡内长内容区；补充针对新舞台结构的定向测试。
- 后续约束：后续再改该页时，必须先对照 Figma 截图核验素材位置和内容区边界，再决定实现方式；不得为了通用卡片复用破坏拟真化结构。
- 关联模块：DailySummary / DailySummaryGardenScene / App Layout

- 日期：2026-05-13
- 对话类型：关键约束（**2026-12-25 `T01-05` 已取代其中的 `minHeight: 860` 约束**）
- 对话摘要：用户明确要求 DailySummary 二次收口版补两层硬约束：主窗口最小高度提升到 `860px`；花园舞台在低高度下仍要横向铺满，不能因为背景图缩小而两侧露白。
- 落地动作：为 Electron 主窗口补 `minHeight: 860` 与对应测试；DailySummary 舞台背景改成“石墙层 + 草地前景层”的横向铺满方案。
- 后续约束：**[已由 2026-12-25 `T01-05` 覆写]** 因 `1366×768` 等小屏与高 DPI 下 `minHeight: 860` 会导致默认 `800px` 高度窗口自相矛盾及溢出屏幕，且温室六卡四列花园舞台已拆除，主窗口最小尺寸已正式下调为基准 `960×680` 并按主屏 `workAreaSize` 动态夹紧（见 `electron/main.ts` `createWindow` 及下方 2026-12-25 条目）。
- 关联模块：DailySummary / DailySummaryGardenScene / electron/main.ts

- 日期：2026-05-13
- 对话类型：关键偏好
- 对话摘要：用户进一步明确，当前实现里 Hero 不能因为压高度而出现顶部裁切，金句不能做成倾斜样式；四主卡必须靠近 Hero 排布；`今日目标` 不应继续用单一材质，而应尝试结合今日专注的框感、明日计划的玻璃感和陶土内容块的混合方案。
- 落地动作：回调 Hero 行高和 scenic 裁切参数，移除金句旋转/斜体，主舞台改为上对齐贴近 Hero；历史上曾把 `goals` 外壳改成木框+玻璃、内层 section/条目改成陶土语言。
- 后续约束：后续再调 DailySummary 时，先对照 Figma 截图核验 Hero 与六卡四列的相对位置，再决定局部收缩策略；`goals` 只默认继承二级玻璃和三级陶土的内部层级，一级外壳按 2026-05-19 的 `.figma/14_122` 浅色双边规则执行。
- 关联模块：DailySummary / DailySummaryGardenScene

- 日期：2026-05-13
- 对话类型：关键约束
- 对话摘要：用户再次强调，窗框式卡片的木头只能停留在边框位置，中间区域不能再出现木头内衬，而应保持玻璃/透明窗面，让背景舞台透出来。
- 落地动作：历史上将 `goals` 外壳改为“木框环 + 透明窗面 + 陶土内卡”的结构，并同步清理深色态残留的实体 header/body 渐变；当前一级外壳已改为 `.figma/14_122` 浅色双边卡。
- 后续约束：后续若继续微调 `goals`，不得恢复旧木纹一级外壳；必须先检查二级玻璃和三级陶土内部层级是否仍然存在。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card

- 日期：2026-05-13
- 对话类型：关键偏好
- 对话摘要：用户继续指出玻璃层目前太淡，几乎看不出材质，要求参考更多液态玻璃资料，把边缘和中心做出区别，既保持透景，又要让玻璃本体可感知。
- 落地动作：基于外部液态玻璃/玻璃拟态参考，增强 `goals` 玻璃层的边缘高光、侧边折射带、顶部 specular 和更可见的半透明底色。
- 后续约束：后续再调玻璃卡时，不能只靠单一透明渐变；必须检查玻璃边缘是否比中心更有层次，并确认整体不再“淡到消失”。
- 关联模块：DailySummary / DailySummaryGardenScene / glass panels

- 日期：2026-05-13
- 对话类型：关键偏好
- 对话摘要：用户明确要求 `goals` 内部的二级卡（如待办清单）也改为玻璃材质，只有具体任务、具体内容条目这类三级卡继续保留陶土；并继续强调玻璃边缘细节要比当前更丰富。
- 落地动作：将 `goals` 的 `section` 壳层改成带边缘高光和内框的玻璃卡，同时保留三级任务/习惯条目的陶土材质；进一步增强主玻璃层和 section 玻璃层的边缘折射与高光。
- 后续约束：后续再调 `goals` 时，先检查材质层级是否仍保持“外玻璃 / 中玻璃 / 内陶土”，并核验玻璃边缘是否明显强于中心平面。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card / glass panels

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户指出当前木框边缘仍然不像木头，更接近有反光的铜质金属。
- 落地动作：降低木框镜面高光，减少金黄金属色段，改为更哑光的棕色木纹和更不规则的纤维纹理。
- 后续约束：后续若继续调木框，必须先检查是否出现连续镜面亮带或过强金色反光；一旦更像铜而不是木材，视为回归。
- 关联模块：DailySummary / DailySummaryGardenScene / wood frame

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户继续指出，木框虽然不再像金属，但又退化成了纯色边框，仍然看不出真实木材质感。
- 落地动作：在木框中补回更可见的木纹频率、深浅色带和局部节疤形态，而不是只保留一层均匀棕色底。
- 后续约束：后续调木框时，不能只检查“是否不像金属”，还必须检查“是否像真实木头”；缺少木纹结构同样视为回归。
- 关联模块：DailySummary / DailySummaryGardenScene / wood frame

- 日期：2026-05-13
- 对话类型：关键偏好
- 对话摘要：用户进一步要求木框整体再浅一点，并允许上网搜索明确许可的木纹素材叠加到外框上，而不是继续只靠纯色或纯渐变硬造木头。
- 落地动作：为 `goals` 外木框引入明确可复用来源的浅色木纹理运行时资产，并同步降低整体色深与金属感高光。
- 后续约束：后续若继续调木框，优先保留“浅木底色 + 可见真实纹理 + 仅作用于外圈框体”的组合；未经许可不清晰的外部素材不得直接入库。
- 关联模块：DailySummary / DailySummaryGardenScene / wood frame / runtime assets

- 日期：2026-05-13
- 对话类型：关键偏好
- 对话摘要：用户要求 `今日记录` 继续贴近原稿窗框逻辑，在标题栏与内容区之间加入真实木质横框，并在内容窗口最底部补出一条窗台，而不是只保留细分割线。
- 落地动作：把 `journal` 卡的 header/body 分界改成木质窗框条，并在编辑区底部留出独立窗台厚度，让编辑器实际避让这两条结构。
- 后续约束：后续再调 `journal` 时，不能把这两条结构退回成平面细线或让编辑器重新盖住窗框/窗台；`今日记录` 仍以原稿窗框关系为准。
- 关联模块：DailySummary / DailySummaryGardenScene / journal panel

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户澄清，新增的“中间窗框 + 底部窗台”不是要加在 `今日记录`，而是要加在 `今日目标`；并额外强调这两条木结构必须与外圈木框无缝衔接，不能像后贴的一条独立木片。
- 落地动作：撤回误加到 `journal` 的木横梁/窗台，把同类结构改到 `goals` 外壳，并让横梁与窗台使用与外框一致的木纹语言和侧边锚点。
- 后续约束：后续再调 `goals` 时，凡是“横梁只浮在中间、两侧接不上外框”“横梁端头还留圆角，没真正并入侧框”“窗台与外框之间有明显断缝”或“厚度/宽度与外圈木框不一致，像贴创可贴”的实现都视为回归；若窗台效果不好，本轮默认宁可去掉，也不要硬保留低质结构；类似窗框结构先确认加在哪张卡，再下手。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card / journal panel

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户进一步澄清，“横梁替代原分割线”并不等于“横梁不能复用外框木头”；真正要避免的是旧分割线残留，而不是禁止横梁与外框使用同一木质语言。
- 落地动作：保留 `goals` 横梁可复用外框木质素材的方向，但必须清掉旧分隔线来源，只让新横梁承担分界作用。
- 后续约束：后续再调该横梁时，优先检查“是否只剩这一根分界结构”，不要再把“功能替代”误解成“材质必须完全不同”。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户通过对齐关系指出，`goals` 新横梁上方残留的那条细线高度正好与其它卡片标题栏下边缘一致，说明它来自共用 header/body 壳层，而不是新横梁自身。
- 落地动作：排查后确认来源是 `daily-summary-garden-panel__body--scroll::before` 的顶部边缘；在 `goals` 上单独关闭这层旧滚动壳分界。
- 后续约束：后续若再出现“新结构上方还有一条老线”，优先按高度关系判断是不是共用壳层伪元素残留，不要只盯着新加组件本身。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card / scroll shell

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：上一轮虽然找对了残余线来源，但关闭规则把父级类和子级类误写到了同一元素上，导致样式根本没有命中，残余线继续存在。
- 落地动作：把关闭规则改成父级 `goals` 壳层到子级 `body--scroll` 的正确后代选择器。
- 后续约束：后续用样式覆盖排查残余结构时，除了找对来源，还要立刻核对选择器作用域是否真实命中 DOM 层级，避免“根因判断正确但修复没生效”。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card / scroll shell

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户指出当前二级卡与一级主窗面几乎无法区分，且当三级内容变多时，二级卡不会随内容增高，底部直接被裁切。
- 落地动作：将二级 `section` 从可收缩的 flex 子项改为按内容生长并交由外层滚动容器承接；同时增强二级卡的托盘层级感，使其明显浮于一级主窗面之上。
- 后续约束：后续再调 `goals` 时，必须先检查二级卡是否仍可被 flex-shrink 压扁，以及一级/二级玻璃是否存在层级混淆。
- 关联模块：DailySummary / DailySummaryGardenScene / goals card

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户继续指出，最外层卡片里的滚动条仍然占据真实宽度，导致内容左偏；同时外层卡内部仍残留一个会裁切阴影的内层承载容器，玻璃效果也仍然过于依赖模糊，缺少边缘光效和内外层差异。
- 落地动作：将 `goals/tomorrow` 的内容区改为更接近 full-bleed 的滚动承载方式，并为滚动条做局部宽度补偿；进一步增强玻璃边缘折射、高光和角部 flare。
- 后续约束：后续再调该页时，必须分别检查滚动条是否挤占内容宽度、二三级卡阴影是否在外层内容区被截断，以及玻璃边缘是否比中心平面明显更丰富。
- 关联模块：DailySummary / DailySummaryGardenScene / glass panels / transient scrollbar

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户指出新的回归是滚动内容已经越过下方边框，同时玻璃边缘质感依然几乎看不见。
- 落地动作：把滚动 body 收回到与窗面一致的裁切边界，并把玻璃边缘从“细线/轻渐变”改成更明确的内圈折射环与角部高光。
- 后续约束：后续若继续微调玻璃，必须同时检查“是否越界”和“边缘是否一眼可见”；只加模糊不做边缘环视为无效修改。
- 关联模块：DailySummary / DailySummaryGardenScene / glass panels / scroll body

- 日期：2026-05-13
- 对话类型：关键错误
- 对话摘要：用户继续指出，滚动条实体虽然不见了，但右侧仍残留一段未被补偿的空宽度；另外标题栏和内容区域之间仍然缺少明显分界。
- 落地动作：将滚动条宽度补偿改为仅在 `.is-scrolling` 时生效，并加强外层 header 与 body 之间的分界亮边和阴影。
- 后续约束：后续再调滚动容器时，必须分别检查“静止态是否还残留空宽度”和“标题/内容界线是否一眼可见”。
- 关联模块：DailySummary / transient scrollbar / glass header / goals card / tomorrow card

- 日期：2026-05-13
- 对话类型：关键约束
- 对话摘要：用户明确要求，在当前这些细节调整轮次里，不要每改一次就自动跑测试，只有用户明确提出时才执行验证命令。
- 落地动作：后续 DailySummary 细节收口回合默认停止自动跑 `lint/test/build/dev`，改为等待用户单独下达验证指令。
- 后续约束：除非用户明确说“跑测试 / 跑构建 / 跑启动”，否则不要把验证命令当作每次小改后的默认步骤。
- 关联模块：DailySummary / 协作流程

- 日期：2026-05
- 偏好类型：交互
- 偏好内容：实现决策上更倾向长期稳妥、结构正确的改法，不接受无规划的最小补丁惯性。
- 默认继承范围：新增功能、bug 修复、跨模块联动改动、架构整理。
- 反例（不应采用）：未做方案比较就直接选局部打补丁，只因为改动更小。
- 关联模块：全局开发流程

- 日期：2026-05-16
- 偏好类型：视觉/命名
- 偏好内容：全局外观不再做整页换肤；固定浅色产品基底，设置项语义改为强调色。
- 默认继承范围：主题系统、设置页、导出图、DailySummary 拟真场景、任务默认颜色、编辑器运行态。
- 反例（不应采用）：把强调色继续当背景、容器、贴图材质或暗色入口来驱动整套界面。
- 关联模块：ThemeProvider / UserOptions / DailySummary / Export / Notes

- 日期：2026-05-16
- 对话类型：关键偏好
- 对话摘要：用户确认主题色只影响与之绑定的按钮、文字、选中态等少量强调元素；拟真 DailySummary 和硬编码背景不再承担暗色适配。
- 落地动作：把多主题/自动外观重构为固定浅色基底 + accent color，并同步更新设置、导出、DailySummary、AI 默认任务颜色与文档。
- 后续约束：后续涉及外观设置时，优先判断是否只是强调色，不要默认扩展成整页换肤或暗色方案。
- 关联模块：ThemeProvider / UserOptions / DailySummary / Export / Notes

- 日期：2026-05-19
- 对话类型：关键修改 / 关键约束
- 对话摘要：用户要求按 `.figma/14_122` 新版每日总结设计稿重构数字花园舞台，恢复此前被隐藏或忽略的 `昨夜睡眠` 与 `今日饮食` 小卡；用户选项中的显示卡片开关必须真实影响睡眠、饮食、专注、记录、目标和明日计划；隐藏卡片后自动补位，不保留空洞；命名继续使用现有 `明日计划`，不跟随设计稿改成 `每日计划`。
- 落地动作：将 `DailySummary` 主舞台从旧 `primary/secondary` 四卡模型改为 `columns` 六卡模型，全量布局为 `sleep/focus`、`diet/journal`、`goals`、`tomorrow` 四列；移除 Hero 睡眠胶囊，恢复睡眠与饮食卡片；运行时资产从 `.figma/image` 复制到 `src/assets/daily-summary-garden/` 后再引用。
- 后续约束：`.figma/*` 只作设计参考，运行时代码不得直接引用；当前背景继续保留 `garden-ground.png`，不替换成 Figma 横向背景；每个可见纵向列的最下方卡片底边必须响应式贴近背景石墙上沿；调整后必须做真实界面截图自测，重点检查贴图位置、响应式缩放、中文无乱码和设置开关联动。
- 关联模块：DailySummary / DailySummaryGardenScene / UserOptions / daily-summary-garden assets

- 日期：2026-05-19
- 对话类型：关键纠偏 / 关键偏好
- 对话摘要：用户指出此前新版每日总结重构把卡片样式改错：一级卡片仍像旧木框/玻璃窗框，没有实践 `.figma/14_122` 的新版浅色双边卡；随后明确说明当前陶土结构的三级内部卡片和玻璃样式的二级内部卡片可以保留，只改一级卡片。
- 落地动作：清理 `DailySummaryGardenScene.css` 中旧的“Figma 14_122 card revision”覆盖块，将一级 `.daily-summary-garden-panel__inner` 收敛为浅色半透明双层细边框，并保留 `.daily-summary-goals-card__section` 等二级玻璃与任务/计划条目三级陶土规则。
- 后续约束：后续调整 DailySummary 卡片时，必须先分清一级外壳、二级承载卡、三级内容条目；只改一级外壳时不得重刷二三级材质；AntD 可用于标准控件，但不替代拟真一级卡壳。
- 关联模块：DailySummary / DailySummaryGardenScene / material hierarchy / AntD

- 日期：2026-05-19
- 对话类型：关键错误 / 视觉纠偏
- 对话摘要：用户指出新版每日总结界面仍存在明显移位、裁切、没对齐问题，包括睡眠空状态重复素材、饮食小卡文字上下裁切、专注空状态压到底部、目标和明日计划内容被右侧藤蔓/按钮挤压，以及低宽高下目标空状态文字被挤成竖排。
- 落地动作：按 `.figma/14_122` 的卡片高度关系重新调整六卡列比例和内容安全区：睡眠/饮食小卡独立压缩 header 与内容布局；专注空状态插图改小并留在卡内；`goals/tomorrow` 右侧藤蔓移出内容安全区；目标空状态改为 grid，避免按钮和插图挤压正文。
- 后续约束：后续只改一级卡壳时，也必须同步检查卡槽高度、body 内边距、空状态插图尺寸、装饰层 z-index 与内容安全区；不得只把外壳换成新版样式却沿用旧卡内容比例。
- 关联模块：DailySummary / DailySummaryGardenScene / six-card layout / visual QA

- 日期：2026-05-23
- 偏好类型：交互 / 架构
- 偏好内容：AI 助手不应停留在“输入 -> 点解析 -> 选候选”的僵硬模式；下一阶段默认按“聊天式全能助手 + 更智能自动版”规划，支持历史记录问答、建议、解析录入和数据修改。低风险动作可自动执行并提供 undo，中高风险动作必须确认，破坏性和设置类动作默认阻断。
- 默认继承范围：AI 助手、AI 解析、AI 自动动作、AI 记忆、AI 回看、任务/日记/健康等由 AI 触发的数据修改。
- 反例（不应采用）：只给解析页套聊天皮肤；让模型直接写库；无审计无撤销地后台静默执行；为了快速上线跳过 action registry / risk policy / command executor 边界。
- 关联模块：AIAssistant / AI Chat / AI Automation / aiAssistant commands

- 日期：2026-05-24
- 偏好类型：交互 / 视觉 / 架构
- 偏好内容：AI 对话助手 UI 第一版应以验证交互的功能原型为目标，采用一个 chat composer + 对话流 + 可收起 Inspector；流内只放候选、动作、依据、澄清和工具的摘要卡，完整编辑与审计细节放 Inspector。视觉方向继承 DailySummary 的浅色拟真“温室书房”，但业务逻辑、消息合同、动作合同、风险策略和执行器必须 headless，方便未来设计师重画。
- 默认继承范围：AI 助手 UI、AI 消息流、候选卡、动作卡、Inspector、Composer、设计师重构交接。
- 反例（不应采用）：把 `CandidateCards` 或某套卡片 DOM 当成长期协议；把玻璃/木质/纸张材质写入业务合同；为了视觉原型改 orchestrator/risk/executor；测试锁死 DOM 层级、卡片壳、tab 宽度或最终设计样式。
- 关联模块：AIAssistant / AI Chat UI / Inspector / DailySummary visual language

- 日期：2026-05-23
- 对话类型：关键修改 / 关键约束
- 对话摘要：用户要求先搜索网络资料和相关项目，再为“聊天式全能 AI 助手 + 智能自动执行”写详细计划文档；该方向要一起纳入此前 AI 解析录入稳定性、准确性和字段精细度加固。
- 落地动作：新增 `docs/plans/2026-05-23-ai-chat-assistant-automation-design.md` 与 `docs/plans/2026-05-23-ai-chat-assistant-automation-implementation-plan.md`，并更新 `docs/ai/README.md`、`docs/ai/LOCATIONS.md`、`docs/ai/MODULES/ai-assistant.md`。
- 后续约束：后续实施 AI 聊天助手时，先保留并复用现有 parse / recall / coach / context pack / command 边界；新增 chat orchestrator、action proposal、risk policy 和 executor 后，再逐步打开低风险自动执行。
- 关联模块：AIAssistant / AI Chat / AI Automation / docs/plans

- 日期：2026-05-24
- 对话类型：关键修改 / 关键偏好
- 对话摘要：用户进一步确认 AI 助手最终必须在一个对话窗口里完成任何事，不能继续把解析、回看、建议和数据修改做成多个机械入口；同时要求补齐 AI 提问/待确认机制，避免解析失败时装懂，避免回复只局限于数据和卡片而失去网页版 AI 那种充分分析；模型参数、工具能力、能力显示和联网安全希望完全照搬 Cherry Studio。
- 落地动作：补充 `2026-05-23-ai-chat-assistant-automation-*` 两份计划，加入单一对话窗口、澄清追问、自然分析层 + 操作层、消息记录策略、Cherry Studio 风格 composer/model/tool/capability/web-search/knowledge-base/MCP 设计，并同步更新 AI 索引与模块文档。
- 后续约束：后续实现 AI 助手时，主界面只能有一个主要 chat composer；内部可以调度 parse/recall/coach/action，但不能让用户面对多个主模式入口。assistant 回复要先能正常分析和交流，再附操作卡；本地记录外发到联网搜索或 MCP 前必须有隐私确认。
- 关联模块：AIAssistant / AI Chat / Web Search / MCP / Model Settings

- 日期：2026-05-24
- 偏好类型：视觉 / 响应式 / 设计交接
- 偏好内容：`.figma/24_295`、`.figma/35_183` 与 `.figma/35_508` 这批页面按当前 DailySummary 新版温室花园体系落地；Calendar、Notes、JournalLibrary 使用深绿侧栏、浅色顶栏、全局温室背景和浅色双边框工作卡，所有主工作卡底边要响应式贴近背景石墙上沿。
- 默认继承范围：周历面板、笔记/日记、后续同类温室工作台页面、设计师重构交接。
- 反例（不应采用）：把旧木框玻璃卡、通用 AntD Card 壳、固定高度凑图、运行时代码直引 `.figma/*`、或把 DailySummary 旧版结构当作新页面参考。
- 关联模块：App Shell / Calendar / WeekView / Notes / JournalLibrary / DailySummaryExport

- 日期：2026-05-24
- 对话类型：关键修改 / 关键约束
- 对话摘要：用户要求实现三个 Figma 页面重构计划：`.figma/24_295` 对应周历，`.figma/35_183` 同时对应 Notes 与 JournalLibrary，`.figma/35_508` 只替换每日总结导出长图；应用内 DailySummary 页面只作为参考，不得被导出长图或全局壳层重构倒灌。
- 落地动作：新增共享温室 shell 样式；Calendar/WeekView、Notes/JournalLibrary 改为温室工作台；DailySummaryExport 改为 1600px 内容驱动高度长图，并让 DailySummary 与 Statistics 的 daily 导出捕获使用 1600 宽和 scrollHeight。
- 后续约束：后续继续调这三页时，先检查共享 shell 与业务逻辑是否分离；WeekView 滚动条补偿、Notes/Journals 数据边界、DailySummary 应用内六卡舞台都不得因视觉改动被破坏。
- 关联模块：App Shell / Calendar / Notes / JournalLibrary / DailySummaryExport / Statistics export

- 日期：2026-05-27
- 对话类型：关键修改 / 关键约束
- 对话摘要：用户要求按 `.figma/37_210` 重构专注时钟，并特别强调去除底部小贴士横条、内容主卡底边响应式贴近背景石墙上沿、参考 DailySummary/周历/笔记日记已完成 UI 重构案例，同时分析设计稿中意义不明或无现有逻辑的板块并给出真实业务适配。
- 落地动作：首版实现因视觉与设计稿严重不符，已在 2026-05-27 回退到重构前干净 FocusTimer 界面；保留这条记录作为后续重做 `.figma/37_210` 的约束来源，而不是当前已完成状态。
- 后续约束：后续再重做 FocusTimer 时，先核对 `.figma/37_210` 资产清单和 FocusTimer 防复犯记录；不要复用已回退的失败 DOM/CSS；用户背景只作用于右侧计时氛围窗和全屏态，不替换整页温室背景；补录入口继续遵循 `settings.focus.allowManualEntry`；暂停中的会话不得被外部快捷开始改写标签。
- 关联模块：FocusTimer / App scenic layout / focus figma assets / focusLogs / UserOptions focus settings

- 日期：2026-05-27
- 对话类型：关键修改 / 完成证据
- 对话摘要：用户要求重新从计划文档执行 FocusTimer 温室执行台实现，直到完成构建、截图 QA 和文档同步。
- 落地动作：FocusTimer 拆出 controller/media/targets/records hooks 与 GardenScene/FullscreenScene；普通页接入 App scenic/full-bleed，保留 App 侧栏顶栏；全屏态隐藏 App shell；补录、详情弹层和设置面板懒加载边界继续保留；成就由 `focusLogs` 派生，成长区不展示伪等级。
- 后续约束：后续调整 FocusTimer 必须同步检查 src/pages/focus-timer/FocusTimerPaperScene.test.tsx、scripts/visual-qa/focus-timer-paper-parity.mjs、本 Guardrails 记录和 Focus visual QA 截图（旧 2026-05-27 计划文档未随仓库保留），不得只用 lint/build 代替视觉验收。
- 关联模块：FocusTimer / App scenic layout / focus visual QA / focusLogs / UserOptions focus settings

- 日期：2026-05-28
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出 FocusTimer 温室重做仍存在主卡偏下、右窗口无圆角、右侧面板不在专注窗口内、idle 进度被静态画死、全屏按钮文字化、模式下拉无效、设置弹窗位置和关闭行为错误等问题，并要求先排查检讨再按修正方案实施。
- 落地动作：新增 `FocusTimerProgressRing` 动态进度环、`FocusModePill` 拟真模式菜单，重排右主卡内部结构和圆角裁切，设置面板改为单一锚定浮层，全屏态按钮改为图标化；同步扩展 Focus 组件测试和 visual QA 坐标/包含/进度/浮层检查。
- 后续约束：以后不能用“元素存在 + 资产名正确 + lint/build 通过”替代 Figma 视觉合同；FocusTimer 交付前必须同时验证坐标范围、圆角裁切、右侧嵌套关系、动态计时语义、图标按钮一致性、模式菜单真实可用、设置 Popover 可关闭。
- 关联模块：FocusTimer / FocusTimerPaperScene / FocusMainCard / FocusFullscreenScene / Focus visual QA

- 日期：2026-05-28
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户继续指出 FocusTimer 两个主卡相对背景下方位置与 DailySummary 不一致，整体大幅偏下，且两个主卡上方留白边距过多。
- 落地动作：该轮曾先收紧 Focus visual QA 并微调 `.focus-paper-scene__content` 的 `top/height`，但后续证明 1920x1080 `bottom≈911` 仍偏下；2026-05-29 已改为 DailySummary 式底部舞台锚定。
- 后续约束：FocusTimer 后续验收不能只看 `mainCardBottomDelta=0`，必须同时看主卡整体是否贴近 Figma/DailySummary 的背景石墙节奏，上方留白过多或 100% 缩放底边回到 `bottom≈911` 都算失败。
- 关联模块：FocusTimer / FocusTimerPaperScene.css / visual QA / DailySummary reference

- 日期：2026-05-29
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户明确指出 100% 缩放下主卡下边缘依然非常往下，并强调 DailySummary 已有正确实现，应复用其方式而不是继续单独微调 Focus 坐标。
- 落地动作：对照 `.figma/37_210/index.module.scss` 和 `DailySummaryGardenScene.css`，确认 Focus Figma 1920x1080 主卡约 `height=770 / bottom=858`；将 `.focus-paper-scene__content` 改为 `inset: 0` 舞台、单行 grid、`align-items: end`、`padding-bottom: --focus-scene-stone-top-offset`，并把 visual QA 坐标带改为 1920x1080 `top≈70 / bottom≈869`、2048x1216 `top≈74 / bottom≈1004`、1180x860 `top≈60 / bottom≈748`。
- 后续约束：以后遇到 FocusTimer 石墙贴边反馈，先量 Figma 原坐标、DailySummary 参考页和当前截图 metadata，再改 CSS；禁止把过宽 visual QA 当成完成证据。
- 关联模块：FocusTimer / FocusTimerPaperScene.css / visual QA / DailySummary reference / Figma 37_210

- 日期：2026-05-28
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出 `今日任务 / 习惯打卡` 的切换和专注模式下拉框都没有过渡动画。
- 落地动作：`FocusGoalCard` tabs 增加 `data-active-tab`、滑动指示器和内容 panel 淡入；`FocusModePill` 改为 open/closing 状态机，关闭时保留 160ms 退出动画后再卸载；visual QA 增加 `motionChecks`，阻断缺失 tab transform、panel animation、mode menu enter/exit animation 的回归。
- 后续约束：后续 FocusTimer 交互验收必须同时看“能切换”和“切换有质感”；短切换控件不能只用硬切 class 或立即 unmount 的条件渲染。
- 关联模块：FocusTimer / FocusGoalCard / FocusModePill / visual QA

- 日期：2026-05-28
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出计时模式按钮左侧有一个无意义的死箭头。
- 落地动作：移除 `FocusModePill` 左侧 `modePillDecor` 装饰图，只保留右侧真实下拉箭头；将该 PNG 从 Focus runtime used manifest 移到 excluded，并在组件测试与 Focus visual QA 中增加“模式按钮只渲染一个 `.focus-mode-pill__arrow`”检查。
- 后续约束：后续拟真按钮不得为了贴图完整性把无语义素材塞进交互控件；下拉、展开、播放等 affordance 只保留一个明确图标，装饰图若会被误读为按钮或状态必须排除。
- 关联模块：FocusTimer / FocusModePill / figma asset manifest / visual QA

- 日期：2026-05-28
- 对话类型：关键修改 / 关键偏好
- 对话摘要：用户要求将计时模式按钮右侧贴图图标替换为会旋转的下拉框箭头。
- 落地动作：`FocusModePill` 改用 `lucide-react` 的 `ChevronDown`，展开态通过 `.focus-main-card__mode-pill[aria-expanded='true'] .focus-mode-pill__arrow` 旋转；原 Figma 右箭头贴图 `mpnkv0zl-u0yda4t.svg` 从 used manifest 移到 excluded，并从运行时资产删除；组件测试和 visual QA 改为检查按钮内无 `img`、只有一个 SVG 下拉箭头，且打开菜单后箭头 transform 生效。
- 后续约束：下拉控件优先使用标准图标组件表达交互语义；除非设计稿贴图具备不可替代的品牌/拟真价值，否则不要用静态 Figma 小图替代常规控件图标。
- 关联模块：FocusTimer / FocusModePill / figma asset manifest / visual QA

- 日期：2026-05-28
- 对话类型：关键修改
- 对话摘要：用户指定 `src/assets/figma-greenhouse/focus/focustimerbackground.png` 作为右侧专注主卡的新背景。
- 落地动作：先将 `FocusMainCard` 临时改为该运行时资产；随后用户补充普通态/全屏态必须连续后，已将该图上移为 `植物温室` 默认氛围背景预设，并通过 `data-focus-background-asset="focustimerbackground.png"` 声明当前背景来源；Focus 组件测试和 visual QA 均增加右卡背景来源检查。
- 后续约束：右侧专注主卡默认背景以后以 `focustimerbackground.png` 为准；不要再用旧 `mpnkv0zu-ey0ex9e.png` 或 `Defaultpicture.jpg` 覆盖该主卡默认背景。该图是用户指定运行时 override，不并入原 Figma 45 引用 used/excluded 等式；但它现在同时属于 Focus 氛围背景预设，普通态右卡和全屏态必须共享选择结果。
- 关联模块：FocusTimer / FocusMainCard / focus runtime assets / visual QA

- 日期：2026-05-28
- 对话类型：关键修改 / 关键交互
- 对话摘要：用户要求 FocusTimer 右侧边栏可折叠隐藏。
- 落地动作：`FocusMainCard` 增加本地折叠状态、右缘图标按钮、`data-side-panel-state` 与 `aria-hidden/aria-expanded`；折叠时隐藏 `选择专注内容 / 成长预览 / 专注成就` 侧栏，计时区保留并扩展可用空间；组件测试和 Focus visual QA 增加默认展开、点击折叠、再次恢复的检查。
- 后续约束：右侧栏默认保持展开；折叠只影响主卡内部视觉布局，不清空当前专注选择、不改变计时状态、不新增持久化字段。后续改动不得把该区域恢复成不可折叠固定栏，也不得用可见文字按钮替代图标折叠控件。
- 关联模块：FocusTimer / FocusMainCard / FocusTimerPaperScene.css / visual QA

- 日期：2026-05-28
- 对话类型：关键修改 / 关键约束
- 对话摘要：用户指出 FocusTimer 普通态和全屏态背景不连续，要求普通态右侧专注卡使用的植物风格背景成为默认氛围背景之一，并且优先级高于原沙漏预设；原 `Defaultpicture.jpg` 沙漏背景降级为第二个可选项。
- 落地动作：新增 Focus 默认背景源统一层，将 `focustimerbackground.png` 登记为 `植物温室` 第一预设，将 `Defaultpicture.jpg` 登记为 `沙漏背景` 第二预设；普通态 `FocusMainCard` 和全屏态 `FocusFullscreenScene` 都改为读取 `media.selectedAtmosphereBackgroundUrl`，不再分别硬编码不同 fallback；旧 `default-focus-background` 缓存迁移到植物温室默认项。
- 后续约束：FocusTimer 的普通态右侧计时氛围窗和全屏沉浸窗在逻辑上是同一个氛围背景状态；后续不得再让普通态写死植物图、全屏态写死沙漏图。背景设置中的选择、自定义导入和定时随机都必须同时影响普通态右卡与全屏态；清除背景只表示清除自选状态并回到 `植物温室` 第一默认，不允许持久化为空白默认。
- 关联模块：FocusTimer / useFocusTimerMedia / FocusMainCard / FocusFullscreenScene / focus background presets

- 日期：2026-05-28
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出 FocusTimer 当前默认背景图仍然是空的，而不是新加入的专注时钟植物背景。
- 落地动作：第一轮排查确认旧 `focusSettings.backgroundCleared=true` / `lastBgId=null` 本地缓存优先级高于新默认背景；更新媒体设置迁移逻辑，让空/清除历史缓存回到 `植物温室` 默认，并将背景面板的“清除背景”改为重置到第一默认预设。第二轮用户继续指出背景仍为空且列表没有该图，进一步定位到 `urlUtils` 把 Vite 应用资产 `/src/assets/.../focustimerbackground.png` 误判为本地绝对路径并转成 `lifemanager-file:///src/assets/...`，导致缩略图和右卡背景都无法加载；已补测试并让 `/src/assets/`、`/assets/`、`/@fs/` 这类应用资产绕过本地媒体桥。
- 后续约束：默认氛围背景不得为空；旧缓存、清除操作、异常空值都必须落到 `植物温室`，除非未来产品重新设计明确需要“无背景”模式并提供独立显式选项。运行时代码导入的应用内资产不得进入 `lifemanager-file://` 本地媒体授权/缩略图管线；只有真实磁盘路径、`file://` 和旧 `lifemanager-file://` 才应规范化为本地媒体 URL。
- 关联模块：FocusTimer / useFocusTimerMedia / FocusTimerBackgroundPanel / focus localStorage migration / urlUtils / LocalMediaThumbnail

- 日期：2026-05-28
- 对话类型：关键修改 / 关键约束
- 对话摘要：用户指出 FocusTimer 全屏模式必须是真正的沉浸式系统全屏，连 Windows 桌面下方任务栏都不应显示，并且普通态与全屏态之间必须有过渡动画。
- 落地动作：新增 `window.electronAPI.setWindowFullscreen` preload API 与 `window-control:set-fullscreen` IPC handler，由 Electron 主进程调用 `BrowserWindow.setFullScreen`；`FocusTimer` 增加 `idle / entering / exiting` 全屏过渡状态，进入时请求系统全屏，退出时先播放退场动画再关闭系统全屏；补 renderer 与 electron 定向测试。
- 后续约束：后续不得再把 FocusTimer 全屏实现为单纯隐藏 App shell 或 CSS 全屏；全屏态必须覆盖 Windows 任务栏，普通态/全屏态共享氛围背景且切换有动效；交付时需同时说明自动化验证与 Windows 人工复核要求。
- 关联模块：FocusTimer / FocusFullscreenScene / electron main/preload / App scenic layout

- 日期：2026-05-29
- 对话类型：关键修改 / 关键偏好 / 关键纠偏
- 对话摘要：用户选择 FocusTimer 可读性采用“文字、按钮、图标加阴影 + 背景稍微减淡或虚化”的轻量方式，并要求专注主卡恢复颗粒质感和玻璃效果；底部三个按钮改回 UI 重构前的真实按钮样式但贴合淡黄和绿色，普通态与全屏态统一；显示设置按钮只能一层；设置弹窗右侧虚影、背景缩略图裁角、预设背景被清除、水壶位置、主卡石墙对齐都需要修正。
- 落地动作：新增 `FocusControlButtons` 共享组件替代旧透明图片热区；`mpnkv0zl-6fh60of.png` 移入 Focus excluded 并删除运行时文件；`FocusTimerPaperScene.css` 增加轻量玻璃/颗粒层、文字阴影、单壳设置浮层、背景缩略图内层 frame 和新主卡坐标；`useFocusTimerMedia.removeBackground` 对预设背景做保护；补充 renderer、media compatibility、visual contrast 和 asset manifest 测试。
- 后续约束：后续 FocusTimer 可读性不得使用厚重遮罩；普通态和全屏态控制按钮必须继续共享；清除背景只能回到 `植物温室` 默认，不得持久化为空白，也不得从素材库删除 `植物温室 / 沙漏背景` 两个预设；设置浮层外层只定位不画背景；主卡位置修改必须同步更新 visual QA 坐标带。
- 关联模块：FocusTimer / FocusControlButtons / FocusTimerBackgroundPanel / useFocusTimerMedia / Focus visual QA

- 日期：2026-05-29
- 对话类型：关键修改 / 关键偏好 / 关键纠偏
- 对话摘要：用户继续指出缩放倍率气泡不消失、背景缩略图选中框被裁、设置弹窗需要出现/消失动画、未选专注内容点击开始应出现提示气泡、全屏选中内容文字阴影被裁切、自定义倒计时模式会把整体界面往下顶、以及全局提示气泡应改为当前淡黄色设计风格。
- 落地动作：修复 `App.tsx` 缩放监听清理并统一缩放提示样式；将全局 tooltip / passive popover / message 气泡改为淡黄色令牌；`FocusControlButtons` 改为在未选内容时保留点击并通过 `messageApi.warning('请先选择专注内容')` 给出反馈；`FocusTimerBackgroundPanel` 增加缩略图区安全内边距；`FocusTimer` 设置浮层新增 `open/closing` 状态与出入场动画；`FocusFullscreenScene` 选中内容文本改为外层胶囊 + 内层省略容器，避免阴影矩形裁切；`FocusMainCard` 改为稳定模式区，避免自定义倒计时挤压下方按钮和右侧栏。
- 后续约束：后续 FocusTimer 的“不可开始”主按钮不能只依赖原生 `disabled` 静默拦截，必须给用户即时提示；背景缩略图选中框必须有安全边距，首列/末列不能被容器圆角裁掉；设置浮层与模式菜单都需要 close animation，不能一键立即 unmount；全局轻提示默认继承淡黄色气泡风格；全屏内容名若带文字阴影，裁切应只发生在内层文本，不得裁掉外层阴影。
- 关联模块：App / src/index.css / FocusTimer / FocusControlButtons / FocusTimerBackgroundPanel / FocusFullscreenScene / visual QA

- 日期：2026-05-29
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户再次指出 FocusTimer 普通态 `专注时刻 / 保持专注，成就更好的自己` 两行文字肉眼看不出阴影，全屏态 `尚未选择专注内容` 文字下方仍有被裁成矩形边界的阴影残留。
- 落地动作：将普通态主标题/副标题阴影改为更明确的深色文字阴影；修正全屏内容名阴影继承链，让 `.focus-fullscreen-scene__selection` 显式 `text-shadow: none`，只保留外层 `drop-shadow`，并增加不可见 padding 作为阴影安全区；同步更新 visual contrast 回归测试。
- 后续约束：后续修 FocusTimer 文字可读性时，不能只检查 CSS 是否存在 `text-shadow`，还要确认实际参数在浅背景上可见；带省略裁切的文字外层若需要阴影，必须阻断父级 `text-shadow` 继承，否则内层 `overflow: hidden` 会继续裁出矩形残影。
- 关联模块：FocusTimer / FocusTimerPaperScene.css / FocusFullscreenScene.css / visual contrast tests

- 日期：2026-05-29
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出 FocusTimer 左卡区域除左下前景大水壶外，还有一个水壶素材没有放到正确位置，导致视觉上像左侧多出一个错位水壶。
- 落地动作：确认 `mpnkv0zu-zl78zq4.png` 是设计稿 `frame12` 中的下方右侧小绿水壶，而 `mpnkv0zu-nark7vl.png` 是左下前景大水壶；将小绿水壶从旧的 `right: -4px / bottom: -22px / width: 132px` 粗略贴边改为 Figma 下方右侧坐标规则，并补充 FocusGoalCard 回归测试。
- 后续约束：后续调整 FocusTimer 左卡装饰时，必须区分藤条、水壶、前景大植物三类素材；`mpnkv0zu-zl78zq4.png` 不应被当作左侧悬浮装饰，也不能用百分比或负 bottom 粗略锚定导致缩放/高度变化后漂移。
- 关联模块：FocusTimer / FocusGoalCard / FocusTimerPaperScene.css / visual QA

- 日期：2026-05-29
- 对话类型：用户偏好 / 关键纠偏
- 对话摘要：用户进一步明确：左侧多出来的那个小绿水壶不应继续放在左卡区域，而应移动到整个界面的右下角。
- 落地动作：将 `mpnkv0zu-zl78zq4.png` 从 `FocusGoalCard` 内部移出，改为 `figmaGreenhouseAssetGroups.focus.sceneDecor.lowerRightWateringCan`，由 `FocusTimerPaperScene` 作为场景级右下角装饰渲染；删除旧的 `.focus-goal-card__decor--bottom` 定位，并补充右下角场景装饰回归测试。
- 后续约束：`mpnkv0zu-zl78zq4.png` 后续应被视为 FocusTimer 场景级右下角水壶，不再作为左卡内部装饰；调整左卡藤蔓或左下前景大水壶时，不得顺手把该素材迁回左侧卡片或用旧的 `bottomVine` 语义命名。
- 关联模块：FocusTimer / FocusTimerPaperScene / FocusGoalCard / figmaAssetManifest

- 日期：2026-05-29
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出 FocusTimer 背景音在开头几秒反复循环，背景图定时随机的“自定义”下拉选择会让设置弹窗立刻消失，同时要求普通态主标题、副标题、计时数字改成白字黑影，并将右下角水壶再向右下移动。
- 落地动作：`useFocusTimerMedia` 改用已加载音频源引用追踪当前 src，避免父组件 rerender 或浏览器归一化 `audio.src` 导致重复赋值重播；设置浮层点击外部逻辑新增 AntD portal 下拉层白名单；普通态专注标题/副标题/计时数字改为白色文字与黑色阴影；右下角小水壶改为更贴近右下角的 clamp 定位；补充音频、浮层、视觉样式回归测试。
- 后续约束：背景音播放状态不得通过反复设置 `audio.src` 维持，比较时不能只信任浏览器返回的归一化 `audio.src`；FocusTimer 设置浮层内的 Select / InputNumber 等 AntD portal 交互不得触发外部点击关闭；普通态计时主视觉若用户要求白字黑影，不能再用 JSX inline 绿色覆盖 CSS。
- 关联模块：FocusTimer / useFocusTimerMedia / FocusTimer settings popover / FocusTimerPaperScene

- 日期：2026-05-29
- 对话类型：关键修改 / 关键偏好
- 对话摘要：用户指出每日总结导出图中间背景与下方底图之间的空白偏大，并说明底图中部即使画面较空也属于底图范畴，因此应让底图整体上移，让底图两侧叶子覆盖部分中间背景，从视觉上缩短中景下边界与底图空白之间的距离。
- 落地动作：`DailySummaryExport.css` 将底图层参数化，底图区域提高到 `1120px`，底图图片上移 `72px`，遮罩实体起点提前到 `12%`；`DailySummaryExport.test.tsx` 增加底图上移合同测试；`figma-greenhouse-parity.mjs` 增加导出长图底图区域高度、底图与中景重叠量、底图图片上移量检查。
- 后续约束：后续调整 DailySummaryExport botanical long poster 时，不要把底图空白简单当成应避开的空区域；底图可向上覆盖中景来减少断层，但必须保持 1600px 固定宽、内容驱动高度、top/middle/bottom 三段背景不混用，并继续跑导出视觉 QA 覆盖普通、长图、超长图。
- 关联模块：DailySummaryExport / DailySummary export visual QA / figma-greenhouse-parity

- 日期：2026-05-29
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出普通每日总结导出整图仍像中间背景铺满整张图，上方和下方贴图存在感太弱；长图底部空白虽有改善但仍不够紧，需要继续让底图更紧凑地压上来。
- 落地动作：`DailySummaryExport.css` 将中景背景透明度降为 `0.34`，上/下贴图区域增加浅色基底隔离，底图区域提高到 `1320px`，底图图片上移 `180px`，遮罩实体起点提前到 `6%`，并压缩 footer 与底部 spacer；组件测试和 `figma-greenhouse-parity.mjs` 同步加严中景透明度、底图区域高度、底图重叠量和上移量阈值。
- 后续约束：该 poster 分层调优记录已被 2026-05-30 背景硬约束覆盖；后续调整 DailySummaryExport 时，不得再为了读出 poster 层次而替换原竖版 `ExportedImageBackground.png`。底部收紧要同时检查普通、长图、超长图三种内容高度，但必须建立在原竖图主背景合同不变的前提上。
- 关联模块：DailySummaryExport / DailySummary export visual QA / figma-greenhouse-parity

- 日期：2026-05-29
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出上一轮把底图图片上移并给底部区域加浅色底后，反而让中间背景图下方羽化边缘到下方底图空白之间的空白变大；用户明确目标是缩小这段空白，并判断原因是中间背景图下边界放得太靠上。
- 落地动作：`DailySummaryExport.css` 将中景下边界从 `620px` 收到 `180px`，中景透明度调到 `0.42`，底图图片重新贴住画布底边 `bottom: 0px`，底部背景区域改为透明，只保留底图 PNG 自身叠加；组件测试和 `figma-greenhouse-parity.mjs` 改为检查中景下边界、透明底部区域、底图贴底和普通/长/超长图重叠量。
- 后续约束：后续不要用“抬高底图图片本身”解决 DailySummaryExport 底部空白问题；要优先检查中景区域 `bottom`、底部区域是否有实体白底、以及底图 PNG 是否仍贴住画布底边。视觉验收必须看中景羽化边缘到下方贴图空白的距离，而不是只看底部叶子是否覆盖中景。
- 关联模块：DailySummaryExport / DailySummary export visual QA / figma-greenhouse-parity

- 日期：2026-05-29
- 对话类型：关键修改 / 关键纠偏
- 对话摘要：用户明确切换 DailySummaryExport 底部背景方案：中间背景图下边界应直接放到导出图片最底端；最底部贴图素材也放在最底下，并且层级放在最上方覆盖。
- 落地动作：当时曾将 `DailySummaryExport.css` 的中景区域 `bottom` 改为 `0px`，关闭中景底部羽化，并让底部 PNG 继续贴住画布底边且 `.daily-summary-export__bg-bottom` 层级高于内容层；该分层方案已被 2026-05-30 原竖图主背景合同覆盖，不再作为当前实现依据。
- 后续约束：后续 DailySummaryExport 不再以“middle 背景铺到整张导出图底部 + bottom PNG 最上层前景覆盖”为主方案；若需要底部紧凑度优化，必须先确认不替换 `ExportedImageBackground.png`，不恢复 `.daily-summary-export__bg-middle` / `.daily-summary-export__bg-bottom` / bottom-art 分层。
- 关联模块：DailySummaryExport / DailySummary export visual QA / figma-greenhouse-parity

- 日期：2026-05-29
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出即使 DOM 中景已经铺到底，截图仍然像中景没到画布底部；根因是底部 `mpjtpwxv-y0abchs.png` 中央自带大面积半透明浅色空区，整张 PNG 置顶会把中景洗淡，视觉上重新制造空白。
- 落地动作：`DailySummaryExport` 不再渲染单张全幅底部 PNG，改为同源 PNG 的 `left / strip / right` 三个 CSS 裁切前景层；保留中景 `bottom: 0px` 和底部羽化关闭；组件测试和 `figma-greenhouse-parity.mjs` 改为阻断全幅空白覆盖层，并检查三个裁切层贴底存在。
- 后续约束：后续 DailySummaryExport 底部“贴图盖在上面”只表示真实叶子、水壶、石墙、草地等可见装饰覆盖中景，不包含 PNG 中间半透明浅色空区；若继续调底部紧凑度，优先调裁切窗口尺寸和贴底锚点，不恢复整张底图覆盖。
- 关联模块：DailySummaryExport / DailySummary export visual QA / figma-greenhouse-parity

- 日期：2026-05-30
- 对话类型：关键错误 / 关键纠偏
- 对话摘要：用户指出每日总结导出 PNG 右侧一列卡片被画布裁掉；顶部贴图到中景之间混入疑似软件主界面背景；随后进一步明确上一轮纠偏完全错误：右侧列卡片直接超出图片范围，原来的竖版背景图被换没了，导出图禁止使用软件主界面背景，必须用原来的竖图。
- 落地动作：撤销上一轮“移除 `ExportedImageBackground.png`、改用 `mpjtpwxv-dy6wyx1.svg` poster 作为完整背景”的错误方向；将 `ExportedImageBackground.png` 恢复为 `DailySummaryExport` 主背景底图，并保留顶端 `mpjtpwxv-l35etev.svg` 与底端 `mpjtpwxv-y0abchs.png` 两层贴图素材；manifest、组件测试和 visual QA 均加约束；`DailySummary` 与 `Statistics` 的 daily 导出捕获宽度改为按 `getBoundingClientRect().width` / 显式 `width/windowWidth` 固定 1600，`scrollWidth` 只保留为最末兜底，避免外溢污染画布宽度。
- 后续约束：每日总结 daily export 必须保持固定 `1600px` 画布合同，导出捕获不得省略 `width/windowWidth`，高度由内容 `scrollHeight/windowHeight` 驱动；导出主背景底图必须是原竖版 `ExportedImageBackground.png`，顶端和底端贴图素材不得省略；不得混入 `DailySummaryGardenScene` 主界面背景、`garden-ground` 或把 `mpjtpwxv-dy6wyx1.svg` 当整图主背景；右侧最外卡片和装饰边界必须始终落在 `0..1600` 画布内。
- 关联模块：DailySummary / Statistics / DailySummaryExport / exportCapture / figma asset manifest / visual QA

- 日期：2026-05-31
- 对话类型：关键修改 / 关键约束
- 对话摘要：用户要求重排每日总结导出图：专注区改为上方独立模块，`时段分布` 左宽、`专注分布` 右窄且同一行，饼图图例下沉并与 `专注记录` 合并；主内容左列初始为 `待办清单 / 习惯打卡 / 项目进度 / 明日计划`，右列为 `今日记录`，再按估算高度从左列底部向右列移动；今日记录必须静态渲染 Markdown；整体字号继续放大，外层卡片淡黄色，内层容器保持圆角，`时段分布` 使用时钟图标资源。
- 落地动作：`DailySummaryExport` 拆为健康行、专注图表行、专注记录合并卡、主内容两列；新增静态 `MarkdownExportContent`；将 `balanceExportSections` 替换为固定分区 + 底部移动估算规则；组件测试覆盖专注行顺序、图例位置、主列默认顺序、短今日记录移动、Markdown 渲染、时钟图标和页脚合同。
- 后续约束：后续不要再用全局贪心平衡算法打散所有导出卡片；不要把专注图例放回饼图卡；不要把 `今日记录` 导出成原始 Markdown 文本或交互编辑器；`明日计划` 命名继续保持，不改成每日计划；布局调整仍必须先守住 1600px 固定宽、原竖图背景、顶端/底端贴图素材和视觉 QA。
- 关联模块：DailySummaryExport / DailySummary export visual QA / DailySummaryExport.test

- 日期：2026-05-31
- 对话类型：关键修改 / 关键约束
- 对话摘要：用户继续要求每日总结导出图细节调优：顶部标题和金句加大，页脚 logo 和 `LifeManager` 加大并下移，旁边新增中文导出时间；`专注记录` 删除短图例 chips，只保留带时段记录并改两列；`专注记录` 图标使用 `mpjtpwxv-seqz5gs.svg`，`专注分布` 图标使用 `mpjtpwxv-cz5v00j.svg`；今日记录正文单独放大；顶部羽化范围下移加大；卡片黄底向黄绿色调整；时段分布横向参考线增强。
- 落地动作：`DailySummaryExport` 页脚新增 `导出时间 YYYY-MM-DD HH:mm`，保留无 `Generated on` 合同；专注记录列表增加两列导出布局并移除 legend chips；manifest 语义图标修正；CSS 更新标题、Markdown 正文、footer、顶部羽化和黄绿色卡片材质；Recharts grid/reference line 不透明度和 `strokeWidth` 加强；组件测试覆盖这些视觉合同。
- 后续约束：后续不要把 `专注记录` 的短图例 chips 恢复到记录卡，也不要让记录图标再次与睡眠图标重复；页脚可显示中文导出时间，但不得恢复英文 `Generated on`；卡片色应保持浅黄绿色而非高饱和偏黄；背景羽化只能作为原竖图上的叠层，不改变 `ExportedImageBackground.png`、顶端贴图和底端贴图合同。
- 关联模块：DailySummaryExport / figma asset manifest / DailySummaryExport.test / DailySummary export visual QA

- 日期：2026-06-25
- 对话类型：关键修改 / 防复犯
- 对话摘要：用户指出用户选项弹窗内容区与背景区分度不够，基础设置、AI 助手等页面不应继续依赖分割线分段；左侧页签栏不应跟着右侧内容一起滚动；右侧内容区需要显式滚动条且保持温室细滑块风格。
- 落地动作：用户选项弹窗继续复用 `GreenhouseModal`，内容区改为卡片分组；基础设置拆为“昵称与签名 / 称呼 / 界面”三张卡，AI 助手拆为“接入信息 / 连接与权限”两张卡；右侧页签内容使用独立滚动区并保留覆盖式细滑块，左侧页签栏从滚动区中脱离；补齐签名、模型、API Key、登录态 JSON 等输入槽的温室玻璃样式覆盖。
- 后续约束：后续调整用户选项或同类设置弹窗时，不要恢复大段分割线式布局；内容分组应优先用统一玻璃卡片；左侧导航必须保持固定可见，不能放进右侧滚动容器；内容滚动条必须是无底色轨道、覆盖式细滑块，不占内容宽高；密码框、组合输入框、多行文本和懒加载页签内输入框都要纳入主题覆盖，不得漏出纯白底。
- 关联模块：UserOptionsModal / UserOptionsModalContent / UserOptions settings tabs / GreenhouseModal / transient scrollbars

- 日期：2026-07-28
- 对话类型：关键修改 / 关键偏好 / 防复犯
- 对话摘要：用户要求健康记录睡眠/饮食两个子页面去掉包住全部子卡片的大卡片，让各子卡片直接放在共享温室背景上并与石墙对齐；同时要求用户选项弹窗不再只能点侧边栏切换，所有分区内容可以连续滚动，滚动时侧边栏选中分区同步变化且仍支持点选。
- 落地动作：健康页 workspace 改为透明布局容器，保留 scene / stage 的 full-bleed 与底部石墙对齐合同；睡眠/饮食局部卡片继续用独立温室玻璃材质。用户选项弹窗从互斥 Tabs 改为左侧导航 + 右侧单一连续滚动区，所有分区连续渲染，点击侧栏滚动到对应分区，滚动监听同步 active 状态。
- 后续约束：后续不要恢复健康页外层可见大底板，也不要让 scene、stage、hero 或页面根成为业务滚动容器；用户选项不应退回互斥页签内容模型，侧栏必须固定可见、可点选并随右侧连续滚动同步高亮。
- 关联模块：HealthRecord / HealthRecordScene / SleepHealthSection / DietHealthSection / UserOptionsModal / UserOptionsModalContent

- 日期：2026-08-18
- 对话类型：关键纠偏 / Figma 高拟真 / 防复犯
- 对话摘要：用户指出项目陪跑习惯打卡和重要日子首轮换肤的石墙上边缘、整体缩放和一级卡材质仍与已合格页面不一致，并要求逐项排查此前换肤页出现过的问题。
- 落地动作：项目陪跑共享头部与内容统一到最大 `1500px` 居中舞台，内容底部消费 `--greenhouse-stone-top-offset`；共享头部和一级面板统一使用凝露玻璃材质；进度页改为专属摘要、项目轨道和记录流，复用项目任务与进度命令但不复用 TaskManager 视图外壳；场景副标题接入 `useDailyQuote()` 每日格言；项目陪跑三子页、习惯页和倒计时页的互斥切换统一收敛到共享 `GreenhouseSegmentedControl`；修正习惯页错误头像、日历裁切和正式花植，将年月与月份切换放入打卡日历标题栏并移除占位按钮；按 Figma 源码重建倒计时台历、毕业帽、植物与记录图标语义，并移除无业务能力的提醒/更多/查看全部记录等占位控件；视觉 QA 增加三视口的底边、宽度、材质、滚动、卡片溢出、整月日期可见性及素材正反断言。
- 后续约束：项目陪跑不得恢复固定左右边距的超宽舞台、平面 `rgba` 一级卡或页面根滚动；不得把 sidebar 头像当业务装饰，也不得把倒计时整页 Figma 背景替换 App 共享 `garden-ground.png`；习惯整月日期必须完整可见，进度页业务滚动只允许出现在项目列表和记录流，习惯/倒计时业务滚动仍只允许出现在各自内部列表；项目陪跑三个子页切换和倒计时分类滑块必须保留局部过渡动画，减少动态效果时应退化为即时切换而不是跳变。
- 防复犯检查项：必须运行 `project-companion-progress`、`project-companion-habits` 与 `project-companion-countdowns` 专用视觉 QA，并人工查看 `1920x1080`、`2048x1216`、`1180x860` 九张截图；组件测试和视觉 metadata 必须同时验证进度摘要/项目卡/记录流、必需贴图存在、错误头像/整页背景不存在、头部与内容边缘一致、工作区贴石墙、凝露纹理与 blur 有效、标题栏年月控制不覆盖日期区、以及无效占位按钮已移除。
- 关联模块：ProjectCompanion / HabitTrackerScene / CountdownTimerScene / figma asset manifest / figma-greenhouse visual QA / shared greenhouse background

- 日期：2026-08-18
- 对话类型：关键纠偏 / 预加载 / 空态资产
- 对话摘要：用户要求项目陪跑进入后 3 个子页都先挂载并保活，习惯打卡的日期选择器切换成更贴合 greenhouse 风格的 DatePicker，进度/习惯卡片恢复真实业务流，并要求三个子界面的空态全部使用生成贴图。
- 落地动作：项目陪跑入口改为进度、习惯、倒计时三页同时挂载，只通过可见性和局部过渡切换；倒计时页隐藏态用 `active={false}` 暂停 tick；习惯页将原生日期输入换成 `DatePicker` + greenhouse 浮层；进度/习惯/倒计时空态统一使用 `GeneratedEmptyState` 和 `prop-project-companion-progress-empty`、`prop-project-companion-habits-empty`、`prop-project-companion-countdowns-empty`；进度页把外层大卡、二级列表/记录流和三级项目卡重新拉开层级，并把按钮视觉收拢到 greenhouse 合同。
- 后续约束：不要把项目陪跑回退成 lazy 三页、原生日期输入、默认 AntD `Empty` 或只在一处放空态按钮；倒计时记录流空态不再重复放“新建倒计时”；如果本地 `local_imagegen` MCP 进程仍然读取不到 key，不要改后端或换图片来源，继续沿用同名占位资产，等新任务/重启后再补真图。
- 防复犯检查项：项目陪跑测试必须覆盖三页初次挂载、切换方向、倒计时 active 开关、生成空态图、真实习惯 7 天游标和 greenhouse DatePicker；视觉 QA 必须检查项目陪跑三页空态图、习惯卡真实记录点、倒计时主卡和记录流不再出现默认 Empty 或重复新建按钮。
- 关联模块：ProjectCompanion / HabitTracker / CountdownTimer / generated-ui-assets / local_imagegen / greenhouse modal
- 日期：2026-08-19
- 对话类型：关键修改 / 启动预热架构约束
- 对话摘要：按开屏启动预热实施计划落地主进程提前建窗、原生 boot splash、启动单次全量读库、Splash 就绪门控、后台页面/图片预取，并把 MarkdownEditor 移出首屏入口。
- 落地动作：主进程 DB 就绪后先注册 startup snapshot 与 lifemanager-file 协议，再以 `show:false` 建窗并由 `ready-to-show` 显示；`index.html` 静态 boot splash 在 React Splash 挂载后释放；`dbSnapshot` single-flight 统一 ThemeProvider / App / DailySummary 读库；`startupReadiness` + `startupPreload` 提供最短 4.5s / 最长 8s 门控和后台调度；`vendor-mdxeditor` 不再进入入口 preload，NotesExport 仍保持运行时动态加载；新增 `verify-startup-build.mjs` 产物检查。
- 后续约束：不得恢复 `createWindow` 无 `show:false` / 无 `ready-to-show` 的启动顺序，也不得让入口静态引用 `vendor-mdxeditor`；`notes-export=1` / `focusFloating=1` 不得加载 startupWarmup 或发起启动 dbRead 预热；修改启动预热后必须跑启动定向测试、`scripts/verify-startup-build.mjs`，并在所有收尾命令后最后跑 `npm run dev`。
- 防复犯检查项：启动定向测试必须覆盖 boot splash 合同、dbRead 只调用一次、失败重试、Splash min/max gate 与 onFinish 单次触发；构建产物必须检查 `dist/index.html` 无 `vendor-mdxeditor` 且包含 `lm-boot-splash` 与 raw dbRead 预发起逻辑。
- 关联模块：electron/main / index.html / SplashScreen / dbSnapshot / startupWarmup / startupReadiness / startupPreload / DailySummary / vite.config / verify-startup-build

- 日期：2026-08-19
- 对话类型：关键错误 / 打包后白屏
- 对话摘要：最新版覆盖安装后，用户打开应用只看到浅绿纯色背景，任何界面都未渲染，且窗口无法拖动。
- 落地动作：通过安装版 `--enable-logging` 复现到 `vendor-antd` 内 `Cannot read properties of undefined (reading 'useLayoutEffect')`；根因是 `resolveManualChunk` 用 `/react/` 匹配时误把 `@lexical/react/*` 分进 vendor-antd，形成 `vendor-mdxeditor -> vendor-antd -> vendor-mdxeditor` 静态循环 chunk，导致运行时 React 绑定为 undefined；将规则收紧为 `/node_modules/react/`、`/node_modules/react-dom/`、`/node_modules/scheduler/`，循环消除后重新打包覆盖安装，并用 remote-debugging 验证 shell/titlebar/sidebar 已渲染。
- 后续约束：manualChunks 任何按包名匹配的规则都必须限定到 `/node_modules/<package>/` 根路径，禁止用 `/react/` 这类会误伤 `@lexical/react`、`@radix-ui/react-*` 等作用域包的前缀；改 Vite 分包后必须启动 `release/2.3.0/win-unpacked/LifeManager.exe` 做真实运行检查，不能只跑 `vite build`。
- 防复犯检查项：`scripts/verify-startup-build.mjs` 必须检测 App chunk 静态引用 `vendor-mdxeditor` 与静态 chunk 循环依赖；打包安装后至少用 `--enable-logging` 确认无 `Uncaught TypeError` / `Renderer process crashed`，并确认 DOM 中存在 `lm-app-shell` 与 `lm-shell-titlebar`。
- 关联模块：vite.config / electron-builder / vendor chunks / verify-startup-build

- 日期：2026-08-19
- 对话类型：关键错误 / 设置保存后界面回读过期
- 对话摘要：用户在用户选项中把开屏动画从关闭改为开启并保存，再次打开用户选项仍显示关闭；退出并重启后新值才出现，且开屏动画恢复正常。
- 落地动作：确认根因是启动预热引入的 raw db snapshot single-flight 缓存未在写操作后失效；`saveSettings -> appRepository.writeCollection -> updateDB` 已把新值写入主进程，但同一会话内 `getDB()` 仍复用启动时的旧 `window.__lmRawDbSnapshotPromise`。为 `dbSnapshot` 增加 `invalidateRawDbSnapshot`，在 `updateDB / replaceAllData / applySyncRecords / clearAllData` 写入成功后清空 inflight promise 与 inline 预发起 promise；同时监听 renderer `DB_UPDATED_EVENT`，其他入口广播更新后也让主窗口缓存失效。
- 后续约束：任何新增的 DB 写入口都必须同步触发 raw snapshot 失效，不能只依赖重启读取新值；single-flight 只应覆盖“同一次读取窗口”，写入成功后必须允许下一次 `getDB()` 重新向主进程读取。
- 防复犯检查项：必须保留 `src/services/db.snapshotInvalidation.test.ts` 覆盖“getDB -> updateDB -> getDB 重新读取”和“收到 DB_UPDATED_EVENT 后重新读取”；用户选项保存类回归必须覆盖关闭后重开弹窗仍显示新值。
- 关联模块：dbSnapshot / services/db / settingsRepository / UserOptionsModal / DB_UPDATED_EVENT

- 日期：2026-08-21
- 对话类型：关键修改 / 交互重构
- 对话摘要：用户要求重构笔记日记界面：删除顶部搜索/动作标题栏卡片，两个主卡直接顶到内容区顶部；原顶栏操作迁入左侧边卡片标题栏；去除旧“笔记工作区 / 工作区 basename / 工作区三点按钮”；把原右上三点菜单替换过来；新建笔记与新建文件夹提炼为单个新建按钮，搜索按钮只保留放大镜图标；点击搜索后左侧卡片变成搜索框加搜索结果区；笔记与日记改为滑动互斥切换。
- 落地动作：新增 `NotesLibrarySidebarHeader` 共享组件，Notes 与 JournalLibrary 均删除 `NotesTopBar` 运行时渲染；场景根顶部 padding 归零；笔记更多菜单合并分享项、导出、刷新、复制工作区路径、打开/切换根目录；日记更多菜单承载分享、刷新和打开根目录；搜索改为显式 `isSearchOpen` 界面态，搜索期间隐藏笔记导入区；切换复用 `GreenhouseSegmentedControl`；同步更新 Notes/Journal 组件测试、`figma-greenhouse-parity.mjs` 检查、AI 模块文档与产品文档。
- 后续约束：Notes / JournalLibrary 不得恢复顶部 `.notes-topbar` 运行时渲染；左侧标题栏不得重新显示 `笔记工作区`、工作区 basename 或旧的“工作区详情”三点按钮；搜索按钮必须保持仅放大镜图标，搜索打开后标题栏必须替换为搜索框且内容区必须切换为搜索结果；笔记/日记切换必须继续使用滑动互斥按钮，不能退回文字按钮或独立导航入口；数据边界仍保持 Notes 文件系统与 JournalLibrary lowdb `journals` 镜像分离。
- 关联模块：Notes / JournalLibrary / NotesLibrarySidebarHeader / GreenhouseSegmentedControl / notes.css

- 日期：2026-10-11
- 对话类型：关键修改 / AI 助手界面正式版
- 对话摘要：AI 助手页从 AntD 功能原型升级为正式版界面。经 9 轮拍板确认：旧功能区块（整理今日内容/执行记录/学业陪跑/记忆中心/回看）全部收敛进对话流+详情栏；输入区收缩为 6 胶囊并保留「本周复盘」「学业陪跑」快捷指令；候选组级「确认全部」仅对低风险新建类生效；确认键统一绿色胶囊基线，中高风险用琥珀徽章+描边警示；调参滑条删除改只读对比；复盘信在对话流只出轻摘要卡、全文移详情栏；传感器/心率/防破防机制等设计稿臆造功能全部不实施。
- 落地动作：重写 ChatShell/ChatMessageList/InspectorPanel/ComposerBar/ActionProposalCards 与 index.css；新增 ChatInfoBar/chatCards/chatCardUtils/useInspectorResize；页面移除旧区块并把记忆中心+回看迁入详情栏「依据」页签、执行记录迁入「历史」页签；handleCapture 补齐澄清块产出、澄清回答接入对话消息链路；同步 docs/ai/MODULES/ai-assistant.md、docs/product/modules/ai-assistant.md。
- 后续约束：不得为被移除的旧区块恢复页面直下渲染（能力已在详情栏承载，后续按「预制对话选项」规划回归）；输入区不得重新加入附件/语音/MCP/翻译/清消息等已拍板移除的入口；候选批量确认范围不得扩大到任务更新/睡眠等中高风险类型；「本周复盘」快捷指令是周复盘双入口合同的一半，不得随输入区收缩而移除。
- 关联模块：AIAssistant / ChatShell / chatCards / InspectorPanel / ComposerBar / aiChatOrchestrator / weekly-reflection

- 日期：2026-10-11
- 对话类型：关键修改 / 连接状态改判
- 对话摘要：原约束「连接状态区分成功/警告/失败/未验证」需在界面常驻显示；AI 助手正式版拍板时用户两次明确选择「连接状态不显示了」。
- 落地动作：AI 助手界面不渲染常驻连接状态指示（无四态圆点）；aiConnectionValidation 判定逻辑保留，模型未配置或请求失败时通过对话内错误反馈与配置引导呈现。
- 后续约束：AI 助手页不得恢复常驻连接状态指示；其他页面如需连接状态展示不受本条限制；若未来要恢复常驻显示必须先与用户二次确认。
- 关联模块：AIAssistant / aiConnectionValidation / aiToolCapabilityState


- 日期：2026-10-11
- 对话类型：关键修改 / AI 助手界面按设计稿精确复刻
- 对话摘要：上一轮「正式版壳层」被用户判定失败（整页被包裹在悬浮大卡片里、与设计稿比例位置差异过大、流程未走复刻 skill）。本轮按 exact-design-replication 情景 A 全流程重做：AI 助手页（key '11'）加入 SCENIC_PAGE_KEYS 满屏化；以 `.design/.figma` 87_534 为唯一数值真源（87_2 只补候选表单区，Stitch 不再取数值）重写全部壳层组件与样式（`.aiwb-*` 命名空间 + `--awb-*` 令牌）；两轮截图对比 + 视觉验收代理判定通过。
- 落地动作：重写 index.css / ChatShell / ChatInfoBar / ChatMessageList / chatCards / ActionProposalCards / ComposerBar / InspectorPanel；新增 ai-workbench-tokens.css 与 aiWorkbenchIcons.tsx；删除 useInspectorResize（详情栏固定 430px，页签轨常驻，面板默认展开）；App.tsx 满屏分支；同步模块文档、计划文档与验收记录（docs/plans/2026-10-11-ai-assistant-design-replication-{plan,acceptance}.md）。
- 后续约束：AI 助手页不得恢复页头大标题、固定高度悬浮大卡片或 viewport 滚动 padding；数值改动必须回引计划文档 AREA 规格或先改规格再改代码；Figma 与 Stitch 数值冲突时以 Figma SCSS 为准（裁定 R1/R2，主绿 #5b9745）；`.design` 导出图标为加密二进制不可用，图标以 aiWorkbenchIcons.tsx 重绘版为准，若拿到明文导出可逐个替换（待拍板）；发送钮不得设置 disabled 属性（测试依赖其可查询，busy 用 aria-busy 表达）；输入区入口取舍继续遵守上一条 2026-10-11 台账。
- 关联模块：AIAssistant / ai-workbench-tokens / aiWorkbenchIcons / App(SCENIC_PAGE_KEYS) / scripts/visual-qa/ai-workbench-*

- 日期：2026-10-12
- 对话类型：关键修改 / AI 助手去卡片化与比例放大
- 对话摘要：用户判定复刻版工作区「白色圆角面层 + 14px 绿灰外圈」仍是一张和内容区差不多大的大卡片，且整体文字与图标过小。拍板：放弃卡片容器，白底直接铺满内容区（除侧边栏与自定义标题栏）；字号图标整体升档到主流智能体阅读尺度。
- 落地动作：`.aiwb-workspace` 删除 margin/边框/圆角/阴影，`.aiwb-root` 底色改白，对话区与详情栏以 1px 分隔线区分，notice 通栏化；正文/气泡/输入框 15px、基准 14px、卡片标题 14、弱化信息 12；头像 36、卡片图标盒 32、发送钮 38、启动卡图标盒 44、页签轨 64、详情面板 460、正文列 760；同步 ChatMessageList/ComposerBar/ChatInfoBar/InspectorPanel/ChatShell/chatCards/ActionProposalCards 内联图标与 ai-workbench-tokens 令牌；实施计划见 docs/plans/2026-10-12-ai-assistant-cardless-workspace-proportion-plan.md。
- 后续约束：AI 助手页不得恢复「外圈底色 + 圆角 + 阴影」的浮动工作区卡片形态（2026-10-11「不得恢复固定高度悬浮大卡片」继续有效且加强为彻底去卡片）；正文字号不得回退到 13px 以下、图标不得回退到 12px 以下尺度；消息 / 动作 / 编排 / 持久化合同与 testid、aria-label 不随视觉改版变动。
- 关联模块：AIAssistant / ai-workbench-tokens / ChatShell / ChatMessageList / ComposerBar / InspectorPanel / chatCards / ActionProposalCards

- 日期：2026-10-18
- 对话类型：关键约束 / 存储迁移硬红线（lowdb JSON → SQLite 迁移，计划 `docs/plans/2026-10-18-storage-sqlite-migration-plan.md`）
- 对话摘要：主进程业务数据库从整文件 JSON（lowdb）迁移为单文件 SQLite（`%APPDATA%/lifemanager/lifemanager.db`，better-sqlite3 驱动，JSON 路径保留为回退）。本轮确立四条长期硬红线，后续任何涉及本地存储、打包、备份、密钥的改动都必须遵守。
- 落地动作：按计划切片实施存储层（`electron/storage/*`：schema / collectionCodec / sqliteStore / jsonMigrator）、`electron/db.ts` backend 三分支选择与首启自动迁移、迁移流程测试；同步 `docs/ai/ARCHITECTURE.md`、`docs/ai/DATA_MODEL.md`、`docs/ai/TESTING.md` 等口径文档。
- 后续约束（硬红线）：
  1. FTS5 全文检索延后：本轮只按混合路线预留 `ext_id / date / status / type` 列化字段，不建任何 FTS5 表；启用全文检索必须作为独立计划切片先行拍板。
  2. 密文不入库：safeStorage 加密的 API Key 密文只留在 electron-store 的 `config.json`，不得明文落库、不得写入 SQLite、不得改变其读取路径（`electron/ai/secretStore.ts` 零改动）。
  3. 渲染层零改动：存储引擎替换不触碰 `src/**`、`electron/preload.ts`、`index.html`；6 个 `db:*` IPC 通道与 `db:updated` 广播语义逐字保持，任何后续存储演进也不得打破该契约。
  4. 迁移基线只认 `%APPDATA%/lifemanager/db.json` 本体：目录内 `db.json.import-backup-*` 旧快照与仓库内 `artifacts/eval-backup-*` 评测快照一律不作为迁移基线；迁移必须幂等（已有可用库时跳过），迁移前自动备份 `db.json.pre-sqlite-<ts>` 并记录 md5，失败自动回退 JSON 路径。
- 防复犯检查项：改存储层前先读 `docs/ai/DATA_MODEL.md`「存储形态」（payload JSON 文本列是记录唯一真源，列化字段只是派生索引）；做备份 / 评测备份时以「关闭应用后复制 `lifemanager.db` 单文件 + md5」为准，不再按旧 `db.json` 口径操作；验收时必须核查 `git diff` 不含 `apps/server/`、`src/`、`electron/preload.ts`、`index.html`。
- 关联模块：electron/storage / electron/db.ts / docs/ai/DATA_MODEL.md 存储形态 / docs/ai/TESTING.md 迁移演练 / docs/plans/2026-10-18-storage-sqlite-migration-plan.md

- 日期：2026-11-23
- 对话类型：关键修改 / 桌面 UI 改版方向
- 对话摘要：用户与团队决定放弃植物花园拟真材质，后续整体界面改用新版轻量、简洁的视觉方向。
- 落地动作：通过 Figma MCP 只读核验 [新版「今日总结」](https://www.figma.com/design/GVbPZh4GR2J7qA9jEoSRU8/LifeManager--Copy-?node-id=31-1807) 及公共组件页，完成可读性和复刻可行性评估。本轮未实施新版界面。
- 后续约束：新版按新稿评估视觉还原范围。当前文件仅核验到一张完整业务页面，其他页面、交互状态和窗口尺寸规格按后续确认的设计稿确定。
- 关联模块：App Shell / DailySummary / 全局视觉规范

- 日期：2026-11-29
- 对话类型：关键约束 / 关键偏好（每日总结去卡片化范围）
- 对话摘要：用户审阅第一版去卡片化 HTML 原型后明确要求：每日总结必须一定程度保留现有 Figma 设计稿风格、适当加入并保留图标，设计稿作为重要风格参考；工作范围仅仅是「去卡片化」和「布局重排」，组件也必须按既有设计系统（`home-v1` 与 Figma Design Library 组件）来。
- 落地动作：更新交互原型 `docs/design/2026-11-29-decarding-prototype.html`，全面恢复 `home-v1` 的真实 3D/SVG 图标、棕榈光影、`ChillJinshuSong Compact` 字体、`HomeCheckbox` / `HomePill` / `HomeDuration` / `PaperButton` / `Tag` / `Segmented` 设计系统组件，仅保留去卡片化（拆掉 5 个非书写板块的白框与目标行整行色块）和布局重排；同步更新 `docs/plans/2026-11-29-paper-layout-decarding-phase1-plan.md` §4.3。
- 后续约束：改造每日总结（及后续参照设计稿的页面）时，不得把既有 Figma 设计稿的图标、字体、光影与设计系统组件替换成纯文字或原生浏览器简陋控件；去卡片化只消除多层白框套壳与冗余底色块，不推翻原设计风格。
- 关联模块：DailySummary / home-v1 / HomePrimitives / TaskManager / 设计系统组件

- 日期：2026-12-04
- 对话类型：关键约束 / 正式架构升级（去 L 型左右通高外壳 × 4×6 浅深主题 × 无分组 AI 优先侧栏，**正式替代上文 `2026-12-02` L 型外壳约束**；其中第 1、2、5 条窗口外壳与悬浮窗控留白条款已被文末 `2026-12-05`「方案 21：L 型一体外壳 + 四角圆角独立主画布」正式替代）
- 对话摘要：正式将交互原型 `docs/design/2026-11-29-decarding-prototype.html` 接入桌面应用：取消顶部 `48px` 独立 L 型标题行，升级为左右通高布局、右上透明轻悬浮窗口按钮、品牌区与顶栏空白区可拖动及双击最大化、无分组 AI 优先侧栏，以及仅本机生效的 4 档外观 × 6 套节律主题色系统。
- 落地动作与正式硬约束：
  1. **左右通高窗口外壳（替代 `2026-12-02` L 型外壳条目）**：左侧边栏固定展开 `232px` / 收起 `74px`（背景 `--lm-sidebar-bg`），右侧主内容区 `.lm-content-surface` 直接贴顶至 `y = 0`（取消左上圆角、上边框与 `::before`/`::after` 伪元素），左右之间仅保留一条自顶到底的 `1px solid var(--lm-paper-line)` 垂直分隔线；全屏专注模式（`.lm-content-surface--fullscreen`）下保持 `left: 0`、无左边框并隐藏悬浮窗口控制钮。
  2. **悬浮窗口控制与顶栏拖动**：`.lm-shell-titlebar` 改为右上角透明轻悬浮容器（`height: 52px; z-index: 38; pointer-events: none`），仅内部 `.window-controls` 允许点击并设 `no-drag`；页面顶栏右侧统一留白 `padding-inline-end: var(--lm-win-controls-inset, 134px)`；`.lm-sidebar-logo`、`.paper-topbar`/`.lm-topbar` 空白区及 `.lm-window-drag-band` 设 `-webkit-app-region: drag` 与双击 `handleMaximize`，按钮/输入框/标签切换器统一 `no-drag`；深色模式与 `.focus-canvas.is-dark-surface` 下窗口控制图标自动反白亮显。
  3. **全站分割线与侧栏规范**：页内顶栏下方仅保留单条 `1px solid var(--lm-paper-line)` 轻底线，去掉侧栏分组分割线与冗余卡片外框；侧栏默认顺序改由「AI 助手(`'11'`)」置顶、次位「每日总结(`'1'`)」，但冷启动默认打开页仍保持 `'1'`（每日总结）；通过 `sidebarOrderVersion = '2'` 对未手动调整过顺序的历史用户自动迁移，用户自定义排序完全保留；导航图标统一继承 `currentColor` 且收起/展开横向位置零偏移（左侧 padding 固定）；左下角提供深浅快捷切换钮（`schedule`/`system` 模式下支持当前半天/会话临时接管，不覆盖持久化设置）。
  4. **本机外观与云同步隔离**：4 档外观模式（`light` / `dark` / `schedule` / `system`）× 6 套节律主题色（含 `soil` 沃土）及随时间自动切换（`colorModePref`、`themeAccent`、`themeTimeAuto`）统一归入 `AppSettings['interface']`（`DeviceSettings`），严禁写入 `USER_SETTINGS_PATHS` 或改动 `apps/server/*`；主进程 `BrowserWindow`、`index.html` `#lm-boot-splash`（深色暖炭 `#161513` / `#ECEAE6`）、`ThemeProvider` 与 `antdTheme` 算法同源联动，旧 `general.theme` 仅作首次兼容迁移读取。
  5. **未改造页面与历史兼容策略**：尚未进入试点重构的 7 个页面通过 `src/styles/home-v1-frame.css` 中的 `--lm-frame-*` 别名（映射到 `--lm-paper-*` 与 `--lm-sidebar-bg`）及 `.lm-window-drag-band--slim`（顶部 `10px` 拖动带，避免遮挡页内 52px 顶栏中心按钮）平滑过渡；`StartupThemeSnapshot` 保留既有字段确保 `buildStartupThemeSnapshot` 与既有启动快照契约向后兼容。
- 关联模块：App Shell / ThemeProvider / startupTheme / settings / paper-overlays / DailySummary / AIAssistant / 全站设计系统

- 日期：2026-12-05
- 对话类型：关键约束 / Batch B 周历与笔记日记 1:1 原型复刻
- 对话摘要：用户明确否决“参考原型调整现有界面”的做法，要求周历面板（`Calendar`）与笔记 / 日记库（`Notes` / `JournalLibrary`）按 `docs/design/2026-11-29-decarding-prototype.html` 的 `#page-calendar` 与 `#page-notes` 1:1 重建，同时保留全部真实功能：课程 / 学期 / 拖拽排期、MDXEditor、文件树拖拽与右键、PDF 导出、搜索、标题大纲、日记库镜像边界；顶栏右侧必须用 `--lm-win-controls-inset` 避让窗口按钮且空白区可拖动 / 双击最大化；大纲顶部至少 `52px` 安全带；浅色、深色暖炭与 6 套主题都要可读。
- 落地动作：原型 CSS 原样抽取为 `calendar-prototype.css` / `notes-prototype.css`，DOM 按原型类名重建；Calendar 使用原生 HTML5 拖拽与 15 分钟吸附，左栏 / 右栏拆为纯展示组件；Notes 新增 `PrototypeFileTree`，隐藏 MDXEditor 旧标题栏并把标题编辑移入 `notes-stage-head`；JournalLibrary 复用同一原型工作台。
- 后续约束：
  1. 已确认为 1:1 复刻的页面，不得再以“参考原型微调”为由保留旧卡片外壳；类名与层级直接对齐原型，样式差异必须能定位到原型来源。
  2. Notes 仍以 `window.notesAPI` 文件工作区为唯一数据源；JournalLibrary 仍以 `window.journalLibraryAPI` 镜像 `DBData.journals`，不得新增独立存储。
  3. Notes 编辑器不得降级为普通文本框；MDXEditor、文件树拖拽 / 右键、PDF 导出、搜索、标题大纲必须同时存在。
  4. ~~大纲顶部安全带最小 `52px`；顶栏右侧必须保留窗口按钮安全区。~~（已被文末 `2026-12-05` L 型一体外壳正式替代：窗口按钮上移至全局 `38px` 顶栏，大纲顶部改回 `14px`、各页顶栏左右对称。）
  5. 每次改动必须同时验证浅色与深色暖炭，并覆盖 `soil` 沃土等 6 套主题的 token 路径。
- 关联模块：Calendar / WeekView / Notes / JournalLibrary / PrototypeFileTree / NotesOutlineRail / calendar-prototype.css / notes-prototype.css / decarding-batch-b-electron-check

- 日期：2026-12-07
- 对话类型：关键约束 / Batch C 四页去卡片化收尾轮（严格 1:1 命名口径，取代决策 P-10 / S-8）
- 对话摘要：用户在实机截图对比收尾时明确要求专注时钟、健康记录、项目陪跑、数据统计四个页面严格照原型 1:1，界面叫法以原型原文为准；计划 `docs/plans/2026-12-05-batch-c-four-pages-decarding-plan.md` §12.1 的 P-10（沿用「进度任务」「新建倒计时」）与 S-8（沿用「导出统计图」）因此被取代。
- 落地动作：项目陪跑页签 / 标题改为「进度项目 / 习惯打卡 / 重要日子」，右上新建按钮「新建项目 / 新建习惯 / 新建重要日子」，弹窗标题「新建 / 编辑重要日子」，习惯频率标签「每日」，空态提示同步；重要日子主卡与列表行日期改为中文长日期（`formatSceneLongDate`，仅该场景使用，未动公共 `formatDate`）；数据统计顶栏按钮改「导出报告」、睡眠分类页 KPI 改「平均睡眠」、速览改「喝水达标」；相关测试断言随改。
- 后续约束：
  1. 命名新口径：用户明确要求 1:1 复刻时，界面叫法以原型原文为准；只有涉及真实数据含义不同时才保留应用自己的叫法（已回填 §2.2 命名一致 Gate）。
  2. 仍然保留的决策：H-2（餐后感受保持 6 档、睡眠影响因素保持全部标签——是存进记录并参与同步的真实数据）、F-4（专注页默认纸面背景）、S-5（热力图三档窗口切换）、S-9（不编造目标值、不画基准线）。
- 关联模块：ProjectCompanionSceneHeader / CountdownFormModal / CountdownTimerScene / StatisticsScene / statisticsRange / GUARDRAILS §2.2 / batch-c 计划文档 §12.1

- 日期：2026-12-07
- 对话类型：防复犯 / 通用弹窗 PaperModal 的最小高度与内容区高度在弹窗范围内被多算
- 错误现象：健康页短表单弹窗（睡眠 CSV 导入、睡眠记录、饮食录入、饮水目标、餐盘图标）标题区被撑到约 101px（应为 68）、按钮区约 94px（应为 64），表单结束后到按钮之间多出约 50~60px 空白带；下拉框与底部按钮之间也出现多余空白。
- 原因：通用弹窗 `PaperModal` 经 portal 挂在页面根节点之外的 body 下，不在任何全局盒模型重置范围内，外框 / 标题区 / 按钮区按 content-box 计算，写好的最小高度 68 / 64 按「不含内边距」理解，实际渲染成含内边距的 101 / 94；另外内容区自身没有定位，弹窗量「内容自然高度」按子元素 offsetTop 计算，会把标题区高度重复算进内容区。
- 正确做法：本轮只在各弹窗范围内修——`HealthRecordScene.css` 给五个弹窗补 `box-sizing: border-box` 与内容区 `position: relative`；项目陪跑「新建项目」（`pc-quick-modal`）、专注补录（`focus-log-paper-modal`）、统计导出弹窗也各自按弹窗范围修。通用文件 `src/components/paper/PaperModal.tsx` 与 `PaperModal.css` 未动，是否全站统一修待用户拍板；在此之前新弹窗出现同类空白带，先按弹窗范围补同样两条样式，不要顺手改通用文件。
- 防复犯检查项：新增弹窗后必须在隔离数据目录实机截图核对标题区 / 按钮区高度与底部空白带；改动内容高度测量相关逻辑时，确认内容区是定位容器。
- 关联模块：PaperModal / HealthRecordScene.css / SleepCsvImportModal / SleepRecordModal / focus-log-paper-modal / pc-quick-modal / StatExportModal

- 日期：2026-12-07
- 对话类型：防复犯 / 原型响应式分界数值不能直接照抄到应用
- 错误现象：健康页照抄原型 880px 容器查询分界后，窄窗口下左「最近记录」栏过早折成页顶横排；统计页照抄原型 980px 分界后窄版排法同样提前触发。
- 原因：原型 `2026-11-29-decarding-prototype.html` 的分界数值是在它自己的宽导航栏（约 298px）之外量的；应用左侧是窄图标栏（约 74~75px），同一窗口宽度下页面外壳比原型宽约 220px，照抄分界等于提前进入窄版。
- 正确做法：分界按应用实际页面外壳宽度换算——健康页 880 调到 1100（`health-prototype.css` 容器查询），统计页 980 调到 1100（`stat-prototype.css` 与 `StatisticsScene.tsx` 的 `STAT_NARROW_SHELL_WIDTH`）。后续移植原型分界数值时，先确认原型的量法基准，再与自己的外壳宽度做差换算，不得直接照抄。
- 关联模块：health-prototype.css / stat-prototype.css / StatisticsScene / HealthRecordScene / decarding-batch-c-electron-check

- 日期：2026-12-06
- 对话类型：关键约束 / Batch C 数据统计 1:1 原型复刻（决策 S-1 / S-4 / S-5 / S-7 / S-8 落地）
- 对话摘要：用户确认数据统计页按 `docs/design/2026-11-29-decarding-prototype.html` 的 `#page-statistics` 1:1 重建，同时全部真实统计能力 100% 保留；旧「横向分页舞台 + 分类短文案胶囊」与原型「左维度目录 + 同页多图」骨架互斥，经用户拍板（决策 S-1）按原型废除翻页；热力图数据窗口拍板为「默认近 60 天原型形态 + 近 60 天 / 近半年 / 近一年三档切换」（决策 S-5）；本节条款与测试合同已随此修订。
- 落地动作：`stat-prototype.css` 按原型 PAGE 7 / 第二轮 / 时段堆叠 / 无右栏 / 第十四轮段原样抽取（`#page-statistics` 前缀换算为 `.stat-shell` 作用域）；`StatisticsScene.tsx` 重建为 `stat-shell > wb-topbar + wb-workbench + stat-tooltip` 骨架，左维度目录 7 项全名 + 实时徽标；顶栏四页签 today/week/month/year + 日历图标钮开 RangePicker（自定义区间保留，决策 S-2）；导出改走 `StatExportModal`（仅 PNG 通道，决策 S-3）；`buildProgressHeatmapCells` 窗口参数化（60/184/366 天、锚今天、上限 400 防御）；旧分区组件（Focus/Progress/Sleep/Diet/CustomPieLabel/progressChart/GitHubHeatmap）与死测试删除，`SLEEP_FACTOR_META` 迁至 `src/constants/sleepFactors.ts`；滚动白名单收窄为 `statistics-heatmap-scroll`。
- 后续约束：
  1. 统计页 1:1 复刻已定稿：不得恢复横向翻页舞台、分类短文案胶囊与旧 `statistics-workspace` 卡片语言；样式差异必须定位到 `stat-prototype.css` 的原型来源行段。
  2. KPI 与图卡读数一律由 `statisticsMetrics.ts` 派生真实数据，不得写死演示数值（决策 S-9）；无目标字段时不得虚构目标值，改为真实可得指标（任务完成率 / 作息达标率 / 喝水达标）。
  3. 热力图三档窗口（近 60 天 / 近半年 / 近一年）锚定「今天」、末格为今天；一年前的活动不在本期窗口范围，若需更长窗口由用户另行扩展。
  4. 导出按钮文案照原型为「导出报告」（2026-12-07 严格 1:1 收尾轮取代 S-8 的「沿用导出统计图」）；弹窗下拉只保留真实存在的 PNG 通道，不得放假的 Markdown 入口。
- 关联模块：StatisticsScene / stat-prototype.css / statisticsMetrics / statisticsPageModel / StatExportModal / statisticsScrollContracts / decarding-batch-c-electron-check

- 日期：2026-12-05
- 对话类型：关键约束 / 正式架构升级（**方案 21：L 型一体外壳 + 四角圆角独立主画布**，**正式替代 `2026-12-04` 去 L 型左右通高外壳、悬浮窗控留白及 `2026-12-05 Batch B` 第 4 条安全带约束**）
- 对话摘要：用户确认最新视觉原型 `docs/design/2026-11-29-decarding-prototype.html` 的桌面端窗口外壳改版定稿，将主窗口从「左右通高无顶栏」升级为对标 OpenCode / Antigravity 桌面端的「L 型一体外壳 + 四角圆角独立主画布」。
- 落地动作与当前权威规范：
  1. **L 型外壳底板与令牌真源**：浅色模式 `--lm-sidebar-bg` 为 `color-mix(in srgb, var(--lm-paper-accent) 4%, var(--lm-paper-surface-subtle))`，深色暖炭模式为 `color-mix(in srgb, var(--lm-paper-accent) 2.5%, #121110)`；`body` 与 `.lm-app-shell` 统一使用 `var(--lm-sidebar-bg)`，消除窗口边缘透白；`--lm-win-controls-inset` 从 `134px` 调整为 `20px`。
  2. **顶部 `38px` 独立全宽标题栏 `.lm-shell-titlebar`**：`--lm-shell-titlebar-height: 38px`，底色 `var(--lm-sidebar-bg)`，与下方左侧栏无缝拼接且中间不画分割线；空白区启用 `-webkit-app-region: drag` 并绑定双击最大化（`handleMaximize`），交互按钮全部设 `no-drag`。标题栏左侧放置 `18×18` 品牌图标、`13.5px / 600` 常显品牌文字 `LifeManager`（侧栏收起至 `74px` 时保持常显）与 `26×26` 圆角 `6px` 侧栏折叠钮 `.lm-sidebar-collapse-button`；右侧垂直居中放置 `34×26` 圆角 `6px` 三颗窗口控制按钮 `.window-controls`，并移除 `.focus-canvas.is-dark-surface` 窗口按钮颜色覆盖。
  3. **左侧栏与独立四角圆角主画布**：左侧栏 `.lm-app-sidebar` 从 `top: 38px` 起至底边，移除内部重复品牌行与底部折叠钮，底部保留头像入口、深浅切换与设置按钮；主内容区 `.lm-content-surface` 改为 `top: 38px; right: 8px; bottom: 8px; left: var(--lm-sidebar-width); border: 1px solid var(--lm-paper-line); border-radius: 12px; box-shadow: var(--lm-paper-shadow-card); overflow: hidden;`，并移除旧 `.lm-window-drag-band`。
  4. **专注真全屏沉浸模式**：`.lm-app-shell--fullscreen` / `.lm-content-surface--fullscreen` 下隐藏 `.lm-app-chrome`（标题栏与左侧栏），主内容区 `top/right/bottom/left/border/border-radius/box-shadow` 全部归零，保持 `100vw × 100vh` 零边缘铺满。
  5. **业务页面顶栏对称化**：清理 Notes/JournalLibrary（`notes-right-rail` 顶部内边距 `52px→14px`，`.notes-stage-head` 左右对称 `14px`，清理 `1280px` 以下 `254px` 特殊留白）、Calendar、TaskManager、AIAssistant、DailySummary 及通用 `.paper-topbar` 中依赖旧悬浮窗口按钮的 `134px` 叠加留白与页内拖窗条。
- 关联模块：App Shell / paper.css / shell.css / home-v1-frame.css / Notes / Calendar / TaskManager / AIAssistant / DailySummary / FocusTimer

- 日期：2026-12-07
- 对话类型：防复犯 / 通用弹窗高度治理收口到公共样式，逐弹窗临时补丁全部清除（取代同日上一条「按弹窗范围修」的过渡口径）
- 错误现象：上一轮的过渡做法是在健康、专注、项目、统计、纸面浮层等各页样式文件里给单个弹窗逐个补「尺寸含内边距」与「内容区定位」两类声明；全站通用弹窗 PaperModal 本身的标题区仍约 101px（设计意图 68）、按钮区约 94px（设计意图 64）、内容下方约 101px 空白带，全站其余弹窗也依旧。全量盘点确认上一轮 9 处补丁里有 2 处打在根本没被任何业务代码挂载的组件上（DietEntryModal、DietIconPicker 两个饮食弹窗组件），补丁长期不生效。
- 错误方向：全站共用骨架的尺寸类、定位类声明散落在各页样式文件逐弹窗修补，越补越乱；打补丁前没确认组件真的被挂载，也没先全站盘点使用点、用回归脚本留修复前基准。
- 正确做法：尺寸类、定位类声明只放公共文件 `src/components/paper/PaperModal.css`——标题区 / 内容区 / 按钮区统一 `box-sizing: border-box`（弹窗挂在 body 下、不在全局盒模型重置范围内），内容区加 `position: relative` 并注明「量高逻辑依赖此行，勿删」，外壳 `.paper-modal__shell` 不加 border-box（外壳边线在三个区块之外，按边框算会让内部可用高度少 2 像素）；清掉 `HealthRecordScene.css`（21 行）、`focus-prototype.css`（2 行）、`paper-overlays.css`（3 行）、`stat-prototype.css`（3 行）里的逐弹窗补丁，紧凑设计规则全部保留；改 PaperModal 前用 `scripts/visual-qa/paper-modal-height-regression.mjs` 留修复前基准、跑修复后把关（用法见 `docs/ai/TESTING.md` 3.4.3）。
- 触发条件：修改 PaperModal 或任何全站共用弹窗骨架的尺寸、定位、量高逻辑，或想给某个弹窗单独打高度 / 间距补丁时。
- 防复犯检查项：共用骨架的尺寸 / 定位声明只放公共文件，禁止在各页样式文件里给单个弹窗补高度补丁；打补丁前先确认组件真的被业务代码挂载；改 PaperModal 前先全站盘点使用点并跑回归脚本留基准；外壳尺寸不按边框算。
- 关联模块：PaperModal / PaperModal.css / HealthRecordScene.css / focus-prototype.css / paper-overlays.css / stat-prototype.css / scripts/visual-qa/paper-modal-height-regression.mjs / docs/plans/2026-12-07-paper-modal-global-height-fix-plan.md

- 日期：2026-12-11
- 对话类型：关键约束 / 新版 AI 助手测试体系建设与持续优化（用户首轮 5 项拍板）
- 对话摘要：主控对话进入「新版 AI 助手测试体系建设与持续优化」阶段，用户拍板确定 5 项长期运行口径：① 日常以高性价比模型为主并设单轮请求/费用熔断，重大版本前加跑旗舰模型对照；② 真模型首批评测同时覆盖「安全隐私/修改确认与撤销红线 + 14 项技能选对与多步工具调用」及「高频日常体感（卸载大脑、精力排期、日记笔记深查、情绪安抚、富文本排版）」；③ 报告分级输出——小规模定向复测出简明文字摘要（`compact`），阶段完整摸底或版本对比出「大白话深色 HTML 网页版 + 完整技术 Markdown 版」双版本报告（`full`）；④ 实机模式允许连本机应用跑，但强制在跑分前后使用升级后的保护脚本做备份与校验恢复；⑤ 先完整搭好测试地基并跑完首轮摸底，汇总问题清单交用户拍板后再分批派子代理在独立工作目录修复与回归对比。
- 落地动作：保留 `scripts/eval/run-eval.mjs` 与 `src/services/aiChatOrchestrator.ts` 原有边界零改动；新建 `docs/plans/2026-12-11-ai-agent-eval-stage1-foundation-plan.md`、`docs/testing/agent-live-eval-cases.json`、`scripts/eval/run-agent-live-eval.mjs`、`scripts/eval/agent-eval-seed.mjs`、`scripts/eval/agent-eval-smoke.mjs`、`scripts/eval/generate-agent-eval-report.mjs`、`docs/testing/ai-agent-eval-and-optimization-workflow.md` 与 `docs/testing/ai-agent-eval-issue-ledger.md`；将摸底前发现的 `local_only` 自动注入漏洞登记为 `ISS-001`（P0），待摸底完成后统一分批修复。
- 后续约束：
  1. 严禁修改 `scripts/eval/run-eval.mjs` 对 `/src/services/aiChatOrchestrator.ts` 的历史调用合同。
  2. 所有新版评测与报告脚本必须在入口固定锚定日期 `ANCHOR_DATE = '2026-12-11'`（按 §2.9 写入报告与控制台），严禁在断言中隐式取系统当前日期。
  3. 实机运行 `run-agent-live-eval.mjs`（`--mode cdp`）或对真实库写种子前，必须强制验证 `--backup-tag` 对应的备份 manifest 与 MD5 完整。
  4. 脚本内调用 PowerShell 优先使用 `pwsh`，仅在环境无 `pwsh` 时兜底 `powershell.exe`。
- 关联模块：electron/ai/eval/* / scripts/eval/* / docs/testing/agent-live-eval-cases.json / docs/testing/ai-agent-eval-and-optimization-workflow.md / docs/testing/ai-agent-eval-issue-ledger.md / docs/ai/TESTING.md §3.9.2

- 日期：2026-12-17
- 对话类型：关键修改 / 关键偏好（全 14 界面 Bug 排查 16 项产品规则拍板）
- 对话摘要：完成全软件 14 个界面的只读排查（153 项独立缺陷）后，用户对 15 项需取舍规则及「新的一天（`dayStartHour`）」熬夜换日机制全部拍板定案，并要求高并行按阶段系统清零全部缺陷。
- 落地动作：写入详细实施计划 `docs/plans/2026-12-17-full-ui-bug-audit-remediation-plan.md`；新建全站逻辑今天工具 `src/utils/logicalDate.ts` 与命令串行队列 `src/utils/commandQueue.ts`；分阶段并行修复主进程与全站 14 个界面。
- 后续约束：
  1. 全站日期涉及「今天 / 昨日」及专注跨夜切分点统一服从 `settings.schedule.dayStartHour` 逻辑今天口径（默认 `0` 时与自然日完全一致）。
  2. 15 项产品取舍按 2026-12-17 偏好台账严格执行，不得私自改回冲突口径（如四象限不跟随开关、日记弹窗加回取消按钮、无痕模式留本地历史或专注跨夜编辑连删另一天分片等）。
- 关联模块：全站 14 个界面 / `src/utils/logicalDate.ts` / `src/utils/commandQueue.ts` / `electron/db.ts` / `docs/plans/2026-12-17-full-ui-bug-audit-remediation-plan.md`

- 日期：2026-12-19
- 对话类型：关键修改 / 关键偏好（全仓 130 项时间计算排查 12 项产品规则全选推荐拍板 `111111111111`）
- 对话摘要：完成全仓 318 个文件的时间与日期计算逻辑只读排查（去重 130 项问题：P0 9、P1 65、P2 46、P3 10）后，用户确认全部 12 项产品规则均采用推荐方案（`111111111111`），启动分波次系统性修复。
- 落地动作：写入正式实施计划 `docs/plans/2026-12-19-time-calculation-audit-remediation-plan.md`；扩展 `src/utils/logicalDate.ts`、新增 `src/utils/habitSchedule.ts` 与 `src/hooks/useLogicalToday.ts` 作为全站唯一时间与排期基座；并行修复主进程与全部业务域。
- 后续约束（12 项已定口径）：
  1. 统计页进行中当前周期（本周/本月/本年）的分母、习惯缺卡与项目状态截断至逻辑今天，历史完整周期按整周期计算。
  2. 首页睡眠卡片保留近 7 天滚动平均并改标「近 7 天平均」；周次徽标同步响应 `startOfWeek`。
  3. 睡眠页顶部 KPI 与底部近七天趋势洞察统一按净睡眠（扣除入睡耗时）计算，底部跟随选中日并在标题写明起止日期范围。
  4. 月重复任务/习惯（29/30/31 日）与年重复任务（2 月 29 日）遇小月/平年自动吸附当月最后一天，大月/闰年自动回原日期。
  5. 首页明日计划数字、每日总结导出与明日计划弹窗三处统一仅数未完成项，弹窗内只读列出明日重复任务与跨天区间任务。
  6. 熬夜换日凌晨时段，周历列头「今天」高亮留在逻辑今天（前一天），当前时间横线画在真实物理日期列对应时刻。
  7. 周历「快捷排入空档」排今天时跳过已过去时段，剩余全满提示「今日剩余时段已排满」不自动改期。
  8. 习惯打卡近 7 天圆点中非排期休息日置灰标为「休息日」并禁止点击打卡。
  9. 全站（含主窗口、专注悬浮窗、周历、`formatTime`）12 小时制统一输出 `AM / PM`（如 `02:05 PM`）。
  10. 日历、统计、周回顾等业务数据严格遵循 `startOfWeek`，中文自然语言口语「本周/下周/上周」在 `startOfWeek=0` 时保持周一至周日习惯。
  11. 回收站补齐超 7 天自动彻底清理机制（启动清理 + 命令入口），并修准剩余天数与「已过期」展示。
  12. 番茄钟休息段禁弹久坐提醒、多轮跨轮累计专注时长触发久坐提醒；倒计时休眠超时唤醒按理论到点时刻结算。
- 防复犯检查项：禁止直接对 UTC ISO 字符串执行 `.slice(0, 10)` 或 `.slice(11, 16)` 当作本地日期/钟点；`FocusLog` 拆分与冲突检测必须显式区分 `dateKind: 'physical' | 'logical'`；习惯排期统一复用 `src/utils/habitSchedule.ts`；非法日历日（如 `2026-02-31`）必须经 `isValidCalendarDate` 校验阻断。
- 关联模块：全站时间基座 / `src/utils/logicalDate.ts` / `src/utils/habitSchedule.ts` / `src/hooks/useLogicalToday.ts` / `docs/plans/2026-12-19-time-calculation-audit-remediation-plan.md`

- 日期：2026-12-20
- 对话类型：关键修改 / 关键偏好（AI 助手界面极简高级化重构定稿，P1–P8 全部落地）
- 对话摘要：用户对照主流通用 AI 智能体体验要求优化 AI 助手界面，完成体检与独立交互原型确认后拍板直接实施（`2,直接实施`）。
- 落地动作与当前权威规范：
  1. 进入 AI 助手工作台（`key === '11'`）时自动折叠主侧栏为图标轨（离开恢复，手动操作后清除）；右侧工作台默认关闭（`defaultInspectorOpen: false`），展开默认宽度 `400px`（`RIGHT_INSPECTOR_DEFAULT_WIDTH` 与 `--awb-panel-width` 同步）。
  2. 输入区保持单行 `flex-wrap: nowrap` 工具栏：左侧 `+` 工具菜单与 `/` 快捷指令菜单，开启态功能以可关闭微胶囊提示；右侧为自适应宽度「模型 · 思考」合并弹层（内嵌思考深度与回复篇幅分段控件）及发送/停止钮；弹层展开时澄清坞自动收折单行并通过 `--aiwb-popover-clearance` 动态抬高保证零重叠。
  3. 待审批项确立「流内轻摘要卡 ↔ 右侧工作台单点编辑」分工；`ActionProposalCards` 标题独占一行、按钮放底部水平栏；`ActivityTrace` 仅在流式生成态自动展开，结束后自动收起；历史消息操作条 Hover/Focus 显现。
  4. 伴随抽屉隐藏重复「返回原页面」与来源徽标，精简外层抽屉头部；窄窗（`<= 1160px`）与抽屉展开右栏使用 `var(--lm-dialog-backdrop)` 暗化遮罩覆盖并提供「返回对话」按钮；禁止在 AI 样式文件新增 `backdrop-filter` 或在 `ai-workbench-tokens.css` 写入硬编码 `#hex`。
  5. `CandidateCards.tsx` 维持象限/状态/场景非标准英文枚举的中文归一化映射，严禁向界面漏出原始英文枚举值（如 `important_not_urgent`）。
  6. `.aiwb-dock` 显式保留 `box-sizing: border-box` 防止窄抽屉内右边缘溢出。
- 关联模块：AI 助手 / `src/App.tsx` / `src/pages/AIAssistant/*` / `src/components/AIAssistant/*` / `src/styles/ai-workbench-tokens.css` / `docs/plans/2026-12-20-ai-assistant-ui-redesign-plan.md`

- 日期：2026-12-21
- 对话类型：关键修改 / 关键偏好（AI 助手全面去框线化、纯白轻浮输入框、顶栏纯图标去重与欢迎页点阵背景）
- 对话摘要：用户反馈首版改版仍存在框线与分割线过多、浅色输入框底色偏深、顶栏右侧三按钮无需中文且工作台图标需更贴切、右栏栏头折叠钮重复、顶端「每日总结 + 日期」无交互意义，并要求新对话空态把输入框置于界面中部且配随鼠标变化的软件图标点阵背景。
- 落地动作与当前权威规范：
  1. **全面去框线**：AI 工作台按钮、图标外框、输入框、顶栏底线、右栏栏头底线、卡片、澄清坞与弹层禁止回退硬 `1px` 线框，一律通过柔和表面色阶差（主区 `--awb-bg`、侧栏/右栏 `--awb-surface-soft` 或深色 `--awb-surface`）、轻量环境投影、悬停浅底与聚焦光环区分层次；浅色输入框固定为纯白 `var(--lm-paper-surface-elevated)`，深色固定为柔和暖炭 `var(--lm-paper-surface-subtle)`。
  2. **顶栏极简纯图标与唯一入口**：记忆中心、工作台（使用 `WorkbenchIcon` / `appstore` 2×2 模块图标）、设置（含伴随抽屉头部设置钮）统一为无边框纯图标按钮，0 计数不显示数字、非零用紧凑右上角标；右栏栏头不再重复放置折叠钮或抽屉返回钮（`ai-inspector-collapse-toggle` / `ai-inspector-drawer-back` 均已删除），展开与收起统一由顶栏工作台图标（及窄窗/抽屉遮罩）控制；`ChatInfoBar` 不再展示无交互的来源与日期死胶囊，仅在无痕模式或联动详情展开时显示。
  3. **新对话居中欢迎页与交互点阵背景**：空会话按「问候语 → 居中输入框 → 紧凑 4 张快捷入口卡」布局，背景使用 `StartupDotMatrixBackground` 渲染 LifeManager 三阶成长柱 + 叶片镂空点阵，随鼠标移动/悬浮平滑改变深浅、尺寸与当前主题强调色，并尊重 `prefers-reduced-motion`。
- 关联模块：AI 助手 / `src/App.tsx` / `src/pages/AIAssistant/*` / `src/components/AIAssistant/StartupDotMatrixBackground.tsx` / `src/components/AIAssistant/ChatInfoBar.tsx` / `src/components/AIAssistant/InspectorPanel.tsx` / `src/styles/ai-workbench-tokens.css` / `docs/plans/2026-12-21-ai-assistant-borderless-and-welcome-redesign-plan.md`

- 日期：2026-12-21（第三轮）
- 对话类型：关键修改 / 关键偏好（右上角职责拆分为方案 2 + 欢迎页点阵应用图标上移零遮挡）
- 对话摘要：用户反馈欢迎页点阵应用图标被输入框与快捷卡遮住，且右上角三枚按钮逻辑混乱（记忆与工作台共抢右侧栏、齿轮设置弹出全局「用户选项」），并拍板采用方案 2。
- 落地动作与当前权威规范：
  1. 欢迎页点阵应用图标锚定在问候语正上方的专用占位槽 `ai-startup-emblem-slot`（`176/132/112px` 响应式），禁止再把主图标置于输入框正后方被遮挡。
  2. 顶栏右上角固定只保留 2 枚互不干扰的无框线纯图标按钮：`ai-topbar-memory-btn` 打开基于 `PaperModal` 的独立 `MemoryCenterModal`（「记忆与画像」，跨对话档案）；`ai-topbar-inspector-toggle` 专控右侧 `InspectorPanel`（「工作台」，仅含当前对话的候选/动作/依据与回看/历史，不得再放重复的记忆切换条）。
  3. 禁止在 AI 页顶栏或伴随抽屉头部重新放置打开全局「用户选项」的设置齿轮；「配置接口」入口统一放在 `ModelSelect` 弹层底部（`ai-chat-model-settings`），抽屉内点击仍先关抽屉再直达 AI 设置页签。
- 关联模块：AI 助手 / `src/App.tsx` / `src/pages/AIAssistant/*` / `src/components/AIAssistant/MemoryCenterModal.tsx` / `src/components/AIAssistant/StartupDotMatrixBackground.tsx` / `src/components/AIAssistant/ModelSelect.tsx` / `src/components/AIAssistant/InspectorPanel.tsx` / `docs/plans/2026-12-21-ai-assistant-header-ia-and-emblem-plan.md`

- 日期：2026-12-21（第四轮）
- 对话类型：关键修改 / 关键偏好（模型弹层贴附与调参动效、三栏同色仅靠分割线、旧版任务栏图标点阵）
- 对话摘要：用户反馈模型按钮左侧不应有星星图标、展开的上拉框应贴着按钮而非贴输入框上方、思考深度改为滑条、回复篇幅三档切换要有过渡动画、左右侧栏与中间区域同色且仅靠分割线（含顶栏下分割线），并要求欢迎页点阵使用 Windows 任务栏旧版 `logo.ico` 图标而非左上角新版图标。
- 落地动作与当前权威规范：
  1. `ModelSelect` 触发器禁止加左侧星标，仅保留模型名称与右侧展开箭头；弹层直接锚定模型按钮正上方展开并按主栏/抽屉边界水平夹紧；`思考深度` 维持 4 档滑条（支持拖拽、键盘与点击刻度），`回复篇幅` 维持带 `.aiwb-seg-indicator` 滑动过渡的三档切换。
  2. AI 工作台左对话列表、中间对话区、右侧工作台背景色统一为 `var(--awb-bg)`，仅靠 `1px` `var(--awb-divider)` 分割线分隔，且 AI 页顶栏下方保留 `1px` 分割线（此前第二轮无顶栏底线规定由本轮用户明确偏好覆写）。
  3. 欢迎页点阵 `StartupDotMatrixBackground` 固定使用旧版 Windows 任务栏图标 `src/assets/logo.ico`（三根独立阶梯柱 + 尖叶大镂空 + 弯曲中心叶脉），不再使用 `homeV1Assets.appLogo`（`imgFrame11.png`）。
- 关联模块：AI 助手 / `src/components/AIAssistant/ModelSelect.tsx` / `src/components/AIAssistant/StartupDotMatrixBackground.tsx` / `src/pages/AIAssistant/index.css` / `src/styles/aiPaperTokens.test.ts` / `docs/plans/2026-12-21-ai-assistant-popover-surfaces-and-legacy-emblem-plan.md`

- 日期：2026-12-21（第五轮）
- 对话类型：关键修改 / 关键偏好（滑条刻度对齐、左按钮弹层贴附、高精度渐变旧版点阵与单行无左色条会话列表）
- 对话摘要：用户反馈思考强度滑条应向内收缩对齐下方档位文字、输入框左下两个按钮 `+` 与 `/` 的上拉菜单也需紧贴各自按钮展开、新对话点阵图标需更大更高精度并增加色彩渐变，且左侧对话列表选中态不要有左侧色条、每项尽量单行显示。
- 落地动作与当前权威规范：
  1. 思考深度滑条轨道固定 `margin-inline: 12.5%` 配 `gap: 0` 四等分刻度，保证 4 个圆点严格对齐文字中心；`+` 与 `/` 菜单均以自身按钮容器（`position: relative`）向上 `8px` 贴附展开。
  2. 欢迎页旧版任务栏图标点阵维持 `src/assets/logo.ico` 真源，升级为 `35×35`（`224/160/136px`）并由当前主题色派生三段对角渐变（深青绿 → 翠绿 → 春嫩黄绿）。
  3. 左侧会话列表项固定单行「标题 + 右侧时间」（来源收入悬停 `title`），禁止再加 `.aiwb-sidebar__item::before` 左侧彩色竖条。
- 关联模块：AI 助手 / `src/components/AIAssistant/ConversationSidebar.tsx` / `src/components/AIAssistant/StartupDotMatrixBackground.tsx` / `src/pages/AIAssistant/index.css` / `src/styles/aiPaperTokens.test.ts` / `docs/plans/2026-12-21-ai-assistant-r5-alignment-logo-and-sidebar-plan.md`

- 日期：2026-12-21（第六轮）
- 对话类型：关键修改 / 关键偏好（快捷入口模式标签化、15 项内置技能与本周复盘统一）
- 对话摘要：用户反馈欢迎页快捷卡只是往输入框追加文字前缀，确认升级为「输入框模式标签 + 后端技能显式绑定」：1. 欢迎页保留 4 卡，`/` 菜单开放更多现成技能（8 项）；2. 本周复盘统一接入新版智能体并去掉多余隐私确认弹窗；3. 全部卡片统一只挂标签不自动发送、不覆盖已有文字，允许补写内容覆盖默认范围；4. 模式标签单轮生效，已发消息保留轻巧标记。
- 落地动作与当前权威规范：
  1. 快捷模式定义统一收敛于 `src/shared/ai/quickTaskModes.ts`，欢迎页与 `+` 菜单展示 4 项高频，`/` 菜单展示全部 8 项并支持实时筛选与回车选中；点击仅挂 `ai-composer-active-mode` 标签并切换提示文案，不自动发送、不覆盖已有草稿。
  2. 新增只读技能 `electron/ai/skills/local-recall/SKILL.md`（内置技能现共 15 项），严禁在 `local-recall` 中加入任何写入工具或 `web.search`；`explicitSkill` 预激活说明与技能正文仅拼入用户轮次尾部，禁止改动静态 `DEFAULT_AGENT_SYSTEM_PROMPT`，且 `crisis` 情绪护栏优先级始终高于 `explicitSkill`。
  3. AI 助手页不再渲染 `ReflectionConsentModal`；「本周复盘」直接走新版 Agent 运行时（`periodic-reflection`），日历页跳转仅挂标签并聚焦输入框；「存入笔记」固定忽略输入栏当前挂起的模式标签。
- 关联模块：AI 助手 / `src/shared/ai/quickTaskModes.ts` / `electron/ai/skills/local-recall/SKILL.md` / `electron/ai/skills/skillHintRouter.ts` / `electron/ai/agent/agentLoop.ts` / `electron/ai/agentIpc.ts` / `src/components/AIAssistant/ComposerBar.tsx` / `src/components/AIAssistant/ChatMessageList.tsx` / `src/pages/AIAssistant/*` / `docs/plans/2026-12-21-ai-assistant-quick-task-skill-modes-plan.md`

- 日期：2026-12-21（第七轮）
- 对话类型：关键偏好（AI 助手回复移除左侧头像）
- 对话摘要：用户反馈 AI 助手回复左侧不应显示头像。
- 落地动作与当前权威规范：移除 `ChatMessageList.tsx` 中助手消息的 `.aiwb-avatar--assistant` 与未用 `LeafIcon` 导入，并清理 `src/pages/AIAssistant/index.css` 中的 `.aiwb-avatar--assistant`、`.aiwb-msg--assistant` 多余 `column-gap: 12px` 与 `awb-avatar-breathe` 呼吸动画；AI 助手回复正文直接左对齐阅读列，仅用户消息保留右侧 `.aiwb-avatar--user` 头像。
- 关联模块：AI 助手 / `src/components/AIAssistant/ChatMessageList.tsx` / `src/pages/AIAssistant/index.css` / `src/components/AIAssistant/ChatMessageList.test.tsx` / `src/styles/aiPaperTokens.test.ts`

- 日期：2026-12-21（第八轮）
- 对话类型：关键修改 / 误改踩坑回填（记忆与画像弹窗彻底重做为顶部极简标签页 + 编辑风列表）
- 错误现象：初版只修了 `box-sizing: border-box` 裁边与去框线，但仍沿用「待确认 / 长期画像 / 温和约定 / 记忆库」四板块纵向硬堆骨架、大块底色卡片套叠、每行堆砌多色彩色胶囊标签与常驻大按钮，且空状态出现四条空框 + 冗余计数条，用户反馈仍然很丑。
- 错误方向：把旧侧栏表单原样搬进宽弹窗做小修小补，没有围绕弹窗阅读场景重做信息架构和视觉降噪。
- 落地动作与当前权威规范：
  1. `MemoryCenterModal` 宽度收敛至 `720px`、去掉多余副标题与顶栏关闭钮外框线，并与下方统一顶部标签栏（`.aiwb-mem-bar`：`个人画像` / `记忆库` / `温和约定` + 右侧轻量 `刷新` / `整理沉淀`）无缝衔接。
  2. 待确认画像更新建议仅在存在待审条目时浮现在 `个人画像` 页签顶部（左侧细强调竖条 + 删除线旧值 → 新值对比），0 条时彻底隐藏不占空框。
  3. 列表条目放弃大块底色方块与五颜六色标签，改用纯纸面极细分隔线行（`.aiwb-mem-row`）+ 内联点分隔弱化元信息 + 悬停显亮轻量操作；记忆库为空时隐藏搜索栏与筛选条，各页签展示克制的居中留白空状态。
  4. 容器内所有后代继续强制 `box-sizing: border-box`，防止 body 挂载弹窗内元素右侧溢出裁切。
- 关联模块：AI 助手 / `src/components/AIAssistant/MemoryCenterModal.tsx` / `src/components/AIAssistant/ProfileAndMemoryPanel.tsx` / `src/pages/AIAssistant/index.css` / `src/components/AIAssistant/ProfileAndMemoryPanel.test.tsx` / `src/styles/aiPaperTokens.test.ts`

- 日期：2026-12-21（第九轮 / 第十轮全站统一）
- 对话类型：关键偏好（全软件侧边栏折叠展开等小按钮以图标中空/实心切态，不再用颜色区分状态）
- 对话摘要：用户反馈侧边栏折叠展开等小按钮不应该有不同颜色状态，而是通过按钮图标本身样式改变（如中空区域变实）来体现展开/收起，并要求将全软件所有页面的侧边栏按钮统一加上“展开填实 / 收起中空”的变化。
- 落地动作与当前权威规范：
  1. `src/assets/figma-icons/iconRegistry.ts` 维护 `sidebar-left-filled`、`sidebar-right-filled`、`memory-stack-filled`、`appstore-filled` 四组同几何实心图标；`src/components/design-system/sidebarToggleIcon.ts` 导出 `getSidebarToggleIconName(expanded, side)` 作为全站侧栏开合图标唯一映射源，`aiWorkbenchIcons.tsx` 的 `PanelLeftIcon` / `PanelRightIcon` / `MemoryStackIcon` / `WorkbenchIcon` 接收 `active` 并在中空与实心之间切换。
  2. 全应用所有可折叠侧栏开关与展开/折叠图标按钮（主窗口 `App.tsx`、AI 助手、周历与右侧检查器收起钮、笔记文档与大纲收起钮、日记库、健康记录、任务管理左栏与右侧详情收起钮、项目陪跑、专注时钟含照片背景态、数据统计）统一执行“展开填实 `sidebar-left-filled` / 收起中空 `sidebar-left`”及**纯图标无框线**（`border: 0; background: transparent;`，常驻与悬停态均严禁加边框，仅悬停给中性浅灰反馈）；永久移除 `src/styles/paper-prototype-shared.css` 的 `.sidebar-toggle[data-side="left"] .i` 镜像规则、`TaskManagerScene.css` 的 `.task-manager-toolbar__rail-toggle--active` 与边框、`pc-prototype.css` / `focus-prototype.css` 折叠钮边框与实底、`Notes/notes-prototype.css` 的 `.notes-rail-toggle[aria-expanded="true"]` 与悬停边框，以及 AI 助手顶栏与输入区工具按钮的 `[aria-expanded="true"]` 主题色高亮。
- 关联模块：设计系统 / App Shell / 全站 9 个带侧栏页面 / `src/assets/figma-icons/iconRegistry.ts` / `src/components/design-system/sidebarToggleIcon.ts` / `src/styles/paper-prototype-shared.css` / `docs/plans/2026-12-21-global-sidebar-toggle-icons-plan.md`

- 日期：2026-12-22
- 对话类型：关键修改 / 关键偏好 / 误改踩坑回填（AI 助手全链路系统性大排查与 `1111` 根治方案落地，RC-1 至 RC-7）
- 对话摘要：完成 6 大方向系统性大排查（含 250 条守卫模糊测试、48 场景官方 DeepSeek 真模型多轮对抗、19 项状态机与撤销压测、隔离双版本实机窗口点击检查），将问题聚类为 7 类底层病根（`RC-1`–`RC-7`）；用户回复 `1111` 全部拍板采用架构级根治路线。
- 落地动作与当前权威规范：
  1. **技能纯引导与唯二硬护栏（RC-2）**：9 套普通业务技能永久移除 `allowed-tools` 物理封锁，禁止用技能清单拦截跨域正常操作（如排期时顺手记长期记忆、学习答疑时追加日记）；仅 `local-recall`（本地只读、禁用 `web.search`）与 `emotional-support`（高危只读安全护栏）允许配置 `allowed-tools`。
  2. **禁止文本重写器破坏语义 & 流式最终回复对齐（RC-1 / RC-3）**：永久禁止在 `replyStylePolish.ts` 中对「不是……而是……」「不在于……而在于……」做正则硬改写（以防句意颠倒）；流式生成阶段触发保底改写或清理孤立 `</think>` 时，必须通过 `replace-final-reply` / `reset` 事件同步前端已渲染文本，确保流式画面与落库正文完全一致；`createThinkTagStreamFilter` 必须跳过代码块围栏（```` ``` ```` 与 `~~~`）。
  3. **统一写前敏感凭证防线与内外写租约互斥（RC-4）**：所有 `!tool.readOnly` 工具经 `toolRegistry.ts` 统一做递归敏感凭证扫描；遗忘记忆轮次禁止 `inlineMemoryExtractor` 同轮复活；外部代理写租约与内置 AI 运行态通过 `hasActiveInternalAgentRun` 互斥。
  4. **撤销写后指纹保护、全工具可逆与防换靶（RC-5）**：`attachPostWriteCheckToUndoToken` 必须在 `mutateDB` 完成 `normalizeStoredDBSnapshot` 之后基于最新持久化快照生成指纹（避免如 `dietFavorites.lastUsedAt` 归一化漂移导致误报冲突）；聊天「立即撤销」遇到用户后续手动编辑必须弹出 `PaperModal`（`ai-undo-conflict-modal`）二次确认；`resumeAgentLoop` 禁止 `modifiedArgsByToolCallId` 跨实体换靶；AI `memory.forget` 保持 `deleted_at` 软遗忘可一键撤销，`notesTools`（8/9）与 `focus.stop({ save: true })` 保持可一键撤销。
  5. **桌面交互与设置脏检查规范（RC-6 / RC-7）**：项目陪跑详情栏禁止恢复易混淆的 `- [1] +` 步长选择器，保持直接推进按钮与选填备注；`UserOptionsModalContent` 严禁依赖 AntD `@rc-component/form` 的 `isFieldsTouched()` 判断未保存修改（初始化回填即会标脏），必须基于回填基线快照做语义差值对比并区分即时生效偏好与保存按钮字段；记忆中心画像字段名一律经 `formatProfileFieldLabel` 转中文，禁止透出原始 `snake_case`。
  6. **静态系统提示词与技能文档防膨胀红线（2026-12-22 专项）**：`DEFAULT_AGENT_SYSTEM_PROMPT` 必须控制在 `<= 2500` 字符（当前 1,480 字，由 `agentLoop.test.ts` 与 `guardAndSkillFuzz.test.ts` 自动守卫），禁止把个案具体示例或 40+ 内部英文黑名单词堆叠进静态前缀引发正提示回显与注意力稀释；通用规则只写一次，各 `SKILL.md` 仅承载该领域专属边界与流程，工具顶层 `description` 尽量使用自然中文并保持 `parameters` JSON Schema 准确完整。
  7. **常驻真人化评测防线（2026-12-22 续）**：所有离线口语守卫轰炸与 HITL/全工具撤销/1 年大库/隐私租约压测均已收编进 `electron/ai/eval/guardAndSkillFuzz.test.ts` 与 `hitlUndoAndSecurityStress.test.ts`（纳入 `npm run test:electron` 与 `npm run eval:l1`）；真模型固定多轮高对抗（`npm run eval:real`，24 组）与动态 AI 扮演真人（`npm run eval:persona`，5 组含中途模拟手改库）以 `.runner.ts` 物理隔离在 `vitest.eval-live.config.ts` 中，不污染日常单测；成品包实机验收（`npm run eval:l4`）升级为 10 项桌面交互与真实关窗零崩溃验收。后续重大 AI 迭代均应优先用 `eval:l1` + `eval:l4` + `eval:persona` / `eval:real` 代测拦截回归。
- 关联模块：AI 助手全链路 / `electron/ai/*` / `electron/storage/*` / `electron/external/leaseManager.ts` / `src/pages/AIAssistant/*` / `src/pages/ProjectCompanion/*` / `src/components/UserOptionsModalContent.tsx` / `src/pages/HealthRecord/*` / `scripts/eval/*` / `docs/plans/2026-12-22-ai-systemic-remediation-plan.md` / `docs/plans/2026-12-22-ai-prompt-and-skills-slimming-plan.md` / `docs/plans/2026-12-22-permanent-real-user-eval-suite-plan.md`

- 日期：2026-12-24
- 对话类型：关键修改 / 关键偏好（设置中心重构为现代桌面分栏形态）
- 对话摘要：用户通过 4 轮原型评审后拍板全面重构「用户选项」设置中心，明确要求：1. 参考 Antigravity 设置页形态（左侧全高导航、右侧顶级大标题独立、二级分区标题置于卡片外、子分区间隔明确）；2. 禁用带色文字胶囊徽章；3. 禁用左侧彩色引用竖条与卡片内沉闷深灰条块；4. 外观模式重画 4 张精细内联 SVG 示意图；5. 主题强调色压缩为单行 6 色「一日天色滑轨」；6. 界面缩放改用左减右加步进器；7. 常规设置改即时自动保存，并接入准确的换日说明文案与真实 `weeklyReflectionSchedule`。
- 落地动作与当前权威规范：
  1. `PaperModal` 新增可选 `hideHeader` / `ariaLabel` / `shellHeight="fixed"`，默认行为不变，避免影响其余 28 个弹窗。
  2. 设置中心拆分为 `settingsSearch.ts`、`useSettingsAutosave.ts`、`SettingsControls.tsx` 及 7 个分区组件；`useSettingsAutosave` 通过串行写入队列 + 落盘前重读最新 `getDB()` 增量合并，严禁回退为旧 `form.isFieldsTouched()` 脏检查或覆盖后台字段（`uiZoomFactor`、`weeklyReflectionSchedule.lastPromptedDate`）。
  3. `UserOptionsGeneralTab` 严禁静态导入 `src/utils/timeUtils.ts`（须动态 `import` 守住 `lazyTimeUtils.test.tsx`）。
  4. `settings-paper.css` 仅引用 `src/styles/paper.css` 已定义的 `--lm-paper-*` 变量（局部辅助变量统一 `--settings-*`），深色暖炭下对 OpenAI 单色图标应用反色提亮。
- 关联模块：设置中心 / `PaperModal` / `src/components/UserOptionsModalContent.tsx` / `src/components/settings/*` / `src/App.tsx` / `docs/plans/2026-12-24-settings-center-redesign-plan.md`

- 日期：2026-12-25
- 对话类型：关键修改 / 关键偏好 / 误改踩坑回填（全局零宽度悬浮滚动条、设置页组件规范与 AntD 6 坑位、任务纯文字标签、每日总结内部滚动羽化与 AI 助手交互打磨）
- 落地动作与当前权威规范：
  1. **全局零宽度自动隐藏悬浮滚动条**：全站统一隐藏原生滚动条（`src/styles/overlay-scrollbars.css`），由顶层 `GlobalOverlayScrollbars.tsx` + `overlayScrollbarEngine.ts` 渲染单一半透明圆角滑条（停动 `1200ms` 自动隐藏，悬停加宽可拖拽，横向标签条与 `rc-virtual-list-holder` 排除防双条），严禁局部 CSS 再写 `scrollbar-gutter: stable` 或 `scrollbar-width: thin` 占宽；其层级已按下方 `T13-03`/`T13-13` 确定性 `z-index` 基准拆分为页面级 `950` 与弹窗级 `1005`。
  2. **弹窗辅助按钮去框线**：`PaperModal` 关闭叉号及标题栏辅助图标按钮（含 danger 图标钮）与兼容弹窗关闭钮平时均为透明无框无底，悬停/聚焦显露柔和底色；保留 `HomePaperOverlays.test.tsx` HS-12 锁定的选择器名称。
  3. **设置页标准组件对齐与 AntD 6 `AutoComplete` 坑位**：`SettingsSegmentedRadio` 包裹 `DSSegmented`，搜索与提醒时间用 `DSInput`，显隐与步进器按钮用 `DSGhostButton`，音量滑杆复用 `.paper-slider`；周历/换日/复盘日 `Select` 宽度放宽至 `114–116px`。AntD 6 `AutoComplete` 根类名变为 `.ant-select-customize`（而非旧 `.ant-select-customize-input`），弹窗全局规则必须排除该类且将 `.ant-select-customize .ant-select-content` 设为 `display: flex; align-items: center; min-height: 0; line-height: 1;` 并隐藏 `::before/::after`，避免双框、右偏及顶部 `21px` 空白错位；模型名称与地址输入关闭拼写检查波浪线。
  4. **任务场景与四象限标签纯文字着色**：通过 `src/utils/taskTagColors.ts`、`figma-tokens.css` 的 6 组浅/深色 `--lm-task-scene-*` 变量与 `DSTag` 新增 `variant="plain"` 统一渲染无背景底色、无彩色边框的纯文字着色标签；专注行 `FocusTargetRow.tsx` 将英文枚举键转中文并兼容已本地化标签。
  5. **每日总结内部滚动羽化与导出入口**：桌面 2/3 列锁定视口高度（极窄单列与超矮屏保底整页滚），目标/习惯/日记列表接入 `useScrollEdgeFade` + `.lm-scroll-fade-y` 平滑上下羽化；顶栏移除重复「本周总结」，新增「导出总结图」按钮。
  6. **AI 助手窄屏阈值、菜单去重避让与列表按钮去底色**：窄屏抽屉阈值从 `1160px` 调整为 `760px`；`+`（联网/无痕/清空上下文）与 `/`（快捷模式/短语）彻底去重；`usePopoverPlacement` 驱动 `+`、`/`、`ModelSelect` 上下自动避让与限高滚动；对话列表行 3 个操作按钮浅/深色全状态无底色无边框。
- 关联模块：App Shell / 全局滚动条 / 设置中心 / 任务管理 / 每日总结 / AI 助手 / `docs/plans/2026-12-25-ui-polish-scrollbars-settings-home-ai-plan.md`

- 日期：2026-12-25（Batch 1–4 架构与层级裁定）
- 对话类型：关键修改 / 关键约束（小屏窗口下限、`z-index` 确定性层级、跨午夜专注段保护）
- 落地动作与当前权威规范：
  1. **主窗口最小尺寸下调与工作区夹紧（`T01-05`）**：`electron/main.ts` `createWindow` 基准最小尺寸下调为 `960×680`（默认初始尺寸 `1200×800`），并按 `screen.getPrimaryDisplay().workAreaSize` 动态夹紧 `initialWidth`/`initialHeight` 与 `minWidth`/`minHeight`，正式取代 `2026-05-13` 的 `minHeight: 860` 记录，确保 `1366×768` 等小屏及高 DPI 设备下主窗体不溢出、可正常缩放。
  2. **全局浮层确定性 `z-index` 层级基准（`T13-03` / `T13-13`）**：全站严守以下唯一层序（禁止局部硬编码 `4500` 等越级值）：
     - `950`：`.lm-overlay-scrollbar-layer`（页面级悬浮滚动条）
     - `960`：`.lm-shell-titlebar`（顶部自定义标题栏，严格低于弹窗遮罩 `1000`）
     - `1000`：AntD Modal / `PaperModal` 遮罩与弹层基准
     - `1005`：`.lm-overlay-scrollbar-layer--modal`（弹窗/抽屉内悬浮滚动条，高于弹窗 `1000` 且严格低于浮层下拉）
     - `1050+`：AntD Popover / Dropdown / Tooltip / Select 下拉面板；全局 `ant-message` / `ant-notification` 保持 `6000`
  3. **跨午夜专注段编辑保护（`T08-03` 对齐 `§7.3 #7`）**：继续严格执行 `2026-12-17` 台账第 7 条「跨午夜编辑只改当前段」——`FocusRecordDetailModal` 与 `replaceFocusSessionLogs` 在单日编辑时仅排除当前 `record.id`，严禁传入 `excludeSessionIds` 误删同 `sessionId` 的其余分段或凌晨拆分切片。
- 关联模块：`electron/main.ts` / `src/styles/overlay-scrollbars.css` / `src/styles/shell.css` / `src/index.css` / `src/components/GlobalOverlayScrollbars.tsx` / `src/components/FocusRecordDetailModal.tsx` / `src/commands/focus.ts`

- 日期：2026-12-25（4 套导出长图 v2 全面重构）
- 对话类型：关键修改 / 关键约束 / 误改踩坑回填（统一 `1080px` 双态 6 主题导出长图与 `html2canvas` 兼容护栏）
- 对话摘要：用户反馈本地安装版导出的每日总结长图仍是旧版简陋卡片样式，要求按 `docs/design/2026-12-01-summary-export-prototype.html` 一次性重构全部 4 套导出长图（日/周/月/区间），并自动跟随软件当前浅色/深色模式与 6 套主题色。
- 落地动作与当前权威规范：
  1. **统一 `1080px` 画布与共享内核**：新增 `src/components/summary-export/*`（`exportThemeTokens.ts`、`exportFormatters.ts`、`exportFocusMath.ts`、`exportSvgCharts.tsx`、`ExportMarkdownContent.tsx`、`ExportPosterShell.tsx`、`SummaryExport.css`），重构全部 4 个导出组件（`DailySummaryExport`、`WeeklySummaryExport`、`MonthlySummaryExport`、`RangeSummaryExport`），删除旧 `SummaryExportPrimitives.tsx`；`DailySummary.tsx`、`Statistics/index.tsx`、`WeeklyReviewModal.tsx` 与 `exportCapture.ts` 统一改为 `1080px` 宿主宽度并传递 `resolvedColorMode`。正式取代历史 `1600px`、`900px` 与旧温室长图背景 `ExportedImageBackground.png` / `mpjtpwxv-*` 合同。
  2. **彻底移除 `recharts` 与 `MarkdownEditor` 导出依赖**：全部导出图表改用纯静态内联 SVG（无动画、零异步延迟），正文与复盘改用静态 `ExportMarkdownContent`；区间导出按 `<= 14` 天自动切周版式、`> 14` 天自动切月/年度 12 月热力网格版式。
  3. **`html2canvas` 安全渲染红线**：`exportThemeTokens.ts` 预计算 6 主题 × 浅/深色共 12 套纯 hex/rgba 令牌，严禁在 `SummaryExport.css` 使用 `color-mix()`、`mix-blend-mode` 或 `backdrop-filter`（防 `color(srgb)` 崩溃与图片偏色）；表格单元格内对勾（`ExportCheckmarkSvg`）统一输出 `data:image/svg+xml` 编码的 `<img>`（实测规避 `html2canvas` 在 `<td>` 内将内联 `<svg>` 对勾偏移裁切的缺陷）。
  4. **视觉 QA 日期锚定**：新增 `scripts/visual-qa/summary-export-v2-check.mjs`（锚定日期 `2026-12-25`），以真实 Chromium + `html2canvas` 校验 13 组场景（含日/周/月/8天/20天/365天、浅/深色、多主题与 4528px 超长日总结），并要求 `brokenImages = 0`、`colorErrors = 0` 与 `2160px` PNG 宽。
- 关联模块：`src/components/summary-export/*` / `src/components/DailySummaryExport.tsx` / `src/components/WeeklySummaryExport.tsx` / `src/components/MonthlySummaryExport.tsx` / `src/components/RangeSummaryExport.tsx` / `src/utils/dailySummaryExport.ts` / `src/utils/exportCapture.ts` / `src/pages/DailySummary.tsx` / `src/pages/Statistics/index.tsx` / `src/pages/Calendar/components/WeeklyReviewModal.tsx` / `scripts/visual-qa/summary-export-v2-check.mjs` / `docs/plans/2026-12-25-summary-export-v2-redesign-plan.md`

- 日期：2026-12-26
- 对话类型：关键偏好（每日总结顶栏「导出长图」按钮位置与视觉样式）
- 对话摘要：用户反馈每日总结顶栏原「导出总结图」按钮太丑，拍板选择 `11` 方案：紧跟日期与周次右侧以极细竖线隔开，采用轻透纸面风并将文案精简为「导出长图」。
- 落地动作与当前权威规范：`HomeHero.tsx` 与 `HomeSummaryScene.css` 移除 `margin-inline-start: auto` 和生硬纯白线框 `DSButton`，改为与日期/周次同高 `26px` 的 `.lm-home-export-btn`（`color-mix` 轻透纸面底色 + 细弱边框 + 悬停柔和亮起主题强调色），导出中显示 `导出中…` 与旋转图标并禁用点击；后续不得将其重新推至中部悬空或改回纯白硬框按钮。
- 关联模块：DailySummary / `src/pages/home/HomeHero.tsx` / `src/pages/home/HomeSummaryScene.css` / `src/pages/home/__tests__/HomeSummaryScene.test.tsx`

- 日期：2026-12-27
- 对话类型：用户硬性例外 / 关键对话记录 / 误改踩坑回填（12 月初原型对照 54 项补齐收口与 4 项明确忽略）
- 对话摘要：对照 `2026-12-26` 原型缺失核查报告（`HEAD = 01bea371` 基线），用户明确拍板推进 **54 项**（`BUG-01`、`A-01..06`、`A-09..21`、`B-01..04`、`B-06..19`、`B-21..30`、`B-32..37`，原 `B-31` 已于 `00decd58` 解决）补齐，并追加修复 **`BUG-02`**（专注时钟背景图切换预解码双层交叉淡入淡出防闪烁，合计 **55 项**），明确**忽略 4 项**：
  1. `A-07`（仅独立探索稿 `S30`）：外观 4 项扩展偏好（纸面底色 / 字号 / 侧栏密度 / 界面动效开关）；
  2. `A-08`（仅独立探索稿 `S30`）：通用 / 专注 / 提醒 / 数据 / 关于 15 项规划设置；
  3. `B-05`（仅独立探索稿 `S30`）：右栏实时速览面板（`settings-rail`）；
  4. `B-20`：AI 助手右栏独立「产物」页签及复盘信全文预览 3 个快捷操作按钮。
- 约束标签：**非 bug / 禁止自动纠偏 / 后续若要做需二次确认**（任何后续会话不得自动补回 `A-07`、`A-08`、`B-05`、`B-20`）。
- 误改踩坑回填（`BUG-01`）：每日总结 3 列 / 2 列模式下，`.lm-home-column` 仅设 `overflow-y: auto` 导致 `overflow-x` 自动计算为 `auto`，而被 `.lm-home-goals__list` / `.lm-home-habits__list` / `.lm-home-projects__list` 的 `margin-inline: -8px` 撑宽 `+8px` 并点亮悬浮横向滚动条。正确做法是在 `.lm-home-column` 补齐 `box-sizing: border-box; padding-inline: 8px; margin-inline: -8px; overflow-x: hidden;`（必须配平内/外边距避免切掉行悬停圆角底色），并同步给三类列表与 1 列/矮屏 `.lm-home-stage` 补 `overflow-x: hidden`。
- 误改踩坑回填（`BUG-02`）：专注时钟 `FocusCanvas` 与 `FocusFullscreenScene` 此前直接内联替换单层 `style={{ backgroundImage }}`，切换瞬间未解码新图导致闪烁硬切。正确做法是由共享 `FocusBackgroundBackdrop.tsx` + `preloadFocusBackground.ts` 按 URL 合并破损探测与 `Image.decode()` 预解码（`initialListener` 先入集保留同步 `onerror` 语义），底层保持旧图并通过 `.focus-bg-backdrop.is-active` 铺实底色遮挡外层未解码背景，双帧 rAF 驱动双层 `opacity`/`transform` 交叉淡入淡出（适配 `prefers-reduced-motion: reduce`）。
- 落地动作与新增权威入口：详见 `docs/plans/2026-12-27-early-dec-prototype-parity-completion-plan.md`；`ProgressTaskItem.{tsx,css,test.tsx}` 已彻底删除；新增 `focus-session:skip-break`、`notes:undo-delete` / `notes:delete-folder-keep-notes` / `notes:duplicate` / `notes:export-markdown` / `notes:import-folder`、`ai:memory-restore`（配合 `ai:memory-forget` `soft: true`），以及 `AppSettings.ai` 5 项真实运行时权限开关（`autoLowRiskWrites`、`allowLocalRecordsRead`、`notesReadOnly`、`enableWebSearch`、`outboundPolicy`）。
- 关联模块：全局外壳 / DailySummary / 设置中心 / TaskManager / Calendar / Notes / JournalLibrary / AIAssistant / FocusTimer / HealthRecord / ProjectCompanion / Statistics / SummaryExport

- 日期：2026-12-27（多分区纸面页面“动静聚焦”偏好定稿，组合 `312`）
- 对话类型：关键偏好 / 关键修改（禁止堆卡片、禁止滥用分隔线）
- 对话摘要：用户反馈「每日总结」和「健康记录」等多分区去卡片化页面区分度不足，同时明确传递设计师评价「此前用小细线分隔属于滥用分隔线」且反对典型 AI 堆砌圆角小卡片；经交互对比原型（`docs/design/partition-schemes-prototype/`）多轮比选后，拍板定稿组合 `312`（每日总结 3 号右透影薄雾、健康睡眠 1 号合体唯一暖底今晚工作台、健康饮食 2 号右饮水升顶平齐 + 底部横向常吃圆胶囊），并指出每日总结右列若用不透明实底会盖住右上角棕榈叶影。
- 落地动作：按 `docs/plans/2026-12-27-daily-summary-and-health-partition-refinement-plan.md` 完成三页结构与样式升级；每日总结 3 列纯状态列挂 `data-column-role="status"` 使用零边框/零模糊/零投影的半透明薄雾 `--lm-home-veil-wash`；健康页浅/深双态暖底令牌 `--h-zone-tint`（浅 `#F6F3ED` / 深 `#262420`）保证与主面清晰阶差；睡眠归因保留全量 20 项并默认折叠至 6 项高频常用 + 当晚已选；饮食页移除重复大号饮水 KPI 与 `.diet-digest`，逐笔饮水收归饮水舱，常吃快记改为纯白底横向圆胶囊。
- 后续约束：
  1. 维护或新建信息密集的多分区纸面页面时，禁止回退为满屏描边小卡片，也禁止到处画横竖细分隔线；优先依靠“无边暖纸/透影薄雾色阶 + 组内紧组间宽留白倍率 + 提黑扶正标题 + 相邻区块形态差异”区分。
  2. 带有背景光影/叶影的页面（如每日总结）严禁在光影区域铺不透明实心色块裁断背景；若需收口整列，须使用低透明度无模糊薄雾底。
  3. 深色暖炭主面为 `#1E1C1A` 时，局部工作台暖底不得压低至 `#1D1B18`，应使用 `#262420` 等清晰阶差色。
- 关联模块：`HomeSummaryScene` / `HomeCardShell` / `HomeGoalsCard` / `SleepHealthSection` / `DietHealthSection` / `WaterTracker` / `DietFavoriteViews` / `health-prototype.css`

- 日期：2026-12-27（全项目 10 路只读审计与 13 项产品规则拍板定稿）
- 对话类型：关键约束 / 关键偏好 / 关键修改
- 对话摘要：全项目 10 路深度体检与 3 批交叉复核确认 171 项问题（`P0:3 / P1:43 / P2:78 / P3:47`），其中 14 项归为 13 道产品规则题由用户拍板定稿（回复 `121211111` + 跨午夜补充说明 + `1111`）：
  1. 关闭「允许读取本机记录」一并禁止 AI 读本地笔记（`LM-032`）；
  2. 已挂 `@引用` 后关开关或切「仅本地处理」时照常发送、自动剥离引用并提示（`LM-028`）；
  3. AI 记忆「彻底遗忘」后审计日志不留原话、默认隐藏已删历史（`LM-109`）；
  4. 「恢复默认设置」照旧全清，但确认框白纸黑字列清头像/昵称/签名/问候语/专注锁定名单/伴侣/饮水目标/总结栏目开关等全部清空项（`LM-124`）；
  5. 「晚睡」统一为 00:00–11:59 入睡（`< 720` 分钟，`LM-019`）；
  6. 统计与周复盘统一剔除未来日期，日均除以截至今天已过天数，进行中的周标出「已过 X/7 天」（`LM-022`）；
  7. 单日饮水总量封顶 20,000 mL（`LM-073`）；
  8. 首页日记字数全站统一按可见纯文字字数 `countMarkdownVisibleChars` 计算（`LM-079`）；
  9. **「午夜/日界线」的定义跟随 `schedule.dayStartHour` 每日切换时间走**，全站统一支持跨过该切换时间及 `24:00`（`LM-056`、`LM-080`）；
  10. 同日睡眠记录手动录入优先，重导表格保留不同来源已有午睡（`LM-076`）；
  11. 调大换日时间或时间回拨时不截断按天项目已完成持久化进度，只做提示（`LM-006`）；
  12. 恢复不含笔记的 `.zip` 备份包（含 `notesIncluded: false`）自动保留本机现有笔记并在确认框明示（`LM-001`）；
  13. 每日总结与日记库同时改同一天日记冲突时弹冲突条供选择并自动留备份（`LM-025`）。
- 落地动作：规则档案保存在 `artifacts/full-audit-2026-12-27/decisions-confirmed.md`；第一批全部 3 项 P0（`LM-001`、`LM-002`、`LM-003`）按 `docs/plans/2026-12-27-audit-batch-1-p0-fixes-plan.md` 完成修复与验证。
- 后续约束：第 2–4 批修复必须严格遵守以上 13 项规则，不得擅自偏离。
- 关联模块：BackupService / Notes / BatchUndoManager / AI 隐私与记忆 / Settings / Wellness / Statistics / Tasks / Calendar

- 日期：2026-12-28
- 对话类型：关键修改 / 关键偏好（对外品牌切换为「青竹」与任务栏图标全站统一）
- 对话摘要：面向国内公开发布前，用户拍板将软件对外品牌名由 `LifeManager` 统一改为「青竹」（`Qingzhu`，官网 `https://qingzhuapp.cn`），并补充要求将左上角标题栏图标（及共享同一图标资源的导出长图页脚印章）统一为任务栏正式图标（三根独立渐变绿柱 + 白色尖头叶片），淘汰旧版扁平连柱胖叶图。
- 落地动作与当前权威规范：
  1. **品牌唯一真相源与首屏隔离**：对外品牌常量、官网/仓库 URL 与导出文件名构造函数统一收口到零 Node 依赖模块 `src/shared/brand.ts`；`vite.config.ts` 将 `/src/shared/brand` 单独拆入 `shared-brand` chunk，确保 `SplashScreen` 与 `App` 的静态传递依赖隔离通过 `scripts/verify-startup-build.mjs`。
  2. **对外「青竹」与内部 `lifemanager` 边界**：安装包产品名 `build.productName` 为「青竹」、程序名 `Qingzhu.exe`、应用编号 `cn.qingzhuapp.desktop`；主进程非隔离生产环境 `userData` 固定在 `%APPDATA%\lifemanager`，仓库名、`package.json` 顶层 `name`、`lifemanager.db`、`.lifemanager`、`lifemanager-file://`、`lifemanager:*`、握手头 `X-LifeManager-Bridge` 与 `lm`/MCP 标识保持不变。新装默认文档目录为 `Documents/青竹/{Notes,Journals}`，若旧 `Documents/LifeManager/{Notes,Journals}` 已存在且新目录不存在则自动沿用旧目录。
  3. **品牌图标全站统一红线**：`src/assets/home-v1/homeV1AssetManifest.ts` 的 `appLogo` 已从 `imgFrame11.png` 切换为 `../logo-128.webp`（与任务栏 `build/icon.ico`、`public/logo-128.webp` 同源），由 `src/shared/brand.test.ts` 守卫，后续禁止回退为 `imgFrame11.png`。
  4. **设置页「关于」入口**：标题展示「青竹」，页脚并列保留 `官方网站`（`https://qingzhuapp.cn`，`data-testid="about-official-website-link"`）与 `GitHub 仓库`（`data-testid="about-github-repo-link"`）。
- 关联模块：`src/shared/brand.ts` / `vite.config.ts` / `package.json` / `electron/main.ts` / `electron/notes.ts` / `electron/journalLibrary.ts` / `src/assets/home-v1/homeV1AssetManifest.ts` / `src/App.tsx` / `src/components/settings/UserOptionsAboutTab.tsx` / `src/components/summary-export/ExportPosterShell.tsx` / `extensions/focus-guard-chromium/*` / `docs/plans/2026-12-28-qingzhu-brand-rename-plan.md`

- 日期：2026-12-29
- 对话类型：关键约束 / 关键修改 / 用户拍板（全仓 84 项时间逻辑全面排查与修复，`TM-01..TM-84`）
- 对话摘要：6 路专项排查核实 84 项真实时间逻辑缺陷（`P0×3 / P1×25 / P2×34 / P3×22`），用户拍板 `11，直接一口气全都修完`：① `TM-23` 睡眠记录归属日全站统一按「醒来那一天」；② 一次性按 Wave 1–3 完成全部 84 项修复与文档/报告收口。
- 落地动作与当前权威规范：
  1. **`SleepRecord.date` 全站统一按「醒来那一天」（`TM-23`）**：昨晚 `23:30`（5 月 1 日）入睡至今日 `07:15`（5 月 2 日）醒来记在 `5 月 2 日`；首页与健康睡眠卡标题统一为「昨夜睡眠」，`previousOvernightRecord` 兼容跨夜与凌晨入睡记录，`SleepRecordModal` 字段标「醒来日期」，CSV 导入缺 `date` 列时取醒来日并校验完整时间戳 `0 < wakeMs - bedMs <= 24h`（保留 `L4-09` 兼容的 `sleep-empty-overnight-hint`、`sleep-empty-view-previous` 与「前一天」文案）。
  2. **三份共享时间真相源**：
     - `src/shared/courseScheduleProjection.ts`（`TM-18`）：UI 与 AI 工具共用唯一课表投影逻辑；
     - `src/shared/taskDateAnchor.ts`（`TM-41`）：统一任务日期区间锚点，`dateMode === 'single'` 严格按 **`startDate ?? planDate ?? endDate`**（对齐 `CAL-22` 与 `recurringTaskRangeSummary.ts`）；
     - `src/utils/logicalDate.ts:resolveYearWeekNumber`（`TM-49`）：纯 UTC 年周次计算，周日首日跨年锚点与 `exportFormatters.ts` 统一。
  3. **关键防复犯护栏**：
     - `electron/focusSessionRuntime.ts`（`TM-01`、`TM-02`、`TM-07`）：`onPowerResume` 按 `Math.max(wallDelta, monoDelta)` 判定休眠超时并独立检测 `tick()` 单调时钟跳变；移除非休眠态 `monoSleepOffsetMs` 墙钟补偿；落库始终透传 `startAtMs` / `endAtMs`。
     - `src/hooks/useLogicalToday.ts`（`TM-03`、`TM-32`）：`dayStartHour` 变化同步派生日期并拆分已提交 ref 与目标 ref，避免凌晨首载生成幽灵日记及异步 `onBeforeDateChange` 竞态卡死。
     - `src/services/recurringTasks.ts`（`TM-12`）：模板缩短 `until` 后，未完成且 `effectiveDate > until` 的改期实例不再展示；保留已完成历史记录与 `until` 范围内的跳过计数。
     - `electron/storage/agentMemoryRepository.ts`（`TM-27`、`TM-38`）：`searchMemories` 支持显式传入 `includeExpired: false` 过滤已过期 `valid_to`（不过滤 `valid_from` 以免误伤测试与墙钟默认生效日）；时间戳统一 UTC ISO 归一化，软承诺纯日期按逻辑日比较。
     - `src/shared/ai/dateKeyedLock.ts`（`TM-28`）：`habitRecords`、`habitRecord.soft_delete` 与 `habit.checkIn` 纳入日期主键锁，防止审批卡改日期绕过 OCC 校验。
     - `electron/storage/ftsIndexRepository.ts`（`TM-39`）：FTS5 虚表不可 `ALTER TABLE`，通过伴随表 `fts_record_ranges` 维护周复盘/复盘信结束日期区间索引（`db.migration.test.ts` 核心表断言排除该伴随表）。
- 关联提交：`d6a811da`（Wave 1，29 项）、`c432ac0e`（Wave 2，40 项）、`a18786b6`（Wave 3，15 项）；核验档案见 `artifacts/audit-time-logic/`。
- 关联模块：`electron/focusSessionRuntime.ts` / `electron/focusLockdown/*` / `extensions/focus-guard-chromium/*` / `src/utils/logicalDate.ts` / `src/hooks/useLogicalToday.ts` / `src/shared/courseScheduleProjection.ts` / `src/shared/taskDateAnchor.ts` / `src/services/recurringTasks.ts` / `src/components/Sleep/*` / `src/pages/{DailySummary,Calendar,Statistics,TaskManager,HealthRecord,HabitTracker,JournalLibrary,AIAssistant}/*` / `electron/ai/*` / `electron/storage/{agentMemoryRepository,ftsIndexRepository}.ts` / `src/shared/ai/{dateKeyedLock,quickTaskModes}.ts`

- 日期：2026-12-29（全站窄窗口侧边栏自动折叠、宽屏偏好恢复与浅色无虚化遮罩统一，拍板 `111`）
- 对话类型：关键偏好 / 关键约束 / 关键修改
- 对话摘要：用户反馈非全屏窄窗口下多个页面的侧边栏会覆盖主界面并把其他部分变成虚化深色，确立原则「优先窄窗口可操作，宽度降到一定程度时界面内自动折叠」，并拍板 `111`：① 全站补齐 AI 助手左右双栏、笔记/日记库右侧大纲栏、任务管理右侧详情栏自动折叠缺口，顺手修专注时钟窄窗微调误关左栏与 App 主导航栏默认折叠下窄窗无法展开；② 窄窗手动展开保留浮层覆盖，统一去掉虚化模糊并调浅暗色遮罩；③ 全站统一记住宽屏偏好，拉宽按原习惯恢复。
- 落地动作与当前权威规范：
  1. **共享双层状态 Hook**：新增 `src/hooks/useResponsiveRailState.ts`（宽屏偏好 `wideOpen` 与窄屏临时抽屉 `narrowOpen` 严格隔离，支持受控/非受控；跨断点自动折叠并重置 `narrowOpen`；窄屏操作、Esc、点遮罩与选列表项收起绝不触发 `onWideOpenChange` 污染宽屏持久化偏好）。
  2. **统一浅色无虚化遮罩令牌**：`src/styles/paper.css` 的 `--lm-rail-backdrop` 调为浅色 `rgba(27, 28, 26, 0.12)` / 深色 `rgba(6, 5, 4, 0.28)`（`--lm-dialog-backdrop` 保持不变专供模态弹窗/灯箱）；7 个带侧栏页面（AI 助手、笔记/日记库、任务管理左右栏、周历左右栏、项目陪跑、数据统计、专注时钟）统一引用 `var(--lm-rail-backdrop)` 且禁止 `backdrop-filter`，由 `src/styles/railBackdropContract.test.ts` 守卫。
  3. **各页面收口要点**：AI 助手 `<= 760px` 左栏与 `< 960px` 右栏自动折叠（选会话/新建对话自动收起左抽屉；未切会话拉宽恢复右栏）；笔记与日记库 `< 1060px` 左右双栏同步自动折叠且不写入 `localStorage`；任务管理 `< 1340px` 右栏从宽拖窄自动抑制并在拉宽或窄窗再次点击任务时恢复；专注时钟用 `hasMeasuredShellRef` 修复窄屏微调误关；项目陪跑/数据统计/周历统一接入 `useResponsiveRailState`；`App.tsx` 主导航栏修正 `effectiveCollapsed = isNarrowShell ? !manualNarrowExpand : collapsed`。
- 关联文档：`docs/plans/2026-12-29-narrow-window-auto-collapse-and-backdrop-unification-plan.md`
- 关联模块：`src/hooks/useResponsiveRailState.ts` / `src/styles/paper.css` / `src/styles/railBackdropContract.test.ts` / `src/App.tsx` / `src/components/AIAssistant/ChatShell.tsx` / `src/pages/AIAssistant/{index.tsx,index.css,stores/useAIChatSessionStore.ts}` / `src/pages/Notes/{index.tsx,notes-prototype.css}` / `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx` / `src/pages/task-manager/{TaskManagerScene.tsx,TaskManagerScene.css}` / `src/pages/focus-timer/useFocusZenAndShortcuts.ts` / `src/pages/ProjectCompanion/index.tsx` / `src/pages/Statistics/StatisticsScene.tsx` / `src/pages/Calendar/index.tsx`

- 日期：2027-01-01（全站 97 项前端排查后拍板 `1；2；1；2` 全量修复与 AI 交互重构）
- 对话类型：关键偏好 / 关键约束 / 关键修改
- 对话摘要：用户在审阅全站 97 项前端排查与 AI 深度审计报告后，明确排除“给滚动条分一块独立横向宽度”的割裂方案，拍板 `1；2；1；2` 并指令全量推进：① 滚动条采用无割裂组合方案（禁单切独立槽，改为仅真滚动/贴最右极窄边显现、滚轮态不拦截点击、借用自然留白、清零多余微滚）；② 按模块打包全量修复 97 项问题；③ 给大模型新增常驻核心工具 `ui.ask_clarification`（44→45，`internalOnly: true`）补齐主动需求澄清；④ AI 前端统一收口至暖白纸面 + 18 个 `DS*` 组件的「人机协同卡片系统」与会话级运行保活机制（分阶段落地）。
- 落地动作：见 `docs/plans/2027-01-01-frontend-audit-remediation-and-ai-ux-refactor-plan.md` 与后续 Wave 1–3 验证记录。
- 后续约束：任何滚动遮挡修复不得引入固定独立滚动槽或破坏暖白纸面一体感；AI 核心工具集保持 `<= 45` 且内部元工具对外 MCP 屏蔽。
- 关联模块：全局悬浮滚动条 / 外壳与全站 9 页 / 专注悬浮窗 / `electron/ai/*` / `src/pages/AIAssistant/*` / `src/components/AIAssistant/*`

- 日期：2027-01-02
- 对话类型：关键偏好 / 关键修改（AI 助手第二轮视觉打磨、全站输入框聚焦清理与取消切页自动折叠主侧栏）
- 对话摘要：用户反馈 AI 输入框底部发光范围过大且深色发灰、会话列表悬浮按钮缺少圆形底色且置顶图标过粗、会话搜索框聚焦有硬彩色描边和原生清空叉号，并要求全软件排查残余硬描边输入框以及取消切换到 AI 助手页自动折叠一级侧边栏的机制。
- 落地动作与当前权威规范：
  1. **取代 2026-12-20 第 1 条中“切入 AI 自动折叠主侧栏”规则**：进入或离开 AI 助手工作台（`key === '11'`）一律保持用户当前主侧栏展开/折叠偏好（不再使用 `prevCollapsedBeforeAIRef` / `restoreSidebarAfterAI`）；窄窗口（`< 1024px`）导航自动收起临时抽屉的响应逻辑保留不变。
  2. **AI 输入框聚焦底部发光**：收敛 `--awb-composer-focus-glow` 的向下羽化行程并提升饱和度，且在浅/深双态 `.aiwb-composer:focus-within` 的 `box-shadow` 中将发光层排在首位，避免深色黑色阴影压暗发光层。
  3. **会话列表悬浮操作钮**：`.aiwb-sidebar__action-btn` 改为 `border-radius: 9999px` 圆形并在悬浮时显示柔和半透明圆形底色（删除钮用危险色）；`PinIcon` / `PinOffIcon` 默认 `strokeWidth` 统一收细至 `1.05`（匹配 Figma `6/96` 比例），调用方不再覆写粗线。
  4. **全站文本输入框聚焦与原生搜索 `×` 防护**：文本类 `<input>` / `<textarea>` 禁止直接套用生硬 `outline: 2px solid` 内描边或双层聚焦框，统一使用柔和外阴影或边界提亮（同时保留按钮、页签、单选/复选框与滑块的 `:focus-visible` 键盘轮廓，以及 `--awb-focus-ring` 令牌定义）；`design-system.css` 的 `.lm-ds-input-el` 与 `.aiwb-sidebar__search input` 统一隐藏 WebKit 原生 `::-webkit-search-cancel-button`。
- 关联模块：`src/App.tsx` / `src/styles/ai-workbench-tokens.css` / `src/pages/AIAssistant/index.css` / `src/components/AIAssistant/{aiWorkbenchIcons.tsx,ConversationSidebar.tsx,aiAssistantClarificationDock.css}` / `src/components/design-system/design-system.css` / `src/components/reflection-letter/WeeklyReflectionScene.css` / `src/pages/{Calendar/calendar-prototype.css,HealthRecord/health-prototype.css,ProjectCompanion/pc-prototype.css,task-manager/TaskManagerScene.css,Notes/notes-prototype.css,Notes/notes.css}` / `docs/plans/2027-01-02-ai-assistant-polish-round2-plan.md`

- 日期：2027-01-02
- 对话类型：关键偏好 / 关键约束 / 关键修改（记录模板全面重构，拍板 `111`）
- 对话摘要：用户反馈记录模板功能“似乎不能不套模板”且预设与管理体验别扭；经前后端排查后拍板 `111` 全面重做：① 默认空白开始，不自动套模板，仅用户主动开启「新的一天自动套用」后才自动填入，且在首页模板菜单、日记库模板菜单、模板库顶部条与设置中心四处均可一键开关；② 4 套内置预设支持直接修改（附「恢复初始内容」）与按需隐藏（附「已隐藏预设」恢复显示），并支持全量模板统一排序；③ 重构模板库管理弹窗、编辑器手感与跨入口一致性，修复清空今日后日记库重灌模板、日记库缺撤销条与空模板误报成功三处缺陷。
- 落地动作与当前权威规范：
  1. **存储模型演进（`version: 3`，唯一真源 SQLite `settings.dailySummary.journalTemplates`）**：扩展可选字段 `presetOverrides`、`hiddenPresetIds`、`templateOrder`；干净/未配置状态默认 `autoApplyOnNewDay: false`、`defaultTemplateId: null`；取消默认或隐藏/删除当前默认模板时自动关闭 `autoApplyOnNewDay`，开启自动套用而未指定默认时自动选取当前或首个可见模板；`useSettingsAutosave.ts` 将 `'journalTemplates'` 纳入 `ATOMIC_PATCH_KEYS`。
  2. **预设与管理弹窗**：`HomeTemplateStudioModal` 区分 `entryMode: 'manage' | 'apply'`（管理入口主按钮为「完成」防误套用）；顶部独立全局自动套用条与单模板「设为默认」分离；去掉预设顶部重复「查看源码」按钮与预览态占位灰工具栏；预览态通过 `TemplateMarkdownPreview` 高亮动态变量展开值，源码态保留 8 个动态数据芯片一键插入；侧栏单 `···` 菜单 + 就地删除确认 + 底部「已隐藏预设」折叠恢复区；「新建模板」空草稿未编辑关闭不落库，「存为模板」通过待确认草稿条保存。
  3. **编辑器与动态数据**：`TemplateRichEditor` 支持 8 个动态变量（新增 `pendingTasks`、`habitsSummary`、`dietSummary`），块工具栏优先原地转换且以 CSS 占位提示替代假字，支持待办回车续行/空待办退出、`## `/`### `/`> `/`[] ` 快捷输入与 `Ctrl+Z` 撤销栈。
  4. **入口统一与防复犯**：首页「更多」与放大窗下拉不再重复放模板项；日记库顶栏取消 6 条截断、补齐套用后顶部「一键撤销」条、文件树右键「套用日记模板」改为可选模板子菜单；日记库「回到今天」检测到 `db.journals[targetDate]` 已存在（如用户刻意清空）时严禁重灌模板（保持 `showInLibrary` 例外语义不变）；设置中心「外观 → 每日记录模板」提供自动套用开关、默认模板选择与模板库入口。
- 关联文档：`docs/plans/2027-01-02-journal-template-redesign-plan.md`
- 关联模块：`src/types/index.ts` / `src/shared/settings.ts` / `src/components/settings/{useSettingsAutosave,UserOptionsDisplayTab,settingsSearch}.ts*` / `src/components/UserOptionsModalContent.tsx` / `src/services/dailyJournalTemplates.ts` / `src/components/templates/{TemplateRichEditor.tsx,JournalTemplateModals.css}` / `src/pages/home/{HomeTemplateStudioModal,HomeJournalCard,HomeJournalModal,HomeDailySummaryPage}.tsx` / `src/pages/DailySummary.tsx` / `src/pages/JournalLibrary/JournalLibraryWorkspace.tsx` / `src/pages/Notes/components/FileSidebar/PrototypeFileTree.tsx`
