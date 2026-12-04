# PlanFlow P2-B 前置审查：Sidecar 触发器性能与迁移安全性

> **PAUSED（2026-12-04）**：P2 Sidecar 路线已暂停，包括 B0、正式 B 轮、SQL 执行、staging 和读取切换。本文档仅作历史设计参考，不得据此执行 SQL 或修改线上数据。重启条件见 [`docs/technical-roadmap.md`](technical-roadmap.md)。

- 日期：2026-12-04
- 状态：**PAUSED（2026-12-04）**；原审查记录保留；未执行 SQL，未连接真实 Supabase，未修改 `src/`，未 commit/push
- 审查对象：
  - [`docs/p2-sidecar-design.md`](p2-sidecar-design.md)
  - [`supabase/p2_sidecar_draft.sql`](../supabase/p2_sidecar_draft.sql)
- B0 runbook：[`docs/p2-sidecar-b0-runbook.md`](p2-sidecar-b0-runbook.md)
- 结论：**暂不进入正式 B 轮。** 先完成 staging 验证、增量状态矩阵测试和 10,000 条性能门槛；回填改为分批/版本感知或明确维护窗口后，再进入 B。

---

## 1. 结论摘要

| 问题 | 结论 |
|---|---|
| 原触发器是否全量 UPSERT | **是，已确认是高风险**；任何历史变化都会重写四类数组 |
| 是否可增量 | **可以，已改为增量草案**；新增/修改/删除/恢复/tombstone 均有对应路径 |
| 普通任务编辑是否跳过 | **是**，Sidecar 零行写入；但仍有 O(历史大小) 的 JSONB 比较成本 |
| 回填是否安全 | **当前单事务回填不适合 5,000～10,000 条**；有长事务/锁等待/超时风险 |
| 锁顺序是否死锁 | 当前主路径未发现死锁；已移除物理清理 RPC；未来清理必须按 ID 排序 |
| CAS/触发器是否重复/递归 | 未发现递归；CAS 失败不触发；重试幂等 |
| SECURITY DEFINER/RLS | 未发现直接越权；仍需 owner 权限和双账号测试 |
| 新旧客户端并存 | 在现有 RPC/CAS 前提下保持一致；直接表更新和缺 key 是边界 |
| 删除/恢复/清理 | 软删除/恢复安全；**物理清理已从 P2-A 移除**，因为可能删除唯一副本 |
| 是否进入 B | **否**；先过 staging 与性能/故障门槛 |

---

## 2. 量化模型

### 2.1 记号

设四类历史记录数分别为：

- `N_t`：计时 `timeEntries`
- `N_f`：专注 `focusSessions`
- `N_c`：打卡 `checkinRecords`
- `N_r`：复盘 `reviews`
- `N = N_t + N_f + N_c + N_r`

性能测试建议使用接近真实的分布：

| 总量 N | 计时 70% | 专注 15% | 打卡 10% | 复盘 5% |
|---:|---:|---:|---:|---:|
| 100 | 70 | 15 | 10 | 5 |
| 1,000 | 700 | 150 | 100 | 50 |
| 5,000 | 3,500 | 750 | 500 | 250 |
| 10,000 | 7,000 | 1,500 | 1,000 | 500 |

### 2.2 旧全量触发器的处理量

旧逻辑只要四类数组或 tombstones 有任何变化，就对**四类数组全部执行**：

```text
INSERT ... SELECT 所有记录
  ON CONFLICT DO UPDATE
```

即使记录内容没变，`ON CONFLICT DO UPDATE` 仍会生成新的行版本。随后每类再执行一次“缺失记录软删除”扫描。

