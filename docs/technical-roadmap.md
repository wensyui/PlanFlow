# PlanFlow 技术路线与后续实施计划

- 日期：2026-12-08
- 状态：**P0-1/P0-2/P0-3 已完成本轮代码/本地 Mock 核查，但完整产品需求仍未完成**。P0-2 离线启动门、P0-3 同步可靠性已通过本地 Mock 测试并完成本地提交，尚未 push/部署，生产内容与真实环境未验收；PWA 真机、双设备 Realtime、中国网络仍待真实证据。P1-1 Web Push 客户端、Pages Functions、Web Crypto 发送、订阅/状态/退订、SQL 迁移和 Mock 已实现并提交到 `preview/p1-1-web-push`；Preview 已配置 VAPID、执行 migration、部署并完成桌面端订阅/通知验证。Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败，不泛化到所有 Android；Cron/Secret 尚无完整、可复核的真实定时推送验收。P1-2 统计趋势、方案 C、当前/累计逾期和逾期 marks 已在 `p1-2-stats` 本地实现，未提交/部署。P1 最新顺序为 **Web Push → 统计趋势与周期对比 → DeepSeek AI 助手**；账号恢复/密码重置暂缓，由管理员通过 Supabase 管理端处理。P2 Sidecar 与 P3 关系化继续暂停。
- 产品定位：**个人单用户使用**，不以多人协作或大规模数据分析为目标
- 当前架构：**保留 JSONB + Supabase**，不删除已有功能、数据结构或历史数据
- AI 服务端：**Cloudflare Pages Functions 同域无服务器函数**；DeepSeek API Key 仅存 Cloudflare Secret
- 当前部署：已知生产地址 `https://planflow-c6a.pages.dev`。截至 2026-12-08，当前分支为 `p1-2-stats`，HEAD 为 P1-1 收尾提交 `81db6fb`；P1-2 统计/逾期历史改动仍是未提交工作区修改。远程 `origin/preview/p1-1-web-push` 为 `81db6fb`。本地 `main` 为 `e3594e1`，`origin/main` 仍为 `99e69ca`。P1-1 只在 Preview 验证，Production 未部署、未验收。
- 当前测试基线（2026-12-08）：`node tests/unit.test.mjs` 96 项通过；`phase28_startup_gate.py` 13 项、`phase29_sync_reliability.py` 8 项、`phase30_web_push.py` 4 项、服务端 `tests/server/push.test.mjs` 18 项通过；`phase26_c8_restore_mock.py`、`phase27a_realflow_mock.py` 使用本地固定备份运行通过；本地构建主 JS 813.75KB、CSS 150.67KB（未拆包）。P0 相关既有浏览器/Mock 回归已实跑；`phase14_desktop_restore.py` 的 reviews 1280px 断言在 HEAD 基线同样失败，属既有布局断言。真实 Supabase 测试按 `tests/README.md` 单独授权，不能视为已自动通过。
- 真机/验收记录说明：仓库内已有 Chromium 移动上下文、PWA 本地预览和部分移动端走查记录；用户已在 Android 一加 Ace 5 Pro 完成修复前走查，详见 5.3.1。`docs/mobile-ui-audit.md` 明确注明物理 iPhone/Android 安全区、系统手势和 iOS Safari 未完成。**仓库缺少完整真机报告不等于用户从未测试**；用户提供的真机记录应追加，不得覆盖或反向推断。
- 关联文档：
  - [`docs/p2-sidecar-design.md`](p2-sidecar-design.md)（已标记 PAUSED）
  - [`docs/p2-sidecar-b-precheck.md`](p2-sidecar-b-precheck.md)（已标记 PAUSED）
  - [`docs/p2-sidecar-b0-runbook.md`](p2-sidecar-b0-runbook.md)（已标记 PAUSED）
  - [`docs/cloudflare-deployment.md`](cloudflare-deployment.md)
  - [`docs/pwa-web-push-plan.md`](pwa-web-push-plan.md)（P1-1，客户端/服务端/SQL/Mock 已实现并提交；Preview 桌面端验证；Android 该设备受系统 Push 限制）

---

## 1. 路线决策

| 项目 | 决策 |
|---|---|
| 产品定位 | 个人单用户；不做多人协作、大规模分析、团队权限体系 |
| P2 Sidecar | **全部暂停**：B0、正式 B 轮、SQL 执行、staging、触发器、回填、读取切换 |
| P3 项目树关系化 | **暂停**：不拆 projects/stages/tasks 关系表 |
| 云端存储 | 继续使用 `user_projects.projects` 单个 JSONB 文档 |
| 数据安全 | 保留 CAS、RLS、离线草稿、冲突合并、tombstone、备份/恢复、归档 |
| 技术升级原则 | 不为架构升级而升级；先完成产品需求和真实使用验收 |
| 现有数据 | 不删除、不迁移、不重写历史数据 |
| P2/P3 文档 | 保留为历史设计稿，标记 PAUSED；不得据此执行 SQL |

### 1.1 非目标

- 不做多人同时编辑同一账号的协作功能；
- 不做大规模数据分析、复杂报表或数据仓库；
- 不引入需要单独运维的独立后端、消息队列、搜索集群；AI 使用 Cloudflare Pages Functions 同域无服务器函数，不新增独立后端服务；
- 不为了使用 Tailwind、Recharts、FullCalendar、IndexedDB 等“规划中的技术栈”而重写现有可用功能；
- 不以 P2/P3 为前提开发新功能；
- 不以 AI 为由绕过现有业务逻辑、状态机、校验、同步或事务机制。

### 1.2 必须保留的能力

- `save_user_projects` 的 CAS 版本控制；
- Supabase RLS 与 anon/public key 边界；
- 本地草稿、离线恢复、冲突合并、副本恢复；
- tombstone 防复活、归档项目、历史记录清理与工时/打卡汇总；
- JSON 导入/导出与数据管理页；
- Realtime 跨设备更新；
- PWA 静态缓存和手机端布局；
- AI 写操作必须经过结构化解析、变更预览和用户确认，再复用现有业务函数；禁止直接操作数据库或绕过 CAS/草稿/事务。

---

## 2. 当前架构（As-Is）

```text
React 18 + TypeScript + Vite
  ├─ App.tsx 编排 + src/components/* + src/lib/*
  ├─ 单页状态切换（useState + URL hash，无 router）
  ├─ 手写全局 CSS（src/styles.css）
  ├─ localStorage 草稿/ACK/备份
  └─ Supabase
       ├─ Auth
       ├─ PostgreSQL: user_projects(user_id, projects jsonb, version, updated_at)
       ├─ Realtime: user_projects UPDATE/INSERT
       └─ RPC: save_user_projects(p_projects, p_base_version)
```

数据模型：

```text
Project
  └─ Stage[]
       └─ Task[]
            └─ Subtask[]（递归）

`__planflow_meta__` 系统项目承载：
  PlanMeta
    ├─ reviews
    ├─ timeEntries
    ├─ focusSessions
    ├─ checkinTasks / checkinRecords
    ├─ activeTimer / activePomodoro
    ├─ pomodoroSettings
    ├─ tombstones
    ├─ hourlySummaries
    └─ checkinSummaries
```

当前数据安全链路：

```text
React state
  → 本地草稿（约 500ms debounce）
  → save_user_projects(p_projects, base_version)
  → CAS 成功：更新 JSONB/version
  → 失败：返回当前远端，客户端合并/冲突处理
  → Realtime UPDATE：decideRemoteUpdate → ignore / ack / apply / conflict
       └─ conflict/merge：mergeProjectDocuments、keep-both、tombstone
  → Realtime INSERT：resumeSync/GET 补拉，不直接采用 payload
```

