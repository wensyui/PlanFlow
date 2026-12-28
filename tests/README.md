# PlanFlow 测试

本目录包含本地回归测试，不引入 npm 依赖。

## 单元测试

```bash
node tests/unit.test.mjs
```

覆盖：

- `normalizeProjects` 对合法示例数据的 round-trip 与幂等性
- 扩展字段保留、危险键过滤
- 稀疏数据与旧版字符串字段兼容
- **B6**：`null` 日期计入修复报告且二次 normalize 不再变化
- 任务状态级联规则、本地日期函数
- 模板应用递归重置、嵌套子任务 ID、`manualActualHours` 清理
- 专注秒数计入实际工时、删除专注记录回减
- 备份提醒周期、复盘自动汇总、账号切换识别、导航页面元数据
- 云同步/keep-both/合并 no-op 相关纯逻辑

当前基线：**100 个用例通过**（2026-12-12）。

测试脚本使用项目内已安装的 `typescript` 将纯逻辑模块编译到系统临时目录，运行后清理。

## AI 页面缓存测试

```bash
node tests/ai-page-cache.test.mjs
```

覆盖纯内存缓存的按 userId 隔离、单用户/全部清理、模型按 config 隔离、对话只保留最近 50 条且不截断原始数组，以及账号级 epoch：清理后旧请求即使晚到也不能回写缓存。缓存不持久化、不包含密钥。基线 **1/1**。

## AI 功能分类测试

```bash
node tests/ai-features.test.mjs
```

确认当前自动记录的功能分类只有 `query` / `mutate`；`review/risk/breakdown/daily-plan/config_test` 仅保留在历史枚举中用于读取旧记录，不再作为新补记或筛选选项；手工补记 API 也只接受当前分类。基线 **1/1**。

## AI 意图路由测试

```bash
node tests/ai-intent.test.mjs
```

覆盖 `chat` / `query` / `operation` 确定性路由，包括今天任务、项目进度、打卡查询、创建任务、修改截止日期、删除打卡、智能任务拆解、解释型问题和普通聊天。基线 **29/29 场景通过**（2026-12-11）。

## AI 命令层测试

```bash
node tests/ai-commands.test.mjs
```

覆盖 8 个只读命令（含打卡查询与写操作目标）的白名单与原型链拒绝、显式 `plan:read` 权限、参数与边界校验、用户数据隔离、空结果、条数与文本裁剪、统计口径、提醒口径、每日计划本地日期语义、只读不可变以及敏感字段白名单。基线 **17/17 通过**（2026-12-10）；不访问网络、数据库或真实 Provider。

## AI 上下文端到端测试

```bash
node tests/ai-chat-context.test.mjs
```

覆盖客户端命令选择（今天/明天真实任务、打卡与写操作目标）、上下文构建与 UTF-8 字节预算、鉴权到 Chat Gateway 的完整 Mock 链路、system prompt 固定、不可信数据边界、恶意标题/标签/Unicode/控制字符、上下文与请求体的深度/节点/字段/字节上限、空数据、用户隔离、服务端生成 requestId、usage 记账去重和业务数据只读。基线 **18/18 通过**（2026-12-10）；不访问网络、数据库或真实 Provider。

## AI 助手辅助逻辑测试

```bash
node tests/ai-lab.test.mjs
```

覆盖正式助手移除测试页后的导航、对话历史上限与错误消息过滤、上下文摘要（空/已注入/已裁剪）、Provider 模型去重和错误映射。基线 **6/6 通过**（2026-12-09）；不渲染 React、不访问网络。

## AI 写操作纯逻辑测试

```bash
node tests/ai-write-operations.test.mjs
node tests/ai-actions.test.mjs
```

覆盖 `plan:write` 显式权限、创建/修改/删除候选与 before/after、operationId 客户端生成、字段越权、目标锁定、全文档/任务指纹 stale、10 分钟过期、重复执行、apply 失败不误标成功、删除清理（活动计时/番茄钟、专注关联、历史标签）和深冻结只读。基线 **15/15 通过**（2026-12-09）；不调用 updateProjects、不访问网络。`ai-actions.test.mjs` **20/20** 覆盖任务/项目/常驻打卡候选、`12/15` 按可信年份归一化、打卡创建不补日期、删除打卡一次更新清理任务/全部记录/汇总/tombstone、项目 create/update、`plan.create` 计划树字段/日期/数量/深度校验、客户端唯一 ID、整批失败不写入、候选字段手动编辑后重新校验、stale 与 operationId 防重（2026-12-11）。

## 服务端 Mock 测试

```bash
npx tsc -p tsconfig.functions.json
node tests/server/push.test.mjs
node tests/server/ai-security.test.mjs
node tests/server/ai-config.test.mjs
node tests/server/ai-client.test.mjs
node tests/server/ai-usage.test.mjs
node tests/server/ai-chat.test.mjs
node tests/server/ai-chat-stream.test.mjs
node tests/server/ai-conversation.test.mjs
node tests/ai-chat-stream-client.test.mjs
```

覆盖 Web Push aes128gcm 加密/解密、VAPID ES256、Supabase Auth JWT 缺失/伪造、VITE Supabase 环境别名、VAPID 公私钥不匹配、订阅跨账号隔离、endpoint 转移拒绝、多设备、Cron 去重/并发、410 清理、时区边界、失败退避、Cron Secret、Cron Worker、诊断脱敏和 fetch 绑定。当前基线：**18/18 通过**（2026-12-08）；不连接真实 Supabase、不发送真实 Push。