| 操作 | 旧全量写行数 | 说明 |
|---|---:|---|
| 普通任务编辑（历史不变） | 0 | 触发器比较后跳过 |
| 新增 1 条计时 | `N_t + N_f + N_c + N_r` | 即使只改计时，也重写四类 |
| 修改 1 条复盘 | `N_t + N_f + N_c + N_r` | 即使只改复盘，也重写四类 |
| 删除 1 条计时 | `N` 次 UPSERT + 1 次软删除 | 删除的记录不在新数组，其余仍全部 UPSERT |
| 恢复 1 条计时 | `N` 次 UPSERT | 其余记录无变化也重写 |
| tombstone 单独变化 | `N` 次 UPSERT | 四类全部重写 |

以 10,000 条为例：

- 新增 1 条计时：**10,000 次 UPSERT**
- 修改 1 条复盘：**10,000 次 UPSERT**
- 删除 1 条计时：**10,000 次 UPSERT + 1 次 UPDATE**
- 恢复 1 条计时：**10,000 次 UPSERT**

此外还有：

- 每个记录都要做 tombstone `EXISTS` 检查；tombstones 上限 5,000 时，最坏是 `N × T` 级 JSONB 比较；
- 每个 kind 的 `DISTINCT ON` 需要对 `N_kind` 排序；
- 每次 kind 的软删除扫描要扫描活跃 Sidecar 行；
- 每次保存产生大量 WAL 和表膨胀，即使最终内容相同。

修订后的全量 `pf_reconcile_history` 已把 tombstone 判断和缺失软删除改成 map 扫描，去掉了 N×T / N×N 的最坏情况；但回填仍然要写 N 行，这是全量 reconcile 的固有成本。

### 2.3 修订后的增量处理量

修订后的 `pf_sync_history_incremental` 只 UPSERT 新增/内容变化/恢复/tombstone 状态变化的记录；删除只软删除确认被移除的记录。

| 操作 | 增量写行数 | 额外扫描 |
|---|---:|---|
| 普通任务编辑（历史不变） | 0 | 四类数组 + tombstones 比较；无 Sidecar 写 |
| 新增 1 条计时 | 1 次 UPSERT | 计时活跃行扫描（用于缺失软删除） |
| 修改 1 条计时 | 1 次 UPSERT | 计时活跃行扫描 |
| 删除 1 条计时 + tombstone | 1 次 UPDATE | tombstone 变化会触发四类扫描，但只有计时行写入 |
| 恢复 1 条计时 | 1 次 UPSERT | 计时活跃行扫描 |
| 只改一条复盘的 tombstone 状态 | 1 次 UPSERT/UPDATE | 四类扫描，只有复盘行写入 |
| 批量回填 | `N` 次 UPSERT | 单事务全量，仍属迁移路径 |

以 10,000 条为例：新增/修改/删除/恢复一条记录，从 **10,000 行写入降到 1 行写入**。

注意：这是**写增量**，不是零扫描。为了找出变化的记录，增量函数仍会为该 kind 构建 old/new JSONB map，并扫描该 kind 的活跃 Sidecar 行做缺失软删除；新增一条计时仍要 O(N_t) 的读/比较，但写入从 N 降到 1。tombstone 变化目前会触发四类扫描，但不会重写未变化的记录。这个 O(N) 读成本必须纳入 10,000 条基准测试；若要进一步降低，需要客户端提交历史增量或服务端维护变更集，不属于 P2-A。

---

## 3. 逐项风险审查

### 3.1 问题 1：是否每次历史变化都全量 UPSERT？

**原草案：是。已确认高风险。**

原 `pf_sync_history_for` 对四类数组无条件 `INSERT ... SELECT` 全量 UPSERT，并逐类做缺失软删除。只要任一历史数组或 tombstones 变化，普通的新增/修改/删除/恢复都会重写全部历史。

**修订：**

- 原全量函数改名为 `pf_reconcile_history`，仅用于回填、INSERT 回退、缺少 old meta 的回退；
- 新增 `pf_sync_history_incremental`，触发器 UPDATE 路径调用它；
- 增量函数比较 old/new 数组和 tombstones，只处理变化的 kind 和记录；
- 详见 `supabase/p2_sidecar_draft.sql:161`（全量）和 `:353`（增量）。

