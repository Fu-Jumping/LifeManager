# 青竹（LifeManager）移动端双端（Android / iOS）全自动双机开发总实施计划（M0–M8）

- **计划日期**：2027-01-01
- **适用工作树与分支**：独立 Git 工作树 `e:\project\code\LifeManager-mobile`，开发分支 `feat/mobile-main`（严格与主工作树 `e:\project\code\LifeManager` 物理隔离，绝不触碰主工作树任何未提交修改）
- **上游权威依据**：
  - `AGENTS.md`、`docs/ai/README.md`、`docs/ai/GUARDRAILS.md`（强制遵守 2.0 详细计划文档 Gate、2.2 命名一致 Gate、2.3.1 提交信息格式 Gate、2.4 架构演进 Gate、2.7 中文渲染 Gate、2.9 日期锚定 Gate）
  - v5 终极定稿总规划 `FINAL_REPORT.md` 及其三份核验附录
- **执行模式**：双轨并行 + 界面先比稿后量产
  - **另一台电脑（A 轨 · Antigravity）**：全程免打扰自治连跑 `M1-A → M4-A`（本地 SQLite、AI 智能体、同 Wi-Fi 无线同步、跨端对账与打包配置）；
  - **本电脑（B 轨 · Codex）**：拆分为“先多版原型体验选型（`M1-B-Proto`，完成后暂停交用户比稿）→ 用户选定最终视觉/交互路线 → 按保留的完整步骤推进 `M1-B → M4-B` → 双轨满 100% 后由本电脑合流收口 `M8`”。

---

## 1. 目标与范围

### 1.1 产品定位与核心交付目标

将桌面应用「青竹（Qingzhu，内部代码仓库标识 `LifeManager`）」打造为双端原生移动应用（Android + iOS，包名与 Bundle ID 统一为 `cn.qingzhuapp.mobile`），产品定位为 **AI 个人生活记忆与行为洞察伴侣**，核心差异化闭环包括：

1. **一句话多维拆解与可控落盘**：复用桌面端 AI 智能体思想（Tier 0 零成本情绪/危机前置拦截、44 核心工具 + 50+ 按需扩展工具、Tier A 自动执行带逆操作一键撤回、Tier B 持久化挂起 27 字段可微调确认卡、OCC 乐观锁冲突保护）。
2. **反空话双时态长期记忆与统计门禁**：严格沿用反巴纳姆过滤与跨 `>= 3` 天沉淀规则；关联洞察强制执行同日有效样本 `>= 5` 天门禁；精力预算综合课表、睡眠与专注峰值。
3. **1080px 纸面每日总结高清长图**：100% 复用桌面端 `src/shared/summaryAggregation/*` 统计口径，手机端直接渲染并导出 1080px 宽、内容驱动高度、跟随 6 套主题与浅/深双态的高清长图至系统相册。
4. **免密钥新手演示沙盒**：内置覆盖全部 9 大业务域与 AI 审批/撤回/记忆演示的完整沙盒数据，无 API Key 也能完整体验本地与模拟 AI 全链路；用户自填 API Key 仅存系统安全区（`expo-secure-store`）。
5. **局域网同 Wi-Fi 双向增量同步 + `.zip` 离线包保底**：桌面端 `electron/external` 暴露局域网同步配对服务（支持 **二维码扫码 + 6 位数字配对码** 双通道，确保无摄像头虚拟 iPhone 也能联调录屏），按行级 `updatedAt`/`deletedAt` LWW 合并 26 主集合 + 6 张 AI 记忆/画像/待审批表 + Notes/media 文件哈希差分，并支持按需加密传 Key；同时兼容桌面端 `BACKUP_FORMAT_VERSION = 1` `.zip` 导入导出。
6. **官网首发分发闭环**：零苹果年费、零国内办证阻塞，1 月底产出可直装安卓手机的正式签名 `.apk`，配置好云端 iOS Simulator 构建配置用于第 4 周云 Mac 录制三端联动视频，并更新仓库 `website/` 官网接入 Android `.apk` 下载入口与移动端介绍区块。

### 1.2 功能移植边界与 1 月 21 日安全缓冲线

- **明确剥离的 3 项桌面 OS 强耦合能力**（绝不强行移植）：
  1. 操作系统级跨软件专注锁屏（Windows `koffi` Win32 监控 / macOS `osascript` / Chromium 扩展拦截）；
  2. 桌面置顶可缩放专注悬浮窗与多屏全屏遮罩窗；
  3. 本机回环 `127.0.0.1` 外部 IDE MCP 客户端安装器、CLI 与系统托盘。
- **全量冲刺移植的 9 大业务域**（全部采用手机原生触控交互形态）：
  1. 每日总结（`DailySummary`）+ 1080px 高清长图保存相册
  2. AI 助手工作台（`AIAssistant`：流式对话、27 字段审批卡、一键撤回、记忆中心、精力预算与关联洞察、免密钥演示沙盒）
  3. 健康记录（`HealthRecord`：饮食快记/常吃、10 杯水互动、睡眠滑块与质量标签）
  4. 项目陪跑（`ProjectCompanion`：进度项目推进、习惯打卡矩阵、重要日子倒计时）
  5. 任务管理（`TaskManager`：全字段任务、日期模式、子任务/重复规则、今日/分状态清单 + 四象限点击切换 + 状态看板）
  6. 周历与大学课程表（`Calendar`：顶部周日历条 + 单日时间轴日程与课表读写、学期与单双周过滤）
  7. 笔记库与日记库（`Notes` & `JournalLibrary`：抽屉目录树、标签收藏侧车、手机轻量 Markdown 读写与全文检索）
  8. 数据统计（`Statistics`：7 维胶囊切换、自绘 SVG 趋势图点击读数、热力图）
  9. 专注时钟（`FocusTimer`：环形倒计时/正计时、番茄钟循环、白噪音混音、关联任务/习惯）
  10. 设置与双端同步（`Settings`：外观与 6 套主题、AI 密钥与模型配置、局域网扫码/6 位配对码双向同步、`.zip` 备份导入导出、隐私声明）
- **1 月 21 日安全缓冲线降级裁决规则**（写入自治细则，无需中途请示）：
  - 若 1 月 21 日联调阶段存在超期风险，仅允许将以下 3 项高桌面交互密度子能力降级为“移动端只读展示 + 提示电脑端编辑”，核心 9 大业务域主流程绝不砍掉：
    1. 60 天横向甘特图（移动端只保留进度条列表视图）；
    2. 7 列周网格跨列拖拽调时长（移动端固定用顶部周条 + 单日时间轴 + 表单改时间）；
    3. 笔记复杂 KaTeX 公式 / Mermaid 流程图实时源码混排（移动端保留纯 Markdown 编辑 + 预览模式）。

