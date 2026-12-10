# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目现状

PlanFlow v1 已是一个可本地运行、可部署的个人项目规划与任务管理 Web 应用，实现了项目/阶段/任务管理、任务工作台、日历、每日计划、复盘统计、打卡、计时、模板、JSON 备份、响应式布局，以及可选的 Supabase 云端同步。

- 根目录 `需求文档.md` 是最初需求来源，但**实现已偏离其技术栈与数据结构**，两者冲突时以现有代码为准（差异见文末）。
- **当前目录是 Git 仓库**：主分支 `main`，远程 `origin` 指向 GitHub（`https://github.com/wensyui/PlanFlow.git`）。截至 2026-12-08，当前分支为 `p1-2-stats`，HEAD 为 P1-1 收尾提交 `81db6fb`；P1-2 统计/逾期历史改动仍是未提交工作区修改。远程 `origin/preview/p1-1-web-push` 为 `81db6fb`。本地 `main` 为 `e3594e1`，`origin/main` 仍为 `99e69ca`；实际状态以 `git status` / `git log` 为准。
- 部署链路为 GitHub → Cloudflare Pages；已知生产地址 `https://planflow-c6a.pages.dev`。Cloudflare Pages 对 `99e69ca` 的检查记录为成功，但生产页面实际内容仍需人工核验；P1-1 只在 Preview 验证，未部署 Production。
- 工作区通常只应保留明确排除的未跟踪项：`.claude/`、`.wrangler/`、`docs/mobile-ui-shots/`、`docs/workspace-status-round3.md`、`supabase/p2_sidecar_draft.sql`、`wrangler.push-cron.preview.toml`。P0-2/P0-3、P1-1 客户端/服务端和诊断修复已提交；Preview-only 测试通知功能已移除，不进入 P1-2。提交前以 `git status` 为准，不要使用 `git add .` / `git add -A`。
- **P0-2 离线启动门和 P0-3 同步可靠性已完成本地代码/Mock 验收，但不等于真实环境验收**。2026-12-07 本地实跑：单元测试 78 项、Phase 28 13 项、Phase 29 8 项通过；P0-2/P0-3 修改已本地提交，尚未 push/部署。PWA 真机、双设备 Realtime、中国网络、生产页面仍未形成完整证据。P1 最新顺序为 **P1-1 Web Push → P1-2 统计趋势与周期对比 → P1-3 DeepSeek AI 助手 → P1-4 移动端交互与导航收尾**；账号恢复/密码重置暂缓，由管理员通过 Supabase 管理端处理。P1-1 预览桌面端已验证；Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败，不泛化到所有 Android；Cron/Secret 尚无完整、可复核的真实定时推送验收。完整边界见「功能边界与未完成事项」。

## 常用命令

```bash
npm install          # 安装依赖
npm run dev          # 本地开发，默认 http://localhost:5173
npm run build        # 生产构建（先 tsc -b，类型错误会中断构建）
npm run preview      # 预览 dist
node tests/unit.test.mjs   # 单元测试，不连接 Supabase
npx tsc -p tsconfig.functions.json   # Cloudflare Functions 类型检查
node tests/server/push.test.mjs      # Web Push 服务端 Mock，不连接真实 Supabase
```

没有配置 lint、测试或格式化 npm 脚本，不要臆造 `npm test` / `npm run lint` / `npm run format`。浏览器回归和真实 Supabase 测试是独立 Python 脚本，完整列表与运行条件见 `tests/README.md`。`tsconfig.app.json` 开启了 `strict` 和 `verbatimModuleSyntax`，类型导入必须写成 `import type`。

离线安全闸门（不连接 Supabase）：

```bash
python tests/e2e/real_supabase_guard_test.py
```

真实 Supabase 测试必须单独授权，默认不运行；不要直接执行 `real_supabase.py`、`real_merge_fix.py`、`real_phase27a.py`、`a_account_reset.py` 等脚本。运行前必须只读核对 A/B/C/D 账号、version、active 状态和备份，遵守 `tests/README.md` 的账号边界。

## 实际技术栈