AI 服务端测试覆盖 AES-256-GCM keyring/AAD/密钥轮换、SSRF、安全 fetch、用量收据、服务角色表范围、Provider 注册与 OpenAI Compatible 适配、配置 CRUD/默认切换/Key 掩码、模型列表失败降级和前端 API 路径/错误映射。基线：AI security **14/14**、AI config **10/10**、AI client **6/6**、AI usage **13/13**（2026-12-10）。AI Chat Gateway（A3-1/A3-3/A3-5）Mock 测试覆盖鉴权、`AI_CHAT_ENABLED` 开关、30 次/分钟与 10 次/10 秒限流、Mock 回复、成功/失败用量记账、非法请求不记账、Key/密文/Base URL 不泄露、`AI_WRITE_ENABLED` 与 Preview 分支 fail-closed、mutate JSON 校验、多操作/非法输出拒绝、UUID requestId、usage 写入失败不阻断回答（`usageRecorded=false`）和 `invalid_output` 记账；基线 **18/18**（2026-12-09），不调用真实 Provider。

A3-4 流式与单会话补充：
- `tests/server/ai-chat-stream.test.mjs` **19/19**：SSE 事件顺序、OpenAI Compatible 流式解析、reasoning 不转发、Provider 错误/超时/取消、usage 失败不阻断、mutate 单候选、auto 意图回答/操作候选/非法操作、可信日期时区注入、`12/15` 归一化、invalid_output、持久化 user/assistant、忽略客户端历史、`clientMessageId` 重放不重复调用 Provider、清除期间 generation stale 不复活会话。
- `tests/server/ai-conversation.test.mjs` **7/7**：GET 会话/消息 DTO（不返回 `user_id`）、DELETE 调用 service-role RPC、PATCH operation state、开关关闭和缺失 Token 拒绝。
- `tests/ai-chat-stream-client.test.mjs` **5/5**：分块 SSE 解析、auto + 时区请求体、JSON 错误、缺失完成事件、调用方取消。
- 这些测试不连接真实 Supabase、不执行 Migration、不调用真实 Provider。

## 浏览器回归测试

前置条件：

- Node.js 20+
- Python 3.10+
- `pip install playwright`
- 可用的 Chrome（脚本优先使用系统 Chrome；也可改为 `python -m playwright install chromium`）

运行全部本地回归：

```bash
python tests/e2e/phase1_fixes.py
python tests/e2e/phase2_sync.py
python tests/e2e/phase3_ux.py
python tests/e2e/phase4_ux.py
python tests/e2e/phase5_ux.py
python tests/e2e/phase6_ux.py
python tests/e2e/phase7_storage.py
python tests/e2e/phase8_p1.py
python tests/e2e/phase9_ui_polish.py
python tests/e2e/phase10_mobile.py
python tests/e2e/phase11_followup.py
python tests/e2e/phase12_round3.py
python tests/e2e/phase13_round4.py
python tests/e2e/phase14_desktop_restore.py
python tests/e2e/phase15_first_phase.py
python tests/e2e/phase16_pwa.py
python tests/e2e/phase17_merge_sync.py
python tests/e2e/phase18_realtime_mock.py
python tests/e2e/phase19_bc_mock.py
python tests/e2e/phase20_bc_event_mock.py
python tests/e2e/phase21_pending_conflict_mock.py
python tests/e2e/phase22_concurrent_conflict_mock.py
python tests/e2e/phase23_keepboth_demo_repro.py
python tests/e2e/phase23_keepboth_noop.py
python tests/e2e/phase23_pristine_draft.py
python tests/e2e/phase24_auto_merge_noop.py
python tests/e2e/phase25_keepboth_cross.py
python tests/e2e/phase26_restore_roundtrip.py
python tests/e2e/phase26_c7_tombstone_mock.py
python tests/e2e/phase26_c8_restore_mock.py
python tests/e2e/phase27_a_reset_mock.py
python tests/e2e/phase27_ab_isolation_mock.py
python tests/e2e/phase27a_realflow_mock.py
python tests/e2e/phase27a_debounce_mock.py
python tests/e2e/phase28_startup_gate.py
python tests/e2e/phase29_sync_reliability.py
python tests/e2e/phase30_web_push.py
python tests/e2e/phase31_ai_config.py
python tests/e2e/phase32_ai_usage.py
python tests/e2e/phase33_ai_demo.py
python tests/e2e/phase36_ai_assistant.py
python tests/e2e/ag34_week.py
python tests/e2e/ag35_intent.py
python tests/e2e/phase37_p1_4_mobile.py
python tests/e2e/phase38_p1_4_1_mobile.py
python tests/e2e/phase39_p1_4_2_fixes.py
python tests/e2e/phase41_schedule_plan.py
python tests/e2e/phase42_plan_create.py
python tests/e2e/phase43_checkin_link.py
python tests/e2e/phase44_daily_plan_ux.py
python tests/e2e/ui_smoke.py
```

> AI 测试工作台已移除；`phase34_ai_lab.py` / `phase35_ai_write.py` 文件保留作历史参考，不再纳入当前验收。

> `phase31_ai_config.py` 新增 AI 管理配置缓存回归：二次进入优先展示、后台刷新，以及认证失效后清理缓存并进入登录状态。

> `phase39_p1_4_2_fixes.py` 覆盖 P1-4.2：AI 服务隐藏 checkbox 点击区域、手机/桌面拖出时间轴清除 `plannedStart/plannedEnd`、pointercancel/Escape 不误取消，以及多级页面冷启动父链（reviews/data-management/assistant）、刷新不重复建链、应用内连续导航、Android Chrome 子页返回、编辑复盘弹窗返回、编辑复盘输入焦点两步关闭和统计页复盘编辑失焦后返回（Android UA + display-mode standalone shim 模拟）。双击退出已放弃；真实 Android PWA 系统返回仍需真机验证。