这套架构对个人单用户是足够的；在出现可测量瓶颈前不做 Sidecar 或关系化。

### 2.1 目标架构（P1-3 AI，规划中）

```text
React SPA（Cloudflare Pages 同域）
  ├─ 现有业务：updateProjects / CAS / 草稿 / Realtime（保持不变）
  └─ AI 助手
       ├─ POST /api/ai
       │    └─ Cloudflare Pages Functions（functions/api/ai.ts）
       │         ├─ 校验 Supabase JWT
       │         ├─ 读取 Cloudflare Secret 中的 DEEPSEEK_API_KEY
       │         ├─ 调用 DeepSeek（Key 不下发前端）
       │         └─ 返回结构化 operations / answer（不直接写数据库）
       └─ 客户端
            ├─ 结构化校验 + 变更预览
            ├─ 用户确认
            └─ 调用现有业务函数/待提取命令层 → updateProjects / commitProjectsTransaction
```

约束：

- DeepSeek API Key 只存在 Cloudflare Secret，不进入前端代码、构建产物或客户端配置。
- AI 服务端只做鉴权、限流、模型调用和协议校验，不直接写 Supabase。
- AI 写操作必须经过“结构化解析 → 变更预览 → 用户确认”，再调用 PlanFlow 现有业务逻辑。
- 禁止 AI 直接操作数据库或绕过现有状态机、校验、同步、事务机制。

---

## 3. P2 / P3 暂缓与重启条件

### 3.1 P2 Sidecar：全部暂停

暂停范围：

- 不执行 `supabase/p2_sidecar_draft.sql`；
- 不创建 `pf_*` 表、触发器、函数；
- 不进入 B0、staging、正式 B 轮；
- 不做回填、读取切换、Sidecar Realtime；
- 不修改 `read_source`/`sync_enabled`；
- 不把 P2 设计作为任何新功能的前置依赖。

保留内容：

- 设计文档、SQL 草案、B 轮审查和 B0 runbook 均保留；
- 文档顶部已标记 **PAUSED**；
- SQL 草案已标记 **PAUSED / Do not execute**；
- 不删除、不重写。

### 3.2 P2 重新启动条件

只有同时满足以下条件才重新评估 P2：

1. **实际出现明确瓶颈**，不是“以后可能”：
   - JSONB 体积持续接近或超过现有 256 KB / 512 KB / 900 KB 阈值，或接近 Realtime 约 1 MB 限制；
   - 同步耗时、序列化/解析耗时、页面加载或保存出现用户可感知的退化；
   - 历史记录查询/清理/统计在服务端或客户端出现明确慢查询/内存问题；
   - 备份文件或移动端处理出现实际失败。
2. **有数据证明**：
   - 记录体积、p50/p95 同步耗时、失败率、内存/超时日志；
   - 证明问题与 JSONB 单文档结构相关，而不是网络、Supabase 免费额度、浏览器或代码 bug；
   - 有 Sidecar 方案的可复现基准，证明它能解决该瓶颈。
3. **有明确收益与成本**：
   - 预期收益大于迁移、双写、回填、回滚和长期维护成本；
   - 不破坏现有 CAS/RLS/离线/恢复能力；
   - 有完整迁移、回滚和真实环境验收计划。
4. **明确授权**：
   - 单独批准 SQL、staging、回填和读取切换；
   - 不能因为 P2 文档存在就默认执行。

### 3.3 P3 项目树关系化：暂停

暂停范围：

- 不创建 `projects/stages/tasks/subtasks` 关系表；
- 不做 JSONB → 关系表迁移；
- 不为“以后查询方便”提前拆表；
- 不改变现有嵌套数据模型。

### 3.4 P3 重新启动条件

只有同时满足以下条件才重新评估：

1. 项目/阶段/任务数量或跨项目查询需求已经使 JSONB 架构产生**可测量**的性能或维护问题；
2. 有真实数据：
   - 项目树解析、深拷贝、搜索、筛选、统计的 p95 明显超出门槛；
   - 单文档体积/更新冲突/维护成本已经成为主要问题；
   - 关系化能带来可验证的查询/维护收益。
3. 有迁移/回滚/双写/数据一致性方案；
4. 有明确授权。

---

## 4. 代码依赖审计：P2/P3 是否有未完成逻辑

### 4.1 审计结论

**当前 `src/`、`tests/`、`supabase/schema.sql`、`supabase/migrations/` 中没有发现依赖 P2 Sidecar 或 P3 关系表的业务代码。**

证据：

- `src/` 中没有 `pf_*`、`Sidecar`、`pf_time_entries`、`pf_sidecar_state` 等引用；
- `tests/` 中没有 Sidecar RPC、回填、读取切换测试；
- `supabase/schema.sql` 和 `20261202_phase2_sync.sql` 只包含 `user_projects`、CAS、RLS、Realtime；
- `package.json` 没有引入关系化/图表/PWA 推送相关依赖；
- P2/P3 仅存在于 `docs/` 和 `supabase/p2_sidecar_draft.sql` 设计稿中；
- P2 SQL 不在 `supabase/migrations/`，不会被常规迁移自动执行。

### 4.2 这意味着什么

- 暂停 P2/P3 **不会切断任何现有功能**；
- 没有“等待 Sidecar 表/关系表才能完成”的未完成业务分支；
- 现有 JSONB、CAS、RLS、离线草稿、冲突合并、恢复逻辑是独立完整的；
- 不需要删除任何 P2/P3 文件；保留并标记暂停即可；
- 未来若要重启，必须重新评审，而不是直接接线。

### 4.3 仍需注意的“休眠资产”

| 资产 | 状态 | 处理 |
|---|---|---|
| `docs/p2-sidecar-design.md` | PAUSED | 只读参考；不得执行其中 SQL |
| `docs/p2-sidecar-b-precheck.md` | PAUSED | 只读参考；不代表已验证 |
| `docs/p2-sidecar-b0-runbook.md` | PAUSED | 不得据此连接 staging |
| `supabase/p2_sidecar_draft.sql` | PAUSED / Do not execute | 不在 migrations；不得执行 |
| `docs/pwa-web-push-plan.md` | P1-1，客户端/服务端/SQL/Mock 已实现并提交；Preview 桌面端验证；Android 该设备受系统 Push 限制 | 与 P2 无关；不据此执行 SQL/部署 |

---

## 5. 尚未实现的产品需求与未完成事项

> 以下只报告，不在本轮实现。分类为“完整需求域”“明确未实现”“部分实现”“已确认/不做”，避免把所有规划都当成必须做的技术债，也避免把阶段 1 的 Bug 修复等同于完整产品需求完成。

### 5.0 完整产品需求域与当前状态