- React 18 + TypeScript 5.6 + Vite 6。
- `lucide-react` 图标、`@supabase/supabase-js` 云端同步。
- 样式是**单个全局 `src/styles.css`**（手写 CSS 变量与类名），**没有** Tailwind / shadcn/ui。
- **没有** Recharts / FullCalendar / react-router / IndexedDB；图表用原生 DOM，页面切换用 `useState` + URL hash，没有路由库。
- PWA：`public/manifest.webmanifest` + `public/sw.js` + 192/512 PNG + apple-touch-icon；Service Worker 仅在 PROD 注册。
- 环境变量：推荐 `VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY`；代码同时兼容旧名 `VITE_SUPABASE_ANON_KEY`，但不要混填不同值。P1-1 Web Push 只允许前端使用 `VITE_VAPID_PUBLIC_KEY`，私钥禁止进入前端。

不要按需求文档擅自引入上述未安装的库，除非用户明确要求。

## 代码结构

应用已从单文件拆分为 `App.tsx` 编排 + `components/` + `lib/`，**不再把所有页面都写在 `App.tsx`**：

- `src/App.tsx` —— 应用状态、持久化、云同步、页面编排和大部分业务写入函数；JSX 写法仍然紧凑（长行、内联处理函数），编辑时沿用现有风格，不要大规模重构格式。
- `src/components/` —— UI 页面与组件：
  - `common.tsx`（Modal、NavButton、Progress、Metric 等）
  - `home.tsx`、`project-list.tsx`、`project-page.tsx`、`project.tsx`（项目/阶段/任务表单）
  - `task.tsx`（TaskLine、TaskModal、TaskDrawer、子任务树、步骤/资源编辑）
  - `pages.tsx`（今日、日历/四象限、复盘统计、复盘历史、模板、设置、移动端「我的」）
  - `checkin.tsx`、`focus.tsx`、`schedule.tsx`、`gantt.tsx`、`webPushSettings.tsx`
  - `dataManagement.tsx`（归档、历史清理、存储副本、恢复）
- `src/lib/` —— 纯逻辑模块：`plan`、`meta`、`navigation`、`pomodoro`、`actualHours`、`checkin`、`reviews`、`validation`、`storage`、`storageStats`、`template`、`dataCleanup`、`tombstones`、`checklist`、`account`、`webPush`、`pushApi`、`mobileUi`、`mobileBackGuard`、`mobileDirtyForm`、`historyDebug`、`ai/aiPageCache` 等。`mobileUi` 使用 767px 断点，并按 display-mode（standalone/fullscreen/minimal-ui）判断 Android PWA；`mobileBackGuard` 用单 sentinel 管理移动端返回层级（焦点层 10/菜单 20/弹窗 30/焦点弹窗 35/Select 40/确认 50），在页面导航时折叠 sentinel；Android 双击退出已放弃，不再用 sentinel 模拟原生退出；`mobileDirtyForm` 提供移动端未保存表单确认；`historyDebug` 输出 boot 日志，详细日志用 `localStorage.planflow-history-debug=1` 或 `?historyDebug=1` 开启。桌面端不得受这些模块影响。 AI 页面缓存 `src/lib/ai/aiPageCache.ts` 为纯内存、按 userId 隔离：只缓存服务配置、服务端聊天状态、模型列表和最近 50 条聊天消息；不缓存实时用量概览、用量明细、价格设置/版本，不持久化、不缓存密钥；账号切换/退出、认证失效时清理；清理会递增账号级 epoch，请求发起时记录 epoch，返回时只有 epoch 未变化才允许写缓存或更新页面状态，旧请求晚到不会回写。AI 助手和 AI 管理以该缓存先展示，再后台刷新。
- `src/merge.ts`、`src/normalize.ts`、`src/syncDecision.ts`、`src/cloudDraft.ts`、`src/storage.ts` —— 合并、规范化、远端更新决策、云端草稿/ACK、localStorage。
- `src/types.ts` —— 领域类型 `Project / Stage / Task / Subtask`、`Status`、`ProjectStatus`、`Priority` 及 `PlanMeta`。
- `src/data.ts` —— 内置示例数据 `demoProjects` 与深拷贝函数 `cloneDemo()`。
- `src/main.tsx` —— 注册 SW 并挂载；`src/sw-register.ts` —— 仅 `import.meta.env.PROD` 时注册，并处理更新提示。
- `functions/_lib/` —— Cloudflare Pages Functions 共享逻辑：Supabase Auth 验证、REST 存储、Web Crypto 推送加密/VAPID、时区、Cron 去重和发送；`functions/api/push/` —— 订阅、状态、Cron dispatch 路由；`workers/push-cron.ts` —— 独立 Cron Trigger Worker 入口，调用 dispatch。
- `tsconfig.functions.json` —— Functions 类型检查；`tests/server/push.test.mjs` —— 服务端 Mock/加密/路由/Cron 测试。
- `supabase/schema.sql` —— 新库建表、RLS、`save_user_projects` RPC、Realtime publication；`supabase/migrations/20261202_phase2_sync.sql` —— 旧库升级。
- `supabase/migrations/20261207_p1_web_push.sql` / `supabase/rollbacks/20261207_p1_web_push_rollback.sql` —— P1-1 订阅表、RLS 与回滚；migration 已在当前 Supabase 项目执行并验证，生产 Functions/Cron 尚未验收，不要重复执行。`supabase/migrations/` 只放正向 Migration，rollback 统一放 `supabase/rollbacks/`；新 Migration 使用 Supabase CLI 的 14 位时间戳格式，已有 8 位文件不重命名，避免改变已执行 Migration 身份。
- `supabase/p2_sidecar_draft.sql` —— **PAUSED 草案，不执行、不提交**，且不在 migrations 目录，不会被自动迁移。
- `tests/unit.test.mjs` —— 单元测试；`tests/e2e/*` —— Playwright Mock/真实验收脚本；`tests/README.md` —— 测试说明与真实测试边界。

