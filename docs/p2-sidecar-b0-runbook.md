# PlanFlow P2-B0 Staging 验证 Runbook

> **PAUSED（2026-12-04）**：P2 Sidecar 路线已暂停，包括 B0、正式 B 轮、SQL 执行、staging 和读取切换。本文档仅作历史设计参考，不得据此执行 SQL 或修改线上数据。重启条件见 [`docs/technical-roadmap.md`](technical-roadmap.md)。

- 日期：2026-12-04
- 状态：**PAUSED（2026-12-04）**；原准备稿保留；未执行 SQL，未连接任何 Supabase 项目，未修改 `src/`，未 commit/push
- 适用阶段：P2-B0，仅独立 Supabase staging 验证，不进入正式 B 轮
- 关联文件：
  - [`docs/p2-sidecar-design.md`](p2-sidecar-design.md)
  - [`docs/p2-sidecar-b-precheck.md`](p2-sidecar-b-precheck.md)
  - [`supabase/p2_sidecar_draft.sql`](../supabase/p2_sidecar_draft.sql)

> 重要：设计审查通过 ≠ SQL 已经在数据库验证。当前 SQL 仍是未执行草案，语法、RLS、触发器权限、性能和回滚都必须在独立 staging 项目实测。

---

## 0. 结论摘要

### 当前是否具备开始 staging 执行的条件

**不具备“立即执行 SQL/写入测试数据”的条件；具备进入 B0 预检和环境搭建的条件。**

已经具备：

- 设计、SQL 草案、风险审查和测试矩阵已齐备；
- SQL 对象、函数调用、字段和权限在静态层面基本一致；
- 已明确禁止的事项和测试数据隔离方案。

尚未具备：

- SQL 未在数据库执行，语法/RLS/触发器权限未验证；
- 5,000～10,000 条回填仍是单事务，未实现分批/版本感知；
- 当前仓库没有 Sidecar B0 测试脚本和数据生成器；
- 尚未确认 staging 项目、测试账号、owner 权限和备份位置；
- 未获得执行 DDL、写入测试数据、回填和清理的明确授权。

### 必须由你明确授权后才能执行

以下操作**全部**需要逐项授权，不能因为本 runbook 存在就视为已授权：

1. 连接任何 Supabase 项目（包括 staging）；
2. 在 staging 执行 `p2_sidecar_draft.sql` 的任何部分；
3. 在 staging 创建/修改测试用户或写入 `user_projects` 测试数据；
4. 运行 `pf_backfill_history`、`pf_backfill_all_users`；
5. 删除/清空 Sidecar 行、删除测试用户、DROP Sidecar 对象；
6. 修改 `sync_enabled`、`read_source` 或执行任何读取切换；
7. 任何 commit/push。

**生产项目永远不在 B0 范围内。**

---

## 1. 范围与硬性禁止事项

### 1.1 本轮范围

- 独立 Supabase staging 项目的验证准备；
- SQL 执行顺序、依赖、风险与回滚设计；
- 100 / 1,000 / 5,000 / 10,000 条测试数据方案；
- 增量同步、回填、读取协议、RLS、失败恢复测试设计；
- 性能指标、验收阈值和人工确认清单。

### 1.2 禁止事项

- 不连接、不修改任何真实 Supabase 项目；
- 不执行 SQL、不运行迁移、不写入真实数据；
- 不修改 `src/` 业务代码；
- 不切换 Sidecar 读取路径；
- 不删除 JSONB 历史数据；
- 不 commit、不 push；

说明：B0 的 DDL 和回填不删除任何 JSONB 历史；F5/F6/F10 只在**专用测试用户**的测试 fixture 中移除/恢复记录，用于验证触发器行为，不触碰真实用户或非测试用户的历史。
- 不修改 `.env.example` 和现有工作区修改；
- 不使用 `service_role` 作为客户端 key；
- 不把 staging key、账号密码写入文档或仓库。

---

## 2. Staging 环境与权限

### 2.1 环境清单

| 项目 | 要求 |
|---|---|
| Supabase 项目 | **独立 staging 项目**，与生产完全分离；建议使用一次性测试项目 |
| 数据库 owner | 能在 SQL Editor 以 `postgres`/表 owner 执行 DDL 和 `SECURITY DEFINER` 函数 |
| 已应用迁移 | `user_projects`、`version`、`planflow_touch_row`、`save_user_projects` 已存在（phase 2） |
| 测试账号 A/B | 两个不同的 Auth 用户，仅用于 staging；可沿用 `PLANFLOW_TEST_EMAIL`/`PLANFLOW_TEST_EMAIL_2` 命名，但值必须是 staging 账号 |
| 客户端 key | anon/publishable key；**不得使用 service_role** |
| 本地测试环境 | Python 3.10+ 或 Node 20+；Playwright 可选；不得修改 `src/` |
| 备份位置 | staging 测试用户的 `user_projects` JSONB 导出文件；记录 hash/version |
| 本地密钥 | 使用本地未提交的 `.env.staging` 或 shell 变量；不要改 `.env.example`，不要提交任何 key |
| 监控 | owner 可查询 `pg_stat_*`、`pg_locks`；如启用 `pg_stat_statements` 更好 |

注意：`user_projects` 的现有权限（`authenticated` select/insert/update）是 phase 2 旧客户端兼容的一部分，**B0 不得修改**。本草案只撤销 `pf_*` Sidecar 表的直接权限；S7/S8 的“直接 DML 拒绝”只针对 Sidecar 表，不针对 `user_projects`。

### 2.2 权限矩阵

