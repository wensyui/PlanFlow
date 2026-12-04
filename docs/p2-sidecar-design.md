# PlanFlow P2-A：Sidecar 历史数据库方案（待审核）

> **PAUSED（2026-12-04）**：P2 Sidecar 路线已暂停，包括 B0、正式 B 轮、SQL 执行、staging 和读取切换。本文档仅作历史设计参考，不得据此执行 SQL 或修改线上数据。重启条件见 [`docs/technical-roadmap.md`](technical-roadmap.md)。

- 状态：**PAUSED（2026-12-04）**；原设计稿保留，未执行 SQL，未修改业务代码
- 日期：2026-12-04
- 范围：计时、专注、打卡记录、复盘
- 不在本轮范围：P3 项目树关系化、项目/阶段/任务拆表、`checkinTasks`、`activeTimer`、`activePomodoro`、`pomodoroSettings`、`hourlySummaries`、`checkinSummaries`
- SQL 草案：[`supabase/p2_sidecar_draft.sql`](../supabase/p2_sidecar_draft.sql)
- P2-B 前置审查：[`docs/p2-sidecar-b-precheck.md`](p2-sidecar-b-precheck.md)
- P2-B0 staging runbook：[`docs/p2-sidecar-b0-runbook.md`](p2-sidecar-b0-runbook.md)
- 本轮没有对 `src/` 做任何改动。
- P2-B 前置审查后，正常 UPDATE 已改为增量同步；全量 reconcile 只用于回填和 INSERT/旧文档回退；物理清理 RPC 已移除。

---

## 1. 结论先行

P2 值得实施，但**不能沿用“客户端先保存 JSONB、再发第二个请求写 Sidecar”的方案**。那种做法不是原子双写：两个请求之间超时、断网、标签页关闭，都会留下主文档与 Sidecar 不一致。

本方案改为：

> **以现有 `user_projects.projects` JSONB 为唯一权威文档；在同一个 PostgreSQL 事务里，由触发器从这份 JSONB 派生并同步 Sidecar。客户端仍然只调用一次 `save_user_projects`。**

这样同时解决四个问题：

1. 主 JSONB 与 Sidecar 同事务提交，失败一起回滚；
2. 旧版客户端继续走 `save_user_projects` 也会自动触发 Sidecar 同步，不需要先升级所有客户端；
3. 不需要客户端维护第二套写入协议；
4. P2-A 期间 JSONB 始终保留完整历史，读取切换失败可以直接回退，不会丢数据。

P2-A 只建立镜像和读取能力，**不删除 JSONB 中的历史数组**。删除 JSONB 历史是后续阶段，必须另做历史和回滚设计。

---

## 2. 上一版方案的问题与修正

| 上一版设想 | 问题 | 本方案修正 |
|---|---|---|
| 客户端保存 JSONB 成功后，再调用一次 Sidecar 写入 RPC | 两次请求不是同一事务；第二次失败就永久不一致；客户端重试可能重复写 | 客户端只调用一次 `save_user_projects`；数据库 `AFTER` 触发器在同一事务内同步 Sidecar |
| 客户端提交历史增量数组 | 增量与 JSONB 可能不一致，服务端还要信任客户端 | 服务端从本次提交的完整 JSONB 中提取历史，客户端不能单独伪造 Sidecar 数据 |
| 先让 Sidecar 成为读源，再补历史 | 旧客户端、迁移失败的客户端会被读空 | P2-A 期间 JSONB 仍是权威读源；Sidecar 只做影子读和验证 |
| 只用 `user_id` 做隔离，靠前端传 `user_id` | 可越权写他人数据 | 所有 RPC 不接收 `user_id`，统一取 `auth.uid()`；表开启 RLS；客户端无直接表权限 |
| Sidecar 单独发 Realtime 事件 | 需要额外订阅、额外权限和额外事件顺序处理 | 继续用 `user_projects` 行版本作为变更信号；Sidecar 变化一定伴随该行更新 |

---

## 3. 数据范围与边界

### 3.1 进入 Sidecar 的四类历史

| 类型 | JSONB 字段 | Sidecar 表 | 删除 tombstone kind |
|---|---|---|---|
| 计时 | `planflowMeta.timeEntries` | `pf_time_entries` | `timeEntry` |
| 专注 | `planflowMeta.focusSessions` | `pf_focus_sessions` | `focusSession` |
| 打卡记录 | `planflowMeta.checkinRecords` | `pf_checkin_records` | `checkinRecord` |
| 复盘 | `planflowMeta.reviews` | `pf_reviews` | `review` |

### 3.2 继续留在 JSONB 的内容

- `Project / Stage / Task / Subtask` 整棵树（P3 暂缓）；
- `checkinTasks`（任务定义，不是历史记录）；
- `activeTimer`、`activePomodoro`、`pomodoroSettings`；
- `hourlySummaries`、`checkinSummaries`（派生汇总，P2-A 不动）；
- `tombstones`（P2-A 仍以 JSONB 为准，Sidecar 用 `deleted_at` 镜像删除状态）；
- `legacyReviewsMigrated` 等迁移标记。

`hourlySummaries` / `checkinSummaries` 与历史记录有汇总关系。P2-A 不把它们拆表，避免同时改变“原始记录 + 汇总 + 清理校验”三套逻辑。

---

## 4. 数据结构

### 4.1 四张 Sidecar 表

四张表结构一致，便于统一维护：

```sql
user_id      uuid        not null references auth.users(id) on delete cascade
record_id    text        not null
payload      jsonb       not null
record_date  date
created_at   timestamptz not null default now()
updated_at   timestamptz not null default now()
deleted_at   timestamptz
primary key (user_id, record_id)
```

字段含义：

