# 温室弹窗真实水汽材质重做实施计划

## 目标与范围

- 目标：把任务相关温室大弹窗当前“整齐点阵式水雾”重做为更拟真的不规则凝露材质，让停稳后的弹窗能看出玻璃、水汽、细小水滴、流痕、边缘高光和局部雾膜层次。
- 用户使用角度：弹窗仍要能轻微透出后方任务管理主界面；任务状态、四象限、场景、颜色、日期时间、输入框、编辑器等控件继续清楚可读，不能因为水汽遮挡标题、输入内容、错误提示、按钮或底部操作区。
- 产品经理设计角度：沉淀一套可复用、可替换、可测试的温室玻璃材质层，不再靠规则点阵或粗斜线冒充真实材质；本轮仍只覆盖已接入 `GreenhouseModal` 的任务相关大弹窗，不扩大到用户选项、健康、睡眠、饮食等弹窗。
- 明确不做：不恢复此前已移除的藤蔓、盆栽等真实图片装饰；不改弹窗打开缩放核心参数；不改业务保存、删除、恢复、详情流和任务数据逻辑。

## 根因判断

- 现状失败的核心不是缺少材质节点，而是现有 `.greenhouse-modal__texture`、`.greenhouse-modal__condensation-layer`、标题区、内容区、底部操作区和表单分区里大量使用规则 `radial-gradient(circle ... 0 0.xpx, transparent ...)` 和固定 `background-size`，视觉上会形成机械点阵。
- 真实水汽的观感来自不规则密度、大小不一的水滴、边缘湿气、局部凝露暗痕、少量纵向流痕和玻璃折射高光。规则点阵和均匀斜线只能表达“有纹理”，不能表达“玻璃上有水汽”。
- 用户反馈的“完全看不到水雾材质与动画”说明验收不能只看类名存在和透明度数值，必须看停稳截图里的真实可见效果。

## 架构取舍和材质来源

- 路线 A：下载外部水滴 / 凝露图片素材。
  - 优点：如果找到可靠素材，拟真度可能更高。
  - 风险：来源、授权、可再分发和长期可追溯难以稳定；随意下载不可提交，可能引入版权风险。
- 路线 B：项目内生成不规则透明纹理资产。
  - 优点：无版权风险，可稳定提交，可按弹窗尺寸和主题定制；后续可替换为外部授权素材而不改组件结构。
  - 风险：需要控制生成算法，避免再次生成规则点阵。
- 本轮采用路线 B：新增项目内生成的透明纹理资产和生成脚本，生成三层 PNG：柔雾遮罩、大小不一水滴、纵向凝露流痕。计划文档和素材说明记录生成方式、用途和限制。
- 若后续再引入外部素材，必须记录来源链接、授权、下载日期和允许再分发证据；不能用版权不明图片替换当前资产。

## 涉及文件与职责

- 新建：`docs/plans/2026-06-24-greenhouse-modal-realistic-condensation-material-plan.md`
  - 记录本次目标、取舍、步骤、验证命令、提交切片和验收清单。
- 新建：`src/assets/greenhouse-modal/README.md`
  - 记录温室弹窗材质资产来源、生成方式和后续替换规则。
- 新建：`src/assets/greenhouse-modal/condensation-mist.png`
  - 不规则柔雾纹理，负责大面积真实水汽雾膜。
- 新建：`src/assets/greenhouse-modal/condensation-droplets.png`
  - 大小、透明度、形状不一的透明水滴纹理，负责肉眼可辨的凝露点。
- 新建：`src/assets/greenhouse-modal/condensation-streaks.png`
  - 少量纵向水痕和边缘湿痕，负责真实玻璃流痕。
- 新建：`scripts/assets/generate-greenhouse-condensation-textures.mjs`
  - 可重复生成上述三张 PNG；生成逻辑必须使用确定性随机种子，避免手工不可追溯。
- 修改：`src/components/greenhouse-modal/GreenhouseModal.tsx`
  - 引入三张材质资产；给已有材质层挂 CSS 变量；保留无真实装饰图片的结构，不新增可抢点击的图片节点。