页面切换使用 `src/lib/navigation.ts` 的 `AppPage` 枚举，没有路由库：

```text
AppPage = 'home' | 'project-list' | 'projects' | 'today' | 'calendar'
        | 'schedule' | 'checkin' | 'stats' | 'reviews' | 'templates'
        | 'settings' | 'data-management' | 'more'
```

页面状态写入 URL hash，并接入 `history.pushState/popstate`，刷新和浏览器返回可恢复。

## 数据模型与关键规则

层级是**内嵌（嵌套 JSON）**，不是需求文档里的扁平关系表：

```text
Project { stages: Stage[] }
Stage   { tasks: Task[] }
Task    { subtasks: Subtask[], steps: string[], cautions: string[], notes, resources }
Subtask { children?: Subtask[] }
```

- 字段名用 `title`（不是 `name`），项目颜色是 `color`，示例数据用 `isDemo` 标记。
- 枚举（实际值）：
  - `Status`：`todo` / `doing` / `done` / `paused`
  - `Priority`：`high` / `medium` / `low`
  - `ProjectStatus`：`todo` / `active` / `paused` / `done` / `archived`
- `__planflow_meta__` 系统项目承载 `PlanMeta`：reviews、timeEntries、focusSessions、checkinTasks/checkinRecords、activeTimer/activePomodoro、pomodoroSettings、tombstones、hourlySummaries、checkinSummaries、overdueMarks（首次检测到的逾期任务历史）。
- **进度按任务数量计算**：`projectProgress = 已完成任务数 / 总任务数`；阶段同理，不看阶段比例。
- 级联规则：
  - 勾选全部子任务 → 任务自动置为 `done`；取消任一子任务时，若任务原本是 `done` 则降为 `doing`。
  - 任务标记为 `done` → 勾选其全部子任务；重新打开不会自动取消子任务。
- 任务支持多级子任务（`Subtask.children`），模板应用会递归重置完成状态、重新生成嵌套 ID，并清除 `manualActualHours` / `actualHours` / `focusSeconds`。

## 写入与持久化（改动数据前必读）

所有业务写操作都必须走单一入口 `updateProjects(updater)`，它负责更新 React state 并持久化。不要绕过它直接 `setProjects` 写数据，否则不会保存、不会进入草稿/ACK/CAS 链路。

两种模式由环境变量决定（`src/App.tsx` 顶部）：

- **本地模式**（未配置 Supabase）：状态存 `localStorage`，key 为 `planflow-v1-projects`；首次启动用 `cloneDemo()`。
- **云端模式**（配置了 `VITE_SUPABASE_URL` 和 publishable/anon key）：登录后读写 Supabase 表 `user_projects`；**整个项目数组作为一份 JSONB 文档**保存，`user_id` 为主键，`version` 做 CAS。保存 RPC 为 `save_user_projects(p_projects, p_base_version)`，成功才递增 version。
- 配置了 Supabase 但未登录时，仍回退到 localStorage。
- 登录后加载云端时若发现无记录，会写入示例数据。

云端保存与恢复链路：