---

## 2. 架构取舍与唯一真源（GUARDRAILS 2.4 架构演进评估）

### 2.1 方案级对比

| 候选路线 | 桌面代码复用 | 原生体感与审核安全 | Windows 开发双端效率 | 长期可维护性 | 结论 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **路线 A（局部套壳）**：Capacitor 打包现有 Vite + AntD 网页 | 表面复用高，但 AntD 桌面多栏、`@mdxeditor/editor` 与悬停交互在手机 WebView 不可用，仍需大面积重写 | 差（易触碰 WebView 体验差与商店 4.2 拒审） | 中 | 差（桌面与手机样式耦合互相污染） | **否决** |
| **路线 B（完全重写）**：Flutter / Kotlin + Swift | 0%（须跨语言重写 26 集合类型、聚合算法、同步与 AI 规则） | 优 | 低（Windows 无本地 iOS 热预览） | 差（双份业务算法极易口径漂移） | **否决** |
| **路线 C（正统跨端共享内核，最终选定）**：同仓 `mobile/` 采用 **React Native + Expo (SDK 58 New Architecture) + Expo Router + NativeWind + `expo-sqlite` + `expo-secure-store`**，通过 `@desktop-core/*` 别名直连桌面纯 TS 共享逻辑，通过冻结契约 `MobilePlatformAdapter` 解耦数据/AI/同步与原生 UI | **40%–55% 非 UI 核心零拷贝复用**（类型、设置、聚合、同步清洗、149 枚图标注册表） | 优（纯原生导航栈、安全区、触感、离线 SQLite） | 极高（Windows Metro + 安卓真机/模拟器 + Expo Go + EAS 云构建 iOS Simulator） | 极优（桌面与移动共享唯一算法真源，A/B 双轨物理零冲突） | **采纳** |

### 2.2 数据与视觉唯一真源（Source of Truth）

1. **业务类型与算法唯一真源**：根目录 `src/types/index.ts`、`src/types/ai*.ts`、`src/types/backup.ts`、`src/utils/syncFilters.ts`、`src/utils/logicalDate.ts`、`src/shared/brand.ts`、`src/shared/settings.ts`、`src/shared/expandedSyncNormalization.ts`、`src/shared/summaryAggregation/*`、`src/commands/waterModel.ts`、`src/services/{projectRules,recurringTasks,wellnessTrends,countdownMetrics,dailyJournalTemplates,reflectionWindow,weeklyReflectionPack}.ts`、`src/pages/Statistics/statisticsMetrics.ts`。移动端通过 `@desktop-core/*` 与统一桥接出口 `mobile/src/shared/desktopCore.ts` 引用，严禁复制一份再改口径。
2. **本地主存储唯一真源**：移动端采用 `expo-sqlite`（`qingzhu_mobile.db`），结构与桌面端 `electron/storage/schema.ts`（`SCHEMA_VERSION = 2`）保持语义等价：
   - 24 张数组实体表（与 `ARRAY_COLLECTIONS` 逐一对应，排除派生缓存 `dailyStats` 参与同步）+ `journals` 日期主键表 + `settings_kv` + `meta` = **27 张核心业务表**；
   - 6 张 AI v2 实体表（`user_profile_fields`、`profile_revision_proposals`、`memory_items`、`memory_provenance`、`memory_audit_log`、`agent_pending_runs`）+ `agent_committed_idempotency` + `sync_peers`（记录已配对桌面设备 ID、局域网地址、上次同步游标与指纹，不存明文 API Key）；
   - **关键改进（不照搬桌面整表覆写）**：移动端每张业务表全部走按 `ext_id` / `date` 的**行级增量读写（UPSERT + 软删除 `deletedAt`）**，通过 `updated_at` 游标直接支撑局域网增量同步与乐观锁冲突检测。
3. **日记库唯一真源**：`journals` 表；移动端不维护桌面 `Documents/青竹/Journals/` 镜像文件夹，同步回桌面后由桌面 `reconcileJournalLibraryMirror` 自动刷新磁盘文件。
4. **笔记库唯一真源**：移动端沙盒目录 `<documentDirectory>/qingzhu-notes/` 下的 `.md` 文件 + `.lifemanager/note-meta.json` 侧车 + `<documentDirectory>/qingzhu-media/` 托管媒体文件，路径一律归一化为 POSIX `/` 相对路径，通过 SHA-256 哈希做文件级增量差分同步。
5. **敏感凭据唯一真源**：API Key、WebSearch Key 与配对会话令牌仅存 `expo-secure-store`（iOS Keychain / Android Keystore），绝不写入 SQLite 业务表、`AsyncStorage` 或 `.zip` 备份包（严格遵守 `secretsExcluded: true`）。
6. **视觉基线与 B 轨创意空间边界**：
   - **保留的品牌灵魂底线**：延续青竹温润克制、适合每天阅读记录的「纸面」气质（浅/深双态舒适可读，禁止廉价紫蓝渐变、玻璃模糊或恢复已拆除的温室装饰）；中文业务名称与桌面端一致；矢量图标优先复用 `@desktop-core/assets/figma-icons/iconRegistry.ts` 的 149 枚自研图标；交互按钮必须具备清晰可辨识的视觉线索。
   - **不对移动端具体形态过度框死**：`src/styles/paper.css` 与 `src/styles/figma-tokens.css` 仅作为色彩与品牌气质参考基准，**不强制移动端照搬桌面端的固定卡片套路、固定圆角/留白死值、固定信息密度或排布方式**。具体视觉气质、排版节奏、动效与手机单手交互路线，由 B 轨（Codex）在 `M1-B-Proto` 阶段产出多个有明显差异的原型供用户亲自对比体验后再拍板定型。

---

## 3. 《双轨自治与设计决策细则》（A 轨免打扰长跑 + B 轨先比稿后量产）

- **三条不可逾越红线（任何阶段触碰均须暂停汇报）**：
  1. 需要产生真实金钱支出或付费订阅（如付费购买 Apple 账号、付费云构建升级、付费租云 Mac）；
  2. 可能损坏或覆盖用户本机真实生产数据（`%APPDATA%\lifemanager`、主工作树 `e:\project\code\LifeManager` 未提交改动）；
  3. 破坏性 Git 操作（`git push --force`、重写远端公共历史、删除远端分支）。