| 需求域 | 当前状态 | 说明 |
|---|---|---|
| 首页/今日 | 已实现 | 项目总览、统计、今日关注、即将到期、站内提醒 |
| 项目管理 | 已实现 | 新建、编辑、复制、删除、归档、筛选、排序、置顶、示例项目；项目封面使用主题色（未做图片上传） |
| 阶段管理 | 已实现 | 增删改、拖动排序、完成标记、按任务数量计算进度 |
| 任务管理 | 部分实现 | 状态、优先级、重要/紧急、日期、标签、排序、多级子任务；**跨阶段移动未实现** |
| 任务工作台 | 已实现 | 执行步骤、注意事项、完成标准、执行记录、参考资料（仅外部链接）、计时、专注 |
| 时间管理 | 部分实现 | 日历月/周/日、桌面拖动改期、移动端改期、每日计划、甘特图已实现；提醒窗口/分组未实现 |
| 任务视图 | 部分实现 | 列表、看板、时间轴、日历、四象限已实现；用户已在 Android 一加 Ace 5 Pro 完成项目看板及触屏拖动走查，更多机型和修复后回归待补 |
| 复盘与统计 | 部分实现 | 周复盘、历史、编辑/删除、自动汇总、单独导出、完成率/工时统计、周/月趋势与周期对比已实现；累计逾期使用首次检测历史记录 |
| 打卡与计时 | 已实现 | 常驻打卡、计时记录、番茄钟、专注工时回写 |
| 模板 | 已实现 | 内置模板、我的模板、预览/编辑副本/应用/删除；任务模板明确不做 |
| 搜索与数据管理 | 已实现 | 全局搜索、JSON 导入/导出、备份提醒、存储体检、归档/清理/恢复 |
| 账号与云同步 | 部分实现 | 管理员预建账号登录、Supabase RLS、JSONB 同步、CAS、草稿/ACK、离线恢复、冲突合并、Realtime 代码已实现；**密码重置/账号恢复暂缓，由管理员在 Supabase 管理端处理；双设备真实网络验收未完成** |
| PWA | 部分实现 | manifest、PNG 图标、Service Worker 预缓存、更新提示已实现；仓库记录未形成完整真机验收报告，已有部分移动端/模拟记录保留 |
| Web Push | 部分实现（P1-1） | 客户端、Pages Functions、Web Crypto 发送、订阅/状态/退订、SQL 迁移和 Mock 已实现并提交；Preview 已完成桌面端订阅/通知验证；Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败；Cron/Secret 尚无完整、可复核验收 |
| 统计趋势/周期对比 | 已实现（P1-2） | 周/月趋势、相邻周期对比、方案 C 完成率、当前/累计逾期、周期工时已实现；历史为当前数据重建，首次逾期检测前无法还原 |
| DeepSeek AI 助手 | 未实现（P1-3） | Cloudflare Pages Functions、Key Secret、结构化协议、命令层、预览确认、隐私/限额均未实现 |
| 明确不做 | 已冻结 | 附件上传/对象存储、任务模板、邮件/短信、多人协作、P2 Sidecar、P3 关系化 |

### 5.1 明确未实现

| 项目 | 现状 | 影响 | 建议优先级 |
|---|---|---|---|
| 浏览器系统级推送（Web Push） | 客户端、Pages Functions、Web Crypto 发送、订阅/状态/退订、SQL 迁移和 Mock 已实现并提交；Preview 桌面端验证通过；Android 该设备受系统 Push Service/FCM 限制；Cron 未完整验收 | 桌面 Preview 可用；Android 一加 Ace 5 Pro 的 Chrome/Edge 不可用；关闭页面后的真实定时推送尚未完成完整验收 | **P1-1**；Android 限制按具体设备记录，Cron/真实定时推送待复核 |
| 统计趋势与周期对比 | 已实现本地代码；当前执行/历史趋势、方案 C、累计逾期 marks、周期工时和图表已实现 | 历史为当前数据重建；首次检测前已完成的逾期无法还原 | **P1-2**；待收尾与真实环境验收 |
| 任务附件上传/对象存储 | 已明确不做；参考资料仅保留外部链接，支持添加/编辑/删除 | 不是缺口 | 不做 |
| 邮件/短信通知 | 未实现 | 不适合纯前端免费架构 | 不做 |
| AI 助手（自然语言查询 + 项目/阶段/任务/多级子任务 CRUD） | 未实现；方案已确认 | 无法用自然语言查询和修改计划 | **P1-3** |
| AI 智能计划/任务拆解/复盘建议 | 未实现；属 AI 后续增强 | 不阻塞 P1-3 第一阶段 | 后续，不排期 |

### 5.2 部分实现

| 项目 | 已有 | 缺口 |
|---|---|---|
| 提醒 | 站内铃铛、到期/逾期/高优先级提醒；高优先级无截止日期已纳入；今日/即将到期不再 5 条截断 | 离开页面后无系统通知；未来 N 天窗口不可配置；「即将到期」当前是所有未来到期任务，不是 N 天窗口；今日/逾期/重要分组、空状态和每日任务汇总通知未实现；Web Push 为 P1-1 |
| 参考资料 | 标题 + 安全链接，http/https/mailto 校验；支持添加、编辑、删除 | 仅外部链接型；不做文件上传、本地路径、图片预览（已冻结，不是缺口） |
| PWA | manifest、192/512 PNG、apple-touch-icon、Service Worker 预缓存、更新提示；首次在线后离线打开已实现 | 用户已在 Android 一加 Ace 5 Pro 完成主要 PWA 交互、离线修改、日历、每日计划、项目看板及触屏拖动；修复后未真机复测，完整 iOS/Android 安装、更新、安全区/手势报告仍待补充；Web Push 依赖此项 |
| 数据统计 | 完成率、累计完成、当前/累计逾期、计划/实际耗时、项目进度、最近完成、周复盘、自动汇总、导出、周/月趋势与周期对比 | 历史为当前数据重建；累计逾期只能从首次检测后记录；审计级历史与手工实际耗时周期分摊未实现 |
| 复盘 | 周复盘、历史、编辑、删除、项目关联、自动汇总、单独导出 | 复盘文本可保留；缺少可比较的周期数值趋势；P1-2 不重复开发已有复盘功能 |

### 5.3 已实现但需要真实环境验收

| P0 项 | 代码/本地 Mock | 部署状态 | 真实环境 |
|---|---|---|---|
| P0-1 文档同步 | `CLAUDE.md`/路线图/部署文档已更新；本轮补 P0 收口记录 | 未涉及部署 | 需持续维护 |
| P0-2 离线启动门 | `phase28_startup_gate.py` 13 项通过（包含直接 A→B、Auth 5s 超时、云端加载超时） | 本地已提交，未 push/未部署 | 用户已在 Android 一加 Ace 5 Pro 观察离线重开/离线修改；修复后的启动门尚未真机复测；完整 PWA 报告待补 |
| P0-3 同步可靠性 | `phase29_sync_reliability.py` 8 项通过（Realtime 重建、Token 刷新、跨账号重试预算重置、GET/RPC 超时、迟到响应、快速状态、重试恢复） | 本地已提交，未 push/未部署 | 用户已完成双设备基础同步/断网恢复的修复前观察；P0-3 修复后的双设备 Realtime、迟到请求、长连接和中国网络未复验 |
| P0 真实验收 | — | 生产仍为 `99e69ca` 记录，实际内容未核验 | PWA/双设备/中国网络/生产页面待补；Android 已完成的走查见 5.3.1 |

#### 5.3.1 用户已完成的真实设备操作

> 以下是用户已实际完成的场景；用户未提供逐项测试日期，本节按 2026-12-07 的记录整理，不把整理日期当作测试日期。

| 场景 | 记录 |
|---|---|
| Android 一加 Ace 5 Pro PWA 主要交互 | 用户已完成；属于 P0-2/P0-3 修复前基线 |
| 离线修改任务，恢复网络后观察数据保留 | 用户已完成；修复后尚未真机复测 |
| 日历、每日计划、项目看板及触屏拖动 | 用户已完成；修复后尚未真机复测 |
| 双设备基础同步、断网恢复 | 用户已完成；修复后的 P0-3 生命周期尚未真机复测 |
| 走查中发现的问题 | Bug1 不同任务修改仍可能触发冲突（暂缓）；Bug2 快速连续改状态偶尔卡住；Bug3 长时间连接后同步中断 |
| Bug2/Bug3 修复状态 | 代码修复 + Phase 29 Mock 通过；不能直接视为真实设备复验通过 |
| Bug1 状态 | 已接受暂缓，不在本轮 P0 修复范围 |
| 修复后待真机复测 | P0-2 启动闪示例、Bug2、Bug3、离线修改/恢复、双设备基础同步/断网恢复 |
| 尚未测试 | iOS（本阶段非阻断）、完整物理 iPhone/Android PWA 安装/更新/安全区/手势、P0-3 修复后的双设备 Realtime、中国大陆网络、生产部署 |