| 字段 | 含义 |
|---|---|
| `user_id` | 数据所有者；所有 RLS 和 RPC 都以 `auth.uid()` 为准 |
| `record_id` | 直接使用原对象 `id`，不重新生成、不加前缀 |
| `payload` | 完整历史对象，保留 `copiedFrom`、标题快照、`actualHoursApplied`、打卡时区等可选字段 |
| `record_date` | 仅用于粗粒度索引和排序，不作为业务日期的唯一依据 |
| `created_at` | 服务端第一次镜像该记录的时间 |
| `updated_at` | 服务端最近一次镜像写入时间 |
| `deleted_at` | 软删除时间；非空表示已删除，读取默认排除 |

**为什么保留 `payload jsonb`，而不是把每个字段拆成列：**

- 现有历史对象有可选字段和旧版字段，拆列会产生大量可空列和迁移遗漏；
- P3 才讨论关系化；P2-A 只解决“历史从主 JSONB 中分离”；
- 读取时可直接还原成原对象，`normalize.ts` 和现有 UI 不需要改数据结构；
- `copiedFrom`、标题快照、时区字段不会丢。

### 4.2 `record_date` 的取值

| 表 | 取值 | 说明 |
|---|---|---|
| `pf_time_entries` | `startedAt` 的日期部分 | ISO 时间按 UTC 取日期，仅作索引；UI 的本地日期筛选仍用完整 `payload` |
| `pf_focus_sessions` | `endedAt` 的日期部分 | 同上 |
| `pf_checkin_records` | `date` | 打卡本身就是用户本地日期字符串，语义正确 |
| `pf_reviews` | `weekStart` | 复盘周起始日 |

注意：计时和专注的 `record_date` **不能**替代现有前端按本地时区做的日期/月份筛选。P2-A 读取仍返回完整 payload，前端继续按本地时间计算。

### 4.3 字段映射与删除语义

| 类型 | 主键 | 时间字段 | 可修改性 | tombstone 匹配 |
|---|---|---|---|---|
| `TimeEntry` | `id` | `startedAt` / `endedAt` / `seconds` | 基本不可变；`actualHoursApplied` 可被冲突处理更新 | `id` 或 `copiedFrom` |
| `FocusSession` | `id` | `startedAt` / `endedAt` / `minutes` | 基本不可变 | `id` 或 `copiedFrom` |
| `CheckinRecord` | `id` | `date` / `checkedAt` | 基本不可变 | `id` 或 `copiedFrom` |
| `Review` | `id` | `weekStart` / `createdAt` / `updatedAt` | 可编辑，合并结果以 JSONB 最终文档为准 | `id` 或 `copiedFrom` |

**不建立指向项目/任务的外键。** 历史记录在项目或任务被删除后仍要保留，依靠记录内的 `projectId/taskId/projectTitle/taskTitle` 快照展示。若加外键，会重演“删除项目导致历史丢失”的问题。

#### 4.3.1 完整字段清单（以 `src/types.ts` 为准）

`TimeEntry`：

```text
id, taskId, projectId, stageId,
startedAt, endedAt, seconds,
copiedFrom?, taskTitle?, projectTitle?, stageTitle?,
source?: 'timer-conflict',
actualHoursApplied?: boolean
```

`FocusSession`：

```text
id, taskId?, projectId?, stageId?,
mode: 'focus' | 'short' | 'long',
startedAt, endedAt, minutes, completed,
copiedFrom?, taskTitle?, projectTitle?, stageTitle?
```

`CheckinRecord`：

```text
id, taskId, date, checkedAt,
copiedFrom?, timezoneOffsetMinutes?, timeZone?
```

`Review`：

```text
id, weekStart, done, unfinished, reasons, next, createdAt,
updatedAt?, copiedFrom?, projectId?, projectTitle?
```

这些字段全部原样保存在 `payload` 中。`record_id` 只复制 `id`，不复制其他字段；读取时直接把 `payload` 作为原对象返回。

#### 4.3.2 可变字段

- `TimeEntry.actualHoursApplied` 可能从 `false` 变为 `true`（计时冲突处理）；
- `Review` 的正文和 `updatedAt` 可能变化；
- 其他历史对象按追加/不可变处理。

P2-A 不为单条记录维护独立的版本号。原因是：Sidecar 不是独立写入源，它只镜像某个 CAS 成功的 JSONB 快照；JSONB 的三方合并已经解决了并发内容冲突。若后续 P2-B 允许客户端只提交历史增量，才需要单记录版本或服务端合并协议。

### 4.4 迁移状态表

```sql
create table public.pf_sidecar_state (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  schema_version integer not null default 1,
  backfilled_at timestamptz,
  verified_at   timestamptz,
  read_source   text not null default 'jsonb'
                check (read_source in ('jsonb', 'sidecar')),
  sync_enabled  boolean not null default true,
  updated_at    timestamptz not null default now()
);
```

| 字段 | 用途 |
|---|---|
| `backfilled_at` | 该用户至少完成过一次历史回填；每次回填会刷新，并清空 `verified_at` |
| `verified_at` | 最近一次完整一致性校验通过的时间；读取切换的门槛；回填或 verify 失败会清空 |
| `read_source` | 服务端控制的读取阶段；默认 `jsonb` |
| `sync_enabled` | 紧急回滚开关；设为 `false` 后触发器跳过 Sidecar 写入，读取必须回退 JSONB |

`read_source` 不是客户端“想切就切”的开关。切换必须同时满足：`backfilled_at` 非空、`verified_at` 非空、客户端影子读一致。

---

## 5. 删除、软删除、永久删除与恢复

### 5.1 正常删除 / 清理

现有客户端删除历史时：