> History 诊断：启动必打一条 `[PlanFlow history] boot`（JS 哈希、Service Worker controller、display-mode、referrer 类型、history 快照）。详细 push/replace/popstate/sentinel/exit-guard 日志通过 `localStorage.planflow-history-debug=1` 或 URL `?historyDebug=1` 开启；不记录用户业务数据。

> `phase38_p1_4_1_mobile.py` 覆盖 P1-4.1：日历与每日计划的 280ms 长按激活、快速滑动不触发拖动、二级页冷启动父级历史、菜单 sentinel 折叠导航；AI 登录间距与桌面 AI 工具栏断言并入 `phase36_ai_assistant.py`。手机触摸通过 CDP 模拟；真实 Android Chrome/PWA 的返回键与软键盘仍需人工验证。

> `phase37_p1_4_mobile.py` 覆盖 P1-4 移动端交互：日历触摸拖拽改期、看板长按跨列改状态与同阶段排序、单 sentinel 返回层级（弹窗/嵌套 Select/抽屉）、未保存表单确认、输入框优先失焦、AI 输入页返回，以及桌面 HTML5 拖拽和 Esc 不变。桌面端功能路径不应因该套件产生改动；Android/iOS 真机仍需单独验收。

> `phase41_schedule_plan.py` 使用 Mock Supabase 和 Mock AI SSE，验证智能每日计划的预览、多任务/不连续时段/单任务拆分、批量确认、取消、已有时间块冲突和一次性写入；不调用真实 DeepSeek，不验证真实网络时延。

> `phase42_plan_create.py` 使用 Mock Supabase 和 Mock AI SSE，验证 `plan.create` 的计划树预览、项目/阶段/任务/子任务编辑、一次性创建新项目、取消不写入，以及既有项目不受影响；不调用真实 DeepSeek。

> `phase43_checkin_link.py` 使用 Mock Supabase，验证任务关联已有打卡、解除关联、创建并关联打卡、每日计划打卡入口、跨日期多时段展示、删除任务保留打卡，以及删除打卡自动清理任务关联；不调用真实 AI。

> `phase44_daily_plan_ux.py` 使用本地存储，验证每日计划多时段单段编辑/删除/新增/拖出、已排期任务再次拖入、同任务时段冲突、任务表单不再编辑排期、首页当前时段入口、桌面分栏收起/拖动、手机日期栏折叠、待排列表完整滚动和打卡视觉标记；不连接 Supabase，不调用 AI，不验证真实设备触感。

> `phase36_ai_assistant.py` 的扩展用例验证 AI 助手二次进入优先展示缓存、后台刷新、清空会话后缓存不复活，以及 60 条历史仍完整加载。

> `phase36_ai_assistant.py` 使用 Mock Supabase、Mock `/api/ai/conversation` 和 Mock SSE `/api/ai/chat/stream`，验证正式 AI 助手桌面/手机布局、无手动模式、页面不整体滚动、单行输入、发送按钮在输入框右侧、手机返回/居中标题/图标设置、紧凑输入栏、未登录卡片留白、流式回答、Markdown 表格/代码/引用、raw HTML 过滤、折行、刷新后恢复会话、清除确认、usage 失败提示、Provider 错误、任务截止日期/创建任务/常驻打卡候选、删除打卡预览、候选字段手动编辑、取消/确认、operation state 持久化、刷新后 applied 恢复、非法操作不显示候选及真实 `updateProjects` 写入。实际 Cloudflare SSE、真实 Supabase 会话表和真实 DeepSeek 仍未验收。

> 备份依赖说明：`phase26_c8_restore_mock.py` 需要本地 `tests/e2e/.c-backups/` 中的固定 C v6 备份；`phase27a_realflow_mock.py` 需要固定 C v20 备份。这些目录被 `.gitignore` 忽略，干净 clone 不能直接运行这两个 Mock。真实执行器还依赖 `.a/.c/.d-backups/` 和已授权的测试账号；它们不是 CI 测试。缺少备份时必须停止，不能用猜测数据替代。

## P1-1 收尾记录（2026-12-08）

- Commit A `2258861`：绑定注入的 fetch、增加脱敏诊断（method/fetcherIsGlobal/errorMessage），并刷新 VAPID JWT 测试夹具；不包含测试通知路由。
- 移除 Preview-only 测试通知：UI、`sendTestPush`、`/api/push/test`、`PUSH_TEST_ENABLED`/`CF_PAGES_BRANCH` 专用类型、`getOwnSubscriptionByEndpoint` 和测试路由用例；保留正式订阅、退订、状态查询、Cron dispatch 和核心测试。
- `node tests/unit.test.mjs`：**78/78 通过**。
- `node tests/server/push.test.mjs`：**18/18 通过**。
- `python tests/e2e/phase30_web_push.py`：**4/4 通过**。
- `npm run build` 通过；主 JS 799.37KB、CSS 146.08KB，Vite >500KB 提示为已知未拆包状态。
- Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 `pushManager.subscribe()` 报 `AbortError: Registration failed - push service error`；权限、SW、公钥正常，判断为该设备/浏览器系统的 Push Service/FCM 注册失败，不作为 PlanFlow 代码缺陷，不泛化到所有 Android。
- Cron/Secret 尚无完整、可复核的真实定时推送验收；真实 Supabase 测试未运行。
- 本轮未 push、未合并 main、未部署、未执行 SQL/DDL、未连接真实 Supabase。

## P0 / P1-1 收口记录（2026-12-07）

本轮不连接真实 Supabase，实跑结果：

