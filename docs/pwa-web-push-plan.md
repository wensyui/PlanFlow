# PWA Web Push 技术方案（P1-1）

> 状态（2026-12-08）：**P1-1 客户端、Cloudflare Pages Functions、Web Crypto 发送、订阅/状态/退订、SQL 迁移和 Mock 已实现并提交到 `preview/p1-1-web-push`（收尾提交 `2258861`）**。Preview 已配置 VAPID、执行 migration、部署，桌面端完成订阅和通知验证。Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 `pushManager.subscribe()` 报 `AbortError: Registration failed - push service error`；权限、SW、公钥和订阅状态正常，判断为该设备/浏览器系统的 Push Service/FCM 注册失败，不作为 PlanFlow 代码缺陷，也不能泛化到所有 Android。Cron/Secret 尚无完整、可复核的真实定时推送验收；Preview-only 测试通知入口及路由已移除，不进入 P1-2。

## 1. 目标

在用户明确授权后，把到期、逾期和重要任务提醒通过浏览器系统通知送达；点击通知能回到对应任务。Web Push 是站内提醒的补充，不替代站内提醒，也不改变现有任务状态、同步、草稿、CAS、冲突合并和账号隔离。

## 2. 当前已实现与未实现

已实现：

- `src/lib/webPush.ts`：VAPID/订阅格式校验、订阅序列化、深链、提醒候选、通知 payload、去重 key。
- `src/lib/pushApi.ts`：同源订阅/退订 API 客户端；JWT 只放 `Authorization`，不写日志。
- `src/components/webPushSettings.tsx`：设置页「系统通知」；支持、权限、登录、未配置、服务端失败等状态。
- `public/sw.js`：`push` 显示通知、`notificationclick` 聚焦/打开应用、`pushsubscriptionchange` 通知客户端。
- `src/App.tsx`：通知深链打开任务；校验 project/stage/task 归属；账号切换/登出时释放本机订阅。
- `tests/unit.test.mjs`：订阅校验、深链、提醒候选、API 合约 Mock。
- `tests/e2e/phase30_web_push.py`：本地深链、设置页和订阅/退订 API Mock。
- `functions/_lib/`、`functions/api/push/`：JWT 验证、订阅/状态、Cron dispatch、Web Crypto 加密/VAPID、去重与失败处理；`workers/push-cron.ts`：独立 Cron Trigger Worker 入口。
- `supabase/migrations/20261207_p1_web_push.sql` 和回滚脚本 `supabase/rollbacks/20261207_p1_web_push_rollback.sql`：已在当前 Supabase 项目执行并验证权限，不要重复执行。
- `tests/server/push.test.mjs`：收尾后 18 项服务端 Mock 测试。
- Preview-only 的测试通知 UI、`/api/push/test` 路由和专用 Store 方法已移除，不进入 P1-2 基线。

未完成/待复核：

- Android 一加 Ace 5 Pro 的 Chrome/Edge 原生 Push Service/FCM 注册失败；Android Web Push 未验证；
- iOS 16.4+ 已安装 PWA 真机未验收；
- Cloudflare Cron/Secret 的完整、可复核真实定时推送验收；
- 其他 Android 设备、中国网络、多设备真实推送；
- Production 的 Functions/Cron 部署与验收（当前只在 Preview 验证）。

## 3. 架构与数据流

```text
浏览器设置页
  → Notification.requestPermission()
  → navigator.serviceWorker.ready
  → PushManager.subscribe(VAPID public key)
  → PushSubscription JSON
  → POST /api/push/subscriptions（Bearer Supabase access token）
  → push_subscriptions（服务端 upsert；user_id 来自 JWT）

Cloudflare Cron / Pages Function
  → 读取启用订阅
  → 按 user_id 读取 user_projects JSONB
  → collectPushReminders（到期/逾期/重要）
  → push_deliveries 去重
  → web-push + VAPID private secret
  → 浏览器 Push Service
  → Service Worker push
  → showNotification
  → 用户点击
  → 聚焦已有窗口并 postMessage，或打开 /?push=... 深链
  → App 校验任务归属并打开任务抽屉
```