- **A 轨（另一台电脑）免打扰默认拍板规矩**：除上述红线外，A 轨 `M1-A → M4-A` 严禁中途停下提问；涉及 AI、设置与同步的界面直接遵循桌面中文命名、清晰按钮线索与安全区规范自主完成。
- **B 轨（本电脑 · Codex）设计自由度与阶段门禁规矩**：
  1. **先原型比稿、后定线量产**：B 轨首步固定执行 `M1-B-Proto`（制作多套风格与交互取向明显不同的可交互手机端原型供用户上手体验）；**`M1-B-Proto` 完成后必须停下等用户选定最终路线，严禁跳过比稿直接把 `M1-B → M4-B` 一次性全做完**。
  2. **界面设计不框死**：除保留青竹温润阅读气质、浅/深双态高可读性、无温室旧素材、按钮可辨识、安全区与软键盘避让、核心业务中文名词一致外，Codex 在版式结构、卡片与去卡片化取舍、留白节奏、底部导航与手势细节、色彩微调与总结长图排版上均享有充分自主设计发挥权。
  3. **跨端兼容与日期锚定（GUARDRAILS 2.9）**：正式页面根容器统一做好 `SafeAreaView` 安全区与 `KeyboardAvoidingView` 软键盘避让；所有自动化测试显式锚定基准日期 `ANCHOR_DATE = '2027-01-01'`（星期五）。
  4. **报错自愈**：遇到 TypeScript 类型报错、ESLint 警告或测试失败，当前轨须在本地自行修复至 0 错误 0 警告全绿。
  5. **接口演进与零冲突**：M0 冻结的 `MobilePlatformAdapter`、`MockPlatformAdapter` 与 `mobile/app/**` 外壳在双轨并行期间保持只读；B 轨原型与正式代码全部落在 `mobile/src/tracks/trackB/**`、`mobile/src/components/paper/**`、`mobile/src/theme/**` 内，绝不触碰 A 轨文件。
  6. **过关自动同步**：A 轨每关以及 B 轨定案后的每关通过检查后，运行 `node mobile/scripts/auto-sync-milestone.mjs` 完成白名单校验、打卡、规范提交、变基拉取与推送 GitHub。

---

## 4. A/B 双轨 100% 物理零重叠目录白名单与冻结接口边界

### 4.1 M0 一次性冻结的共享骨架（M1–M4 期间双轨只读，严禁修改）

| 路径 | 职责 |
| :--- | :--- |
| `mobile/app/_layout.tsx` | 根布局：`SafeAreaProvider` → `PaperThemeProvider` → `PlatformAdapterProvider` → Expo Router `<Stack>` |
| `mobile/app/(tabs)/_layout.tsx` | 5 标签底部导航栏（首页 / AI 助手 / 记录 / 专注 / 我的） |
| `mobile/app/(tabs)/index.tsx` | 挂载 `TrackBHomeScreen` |
| `mobile/app/(tabs)/ai.tsx` | 挂载 `TrackAAIAssistantScreen` |
| `mobile/app/(tabs)/records.tsx` | 挂载 `TrackBRecordHubScreen` |
| `mobile/app/(tabs)/focus.tsx` | 挂载 `TrackBFocusScreen` |
| `mobile/app/(tabs)/mine.tsx` | 挂载 `TrackASettingsScreen` |
| `mobile/app/track-a/[screen].tsx` | 挂载 `TrackASubScreen`（A 轨所有二级原生栈页面统一出口） |
| `mobile/app/track-b/[screen].tsx` | 挂载 `TrackBSubScreen`（B 轨所有二级原生栈页面统一出口） |
| `mobile/src/contracts/MobilePlatformAdapter.ts` | 冻结的跨轨平台抽象接口、数据变更订阅总线、React Context 与 `createActivePlatformAdapter()` 自动切换逻辑（优先加载 `trackA` 导出的真实适配器，未就绪时无缝回退 `MockPlatformAdapter`） |
| `mobile/src/contracts/MockPlatformAdapter.ts` | 冻结的完整内存演示适配器（内置 `ANCHOR_DATE = '2027-01-01'` 锚定的 9 大业务域演示数据 + 模拟 AI 流式对话/27 字段审批/撤回/记忆/关联洞察/局域网配对演示） |
| `mobile/src/shared/desktopCore.ts` | 冻结的桌面纯 TS 核心统一桥接出口 |
| `mobile/scripts/auto-sync-milestone.mjs` | 自动校验目录白名单、跑测试、更新打卡 JSON、规范提交、变基拉取与推送 GitHub 的脚本 |
| `docs/plans/progress/dashboard.html` | 深色模式大白话双机进度汇总看板 |

### 4.2 双轨专属可写目录白名单（物理完全不重叠）

| 轨道 | 负责机器 | 专属可写路径白名单（严格由 `auto-sync-milestone.mjs` 门禁校验） |
| :--- | :--- | :--- |
| **A 轨（核心底座 + AI + 无线同步 + 打包配置）** | 另一台电脑 | `mobile/src/tracks/trackA/**`、`mobile/src/storage/**`、`mobile/src/ai/**`、`mobile/src/sync/**`、`mobile/eas.json`、`mobile/app.json`、`electron/external/**`、`docs/plans/progress/track-a.json` |
| **B 轨（原型比稿 + 视觉组件 + 八大日常业务页 + 1080px 长图）** | 本电脑（Codex） | `mobile/src/tracks/trackB/**`、`mobile/src/components/paper/**`、`mobile/src/theme/**`、`docs/plans/progress/track-b.json` |
| **M8 总装（双轨均 100% 后单机收口）** | 本电脑 | `mobile/**`、`electron/external/**`、`website/**`、`docs/ai/**`、`docs/plans/progress/**`、`scripts/**` |

> **防冲突保证**：A 轨与 B 轨白名单交集为空集（∅）；M0 已将全部第三方依赖预装进 `mobile/package.json` 与 `mobile/package-lock.json`，M1–M4 期间双轨均不修改 `package.json` 或 `mobile/app/**`，从而确保每关自动 `git pull --rebase origin feat/mobile-main && git push origin feat/mobile-main` 零冲突。

---

## 5. 全链路里程碑原子实施步骤（M0 → M8）

### 阶段 0（M0）：底座初始化、契约冻结与自动化协同工具上云（1 号电脑单机执行）