### 3.2 问题 2：是否可以改成增量同步？

**可以。已写 SQL 草案，但需要完整状态矩阵测试。**

增量覆盖：

| 场景 | 增量行为 |
|---|---|
| 新增记录 | old map 无此 ID → UPSERT 1 行 |
| 修改记录 | old map 中同 ID payload 不同 → UPSERT 1 行 |
| 删除记录 | 新数组无此 ID → SET `deleted_at=now()` 1 行 |
| 恢复记录 | tombstone 状态从命中变为不命中 → UPSERT 并清空 `deleted_at` |
| tombstone 新增 | 记录仍在数组但状态变为删除 → UPSERT 并置 `deleted_at` |
| tombstone 删除 | 记录仍在数组但状态变为未删除 → UPSERT 并清空 `deleted_at` |
| `copiedFrom` 命中 | 按 `id` 或 `copiedFrom` 判断 tombstone，状态变化才写 |
| 旧 JSONB 缺少该 kind 的 key | 视为“未知”，不执行该 kind 的缺失软删除，避免误删 |
| old meta 缺失/INSERT | 回退到 `pf_reconcile_history` 全量，保证初始一致 |

关键安全规则：**旧数组缺少某个 key 时，不把“缺失”当成“用户删光了”**。否则旧客户端省略字段会误删 Sidecar 中仍有效的数据。增量函数只在 `v_old_*_present=true` 时执行“缺失软删除”；tombstone 明确命中的记录仍可软删除。

残留风险：如果旧客户端缺少 key，而新客户端随后写入该 key，增量函数会对该 kind 的新记录全部 UPSERT，但不会删除旧 Sidecar 孤儿；这是有意的保守行为，由 `pf_verify_history` 报告并阻止读取切换。如果新 JSONB 整个缺少该 kind 的 key，则跳过该 kind（不 upsert、不删除），同样由 verify 报差异；不会因字段缺失误删数据。

### 3.3 问题 3：普通项目/任务编辑是否完全跳过？

**是，Sidecar 零行写入；但不是零成本。**

触发器仍然执行：

1. `new.projects` 数组检查；
2. `pf_sidecar_state.sync_enabled` 查询；
3. 提取 old/new `planflowMeta`；
4. 比较四类历史数组和 tombstones；
5. 无变化则返回，不构建 map，不写 Sidecar。

因此普通任务编辑的 Sidecar 写入是 0，但仍有一次 O(历史 JSONB 大小) 的比较。10,000 条历史时，这个比较本身也要纳入基准测试。

项目/打卡任务 tombstone 也会被过滤：tombstone map 只包含 `timeEntry`、`focusSession`、`checkinRecord`、`review` 四类。普通项目/任务编辑或只增加 `project` tombstone 时，即使 raw tombstones 变化，历史 tombstone map 不变，仍会在写 Sidecar 前返回。

### 3.4 问题 4：大量历史回填的长事务、锁竞争、超时和中断恢复

**当前仍是单事务全量回填，5,000～10,000 条不合格。**

`pf_backfill_history`：

- `SELECT ... FOR UPDATE` 锁住该用户 `user_projects` 行；
- 调用 `pf_reconcile_history` 全量 UPSERT 四类；
- 同一个事务内写 `backfilled_at`；
- 期间该用户的保存、读取、校验都会因为 `FOR UPDATE`/`FOR SHARE` 锁而等待；
- 长事务增加 WAL、表膨胀、锁等待和 `statement_timeout` 风险。

`pf_backfill_all_users` 更重：一次事务遍历所有用户，逐用户锁行；由于 `FOR UPDATE` 锁在事务结束前不会释放，已处理用户的锁会累积，任何用户失败会让整个批次回滚，并让所有已锁用户一起回滚。

中断行为：