- `node tests/unit.test.mjs`：**78/78 通过**（含 P1-1 Web Push 3 组用例）。
- `tests/server/push.test.mjs`：**16/16 通过**（2026-12-07 当时）；覆盖加密/VAPID/JWT/订阅隔离/多设备/Cron 去重/时区/410/退避/Cron Worker。
- `phase28_startup_gate.py`：**13/13 通过**；覆盖离线 ACK、未同步草稿、无 session、首次登录、登出、账号切换、直接 A→B、本地来源选择、无 ACK 失败、手动重试、云端加载超时、Auth 超时/迟到返回、本地模式/首次使用。
- `phase30_web_push.py`：**4/4 通过**；覆盖通知深链打开任务、未知任务安全降级、设置页登录要求、订阅 API 请求/退订 Mock。
- `phase29_sync_reliability.py`：**8/8 通过**；覆盖 Realtime 异常重建、重复订阅防护、Token 刷新、跨账号重试预算重置、GET/RPC 超时、RPC 已提交但响应丢失、迟到响应隔离、快速任务状态切换、重试耗尽、账号切换。
- P0 相关既有回归：phase1、phase2–13、phase15–26（含 Phase 26 C8 恢复）、phase27 的 Mock（含 Phase 27A realflow）、phase28/29、`ui_smoke.py` 通过。
- `phase8_p1.py` 的同步状态断言已从“精确等于已同步”改为“以已同步开头”，以兼容 P0-3 新增的“已同步 · 实时中断”后缀；业务断言未放宽。
- 既有失败：`phase14_desktop_restore.py` 的 reviews 1280px 布局断言在 **HEAD `99e69ca` 基线同样失败**（clear 按钮 top 差 4.5px，超过 4px 容差），不是 P0-2/P0-3 回归；本轮未修改该 UI。
- 未运行：真实 Supabase 执行器需单独授权，未运行。`phase26_c8_restore_mock.py`、`phase27a_realflow_mock.py` 已使用本地固定备份运行通过；干净 clone 仍不能直接运行。
- 离线安全闸门 `real_supabase_guard_test.py` 通过；当时生产构建 798.43KB JS / 146.08KB CSS，Vite >500KB 提示为已知未拆包状态。
- P0 已完成本地 commit；P1-1 已在 `preview/p1-1-web-push` 提交，2026-12-08 收尾 Commit A 为 `2258861`；测试通知功能已移除；未 push/deploy。

真实设备记录见 [`docs/technical-roadmap.md`](../docs/technical-roadmap.md) 的 5.3.1：用户已完成 Android 一加 Ace 5 Pro PWA 主要交互、离线修改/恢复、日历/每日计划/项目看板及触屏拖动、双设备基础同步/断网恢复；这些属于修复前基线，P0-2/P0-3 修复后尚未真机复验。

## 真实 Supabase 测试（需单独授权）

真实测试使用 `.env` 中的 A/B 专用测试账号；C 用于 B/C Realtime 隔离/切换；D 是管理员在 Supabase Auth 中预建的专用破坏性测试账号，必须显式启用。产品不提供公开注册，真实测试只验证登录/Session/同步，不再验收产品注册。不启动 Mock Supabase。必须显式选择账号，默认不会运行任何测试：

当前验收基线（2026-12-06）：**A v655（a-clean）、B v82、C v50（业务数据等于 C v20 备份）**；D 未创建。以上数值是历史执行结果，重新运行前必须只读核对，不得直接假设。

### Phase 26：C-only 合并修复验收（已真实验收通过）

```bash
python tests/e2e/real_merge_fix.py --list
python tests/e2e/real_merge_fix.py --self-check
python tests/e2e/real_merge_fix.py --account C c1-pristine-demo c2-keepboth-noop
python tests/e2e/real_merge_fix.py --account C c1-pristine-demo c2-keepboth-noop \
  c3-auto-noop c4-cross-keepboth c5-cross-auto c6-base-cross-auto \
  c7-tombstone-auto c8-restore
python tests/e2e/real_merge_fix.py --account C c7-tombstone-retry  # current C already at v17
python tests/e2e/real_merge_fix.py --account C c8-restore-v6     # fixed v6 backup, v19 -> v20
```

- **只能按顺序前缀执行**；不能单独跑 C4/C5/C6/C7。C 是唯一写入账号，B 全程只读，A 停用，D 不创建。
- Phase 26 已真实验收通过：C1–C8、C7 retry、C8-only 恢复均通过，Phase 26 结束时 C v20；B v82 全程不变。
- 历史执行时 C 在 C7 setup 后到达 v17，因此 C7 retry 使用独立命令 `--account C c7-tombstone-retry`；不得再跑 setup。Phase 27A 后当前 C 为 v50（业务数据已恢复为 v20 备份），不能按旧版本号直接重跑。
- 固定 version 链（详见 `docs/phase26-real-merge-acceptance.md`）：
  - C1/C2：v6→v6，0 RPC；
  - C3：v6→v7，1 成功 + 1 CAS false；
  - C4：v7→v10，setup v8、remote v9、keep-both v10；
  - C5：v10→v13，setup v11、remote v12、main false、merge v13；
  - C6：v13→v16；C7：v16→v19；C8 恢复：v19→v20。
  - C7 retry：v17→v19，2 成功 + 1 CAS false（无 setup）。
  - C8-only：v19→v20，固定 v6 备份，1 成功 + 0 CAS false，无额外 RPC。
  - 合计 13 次写成功 + 4 次 CAS false + 1 次恢复成功；最终 v20。
- recorder 逐条断言 `page`、`request_phase`、`base`、`saved`、`version`、`payload.project_ids`、`payload.has_meta`、`payload.tombstone_keys`，不能只依赖总 RPC 数。
- 执行前只读导出 C 完整 `user_projects` 行到 `.c-backups/`（已忽略）；C8 恢复前要求 activeTimer/activePomodoro 为 null；恢复后只比较 `projects` 深相等，version/updated_at 会变化。
- B 前后完整行深比较；任何变化、事件不符或超时立即停止，不重试、不自动清理、不使用 SQL/service_role。
- 本地 Mock 已确认：完整项目/meta/tombstones 的 normalize round-trip 与产品导入后云端文档深比较均通过；含过期 activePomodoro 时产品会自动结算并产生额外保存，因此 C8 必须排除 active 状态。

