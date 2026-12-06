# Phase 27A：reviews / checkin / timer C-only 验收

> 状态：**本地 Mock 与真实 Supabase 均通过（2026-12-06）**。C v32→50；18 次成功、0 CAS false、0 额外 RPC；A/B 不变。
> 账号：C 唯一写入；A/B 只读；D 不创建。

## 1. 执行顺序与预算

C 起始 v32（业务数据等于已批准 C v20 备份）。

| 测试 | 成功 RPC | 额外/CAS false | 版本 |
|---|---:|---:|---:|
| reviews | 1 | 0 | 32→33 |
| checkin | 5 | 0 | 33→38 |
| timer | 11 | 0 | 38→49 |
| C v20 恢复 | 1 | 0 | 49→50 |

合计：**18 次成功、0 CAS false、0 额外 RPC**。

## 2. C v20 备份与恢复

- 备份：完整 `user_projects` 行到 `tests/e2e/.c-backups/c-pre-27a-v20-1796572168.json`；
- 恢复源：该备份的 `row.projects`；
- 恢复方式：产品 UI 导入，不直接调用数据库；
- 恢复后：C version=50，`projects` 完整列表等于 v20 备份；
- 禁止使用 C v6 备份（会回退到旧数据）。

## 3. 测试覆盖

- reviews：C 保存复盘，第二 context 刷新后复盘历史可见；1 次保存；最终 meta reviews=1。
- checkin：创建常驻任务、两次打卡、编辑、删除；5 次保存；最终 checkinTasks/checkinRecords 为空。
- timer：导入双任务项目、双 context 计时互斥、结束计时、三级子任务、执行记录新增/编辑、任务排序、归档/恢复；11 次保存；timer 阶段结束时 project=`real-timer`、timeEntries=1、active null；随后由 v20 备份恢复。

## 4. 断言

- 每条保存事件：base 连续、saved=true、version 连续、has_meta=true；
- reviews/checkin 事件 project_ids 为 `bc-c`，timer 为 `real-timer`；
- 最终 C 数据、meta、active、tombstones；
- A 仍为 clean v655；B 仍为 v82 且等于原始快照；C 恢复后完整相等；
- 任何额外 RPC、CAS false、版本 overshoot、A/B 变化立即停止；失败时输出事件链和最后只读状态。

## 5. 真实执行结果（2026-12-06）

- 命令：`python tests/e2e/real_phase27a.py --account C`；
- 结果：**18 次成功、0 CAS false、0 额外 RPC**；
- C：v32→50；reviews 1 次（32→33）、checkin 5 次（33→38）、timer 11 次（38→49）、v20 恢复 1 次（49→50）；
- 恢复前：C v49，`projects=[real-timer]`，meta reviews=1、timeEntries=1、checkin 为空、active null；
- 恢复后：C v50，`projects` 完整列表等于 C v20 备份（`bc-c`），meta 回到备份状态（reviews=0、timeEntries=0），`activeTimer=null`、`activePomodoro=null`；
- A 保持 v655、B 保持 v82 且完整数据不变；D 未创建；
- 未使用 SQL/DDL/service_role，恢复通过产品 UI 导入完成。

## 6. 本地证据

- `phase27a_realflow_mock.py`：PASS
- `phase27a_debounce_mock.py`：PASS（<500ms 合并 1 次、>500ms 2 次、CAS false/额外 RPC/overshoot 拒绝、异常输出事件和最后 C 行）
  - 直接执行真实 flow 函数；
  - reviews 1 次，32→33；
  - checkin 5 次，33→38；
  - timer 11 次，38→49；
  - C v20 恢复 1 次，49→50；
  - 负向：额外 RPC、CAS false 均被拒绝；
  - A/B 数据不变。