1. 从 `planflowMeta.timeEntries` 等数组移除记录；
2. 向 `planflowMeta.tombstones` 增加对应 `{ kind, id, deletedAt }`；
3. 通过 `save_user_projects` 提交整份 JSONB。

触发器收到新 JSONB 后：

- 数组里仍存在的记录：`UPSERT`，`deleted_at = null`（除非 tombstone 命中）；
- 数组里不存在的记录：`UPDATE ... SET deleted_at = now()`；
- tombstone 命中的记录：即使还在数组里，也写入 `deleted_at = now()`，防止复制副本复活。

### 5.2 软删除

- `deleted_at` 非空即软删除；
- 读取 RPC 只返回 `deleted_at is null`；
- 记录本身保留，用于恢复、审计和“删除后不复活”的判定；
- 客户端仍然保留 JSONB tombstone；Sidecar 的 `deleted_at` 是镜像，不是新的权威来源。它是服务端镜像处理时间，用于读取过滤和保守清理；真正的删除语义时间仍是 `tombstone.deletedAt`。

### 5.3 永久删除

P2-A 不新增历史硬删除入口，也**不提供物理清理 RPC**。现有「清理历史」仍然是“从 JSONB 移除 + 写 tombstone + Sidecar 软删除”，不是立即物理删除。

原因：被删除的记录已经从 JSONB 数组移除，Sidecar 的软删除行可能是服务端唯一副本；在导出/恢复流程和 owner-only 清理工具就绪前删除它，会让误删不可逆。

后续如要物理清理，必须同时满足：

- 仅数据库所有者执行，不暴露给 `authenticated`；
- `deleted_at` 至少 180 天，与 `TOMBSTONE_RETENTION_DAYS` 对齐；
- 先完成导出并记录备份位置；
- 按 `record_id` 排序加锁/删除，避免与保存触发器形成锁顺序反转；
- 确认旧客户端已升级并完成同步，否则旧设备可能把已剪掉 tombstone 的记录重新带回。

tombstone 过期后，旧设备仍持有已删除记录并基于新版本合并时，理论上仍可能把记录带回。这是现有 180 天策略的已知边界，P2-A 不改变。

### 5.4 恢复

恢复路径沿用现有副本恢复/撤销删除逻辑：

1. 记录重新加入 JSONB 数组；
2. 释放对应 tombstone（`releaseTombstonesForRestore`）；
3. 保存后增量触发器 `UPSERT` 该记录，并把 `deleted_at` 清空；
4. P2-A 不物理清理 Sidecar，因此软删除行仍在，恢复只需清空 `deleted_at`；若未来已做物理清理，则从备份恢复。

若只把记录加回数组但没有释放 tombstone，触发器会按 tombstone 继续置为删除；一致性校验会报告“JSONB 有记录但 Sidecar 为删除”，从而阻止读取切换。这是刻意的防复活设计。

### 5.5 项目 / 任务 / 打卡任务删除

- 删除项目：只删除项目树，写 `project` tombstone；历史记录不删，Sidecar 不动；
- 删除任务：项目树变化，历史记录保留；Sidecar 不动；
- 删除打卡任务：按现有逻辑同时处理 `checkinTask` 和关联 `checkinRecord` tombstone；Sidecar 跟随 `checkinRecords` 数组变化做软删除；
- 删除复盘：写 `review` tombstone，Sidecar 软删除。

### 5.6 为什么 P2-A 没有单独的 `pf_tombstones` 表

- Sidecar 的 `deleted_at` 本身就是行级 tombstone；
- 删除后保留整行，恢复时可以直接把 `deleted_at` 清空，不需要再从别处拼回 payload；
- JSONB 的 `planflowMeta.tombstones` 仍是 P2-A 的权威删除记录，Sidecar 只是镜像；
- `project`、`checkinTask` 这类 tombstone 不对应四张历史表，继续留在 JSONB 即可；
- 若后续阶段把历史移出 JSONB，再评估是否增加独立 tombstone 表。P2-A 不提前引入第三份删除状态。

这样做的代价是：软删除行会占用空间，P2-A 不做物理清理。P2-A 接受这个代价，换取恢复能力和防复活能力；物理清理推迟到有备份/恢复流程之后。

---

## 6. 双写事务流程

### 6.1 保存流程

```text
客户端
  └─ supabase.rpc('save_user_projects', { p_projects, p_base_version })
       │
       ▼
PostgreSQL 事务开始
  ├─ INSERT ... ON CONFLICT DO NOTHING
  │    └─ 成功：AFTER INSERT 触发器
  ├─ 或 UPDATE ... WHERE version = p_base_version
  │    ├─ 成功：BEFORE touch 触发器递增 version
  │    └─ 失败：不写 Sidecar，返回 saved=false + 当前 JSONB
  │
  ├─ AFTER UPDATE OF projects 触发器 planflow_sync_history
  │    ├─ 若 sync_enabled=false：跳过
  │    ├─ 比较 old/new 的四类历史数组和 tombstones
  │    ├─ 无变化：直接返回（普通任务编辑不写 Sidecar）
  │    ├─ 只处理发生变化的 kind
  │    ├─ 只 UPSERT 新增/内容变化/恢复/tombstone 状态变化的记录
  │    ├─ 对确认被移除的记录 SET deleted_at=now()
  │    └─ tombstone 命中的记录保持/置为 deleted_at=now()
  │
  └─ 返回 saved=true + 新 version
       │
       ├─ 任一步失败：整个事务回滚，JSONB 和 Sidecar 都不变
       └─ 客户端收到错误：保留本地草稿，按现有重试/冲突流程处理
```

### 6.2 为什么这是真正的原子双写

