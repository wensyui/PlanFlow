# Phase 26 真实 Supabase 合并验收方案（C-only）

> 状态：**已执行并通过真实 Supabase 验收（2026-12-06）**。C1–C8、C7 retry、C8-only 恢复均完成；C 为唯一写入账号，B 全程只读，A 停用，D 未创建。
> 账号：C 为唯一写入账号；B 只读；A 停用；D 不创建、不启用。

## 0. 执行结果

| 项目 | 结果 |
|---|---|
| C1–C8 | 通过；13 次成功写 + 4 次 CAS false；C8 恢复 1 次成功 |
| C7 retry | 通过；v17→v19，2 次成功 + 1 次 CAS false，无 setup |
| C8-only | 通过；v19→v20，固定 v6 备份，1 次成功 + 0 CAS false，无额外 RPC |
| Phase 26 结束时 C | v20；完整 `projects` 等于 v6 备份 |
| B | v82 全程不变；完整行深比较一致 |
| A / D | A 未参与；D 未创建、未启用 |
| 后续 | Phase 27A 以 C v32 为基线，结束时 v50，业务数据恢复到 C v20 备份；本文件不把 Phase 27A 的 RPC 计入 Phase 26 预算 |

## 1. 唯一 version 基准

每个成功 `save_user_projects` 使 version +1；CAS 失败不增加。

| 测试 | 起始 | 成功 RPC | CAS false | 结束 | 关键动作 |
|---|---:|---:|---:|---:|---|
| c1-pristine-demo | 6 | 0 | 0 | 6 | 精确示例草稿被忽略 |
| c2-keepboth-noop | 6 | 0 | 0 | 6 | keep-both 结果等于云端 |
| c3-auto-noop | 6 | 1 | 1 | 7 | remote 成功；main 旧请求 false；无第三次保存 |
| c4-cross-keepboth | 7 | 3 | 0 | 10 | setup 8、remote 9、keep-both 10 |
| c5-cross-auto | 10 | 3 | 1 | 13 | setup 11、remote 12、main false、merge 13 |
| c6-base-cross-auto | 13 | 3 | 1 | 16 | setup 14、remote 15、main false、merge 16 |
| c7-tombstone-auto | 16 | 3 | 1 | 19 | setup 17、remote 18、main false、merge 19 |
| c8-restore | 19 | 1 | 0 | 20 | 导入 C v6 备份 |

写测试合计：**13 次成功 + 4 次 CAS false**。恢复：**1 次成功**。总成功 RPC：**14 次**；总 RPC：**18 次**；happy path 最终 version：**20**。

### C7 retry（执行时 C 已到 v17）

真实验收在 C7 setup 成功后因测试脚本过早检查 held 请求而停止；C 当前为 v17、`[phase26-a, phase26-b]`、无 tombstone。重测不能再次 setup，使用独立预算：

| 测试 | 起始 | 成功 RPC | CAS false | 结束 | 关键动作 |
|---|---:|---:|---:|---:|---|
| c7-tombstone-retry | 17 | 2 | 1 | 19 | remote 18、main false、merge 19 |

C7 retry 不包含 setup 成功；C v6 原始备份保留，不覆盖。C8 仍从 v19 开始，保持 19→20。

## 2. C3–C8 逐条事件清单

recorder 必须同时断言 `page`、`request_phase`、`base`、`saved`、`version`、`payload.project_ids`、`payload.has_meta`、`payload.tombstone_keys`，不能只依赖总 RPC 数。

### C3：6→7

| page | request_phase | base | saved | version | project_ids |
|---|---|---:|---|---:|---|
| remote | remote-edit | 6 | true | 7 | `[P]` |
| main | main-import | 6 | false | 7 | `[]` |

无自动合并保存。

### C4：7→10

| page | request_phase | base | saved | version | project_ids |
|---|---|---:|---|---:|---|
| setup | setup | 7 | true | 8 | `[A,B]` |
| remote | remote-import | 8 | true | 9 | `[B,D]` |
| main | keep-both | 9 | true | 10 | `[A,B,C,D]` |

### C5：10→13

