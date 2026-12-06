# PlanFlow 技术路线与后续实施计划

- 日期：2026-12-06
- 状态：**阶段 1 主要产品修复已完成（提醒补全为部分完成，未来 N 天窗口/分组未实现；日历改期、模板/复制修复、番茄钟工时、移动统计、PWA 首次离线、复盘导出/自动汇总已完成）；Phase 26 与 Phase 27A 真实验收通过；P2 Sidecar 与 P3 关系化仍暂停；DeepSeek AI 与 Web Push 未实现，仍为独立规划轨道**
- 产品定位：**个人单用户使用**，不以多人协作或大规模数据分析为目标
- 当前架构：**保留 JSONB + Supabase**，不删除已有功能、数据结构或历史数据
- AI 服务端：**Cloudflare Pages Functions 同域无服务器函数**；DeepSeek API Key 仅存 Cloudflare Secret
- 当前部署：线上 `https://planflow-c6a.pages.dev` 运行 `e2e946a`；本阶段开始时本地 `HEAD fcac4bf` 领先 `origin/main` 1 个提交，尚未 push（提交后以 `git log` 为准）
- 关联文档：
  - [`docs/p2-sidecar-design.md`](p2-sidecar-design.md)（已标记 PAUSED）
  - [`docs/p2-sidecar-b-precheck.md`](p2-sidecar-b-precheck.md)（已标记 PAUSED）
  - [`docs/p2-sidecar-b0-runbook.md`](p2-sidecar-b0-runbook.md)（已标记 PAUSED）
  - [`docs/cloudflare-deployment.md`](cloudflare-deployment.md)
  - [`docs/pwa-web-push-plan.md`](pwa-web-push-plan.md)（已确认启动，独立轨道，未实施）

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
  ├─ 单页状态切换（useState 枚举，无 router）
  ├─ 手写全局 CSS（src/styles.css）
  ├─ localStorage 草稿/ACK/备份
  └─ Supabase
       ├─ Auth
       ├─ PostgreSQL: user_projects(user_id, projects jsonb, version, updated_at)
       ├─ Realtime: user_projects UPDATE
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
  → 本地草稿（debounce）
  → save_user_projects(p_projects, base_version)
  → CAS 成功：更新 JSONB/version
  → 失败：返回当前远端，客户端合并/冲突处理
  → Realtime UPDATE：跨设备刷新