- **目标**：建立干净独立工作树、落盘并先行提交本总计划、初始化 `mobile/` Expo SDK 58 新架构工程、打通 `@desktop-core/*` 桌面纯 TS 共享核心、冻结 `MobilePlatformAdapter` + `MockPlatformAdapter` + 5 Tab 导航与二级栈挂载槽位、落地 `auto-sync-milestone.mjs` 与深色大白话看板 `dashboard.html`、全量验证通过后推送 `feat/mobile-main` 至 GitHub。
- **原子步骤**：
  - **M0.1 工作树与忽略规则**：创建 `e:\project\code\LifeManager-mobile`（分支 `feat/mobile-main`）；更新 `.gitignore` 放行 `docs/plans/2027-01-01-mobile-dual-platform-plan.md`、`docs/plans/progress/**` 与 `mobile/**/*.md`，并忽略 `mobile/.expo/`、`mobile/android/`、`mobile/ios/` 等本地产物与签名密钥；更新根目录 `eslint.config.js` 的 `globalIgnores` 添加 `mobile/**` 防止桌面端 lint 误扫移动端目录。
  - **M0.2 总计划先行提交**：完成本文件自检（确认无任何未定占位标记、无失效路径、无模糊验证命令），以 `docs: 新增移动端 M0-M8 全自动双机开发总实施计划` 提交。
  - **M0.3 初始化 `mobile/` 工程**：创建 `mobile/package.json`（预装 Expo SDK 58、`expo-router`、`expo-sqlite`、`expo-secure-store`、`expo-file-system`、`expo-crypto`、`expo-camera`、`expo-media-library`、`expo-audio`、`expo-haptics`、`expo-document-picker`、`expo-sharing`、`expo-clipboard`、`react-native-svg`、`react-native-view-shot`、`nativewind`、`tailwindcss`、`dayjs`、`uuid` 及 `typescript` `~5.9.3`、`vitest`、`eslint` 等）、`mobile/app.json`（新架构 `newArchEnabled: true`、`cn.qingzhuapp.mobile`、中文字体与权限声明）、`mobile/eas.json`（`development`、`preview-apk`、`ios-simulator`、`production` 四档配置）、`mobile/tsconfig.json`、`mobile/babel.config.js`、`mobile/metro.config.js`（配置 `watchFolders` 指向仓库根目录并支持 `.ico`/`.svg`）、`mobile/tailwind.config.js`、`mobile/global.css`、`mobile/eslint.config.mjs`、`mobile/vitest.config.ts`、`mobile/src/types/assets.d.ts`。执行 `npm --prefix mobile install`。
  - **M0.4 桌面核心桥接**：编写 `mobile/src/shared/desktopCore.ts`，统一导出桌面端 `src/types/*`、`src/utils/syncFilters.ts`、`src/utils/logicalDate.ts`、`src/shared/brand.ts`、`src/shared/settings.ts`、`src/shared/expandedSyncNormalization.ts`、`src/shared/summaryAggregation/*`、`src/commands/waterModel.ts`、`src/services/{projectRules,recurringTasks,wellnessTrends}.ts` 与 `src/assets/figma-icons/iconRegistry.ts`（149 枚矢量图标）。
  - **M0.5 纸面令牌与基础原语初版**：编写 `mobile/src/theme/tokens.ts` 与 `mobile/src/theme/index.ts`（1:1 提取 `src/styles/paper.css` 与 `src/styles/figma-tokens.css` 全部 6 套主题 × 浅/深双态色值），以及 `mobile/src/components/paper/{PaperIcon,PaperSurface,PaperCard,PaperButton,PaperBadge,index}.tsx`（使用 `react-native-svg` 的 `SvgXml` 渲染 149 枚 `FIGMA_ICON_REGISTRY` 矢量图标，确保 M0 起 A/B 双轨即可直接复用）。
  - **M0.6 冻结契约与全量预置演示适配器**：编写 `mobile/src/contracts/MobilePlatformAdapter.ts`（覆盖 DB 26 集合读写与行级变更方法、AI 记忆中心与流式 Agent/审批/撤回接口、Notes 沙盒读写检索、Secrets 安全存储、局域网同步客户端与配对接口、`.zip` 备份导入导出、长图相册保存能力、以及 `PlatformAdapterProvider` 自动挂载逻辑）和 `mobile/src/contracts/MockPlatformAdapter.ts`（锚定 `ANCHOR_DATE = '2027-01-01'`，内置丰富中文演示任务、习惯、倒计时、饮食/饮水/睡眠、专注、课程表、日记、笔记、AI 会话、待审批 27 字段卡片、长期记忆与模拟局域网配对状态）。
  - **M0.7 冻结路由壳与双轨占位入口**：编写 `mobile/app/_layout.tsx`、`mobile/app/(tabs)/_layout.tsx`、`mobile/app/(tabs)/{index,ai,records,focus,mine}.tsx`、`mobile/app/track-a/[screen].tsx`、`mobile/app/track-b/[screen].tsx`；同时创建 `mobile/src/tracks/trackA/index.ts`（含 `createTrackAPlatformAdapter` 返回 `null`、`TrackAAIAssistantScreen`、`TrackASettingsScreen`、`TrackASubScreen` 初始桩）与 `mobile/src/tracks/trackB/index.ts`（含 `TrackBHomeScreen`、`TrackBRecordHubScreen`、`TrackBFocusScreen`、`TrackBSubScreen` 初始桩）。
  - **M0.8 自动同步脚本与双机进度看板**：编写 `mobile/scripts/auto-sync-milestone.mjs`、`mobile/scripts/preview-dashboard.mjs`、`docs/plans/progress/track-a.json`、`docs/plans/progress/track-b.json` 与深色大白话双机看板 `docs/plans/progress/dashboard.html`。
  - **M0.9 M0 自动化测试与验证**：编写 `mobile/src/__tests__/desktopCoreBridge.test.ts`、`mobile/src/__tests__/mockPlatformAdapter.test.ts`、`mobile/src/__tests__/themeAndIcons.test.ts`、`mobile/src/__tests__/autoSyncGuard.test.ts`，验证桌面核心聚合运算、Mock 适配器完整读写与审批/撤回、149 枚图标完整性、以及 A/B 轨道白名单 100% 互斥与越界拦截。