#### 5.3.2 其他验收与本地回归

- 管理员预建账号登录、RLS、JSONB/CAS、离线草稿、冲突合并、tombstone、备份恢复：Phase 26 C1–C8、A 账号重置、A/B 只读隔离、Phase 27A reviews/checkin/timer 已通过真实 Supabase 验收（历史记录；重跑前必须只读核对 A/B/C/D 基线和备份）。
- JSON 导入/导出、复刻示例数据/模板。
- 手机端 320–430px 布局、底部导航、二级页返回、浏览器历史与刷新恢复、自动循环番茄钟。
- PWA 图标、预缓存、更新提示已实现；用户已在 Android 一加 Ace 5 Pro 完成主要 PWA 交互、离线修改/恢复、日历/每日计划/项目看板及触屏拖动；完整物理 iPhone/Android 安装、首次离线、更新、安全区/手势报告仍待补充，iOS 不作为本阶段阻断项。
- P0-2/P0-3 代码与测试已本地提交但未 push；Cloudflare Pages 对 `99e69ca` 的检查记录成功，但生产页面实际内容、P0-3 修复后的双设备 Realtime、中国网络仍未验收。
- 2026-12-07 本地回归：unit 78、Phase 28 13、Phase 29 8、Phase 30 4 通过；除 Phase 14 既有布局断言外，phase1、phase2–13、phase15–26（含 Phase 26 C8 恢复）、phase27 的 Mock（含 Phase 27A realflow）、phase28/29 和 `ui_smoke.py` 通过；Phase 8 已改为兼容“已同步 · 实时中断”后缀；Phase 14 reviews 1280px 断言在 HEAD 基线同样失败，属既有问题。
- 2026-12-06 记录的测试基线为 A v655、B v82、C v50、D 未创建；这些是历史结果，不得直接假定仍成立。

### 5.4 明确不在当前产品范围

- 多人协作、团队权限、评论/通知中心；
- 大规模数据分析、数据仓库、复杂 BI；
- 独立后端服务、消息队列、搜索集群（AI 使用同域 Pages Functions，不属于独立后端）；
- 以 Tailwind/Recharts/FullCalendar/IndexedDB 替换现有可用实现；
- P2 Sidecar、P3 关系化；
- 任务附件上传、图片/文件上传、本地文件路径、对象存储；
- AI 直接操作数据库，或绕过现有状态机、校验、同步、事务机制。

### 5.5 P1 最新规划（2026-12-08）

> P1-1 客户端、Pages Functions、Web Crypto 发送、订阅/状态/退订、SQL 迁移和 Mock 已实现并提交；Preview 已完成桌面端订阅/通知验证；Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败，不泛化到所有 Android；Cron/Secret 尚无完整、可复核的真实定时推送验收。P1 顺序按产品优先级排列；统计趋势不依赖 PWA，AI 为独立轨道。

| 顺序 | 需求 | 依赖 | 当前状态 |
|---|---|---|---|
| P1-1 | Web Push：到期/逾期/重要任务提醒 | PWA 真机安装/离线验收、VAPID、Supabase、Edge Function/Cron；SQL 已执行 | 客户端、Pages Functions、订阅/状态/退订、SQL 迁移和 Mock 已实现并提交；Preview 桌面端验证通过；Android 该设备受系统 Push Service/FCM 限制；Cron 未完整验收 |
| P1-2 | 统计趋势与周期对比 | 现有 Task/TimeEntry/FocusSession/Review 数据；不依赖 PWA | 本地代码已实现周/月趋势、方案 C、当前/累计逾期和工时图表；`overdueMarks` 首次检测历史；未提交/部署 |
| P1-3 | DeepSeek AI 助手 | 命令层、结构化协议、预览确认；Cloudflare Pages Functions；Key 仅服务端 | 未实现 |
| 暂缓 | 账号恢复/密码重置 | 管理员通过 Supabase 管理端处理；不开放公开注册 | 暂缓，不计入当前 P1 |

#### P1-1 Web Push

- 任务到期、逾期、重要任务提醒。
- 用户授权、订阅/退订、多设备、通知点击深链、去重、失效订阅清理。
- 依赖 PWA 安装/离线验收、VAPID、Supabase、Edge Function/Cron。
- 必须保留站内提醒作为降级；Realtime 不是唯一提醒/一致性保障。
- 客户端设置、订阅/退订、SW 推送/点击、深链、提醒候选、Pages Functions、Web Crypto 发送、订阅/状态/退订、SQL 迁移和 Mock 已实现并提交；Preview 已配置 VAPID、执行 migration、部署并完成桌面端订阅/通知验证。
- Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 `pushManager.subscribe()` 报 `AbortError: Registration failed - push service error`；权限、SW、公钥和订阅状态正常，判断为该设备/浏览器系统的 Push Service/FCM 注册失败，不作为 PlanFlow 代码缺陷，也不能泛化到所有 Android。
- Cron/Secret 尚无完整、可复核的真实定时推送验收；Preview-only 测试通知入口及路由已移除，不进入 P1-2。

**验收：** 桌面 Preview 已在用户授权后订阅并收到通知；Android 一加 Ace 5 Pro 的 Chrome/Edge 因原生 Push Service/FCM 注册失败未通过，不能宣称 Android 已支持；iOS 16.4+ 已安装 PWA 未验收；点击通知进入对应任务；同任务不重复；关闭开关不再发送；410/失效订阅清理；权限拒绝时站内提醒仍可用；中国网络、Cron 定时推送单独记录。

**P1-2 基线：** 从清理后的 `preview/p1-1-web-push` 创建；保留正式 Push 订阅、退订、状态查询、Cron dispatch 代码和核心测试；不包含 Preview-only 测试通知 UI、`/api/push/test`、专用环境变量、专用 Store 方法和测试路由用例。

#### P1-2 统计趋势与周期对比

> 实现状态（2026-12-08）：本地代码已实现统计周期、方案 C 周期完成率、当前/累计逾期、周期工时、周/月趋势、相邻周期对比、图表与顶部累计指标。`overdueMarks` 记录首次检测到的逾期任务；未执行 SQL/DDL，未 commit/push/deploy。

**已存在、不要重复开发：**

- `src/components/pages.tsx` 的 `StatsPage` 已有：当前完成率、累计完成、当前逾期、累计逾期、计划/实际耗时、项目进度、最近完成任务。
- `src/lib/reviews.ts` 的 `weeklyReviewSummary()` 已有：本周完成、未完成/逾期、下周计划文本汇总。
- `src/lib/plan.ts` 已有 `doneCount()`、`progress()`、`stageProgress()`。
- `PlanMeta` 已有 `timeEntries`、`focusSessions`、`reviews`，以及本轮新增的 `overdueMarks`。

**现有实现的边界（P1-2 要修正/复用，不重写）：**