### 提醒候选规则

- 统计范围：非系统、非模板、非归档项目；任务状态不是 `done`。
- `overdue`：`dueDate < 本地今天`。
- `due-today`：`dueDate === 本地今天`。
- `important`：高优先级，且无截止日期或截止日期在本地今天起 3 天内；与 overdue/due-today 去重。
- 同一任务同一本地日期只保留一个最高优先级类别：`overdue` > `due-today` > `important`。
- 通知只包含任务标题、项目标题和截止日期；不发送执行记录、注意事项、复盘正文或其他敏感内容。

## 4. 数据模型（草案，不执行）

### `push_subscriptions`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid | 主键 |
| `user_id` | uuid | 来自 JWT，不允许客户端伪造 |
| `endpoint` | text unique | Push Service endpoint；全局唯一 |
| `p256dh` | text | 浏览器公钥；服务端只存不返回 |
| `auth` | text | 认证 secret；服务端只存不返回 |
| `user_agent` | text | 设备类型，便于多设备展示 |
| `timezone` | text | IANA 时区，例如 `Asia/Shanghai` |
| `enabled` | boolean | 用户开关/失效清理 |
| `failure_count` | int | 连续失败次数 |
| `last_sent_at` | timestamptz | 最近成功发送 |
| `last_error` | text | 脱敏错误 |
| `consent_version` | text | 授权文案版本 |
| `created_at` / `last_seen_at` | timestamptz | 时间审计 |

RLS：`auth.uid() = user_id` 的 select/insert/update/delete 策略。客户端只能读自己的订阅；发送端使用服务端 Secret，不把 service role key 放进浏览器。

### `push_deliveries`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | uuid | 主键 |
| `subscription_id` | uuid | 指向订阅，级联删除 |
| `user_id` | uuid | 便于审计/清理 |
| `task_id` | text | 任务 ID |
| `kind` | text | `overdue`/`due-today`/`important` |
| `local_date` | date | 订阅时区下的日期 |
| `status` | text | `sent`/`failed`/`invalid` |
| `error` | text | 脱敏错误 |
| `sent_at` | timestamptz | 发送时间 |

唯一约束建议：`(subscription_id, task_id, kind, local_date)`；发送前 insert/conflict 去重，避免 Cron 重跑重复通知。保留 30–90 天后清理。

### 账号切换与多设备

- 同一账号可有多个订阅；每个订阅独立去重和失效。
- 浏览器 PushSubscription 不天然绑定账号；订阅 API 以 JWT 的 `user_id` 为准。
- 账号切换/登出时客户端先释放本机 PushSubscription；旧服务端行通过 410/失效清理。若同一 endpoint 被另一账号提交，服务端应拒绝（409）而不是静默改归属。
- 服务器发送前始终按 `user_id` 读取该账号的 `user_projects`；不得跨账号读取任务。

## 5. API 合约（待实现）

所有接口同源、只接受 JSON、要求 `Authorization: Bearer <Supabase access token>`；服务端从 JWT 得到 `user_id`，忽略 body 里的 `user_id`。

### POST `/api/push/subscriptions`

```json
{
  "subscription": {
    "endpoint": "https://...",
    "expirationTime": null,
    "keys": { "p256dh": "...", "auth": "..." }
  },
  "vapidPublicKey": "base64url-uncompressed-p256-public-key",
  "userAgent": "...",
  "timezone": "Asia/Shanghai",
  "consentVersion": "2026-12-07"
}
```

- 校验 endpoint 为 HTTPS（本地开发允许 localhost）、密钥长度、body 大小；
- 按 endpoint upsert 当前用户订阅；endpoint 已属于其他用户时返回 409；
- 不返回 p256dh/auth；
- 限流：当前 Functions 使用 per-isolate 内存桶（每用户每分钟少量请求），只能降低突发；生产上线前应叠加 Cloudflare Rate Limiting/KV/Durable Object。

### DELETE `/api/push/subscriptions`

```json
{ "endpoint": "https://..." }
```