- 本地草稿：`planflow-v2-cloud-draft:<uid>`；ACK：`planflow-v2-cloud-ack:<uid>`；另有本标签页应急草稿。
- 保存有约 500ms 防抖；`scheduleCloudFlush` 负责合并连续修改。
- CAS 失败时返回当前远端文档，客户端进入冲突合并，不是静默覆盖。

Realtime 行为（以 `src/App.tsx`、`src/syncDecision.ts`、`src/merge.ts` 为准）：

- 订阅 `user_projects` 的 `UPDATE` 和 `INSERT`。
- `UPDATE` 不是直接 `setProjects(incoming)`：先由 `decideRemoteUpdate` 根据版本、内容相等和本地是否有未保存修改，决定 `ignore` / `ack` / `apply` / `conflict`；需要时走 `mergeProjectDocuments`、`mergeKeepingBoth`、tombstone 防复活和 keep-both 副本。
- `INSERT` 通过 `resumeSync('realtime')` 重新拉取，不把 Realtime payload 直接当作最终数据。
- 云端是整份文档覆盖，不适合多人同时编辑同一账号；个人单用户多标签/多设备依靠 CAS、草稿、合并、tombstone 保证不丢数据。

## Supabase 与安全

- `supabase/schema.sql` 创建 `user_projects`，开启 RLS，策略基于 `auth.uid() = user_id`，并加入 `supabase_realtime` publication；`save_user_projects` 使用 `security invoker`，只允许 `authenticated` 执行。
- 前端只允许使用 anon/publishable key；**绝不能**把 `service_role` / secret key 写进 `.env`、代码或仓库。`.env.example` 里两个变量留空即本地模式。
- 产品**不提供公开注册**；账号由管理员在 Supabase Auth 预建，用户只登录。密码重置/账号自助恢复**暂缓**，由管理员通过 Supabase 管理端处理，未来可选；不要把它当作当前 P1。
- 修改云端同步逻辑后，需重新在 Supabase SQL Editor 执行相关 schema/migration 变更；不要执行 `supabase/p2_sidecar_draft.sql`。
- 真实 Supabase 测试边界：
  - A/B/C 为测试账号，D 为可选破坏性测试账号；D 未创建时不要创建。
  - B 只读；A/B/C/D 数据不得随意修改；禁止 `service_role` 和 SQL 直写。
  - 真实测试会整份覆盖参与账号，必须先只读核对 version、active 状态和备份。
  - 备份目录 `tests/e2e/.a-backups/`、`.c-backups/`、`.d-backups/` 已被 `.gitignore` 忽略，不要提交。

## 样式与响应式

- 全部样式在 `src/styles.css`，采用 CSS 变量（`--accent`、`--line`、`--panel` 等）和语义类名（`.panel`、`.project-card`、`.stage-card`、`.task-drawer` 等）。新增 UI 优先复用现有类名。
- 实际断点：`max-width: 1100px`、`max-width: 767px`、`768px–1023px`。
- 桌面侧边栏 248px，可收起为 78px；手机端**隐藏桌面侧边栏**，只保留底部 5 项导航：首页、项目、日历、打卡、我的。
- 从「我的」进入的二级页（今日、每日计划、模板、统计、复盘历史、设置、数据管理）隐藏底部导航并在顶部显示返回按钮；页面状态写入 URL hash 并接入 `history.pushState/popstate`，刷新与浏览器返回可恢复。
- 移动端顶部栏为**单行**：返回/品牌 + 直接可输入搜索 + 计时/同步/提醒；页面标题在内容区。「我的」一行一个模块；模板卡两列，预览/编辑/删除在三点菜单；打卡卡右上角三点菜单；项目详情低频操作在三点菜单。
- 每日计划手机端为同一行左右分栏（时间轴 34%，任务板 1fr），触摸安排使用 Pointer Events，桌面保留 HTML5 鼠标拖动。弹窗变底部弹层，任务抽屉变全屏。`index.html` 使用 `viewport-fit=cover`，固定底栏/弹窗使用安全区变量。
- 耗时显示统一走 `src/lib/actualHours.ts` 的 `formatHours()`，不要在页面里直接拼接 `actualHours` / `estimatedHours` 原始浮点数。

## 示例数据

`src/data.ts` 内置两个示例项目：`demo-thesis`（毕业设计，6 阶段 22 任务）和 `demo-learning`。二者都带 `isDemo: true`。项目可「复制为自己的项目」（会重新生成所有 id 并去掉 `isDemo`），也可「恢复示例数据」（`cloneDemo()` 覆盖当前数据）。`App` 初始 `activeProjectId` 为 `demo-thesis`，默认展开 `st2`、`st3`。