- **M0 自动化验证命令**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  node mobile/scripts/auto-sync-milestone.mjs --track=A --milestone=M0 --percent=0 --dry-run
  npm run lint
  ```
- **M0 提交切片**：
  1. `docs: 新增移动端 M0-M8 全自动双机开发总实施计划`（本计划文档与 `.gitignore`）
  2. `feat: 搭建移动端 Expo 新架构底座与双机零冲突协同基建`（`mobile/` 工程、冻结契约、Mock 适配器、同步脚本、进度看板与测试）

---

### A 轨（另一台电脑无人值守长跑：M1-A → M4-A）

#### M1-A（A 轨进度 25%）：`expo-sqlite` 27+6 表行级增量存储引擎 + `expo-secure-store` 密钥库

- **目标**：实现真实移动端 SQLite 持久化层（含 v2 6 张 AI 记忆/画像/待审批表 + 同步游标表）、沙盒 Notes 文件库与安全密钥库，并通过 `mobile/src/tracks/trackA/index.ts` 的 `createTrackAPlatformAdapter()` 无缝接管 `MobilePlatformAdapter` 的数据与存储域（未实现的 AI/Sync 能力先委托给内置演示实现，保证应用随时可运行）。
- **涉及文件（严格限于 A 轨白名单）**：
  - `mobile/src/storage/schema.ts`（27 核心表 + 6 张 AI v2 表 + `agent_committed_idempotency` + `sync_peers` DDL 与 `SCHEMA_VERSION = 2` 防降级检查）
  - `mobile/src/storage/sqliteDriver.ts`（`expo-sqlite` 异步/事务封装 + Node/Vitest 测试可用的内存 SQLite/适配接口）
  - `mobile/src/storage/collectionRepository.ts`（24 数组集合按 `ext_id` 行级 UPSERT / 软删除 / `updatedAt` 增量查询、`journals` 按日期读写、`settings_kv` 读写，跳过 `dailyStats` 同步）
  - `mobile/src/storage/aiMemoryRepository.ts`（`user_profile_fields`、`profile_revision_proposals`、`memory_items`、`memory_provenance`、`memory_audit_log`、`agent_pending_runs` 完整读写）
  - `mobile/src/storage/notesFilesystem.ts`（基于 `expo-file-system` 与 `expo-crypto` 的沙盒 Markdown 树、`.lifemanager/note-meta.json`、SHA-256 哈希、全文检索）
  - `mobile/src/storage/secretStore.ts`（基于 `expo-secure-store` 的 API Key / WebSearch Key / 配对令牌加密存储与状态快照）
  - `mobile/src/storage/sqlitePlatformAdapter.ts`（实现 `MobilePlatformAdapter` 存储/笔记/密钥域，支持一键加载免密钥演示种子数据到真实库）
  - `mobile/src/storage/__tests__/sqliteStorage.test.ts`、`mobile/src/storage/__tests__/notesFilesystem.test.ts`、`mobile/src/storage/__tests__/secretStore.test.ts`
  - `mobile/src/tracks/trackA/index.ts`（接入 `createTrackAPlatformAdapter` 返回真实 `SqlitePlatformAdapter`）
- **验证命令与自动上云**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  node mobile/scripts/auto-sync-milestone.mjs --track=A --milestone=M1-A --percent=25 --type=feat --summary="完成移动端 SQLite 行级存储引擎与安全密钥库"
  ```

#### M2-A（A 轨进度 55%）：AI 智能体运行时全套移植 + AI 助手原生工作台

- **目标**：将桌面端 AI 核心架构（Tier 0 情绪与危机熔断、确定性系统提示词与 44 核心 + 50+ 扩展工具注册表、OpenAI 兼容 SSE 流式直连、Tier A 自动写带逆操作一键撤回、Tier B 27 字段可微调确认卡与 OCC 版本锁、反巴纳姆长期记忆与跨 3 天沉淀、满 5 天样本关联洞察、精力预算、免密钥新手演示沙盒）移植为无 Node 依赖的移动端运行时，并交付完整的原生 AI 助手工作台与记忆中心页面。
- **涉及文件（严格限于 A 轨白名单）**：
  - `mobile/src/ai/tier0Perception.ts`（四级情绪感知 + 昼夜时间窗 + 危机硬拦截）
  - `mobile/src/ai/sseClient.ts`（基于标准 `fetch` 的 OpenAI 兼容 SSE 真流式解码 + 取消控制器 + 超时与错误分类）
  - `mobile/src/ai/toolRegistry.ts`、`mobile/src/ai/writeTools.ts`、`mobile/src/ai/readTools.ts`、`mobile/src/ai/signatureTools.ts`（覆盖任务/重复/进度/习惯/倒计时/专注/饮食/饮水/睡眠/日记/周回顾/课表/笔记/记忆全套工具，含 `patterns.correlate` 5 天门槛与 `planning.get_energy_budget`）
  - `mobile/src/ai/riskPolicyAndOcc.ts`、`mobile/src/ai/undoEngine.ts`（Tier A/B/C 分级、27 字段可编辑 Schema、OCC 冲突校验、一键撤销与冲突保护）
  - `mobile/src/ai/memoryEngine.ts`（反巴纳姆过滤、跨 3 天沉淀、用户画像锁定与提案审批）
  - `mobile/src/ai/mobileAgentRuntime.ts`（多步工具循环 + 免密钥演示沙盒引擎 + 流事件推送）
  - `mobile/src/tracks/trackA/ai/AIAssistantScreen.tsx`（竖屏对话流、快捷模式胶囊、流式思考折叠、行内 27 字段可微调审批卡、完成动作一键撤回卡、会话抽屉与免密钥演示横幅）
  - `mobile/src/tracks/trackA/ai/MemoryCenterScreen.tsx`（双层画像锁定、待审画像提案采纳/拒绝、离散记忆搜索/置顶/遗忘恢复、软承诺跟进）
  - `mobile/src/ai/__tests__/mobileAgentRuntime.test.ts`、`mobile/src/ai/__tests__/memoryAndCorrelate.test.ts`、`mobile/src/tracks/trackA/__tests__/aiWorkbench.test.tsx`