- `StatsPage` 的“本周完成”已改为周期完成数/累计完成；P1-2 使用 `[weekStart, nextWeekStart)` 并保留累计完成。
- `StatsPage` 当前通过 `liveProjects` 接收数据，归档项目默认不参与；趋势若改变范围必须明确说明。
- 当前“计划/实际耗时”是全体当前任务汇总，不是周期工时；不能直接当作趋势。
- 当前逾期是 `status !== 'done' && dueDate < today` 的当前值；没有历史状态快照。
- `weeklyReviewSummary()` 的周起止/下周窗口可复用其日期逻辑；其输出是文本摘要，不是趋势数值。
- `hourlySummaries` / `checkinSummaries` 是计时/打卡清理与月度汇总记录，不是任务完成/状态历史；不能当作完成趋势或逾期趋势的数据源。

**P1-2 新增范围：**

- 周/月周期选择与趋势：完成数量、完成率、逾期数量、计划工时、计时/专注工时。
- 相邻周期对比（周对周、月对月），显示变化量/变化率；当前周期标记“进行中”。
- 统计口径、空数据、历史数据限制和跨周期规则必须写在 UI/文档中。

**统计口径（已确认，2026-12-07）：**

- **当前执行统计**：排除归档项目，保持 `StatsPage`/`liveProjects` 的当前范围；用于“现在还有多少任务/当前完成率/当前逾期”。
- **历史趋势**：保留归档项目的历史贡献，不因归档动作改写历史；统计非系统、非模板项目（含当前已归档项目）。当前范围与历史趋势必须使用不同数据集，不能把二者混成一个数字。
- 周：周一 00:00 开始，按本地时区；月：自然月 1 日 00:00 开始；区间采用 `[start, end)`，下一周期起点为 `end`；周期结束上界使用 `periodEndExclusive`。
- 完成数量：`Task.completedAt` 落在周期 `[start, periodEndExclusive)` 内的当前任务数量。
- 周期完成率（方案 C）：`completionRate = completedCount / completionDenominator * 100`；分母按 taskId 去重，包含周期内完成任务 + 周期内到期且截至周期结束仍未完成的任务；分母为 0 时返回 null，完成率限制 0–100%。
- 当前完成率：保留现有“当前已完成 / 当前全部任务”，与周期完成率分开显示。
- 当前逾期：`status !== 'done' && dueDate < today` 的当前任务数量。
- 累计逾期：`PlanMeta.overdueMarks` 中唯一 taskId 的数量；首次检测到任务逾期时写入，完成后、重开后、修改 dueDate、删除任务/项目均不清除；同一 taskId 只计一次。首次启用时补录当时仍逾期的任务，不伪造更早历史；启用前已完成或已删除的逾期无法还原。
- 计划工时：按 `estimatedHours` 汇总，按周期内 `dueDate` 归属；任务日期变更会影响历史归属。
- 周期工时：只使用有 `endedAt` 的 `timeEntries` 和 `focusSessions`，按 `endedAt` 落在周期内统计；不把 `Task.actualHours` 或 `manualActualHours` 分摊到历史周期。
- 手工实际耗时：只显示“当前累计”；没有时间戳，不能进入周期趋势或周期对比。
- 周期对比：只比较相邻、等长周期；周期长度不同不做百分比比较；分母为 0 时显示“无数据”而不是 0% 或无穷大。
- 空数据：显示 0/—/空状态，不伪造趋势；无历史数据时不显示虚假基线。
- 数据缺失与删除：除 `overdueMarks` 外，没有任务状态快照/事件日志；任务重开时 `completedAt` 会被删除；删除项目/任务、修改 dueDate/estimatedHours、导入/清理/迁移会改变历史可重建性；存储副本恢复会合并当前与副本的 marks，不清除历史。归档项目保留在历史趋势和逾期检测范围，删除项目无法恢复。**趋势是“当前数据重建”，不是审计级历史。**
- 旧客户端风险：旧版本不认识 `overdueMarks`，在新旧版本混用时重新保存/合并可能丢弃该字段；升级期间需统一客户端版本。
- 不新增数据库表；`overdueMarks` 是 PlanMeta 的可选 JSONB 字段，不需要 SQL/DDL 迁移。

**实现约束：**

1. 当前执行统计与历史趋势共用同一份项目文档，但使用不同筛选；归档操作只影响当前执行统计，不改变历史趋势中的归档项目贡献。
2. 当前逾期与累计逾期分开：当前逾期按实时状态，累计逾期按 `overdueMarks`；累计逾期不等于历史曾逾期任务的审计级完整集合。
3. 周期工时只读 `endedAt`；手工耗时只做当前累计。
4. 周期完成率使用方案 C 的 `completedCount / completionDenominator`；完成数量单独按 `completedAt`。

**验收：**

- 周/月切换、相邻周期对比、当前周期进行中标记正确；
- 周一/月首/跨年/闰年/本地时区边界正确；
- 空数据不出现 NaN/0% 假趋势；
- 重开任务、删除任务、归档项目、修改 dueDate 的限制有说明；
- 不新增数据库结构，复用现有 Task/TimeEntry/FocusSession/Review；
- 与现有 `StatsPage` 和 `weeklyReviewSummary()` 不重复、不冲突。

#### P1-3 DeepSeek AI 助手

- 自然语言查询：项目、阶段、任务、多级子任务；回答带 ID 引用。
- 项目/阶段/任务/多级子任务 CRUD；写操作必须预览、确认。
- 复用现有业务函数、`updateProjects`、CAS、草稿、同步状态机；禁止直接写数据库。
- Cloudflare Pages Functions 同域 API；DeepSeek Key 仅 Cloudflare Secret。
- 隐私授权、上下文最小化、限流、Token 上限、成本/延迟、提示注入防护。

**验收：** 查询可用且有引用；每个写操作有 before→after 预览；确认前数据变化则拒绝；执行后走现有同步/草稿/CAS；未登录 401、限流 429、超限拒绝；Key 不出现在 bundle/响应；提示注入不越权；用户可关闭 AI/隐私授权。

### 5.6 P2/P3 规划

**P2（本轮不启动）：**

- 提醒未来 N 天窗口、今日/逾期/重要分组、空状态、每日任务汇总通知（Web Push 之外的站内增强）。
- 项目看板及触屏拖动的更多机型和回归验证。
- 任务跨阶段移动。
- 构建拆包与首屏性能。
- 测试可移植性（参数化 `.a/.c/.d-backups/` 或合成 fixture）。
- 真实使用 1–2 周需求冻结清单（1A）。
- 项目封面图片（低优先；原需求允许主题色）。
- 文档持续同步。

**P3 / 架构：**

- P2 Sidecar、P3 项目树关系化继续暂停；不执行 `supabase/p2_sidecar_draft.sql`，不创建 `pf_*`/关系表，不把设计稿当既有约定。
- 只有出现可测量瓶颈并满足本节重启条件时才重新评估。
- 账号恢复不是 P2/P3；当前暂缓，由管理员在 Supabase 管理端处理，未来可重新评估。

---

## 6. 已知风险