| 操作 | 所需角色 | 说明 |
|---|---|---|
| 执行 `p2_sidecar_draft.sql` | staging owner/postgres | 必须由表 owner 创建 `SECURITY DEFINER` 函数 |
| 查看/导出测试用户 JSONB | staging owner | 只导出测试用户；不要导出生产 |
| 创建/删除测试 Auth 用户 | staging admin | 仅 staging；不能用生产账号 |
| 调用 `save_user_projects` | authenticated A/B | 使用 anon key + 登录 token |
| 调用 `pf_get_history` / `pf_verify_history` | authenticated A/B | 只返回自己的数据 |
| 调用 `pf_backfill_history` | authenticated 测试用户 | 只回填自己；需要授权 |
| 调用 `pf_backfill_all_users` | staging owner | **不对 authenticated 授权** |
| 调用内部 `pf_reconcile_history` / `pf_sync_history_incremental` | 不应由客户端调用 | 权限撤销，测试应确认拒绝 |
| 读取 `pg_locks` / `pg_stat_*` | staging owner | 性能/锁等待采集 |
| 清理 Sidecar 对象 | staging owner | 明确授权后执行；不触碰 `user_projects` 表结构 |

### 2.3 环境预检（只读）

以下检查在获得 staging 授权后、执行任何 DDL 前运行：

```sql
-- 1. 当前执行角色
select current_user, session_user;

-- 2. 前置表/列
select to_regclass('public.user_projects') as user_projects;
select column_name, data_type
  from information_schema.columns
 where table_schema = 'public' and table_name = 'user_projects'
 order by ordinal_position;

-- 3. 前置 RPC/触发器
select proname, prosecdef, proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and proname in ('save_user_projects', 'planflow_touch_row');

select tgname, tgenabled
  from pg_trigger
 where tgrelid = 'public.user_projects'::regclass
   and not tgisinternal;

-- 4. 角色存在
select rolname from pg_roles where rolname in ('anon', 'authenticated');

-- 5. 是否已有 Sidecar 对象（预期为空）
select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and relname like 'pf_%';

select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and proname like 'pf_%';

-- 6. 基线行数与版本（不要输出项目内容）
select count(*) as rows, min(version) as min_version, max(version) as max_version
  from public.user_projects;
```

**STOP 条件：**

- `user_projects` 或 `save_user_projects` 不存在；
- 未确认 PostgREST/HTTP 请求体大小上限（10,000 条 JSONB 可能达到数 MB）；若请求体超限，必须记录为 B0 阻塞，不得把失败误判为 Sidecar 逻辑问题；
- 当前角色不是 staging owner/postgres；
- 已存在 `pf_%` 对象但不是本次准备创建的；
- 发现连接的是生产项目；
- 没有 staging 测试用户和备份；
- 没有明确授权。

---

## 3. 设计文档与 SQL 静态一致性核对

### 3.1 对象/调用图

```text
已有 phase 2:
  public.user_projects
  public.planflow_touch_row()
  public.save_user_projects(jsonb, bigint)

本草案新增:
  pf_time_entries / pf_focus_sessions / pf_checkin_records / pf_reviews
  pf_sidecar_state
      │
      ▼
  pf_safe_date(text)
      │
      ▼
  pf_reconcile_history(uuid, jsonb)          -- 全量，回填/INSERT/旧文档回退
      ├─ pf_backfill_history()               -- 当前用户回填
      ├─ pf_backfill_all_users()             -- owner-only 批量回填
      └─ pf_sync_history_incremental(uuid, jsonb, jsonb)
             │
             ▼
         pf_sync_history_trigger()
             │
             ▼
         trigger planflow_sync_history
         AFTER INSERT OR UPDATE OF projects ON public.user_projects

  pf_get_history()       -- 读取当前用户活跃 Sidecar
  pf_verify_history()    -- 当前用户 JSONB vs Sidecar 一致性
  物理清理 RPC          -- P2-A/P2-B0 不存在
```

### 3.2 一致性核对表

| 检查项 | 设计文档 | SQL 草案 | 结论 |
|---|---|---|---|
| 四类历史表 | `pf_time_entries` 等 | 同名四表 | 一致 |
| 状态表 | `pf_sidecar_state` | 同表 | 一致 |
| 主键 | `(user_id, record_id)` | 同名主键 | 一致 |
| `payload` | 完整历史对象 | `payload jsonb` | 一致 |
| `record_date` | 计时/专注/打卡/复盘各自来源 | `pf_safe_date` 对应字段 | 一致 |
| 软删除 | `deleted_at` | 同字段 | 一致 |
| tombstone | JSONB 权威 + Sidecar `deleted_at` | 同语义 | 一致 |
| 触发器 | AFTER INSERT/UPDATE OF projects | 同 | 一致 |
| 触发器调用 | 增量；INSERT 回退全量 | 调用 `pf_sync_history_incremental`，null old 回退 | 一致 |
| 全量函数 | 仅回填/INSERT/旧文档 | `pf_reconcile_history` | 一致 |
| 回填锁 | `FOR UPDATE` | 同 | 一致 |
| 读取锁 | `FOR SHARE` | `pf_get_history`/`pf_verify_history` | 一致 |
| RLS | `auth.uid() = user_id` | 同 | 一致 |
| 直接表权限 | 撤销 | `revoke all ... from public, anon, authenticated` | 一致 |
| 用户 RPC | 无 `p_user_id` | 同 | 一致 |
| owner 批量回填 | 不对 authenticated 授权 | `revoke all`，无 grant | 一致 |
| 物理清理 | P2-A/B0 不提供 | 函数已移除 | 一致 |
| 读取切换 | 未实现，默认 JSONB | `read_source` 默认 jsonb | 一致 |
| 验证 payload/tombstone | 使用 map | `jsonb_object_agg` map | 一致 |
| Realtime | 只保留 `user_projects` 信号 | 草案未改 publication | 一致 |