- 触发器与 `user_projects` 的 INSERT/UPDATE 在同一个 PostgreSQL 事务；
- 触发器抛错会让 `save_user_projects` 整条语句失败，JSONB 更新也回滚；
- 不存在“JSONB 已提交、Sidecar 未提交”的中间状态；
- 客户端没有第二次写入请求，因此也不存在客户端伪造原子性的问题。

### 6.3 并发控制

现有 CAS 保留不变：

```sql
update user_projects
   set projects = p_projects
 where user_id = auth.uid()
   and version = p_base_version;
```

- 只有 CAS 成功的那个事务会触发 Sidecar 同步；
- 失败方拿到当前远端 JSONB，走现有三方合并，再重新保存；
- 不会出现两个客户端各自写一半 Sidecar 的情况；
- Sidecar 不需要独立的 `version` 列：它始终镜像某个已提交的 JSONB 版本。

触发器已改为增量同步：

- 普通任务/阶段编辑不改变历史数组和 tombstones 时直接返回，Sidecar 零行写入；
- 新增一条记录只 UPSERT 该记录；
- 修改一条记录只 UPSERT 该记录；
- 删除一条记录只对该记录 SET `deleted_at`；
- 恢复一条记录只 UPSERT 该记录并清空 `deleted_at`；
- tombstone 变化只影响对应记录的删除状态，不再全量重写；
- tombstone map 只包含四类历史；`project`/`checkinTask` tombstone 不会触发历史 Sidecar 扫描；
- 历史 tombstone 变化目前会触发四类扫描，但只对状态变化的记录写行；若 10,000 条基准超过门槛，再按 kind 拆分 tombstone map。

旧数组缺少某个历史 key 时按“未知”处理，不执行该 kind 的缺失软删除，避免旧客户端省略字段导致误删。完整的逐项量化见 `docs/p2-sidecar-b-precheck.md`。

注意：这是**写增量**，不是零扫描。为了判断哪条记录变化，仍需构建该 kind 的 old/new map 并扫描活跃行做缺失软删除；新增一条记录仍是 O(N_kind) 的读/比较，但写入从 N 降到 1。

---

## 7. 幂等与重试

| 场景 | 结果 |
|---|---|
| 同一份 JSONB 重复保存 | `UPSERT` 按 `(user_id, record_id)` 覆盖同样内容，不产生重复行 |
| 网络超时，但服务端已提交，客户端用旧 base 重试 | CAS 失败，返回 `saved=false` 和当前 JSONB；Sidecar 已在第一次提交时同步；客户端合并后重试 |
| 网络超时，服务端未提交，客户端重试 | 第一次无副作用；第二次 CAS 成功并同步一次 |
| 重复调用 `pf_backfill_history` | 全量 UPSERT + 缺失软删除，结果幂等 |
| 同一用户多设备同时保存 | CAS 串行化；胜者同步，败者冲突合并后再同步 |
| 客户端重复发送同一批历史记录 | 主键 UPSERT，不重复、不丢失 |

P2-A 不需要额外的“请求去重表”。记录 ID 是稳定的，Sidecar 写入是覆盖式 UPSERT；CAS 负责版本串行化。

---

## 8. 迁移与旧客户端兼容

### 8.1 迁移步骤

```text
[1] 审核并执行 SQL 草案（本轮不执行）
      │
      ▼
[2] 触发器上线
      │  之后所有 save_user_projects 写入自动镜像
      ▼
[3] 回填现有用户
      ├─ ≤1,000 条：客户端登录后调用 pf_backfill_history()
      ├─ 或 owner 执行 pf_backfill_all_users()（低峰窗口）
      └─ >1,000 条：必须先分批/版本感知回填，或暂停写入的维护窗口
      │
      ▼
[4] 调用 pf_verify_history()
      ├─ 通过：写入 verified_at
      └─ 不通过：清空 verified_at，保持 read_source='jsonb'，修复后重试
      │
      ▼
[5] 影子读：新客户端拉取 Sidecar，与 JSONB 对比，但仍使用 JSONB
      │
      ▼
[6] 逐用户切换 read_source='sidecar'
      │  客户端读取 Sidecar，失败/不完整自动回退 JSONB
      ▼
[7] 观察期后再讨论“JSONB 不再保存历史”（后续阶段，不在 P2-A）
```

### 8.2 旧客户端兼容

- 旧客户端继续调用 `save_user_projects`，完全不需要改代码；
- 触发器会同步它们写入的历史；
- 旧客户端继续从 JSONB 读取，看到的仍是完整历史；
- 新客户端在 P2-A 也可以继续从 JSONB 读取；
- 如果旧客户端的 JSONB 缺少某个历史 key，增量触发器按“未知”处理，不做该类的缺失软删除，避免把 Sidecar 中仍有效的数据误删；这类情况由 `pf_verify_history` 报差异并阻止读取切换；
- 如果新 JSONB 整个缺少某个历史 key，该 kind 直接跳过，不按空数组处理；同样是保守策略，由 verify 报告；
- 因此 P2-A 的部署不要求“所有设备同时升级”。

### 8.3 回填规则