| 风险 | 说明 | 当前缓解 | 后续动作 |
|---|---|---|---|
| JSONB 单文档增长 | 历史/复盘/计时持续写入，接近 Realtime/浏览器存储上限 | 设置页体积阈值、历史清理、汇总、归档 | 监控真实体积；达到重启条件再评估 P2 |
| 全量 JSONB 同步 | 每次保存上传整份项目集合；多标签/多设备可能冲突 | CAS + 三方合并 + 冲突副本 + 离线草稿 | 真实双设备验收；不做 P2 |
| localStorage 数据丢失 | 清浏览器/换设备会丢失本地模式数据 | 导出 JSON、草稿、ACK、应急备份、恢复中心 | 增加备份提醒和导入校验 |
| Supabase 配置错误 | RLS/anon key/Auth URL 配置错误会导致数据不可见或风险 | schema、RLS、部署文档 | 真实 staging 双账号验收 |
| Realtime 不可用 | 网络/免费额度/区域延迟 | 手动刷新、同步状态、离线草稿 | 真实网络验收，不假设必达 |
| PWA 缓存陈旧 | 已有版本化预缓存和更新提示；用户未刷新时仍可能停留在旧版本 | `sw.js` 预缓存、构建哈希缓存名、更新提示 | 移动端更新流程真机验收 |
| 无系统推送 | 桌面 Preview 已有系统通知；Android 一加 Ace 5 Pro 的 Chrome/Edge 受原生 Push Service/FCM 限制；Cron 定时推送未完整验收 | 站内铃铛、到期/逾期/高优先级提醒 | P1-1：Android 按设备记录，Cron/真实定时推送待复核 |
| 附件上传不支持（已冻结） | 只能存链接，链接可能失效 | URL 校验 | 仅外部链接；不做对象存储 |
| 看板触屏/跨阶段移动缺失 | 看板仅 HTML5 鼠标拖动；任务不能跨阶段移动 | 桌面拖动和状态切换可用 | P2 视真实使用反馈排期 |
| 统计趋势口径 | 周期完成率使用方案 C；累计逾期使用 `overdueMarks` 首次检测历史；历史仍是当前数据重建，不是审计级事件日志 | 复用 completedAt/timeEntries/focusSessions/overdueMarks；不新增表 | P1-2 已实现本地代码；如需审计级历史再评估事件日志/快照 |
| 真实环境未验收 | P0-2/P0-3 修改已本地提交但未 push；用户已完成 Android 一加 Ace 5 Pro 的修复前走查，但 P0-2/P0-3 修复后未真机复验；生产页面、双设备 Realtime、中国网络无本轮证据 | 部署文档、`real_supabase.py`、只读验收脚本、phase28/29 | P0 收口：部署后做修复后真机/双设备/中国网络验收 |
| 账号恢复缺失 | 产品不提供公开注册；账号恢复/密码重置**暂缓**，由管理员通过 Supabase 管理端处理 | 管理员手动处理 | 未来可选需求，不计入当前 P1 |
| 构建体积 | 主 JS 813.75KB、CSS 150.67KB，未拆包；移动网络/中国网络首屏未实测 | 现有构建可部署 | P2 拆包并实测 |
| P0 代码未部署 | P0-2/P0-3 已通过本地 Mock 并完成本地提交，尚未 push/部署；不能写成生产已验证 | 本地测试记录 | 经授权后 push/部署并真实验收 |
| 文档状态过时 | 三份文档刚更新 P1 规划，但仍需补 P0-2/P0-3 代码与 phase28/29 的持续记录 | 2026-12-07 本轮更新 | 后续每次状态变化同步三份文档 |
| 测试可移植性 | 多个真实执行器和两个 Mock 依赖被忽略的 `.a/.c/.d-backups/` 固定文件 | 文档说明；禁止直接重跑 | 参数化备份路径或改为合成 fixture |
| AI Key 泄漏 | DeepSeek Key 若进入前端/构建产物会被滥用 | 仅存 Cloudflare Secret；服务端代理 | 上线前扫描 bundle；Key 轮换流程 |
| AI 误操作/提示注入 | 模型可能生成错误或越权操作 | 结构化协议、服务端白名单、客户端预览确认、复用现有校验/状态机 | 补无效 op/注入/超限测试；写操作必须确认 |
| AI 成本/延迟 | Token 消耗、模型延迟不可控 | 限制上下文、max_tokens、每日配额；超时/取消 | 模型、Token 上限、请求配额后续确定 |
| AI 隐私/数据外发 | 项目上下文会发送给 DeepSeek | 首次使用同意、可关闭、最小化上下文；不发送密钥/密码 | 隐私授权细节后续确定 |
| P2/P3 休眠资产误执行 | 草案仍存在 | 文档/SQL 已标 PAUSED | 代码评审中明确禁止引用 |

---

## 7. 下一阶段完整实施计划

> 本节保留阶段 1–5 的历史规划。**P1 最新顺序以 5.5 为准：P1-1 Web Push → P1-2 统计趋势 → P1-3 DeepSeek AI；账号恢复/密码重置暂缓。** Web Push 依赖 PWA 真机验收；统计趋势不依赖 PWA；AI 为独立轨道，不使用 P2/P3 作为前置。

历史优先级按：**产品功能 → 数据可靠性 → 移动端/PWA → AI 助手 → 真实环境验收**；**最新 P1 顺序见 5.5**。Web Push 为 P1-1，统计趋势为 P1-2，AI 为 P1-3；AI 不使用 P2/P3 作为前置。

### 阶段 1：产品功能收口（最高优先级）

> 执行状态（2026-12-06）：1B 提醒补全**部分完成**（高优先级无截止日期、今日/逾期/高优先级已覆盖；未来 N 天窗口和分组未实现）；1C 日历拖动改期已完成；1D 保持“仅链接型参考资料”；1E 不变。1A 的真实使用清单和阶段 5 的真机/网络验收仍未完成。

**目标：** 先满足真实个人使用，不引入 P2/P3。

#### 1A. 真实使用验收与需求冻结

- 用当前版本连续使用 1～2 周，记录：
  - 最常打开页面；
  - 最常失败/最烦的操作；
  - 是否真的需要系统推送、附件、日历拖动；
  - 当前 JSONB/同步是否出现可感知问题。
- 产出：
  - 一份真实使用问题清单；
  - 明确“必须做/以后做/不做”；
  - 不因技术架构升级而增加需求。

**验收：** 清单经你确认，作为阶段 1 的范围基线。

#### 1B. 提醒能力补全（不依赖 P2，部分完成）

- 已完成：高优先级但无截止日期的任务进入站内提醒；今日/即将到期不再 5 条截断。
- 未实现：未来 N 天到期窗口可配置；今日/逾期/重要分组和空状态。
- 站内提醒补全；Web Push 为 P1-1，不在 1B 实施。
- 不因此启动 P2 Sidecar；不改 JSONB 结构。
- 如果真实使用证明“关页面就漏提醒”，进入 P1-1 Web Push（不是 P2）。

**验收：** 已实现部分不改变 JSONB 结构、移动端可用；未来 N 天窗口/分组作为后续缺口保留。

#### 1C. 日历拖动改期（已完成）

- 在月/周视图中拖动任务到另一日期，更新 `dueDate`；
- 保留点击打开任务详情；
- 移动端提供可触控的替代方式（长按/菜单改期），不能只依赖 HTML5 drag；
- 冲突/离线走现有 `updateProjects` + CAS 草稿。

**验收：** 桌面拖动、移动端替代、取消/刷新、离线草稿、云端冲突均正确；不改数据结构。

#### 1D. 附件/本地文件（已冻结）

- 任务附件仅保留外部链接型参考资料：支持添加、编辑、删除链接；继续使用 http/https/mailto 校验。
- **不做**文件上传、图片上传、本地文件路径、对象存储，不因本条需求引入新的存储架构。
- 因此本条不是待实现缺口；后续若真实使用明确需要上传，需单独产品决策，不在当前路线内。

**验收：** 链接型参考资料可增删改；前端不出现上传入口；不引入对象存储依赖。

#### 1E. 明确不做

- 多人协作、团队权限、复杂分析；
- P2 Sidecar、P3 关系化；
- 为使用规划中的库而重写页面。