### 3.3 静态核对发现的缺口（不是已通过项）

1. **回填仍单事务**：设计允许 100～1,000 条直接回填；5,000～10,000 条要求分批/版本感知，但 SQL 草案没有分批函数。这是 B 轮阻塞项。
2. **SQL 未执行**：所有函数、触发器、RLS、权限、`begin/commit` 语法都没有数据库验证。
3. **owner 未显式设置**：SQL 没有 `ALTER FUNCTION ... OWNER TO`；必须由 staging 表 owner/postgres 执行，否则 `SECURITY DEFINER` 可能被 RLS 阻塞。
4. **表结构不可演进**：草案使用 `create table if not exists`，不会给旧表补列；B0 必须使用全新 staging 或先清理 Sidecar 对象。
5. **没有 B0 测试工具**：现有 `tests/e2e/real_supabase.py` 覆盖登录、RLS、Realtime、冲突、离线等，但不覆盖 Sidecar RPC、回填和写入行数。
6. **读取切换未实现**：B0 只能验证 `pf_get_history`/`pf_verify_history` 的服务端行为，不能验证 App 的读取回退路径。

**结论：静态字段/函数/权限核对未发现直接矛盾；SQL 仍未验证，且存在上述执行前缺口。**

### 3.4 当前 RPC/CAS/触发器与测试资产

| 资产 | 现状 | B0 关系 |
|---|---|---|
| `save_user_projects(jsonb, bigint)` | phase 2 CAS RPC；成功更新才触发 Sidecar；陈旧 base 返回 `saved=false` 和当前 JSONB | B0 必须复测 CAS 成功/失败、无重复 Sidecar |
| `planflow_touch_row` | BEFORE INSERT/UPDATE 递增 `version`/`updated_at` | B0 测版本变化；触发器不修改 version |
| `planflow_sync_history` | 本草案新增 AFTER INSERT/UPDATE OF projects | B0 测触发器存在、权限、增量行为 |
| `tests/unit.test.mjs` | 覆盖 normalize、tombstone、summaries、cleanup 等纯逻辑 | 不覆盖 SQL/RLS/触发器 |
| `tests/e2e/real_supabase.py` | 覆盖双账号 RLS、Realtime、冲突、离线、复盘/打卡/计时同步 | **不覆盖 Sidecar RPC、回填、写入行数、锁等待** |
| `tests/e2e/phase*.py` | Mock/local 回归 | 不连接真实 Supabase |
| B0 harness | **尚不存在** | 需要新增测试脚本/数据生成器，但不得改 `src/` |

现有 `real_supabase.py` 可以作为登录、双账号、CAS 冲突、Realtime 的参考，但 B0 需要独立的 Sidecar staging harness。该 harness 属于后续工作，本轮不创建。

### 3.5 本轮静态核对发现并修订的点

- `pf_verify_history` 原先只在成功时写 `verified_at`，失败时不会清空旧的“已验证”状态；如果数据随后漂移，读取切换可能信任过期状态。草案已改为 **失败时清空 `verified_at`**，B0 的 R5 必须验证这一点。
- 该修订仍只是 SQL 草案修改，**没有执行验证**。

---

## 4. SQL 执行顺序、依赖与风险

### 4.1 前置依赖

在 staging 执行草案前必须存在：

- `auth.users`；
- `public.user_projects(user_id, projects, version, updated_at)`；
- `public.planflow_touch_row()` 和触发器；
- `public.save_user_projects(jsonb, bigint)`；
- 角色 `anon`、`authenticated`；
- `auth.uid()` 可用；
- 无同名 `pf_%` 对象（或已完成显式清理）。

### 4.2 执行顺序

SQL 草案必须作为一个整体事务执行，顺序如下：

```text
[0] 只读预检（第 2.3 节）
      │
[1] begin;
      │
[2] create pf_time_entries / pf_focus_sessions /
    pf_checkin_records / pf_reviews / pf_sidecar_state
      │
[3] create indexes
      │
[4] enable RLS + create policies
      │
[5] revoke direct table privileges
      │
[6] create pf_safe_date
      │
[7] create pf_reconcile_history
      │
[8] create pf_sync_history_incremental
      │
[9] create pf_sync_history_trigger
      │
[10] drop/create trigger planflow_sync_history
      │
[11] create pf_backfill_history
      │
[12] create pf_backfill_all_users
      │
[13] create pf_get_history
      │
[14] create pf_verify_history
      │
[15] commit;
```

不要在 SQL Editor 中逐段执行。原因：`drop trigger` 与 `create trigger` 之间如果失败，可能暂时没有 Sidecar 触发器；分步提交还可能留下半套对象。

### 4.3 不可逆/高风险操作