- 只回填 JSONB 中实际存在的四类数组；
- 数组键不存在时跳过该类型，不把“缺失”误判成“用户删光了”；
- 数组存在但为空时，表示该类型没有记录，Sidecar 对应类型全部软删除；
- 回填是覆盖式 UPSERT，不生成新 ID；
- 回填不修改 `user_projects`，不递增 version，不触发 JSONB 变更；
- 回填先用 `SELECT ... FOR UPDATE` 锁住该用户的 `user_projects` 行，避免“读到旧 JSONB → 并发保存写入新数据 → 回填用旧快照覆盖 Sidecar”的竞态；并发保存会等待回填事务结束，读取/校验的 `FOR SHARE` 也会等待；
- 批量回填逐用户锁行，但整个函数是一个事务，已处理的用户行锁会一直持有到提交；用户多时会累积锁，建议在低峰维护窗口执行，或改为每用户独立调用；
- **当前 `pf_backfill_history` 是单事务全量回填**：一次处理该用户全部历史，期间一直持有 `user_projects` 行锁。100～1,000 条可以接受；5,000～10,000 条存在长事务、WAL 膨胀、`statement_timeout` 和保存被阻塞的风险；
- 回填中断时整个事务回滚，不会留下半套 Sidecar，也不会写 `backfilled_at`；重试会从头开始，幂等但**不能断点续跑**；
- 进入 B 轮前，5,000 条以上必须改为“分批 + 版本感知”的回填：每批按 kind/record_id 键集分页，批间提交；写入前检查 Sidecar 行 `updated_at < batch_started_at`，避免覆盖批间发生的保存；最终再跑一次 `pf_verify_history`。具体验收见 B 轮前置审查文档。

---

## 9. 读取切换与回退

### 9.1 读取接口

`pf_get_history()` 返回：

```json
{
  "ready": true,
  "readSource": "jsonb",
  "verifiedAt": "2026-12-04T...",
  "timeEntries": [],
  "focusSessions": [],
  "checkinRecords": [],
  "reviews": []
}
```

客户端只接受当前用户的数据；RPC 内部使用 `auth.uid()`，不接受 `user_id` 参数。

### 9.2 读取阶段

| 阶段 | `read_source` | 客户端行为 |
|---|---|---|
| R0 双写观察 | `jsonb` | 完全按现有 JSONB 读取；Sidecar 只写不读 |
| R1 影子读 | `jsonb` | 额外拉 Sidecar，对比数量和 ID；仍然使用 JSONB |
| R2 Sidecar 主读 | `sidecar` | 使用 Sidecar 四类数组；任一异常回退 JSONB |
| R3 移除 JSONB 历史 | 后续阶段 | 不在 P2-A 设计/实施范围内 |

`read_source` 的切换由数据库所有者按用户执行受控 SQL（例如 `update pf_sidecar_state set read_source='sidecar', updated_at=now() where user_id=...`），不开放给客户端自行切换。客户端只能读取状态并在不满足条件时回退。

### 9.3 回退条件

以下任一条件成立，客户端必须回退到 JSONB 历史数组：

- `pf_get_history` 网络错误、超时、RPC 不存在；
- `ready !== true`；
- `readSource !== 'sidecar'`；
- Sidecar 主读阶段 `verifiedAt` 为空；
- 返回的四类数组不是数组；
- P2-A 期间 Sidecar 数量/ID 集合与 JSONB 历史不一致；
- 记录中出现 JSONB tombstone 已删除的 ID。

回退时：

1. 使用 JSONB 的 `timeEntries/focusSessions/checkinRecords/reviews`；
2. 继续用 JSONB tombstone 过滤；
3. 不把回退结果写回 Sidecar（避免客户端制造第二套写入）；
4. 可提示用户“历史数据正在校验”，但不阻塞主流程；
5. 记录错误供后续诊断，不自动删除任何数据。

读取决策流程：

```text
调用 pf_get_history
  │
  ├─ RPC 错误 / 超时
  │     └─ 使用 JSONB 四类历史
  │
  ├─ ready=false
  │     └─ 使用 JSONB 四类历史
  │
  ├─ readSource='jsonb'
  │     └─ 使用 JSONB 四类历史（影子读阶段）
  │
  ├─ readSource='sidecar'
  │     ├─ verifiedAt 为空
  │     │     └─ 使用 JSONB
  │     ├─ 四类数组格式非法
  │     │     └─ 使用 JSONB
  │     ├─ P2-A 期间数量/ID/秒数与 JSONB 不一致
  │     │     ├─ 使用 JSONB
  │     │     └─ 触发一次 pf_backfill_history，下次再校验
  │     └─ 全部通过
  │           └─ 用 Sidecar 四类数组替换
  │              （tombstones 仍来自 JSONB，随后 normalize）
  │
  └─ 无论走哪条分支，都不删除、不覆盖本地草稿
```

### 9.4 Realtime

- P2-A 不把四张 Sidecar 表加入 Realtime publication；
- 继续订阅 `user_projects` 的 `UPDATE`；
- 每次成功保存都会更新 `user_projects` 行（version/updated_at），因此 Sidecar 变化一定有对应信号；
- 收到信号后：
  - `read_source='jsonb'`：按现有逻辑整份替换/合并；
  - `read_source='sidecar'`：重新拉取 `pf_get_history`，再按第 9.3 节校验和回退。

这样避免 Sidecar 表 Realtime 事件的权限、顺序和重复推送问题。

### 9.5 读取合并

Sidecar 只替换四类历史数组；其他字段继续来自 JSONB：

```text
remote JSONB projects
  └─ 找到 __planflow_meta__
       ├─ timeEntries      <- Sidecar
       ├─ focusSessions    <- Sidecar
       ├─ checkinRecords   <- Sidecar
       ├─ reviews          <- Sidecar
       ├─ tombstones       <- 仍来自 JSONB
       ├─ activeTimer      <- 仍来自 JSONB
       ├─ checkinTasks     <- 仍来自 JSONB
       └─ summaries        <- 仍来自 JSONB
```

合并后仍执行现有 `normalizeProjects`、tombstone 过滤和三方合并逻辑。

---

## 10. 一致性校验

### 10.1 校验 RPC

`pf_verify_history()` 对当前用户比较 JSONB 与 Sidecar：