### 阶段 2：数据可靠性

**目标：** 在个人单用户、JSONB 架构下把“数据不丢、冲突可恢复”做扎实。

> 执行状态（2026-12-06）：核心代码已实现（CAS、离线草稿/ACK、冲突合并、keep-both、tombstone、备份/恢复、归档/清理）；Phase 26、Phase 27、Phase 27A 已在真实 Supabase 通过。仍缺真实双设备 Realtime、中国网络和完整导入失败/删除恢复回归证据。

1. **备份与恢复**
   - 导出前校验；导入 dry-run 预览；导入失败不覆盖；
   - 定期备份提醒（本地/云端）；
   - 数据管理页的归档、历史、副本、恢复路径回归。
2. **CAS/冲突/离线**
   - 双标签、双设备、离线草稿、刷新、账号切换；
   - 冲突保留双方/覆盖/使用云端/保留本地；
   - 删除后不复活（tombstone）回归。
3. **体积与历史**
   - 设置页体积阈值、历史清理、工时/打卡汇总；
   - 不引入 Sidecar；只做清理/归档/监控。
4. **测试**
   - 保持单元 + Mock E2E；
   - 在独立测试账号运行 `real_supabase.py`；
   - 不把 P2 SQL 纳入测试。

**验收：** 断网/刷新/双设备/导入失败/删除恢复均有可重复证据；没有数据丢失或复活。

### 阶段 3：移动端体验

**目标：** 手机端是真实个人使用的主入口。

> 执行状态（2026-12-06）：响应式布局、底部导航、二级页返回、浏览器历史、每日计划触摸拖动、日历移动端改期和 PWA 预缓存代码已实现；真实 iOS/Android 安装、离线、更新、安全区/手势验收未完成。

1. 390×844、768×1024、常见 Android/iPhone Safari 真机走查；
2. 底部安全区、软键盘、弹窗/抽屉、任务详情、日历、看板、每日计划；
3. 触控目标、横向溢出、长列表滚动、性能；
4. PWA 安装、更新、离线缓存、旧版本切换；
5. 移动端改期/改状态不能只依赖拖拽。

**验收：** 手机端可完整创建项目、拆任务、勾子任务、改日期、记录执行、导入导出；无裁切/溢出/不可点击。

### 阶段 4：AI 助手（DeepSeek，P1-3 规划中）

> 执行状态（2026-12-06）：**未开始**。当前只有架构与范围规划，没有 `functions/api/ai`、`src/lib/ai/*`、命令层或客户端 UI；不得把规划描述当作已实现。

**目标：** 新增独立 AI 模块，第一阶段支持自然语言查询，以及项目、阶段、任务、多级子任务的创建、修改和删除。

**已确认架构：**

- 使用 **Cloudflare Pages Functions** 提供同域服务端 API（规划 `functions/api/ai.ts`，客户端调用 `/api/ai`），不新增需要单独运维的独立后端。
- **DeepSeek API Key 仅存储在 Cloudflare Secret 中**，禁止暴露在前端代码、构建产物或客户端配置中。
- 服务端职责仅包括：校验 Supabase JWT、请求限流/大小限制、调用 DeepSeek、校验结构化响应；**不直接写数据库**。
- 客户端职责包括：生成紧凑项目上下文、结构化校验、变更预览、用户确认、调用现有业务逻辑执行。
- AI 写操作必须经过：**结构化解析 → 变更预览 → 用户确认 → 现有业务函数**。
- **禁止 AI 直接操作数据库，禁止绕过现有状态机、校验、同步、事务机制**；所有写入必须复用 `updateProjects` / `commitProjectsTransaction` 及现有业务函数/待提取命令层。

**第一阶段范围：**

- 自然语言查询：项目、阶段、任务、子任务；回答带 ID 引用，可跳转。
- 项目、阶段、任务、多级子任务的创建、修改、删除。
- 写操作生成结构化 operations；客户端展示 before→after、受影响实体、删除级联数量、校验 warning；用户确认后才执行。
- 新建实体由客户端生成真实 ID，模型不得生成实体 ID。
- 不在第一阶段：智能计划、自动任务拆解、复盘建议；这些列为 AI 后续增强。

**规划模块（尚未实现）：**

```text
functions/api/ai.ts                 # Cloudflare Pages Function：鉴权/限流/DeepSeek 代理/协议校验
src/lib/ai/protocol.ts              # 操作协议与共享校验
src/lib/ai/context.ts               # 紧凑项目快照与截断
src/lib/ai/client.ts                # /api/ai 调用、超时、错误映射
src/lib/ai/preview.ts               # ref/ID 解析、diff、warnings
src/lib/ai/execute.ts               # 调用命令层，不直接写 state
src/lib/commands/*                  # 从现有业务函数提取的纯命令层
src/components/ai/*                 # 对话、预览确认、设置
```

**待决策（确认后再实施）：**

- DeepSeek 模型选择（如 `deepseek-chat` / `deepseek-reasoner`）。
- Token 上限、上下文大小、每用户请求配额。
- 隐私授权细节（项目上下文发送给 DeepSeek 的同意方式、可关闭开关）。

**本轮边界（2026-12-05）：** 仅更新规划文档；不修改源码、配置、数据库，不创建 API Key，不接入 DeepSeek。

**测试与验收：**

- 单元：协议校验、ref/ID 解析、diff、命令层、幂等/原子性、上下文版本冲突。
- Mock：查询、创建项目+阶段+任务+子任务、修改、删除、取消、无效 op、401/429、超限。
- 安全：Key 不出现在 bundle/响应；未登录 401；提示注入不产生越权操作；无直接 DB 写入。
- 验收：查询可用且带引用；写操作必须预览确认；确认前数据变化则拒绝执行；执行后走现有同步/草稿/CAS。

**风险与授权：**

- 风险：模型幻觉、提示注入、成本/延迟、隐私、命令层重构回归、Cloudflare Pages Functions 本地开发/部署。
- 授权：Cloudflare Pages Functions、Cloudflare Secret、DeepSeek API 调用、部署；不执行 SQL、不改数据库。

### 阶段 5：真实环境验收

**目标：** 用真实 Supabase + Cloudflare Pages + 两台设备完成交付验收。

> 执行状态（2026-12-06）：**未完成**。Phase 26/27/27A 只覆盖 C-only 合并、A 账号恢复、A/B 只读隔离和 reviews/checkin/timer，不等于完整阶段 5；生产页面、真机 PWA、双设备 Realtime、中国多运营商网络仍待验收。

1. 独立 Supabase 项目：Auth、RLS、Realtime、JSONB、备份；
2. Cloudflare Pages 构建、环境变量、HTTPS、`_redirects`；
3. 两个账号 RLS 隔离；同一账号双设备同步；
4. 中国大陆网络多运营商测试；记录 DNS/TLS/首字节/失败；
5. PWA 安装、离线、更新；
6. 数据导出/导入/恢复演练；
7. 性能基线：项目/任务数量、JSONB 体积、保存/加载 p95；
8. 形成验收报告，不伪造通过。

**验收：** 满足 `docs/cloudflare-deployment.md` 第 5 节清单，并有真实网络/设备证据。

---

## 8. 实施顺序与依赖