只允许删除当前用户的 endpoint；返回 204。重复删除幂等。

### GET `/api/push/status`（可选）

返回当前用户的订阅数量、最近同步时间、失效数量；不返回 endpoint 全文和密钥。

### 内部发送入口

由 Cron/Worker 使用服务端 Secret 调用，不暴露给浏览器；不得复用 anon key 作为发送权限。

### Workers 兼容性

没有直接引入 Node.js 的 `web-push` 包：它依赖 Node `crypto`/`https`，不能假定可直接运行在 Cloudflare Workers Runtime。服务端改为使用 Workers 可用的 **Web Crypto** 实现 RFC 8291 `aes128gcm` 加密和 VAPID ES256：

- ECDH P-256、HKDF-SHA256、AES-128-GCM 全部走 `crypto.subtle`；
- endpoint、salt、server public key 按 Web Push 格式写入；
- VAPID JWT 使用 ES256，私钥只从服务端 Secret JWK 导入；
- `fetch` 发送 `Content-Encoding: aes128gcm`，不依赖 Node 流或 Buffer；
- Mock 测试用独立密钥解密验证密文，并验证 VAPID JWT 签名/audience。

仍需在真实 Cloudflare Runtime 上做兼容性验证；本地 Node Mock 通过不等于 Workers/真实 Push 通过。

## 6. 发送、时区与失败处理

- Cron 建议每 10 分钟运行一次；按订阅 `timezone` 计算本地日期。
- 只在本地时间达到提醒窗口（例如 09:00）后发送；发送成功后写 `push_deliveries`。
- 同一订阅/任务/类别/本地日期只发送一次；Cron 重跑不重复。
- 410/404：将订阅标记 `enabled=false` 或删除；401/403：记录配置/权限错误，不误删订阅；429/5xx：指数退避并限制重试次数。
- 连续失败达到阈值停用订阅；用户关闭开关立即删除或禁用订阅。
- 每次运行限制用户/订阅/通知数量，避免免费额度耗尽和通知风暴；Cron 使用唯一约束 + pending 认领防并发重复。
- 限流是 per-isolate 的内存保护，不是分布式强保证；生产需单独配置 Cloudflare Rate Limiting 或共享存储。
- 发送前重新读取任务并确认任务未完成、项目未归档；通知不能绕过任务状态和账号权限。

## 7. 安全与隐私

- VAPID 私钥只存 Cloudflare Secret；前端只使用公钥 `VITE_VAPID_PUBLIC_KEY`。
- 服务端用 Supabase JWT 验证用户；DB 访问使用 RLS 或最小权限服务端角色；service role 不进前端、不进仓库、不进日志。
- 订阅接口校验 endpoint/密钥/body/频率；不记录 endpoint、p256dh、auth、JWT 或完整 IP。
- 通知 payload 最小化；深链只带 project/stage/task ID，客户端重新校验归属；任务不存在或账号切换后不展示其他账号内容。
- 权限拒绝时保留站内提醒，不反复弹权限框；撤销权限后客户端取消/禁用订阅。
- 不改变现有 `updateProjects`、CAS、草稿、ACK、Realtime、tombstone 和冲突合并路径。

## 8. 本地测试矩阵

本轮已通过：

- 单元：VAPID/endpoint/订阅格式；深链编码与解析；提醒候选（overdue/due-today/important/归档/完成）；通知 payload；API 请求头/错误/缺 token。
- Phase 30：4/4 通过；深链打开任务并清理 query；未知任务不打开数据；设置页登录要求；订阅/退订 API Mock。
- 服务端：`tests/server/push.test.mjs` 18/18 通过；加密/VAPID/JWT/订阅隔离/多设备/Cron 去重/时区/410/退避/诊断脱敏。
- 既有 PWA：`phase16_pwa.py` 生产预览预缓存/更新；`phase28/29` 的账号切换/同步回归。
- Preview：桌面端订阅和通知验证通过；Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败，未通过。

仍需授权/真实环境测试：