| 操作 | 风险 | 处理 |
|---|---|---|
| `drop trigger if exists planflow_sync_history` | 若后续创建失败，触发器丢失 | 必须整段在事务内；失败 `rollback` |
| `create or replace function` | 覆盖同名函数行为 | 确认 staging 无同名旧函数；保留 SQL 文件版本 |
| `revoke all on table ...` | 新表权限被收紧 | 只对新建 `pf_*` 表；不要对 `user_projects` 做 |
| `enable row level security` | 新表访问受限 | 新表；函数 definer 访问 |
| `create trigger` on `user_projects` | 短暂锁表；影响保存 | staging 低峰；事务回滚可撤销 |
| `create index` | 非 CONCURRENTLY，会锁新表 | 新表，影响小 |
| `pf_backfill_history` | 长事务、行锁、读取/保存等待 | 不包含在 DDL 中；单独授权、单独测试 |
| `pf_backfill_all_users` | 一事务锁定所有已处理用户 | 只允许 owner，低峰，优先改成每用户/分批 |
| `drop table pf_*` / 清理 | 删除 Sidecar 数据 | 只影响 Sidecar，不影响 JSONB；必须显式授权 |
| `read_source='sidecar'` | 读取切换 | **B0 禁止**；保持 `jsonb` |

草案本身不包含 `DROP TABLE user_projects`、`TRUNCATE`、`DELETE` 或 `UPDATE` `user_projects`；它只新增 Sidecar 对象并给 `user_projects` 增加一个 AFTER 触发器。

### 4.4 执行失败处理

- DDL 事务失败：立即 `rollback;`，确认没有 `pf_%` 对象残留。
- 如果已经提交但触发器异常：先在 staging `drop trigger planflow_sync_history on public.user_projects;` 或设置测试用户 `sync_enabled=false`，恢复 JSONB 写入路径；不要删除 `user_projects`。
- 如果函数权限导致保存失败：撤销/修正函数，重新执行；不要在生产试。
- 如果回填失败：事务回滚；`backfilled_at` 不写；修复后重跑。
- 如果 Sidecar 数据异常：保持 `read_source='jsonb'`，导出 Sidecar 供分析，重新 backfill/verify；不删除 JSONB。

### 4.5 应用后只读验证

DDL 提交后、写任何测试数据前，执行只读检查：

```sql
-- 表与 RLS
select tablename, rowsecurity from pg_tables
 where schemaname = 'public' and tablename like 'pf_%';

-- 策略
select tablename, policyname, cmd, qual, with_check
  from pg_policies
 where schemaname = 'public' and tablename like 'pf_%';

-- 索引
select tablename, indexname from pg_indexes
 where schemaname = 'public' and tablename like 'pf_%';

-- 函数属性（prosecdef=true, proconfig 含 search_path）
select proname, pg_get_userbyid(proowner) as owner, prosecdef, proconfig, proacl
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and proname like 'pf_%'
 order by proname;

-- 触发器
select tgname, tgenabled, pg_get_triggerdef(oid)
  from pg_trigger
 where tgrelid = 'public.user_projects'::regclass and not tgisinternal;

-- 不应存在物理清理函数
select count(*) as purge_functions
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and proname like 'pf_purge%';

-- user_projects 行数/版本不应被 DDL 改变
select count(*) as row_count, min(version), max(version) from public.user_projects;
```

**通过标准：**

- 五张 `pf_*` 表存在且 `rowsecurity=true`；
- 每张表有 `auth.uid() = user_id` 策略；
- 函数 owner 为 staging 表 owner/postgres；`prosecdef=true`，`proconfig` 含固定 `search_path`；
- `pf_purge%` 函数数量为 0；
- `planflow_sync_history` 存在且启用；
- `user_projects` 行数/版本与执行前一致。

---

## 5. 测试数据生成方案

### 5.1 数据分布

四类历史按接近真实的分布生成：

| 总量 N | 计时 70% | 专注 15% | 打卡 10% | 复盘 5% |
|---:|---:|---:|---:|---:|
| 100 | 70 | 15 | 10 | 5 |
| 1,000 | 700 | 150 | 100 | 50 |
| 5,000 | 3,500 | 750 | 500 | 250 |
| 10,000 | 7,000 | 1,500 | 1,000 | 500 |

### 5.2 JSON 形状

测试数据必须放入 `__planflow_meta__` 项目的 `planflowMeta`，其余项目树可放一个最小但合法的项目。

```json
{
  "id": "__planflow_meta__",
  "title": "PlanFlow 元数据",
  "isSystem": true,
  "stages": [],
  "planflowMeta": {
    "schemaVersion": 1,
    "reviews": [],
    "timeEntries": [],
    "focusSessions": [],
    "activeTimer": null,
    "activePomodoro": null,
    "pomodoroSettings": { "focusMinutes": 25, "shortBreakMinutes": 5, "longBreakMinutes": 15 },
    "checkinTasks": [],
    "checkinRecords": [],
    "tombstones": [],
    "hourlySummaries": [],
    "checkinSummaries": []
  }
}
```

记录模板（字段与 `src/types.ts` 一致）：

```text
TimeEntry:
  id, taskId, projectId, stageId, startedAt, endedAt, seconds,
  taskTitle?, projectTitle?, stageTitle?, copiedFrom?, actualHoursApplied?

FocusSession:
  id, taskId?, projectId?, stageId?, mode, startedAt, endedAt,
  minutes, completed, taskTitle?, projectTitle?, stageTitle?, copiedFrom?

CheckinRecord:
  id, taskId, date, checkedAt, copiedFrom?,
  timezoneOffsetMinutes?, timeZone?

Review:
  id, weekStart, done, unfinished, reasons, next, createdAt,
  updatedAt?, copiedFrom?, projectId?, projectTitle?
```

ID 规则建议：

```text
perf-{size}-time-00001
perf-{size}-focus-00001
perf-{size}-checkin-00001
perf-{size}-review-00001
```

所有 `startedAt/endedAt/checkedAt/createdAt` 使用固定、递增的 ISO 时间，避免 `null` 和时区歧义；打卡 `date` 使用固定本地日期，复盘 `weekStart` 使用周一日期。