```text
阶段 1A 真实使用验收/需求冻结
  ├─ 1B 站内提醒补全
  ├─ 1C 日历拖动改期
  └─ 1D 附件（已冻结：仅链接型）
        │
        ▼
阶段 2 数据可靠性（备份/冲突/离线/恢复）
        │
        ▼
阶段 3 移动端/PWA（真机/安装/离线/触控）
        │
        ├──────────────┐
        ▼              ▼
P1-3 AI 助手       P1-1 Web Push
（Pages Functions）  （Supabase Edge Function/Cron）
        │              │
        └──────┬───────┘
               ▼
阶段 5 真实环境验收（Supabase + Cloudflare + 双设备 + 中国网络）
```

约束：

- 阶段 1–5 都不依赖 P2/P3；
- AI 与 Web Push 独立设计、独立部署、独立回滚，不混入普通业务修复；
- 任何阶段发现 JSONB 瓶颈，先按第 3 节条件评估，不自动启动 P2；
- 任何阶段发现项目树查询瓶颈，先按第 3 节条件评估，不自动启动 P3。

---

## 9. 近期建议动作

1. **P0 收口：push/部署 + 真实环境验收**：P0-2/P0-3 代码与本地 Mock 已核查并完成本地提交，Phase 28/29 和 P0 相关回归已实跑；经授权后 push/部署当前代码，再完成 P0-3 修复后的双设备 Realtime、PWA 真机、中国网络、生产页面验收。P0-2/P0-3 代码**尚未部署，不能写成生产已验证**；用户已完成的 Android 走查属于修复前基线，不能替代修复后复验。
2. **P1-1 Web Push**：客户端、Pages Functions、Web Crypto 发送、订阅/状态/退订和 SQL 迁移已完成并提交；Preview 已完成桌面端订阅/通知验证；Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败，按设备记录，不继续代码修复；Cron/Secret 尚无完整、可复核的真实定时推送验收，Production 未部署。
3. **P1-2 统计趋势与周期对比**：周/月趋势、相邻周期对比、方案 C 周期完成率、当前/累计逾期和周期工时已在 `p1-2-stats` 本地实现；当前执行排除归档，历史趋势保留归档贡献；累计逾期使用 `overdueMarks` 首次检测历史；复用现有 Task/TimeEntry/FocusSession/Review，不新增数据库表；待收尾和真实环境验收。
4. **P1-3 DeepSeek AI**：先做命令层、结构化协议、预览确认和客户端 UI，再接入 Cloudflare Pages Functions；Key 仅放 Cloudflare Secret；写操作必须复用现有业务函数。
5. **账号恢复/密码重置：暂缓**：继续由管理员通过 Supabase 管理端处理；不开发忘记密码/邮件重置，不开放公开注册；保留为未来可选需求。
6. **P2 遗留体验**：提醒未来 N 天窗口/今日/逾期/重要分组、项目看板及触屏拖动的更多机型/回归验证、任务跨阶段移动、构建拆包、测试可移植性、真实使用 1–2 周需求冻结。
7. **P2/P3 继续冻结**：不再新增 Sidecar/关系化设计或 SQL；P2 文档保持 PAUSED，`supabase/p2_sidecar_draft.sql` 不执行、不提交。

---

## 10. 路线变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-08 | P1-2 统计看板：完成周/月趋势、周期对比、方案 C 周期完成率、当前/累计逾期、工时图表；新增 `PlanMeta.overdueMarks` 首次逾期检测，完成/重开/改期/删除不清除，按 taskId 去重，包含归档项目；导入合并 marks、重置示例和存储副本恢复保留/合并 marks；示例数据自动 marks 不参与云冲突判定；unit 96 通过；构建 813.75KB/150.67KB；未执行 SQL/DDL，未 commit/push/deploy。 |
| 2026-12-08 | P1-1 收尾：提交 fetcher 绑定与诊断脱敏修复 `2258861`；移除 Preview-only 测试通知 UI/API/路由/专用类型、Store 方法和测试路由用例，保留正式订阅、退订、状态查询和推送；unit 78、server 18、phase30 4 通过；构建 799.37KB/146.08KB；更新 P1-1 状态、Android 一加 Ace 5 Pro 的 Push Service/FCM 限制、Cron/Secret 未完整验收和 P1-2 基线。未 push/合并/部署/执行 SQL。 |
| 2026-12-07 | P0 收口核查：实跑 unit 75、Phase 28 13、Phase 29 8 和 P0 相关既有回归；Phase 26 C8/Phase 27A realflow 使用本地固定备份通过；记录 P0 构建 786.45KB/145.62KB；P1-1 后构建 798.43KB/146.08KB；补 Android 一加 Ace 5 Pro 的真实设备记录及“修复前/修复后未复测/未测试”分类；明确 Bug1 暂缓、Bug2/Bug3 仅代码+Mock 通过；Phase 8 断言兼容“已同步 · 实时中断”后缀；记录 Phase 14 1280px 既有断言失败；未实现 P1、未连接 Supabase、未执行 SQL；已完成本地 commit，未 push/deploy。 |
| 2026-12-07 | P1 需求调整：P1-1 Web Push、P1-2 统计趋势与周期对比、P1-3 DeepSeek AI；账号恢复/密码重置暂缓，由管理员通过 Supabase 管理端处理，不开放公开注册。补充 P0-2/P0-3 本地 Mock 验收与未部署/未真实环境验收的区别；保留已有真机/移动端部分记录；统计趋势明确复用现有数据、不新增数据库结构，并记录历史逾期/实际工时/重开任务等口径限制。未执行 SQL。 |
| 2026-12-07 | P1-1 Web Push：新增客户端设置/订阅/退订/SW/深链、Cloudflare Pages Functions、Web Crypto aes128gcm/VAPID、订阅/状态/Cron 路由、SQL 草案和 16 项服务端 Mock；Phase 30 与单测通过；VAPID 密钥、SQL 执行、部署和真实 Push 未授权/未执行。 |
| 2026-12-06 | P0-1 文档同步：修正 `CLAUDE.md`、本路线图、`docs/cloudflare-deployment.md` 中的 Git/代码结构/测试体系/Realtime/CAS/部署环境变量/功能边界描述；明确 PWA 真机、双设备 Realtime/中国网络、账号恢复、Web Push、AI、提醒分组、看板触屏、跨阶段移动、统计趋势、拆包、测试可移植性和真实使用需求冻结仍未完成。未修改源码、测试、配置、SQL，未连接 Supabase，未 commit/push/deploy。 |
| 2026-12-06 | 阶段 1 产品修复推进：提醒补全（高优先级无截止日期、今日/到期不再截断，未来 N 天窗口/分组未实现）、日历拖动/移动端改期、模板/复制修复、番茄钟工时回写、移动统计 2×2、PWA 预缓存/图标/更新提示、备份提醒、复盘自动汇总/导出。Phase 26 C1–C8、A 账号重置、A/B 只读隔离、Phase 27A reviews/checkin/timer 通过真实 Supabase 验收。更新过期缺口与部署状态；Web Push、AI 仍未实现。 |
| 2026-12-05 | 确认 DeepSeek AI 接入方案：Cloudflare Pages Functions 同域 API、Key 仅存 Cloudflare Secret；第一阶段自然语言查询 + 项目/阶段/任务/多级子任务 CRUD；写操作结构化解析、预览、确认后复用现有业务逻辑；禁止直连 DB/绕过状态机/校验/同步/事务；AI 纳入阶段 4，真实环境验收顺延阶段 5；模型/Token/配额/隐私待定。 |
| 2026-12-04 | 明确个人单用户定位；P2 Sidecar 全部暂停；P3 关系化暂停；保留 JSONB + Supabase；保留 CAS/RLS/离线/冲突/恢复；技术路线转为产品优先 |
| 2026-12-04 | P2 设计、审查、B0 runbook 标记 PAUSED；SQL 草案标记 Do not execute |