- 单个回填失败/超时：事务回滚，Sidecar 不会留下半套数据，`backfilled_at` 不会写入；
- 可重复执行，幂等；
- **不能断点续跑**，每次从头开始；
- 对 10,000 条，可能导致重复的长事务和锁等待。

**B 轮前必须二选一：**

1. 实现分批 + 版本感知回填：按 kind/record_id 键集分页，每批提交；批间检查 `updated_at` 或源 version，避免覆盖并发保存；最后 `pf_verify_history`；
2. 明确维护窗口：暂停该用户写入，允许单事务全量回填，并实测不超时。

建议的分批算法（尚未写入可执行 SQL）：

```text
batch_started_at := clock_timestamp()
snapshot := read user_projects.projects at batch start
for each kind, keyset by record_id, limit 500:
  upsert snapshot record
    only if sidecar row absent
       or sidecar.updated_at < batch_started_at
  soft-delete absent records
    only if sidecar.updated_at < batch_started_at
  commit batch
  advance cursor to last record_id
if source version changed during backfill:
  run final verify
  if mismatch: targeted reconcile for changed IDs
```

`updated_at < batch_started_at` 的作用是：批处理开始后，触发器已经写入的更新/删除/恢复记录不会被旧快照覆盖。批间释放 `user_projects` 锁，避免单事务长时间阻塞保存；最后用 `pf_verify_history` 确认。

当前草案只在 SQL 注释中标注风险，没有实现分批回填；因此 5,000 条以上不应直接进入 B。

### 3.5 问题 5：`FOR UPDATE` / `FOR SHARE` 锁顺序是否可能死锁？

**当前主路径未发现死锁；物理清理移除后风险进一步降低。**

当前锁顺序：

| 路径 | 锁顺序 |
|---|---|
| `save_user_projects` 更新 | `user_projects` 行（UPDATE）→ Sidecar 表（time → focus → checkin → review，按 record_id 排序 UPSERT）→ commit |
| `pf_backfill_history` | `user_projects` 行（FOR UPDATE）→ Sidecar 四类（按 record_id 排序）→ `pf_sidecar_state` |
| `pf_backfill_all_users` | 按 user_id 排序锁 `user_projects` → Sidecar → state |
| `pf_get_history` | `user_projects` 行（FOR SHARE）→ state 读 → Sidecar 读 |
| `pf_verify_history` | `user_projects` 行（FOR SHARE）→ Sidecar 读 → state 写 |

分析：

- 保存和回填都先锁 `user_projects`，再写 Sidecar；顺序一致；
- 读取/校验先拿 `user_projects` 共享锁，保存/回填的更新锁会等待，因此不会看到 Sidecar 与 JSONB 的中间状态；
- 两个保存同一用户由 CAS 串行化；不同用户不共享 Sidecar 行；
- 批量回填按 user_id 排序，两个批次不会反向锁用户；
- 原 `pf_purge_deleted_history` 是 Sidecar-only 的无序 DELETE，是唯一潜在锁顺序反转点；现已从 P2-A 移除。未来重新引入时必须先按 `record_id` 排序锁行/删除。

仍需测试：保存与回填并发、两个保存并发、读取与保存并发、回填取消/超时；确认无死锁、无超过门槛的锁等待。

### 3.6 问题 6：触发器与 CAS 是否重复执行、递归触发或版本更新？

**未发现递归或重复触发问题。**

- 触发器是 `AFTER INSERT OR UPDATE OF projects`，每个被修改的 `user_projects` 行最多触发一次；
- `save_user_projects` 先 `INSERT ... ON CONFLICT DO NOTHING`，失败再 CAS `UPDATE`；成功路径只产生一次行变更；
- CAS 失败不更新行，因此不触发 Sidecar 写；
- 触发器只写四张 Sidecar 表，这些表没有触发器，不会递归；
- 触发器不更新 `user_projects`，不会再次触发自身；
- `planflow_touch_row` 是 BEFORE 触发器，只递增 `version`/`updated_at`；Sidecar 不使用该 version；
- 回填函数只 `SELECT ... FOR UPDATE`，不更新 `user_projects`，不触发 JSONB 触发器；
- 网络重试：旧 base 重试 CAS 失败，第一次提交的 Sidecar 已存在；新 base 重试增量幂等；
- 重复 `save_user_projects` 同一内容：增量函数比较后不写 Sidecar。