| page | request_phase | base | saved | version | project_ids |
|---|---|---:|---|---:|---|
| setup | setup | 10 | true | 11 | `[A,B]` |
| remote | remote-import | 11 | true | 12 | `[B,D]` |
| main | main-import | 11 | false | 12 | `[A,C]` |
| main | auto-merge | 12 | true | 13 | `[A,B,C,D]` |

### C6：13→16

| page | request_phase | base | saved | version | project_ids |
|---|---|---:|---|---:|---|
| setup | setup | 13 | true | 14 | `[A,B]` |
| remote | remote-import | 14 | true | 15 | `[B]` |
| main | main-import | 14 | false | 15 | `[A]` |
| main | auto-merge | 15 | true | 16 | `[A,B]` |

### C7：16→19

| page | request_phase | base | saved | version | project_ids | tombstone_keys |
|---|---|---:|---|---:|---|---|
| setup | setup | 16 | true | 17 | `[A,B]` | `[]` |
| remote | remote-edit | 17 | true | 18 | `[A,B]` | `[]` |
| main | main-delete | 17 | false | 18 | `[B]` | `[project:A]` |
| main | auto-merge | 18 | true | 19 | `[B]` | `[project:A]` |

### C7 retry：17→19（无 setup）

| page | request_phase | base | saved | version | project_ids | tombstone_keys |
|---|---|---:|---|---:|---|---|
| remote | remote-edit | 17 | true | 18 | `[A,B]` | `[]` |
| main | main-delete | 17 | false | 18 | `[B]` | `[project:A]` |
| main | auto-merge | 18 | true | 19 | `[B]` | `[project:A]` |

C7 retry 必须等待删除触发的 500ms 防抖保存请求真正发出并被 route hold；不能删除后立即断言。held 请求必须满足：

- `base=17`
- `project_ids=[phase26-b]`
- `has_meta=true`
- `tombstone_keys=[project:phase26-a]`

若 15 秒内未 held，诊断必须区分：删除 UI 未成功、状态已更新但请求未发出、请求已发出但未被拦截、请求已 held 但后续 CAS/合并失败。

### C7 时序根因与修复

- 删除确认调用 `updateProjects`（`src/App.tsx:1677`），状态更新本身不直接发 RPC。
- `projects` 变化后的 effect（`src/App.tsx:566` 起）设置 `cloudPendingRef` 并 `scheduleCloudFlush(500)`。
- 因此删除确认、项目卡片消失后，保存请求仍可能尚未发出；旧测试立即断言 `held`，导致 C7 失败。
- 修复后的真实测试等待最多 15 秒，直到 `save_user_projects` 请求真正被 route hold；随后校验 `base=17`、`project_ids=[B]`、`tombstone_keys=[project:A]`。
- 本地 Mock `phase26_c7_tombstone_mock.py` 已复现该 500ms 时序并通过。

### C8：19→20

完整套件中的 C8 使用运行起始的 v6 备份。执行 C8-only 时真实 C 已到 v19，因此单独重测必须使用 C8-only 模式：

```bash
python tests/e2e/real_merge_fix.py --account C c8-restore-v6
```

- 恢复源固定为 `tests/e2e/.c-backups/c-preflight-v6-20261206T100537Z.json`。
- 校验文件 SHA256 `8d5978...`、account=C、user_id=C、row version=6、meta、tombstones=[]、activeTimer/activePomodoro=null，且 normalize changed=false/equal=true。完整 SHA 以 `real_merge_fix.py` 中的 `C8_BACKUP_SHA` 为准。
- 当前 C 必须为 v19、`[phase26-b]`、tombstone `project:phase26-a`、active null；B 必须为 v82 且等于原始快照。
- 只通过产品 UI 导入备份的 `row.projects`，不使用运行时云端数据作为恢复目标。

| page | request_phase | base | saved | version | project_ids | tombstone_keys |
|---|---|---:|---|---:|---|---|
| main | restore-v6 | 19 | true | 20 | `["bc-c"]` | `[]` |

RPC 预算：成功 **1**、CAS false **0**、额外 RPC **0**。

恢复后必须使用完整列表深比较：

```python
restored["projects"] == backup_row["projects"]
```