- **验证命令与自动上云**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  node mobile/scripts/auto-sync-milestone.mjs --track=A --milestone=M2-A --percent=55 --type=feat --summary="完成移动端 AI 智能体运行时、27 字段审批卡与记忆中心"
  ```

#### M3-A（A 轨进度 85%）：桌面端 + 手机端局域网同 Wi-Fi 双向增量同步 + `.zip` 离线迁移 + 设置页

- **目标**：在桌面端 `electron/external/` 扩展局域网同步配对服务（生成二维码载荷 + 6 位数字配对码，支持增量变更拉取/推送、Notes/media SHA-256 哈希差分、按需一次性的配对加密传输 API Key）；在手机端实现对应同步客户端、冲突合并器（LWW `updatedAt`/`deletedAt`）、兼容桌面 `BACKUP_FORMAT_VERSION = 1` 的 `.zip` 离线包导入导出，以及完整的「我的 / 设置与同步管理」原生界面。
- **涉及文件（严格限于 A 轨白名单）**：
  - `electron/external/mobileLanSyncContract.ts`、`electron/external/mobileLanSyncService.ts`、`electron/external/mobileLanSyncService.test.ts`（桌面局域网 HTTP 同步主机：会话配对码生成与校验、26 主集合 + 6 张 AI v2 表变更集序列化、Notes/media 差分清单、一次性加密传 Key 开关、同步回流触发 `reconcileJournalLibraryMirror`）
  - `mobile/src/sync/lanSyncProtocol.ts`、`mobile/src/sync/mergeEngine.ts`（复用 `@desktop-core/utils/syncFilters` 与 `@desktop-core/shared/expandedSyncNormalization` 的双端行级 LWW 合并器 + 6 张 AI 表合并 + Notes 哈希差分）
  - `mobile/src/sync/lanSyncClient.ts`（支持扫码 URL 解析与 6 位数字配对码手工输入双通道、分批断点传输、密钥加密解密落入 `expo-secure-store`）
  - `mobile/src/sync/zipBackupService.ts`（零外部 C++ 依赖纯 JS PKZIP 2.0 读写，严格兼容 `BACKUP_FORMAT_VERSION = 1` 与 `secretsExcluded: true`）
  - `mobile/src/tracks/trackA/settings/SettingsScreen.tsx`（外观浅/深色与 6 套主题切换、AI 供应商预设/模型/密钥/演示模式开关、局域网同步入口、`.zip` 导出与恢复入口、隐私声明）
  - `mobile/src/tracks/trackA/settings/LanSyncScreen.tsx`（扫码连接 + 6 位数字配对码输入、同步进度条、增量统计回执、勾选“安全同步桌面 AI 密钥”）
  - `mobile/src/sync/__tests__/lanSyncMerge.test.ts`、`mobile/src/sync/__tests__/zipBackup.test.ts`
- **验证命令与自动上云**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  npx vitest run --config vitest.electron.config.ts electron/external/mobileLanSyncService.test.ts
  node mobile/scripts/auto-sync-milestone.mjs --track=A --milestone=M3-A --percent=85 --type=feat --summary="完成双端局域网扫码与配对码双向同步、ZIP 备份及设置页"
  ```

#### M4-A（A 轨进度 100%）：跨端账本 100% 一致性对账测试 + Android `.apk` 与 iOS Simulator 构建配置核验

- **目标**：构建端到端跨端一致性对账测试套件（用同一份锚定 `2027-01-01` 的复杂真实账本数据，验证移动端 SQLite 写入 → 局域网同步合并 → `.zip` 导出导入 → 每日/每周/月度统计聚合输出与桌面端 `summaryAggregation` 逐字段 100% 一致），并校准 `mobile/app.json` 与 `mobile/eas.json` 的 Android APK 构建参数（含权限最小化、图标与启动屏配置）及 iOS Simulator 云构建配置，跑通离线打包静态预检。
- **涉及文件（严格限于 A 轨白名单）**：
  - `mobile/src/sync/__tests__/crossPlatformParity.test.ts`（覆盖 26 主集合 + 6 张 AI 表 + 软删除墓碑传播 + 并发修改 LWW + 统计口径逐字段一致断言）
  - `mobile/app.json`、`mobile/eas.json`（核准 `preview-apk`、`production` Android APK 与 `ios-simulator` 构建 profile、版本 `1.0.0`、权限文案与隐私合规声明）
  - `mobile/src/tracks/trackA/settings/AboutAndDiagnosticsScreen.tsx`（本地诊断信息、Schema 版本、已加载同步引擎与导出日志摘要）
- **验证命令与自动上云**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  npx vitest run --config vitest.electron.config.ts electron/external/mobileLanSyncService.test.ts
  node mobile/scripts/auto-sync-milestone.mjs --track=A --milestone=M4-A --percent=100 --type=test --summary="完成跨端数据一致性对账验证与双端构建配置核验"
  ```

---

### B 轨（本电脑 · Codex：先多版原型比稿定案，再分阶段开发 M1-B → M4-B）

> **零等待原理**：本电脑工作树 `e:\project\code\LifeManager-mobile` 内 M0 已预置完整的 `MockPlatformAdapter`，B 轨无需等待另一台电脑写完任何后台即可独立完成多版本界面原型体验与后续全部业务页面开发；每关同步时会自动拉取另一台电脑最新推送的真数据与 AI 能力。

#### M1-B-Proto（B 轨前置比稿阶段，进度 10% — 完成后必须暂停等用户选定路线）：多版本移动端交互原型对比体验

- **目标**：先不做全量编码实现，而是让 Codex 充分发挥移动端产品与界面设计能力，在保留青竹温和克制阅读气质与核心中文业务概念的前提下，产出 **3 套视觉美学、信息层次与单手交互路径有明显区分的可交互手机端原型**，让用户直接在浏览器手机视口里点击、切页、切浅/深色并逐项体验对比，拍板最终路线后再启动 `M1-B → M4-B` 正式开发。
- **核心覆盖场景（每套方案均须真实可交互体验，而非静态草图）**：
  1. **首页每日总结**（含日期浏览、核心指标/待办/习惯/日记组织方式，以及 **1080px 总结长图**预览样式差异）；
  2. **高频快记体验**（如健康快记：饮食、喝水、睡眠单手操作摩擦度）；
  3. **任务管理与全局导航切换**（待办清单/四象限/记录中心切换与底部 5 标签手感）；
  4. **浅色与深色两态实时切换**（体验不同方向在白天与夜间的阅读舒适度）。
- **设计自由度说明**：不预设具体布局套路、卡片边框形态、圆角像素或固定视觉流派；鼓励 3 套原型在**视觉密度、情绪氛围（如“极简留白手账纸感 / 利落高效工作台 / 温润杂志卡片流”等由 Codex 自主构思更具辨识度的差异化路线）与单手操作路径**上真正拉开差距，避免只是换个配色。
- **涉及文件（严格限于 B 轨白名单）**：
  - `mobile/src/tracks/trackB/prototypes/`（独立可交互多版本手机原型页面、样式与脚本，带顶部方案切换器与浅/深色切换，支持本地浏览器手机框直接体验对比）
  - `mobile/src/tracks/trackB/prototypes/DESIGN_COMPARISON.md`（面向用户的大白话方案差异对比：每套路线的视觉气质、交互手感、优缺点与适用场景）
- **阶段门禁与暂停要求**：
  - 启动本地预览服务并在回复中给出可直接点击体验的链接；
  - 跑通 `npm --prefix mobile run typecheck && npm --prefix mobile run lint && npm --prefix mobile run test` 确认零破坏既有工程；
  - 可用 `node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M1-B-Proto --percent=10 --type=feat --summary="完成移动端多版本可交互界面原型比稿"` 留档并更新进度看板，随后**立即停止，等待用户亲自体验并拍板选定最终路线**，绝不自行提前进入 `M1-B` 正式页面编码。

---

> **以下 `M1-B → M4-B` 均为保留的后续正式开发步骤，须等用户在 `M1-B-Proto` 中选定最终设计路线后，严格按选定路线的视觉与交互基线再启动执行。**

#### M1-B（B 轨进度 25%，待原型定案后启动）：按选定路线落地原生视觉组件库 + 每日总结首页 + 1080px 纸面高清长图导出

- **目标**：依据用户在 `M1-B-Proto` 选定的视觉与交互方向，沉淀移动端统一主题令牌与原生组件库（支持浅/深双态、6 套主题色与 149 枚 `PaperIcon`），交付「每日总结」首页及基于 `buildDailySummaryPayload` + `react-native-view-shot` + `expo-media-library` 的 **1080px 宽内容自适应高清长图导出存相册**。
- **涉及文件（严格限于 B 轨白名单）**：
  - `mobile/src/theme/tokens.ts`、`mobile/src/theme/index.ts`（完整 6 套主题 × 浅深两态 + 动态字阶与间距规范）
  - `mobile/src/components/paper/{PaperIcon,PaperSurface,PaperCard,PaperButton,PaperBadge,PaperSegmented,PaperBottomSheet,PaperEmptyState,PaperInput,index}.tsx`
  - `mobile/src/tracks/trackB/home/DailySummaryScreen.tsx`（日期切换、今日任务/习惯/专注/饮食饮水/睡眠/日记单列纸面卡、明日计划入口、快捷记录条、一键导出长图入口）
  - `mobile/src/tracks/trackB/home/SummaryLongImagePoster.tsx`、`mobile/src/tracks/trackB/home/SummaryExportSheet.tsx`（1080px 等宽纸面长图渲染画布、跟随主题与浅/深色、内容驱动高度无截断无拼接线、预览与保存相册/系统分享）
  - `mobile/src/tracks/trackB/__tests__/dailySummaryAndPoster.test.tsx`
- **验证命令与自动上云**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M1-B --percent=25 --type=feat --summary="完成移动端纸面组件库、每日总结首页与 1080px 长图导出"
  ```