`ON CONFLICT DO NOTHING` 的冲突分支不会对冲突行执行 INSERT 触发器；即使未来行为变化，增量函数也会因 old/new 无变化而不写。没有发现需要 `pg_trigger_depth` 保护的递归路径。

### 3.7 问题 7：SECURITY DEFINER、search_path、RLS、RPC 授权是否越权？

**未发现直接越权，但有必须验证的 definer/owner 前提。**

现状：

- 四张 Sidecar 表和 `pf_sidecar_state` 开启 RLS，策略 `auth.uid() = user_id`；
- `public/anon/authenticated` 的直接表权限被撤销（`supabase/p2_sidecar_draft.sql:130` 附近）；
- 客户端只通过 RPC；用户 RPC 不接收 `user_id`，内部用 `auth.uid()`；
- `pf_sync_history_incremental`、`pf_reconcile_history`、`pf_sync_history_trigger` 不对客户端授权；
- `pf_backfill_all_users` 只允许 owner；
- 物理清理 RPC 已移除；
- `SECURITY DEFINER` 函数固定 `search_path`（`public` 或 `pg_catalog`），无动态 SQL；
- `pf_safe_date` 使用 `pg_catalog`，避免被 public 同名对象劫持；
- 不使用 service_role。

残留风险：

1. **definer owner 必须是表 owner（Supabase SQL Editor 的 postgres）**；否则 RLS 会作用到触发器内部写入，导致保存失败或写入不完整；
2. 如果未来误把内部函数 `EXECUTE` 授给 `authenticated`，`p_user_id` 参数会变成跨用户写入口；
3. 直接表权限被撤销后，RLS 策略是纵深防御；如果未来重新授权，用户可绕过 JSONB 直接改 Sidecar；
4. `pf_get_history`/`pf_verify_history` 是 CPU 型 RPC，用户可对自己的大数据反复调用，属于自身资源消耗，未做 rate limit；
5. `pf_get_history` 不返回 tombstone；客户端必须继续用 JSONB tombstone 过滤，否则已删除记录可能显示。

B 轮前必须做：

- 以 postgres 创建函数并验证 `prosecdef=true`、`proacl` 只含预期角色；
- 双账号测试 A 不能读/写 B；
- `anon` 无法执行任何 Sidecar RPC；
- 确认 `authenticated` 没有 Sidecar 表直接 DML 权限；
- 确认触发器在 RLS 下仍能写入（owner/BYPASSRLS）。

### 3.8 问题 8：旧客户端和新客户端同时保存是否始终一致？

**在现有 RPC/CAS 前提下，是；有两个边界。**

一致的原因：

- 新旧客户端都调用同一个 `save_user_projects`；
- 触发器从同一次提交的 `new.projects`/`old.projects` 派生 Sidecar；
- CAS 只允许一个基础版本成功；失败方不触发 Sidecar；
- 读取/回填/校验用 `FOR SHARE`/`FOR UPDATE` 串行化，避免读到中间状态；
- 旧客户端继续读 JSONB；新客户端在 P2-A 也默认读 JSONB，Sidecar 只做影子/后续切换。

边界：

1. **旧客户端直接 `UPDATE user_projects` 绕过 RPC**：触发器仍会同步最终 JSONB，但并发覆盖风险是既有的，不由 Sidecar 引入。当前 schema 仍给 authenticated 直接 insert/update 权限；若要彻底消除，需要后续收紧为 RPC-only，但这会影响旧客户端，不能在 P2-A 随意做。
2. **旧客户端省略某个历史 key**：增量函数按“未知”处理，不删除该 kind；可能留下 Sidecar 孤儿，`pf_verify_history` 会报告，读取保持 JSONB。不会因为“省略字段”而误删 Sidecar。
3. 旧客户端不包含 tombstone 时，JSONB 仍是权威；Sidecar 的 `deleted_at` 跟随新 JSONB，不做额外推断。