同时校验 meta 全部已知字段、tombstones=[]、activeTimer/activePomodoro=null、C user_id 不变；updated_at 会变化，version=20。C v6 备份文件 SHA256 必须保持不变；B 完整行必须保持不变。

## 3. 数据与恢复要求

- C4：ACK/base `[A,B]` v8；本地草稿 `[A,C]`；云端 `[B,D]` v9；keep-both 保存 `[A,B,C,D]` v10。
- C5：ACK `[A,B]` v11；main pending `[A,C]`；remote `[B,D]` v12；自动合并 `[A,B,C,D]` v13。
- C6：ACK `[A,B]` v14；main pending `[A]`；remote `[B]` v15；merged==base 但 remote 已变，保存 `[A,B]` v16。
- C7：ACK `[A,B]` v17；main 删除 A（含 project tombstone）；remote 编辑 A v18；合并删除 A、保留 B v19。
- C8：备份必须包含 meta、tombstones 和全部业务字段；导入前 C 的 activeTimer/activePomodoro 必须为 null；恢复后 `projects` 深相等；version 变为 20，`updated_at` 不恢复原值。

## 4. 只读 B 与失败处理

- B 不登录 UI、不导入、不写；前后完整行（projects/version/updated_at）深比较必须一致。
- 任一事件、base、version、payload 或数据不符：立即停止，不重试、不继续后续测试。
- 超时或结果不明：先只读查询 C/B 实际状态，再决定是否用 C 备份恢复。
- 恢复失败：保留 `.c-backups/` 备份并停止；不使用 SQL/service_role。
- 本地 Mock 已验证：完整项目/meta/tombstones/normalize round-trip 深相等；产品导入后云端文档与备份深相等，刷新后仍相等；若备份含过期 activePomodoro，产品会自动结算并产生额外 RPC，因此 C8 必须排除 active 状态。

## 5. 本地验证命令

```bash
python tests/e2e/real_merge_fix.py --self-check
python tests/e2e/real_merge_fix.py --list
python -m py_compile tests/e2e/real_merge_fix.py tests/e2e/real_supabase.py
python tests/e2e/real_supabase_guard_test.py
python tests/e2e/phase26_restore_roundtrip.py
python tests/e2e/phase26_c7_tombstone_mock.py
python tests/e2e/phase26_c8_restore_mock.py
node tests/unit.test.mjs
npm run build
```

## 6. C7 retry 真实重测记录（已执行）

1. 只读确认 C：version **17**、project_ids `[phase26-a, phase26-b]`、tombstone_keys `[]`、activeTimer/activePomodoro null；B version **82** 且完整行等于原始快照。
2. 保留并校验 C v6 原始备份 `c-preflight-v6-20261206T100537Z.json`，不覆盖；不创建新的 setup。
3. 只运行 `python tests/e2e/real_merge_fix.py --account C c7-tombstone-retry`；不得运行 C1–C6、C8。
4. 预期：remote edit v18、main delete CAS false v18、auto-merge v19；2 次成功 + 1 次 CAS false；最终 C `[phase26-b]` + `project:phase26-a` tombstone。
5. 执行后只读核对 C version=19、项目/tombstone、B 完整行不变；C8 随后单独执行并通过。

## 7. C8-only 真实执行记录（已执行）

1. 只读确认 C v19、`[phase26-b]`、`project:phase26-a`、active null；B v82 且完整行等于原始快照。
2. 校验固定 v6 备份 SHA256、account、user_id、row version=6、meta、tombstones=[]、active null、normalize clean；备份只读，不覆盖。
3. 只运行 `python tests/e2e/real_merge_fix.py --account C c8-restore-v6`；不运行 C1–C7、不运行 C9。
4. 预期唯一 RPC：page=main、request_phase=restore-v6、base=19、saved=true、version=20；成功 1、CAS false 0、额外 RPC 0。
5. 恢复后完整列表深比较 `restored["projects"] == backup_row["projects"]`；meta/tombstones/active 全量校验；B 完整行不变；v6 备份 SHA256 不变。
6. 任一预检、normalize、RPC、深比较或 B 对照失败：立即停止，不重试、不自动恢复、不使用 SQL/service_role。