### Phase 27：A 账号恢复（已真实验收通过）

```bash
python tests/e2e/a_account_reset.py --preflight   # 只读预检/备份/预算
python tests/e2e/a_account_reset.py --run         # 需单独授权；交互 OVERWRITE
python tests/e2e/a_ab_isolation_readonly.py --account AB  # 需单独授权；只读
```

- A 保留原 Auth UID；恢复目标为一个 `a-clean` 项目 + 空 meta。
- A 专用备份目录：`tests/e2e/.a-backups/`（已忽略）；不复用 C 备份。
- 执行前 A v653 且 activePomodoro=true；实际走分支 S（已过期）：login-settle + reset-import，2 次成功，653→655。
- 执行后 A v655、`projects=[a-clean]`、meta 空、tombstones=[]、active null；A UID 不变。
- A+B 只读隔离已通过：交叉 SELECT 0 行，无保存 RPC，A/B version 不变；C 在当时的 v20 不变，D 未创建。
- 恢复只通过产品 UI 导入；不得直接调用数据库。B 全程只读，C 不变，不创建 D。
- 本地 Mock：
  - `phase27_a_reset_mock.py` 覆盖 S/N 分支、备份格式、RPC/version 和异常校验；
  - `phase27_ab_isolation_mock.py` 覆盖 A+B 只读隔离，全部保存 RPC 被 abort，A/B/C 数据与 version 不变。

### Phase 27A：reviews / checkin / timer（C-only，已真实验收通过）

```bash
python tests/e2e/phase27a_realflow_mock.py
python tests/e2e/phase27a_debounce_mock.py
python tests/e2e/real_phase27a.py --account C   # 已执行并通过；需单独授权
```

- 严格 C-only；A/B 仅通过 Auth + SELECT 读取，不登录应用、不写入。
- C 起始 v32（业务数据等于已批准 C v20 备份）；恢复源固定为 `c-pre-27a-v20-1796572168.json`，不复用 C v6 备份。
- 真实结果：**18 次成功、0 CAS false、0 额外 RPC**；C v32→50；A v655、B v82 全程不变；C 恢复后业务数据等于 v20 备份。
- 顺序与预算：
  - reviews：1 成功，32→33；
  - checkin：5 成功，33→38；
  - timer：11 成功，38→49；
  - C v20 恢复：1 成功，49→50。
  - 合计 18 成功、0 CAS false、0 额外 RPC。
- timer 覆盖导入、双 context 计时互斥、结束计时、三级子任务、执行记录新增/编辑、任务排序、归档/恢复。
- 恢复通过产品 UI 导入 C v20 的 `row.projects`；恢复后完整列表深比较。
- Mock `phase27a_realflow_mock.py` 直接运行真实 flow 函数，验证 17 条分阶段事件、C v32→v49、v20 恢复 v49→v50、A/B 不变。
- Mock `phase27a_debounce_mock.py` 验证 <500ms 合并为 1 次保存、>500ms 产生 2 次保存、CAS false/额外 RPC/版本 overshoot 拒绝，以及异常时输出事件与最后 C 行。
- Mock `phase28_startup_gate.py` 使用本地 Mock Auth/REST，不连接真实 Supabase；覆盖云端离线重开 ACK、未同步草稿、无 session、首次登录、登出、账号切换（含同一 Auth 生命周期 A→B）、本地来源选择、无 ACK 云端失败、手动重试、云端加载超时、Auth 恢复超时/迟到返回以及本地模式/首次使用，并断言示例数据不会在启动门期间渲染、迟到请求不会覆盖当前账号数据。
- Mock `phase29_sync_reliability.py` 使用本地 Mock Auth/REST/Realtime，不连接真实 Supabase；覆盖 Realtime 异常重建、重复订阅防护、Token 刷新、跨账号重试预算重置、GET/RPC 超时、RPC 已提交但响应丢失、迟到响应隔离、账号切换、快速连续任务状态切换、重试耗尽和手动恢复。
- `phase30_web_push.py` 使用本地模式数据和 Playwright，不连接真实 Supabase/Push 服务；覆盖通知深链打开任务、未知任务安全降级、设置页登录要求。真实 VAPID、订阅 API、Service Worker 推送和真机通知不在该 Mock 范围；Preview 桌面端已验证，Android 一加 Ace 5 Pro 的 Chrome/Edge 受系统 Push Service/FCM 限制。

```bash
python tests/e2e/real_supabase.py --account B [test ...]
python tests/e2e/real_supabase.py --account C [test ...]
python tests/e2e/real_supabase.py --account D [test ...]
python tests/e2e/real_supabase.py --account BC [test ...]
python tests/e2e/real_supabase.py --list
```