- 修改：`src/components/greenhouse-modal/GreenhouseModal.css`
  - 移除或显著弱化机械规则点阵；用三张不规则纹理叠加柔雾、凝露、水痕和边缘折射高光；继续保证后方主界面轻微可辨。
  - 控件和浮在弹窗上方的小面板继续保持浅色玻璃输入槽、覆盖式细滑块、不抖动、不裁切。
- 修改：`src/components/greenhouse-modal/GreenhouseModal.test.tsx`
  - 先补失败测试：阻断机械点阵合同；检查真实水汽纹理资产说明存在；检查组件使用材质资产变量；保留无藤蔓/盆栽图片贴图、短命水纹和控件样式合同。
- 修改：`scripts/visual-qa/greenhouse-modal-qa.mjs`
  - 增加停稳后真实水汽材质检查：三层纹理是否加载、机械点阵风险是否归零、材质层是否有足够非规则复杂度；保留已有透景、无跳变、控件非纯白、小面板稳定、细滑块和文字不裁切检查。
- 修改：`docs/ai/GUARDRAILS.md`
  - 回填新防复犯记录：不得用整齐点阵或粗斜线冒充水雾；真实水汽必须用不规则纹理、雾膜、凝露和流痕组合，并以真实截图验收。

## 原子步骤

1. 写入并自检本计划文档。
   - 检查项：包含目标、取舍、涉及文件、原子步骤、验证命令、提交切片、验收清单；无 `TBD`、`TODO`、`以后补`。
2. 在 `GreenhouseModal.test.tsx` 增加失败测试。
   - 断言 `GreenhouseModal.css` 不再包含已知机械水雾点阵模式，例如 `.greenhouse-modal__texture` 或 `.greenhouse-modal__condensation-layer` 中的 `radial-gradient(circle ... 0 0.58px`、`background-size: 18px 22px` 这类密集固定点阵。
   - 断言 CSS 包含 `--greenhouse-modal-condensation-mist`、`--greenhouse-modal-condensation-droplets`、`--greenhouse-modal-condensation-streaks`。
   - 断言 `src/assets/greenhouse-modal/README.md` 存在并说明资产为项目内生成、无外部版权依赖。
3. 运行 `npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose`。
   - 预期：新增测试失败，失败原因指向材质资产变量或机械点阵仍存在。
4. 新增生成脚本 `scripts/assets/generate-greenhouse-condensation-textures.mjs`。
   - 使用 Node 原生能力写 PNG，避免新增依赖。
   - 生成逻辑：确定性随机种子、分形噪声式柔雾、非网格水滴、随机长度流痕、边缘密度更高、中心更克制。
5. 运行生成脚本，生成三张透明 PNG 到 `src/assets/greenhouse-modal/`。
   - 预期：三张图片存在，文件大小合理，图片含透明通道。
6. 新增 `src/assets/greenhouse-modal/README.md`。
   - 写明：资产由本仓库脚本生成；不是外部下载；用途分别是雾膜、水滴、流痕；后续替换外部素材必须记录来源和授权。
7. 修改 `GreenhouseModal.tsx`。
   - 导入三张 PNG。
   - 在 `.greenhouse-modal__shell` 上写入 CSS 变量，供样式层使用。
   - 保持所有材质层 `aria-hidden`，不改变弹窗对外属性，不新增业务必填参数。
8. 修改 `GreenhouseModal.css`。
   - 将 `.greenhouse-modal__texture` 改为不规则材质底层，使用 `image-set` 或 `url(var(--...))` 可行方式；若 CSS 变量不能直接用于 `url()`，改用内联 CSS 变量传入完整 `url(...)` 字符串。
   - `.greenhouse-modal__mist-layer` 使用柔雾 PNG、边缘径向雾和玻璃高光，不再用规则点阵。
   - `.greenhouse-modal__condensation-layer` 使用水滴 PNG 和水痕 PNG，叠加少量局部暗痕；控制透明度，避免遮挡表单内容。
   - 标题区、内容区、底部操作区、表单分区的伪元素移除密集规则点阵，改用更淡的不规则玻璃纹理和边缘光。
   - 保留 `pointer-events: none`、覆盖式细滑块、浮在弹窗上方小面板稳定样式和打开动效参数。
9. 运行 `npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose`。
   - 预期：新增测试通过，既有水纹、动效、控件样式合同仍通过。