## 测试与验收边界

- 单元测试：`node tests/unit.test.mjs`；2026-12-10 基线为 **97 个用例通过**。测试脚本使用项目内已安装的 `typescript` 编译纯逻辑到系统临时目录，不连接 Supabase。
- 浏览器回归：`tests/e2e/phase*.py`、`tests/e2e/ui_smoke.py` 等，使用 Playwright 和本地 Mock；完整列表见 `tests/README.md`。这些不是 npm 脚本，也不是 CI。
- 2026-12-10 P1-4 本地实跑：`phase37_p1_4_mobile.py` 6 项（日历触摸改期、看板跨列/同阶段排序、返回层级、嵌套 Select、抽屉未保存确认、桌面 HTML5/Esc 回归）通过；phase9/10/11/12/13/14/15/36、phase8、phase28/29、`ui_smoke.py` 通过；单元测试 97 项。桌面端无 P1-4 回归。
- 2026-12-10 AI 页面缓存本地实跑：`node tests/ai-page-cache.test.mjs` 通过（按 userId 隔离、清理、最近 50 条、账号 epoch、退出后旧请求不回写）；phase36 验证助手二次进入缓存渲染与后台刷新、清空会话不复活、60 条完整历史重新加载；phase31 验证管理页配置缓存、后台刷新和认证失效清理。
- 2026-12-10 P1-4.2 本地实跑：`phase39_p1_4_2_fixes.py` 17 项（AI 取消、桌面/手机拖出取消、桌面 resize/Escape 不误取消、手机 pointercancel/Escape、浮层优先级、多级冷启动父链/刷新/应用内链、Android Chrome 子页返回、编辑复盘弹窗返回、编辑复盘输入焦点两步关闭、统计页复盘编辑失焦后返回）通过；Android PWA 使用 Android UA + display-mode standalone shim 模拟，**不等同真机**。
- 2026-12-10 P1-4.1 本地实跑：`phase38_p1_4_1_mobile.py` 4 项（日历长按/点击/滚动区分、每日计划快速滑动与长按取消、二级页冷启动父级历史、菜单 sentinel 折叠）；phase10/11/12/13/36/37、phase8/9 通过；`phase14_desktop_restore.py` 仍复现既有的 1280px reviews clear 按钮 top 差 4.5px（>4px 容差），与 P1-4 改动无关。真实 Android Chrome/PWA 系统返回、软键盘与长按手感未验证。
- 2026-12-07 P0 收口实跑：`phase28_startup_gate.py` 13 项、`phase29_sync_reliability.py` 8 项通过；phase1、phase2–13、phase15–26（已运行的 Mock）、phase27 的 Mock、phase28/29 和 `ui_smoke.py` 通过。P1-1 客户端新增 Web Push 3 组单元测试和 `phase30_web_push.py` 4 项；服务端 `tests/server/push.test.mjs` 16 项通过（2026-12-08 收尾后 18 项）。`phase8_p1.py` 已把“已同步”精确等值断言改为前缀断言，以兼容 P0-3 新增的“已同步 · 实时中断”状态后缀；这是测试兼容修正，不是放宽业务结果。
- 既有失败：`phase14_desktop_restore.py` 的 reviews 1280px 布局断言在 **HEAD 基线同样失败**（clear 按钮 top 差 4.5px，超过 4px 容差），属于既有布局断言问题，不是 P0-2/P0-3 回归。`phase26_c8_restore_mock.py` 和 `phase27a_realflow_mock.py` 使用本地已存在的固定备份运行通过；干净 clone 仍不能直接运行。真实 Supabase 测试未运行；离线安全闸门 `real_supabase_guard_test.py` 通过。
- 构建：`npm run build` 通过；主 JS 813.75KB、CSS 150.67KB，Vite 的 >500KB 提示是当前已知未拆包状态。
- 本地同步可靠性回归：`phase28_startup_gate.py`（13 项）覆盖离线启动门/Auth 超时/账号切换；`phase29_sync_reliability.py`（8 项）覆盖 Realtime 重建、Token 刷新、跨账号重试预算重置、GET/RPC 超时、迟到响应、快速状态切换和重试恢复。两者均不连接真实 Supabase。
- 真实 Supabase 验收：`tests/e2e/real_supabase.py`、`real_merge_fix.py`、`real_phase27a.py`、`a_account_reset.py` 等需要单独授权，且依赖本地 `.a/.c/.d-backups/` 固定备份；干净 clone 不能直接重跑。
- 已有历史验收记录（2026-12-06）：Phase 26 C1–C8、A 账号重置、A/B 只读隔离、Phase 27A reviews/checkin/timer 通过；A v655、B v82、C v50、D 未创建。以上是历史结果，重新运行前必须只读核对。
- 真实设备记录（用户已实际完成，具体日期未逐项记录）：Android 一加 Ace 5 Pro 的 PWA 主要交互、离线修改任务后恢复网络的数据保留观察、日历、每日计划、项目看板及触屏拖动、双设备基础同步和断网恢复。上述走查中发现 Bug1（不同任务修改仍可能触发冲突）、Bug2（快速连续改状态偶尔卡住）、Bug3（长时间连接后同步中断）；Bug1 接受暂缓，Bug2/Bug3 已完成代码和 Mock 修复，但修复后的真实设备复验不能直接视为通过。P0-2 的“离线重开短暂显示示例数据”也是修复前真机观察，修复后尚未真机复测。
- 修复前完成、修复后尚未真机复测：P0-2 启动闪示例、Bug2、Bug3、离线修改/恢复、双设备基础同步/断网恢复。尚未测试：iOS（本阶段非阻断）、完整物理 iPhone/Android PWA 安装/更新/安全区/手势、P0-3 修复后的双设备 Realtime、中国大陆网络、生产部署。仓库缺少完整真机报告不等于用户从未测试；用户提供的真机记录应追加，不应覆盖或反向推断。
- 尚未完成的验收：P0-2/P0-3 代码未部署；PWA 真机、双设备 Realtime、中国大陆网络、生产页面实际内容。