### 5.3 种子策略

推荐使用 staging owner SQL 种子，避免 10,000 条 JSONB 通过 HTTP RPC 传输。

#### A. 普通写测试用户

1. 创建专用 Auth 测试用户；
2. 插入 `pf_sidecar_state(user_id, sync_enabled=false)`（避免触发器在种子时写 Sidecar）；
3. 以 owner 插入 `user_projects(user_id, projects)`；
4. 以该用户 token 调用 `pf_backfill_history()`；
5. owner 将 `sync_enabled=true`；
6. 调用 `pf_verify_history()`，必须 `ok=true`。

#### B. 回填测试用户

1. 创建专用 Auth 测试用户；
2. 插入 `pf_sidecar_state(user_id, sync_enabled=false)`；
3. 以 owner 插入包含 N 条历史的 `user_projects`；
4. 不预填 Sidecar；
5. 以该用户 token 调用 `pf_backfill_history()`，计时；
6. 检查 `backfilled_at`、Sidecar 行数、`pf_verify_history()`；
7. 保持 `read_source='jsonb'`，不切换读取。

#### C. 隔离原则

- 每种规模使用独立测试用户（如 `perf-100`、`perf-1k`、`perf-5k`、`perf-10k`）；
- 功能矩阵在 100 条用户上先跑，性能矩阵在各规模用户上跑；
- 每个场景前重置该测试用户的 Sidecar（owner 将 `sync_enabled=false`，恢复 JSONB fixture，删除该用户 Sidecar 行，再回填、置 true、verify）；
- 重置操作不计入性能样本，且必须显式授权；
- 不修改非测试用户的 `user_projects`。

### 5.4 场景数据

| 场景 | 数据准备 |
|---|---|
| 普通项目编辑 | 修改一个非 `__planflow_meta__` 项目的 `title/description`；历史数组不变 |
| 新增计时 | 向 `timeEntries` 追加 1 条新 ID |
| 修改计时 | 修改已有 timeEntry 的 `actualHoursApplied`（false→true） |
| 修改复盘 | 修改已有 review 的 `next/updatedAt` |
| 删除计时 | 移除已有 timeEntry，同时加入 `tombstone{kind:'timeEntry', id}` |
| 恢复计时 | 把该记录加回数组，移除对应 tombstone |
| tombstone 但记录仍在 | 保留记录，添加 tombstone |
| 复制记录 | 新增 ID，`copiedFrom` 指向被 tombstone 的原记录 |
| 数组重排 | 反转某类数组顺序，内容不变 |
| 旧 key 缺失 | 从 `planflowMeta` 删除 `timeEntries` key，随后新增一条计时 |
| 并发保存 | 两个 session 使用同一 base version，分别保存不同修改 |
| 重复保存 | 同一 payload 连续保存两次 |
| 旧客户端 RPC | 直接调用 `save_user_projects`，不经过新客户端 |

---

### 5.5 B0 Harness 要求

后续 B0 harness 建议放在 `tests/staging/` 或本地临时脚本中，**不得修改 `src/`**：

- 使用 Supabase Auth 密码登录，拿到 A/B 的 access token；
- 使用 anon/publishable key + bearer token 调用 RPC；
- 支持 `save_user_projects`、`pf_get_history`、`pf_verify_history`、`pf_backfill_history`；
- 支持从本地 JSON fixture 读取并构造项目文档；
- 支持每个场景前通过 owner 维护脚本重置测试用户；
- 采集请求/响应字节数、客户端耗时、表统计、锁等待、死锁、错误；
- 输出 JSON/CSV 报告，不含 key/password；
- 不调用 `service_role`，不触碰生产；
- 测试用户、fixture、报告均为 staging 专用。

数据生成器可以独立于 harness，只负责生成 fixture JSON；两者都不进入 `src/`。

## 6. 测试矩阵

### 6.1 功能与写入矩阵（全部规模先跑 100，再抽测 1k/5k/10k）

| ID | 操作 | 输入 | 预期 Sidecar 写行数 | 数据结果 | 通过标准 |
|---|---|---|---:|---|---|
| F1 | 普通项目编辑 | 改标题/描述，历史不变 | 0 | `user_projects.version +1`，Sidecar 不变 | 触发耗时达标；verify 仍 true |
| F2 | 新增 1 条计时 | 追加 timeEntry | 1 | 新行 active；JSONB 数组 +1 | 只写 1 行；verify true |
| F3 | 修改 1 条计时 | `actualHoursApplied` 变化 | 1 | payload 更新 | 只写 1 行；verify true |
| F4 | 修改 1 条复盘 | 改 `next/updatedAt` | 1 | payload 更新 | 只写 1 行；verify true |
| F5 | 删除 1 条计时 | 移除记录 + tombstone | 1（软删除） | `deleted_at` 非空；读取不返回 | 只更新 1 行；verify true |
| F6 | 恢复 1 条计时 | 加回记录 + 移除 tombstone | 1 | `deleted_at` 清空 | 只写 1 行；verify true |
| F7 | tombstone 但保留记录 | 记录仍在数组 + tombstone | 1 | `deleted_at` 非空 | 只写 1 行；verify 返回 false（数组仍含记录） |
| F8 | 复制记录被 tombstone | 新 ID + `copiedFrom` 原 ID | 1 | 副本 `deleted_at` 非空 | 不复活；verify 返回 false（数组仍含副本） |
| F9 | 数组重排 | 同内容反序 | 0 | Sidecar 不变 | 0 写入；verify true |
| F10 | 旧 key 缺失 | 删除 `timeEntries` key，新增一条 | 新数组中该 kind 的记录数 | 不删除旧 Sidecar 孤儿 | verify 返回 false（孤儿/差异）；不误删 |
| F11 | 旧客户端 RPC | 直接 `save_user_projects` | 按实际变化 | 触发器同步 | 与 F2/F3 一致 |
| F12 | CAS 冲突 | 两个 session 同 base 保存 | 胜者按变化；败者 0 | 败者 `saved=false`，JSONB 版本不变 | 无重复 Sidecar 行 |
| F13 | 重复保存 | 同 payload；第二次使用新 version | 第一次按变化；第二次 0 | 无重复行 | 幂等；第二次不写 Sidecar |
| F14 | `pf_get_history` | 当前用户读取 | 0 | 四类活跃数组 | 不返回他人数据；返回结构合法 |
| F15 | `pf_verify_history` | 当前用户校验 | 0 | `ok=true` | 计数/ID/秒数/payload/tombstone 一致 |