结论：P2-A 不要求所有客户端同时升级；但不能假设旧客户端绕过 CAS 直接写表。

### 3.9 问题 9：删除、恢复和物理清理是否会造成丢失或复活？

**软删除/恢复安全；物理清理已移除。**

- 删除：记录从 JSONB 数组移除 + tombstone；Sidecar `deleted_at` 非空，行保留；
- 恢复：记录加回数组并释放 tombstone；增量 UPSERT 清空 `deleted_at`；
- 只加回记录但不释放 tombstone：Sidecar 保持删除，`pf_verify_history` 报差异，读取不会切换；
- 复制记录 `copiedFrom` 被 tombstone：按 `id` 或 `copiedFrom` 判定删除，避免副本复活；
- 项目/任务删除：历史不删，Sidecar 不动；
- 物理清理：P2-A **不提供 RPC**。被删除记录已不在 JSONB 数组中，Sidecar 软删除行可能是服务端唯一副本；在导出/恢复流程就绪前物理删除会造成不可逆丢失；
- 未来物理清理：必须 owner-only、先导出、至少 180 天、按 ID 排序、确认旧客户端已升级；否则可能丢失唯一副本或让旧设备复活记录；
- tombstone 180 天过期后，旧设备仍可能把记录带回，这是既有边界，P2-A 不改变。

### 3.10 问题 10：100 / 1,000 / 5,000 / 10,000 条性能测试

见第 5 节。核心验收：

- 普通任务编辑：Sidecar 写 0 行；
- 单记录增/改/删/恢复：Sidecar 写 ≤ 2 行；
- 10,000 条时增量单记录操作不随 N 线性写入；
- 回填必须可完成或明确维护窗口；
- 无死锁、无超时、锁等待在门槛内；
- 操作后 `pf_verify_history` 返回 `ok=true`。

---

## 4. 全量 UPSERT 与增量同步比较

| 维度 | 全量 UPSERT | 增量同步（修订后） |
|---|---|---|
| 新增 1 条 | 重写 N 行 | 1 行 UPSERT |
| 修改 1 条 | 重写 N 行 | 1 行 UPSERT |
| 删除 1 条 | N 行 UPSERT + 1 行软删除 | 1 行软删除 |
| 恢复 1 条 | 重写 N 行 | 1 行 UPSERT |
| 普通任务编辑 | 0 行 | 0 行 |
| tombstone 变化 | 重写 N 行 | 只写状态变化记录；可能扫描四类 |
| 实现复杂度 | 低 | 中高（old/new map、tombstone 状态、缺 key 规则） |
| 失败面 | 单条语句失败整体回滚 | 同样整体回滚；但分支更多，需要状态矩阵测试 |
| 10,000 条写入放大 | 10,000× | 约 1× |
| 适合场景 | 回填、INSERT 回退 | 正常保存 |

**结论：正常保存使用增量；全量只保留给回填和缺少 old 文档的回退。**

---

## 5. Staging 测试方案

### 5.1 环境

- 独立 Supabase 测试项目，不使用生产项目；
- 专用测试账号 A/B；
- 不使用 `service_role` 写业务数据；owner 仅用于执行审核后的 SQL 和查看统计；
- 关闭/固定影响测量的因素：同区域、预热缓存、固定数据分布、同一浏览器/网络。

### 5.2 数据规模

按第 2.1 节分布生成 100 / 1,000 / 5,000 / 10,000 条历史，写入一个 `__planflow_meta__` 项目。

### 5.3 场景矩阵

每个规模执行以下场景，至少 30 次，报告 p50/p95/p99：