## 功能边界与未完成事项

已实现的核心能力：

- 项目/阶段/任务/多级子任务 CRUD、状态级联、标签、执行步骤、注意事项、完成标准、执行记录、链接型参考资料。
- 首页、项目管理、项目详情、看板、时间轴/甘特图、日历月/周/日、四象限、每日计划。
- 日历桌面拖动改期和移动端日期改期；每日计划鼠标/触摸拖动、15 分钟吸附、冲突/越界处理。
- 计时、番茄钟自动循环、跨标签互斥、专注秒数回写实际工时；常驻打卡；周复盘、历史、自动汇总、单独导出。
- 模板、全局搜索、JSON 导入/导出、备份提醒、存储体检、归档/清理/恢复。
- 本地多标签冲突、账号切换隔离、离线 ACK/草稿恢复。
- Supabase 登录（无公开注册）、RLS、CAS、冲突合并、keep-both、tombstone、Realtime UPDATE/INSERT 代码路径。
- 响应式桌面/平板/手机布局、PWA manifest/图标/预缓存/更新提示。

部分实现：

- 提醒：已覆盖到期、逾期、高优先级（含无截止日期）；未来 N 天窗口、今日/逾期/重要分组、空状态和每日任务汇总通知未实现；「即将到期」当前是所有未来到期任务，不是可配置 N 天窗口；Web Push 为 P1-1。
- 看板：桌面 HTML5 鼠标拖动切换状态；用户已在 Android 一加 Ace 5 Pro 完成项目看板及触屏拖动走查，更多机型和修复后回归待补。
- PWA：代码和预缓存已实现；用户已在 Android 一加 Ace 5 Pro 完成 PWA 主要交互、离线修改/恢复、日历/每日计划/项目看板及触屏拖动等走查，但完整物理 iPhone/Android 安装、更新、安全区、手势报告待补；iOS 不作为本阶段阻断项；Web Push 依赖此项。
- 云端同步：CAS/合并/恢复代码已实现；P0-2/P0-3 已通过本地 Mock，但修改未部署；用户已完成双设备基础同步/断网恢复的修复前观察，P0-3 修复后的真实双设备 Realtime、迟到请求、断线重连和中国网络未复验。
- 统计：已有当前完成率、累计完成、当前逾期、累计逾期历史、计划/实际耗时、项目进度、最近完成、周复盘/自动汇总/导出，以及 P1-2 的周/月趋势和周期对比。周期完成率使用方案 C（completedCount / completionDenominator）；累计逾期使用 `PlanMeta.overdueMarks`，同一 taskId 只计一次。历史逾期只能在功能启用后首次检测时记录，启用前已完成的逾期无法还原；当前逾期仍按当前 `status`/`dueDate` 计算。旧客户端不识别 `overdueMarks`，可能在新旧版本混用时丢弃该字段，需先统一升级。