- `--account A|B|C|D|BC`：BC 仅用于 B/C 账号对；D 仅用于 D 专属/单账号测试。
- `isolation` 需要 A+B 两个账号，只能使用 `--account A`；B/C/D 模式会拒绝。
- `realtime-first-insert`、`empty` 是 **D 专用**：A/B/C 模式会拒绝；C 首次 INSERT 已消耗，不再重复。
- C 与 D 不再有默认测试列表，必须显式指定测试名称。
- C/D 必须同时配置凭据并设置 `PLANFLOW_TEST_ALLOW_C=1` / `PLANFLOW_TEST_ALLOW_D=1`，且不能复用已有账号邮箱。
- D 的测试必须先记录 RPC/version 预算并导出 `user_projects` 行；失败立即停止，不自动重试、不清理；备份放到被 `.gitignore` 忽略的 `tests/e2e/.d-backups/`。
- Phase 26 的 C 备份放到被 `.gitignore` 忽略的 `tests/e2e/.c-backups/`；C8 使用该备份通过产品导入恢复，不使用 SQL。
- 运行前会只读检查所选账号是否已有 activePomodoro 或 activeTimer；存在则拒绝运行，避免登录/计时造成意外写入。
- `conflict` 用例会直接读取云端基线，并断言：导入成功 +1、在线编辑成功 +1、离线旧版本提交返回 CAS 冲突且版本不变、保留双方成功 +1；最终 4 次服务端 RPC、3 次成功、1 次冲突、version = V0+3。为确保旧版本真正提交到 RPC，用例在恢复网络时会短暂抑制 page2 的 GET 刷新；这仅改变测试网络时序，不绕过应用业务逻辑。失败时输出阶段、RPC 事件和当前云端 version/counts/active 状态，不自动恢复。
- `offline` 用例覆盖真实断网下的创建/修改/删除、同页恢复、关闭重开恢复，以及一次上传失败后的自动重试；断言离线期间 0 次成功写入、每次恢复恰好 1 次成功 RPC、总成功 RPC 4 次、version = V0+4、无 CAS 冲突，并校验最终项目/阶段/任务数量、标题、meta 和 active 状态。
- `realtime`、`realtime-disconnect`、`realtime-subscribe-failure` 用例分别覆盖 UPDATE WebSocket 推送、断线重连补拉、订阅失败后 GET 补拉；记录 WebSocket 事件、GET/RPC 次数和云端 version，接收端不得产生业务写入。
- `realtime-first-insert` 是 D 专用用例：要求 D 尚无 `user_projects` 行，验证首次 INSERT 后订阅端通过 GET 补拉看到数据，且接收端不写 RPC。C 的首次 INSERT 已消耗，不能重复。
- `empty` 是 D 专用用例：将 D 的项目数组导入为空并刷新验证；A/B/C 模式会拒绝。
- `realtime-bc-isolation` 和 `realtime-bc-switch` 需要 `--account BC`：直接使用 B/C 已有云端行，不再导入或重建数据。isolation 只做 B、C 各一次标题编辑（2 次成功 RPC，B/C version 各 +1）；switch 只做 B/C peer 各一次编辑（2 次成功 RPC，main 0 次，B/C version 各 +1）。两者都按 page/phase/type/topic 记录 Realtime 事件，以 topic 中的 user_id 判断归属；只允许自身 UPDATE 回显，收到对方 topic 事件立即失败。失败时输出完整 RPC 与 Realtime 记录。switch 还验证旧 topic 实际退订、新 topic 建立、当前订阅 UID、localStorage/ACK/草稿状态。
- `realtime-pending-conflict` 仅允许 `--account B`，且不在默认测试列表中。它复用 B 已有项目，不导入：A 页面持有本地 pending 保存请求，B 页面在线编辑并提交；A 收到真实 Realtime UPDATE 后必须保留本地 pending，随后旧 base 的 RPC 返回 CAS 冲突，选择“保留双方”后生成远端项目副本。预期 3 次 RPC：B 编辑成功、A 旧版本 CAS 失败、A 合并成功；2 次成功、1 次冲突，最终 version = V0+2，工作项目数 +1。失败时输出 A/B 本地标题、同步状态、完整 RPC（含 request/response phase）和 Realtime 事件。
- `realtime-concurrent-conflict` 仅允许 `--account B`，也不在默认测试列表中。两个 context 同时持有 base=V0 的保存请求，分别编辑不同项目；释放后恰好 1 次成功、1 次 CAS 失败，失败方自动合并双方修改并上传。预期 3 次 RPC：1 次成功 V0→V1、1 次 CAS 失败 base=V0、1 次自动合并成功 base=V1→V1+1；最终 version=V0+2，项目数不变。并发判定标准：两端 RPC 请求都在任何响应之前发起并挂起，且都携带同一 base；测试记录 request_at/response_at、request_phase/phase，不能证明服务端 CPU 级并行，但能证明同一 base 的在途请求竞争。

运行前必须配置：

- `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY`（旧项目也兼容 `VITE_SUPABASE_ANON_KEY`；不要混填不同值）
- `PLANFLOW_TEST_EMAIL` / `PLANFLOW_TEST_PASSWORD`
- `PLANFLOW_TEST_EMAIL_2` / `PLANFLOW_TEST_PASSWORD_2`
- C（可选）：`PLANFLOW_TEST_EMAIL_3` / `PLANFLOW_TEST_PASSWORD_3` / `PLANFLOW_TEST_ALLOW_C=1`
- D（可选，唯一破坏性测试账号）：`PLANFLOW_TEST_EMAIL_4` / `PLANFLOW_TEST_PASSWORD_4` / `PLANFLOW_TEST_ALLOW_D=1`
- `PLANFLOW_TEST_PROJECT_REF`：必须与 URL 中的项目 ref 完全一致
- `PLANFLOW_TEST_ALLOW_WRITE=1`：否则拒绝运行

A/B 测试邮箱自动成为授权账号；C/D 仅在显式授权后加入白名单。脚本会显示脱敏项目 ref、A/B 账号（启用 C/D 时还包括 C/D）和覆盖风险，并要求在交互终端输入 `OVERWRITE`；非交互运行直接拒绝。测试会整份覆盖参与的账号：单账号用例为所选账号，`isolation` 为 A+B，D 的破坏性用例只覆盖 D。不自动备份、恢复或清理。不要使用主账号或 `service_role`。

D 的破坏性测试必须：