| 编号 | 场景 | 预期 Sidecar 写行数 | 关键观测 |
|---|---|---:|---|
| P1 | 普通任务编辑，历史不变 | 0 | 触发器执行时间、JSONB 比较耗时 |
| P2 | 新增 1 条计时 | 1 | RPC 总耗时、触发器耗时、锁等待 |
| P3 | 修改 1 条计时（`actualHoursApplied`） | 1 | 同上 |
| P4 | 修改 1 条复盘正文 | 1 | 同上 |
| P5 | 删除 1 条计时 + tombstone | 1 | 软删除行数、四类扫描耗时 |
| P6 | 恢复 1 条计时 | 1 | `deleted_at` 清空、UPSERT 行数 |
| P7 | 添加 tombstone 但记录仍在数组 | 1 | 状态变化、`deleted_at` |
| P8 | 复制记录 `copiedFrom` 被 tombstone | 1 | 副本不复活 |
| P9 | 单个 kind 数组重排、内容不变 | 0 | 不写行 |
| P10 | 旧数组缺 key，新数组有数据 | 1×新记录数 | 不删除旧 Sidecar 孤儿 |
| P11 | 全量回填 | N | 总耗时、锁持有时间、WAL、超时 |
| P12 | 回填中并发保存 | — | 保存等待时间、无死锁 |
| P13 | 回填取消/超时 | — | 全回滚、`backfilled_at` 为空、可重试 |
| P14 | 读取 `pf_get_history` | 0 | 四类返回耗时 |
| P15 | `pf_verify_history` | 0 | 校验耗时、`ok=true` |
| P16 | 双账号 RLS | 0 | A 不能读/写 B |
| P17 | anon 调 RPC | 0 | 权限拒绝 |
| P18 | 直接表 DML | 0 | 权限拒绝 |

### 5.4 指标采集

- 客户端：`performance.now()` 包住 `supabase.rpc`，记录 p50/p95/p99；
- 服务端：`pg_stat_statements` 的 `total_exec_time`/`calls`；
- 行数：`pg_stat_user_tables.n_tup_ins`/`n_tup_upd` 前后差值，或测试前后 `count(*)` 与 `updated_at`；
- 锁：`pg_locks`、`pg_stat_activity.wait_event_type='Lock'`，测试期间采样；
- WAL/膨胀：`pg_relation_size`、`pg_stat_user_tables.n_dead_tup`；
- 超时/错误：RPC error、Postgres log；
- 数据一致性：每次场景后 `pf_verify_history()`；
- 回填：总耗时、最大单次锁等待、是否超时、`backfilled_at` 是否写入。

### 5.5 建议验收门槛

这些是 B 轮的准入门槛，不是已测得结果：

| 指标 | 门槛 |
|---|---|
| 普通任务编辑（10,000 条） | Sidecar 写 0 行；服务端触发器 p95 ≤ 20 ms |
| 单记录增/改/删/恢复（10,000 条） | Sidecar 写 ≤ 2 行；服务端事务 p95 ≤ 50 ms；客户端同区域 p95 ≤ 300 ms |
| 锁等待 | 正常保存单次 ≤ 100 ms；回填/批量场景单次 ≤ 500 ms |
| 死锁 | 0 |
| statement timeout | 0 |
| 回填 100 / 1,000 条 | p95 ≤ 1 s / ≤ 3 s |
| 回填 5,000 / 10,000 条 | 单事务 p95 ≤ 10 s / ≤ 20 s；若超过，必须改分批或维护窗口 |
| 回填中并发保存 | 不超时、无死锁；保存等待 ≤ 500 ms |
| 数据一致性 | 每个场景后 `pf_verify_history().ok=true` |
| RLS/权限 | 双账号隔离、anon 拒绝、直接表 DML 拒绝 |

如果 10,000 条单记录写操作仍随 N 线性增长，说明增量没有生效，直接阻断 B。

### 5.6 失败恢复演练