- 真实 Supabase Auth JWT → 订阅 API → RLS（当前代码/Mock 已覆盖，未重新执行真实测试）；
- 真实 Push Service：桌面 Preview 已验证；Android 该设备受系统 Push Service/FCM 限制；iOS 16.4+ 已安装 PWA 未验收；
- 多设备、多标签、账号切换、410/失效、权限拒绝、断网/恢复；
- Cloudflare Cron 的部署、Secret、时区/去重/退避/额度；
- 中国网络和推送通道可用性单独记录。

## 8.1 服务端环境变量（不在前端暴露）

| 变量 | 位置 | 说明 |
|---|---|---|
| `SUPABASE_URL` 或 `VITE_SUPABASE_URL` | Pages/Functions env | Supabase 项目 URL |
| `SUPABASE_ANON_KEY` 或 `VITE_SUPABASE_PUBLISHABLE_KEY`/`VITE_SUPABASE_ANON_KEY` | Pages/Functions env | 仅用于校验用户 JWT；不是 service role |
| `SUPABASE_SERVICE_ROLE_KEY` | Pages Functions Secret | 仅 dispatch 读取订阅/任务；绝不下发前端 |
| `VAPID_PRIVATE_KEY_JWK` | Cloudflare Secret | P-256 EC JWK JSON；绝不进入前端 |
| `VAPID_SUBJECT` | Pages Functions env | `mailto:` 或 `https://` 联系人 |
| `PUSH_CRON_SECRET` | Cloudflare Secret + Cron Worker Secret | 保护 `/api/push/dispatch`；两个运行环境使用同一值 |
| `PUSH_REMINDER_HOUR` | Pages Functions env（可选） | 本地提醒小时，默认 9 |

前端只使用公开的 `VITE_VAPID_PUBLIC_KEY`。Preview 已配置并验证；Production 未部署/未验收。不要把私钥、service role 或 Cron Secret 写入前端变量或仓库。

## 9. 实施状态（2026-12-08）

已完成：

1. 生成 VAPID 公私钥；私钥只写入 Cloudflare Secret，公钥写入 Preview 前端变量。
2. 执行 `push_subscriptions`/`push_deliveries` SQL、索引和 RLS，并验证权限；回滚脚本保留在 `supabase/rollbacks/`。
3. 实现并 Mock Cloudflare Pages Functions：JWT 校验、订阅 upsert/delete/status、Cron 发送、410 清理、去重。
4. 本地 Mock 通过后部署 Preview，未直接推送 Production。
5. 配置 Preview 环境变量和 Supabase 相关地址；完成桌面端订阅/通知验证。

待完成/待复核：

6. Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败；不继续修改 PlanFlow 订阅代码，其他 Android 设备另测。
7. Cloudflare Cron/Secret 尚无完整、可复核的真实定时推送验收。
8. iOS 16.4+ 已安装 PWA、其他 Android、中国网络和多设备真机未验收。
9. Production Functions/Cron 未部署、未验收。

## 10. 验收标准

- 桌面 Preview 已在用户授权后完成订阅并收到通知；Android 一加 Ace 5 Pro 的 Chrome/Edge 因原生 Push Service/FCM 注册失败未通过，不能宣称 Android 已支持；iOS 16.4+ 已安装 PWA 未验收；
- 点击通知进入正确任务，不打开其他账号数据；
- 同一任务同一周期不重复；关闭开关后当前设备不再收到；
- 410/失效订阅被清理，其他设备不受影响；
- 权限拒绝、服务端 5xx、断网、Cron 重跑均有明确降级；
- 站内提醒、同步、离线草稿、CAS、账号隔离不回归；
- VAPID 私钥、service role、JWT 不出现在 bundle、日志或仓库。

## 11. P1-2 基线

P1-2 从清理后的 `preview/p1-1-web-push` 创建。保留正式 Push 订阅、退订、状态查询、Cron dispatch 代码和核心测试；Preview-only 测试通知 UI、`/api/push/test`、专用环境变量、专用 Store 方法和测试路由用例不进入 P1-2。P1-2 只开发统计趋势与周期对比，不依赖 PWA 或真实 Push。