- 执行前只读导出 D 的 `user_projects` 行 JSON，记录 `version`、`updated_at`、项目/阶段/任务数；
- 备份保存到 `tests/e2e/.d-backups/`（已被 `.gitignore` 忽略）；
- 预先写明本次预期成功 RPC 次数、base/version 变化和最终数据；
- 任一断言失败立即停止，不自动重试、不清理；
- 需要重置首次 INSERT 时，由人工在 Supabase SQL Editor 删除 D 的行，单独授权，不通过 service_role 脚本执行。

产品不提供公开注册、密码重置或账号恢复；D/Auth 测试只覆盖管理员预建账号登录、Session 恢复和云端数据同步，不把注册/重置作为已完成功能验收。

安全闸门可离线验证，不连接 Supabase：

```bash
python tests/e2e/real_supabase_guard_test.py
```

真实只读验收（B/C，不修改任何业务数据）：

```bash
python tests/e2e/real_readonly.py
```

该脚本只用 Auth 登录、REST SELECT、页面登录/刷新/账号切换和 Realtime 订阅；所有 `save_user_projects` 请求都会被拦截并 abort。执行后必须满足 B/C version 和项目/阶段/任务数完全不变，且 RPC 尝试为 0。若任何一步产生写入尝试，应立即停止并报告。

## Phase 1 覆盖

覆盖：

| 编号 | 场景 |
|---|---|
| B1 | 云端数据需要 normalize 修复时显示“待同步”，手动上传后才显示“已同步” |
| B2 | 云端异常数据备份失败时阻止写入；备份恢复后可继续同步 |
| B3 | 保存请求在途时执行无内容变化的保存，状态不卡在“同步中” |
| B4 | 登出时存在未同步修改会提示；取消保留会话，确认先导出备份再退出 |
| B5 | 本地导入保存失败不应用数据；云端导入提示“正在同步”；云端错误时禁止导入 |
| R1 | 首次登录时本地有真实数据、云端也有数据：冲突选择；双方相同不冲突；云端无记录保留本地；示例数据正常登录；恢复会话不重复弹冲突 |
| 既有 | 加载竞态与冲突二次确认、账号切换、重试上限、连续保存合并、本地持久化、StrictMode 单次写入、损坏数据恢复、导入取消 |

Phase 3-6 覆盖响应式断点、删除确认、资源链接安全、每日计划、常驻打卡、四象限、
甘特图点击、模板视觉、390px 真机视口和移动端导航。

Phase 7 覆盖只读数据体检：JSON 字节数、项目/阶段/任务/执行清单/计时/专注/打卡/复盘
计数、最大项目与任务、localStorage 逐项估算与重复副本识别、navigator.storage
估算、256 KB/512 KB/900 KB 阈值、空数据、序列化失败、localStorage 被禁用、
390px 移动端布局、云端版本/更新时间/待同步状态，并验证查看统计不会修改原始数据。

Phase 8 覆盖独立「数据管理」页：归档恢复/永久删除、历史记录搜索/筛选/分页/批量选择、
已删除任务与跨月计时清理、工时按“月+项目+任务”幂等汇总、删除后全局工时不变、
打卡月度摘要、删除不强制下载、主动导出及失败停止/跳过、取消与本地写入失败不删除、
空副本识别与安全清理、主数据/草稿/ACK/应急/普通备份恢复、清理日志移除及旧日志迁移、
选择框对钩样式、顶部汇总卡片、390px 布局，以及云端草稿恢复入队、离线拒绝、同步失败重试、
CAS 冲突、刷新、重新登录和旧标签页草稿均不复活删除结果。

Phase 9 覆盖全站 select 的统一高度、圆角、箭头、字体、聚焦与禁用状态，
自定义菜单/搜索下拉的视觉，页面/弹窗/侧边栏/内部容器的滚动条，
以及 390px 下 select 高度、菜单边界、弹窗滚动和横向溢出。

Phase 10 覆盖移动端导航与历史：主页面底部导航、二级页隐藏导航并提供返回、
浏览器返回、刷新恢复、直达二级页的父级回退；320/360/375/390/430 视口无横向溢出、
打卡/统计/我的两列卡片、1280 桌面回归；每日计划时间轴与任务块对齐；
番茄钟自动循环、长休息、暂停/继续、提前结束、跳过、重置、刷新持久化与去重。

Phase 11 复核实际渲染：顶部搜索直接输入、我的页面无快捷入口、模板两列且隐藏长内容、
设置操作按钮与说明同行、数据管理仅一个返回、番茄钟设置折叠入口、四象限过滤已完成任务、
项目详情底部无“新建”、每日计划左右分栏与对齐、1280/1440 数据统计卡片 7+4 排布。

Phase 12 覆盖第三轮移动端重构：单行顶部搜索、我的单列模块、模板两列 + 三点菜单、打卡三点菜单、
项目详情低频操作菜单、数据/复盘筛选最多两列、统计与存储卡片四列、耗时格式化，以及
每日计划左右分栏和 390/320 触摸拖动（拖动、已安排任务移动、取消、冲突、刷新持久化）。

Phase 13 覆盖第四轮：全局自定义选择器（桌面浮层、移动弹窗、搜索、键盘/焦点/Esc/遮罩、原生
select 兼容、表单提交、320/390 边界与滚动），番茄钟数字输入在 320/360/375/390/430 的宽度、
44px 高度、居中与焦点态，每日计划按视口动态填满与 390/320 触摸上下边缘调整（15 分钟吸附、
实时时间、冲突/取消/越界不写入、刷新持久化），以及日历在 320/360/375/390/430 与桌面的恢复。

Phase 14 覆盖桌面隔离与第五轮微调：1280/1440 模板卡片恢复阶段结构说明、打卡卡片保持 1:1
正方形、复盘历史的搜索与筛选项单行排列；320/360/375/390/430 验证模板保持两列简洁卡片、
打卡保持两列正方形（桌面 46px / 手机 48px 数字，桌面标题 14px / 手机 13px）、复盘搜索独占一行且项目/月份/周三项同排居中、清除按钮居中，
并实际点击预览、记录详情和清除筛选。