| 故障 | 演练方式 | 期望 |
|---|---|---|
| Sidecar UPSERT 失败 | staging 临时加约束/触发器使插入失败 | 整个事务回滚，JSONB 未变，客户端可重试 |
| 回填超时/取消 | 设置低 `statement_timeout` 或取消语句 | 事务回滚，`backfilled_at` 为空，重试从头成功 |
| 触发器异常 | 临时让 Sidecar 写入失败 | 保存失败，不产生 JSONB-only 提交 |
| 读取 RPC 失败 | 断开/改错 RPC 名 | 客户端回退 JSONB |
| 数量/ID/内容不一致 | 手工删/改一条 Sidecar | verify 报差异，读取保持 JSONB，回填后恢复 |
| 锁等待超限 | 并发保存 + 回填 | 无死锁；超时后重试成功 |
| 物理清理 | P2-A 不应存在 RPC | authenticated 无法调用，数据保留 |

---

## 6. 本轮 SQL 修订内容

1. **全量函数改名**：`pf_sync_history_for` → `pf_reconcile_history`，只用于回填、INSERT 回退、缺少 old meta 的回退。
2. **新增增量函数**：`pf_sync_history_incremental`，按 old/new map 和 tombstone map 只写变化记录。
3. **触发器改调用增量**：UPDATE 传 `old.projects`，INSERT 传 `NULL`；保留 `sync_enabled` 检查。
4. **旧 key 安全规则**：旧数组缺少某类 key 时不做该类缺失软删除。
5. **物理清理移除**：P2-A 不再提供 `pf_purge_deleted_history`，避免删除唯一副本。
6. **回填警告**：SQL 注释明确单事务风险，>1,000 条需分批/维护窗口。
7. **排序写入**：增量 UPSERT 按 `record_id` 排序，降低锁顺序反转风险。
8. **校验/回填性能修订**：`pf_verify_history` 的 payload 比对和 tombstone 冲突检查改用 JSONB map；全量 `pf_reconcile_history` 的 tombstone 判断和缺失软删除也改用 map，避免 Sidecar 行 × JSONB 元素的 N×N 比较。
9. **verification 失效处理**：`pf_verify_history` 失败时清空 `verified_at`，避免数据漂移后仍信任旧的“已验证”状态。
10. **设计文档同步**：保存流程、权限表、回滚、测试、风险均已改为增量语义。

仍然**没有**执行 SQL，也没有改 `src/`。

---

## 7. 明确建议：是否进入 B 轮

**暂不进入正式 B 轮。**

理由：

1. 增量 SQL 是新代码，尚未在 staging 执行；没有真实语法、RLS、触发器和性能证据。
2. 回填仍是单事务，5,000～10,000 条时长事务/锁等待/超时风险未解决。
3. 10,000 条增量写入量虽然从 N 降到 1，但尚未实测；不能只凭设计判断。
4. 旧客户端缺 key、直接表更新、tombstone 过期等边界需要测试确认。
5. 读取切换的客户端代码尚未实现；B 轮若包含读切换，还需要单独的回退演练。

可以进入 **B0（staging 验证）**，但不能进入正式 B。进入 B 的门槛：

- [ ] SQL 在独立 Supabase staging 成功执行，无语法/权限错误；
- [ ] 增量状态矩阵（新增/修改/删除/恢复/tombstone/copy/缺 key）全部通过；
- [ ] 100 / 1,000 / 5,000 / 10,000 条性能达到第 5.5 节门槛；
- [ ] 回填要么改为分批/版本感知，要么有明确维护窗口且实测不超时；
- [ ] 双账号 RLS、anon 拒绝、直接表 DML 拒绝通过；
- [ ] 事务失败、回填取消、读取失败、验证不一致的恢复演练通过；
- [ ] 确认 `pf_verify_history().ok=true` 后才允许考虑读取切换。

在上述门槛全部通过前，不建议把 P2-B 标记为完成，也不建议对真实用户执行 Sidecar 回填。