| 检查项 | 规则 |
|---|---|
| 记录数 | 四类分别比较 `jsonb_array_length` 与 `count(*) where deleted_at is null` |
| ID 集合 | JSONB ID 集合必须等于 Sidecar 活跃 ID 集合；分别返回缺失/多余 ID |
| 完整内容 | 同一 ID 的 `payload` 必须与 JSONB 元素完全相等（`is distinct from`），不能只比条数 |
| 计时秒数 | JSONB `sum(seconds)` 必须等于 Sidecar `sum(payload->>'seconds')` |
| 打卡数据 | 记录数、去重日期数、去重 `taskId+date` 数一致 |
| 复盘记录 | ID 集合一致，`weekStart` 分布一致，`payload` 完整内容一致 |
| tombstone 冲突 | JSONB tombstone 命中的 ID 不应出现在活跃 Sidecar 行中 |

通过后写入 `pf_sidecar_state.verified_at`；不通过时清空 `verified_at`，防止旧的校验成功状态在数据漂移后仍被读取切换信任，并返回差异。

校验开始时对当前用户的 `user_projects` 行取 `FOR SHARE` 锁，保证“JSONB 快照”和“Sidecar 快照”来自同一个已提交事务边界；并发保存会等待校验结束，避免把正常在途写入误报为不一致。读取 RPC 也做同样的行锁，防止状态行和 Sidecar 数据来自不同提交。

payload 比对和 tombstone 冲突检查使用 JSONB map（`jsonb_object_agg`）而不是“Sidecar 行 × JSONB 元素”的交叉连接，避免 10,000 条级别出现 N×N 比较。

### 10.2 客户端轻量校验

P2-A 期间 JSONB 仍有完整历史，客户端可以在切换前做低成本校验：

- 四类数组长度是否与 Sidecar 返回长度一致；
- ID 集合是否一致；
- 计时 `seconds` 总和是否一致。

发现不一致：

- 不切换到 Sidecar；
- 保持 JSONB 读取；
- 调用一次 `pf_backfill_history()` 尝试修复；
- 再次校验仍失败则停止切换，等待人工处理。

### 10.3 为什么不能只比“总数”

总数相同但 ID 不同的情况必须能被发现，所以校验必须包含 ID 集合、秒数、打卡日期和复盘周起始日。只比条数会漏掉“删一条、多一条”的错误。

---

## 11. 回滚

### 11.1 回滚不是一个开关

回滚要分场景：

| 场景 | 处理 |
|---|---|
| Sidecar 写入出错 | 事务已经整体回滚，JSONB 未变；客户端重试或保留草稿；无需数据修复 |
| 触发器性能/逻辑异常 | 设 `sync_enabled=false` 暂停 Sidecar 写入；`read_source` 保持/改回 `jsonb`；JSONB 仍完整；修复后重新回填 |
| 回填失败 | `backfilled_at` 不写；读取继续 JSONB；可重复回填 |
| 读取切换后发现数据异常 | 客户端立即回退；服务端把 `read_source` 改回 `jsonb`；不影响新写入 |
| 切换后回滚 | P2-A 期间 JSONB 仍是完整文档，直接切回 JSONB 即可；期间新数据也双写进了 JSONB，不会丢 |
| 永久清理后回滚 | P2-A 不执行物理清理；未来若清理软删除行，只能从备份恢复，因此清理必须最后做且需 owner-only 工具 |
| 后续阶段已把历史移出 JSONB | **不能直接切回**；需要先把 Sidecar 活跃记录回填到 JSONB 的 `planflowMeta`，再切换；该回填 RPC 属于后续阶段，P2-A 不实现 |

### 11.2 回滚后新数据怎么办

- P2-A 的双写意味着：无论读取用 JSONB 还是 Sidecar，新写入都已经同时进入 JSONB 和 Sidecar；
- 因此从 Sidecar 主读切回 JSONB，不需要“补写新数据”；
- 只有后续阶段真正停止写 JSONB 历史后，才需要单独的反向回填；这也是 P2-A 不删除 JSONB 历史的原因。

### 11.3 紧急停用顺序

```text
发现 Sidecar 异常
  ├─ 1. 客户端/服务端停止使用 Sidecar 读（read_source='jsonb'）
  ├─ 2. 必要时 sync_enabled=false，停止镜像写入
  ├─ 3. 保留 Sidecar 表，不 DROP、不清空
  ├─ 4. 导出 JSONB 备份
  ├─ 5. 修复触发器/数据
  ├─ 6. 重新 backfill + verify
  └─ 7. 再逐用户切回 sidecar
```

---

## 12. 安全设计

### 12.1 权限模型

- 四张 Sidecar 表和 `pf_sidecar_state` 开启 RLS；
- 策略统一为 `auth.uid() = user_id`；
- 撤销 `public/anon/authenticated` 的直接表权限；
- 客户端只通过 `SECURITY DEFINER` RPC 访问；
- 触发器函数也使用 `SECURITY DEFINER`，只使用 `new.user_id`，不接受客户端参数；
- 所有 `SECURITY DEFINER` 函数固定 `set search_path`（`public` 或 `pg_catalog`），不使用动态 SQL；
- 所有面向用户的 RPC 内部取 `auth.uid()`，**不提供 `p_user_id` 参数**；
- `pf_backfill_all_users()` 只允许数据库所有者执行，撤销 authenticated 权限；
- P2-A 不提供物理清理 RPC，避免删除服务端唯一副本；
- 不使用 `service_role`，不把 secret key 写入前端或仓库。

这些 `SECURITY DEFINER` 函数必须由 Sidecar 表的 owner（Supabase SQL Editor 中的 `postgres`）创建。普通 `authenticated` 角色创建的 definer 函数不会自动绕过 RLS，触发器写入会失败。迁移时不要切换执行角色。