#### M2-B（B 轨进度 50%）：健康记录全套 + 项目陪跑全套（习惯打卡 / 进度项目 / 重要日子倒计时）

- **目标**：打造高频单手录入体验极佳的两大日常业务域：健康记录（饮食时间线 + 常吃一键快记 + 10 杯水互动网格 + 睡眠起止时间与质量/标签滑块）和项目陪跑（进度型项目次数/时长一键推进、习惯打卡矩阵与近 7 天连胜、重要日子倒计时主卡与新增编辑），并在「记录」中心页提供清晰纸面入口。
- **涉及文件（严格限于 B 轨白名单）**：
  - `mobile/src/tracks/trackB/hub/RecordHubScreen.tsx`（聚合健康、项目陪跑、任务、周历课表、笔记日记、统计的纸面卡片总览与快捷入口）
  - `mobile/src/tracks/trackB/health/HealthRecordScreen.tsx`、`DietQuickSheet.tsx`、`WaterCupGrid.tsx`、`SleepAdjustCard.tsx`
  - `mobile/src/tracks/trackB/projects/ProjectCompanionScreen.tsx`、`ProjectProgressTab.tsx`、`HabitTrackerTab.tsx`、`CountdownTab.tsx`
  - `mobile/src/tracks/trackB/__tests__/healthAndProjects.test.tsx`
- **验证命令与自动上云**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M2-B --percent=50 --type=feat --summary="完成移动端健康记录与项目陪跑（习惯/进度/倒计时）页面"
  ```

#### M3-B（B 轨进度 75%）：任务管理全状态版 + 周历与大学课程表

- **目标**：按手机原生触控习惯落地任务管理（支持全部 4 种日期模式 `single/range/recurring/progress`、优先级四象限点击切换、状态看板分栏点选切换、完整新建/编辑/回收站恢复表单，不引入桌面拖拽库）以及周历与大学课程表（顶部横向 7 天周日历条 + 当日时间轴日程与课表混排 + 学期/单双周课程读写与调课例外）。
- **涉及文件（严格限于 B 轨白名单）**：
  - `mobile/src/tracks/trackB/tasks/TaskManagerScreen.tsx`、`TaskListView.tsx`、`TaskQuadrantView.tsx`、`TaskBoardView.tsx`、`TaskEditorSheet.tsx`
  - `mobile/src/tracks/trackB/calendar/CalendarAndCourseScreen.tsx`、`WeekStripHeader.tsx`、`DayTimelineList.tsx`、`CourseEditorSheet.tsx`
  - `mobile/src/tracks/trackB/__tests__/tasksAndCalendar.test.tsx`
- **验证命令与自动上云**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M3-B --percent=75 --type=feat --summary="完成移动端任务管理全视图与周历课程表页面"
  ```

#### M4-B（B 轨进度 100%）：笔记库与日记库 + 数据统计自绘图表 + 专注时钟 + 安全区与软键盘适配验收

- **目标**：完成剩余三大页面——笔记库与日记库（抽屉目录与标签收藏、轻量 Markdown 读写预览、本地全文搜索）、数据统计（复用 `statisticsMetrics` 与 `summaryAggregation`，顶部 7 维横向胶囊、自绘 `react-native-svg` 趋势折线/柱图点击读数气泡、60 天热力图）、专注时钟（环形倒计时/正计时、番茄钟循环状态机、关联任务/习惯、`expo-audio` 白噪音混音），并对 B 轨全部页面做 iOS/Android 安全区、深浅双态对比度、软键盘避让与中文零乱码回归验证。
- **涉及文件（严格限于 B 轨白名单）**：
  - `mobile/src/tracks/trackB/notes/NotesWorkspaceScreen.tsx`、`JournalLibraryScreen.tsx`
  - `mobile/src/tracks/trackB/statistics/StatisticsScreen.tsx`、`SvgTrendChart.tsx`、`SvgHeatmapGrid.tsx`
  - `mobile/src/tracks/trackB/focus/FocusTimerScreen.tsx`、`WhiteNoiseMixerSheet.tsx`
  - `mobile/src/tracks/trackB/__tests__/notesStatsFocusAndA11y.test.tsx`