P1 最新规划：

- **P1-1 Web Push**：到期/逾期/重要任务提醒；客户端设置、订阅/退订、Service Worker 推送/深链、提醒候选、Pages Functions、Web Crypto aes128gcm/VAPID 发送、订阅/状态/退订路由、SQL 迁移和 Mock 已实现并提交。Preview 已配置 VAPID、执行 migration、部署并完成桌面端订阅/通知验证。Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 `pushManager.subscribe()` 报 `AbortError: Registration failed - push service error`；权限、SW、公钥和订阅状态正常，判断为该系统/浏览器的 Push Service/FCM 注册失败，不作为 PlanFlow 代码缺陷，也不能泛化到所有 Android。Cron/Secret 尚无完整、可复核的真实定时推送验收；Preview-only 测试通知入口及路由已移除，不进入 P1-2。客户端在 `src/lib/webPush.ts`、`src/lib/pushApi.ts`、`src/components/webPushSettings.tsx`、`public/sw.js`；服务端在 `functions/`；测试为 `phase30_web_push.py`、`tests/server/push.test.mjs`（收尾后 18 项）。
- **P1-2 统计趋势与周期对比**：已确认口径：当前执行排除归档；历史趋势保留归档项目历史贡献；周期完成率使用方案 C（completedAt 在周期内的任务 + dueDate 在周期内且周期结束仍未完成的任务，按 taskId 去重，completionRate = completedCount / completionDenominator * 100）；周期工时只用有 endedAt 的计时/专注记录；不新增数据库表。累计逾期使用 `PlanMeta.overdueMarks`，首次检测时记录，同一 taskId 只计一次；启用前已完成的逾期无法还原。P1-2 从清理后的 `preview/p1-1-web-push` 创建，不包含测试通知功能。
- **P1-3 DeepSeek AI 助手**：自然语言查询 + 项目/阶段/任务/多级子任务 CRUD；写操作必须预览、确认，复用现有业务函数和同步状态机；Key 仅服务端。
- **P1-4 移动端交互与导航收尾**：日历与看板的移动端触摸拖动、单 sentinel 返回层级、输入框优先失焦、未保存表单确认。功能全部仅在移动端生效，桌面保留 HTML5 拖拽、Esc、Modal 关闭与页面路由行为。看板支持跨列改状态和同阶段排序；跨阶段同列排序受当前数据模型限制，不伪造。**P1-4.1** 进一步把日历与每日计划统一为约 280ms 长按、8px 容差激活；`touch-action: pan-y` 仅用于实际拖动区域，激活后由非 passive `touchmove` 阻止滚动。返回层级增加二级页冷启动父级历史重建（仅 PlanFlow 二级页、无外部 referrer、非刷新、index 0）和 sentinel 折叠导航；桌面 AI 隐藏三点菜单并把模型配置/新建会话排成一行，手机端登录提示增加间距。**P1-4.2** 修复 AI 服务表单隐藏 checkbox 覆盖取消按钮；每日计划双端支持拖出时间轴清除 `plannedStart/plannedEnd`（只清这两个字段，不删任务、不改状态）；**Android PWA 双击返回退出已放弃**，不再通过 History sentinel、延时或其他方式模拟原生退出；返回只处理浮层、输入焦点、编辑界面和页面历史。**P1-4.2 真机修复** 把二级页冷启动改为按真实 `PAGE_PARENTS` 递归建立完整父链（`reviews → more → stats` 等），standalone 冷启动允许带安卓启动来源，普通浏览器仍不伪造外部父页；仅当 standalone 冷启动、`history.length <= 1`、state 页面标记匹配且 index > 0 时重置残留索引；与浮层共用单 sentinel。编辑复盘优先由 Modal 返回层关闭，再回父页面；统计页写复盘为内联表单，首次返回只失焦、不退出。通过 `historyDebug` 输出根因日志。真实 Android Chrome/PWA 系统返回、软键盘与长按手感仍需真机验证。
- **账号恢复/密码重置：暂缓**：由管理员通过 Supabase 管理端处理；不开发忘记密码/邮件重置，不开放公开注册；保留为未来可选需求，不计入当前 P1。

未实现：