### 12.2 函数权限

| 函数 | 调用者 | 权限 |
|---|---|---|
| `pf_reconcile_history` | 回填/INSERT 回退内部 | 不对客户端授权 |
| `pf_sync_history_incremental` | UPDATE 触发器内部 | 不对客户端授权 |
| `pf_sync_history_trigger` | 触发器 | 不对客户端授权 |
| `pf_backfill_history` | 登录用户 | `authenticated` |
| `pf_get_history` | 登录用户 | `authenticated` |
| `pf_verify_history` | 登录用户/测试 | `authenticated` |
| `pf_backfill_all_users` | 数据库所有者 | 不对 `authenticated` 授权 |
| 物理清理 | 后续阶段 | P2-A 不提供函数/RPC |

### 12.3 索引

- `(user_id, record_date desc)`：按时间读取；
- `(user_id, deleted_at)`：过滤软删除；
- 主键 `(user_id, record_id)`：幂等 UPSERT 和按 ID 查找；
- 不建 `payload` 的 GIN 索引，P2-A 不做服务端全文/字段搜索。

### 12.4 不纳入 Realtime 的表

Sidecar 表不加入 `supabase_realtime` publication，减少权限面和事件竞争；变更信号继续由 `user_projects` 提供。

---

## 13. 失败场景与恢复

| 场景 | 检测方式 | 数据状态 | 恢复 |
|---|---|---|---|
| Sidecar UPSERT 失败 | RPC 返回错误 | 整个事务回滚，JSONB 未提交 | 客户端保留草稿，重试 |
| 触发器超时 | RPC 超时/数据库日志 | 事务回滚 | 缩小批量、检查索引、重试 |
| 回填中途失败 | RPC 错误，`backfilled_at` 为空 | 单个回填函数的写入随事务回滚，不保留半套 Sidecar | 重跑回填；幂等但需从头开始 |
| 读取 RPC 失败 | 客户端 catch | JSONB 完整 | 回退 JSONB |
| 读取数量/ID 不一致 | 客户端轻量校验 / verify | Sidecar 可能过期 | 回退 JSONB；回填；再验证 |
| CAS 冲突 | `saved=false` | Sidecar 未写 | 现有三方合并后重试 |
| 提交后网络超时 | 客户端超时 | JSONB 和 Sidecar 已提交 | 用旧 base 重试会得到冲突；合并即可，不重复 |
| 旧客户端写入 | 触发器自动同步 | Sidecar 与 JSONB 一致 | 无需处理 |
| 旧 JSONB 缺少 history key | verify 报差异 | 该 kind 不做缺失软删除，Sidecar 可能保留孤儿 | 保持 JSONB 读；回填/人工修复 |
| 复制记录 tombstone | `copiedFrom` 命中 | Sidecar 置删除 | 保留 tombstone；恢复时显式释放 |
| 永久清理后旧设备复活 | 旧设备 base 较旧 | CAS 通常阻止 | 若 tombstone 已过期，只能依赖备份/人工核对 |
| Sidecar 表未创建/RPC 不存在 | 客户端 RPC 错误 | JSONB 完整 | 回退 JSONB；提示执行迁移 |
| `sync_enabled=false` 忘记恢复 | 状态表显示 | Sidecar 逐渐过期 | 回填 + verify 后再开启读取 |

---

## 14. 测试与验收计划

### 14.1 SQL / 数据库层（待审核后在 staging 执行）

1. 建表、索引、RLS、策略存在；
2. `anon` 无法执行任何 Sidecar RPC；
3. 用户 A 不能读取/写入用户 B 的 Sidecar；
4. 首次保存触发四类 UPSERT；
5. 新增一条记录只写 1 行；
6. 修改一条记录只写 1 行；
7. 删除一条记录只软删除 1 行；
8. 恢复一条记录只 UPSERT 1 行；
9. 普通任务编辑 Sidecar 写入 0 行；
10. 旧数组缺少某类 key 时，不做该类缺失软删除；
11. 删除记录 + tombstone 后 `deleted_at` 非空，读取不返回；
12. 恢复记录并释放 tombstone 后 `deleted_at` 清空；
13. 复制记录 `copiedFrom` 被 tombstone 时不会复活；
14. 重复保存/重复回填不产生重复行；
15. CAS 冲突不写 Sidecar；
16. 旧 `save_user_projects` 直接写入也会同步；
17. `pf_get_history` 只返回当前用户活跃记录；
18. `pf_verify_history` 在数量、ID、秒数、打卡日期、复盘 ID、payload 一致时返回 `ok=true`；
19. 人为制造一条缺失/多余/内容不同记录，verify 返回差异并清空/不写 `verified_at`；
20. P2-A 没有物理清理 RPC，`authenticated` 无法物理删除 Sidecar 行；
21. 事务失败回滚测试：在 staging 临时加一个 Sidecar 约束使插入失败，确认 `user_projects` 也未更新；测试后删除约束；
22. 性能：100 / 1,000 / 5,000 / 10,000 条历史记录的单次新增、修改、删除、恢复、普通任务编辑、回填、读取耗时与写入行数。

### 14.2 前端单元测试

- Sidecar 返回完整时正确替换四类数组；
- Sidecar 返回空/缺失/非法字段时回退 JSONB；
- Sidecar 数量与 JSONB 不一致时回退；
- RPC 超时/错误时回退；
- tombstone 过滤仍然生效；
- Sidecar 记录不会覆盖 `activeTimer/checkinTasks/summaries`。

### 14.3 Mock E2E