Phase 15 覆盖第一阶段产品修复：模板递归重置与嵌套 ID、项目复制嵌套 ID、提醒覆盖无截止日期高优先级、今日/即将到期取消 5 条截断、桌面日历拖动与移动端日期改期、平板全局搜索、移动统计 2×2、番茄钟按秒计入/删除回减/跨标签幂等、备份提醒、复盘自动汇总与导出、本地多标签冲突。

Phase 16 覆盖生产预览 PWA：192/512 PNG 与 apple-touch-icon、manifest、首次在线后立即离线刷新、真实 Service Worker 更新提示与激活。

Phase 17 覆盖保留双方合并路径：关闭重开合并、双标签页合并、使用本地/云端选择，以及合并后刷新不再重复冲突。

Phase 18 使用 Playwright WebSocket 路由模拟 Supabase Realtime：INSERT 触发只读 GET、UPDATE 直接应用、重复事件不重复 GET/RPC、本地 pending 数据不被远端事件覆盖。

Phase 19 覆盖 B/C 账号数据隔离和同 context 账号切换：各自 ACK、无跨账号数据/RPC、切换后旧数据不显示；并通过 Mock Realtime 验证 B→C 切换后旧 topic 退订、新 topic 建立，以及延迟旧 topic 事件按 topic 归属识别。

Phase 20 离线验证 Realtime 事件归属与时序：自身 UPDATE 回显允许、跨账号事件可识别、历史 join/leave 回放、切换后延迟旧事件仍归属旧账号、事件 phase 快照不被后续阶段覆盖。不连接 Supabase。

Phase 21 使用 Mock Supabase + Mock Realtime 验证 pending + 远端 UPDATE 冲突：A 的保存请求被挂起，B 在线写入并触发 A 的 Realtime UPDATE；A 保留本地 pending，不直接覆盖；释放旧请求后 CAS 冲突，选择“保留双方”后合并上传。断言 3 次 RPC（2 成功、1 冲突）、项目副本、刷新后两端一致，以及 request/response phase 诊断。

Phase 22 使用 Mock 验证双在线同 base 并发：两个 context 的保存请求先同时挂起，分别编辑不同项目，再释放；断言恰好 1 次成功、1 次 CAS 失败，失败方自动合并双方修改并再次上传。记录 request_at/response_at 证明两个请求都在任何响应前发起；最终 3 次 RPC、version +2、项目数不变，刷新后两端一致。

Phase 23 锁定 keep-both 合并缺陷：本地示例/草稿 + 云端独有项目 + 同版本 ACK 时，保留双方必须保留两端项目并只保存一次；无净变化的 keep-both 必须 0 RPC、version 不变；旧草稿登录必须进入冲突而不是静默上传；精确的原始示例草稿必须被忽略。另由单元测试覆盖显式 project tombstone 不复活、云端独有项目保留。

Phase 24 覆盖自动合并 no-op 与交叉缺失：merged == remote 时不保存；merged == base 但 remote 已变化时必须保存并集；base=[A,B]、local=[A,C]、remote=[B,D] 时自动合并必须保留 A/B/C/D。三个场景均断言只有远端写入和必要的合并写入、无静默丢失。

Phase 25 覆盖 keep-both 交叉缺失：ACK/base=[A,B]、本地=[A,C]、云端=[B,D] 时选择保留双方必须保存 A/B/C/D，不能丢弃 C 或 D。

Phase 26 为 C-only 真实 Supabase 合并验收：按固定 version 链依次覆盖精确示例草稿忽略、keep-both no-op、自动合并 no-op、交叉缺失 keep-both/自动合并、base-cross 并集保存、tombstone 自动合并和 C 备份恢复。脚本强制有序前缀、C 唯一写入、B 只读完整行对照、`.c-backups/` 备份和逐条 recorder payload 断言；C8 恢复前要求无 active timer/pomodoro。

Phase 26 本地 Mock 回归 `phase26_restore_roundtrip.py` 验证完整备份（meta、6 类 tombstone、复盘/计时/专注/打卡/汇总、嵌套任务与扩展字段）经产品导入后云端深相等，刷新后不变且只产生 1 次保存；若备份含过期 activePomodoro，产品会自动结算并额外保存，因此真实 C8 必须先排除 active 状态。

`phase26_c7_tombstone_mock.py` 复现 C7 retry：云端 v17 `[A,B]`，main 删除 A 后等待 500ms 防抖保存被 route hold，校验 payload 为 `[B]` + `project:A` tombstone；remote 编辑 A 保存 v18；释放后 main CAS false，自动合并按 tombstone 删除 A、保留 B，最终 v19。测试同时断言 3 条 recorder 事件的 page/request_phase/base/saved/version 和 payload。

`phase26_c8_restore_mock.py` 验证 C8-only：Mock C 从 v19 `[phase26-b]` + A tombstone 导入固定 v6 备份，唯一一次 base=19 保存到 v20；刷新无额外保存；完整 projects 列表深相等；Mock B 数据和 v6 备份 SHA256 不变。负向测试覆盖备份哈希、user_id、起始 version/projects/tombstone、normalize changed、额外 RPC、恢复后顺序/内容不一致。

生成第三轮截图：

```bash
python tests/e2e/round3_screenshots.py
```

输出到 `docs/mobile-ui-shots/round3/`。

需要重新生成整改前后截图时：

```bash
python tests/e2e/layout_audit.py before
python tests/e2e/layout_audit.py after
```

截图与指标输出到 `docs/mobile-ui-shots/`。

除需要单独授权的 `real_supabase.py` 外，测试使用本地 Mock，不连接真实 Supabase，也不会读写真实用户数据。