```

这套架构对个人单用户是足够的；在出现可测量瓶颈前不做 Sidecar 或关系化。

### 2.1 目标架构（阶段 4 AI，规划中）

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
| `docs/pwa-web-push-plan.md` | 已确认启动，独立轨道，未实施 | 与 P2 无关；不据此执行 SQL/部署 |

---

## 5. 尚未实现的产品需求与未完成事项

> 以下只报告，不在本轮实现。分类为“明确未实现”“部分实现”“已确认/不做”，避免把所有规划都当成必须做的技术债。

### 5.1 明确未实现

| 项目 | 现状 | 影响 | 建议优先级 |
|---|---|---|---|
| 浏览器系统级推送（Web Push） | 已确认启动；订阅、服务端发送、Service Worker 推送、真机验收均未实现 | 关闭页面后收不到提醒 | 独立轨道；与阶段 3/4 并行 |
| 任务附件上传/对象存储 | 已明确不做；参考资料仅保留外部链接，支持添加/编辑/删除 | 不是缺口 | 不做 |
| 邮件/短信通知 | 未实现 | 不适合纯前端免费架构 | 不做 |
| AI 助手（自然语言查询 + 项目/阶段/任务/多级子任务 CRUD） | 未实现；方案已确认，安排在阶段 4 | 无法用自然语言查询和修改计划 | 阶段 4 |
| AI 智能计划/任务拆解/复盘建议 | 未实现；属 AI 后续增强 | 不阻塞第一阶段 | 后续，不排期 |

### 5.2 部分实现

| 项目 | 已有 | 缺口 |
|---|---|---|
| 提醒 | 站内铃铛、到期/逾期/高优先级提醒；高优先级无截止日期已纳入；今日/即将到期不再 5 条截断 | 离开页面后无系统通知；未来 N 天窗口、今日/逾期/重要分组未实现 |
| 参考资料 | 标题 + 安全链接，http/https/mailto 校验；支持添加、编辑、删除 | 仅外部链接型；不做文件上传、本地路径、图片预览（已冻结，不是缺口） |
| PWA | manifest、192/512 PNG、apple-touch-icon、Service Worker 预缓存、更新提示；首次在线后离线打开已修复（`fcac4bf`） | 系统推送未接入（Web Push 为独立轨道，已确认启动）；真实 iOS/Android 安装、更新、离线验收未完成 |
| 数据统计 | 完成率、本周完成、逾期、计划/实际耗时 | 更丰富趋势图/周期对比不是当前重点，避免为图表而引入架构 |
| 复盘 | 周复盘、历史、编辑、删除、项目关联、自动汇总、单独导出 | 更丰富统计趋势/周期对比未实现；不是当前阻塞 |

### 5.3 已实现但需要真实环境验收

- 管理员预建账号登录、RLS、JSONB/CAS、离线草稿、冲突合并、tombstone、备份恢复：Phase 26 C1–C8、A 账号重置、A/B 只读隔离、Phase 27A reviews/checkin/timer 已通过真实 Supabase 验收；
- JSON 导入/导出、复刻示例数据/模板；
- 手机端 320–430px 布局、底部导航、二级页返回、浏览器历史与刷新恢复、自动循环番茄钟；
- PWA 图标、预缓存、更新提示（`fcac4bf` 已实现；线上仍为 `e2e946a`）；
- Cloudflare Pages 已部署 `e2e946a`（`https://planflow-c6a.pages.dev`）；本阶段开始时本地 `HEAD fcac4bf` 领先 `origin/main` 1 个提交，尚未 push；真实 Supabase 双设备 Realtime、中国网络与真机 PWA 仍未完成。

### 5.4 明确不在当前产品范围

- 多人协作、团队权限、评论/通知中心；
- 大规模数据分析、数据仓库、复杂 BI；
- 独立后端服务、消息队列、搜索集群（AI 使用同域 Pages Functions，不属于独立后端）；
- 以 Tailwind/Recharts/FullCalendar/IndexedDB 替换现有可用实现；
- P2 Sidecar、P3 关系化；
- 任务附件上传、图片/文件上传、本地文件路径、对象存储；
- AI 直接操作数据库，或绕过现有状态机、校验、同步、事务机制。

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
| 无系统推送 | 关闭页面后无提醒 | 站内铃铛、到期/逾期/高优先级提醒 | Web Push 独立轨道 |
| 附件上传不支持（已冻结） | 只能存链接，链接可能失效 | URL 校验 | 仅外部链接；不做对象存储 |
| 看板触屏/跨阶段移动缺失 | 看板仅 HTML5 鼠标拖动；任务不能跨阶段移动 | 桌面拖动和状态切换可用 | 视真实使用反馈再排期 |
| 真实环境未验收 | 已有公网 Cloudflare Pages 部署（`e2e946a`）；Phase 26/27A 真实 Supabase 已通过，但双设备 Realtime、中国网络、真机 PWA 仍无证据 | 部署文档、`real_supabase.py`、只读验收脚本 | 阶段 5 集中验收 |
| 真实测试可移植性 | 多个真实执行器和两个 Mock 依赖被忽略的 `.a/.c/.d-backups/` 固定文件 | 文档说明；禁止直接重跑 | 参数化备份路径或改为合成 fixture |
| AI Key 泄漏 | DeepSeek Key 若进入前端/构建产物会被滥用 | 仅存 Cloudflare Secret；服务端代理 | 上线前扫描 bundle；Key 轮换流程 |
| AI 误操作/提示注入 | 模型可能生成错误或越权操作 | 结构化协议、服务端白名单、客户端预览确认、复用现有校验/状态机 | 补无效 op/注入/超限测试；写操作必须确认 |
| AI 成本/延迟 | Token 消耗、模型延迟不可控 | 限制上下文、max_tokens、每日配额；超时/取消 | 模型、Token 上限、请求配额后续确定 |
| AI 隐私/数据外发 | 项目上下文会发送给 DeepSeek | 首次使用同意、可关闭、最小化上下文；不发送密钥/密码 | 隐私授权细节后续确定 |
| P2/P3 休眠资产误执行 | 草案仍存在 | 文档/SQL 已标 PAUSED | 代码评审中明确禁止引用 |