- 影子读：Sidecar 数据与 JSONB 一致时 UI 无变化；
- Sidecar RPC 报错：页面仍显示 JSONB 历史；
- Sidecar 少一条：页面回退且不丢记录；
- 删除/恢复/清理后刷新，Sidecar 与 JSONB 状态一致；
- 390px 移动端历史页不回归。

### 14.4 真实 Supabase 验收

只使用专用测试账号和测试项目，不使用 `service_role`，不操作生产数据：

1. 在测试项目执行审核后的 SQL；
2. 账号 A 登录，保存包含计时/专注/打卡/复盘的数据；
3. 通过 `pf_get_history` 和 `pf_verify_history` 验证；
4. 账号 B 登录，确认读不到 A 的数据；
5. 用旧 RPC 写入一次，确认触发器同步；
6. 模拟冲突：两个浏览器同时保存，确认 CAS 与 Sidecar 最终一致；
7. 模拟离线恢复/刷新，确认回退路径；
8. 删除、恢复、清理后再次 verify；
9. 观察 Realtime 更新是否能触发 Sidecar 重读；
10. 记录真实网络延迟和 RPC 耗时。

### 14.5 通过标准

- `pf_verify_history` 四类记录数、ID 集合、计时秒数、打卡日期、复盘 ID 全部一致；
- 任一 Sidecar 读取异常都能回退 JSONB；
- 旧客户端写入不丢历史；
- RLS 双账号隔离通过；
- 双写事务失败测试确认 JSONB 也回滚；
- 未执行任何生产数据修改。

---

## 15. 对现有源码的影响清单

### 15.1 本轮

**无 `src/` 改动。** 只新增：

- `supabase/p2_sidecar_draft.sql`（待审核、未执行）
- `docs/p2-sidecar-design.md`（本文件）

现有 `save_user_projects`、`commitProjectsTransaction`、`flushCloud`、`loadCloud`、`resumeSync` 均不改。

### 15.2 后续读取切换阶段（不在本轮实施）

| 文件/位置 | 预期改动 |
|---|---|
| `src/App.tsx` `continueCloudLoad` | JSONB 加载后按 `read_source` 拉 Sidecar，合并/回退 |
| `src/App.tsx` `resumeSync` / Realtime 回调 | Sidecar 主读时重新拉取历史；失败回退 |
| `src/App.tsx` `applyCloudSnapshot` | 支持合并后的四类历史数组；`persistAck`/草稿必须保存合并后的完整 JSONB，避免下次合并的 base 缺历史 |
| `src/App.tsx` `flushCloud` | 不需要改写入协议；仍调用 `save_user_projects` |
| 新增 `src/lib/sidecar.ts` | `getHistory`、`backfillHistory`、`verifyHistory`、合并/回退判定 |
| `src/types.ts` | 可选增加 Sidecar 状态/响应类型 |
| `src/normalize.ts` | 确保合并后的 `PlanMeta` 仍被完整归一化 |
| `src/merge.ts` / `src/lib/tombstones.ts` | 继续用 JSONB tombstone 过滤 Sidecar 返回记录 |
| `tests/unit.test.mjs` | Sidecar 合并/回退用例 |
| `tests/e2e/` | Mock RPC 影子读、回退、清理后一致性 |
| `tests/e2e/real_supabase.py` | 双账号 RLS、旧 RPC 兼容、verify、冲突 |
| `tests/README.md` | 增加 P2 测试说明 |

### 15.3 不改的内容

- 不引入 Tailwind / shadcn/ui / Recharts / FullCalendar / IndexedDB；
- 不改页面路由方式；
- 不改项目/阶段/任务数据结构；
- 不做 P3 关系化；
- 不引入 service_role；
- 不改变现有 tombstone 180 天/5000 条规则。

---

## 16. 待确认项

在写任何业务迁移代码或执行 SQL 前，需要确认：

1. 是否接受“数据库触发器派生 Sidecar”作为 P2-A 的双写方式；
2. 是否接受 P2-A 期间 JSONB 继续保留完整历史；
3. 是否接受 Sidecar 表只存 `payload jsonb + record_date`，不拆字段；
4. 是否接受 `read_source` 默认 `jsonb`、逐用户切换；
5. 是否接受 P2-A 不提供物理清理，软删除行继续保留；
6. 是否接受 P3 继续暂缓。

确认后再进入：SQL 审核 → staging 执行 → 回填/校验 → 影子读 → 读取切换。当前未执行任何 SQL，未修改真实 Supabase，未 commit/push。

---

## 17. 已知边界与风险

1. **P2-A 不会减小 JSONB 体积。** 历史仍完整保存在 JSONB，Sidecar 只是镜像；真正的体积收益要等到后续阶段停止写 JSONB 历史。
2. **增量触发器仍有读取和比较成本。** 普通任务编辑 Sidecar 写入为 0，但仍要比较历史数组/tombstones；历史变化时只写变化记录，例外是旧数组缺少 key 时的首次该类同步。
3. **读取切换尚未实现。** 本文件只定义客户端应如何合并/回退；`src/` 没有 Sidecar 读取代码，不能把本设计当成已上线功能。
4. **tombstone 过期边界。** 180 天后旧设备仍可能复活已删除记录；P2-A 不改变现有策略。
5. **SQL 未执行、未验证。** 草案中的语法、RLS、触发器行为和性能都没有在真实 Supabase 上运行过；执行前必须先在独立测试项目审核和演练。
6. **Sidecar 不是新的权威源。** P2-A 期间唯一权威仍是 `user_projects.projects`；任何“直接写 Sidecar 再改 JSONB”的新代码都不符合本设计。
7. **回填仍是单事务。** 5,000～10,000 条历史时存在长事务、锁等待和超时风险；进入 B 轮前必须完成分批/版本感知回填或明确维护窗口。