- Web Push 真实定时推送/Cron：尚无完整、可复核的 Cron/Secret 验收记录；Android 一加 Ace 5 Pro 的 Chrome/Edge 受系统 Push Service/FCM 限制，其他 Android/iOS 真机未验收。
- DeepSeek AI 助手（自然语言查询和项目/阶段/任务/多级子任务 CRUD；后续智能拆解/复盘建议）。
- 统计趋势/周期对比的审计级历史还原（当前数据重建，不提供事件日志级历史）。
- 任务跨阶段移动（任务编辑没有阶段切换；拖动只允许同 stage 内排序）。
- 构建拆包（主 JS 约 813.75KB，未拆分）。
- 测试可移植性（真实执行器和部分 Mock 依赖被忽略的固定备份）。
- 真实使用 1–2 周后的需求冻结清单。

明确不做：

- 任务附件上传、图片/文件上传、本地文件路径、对象存储；参考资料仅外部链接。
- 任务模板（项目模板保留）。
- 邮件/短信通知。
- 多人协作、团队权限、评论/通知中心。
- 大规模数据分析、数据仓库、复杂 BI。
- 用 Tailwind / shadcn/ui / Recharts / FullCalendar / IndexedDB 替换现有实现。
- AI 直接操作数据库、绕过现有状态机/校验/同步/事务。
- P2 Sidecar、P3 关系化。

## 已知偏差与注意点

- 需求文档第八章规划了 Tailwind、shadcn/ui、Recharts、FullCalendar、IndexedDB 与规范化表结构，**均未落地**；不要把这些当成既有约定。
- 需求文档写“用户可以注册和登录”；当前产品**有意不提供公开注册**，只允许管理员预建账号登录。密码重置/账号恢复**暂缓**，由管理员通过 Supabase 管理端处理，未来可选。
- 需求文档中的附件/本地文件路径；当前仅支持外部链接型参考资料。
- 需求文档提到项目封面；当前只有主题颜色，没有图片上传/对象存储。
- 首页问候语日期已改为按 `today` 动态生成；不要再写死日期。
- 不要用“阶段 1 修复完成”代替完整需求验收；P1-1 Web Push 的 Android 真机/Cron 定时推送、P1-2 的审计级历史还原、P1-3 AI、真机/PWA、双设备 Realtime、中国网络仍未完成；账号恢复暂缓。
- 真机记录：用户已在 Android 一加 Ace 5 Pro 完成 PWA 主要交互、离线修改/恢复、日历、每日计划、项目看板及触屏拖动、双设备基础同步/断网恢复；但这些属于修复前基线，P0-2/P0-3 修复后尚未真机复验。完整物理 iPhone/Android 与 iOS Safari 报告未形成；不要因仓库缺少记录判定用户从未测试，用户提供的真机记录应追加保留。
- App.tsx 仍然很大且 JSX 紧凑；新增页面/组件应优先放到 `src/components/`，新增纯逻辑放到 `src/lib/`。
- 部分 E2E 使用固定日期；系统日期变化时需先设置计划日期，不要放宽业务断言。
- `.env`、`.a/.c/.d-backups/`、截图、`.claude/`、`.wrangler/`、workspace-status、P2 SQL、`wrangler.push-cron.preview.toml` 不要提交。
- Cloudflare Pages 连接 `main` 时，push 会自动触发生产部署；push 前必须确认部署策略。

## 部署

Cloudflare Pages：Framework preset 选 Vite，Build command `npm run build`，输出目录 `dist`，环境变量填 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_PUBLISHABLE_KEY`（旧项目也可用 `VITE_SUPABASE_ANON_KEY`，不要混填不同值）。不配置环境变量也可部署，但数据只存在当前浏览器。

- `public/_redirects` 内容为 `/* /index.html 200`，用于 SPA 刷新。
- `public/manifest.webmanifest`、`public/sw.js`、`public/icon.svg`、`public/icon-192.png`、`public/icon-512.png`、`public/apple-touch-icon.png` 随构建复制到 `dist/`。
- 生产必须使用 HTTPS；Service Worker 仅生产构建注册。
- 当前已知生产地址 `https://planflow-c6a.pages.dev`；Cloudflare Pages 对 `99e69ca` 的检查记录为成功，但生产页面内容和真机验收仍需人工核对。
- 部署后按 `docs/cloudflare-deployment.md` 第 5 节逐项验收；不要仅凭构建成功或 check-run 成功认定线上可用。