---

## 7. 下一阶段完整实施计划

优先级严格按：**产品功能 → 数据可靠性 → 移动端/PWA → AI 助手 → 真实环境验收**。Web Push 为独立轨道，可与阶段 3/4 并行；AI 不使用 P2/P3 作为前置。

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
- 站内提醒补全；Web Push 作为独立轨道，不在 1B 实施。
- 不因此启动 P2 Sidecar；不改 JSONB 结构。
- 如果真实使用证明“关页面就漏提醒”，进入 Web Push 独立轨道（不是 P2）。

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

1. 390×844、768×1024、常见 Android/iPhone Safari 真机走查；
2. 底部安全区、软键盘、弹窗/抽屉、任务详情、日历、看板、每日计划；
3. 触控目标、横向溢出、长列表滚动、性能；
4. PWA 安装、更新、离线缓存、旧版本切换；
5. 移动端改期/改状态不能只依赖拖拽。

**验收：** 手机端可完整创建项目、拆任务、勾子任务、改日期、记录执行、导入导出；无裁切/溢出/不可点击。

### 阶段 4：AI 助手（DeepSeek，规划中）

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
阶段 4 AI 助手      Web Push 独立轨道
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

1. 冻结 P2/P3：不再新增 Sidecar/关系化设计或 SQL；P2 文档保持 PAUSED。
2. 做一次当前版本的真实使用走查，填写“必须做/以后做/不做”清单。
3. 1B 提醒补全部分完成、1C 日历改期已完成；下一步做阶段 2 数据可靠性回归和阶段 3 真机/PWA 验收。
4. 阶段 2 做备份/冲突/离线恢复回归，形成真实 Supabase 验收记录。
5. 阶段 3 做手机真机/PWA 安装/更新验收；Web Push 作为独立轨道推进。
6. 阶段 4 AI：先完成命令层/结构化协议/预览确认，再接入 Cloudflare Pages Functions；DeepSeek Key 仅放 Cloudflare Secret；模型、Token 上限、请求配额、隐私授权确认后再实施。
7. 阶段 5 做双设备、中国网络和真实环境交付验收；已有 Cloudflare Pages 部署先检查，不默认重新部署。

---

## 10. 路线变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-06 | 阶段 1 产品修复推进：提醒补全（高优先级无截止日期、今日/到期不再截断，未来 N 天窗口/分组未实现）、日历拖动/移动端改期、模板/复制修复、番茄钟工时回写、移动统计 2×2、PWA 预缓存/图标/更新提示、备份提醒、复盘自动汇总/导出。Phase 26 C1–C8、A 账号重置、A/B 只读隔离、Phase 27A reviews/checkin/timer 通过真实 Supabase 验收。更新过期缺口与部署状态；Web Push、AI 仍未实现。 |
| 2026-12-05 | 确认 DeepSeek AI 接入方案：Cloudflare Pages Functions 同域 API、Key 仅存 Cloudflare Secret；第一阶段自然语言查询 + 项目/阶段/任务/多级子任务 CRUD；写操作结构化解析、预览、确认后复用现有业务逻辑；禁止直连 DB/绕过状态机/校验/同步/事务；AI 纳入阶段 4，真实环境验收顺延阶段 5；模型/Token/配额/隐私待定。 |
| 2026-12-04 | 明确个人单用户定位；P2 Sidecar 全部暂停；P3 关系化暂停；保留 JSONB + Supabase；保留 CAS/RLS/离线/冲突/恢复；技术路线转为产品优先 |
| 2026-12-04 | P2 设计、审查、B0 runbook 标记 PAUSED；SQL 草案标记 Do not execute |