### 6.2 性能矩阵（100 / 1,000 / 5,000 / 10,000）

每个规模至少 30 次，预热 3 次；每次前重置 fixture，重置不计时。

| ID | 场景 | 观测 | 预期写入 | 通过门槛（建议） |
|---|---|---|---:|---|
| P1 | 普通项目编辑 | RPC p50/p95/p99、触发器时间 | 0 | 10k 触发器 p95 ≤ 20ms；无锁等待 |
| P2 | 新增 1 条计时 | RPC、Sidecar 表统计 | 1 | 10k 服务端 p95 ≤ 50ms；客户端 p95 ≤ 300ms |
| P3 | 修改 1 条计时 | 同上 | 1 | 同上 |
| P4 | 修改 1 条复盘 | 同上 | 1 | 同上 |
| P5 | 删除 1 条计时 + tombstone | 同上 | 1 | 同上 |
| P6 | 恢复 1 条计时 | 同上 | 1 | 同上 |
| P7 | 单行 `pf_get_history` | 四类返回耗时 | 0 | 10k p95 ≤ 300ms（含网络，同区域） |
| P8 | `pf_verify_history` | 校验耗时 | 0 | 10k p95 ≤ 2s；记录实际值 |
| P9 | 全量回填 | 总耗时、锁持有、WAL、超时 | N | 100/1k ≤1s/≤3s；5k/10k ≤10s/≤20s；否则阻断 |
| P10 | 回填中并发保存 | 保存等待、超时 | 0/1 | 无死锁；保存等待 ≤500ms |
| P11 | 回填取消/超时 | 回滚、状态 | 0 | 无半套数据；`backfilled_at` 为空 |
| P12 | 回填重跑 | 重复执行 | N | 无重复；verify true |

### 6.3 锁/并发测试

| ID | 操作 | 预期 |
|---|---|---|
| L1 | 两个 session 同时 CAS 保存 | 一胜一败；败者不写 Sidecar；无死锁 |
| L2 | 保存与 `pf_get_history` 并发 | 读取等待保存提交；返回一致快照 |
| L3 | 保存与 `pf_verify_history` 并发 | 无错误；校验看到同一事务边界 |
| L4 | 回填与保存并发 | 保存等待回填；回填后保存成功；无死锁 |
| L5 | 两个批量回填并发（如测试） | 按 user_id 顺序；无死锁；或明确串行执行 |

采集：

- `pg_stat_activity.wait_event_type='Lock'` 采样最大等待；
- `pg_locks` 检查阻塞链；
- `pg_stat_database.deadlocks` 前后差值必须为 0；
- RPC 错误/超时日志为空。

### 6.4 恢复矩阵

| ID | 故障 | 注入方式（staging） | 预期 |
|---|---|---|---|
| R1 | 回填中断 | owner `pg_cancel_backend` 取消回填 | 事务回滚；无半套 Sidecar；`backfilled_at` 为空；可重跑 |
| R2 | 回填超时 | 设置低 `statement_timeout` 或取消 | 同上；记录耗时/错误 |
| R3 | 读取 RPC 失败 | 测试 harness 调用不存在的函数/阻断请求 | harness 回退 JSONB；无数据变化（App 读取路径未实现，B0 只验证协议） |
| R4 | Sidecar 读取暂停 | 设置 `sync_enabled=false` | `pf_get_history` 返回 `readSource='jsonb'`、`verifiedAt=null` |
| R5 | 校验不一致 | 先 verify 成功；owner 删除/修改一条 Sidecar 测试行；再 verify | 第一次 `ok=true` 且写 `verified_at`；第二次 `ok=false`、缺失/多余/payload 差异，并清空 `verified_at`；不切读；backfill 后恢复 |
| R6 | 事务回滚 | staging 临时加约束/触发器使 Sidecar 写入失败 | 保存 RPC 失败；`user_projects.version/updated_at` 不变；无 Sidecar 行 |
| R7 | 重新执行 SQL | 在已有对象上重复执行草案 | `create or replace`/`if not exists` 可重复；无数据丢失 |
| R8 | 重复回填 | 连续调用 `pf_backfill_history` | 无重复行；verify true |
| R9 | 旧客户端回写 | 直接 `save_user_projects` | 触发器同步；与新版一致 |

R1/R2 使用独立回填测试用户，不能用生产数据。R5/R6 的 Sidecar 修改/临时约束仅限 staging 测试用户。

### 6.5 指标采集

