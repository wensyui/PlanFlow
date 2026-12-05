# PWA Web Push 技术方案（已确认启动，尚未实施）

> 状态（2026-12-05）：**已确认启动，独立轨道，尚未实施**。它不属于 P2 Sidecar，也不属于 AI 阶段；与 [`docs/technical-roadmap.md`](technical-roadmap.md) 的阶段 3/4 并行推进。

本方案只做规划，本轮不生成 VAPID 密钥、不创建订阅表、不部署 Edge Function、不执行 SQL。

## 1. 目标

在用户明确授权后，把到期/逾期/重要任务提醒通过浏览器系统通知送达，点击通知能回到 PlanFlow 对应任务。

## 2. 组成

1. **前端订阅**
   - 设置页增加“系统通知”开关。
   - 仅在 HTTPS 且 Service Worker 已注册时请求 `Notification.requestPermission()`。
   - 权限拒绝时保留站内提醒，不反复弹权限框。
2. **订阅存储**
   - 新增 `push_subscriptions` 表：`user_id`、`endpoint`、`p256dh`、`auth`、`user_agent`、`created_at`、`last_seen_at`、`enabled`。
   - 以 `endpoint` 唯一，用户只能通过 RLS 读写自己的订阅。
3. **VAPID**
   - 生成一对 VAPID 公私钥。
   - 公钥通过 `VITE_VAPID_PUBLIC_KEY` 提供前端。
   - 私钥只放 Edge Function Secret，不入 Git、不入前端。
4. **发送端**
   - Supabase Edge Function 定时读取启用的订阅和到期任务。
   - 使用 `web-push` 发送；401/404/410 时禁用/清理失效订阅。
   - 按 `(user_id, task_id, date)` 去重，避免重复通知。
5. **Service Worker**
   - 监听 `push` 显示通知。
   - 监听 `notificationclick` 打开/聚焦 PlanFlow，并跳转到任务。
6. **失败与重试**
   - 记录 `last_sent_at`、`last_error`、失败次数。
   - 指数退避，连续失败达到阈值后停用订阅。
   - 用户关闭通知时删除/禁用订阅。

## 3. 建议的数据库草案（仅设计，不执行）

```sql
-- 仅作为下一轮评审草案，本轮不执行
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  enabled boolean not null default true,
  failure_count int not null default 0,
  last_sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
```

RLS 必须限制为 `auth.uid() = user_id`。发送端需要服务端权限，建议放在 Edge Function Secret 中，绝不放入浏览器；具体最小权限角色在实现前单独评审。

## 4. 通知内容

- 标题：PlanFlow 提醒。
- 正文：任务标题 + 截止日期 + 逾期/即将到期。
- `tag`：`task-<id>`，避免同一任务堆积多条。
- 点击数据：`{ projectId, stageId, taskId }`，由前端 `notificationclick` 解析。

## 5. 测试矩阵

- 授权、拒绝授权、撤销授权。
- HTTPS 与 localhost 开发环境。
- 单设备、多设备订阅。
- 任务到期前/逾期/重要任务。
- 断网、Edge Function 超时、410 失效订阅。
- 点击通知跳转到正确任务。
- 关闭开关后不再发送。
- 中国大陆网络下推送服务可用性单独记录。

## 6. 风险

- iOS Safari 对 PWA Push 有系统版本和安装要求。
- 浏览器权限一旦拒绝，用户需要手动改站点权限。
- 推送私钥泄露会导致滥用；必须只放服务端 Secret。
- 定时任务与 Supabase 免费额度、函数执行时长有限制。
- 中国网络对推送通道的可用性需要单独实测，不能只测桌面 Chrome。
