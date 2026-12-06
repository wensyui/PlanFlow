# Phase 27 A 账号恢复

> 状态：**已执行并通过真实 Supabase 恢复（2026-12-06）**。
> 原则：A 保留原 Auth UID；B 只读；C 当时为 v20，未改变；不创建 D；不使用 SQL/DDL/service_role。

## 1. 目标数据

- 一个最小项目 `a-clean`（1 阶段 / 1 任务，`isDemo=false`）；
- `__planflow_meta__` 全空：reviews/timeEntries/focusSessions/checkin/summaries 均为空；
- `activeTimer=null`、`activePomodoro=null`、`tombstones=[]`；
- 只通过产品 UI 导入；不改 Auth UID。

## 2. A 执行前状态与实际分支

执行前 A v653、activePomodoro=true，已只读备份 A 完整行到 `.a-backups/`。

| 分支 | 条件 | 预期 RPC | 版本 |
|---|---|---|---:|
| S | activePomodoro.endsAt 已过期 | login-settle 1 + reset-import 1 | 653→655 |
| N | 暂停/未来/无 activePomodoro | reset-import 1 | 653→654 |

实际走**分支 S**：login-settle + reset-import，2 次成功，A v653→655；无额外 RPC、无 CAS false、无 normalize 修复。恢复后 A 为 `projects=[a-clean]`、meta 空、tombstones=[]、active null，Auth UID 不变。

## 3. 测试代码

- `tests/e2e/a_reset_common.py`：干净目标、备份格式、分支与预算校验。
- `tests/e2e/a_account_reset.py`：A-only 预检/备份/恢复运行器；默认不运行。
- `tests/e2e/a_ab_isolation_readonly.py`：A+B 只读隔离，拦截并 abort 全部保存 RPC。
- `tests/e2e/phase27_a_reset_mock.py`：本地 Mock 验证 S/N 分支、RPC/version、备份格式和负向校验。
- `tests/e2e/phase27_ab_isolation_mock.py`：本地 Mock 验证 A+B 只读隔离和保存 RPC 拦截。

## 4. 验收结果（已通过）

- A UID 不变；
- A `projects=[a-clean]`，完整列表等于干净目标；
- meta 全空，tombstones=[]，active null；
- A version 从 v653 到 v655（分支 S）；
- B v82 完整行不变；C 当时 v20 完整行不变；
- A 备份存在且未被修改；
- A+B 隔离：交叉 SELECT 0 行，无保存 RPC，A/B version 不变。

执行命令为 `python tests/e2e/a_account_reset.py --run` 与 `python tests/e2e/a_ab_isolation_readonly.py --account AB`，均需单独授权；本轮未重跑。