| 指标 | 采集方式 |
|---|---|
| 客户端 p50/p95/p99 | 测试 harness 在 RPC 前后取 `performance.now()`/`time.perf_counter()`，每个规模 30 次，丢弃前 3 次预热 |
| 服务端执行时间 | `pg_stat_statements.total_exec_time`（如启用）；或 owner 在函数调用前后取 `clock_timestamp()` |
| 写入行数 | `pg_stat_user_tables.n_tup_ins/n_tup_upd/n_tup_del` 差值；等待 stats flush 后用 `pg_stat_clear_snapshot()` 再取；用行数/`updated_at` 交叉核对 |
| 锁等待 | 独立 owner 连接每 50ms 采样 `pg_stat_activity.wait_event_type='Lock'` 与 `pg_locks`；记录最大值和总等待 |
| 死锁 | `pg_stat_database.deadlocks` 前后差值；同时检查 Postgres log |
| 超时/错误 | RPC error、Postgres log、`statement_timeout` 事件 |
| 请求/响应体 | 记录 `save_user_projects` 请求与响应 JSON 字节数；10,000 条时可能数 MB，避免把网络/序列化开销误判为触发器耗时 |
| 一致性 | 每个场景后调用 `pf_verify_history()`；记录 `ok`、counts、missing/extra、payloadMismatch、tombstoneConflicts |

所有原始样本/JSON/CSV 保存在 staging 本地临时目录，不包含 key/password，不提交仓库。

### 6.6 RLS / 权限矩阵

| ID | 测试 | 账号/角色 | 预期 |
|---|---|---|---|
| S1 | A 保存历史，B 读取 | A/B authenticated | B 看不到 A；`pf_get_history` 只返回 B 自己的 |
| S2 | A/B 各自保存 | A/B | 版本独立；无交叉 Sidecar |
| S3 | anon 调 `pf_get_history` | anon，无 bearer | 401/403/permission denied |
| S4 | anon 调 `pf_backfill_history` | anon | 拒绝 |
| S5 | authenticated 调内部函数 | A | `pf_reconcile_history`/`pf_sync_history_incremental` 拒绝 |
| S6 | authenticated 调 `pf_backfill_all_users` | A | 拒绝 |
| S7 | 直接 `select/insert/update/delete pf_time_entries` | A | 权限拒绝 |
| S8 | 直接读写 `pf_sidecar_state` | A | 权限拒绝 |
| S9 | 函数属性 | owner 查询 | `prosecdef=true`；`proconfig` 含固定 `search_path`；`proacl` 不含 anon/public |
| S10 | 触发器存在 | owner 查询 | `planflow_sync_history` 存在；指向预期函数 |
| S11 | 表 RLS | owner 查询 | 五张表 `relrowsecurity=true`；策略基于 `auth.uid()` |
| S12 | 不使用 service_role | 全流程 | 客户端只使用 anon/publishable key |

---

## 7. 验收阈值

### 7.1 写入行数

| 场景 | 通过标准 |
|---|---|
| F1 普通项目编辑 | Sidecar 写 0 行 |
| F2/F3/F4 新增/修改/复盘 | 单条记录 ≤ 2 行写入 |
| F5 删除 | 只软删除 1 行；无全量重写 |
| F6 恢复 | 只 UPSERT 1 行 |
| F7 tombstone 保留记录 | 只 UPSERT/UPDATE 1 行 |
| F8 复制 | 只处理副本 1 行 |
| F9 数组重排 | 0 行写入 |
| F12 CAS 冲突 | 败者 0 行 Sidecar 写入 |
| F13 重复保存 | 第二次 0 行写入 |
| P9 回填 | 约 N 行；允许按 kind 分配；不得重复 |

### 7.2 延迟/锁/错误

- 10,000 条普通编辑：触发器 p95 ≤ 20 ms；Sidecar 0 写；
- 10,000 条单记录增/改/删/恢复：服务端 p95 ≤ 50 ms；客户端同区域 p95 ≤ 300 ms；
- 锁等待：正常保存单次 ≤ 100 ms；回填/批量场景 ≤ 500 ms；
- `statement_timeout`：0；
- 死锁：`pg_stat_database.deadlocks` 增量为 0；
- 回填 100/1k ≤1s/≤3s；5k/10k ≤10s/≤20s（或明确维护窗口）；
- 每个场景后 `pf_verify_history().ok=true`；
- `user_projects.version` 只在成功保存时递增；CAS 失败不递增；
- `backfilled_at` 只在回填成功后写入；中断不写；
- `verified_at` 只在 verify 成功时写；verify 失败或回填后清空。

**这些是建议门槛；如果实测超过，必须回到设计/实现，不得为了通过而放宽。**

---

## 8. Staging 数据清理与回滚

### 8.1 测试前备份

对每个测试用户记录：

```sql
select user_id, version, updated_at, md5(projects::text) as content_hash
  from public.user_projects
 where user_id in (...);

select user_id, projects
  from public.user_projects
 where user_id in (...);
```

将完整 `projects` 导出到 staging 本地备份文件；不要导出生产数据。记录表行数、Sidecar 状态、函数/触发器清单。

### 8.2 清理顺序（需单独授权）

1. 停止所有测试/回填；
2. 确认 `read_source='jsonb'`，没有读取切换；
3. 删除/停用触发器（staging）：
   ```sql
   drop trigger if exists planflow_sync_history on public.user_projects;
   ```
4. 删除 Sidecar 函数（按依赖反向）；删除 Sidecar 表；
5. 删除/清理测试 Auth 用户（cascade 会清理其 `user_projects` 和 Sidecar）；
6. 如测试修改了测试用户 JSONB，用备份恢复；
7. 校验非测试用户 `user_projects` 行数/hash 未变化；
8. 保留 SQL 文件和测试报告，不 commit。