- **验证命令与自动上云**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  node mobile/scripts/auto-sync-milestone.mjs --track=B --milestone=M4-B --percent=100 --type=feat --summary="完成移动端笔记日记、自绘统计图表与专注时钟页面"
  ```

---

### 最终总装收口阶段（M8，双轨均 100% 后在本电脑单机执行）

- **目标**：确认 `track-a.json` 与 `track-b.json` 均为 `100%` 后，在本电脑执行全仓合流集成验证、端到端实机联调修复、产出可直接装入安卓手机的正式签名 `.apk` 安装包（优先本地 Android SDK / Gradle 组装，若本机未安装 Android SDK 则使用 `eas build --platform android --profile preview-apk` 或记录明确产物路径）、同步更新 `website/index.html` 与配套脚本开放 Android `.apk` 下载入口与移动端功能介绍区、同步更新 `docs/ai/README.md` 与 `docs/ai/LOCATIONS.md`、执行桌面端 `npm run dev` 最终启动验证并推送上云。
- **原子步骤**：
  - **M8.1 双轨合流与全量检查**：拉取最新 `origin/feat/mobile-main`，核验 `track-a.json.percent === 100` 与 `track-b.json.percent === 100`；运行全量移动端类型检查、lint、测试以及桌面端全量 `npm run lint`、`npm run test:electron` 与受影响渲染测试。
  - **M8.2 双轨联调衔接查漏**：核对真实 `SqlitePlatformAdapter` 驱动 B 轨全部 9 大业务页面零崩溃、首页长图真实数据渲染无异常、AI 审批写入后 B 轨页面实时订阅刷新、局域网扫码/6 位配对码同步桌面真库闭环通过。
  - **M8.3 Android `.apk` 正式打包**：运行 `npx --prefix mobile expo export --platform android` 校验 JS Bundle 零错误；若本机具备 Android SDK/JDK 则执行原生 Gradle 打包输出 `mobile/artifacts/qingzhu-android-v1.0.0.apk`；若需云端打包则执行 `eas build --platform android --profile preview-apk --non-interactive` 并将产物链接写入交付说明。
  - **M8.4 官网 `website/` 移动端入口升级**：按 `GUARDRAILS.md` 7.1 介绍页基线（纸面叶绿配色、实拍原色、手机窄屏无溢出），在 `website/index.html`、`website/site.css`、`website/site.js` 启用 Android `.apk` 下载按钮（附微信/小红书跳系统浏览器提示与鸿蒙兼容性说明），预留第 4 周云 Mac 虚拟 iPhone 演示视频槽位，运行 `node scripts/visual-qa/website-check.mjs` 验证。
  - **M8.5 AI 文档更新与最终启动验证**：同步更新 `docs/ai/README.md`、`docs/ai/LOCATIONS.md`、`docs/plans/progress/track-a.json`（标记 M8 完成），运行 `npm run dev` 做桌面端最终启动验证，最后提交并推送 `feat/mobile-main`。
- **M8 自动化验证命令**：
  ```powershell
  npm --prefix mobile run typecheck
  npm --prefix mobile run lint
  npm --prefix mobile run test
  npx --prefix mobile expo export --platform android
  npm run lint
  npx vitest run --config vitest.electron.config.ts electron/external/mobileLanSyncService.test.ts
  node scripts/visual-qa/website-check.mjs
  node mobile/scripts/auto-sync-milestone.mjs --track=M8 --milestone=M8 --percent=100 --type=feat --summary="完成青竹移动端双轨总装、APK 打包配置与官网下载页升级"
  ```

---

## 6. 提交切片汇总

每次提交均严格遵守 `GUARDRAILS.md` 2.3.1 格式（`<type>: <中文摘要>` + 中文无序列表正文）：

1. `docs: 新增移动端 M0-M8 全自动双机开发总实施计划`（M0 计划先行）
2. `feat: 搭建移动端 Expo 新架构底座与双机零冲突协同基建`（M0 底座完成并推送）
3. `feat: 完成移动端多版本可交互界面原型比稿`（M1-B-Proto，完成后暂停等用户选定路线）
4. `feat: 完成移动端 SQLite 行级存储引擎与安全密钥库`（M1-A）
5. `feat: 按选定原型路线完成移动端组件库、每日总结首页与 1080px 长图导出`（M1-B）
6. `feat: 完成移动端 AI 智能体运行时、27 字段审批卡与记忆中心`（M2-A）
7. `feat: 完成移动端健康记录与项目陪跑（习惯/进度/倒计时）页面`（M2-B）
8. `feat: 完成双端局域网扫码与配对码双向同步、ZIP 备份及设置页`（M3-A）
9. `feat: 完成移动端任务管理全视图与周历课程表页面`（M3-B）
10. `test: 完成跨端数据一致性对账验证与双端构建配置核验`（M4-A）
11. `feat: 完成移动端笔记日记、自绘统计图表与专注时钟页面`（M4-B）
12. `feat: 完成青竹移动端双轨总装、APK 打包配置与官网下载页升级`（M8）

---

## 7. 最终验收清单（全流程 Gate 核查）

- [ ] **2.0 计划 Gate**：本计划无任何未定占位标记、无不存在路径、无模糊验证命令，且先于所有代码提交。
- [ ] **主工作树零污染**：`e:\project\code\LifeManager` 原有未提交修改保持 100% 原封不动。
- [ ] **纸面视觉基线**：浅色 `#FBF9F6`、深色 `#161513`、6 套强调色、149 枚 `FigmaIcon` 全量对齐，零温室旧素材、零纯文字无区分按钮、零装饰废话。
- [ ] **跨端算法唯一真源**：每日/每周/月度统计与软删除合并 100% 复用桌面纯 TS 模块，同批账本跨端输出零差异。
- [ ] **密钥隔离合规**：所有 API Key 仅存 `expo-secure-store`，`.zip` 导出恒满足 `secretsExcluded: true`。
- [ ] **双机零冲突机制**：`auto-sync-milestone.mjs` 自动化测试证明 A/B 白名单完全互斥，越界改动强制阻断，进度看板 `docs/plans/progress/dashboard.html` 实时汇总双机状态。
- [ ] **中文渲染与日期锚定**：全部中文界面无乱码，自动化测试统一锚定 `ANCHOR_DATE = '2027-01-01'`。
- [ ] **全量测试与启动验证**：移动端 `typecheck` / `lint` / `test`、桌面端 `lint` / 同步单测 / 官网回归检查及最终 `npm run dev` 启动验证全部通过。