10. 修改 `scripts/visual-qa/greenhouse-modal-qa.mjs`。
    - 增加采集：材质层背景图片是否包含三张真实水汽纹理；机械点阵风险标记；三层材质节点停稳后是否可见。
    - 增加断言：停稳状态不能只依赖规则点阵；三层不规则纹理必须加载；保留后方主界面轻微可辨、打开无跳变、小面板不裁切和滚动条无底色轨道检查。
11. 回填 `docs/ai/GUARDRAILS.md`。
    - 新增误改踩坑记录：整齐点阵不是水汽；水雾材质验收必须看停稳真实截图和不规则纹理资产。
12. 跑定向测试组合。
    - `npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose`
    - `npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose`
13. 跑静态检查。
    - `npx tsc --noEmit --project tsconfig.app.json`
    - `npm run lint`
14. 跑视觉验证。
    - 启动预览：`$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort`
    - 另一个命令执行：`node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180`
    - 人工查看 `artifacts/visual-qa/greenhouse-modal/task-form-create-1180x860.png`、`task-detail-1180x860.png`、`recycle-bin-1180x860.png`、`recycle-readonly-detail-1180x860.png`，重点看停稳状态是否不再是规则点阵，控件是否仍清楚。
15. 跑完整测试。
    - `npm run test`
16. 最后启动验证。
    - 在所有其它验证结束后运行：`npm.cmd run dev`
    - 这是本轮最后一个验证命令；启动成功后停止进程。

## 测试与验证命令

```powershell
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx --reporter=verbose
npx vitest run src/components/greenhouse-modal/GreenhouseModal.test.tsx src/components/TaskEditModal.projectMode.test.tsx src/components/TaskInfoModal.test.tsx src/components/ProgressTaskInfoModal.test.tsx src/components/RecycleBinModal.commands.test.tsx --reporter=verbose
npx vitest run src/pages/TaskManager.lazyModals.test.tsx --reporter=verbose
npx tsc --noEmit --project tsconfig.app.json
npm run lint
$env:LM_RENDERER_ONLY='1'; npx vite --host 127.0.0.1 --port 5180 --strictPort
node scripts/visual-qa/greenhouse-modal-qa.mjs --base-url http://127.0.0.1:5180
npm run test
npm.cmd run dev
```

## 提交切片

- 一个完整提交：`fix: 重做温室弹窗真实水汽材质`
- 提交正文使用中文无序列表，至少说明：
  - 重做水汽材质资产与生成方式。
  - 替换机械点阵为不规则凝露、雾膜和流痕。
  - 补充组件测试、视觉检查和防复犯记录。
  - 列出已通过的验证命令。

## 验收清单

- 弹窗停稳后仍能轻微透出后方任务管理主界面。
- 弹窗不再靠整齐点阵或粗斜线表达水雾；肉眼能看出不规则雾膜、水滴、流痕和边缘高光。
- 任务状态、四象限、场景、颜色等选择框不回到纯白底，文字不截断。
- 输入框、选择框、日期时间框、数字输入框、编辑器、错误提示和底部按钮仍清楚可读。
- 下拉菜单、日期选择面板、删除确认气泡、文字提示气泡这类浮在弹窗上方的小面板不闪烁、不抖动、不被裁切。
- 覆盖式细滑块仍无底色轨道、不占内容横向空间。
- 打开就位瞬间不重新出现透明度跳变或内部元素抖动。
- 系统开启减少动态效果时，材质保留静态质感，不进行漂移动画或水纹扩散。
- 真实藤蔓、盆栽等图片装饰仍为 0，本轮只做水汽材质资产。

## 计划自检

- 已覆盖用户最新反馈：规则点阵不像真实水雾，需要整体重做。
- 已覆盖项目规则：先写计划文档，再改代码；计划包含目标、取舍、文件、步骤、验证、提交切片和验收清单。
- 已覆盖用户使用角度：可读性、操作效率、信息密度、表单易用性、浮在弹窗上方的小面板稳定性。
- 已覆盖产品设计角度：统一材质层、可复用资产、来源可追溯、防复犯台账和视觉 QA。
- 未包含 `TBD`、`TODO` 或“以后补”占位。