可选的完整清理脚本（**仅 staging；未执行；需要明确授权**）：

```sql
-- 先停用触发器，避免后续 DROP 期间还有保存写入
drop trigger if exists planflow_sync_history on public.user_projects;

-- 函数按依赖反向
drop function if exists public.pf_verify_history();
drop function if exists public.pf_get_history();
drop function if exists public.pf_backfill_all_users();
drop function if exists public.pf_backfill_history();
drop function if exists public.pf_sync_history_trigger();
drop function if exists public.pf_sync_history_incremental(uuid, jsonb, jsonb);
drop function if exists public.pf_reconcile_history(uuid, jsonb);
drop function if exists public.pf_safe_date(text);

-- Sidecar 表；不触碰 user_projects
drop table if exists public.pf_sidecar_state;
drop table if exists public.pf_reviews;
drop table if exists public.pf_checkin_records;
drop table if exists public.pf_focus_sessions;
drop table if exists public.pf_time_entries;
```

**禁止：**

- `DROP TABLE public.user_projects`；
- 对生产执行任何清理；
- 在没有备份/授权时 `TRUNCATE`/`DELETE` Sidecar；
- 删除非测试用户。

### 8.3 回滚场景

| 场景 | 回滚 |
|---|---|
| DDL 执行失败 | `rollback;`；确认无 `pf_%` 残留 |
| DDL 已提交但测试失败 | `sync_enabled=false` 或 `drop trigger`；保持 JSONB 读；保留 Sidecar 供分析 |
| 触发错误导致保存失败 | staging 禁用/删除触发器；恢复正常 JSONB 保存 |
| 回填失败/超时 | 事务已回滚；修复后重跑；不要手工补半套数据 |
| Sidecar 数据损坏 | `sync_enabled=false`；导出 Sidecar；清空/重建 Sidecar；重跑 backfill；verify |
| 读取切换误开 | 立即把 `read_source='jsonb'`；B0 不应发生 |
| 测试数据污染 | 删除测试用户或恢复测试用户 JSONB 备份；不碰其他用户 |
| 需要完全回退 | 删除 Sidecar 表/函数/触发器；`user_projects` 保持原样；必要时重建 staging 项目 |

---

## 9. 待人工确认事项

执行前逐项勾选：

- [ ] 确认目标 Supabase 项目是 **独立 staging**，不是生产；
- [ ] 确认 staging 项目 URL、anon/publishable key、测试账号 A/B；
- [ ] 确认执行 SQL 的账号是表 owner/postgres；
- [ ] 确认允许执行 `p2_sidecar_draft.sql`；
- [ ] 确认允许创建/修改测试 Auth 用户和测试 `user_projects`；
- [ ] 确认允许运行 `pf_backfill_history`/`pf_backfill_all_users`；
- [ ] 确认 5,000/10,000 条回填策略：分批实现或维护窗口；
- [ ] 确认允许在失败时删除/重建 Sidecar 对象；
- [ ] 确认测试数据清理方式（删除测试用户或恢复备份）；
- [ ] 确认 B0 期间 `read_source` 始终为 `jsonb`，不切换读取；
- [ ] 确认真实/非测试用户 JSONB 历史不被删除或改写；测试 fixture 的删除/恢复仅限专用测试用户；
- [ ] 确认不 commit/push；
- [ ] 接受本 runbook 的性能门槛，或先修改门槛。

---

## 10. 最终结论

### 10.1 是否具备开始 staging 执行的条件

**不具备立即执行条件。** 当前具备的是：

- 设计/SQL 静态一致性核对；
- 测试矩阵、数据方案、阈值和回滚方案；
- 可在获得授权后搭建 staging 的 runbook。

**进入 staging 执行前必须解决：**

1. 获得 staging 项目和 owner 权限；
2. 备份测试用户 JSONB 和基线；
3. 解决 5,000/10,000 条回填的单事务问题，或批准维护窗口；
4. 准备 B0 测试脚本/数据生成器（不得改 `src/`）；
5. 明确授权 SQL DDL、测试数据、回填和清理；
6. 接受性能门槛并记录「未实测」状态。

### 10.2 尚未解决的阻塞项

- **SQL 未验证**：没有在数据库执行过，语法/RLS/触发器权限未知；
- **回填未分批**：5k/10k 单事务风险未消除；
- **无 B0 工具**：现有 `real_supabase.py` 不覆盖 Sidecar；
- **无 staging 环境确认**：项目、账号、owner、备份位置未定；
- **无实测性能**：写入行数、p95、锁等待都没有数据；
- **HTTP 请求体未验证**：10,000 条全量 JSONB 通过 PostgREST RPC 可能超过 staging 请求体限制；需要先确认，否则测试结果不可解释；
- **读取回退未集成**：B0 只能验证 `pf_get_history`/`pf_verify_history` 的服务端标志和协议，不能验证 App 的侧车读取/回退路径；
- **无明确授权**：所有 DB 操作仍需逐项授权。

### 10.3 必须由你明确授权后才能执行的操作

- 连接 staging Supabase；
- 执行任何 SQL/DDL；
- 创建/修改测试用户或测试 JSONB；
- 运行回填；
- 删除/清空 Sidecar 或测试用户；
- 修改 `sync_enabled`/`read_source`；
- 任何 commit/push。

在这些授权之前，本 runbook 仅作为准备文档，不代表 SQL 已验证或 staging 已通过。
