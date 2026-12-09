# PlanFlow v1

一个可本地运行、可免费部署的个人项目规划与任务管理 Web 应用。第一版内置毕业设计示例项目，支持项目/阶段/任务管理、任务工作台、执行记录、日历、统计、JSON 备份，以及响应式手机布局。

当前产品定位为**个人单用户**。技术路线、P2 Sidecar / P3 关系化的暂停状态和重启条件见 [`docs/technical-roadmap.md`](docs/technical-roadmap.md)。

## 1. 本地即开即用（无需 Supabase）

需要安装 Node.js 20 或更高版本。

```bash
npm install
npm run dev
```

终端会显示本地访问地址，通常是 `http://localhost:5173`。数据默认保存在当前浏览器的 localStorage 中。换浏览器或清除网站数据前，请先在「复盘与设置」导出 JSON 备份。

`npm run dev` 会通过 Vite 开发桥把同源 `/api/*` 交给 `functions/` 中真实的 Cloudflare Pages Functions 执行，不再返回空 404。AI 配置接口还需要 `.env` 中提供服务端变量：`SUPABASE_SERVICE_ROLE_KEY`、`AI_CONFIG_KEYRING`、`AI_CONFIG_ACTIVE_KEY_VERSION`；缺少这些变量时接口会返回结构化 503，而不是 404。服务端变量不会进入浏览器包，生产环境应使用 Cloudflare Pages Secrets。

构建生产版本：

```bash
npm run build
npm run preview
```

## 2. 启用云端账号与多端同步

本项目使用 Supabase 免费方案。没有配置 Supabase 时，应用自动处于本地体验模式。

1. 在 <https://supabase.com> 创建项目。
2. 打开 Supabase 的 SQL Editor，将 `supabase/schema.sql` 全部执行。
3. 在 Supabase 项目设置中找到 Project URL 和 publishable/anon 公钥。
4. 复制 `.env.example` 为 `.env`，填写：

```env
VITE_SUPABASE_URL=https://你的项目ID.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=你的publishable公钥
# 旧项目也可使用 VITE_SUPABASE_ANON_KEY；代码兼容两者，但不要混填不同值。
```

5. 重新启动开发服务。在 Supabase Dashboard → Authentication → Users 中由管理员预先创建账号；产品不提供公开注册。使用该账号登录后，会在云端创建用户项目数据。
6. 将同一账号用于手机和电脑，即可读取同一份项目数据。数据库 Realtime 需要在 SQL 中启用，脚本已包含 publication 配置。

**安全提示：** 前端只允许使用 Supabase anon/public key。`SUPABASE_SERVICE_ROLE_KEY`、AI Key 加密材料等只允许以**不带 `VITE_` 前缀**的服务端变量存在，供本地 Functions 或 Cloudflare Pages Secrets 读取；绝不能加 `VITE_` 前缀、写入前端代码或提交 `.env`。RLS 是用户数据隔离的关键，不要关闭。

### 云端数据说明

第一版将一个用户的项目集合保存在 `user_projects.projects` JSONB 字段中，便于快速开发和备份。适合个人单用户 MVP；当前已暂停 P2 Sidecar 和 P3 项目树关系化，只有出现可测量瓶颈并按 [`docs/technical-roadmap.md`](docs/technical-roadmap.md) 的条件评审后才重新启动。

### AI 管理与用量账本

登录后从「我的 → AI 管理」或桌面侧边栏「AI 管理」进入：

- 服务：管理 OpenAI Compatible 配置；
- 价格：按 Provider 配置和模型维护 CNY 价格；当前价格可直接编辑，历史价格只读，已保存用量的金额快照不变；
- 用量：查看明细、手工补记和费用概览；手工补记可真实删除，自动记录不可删除；
- 费用为价格快照估算，未知 Token/价格显示为未知，不按 0 计算；
- 未登录、AI 服务不可用或配置读取失败时，页面显示带「演示数据」标识的固定示例；演示模式禁用所有写操作，不写入数据库。
- API 成功但没有记录时显示真实空状态，不使用演示数据冒充真实记录；API 恢复后刷新会切回真实数据。
- 自动记录按不可变账本处理；手工补记删除后立即从列表和统计中移除。
- 手工补记使用服务端生成的 request UUID；`AI_USAGE_RECEIPT_SECRET` 的 HMAC 凭证导入仍留待有可信签发方时启用。
- `ai_usage_events` 是唯一统计源；`ai_usage_daily` 的 rollup/cleanup 已停用，原始事件不自动清理。累计统计最多读取最新 20,000 条，超过时页面明确提示。

A2 的数据库迁移 `supabase/migrations/20261209_p1_ai_usage.sql` 已包含手工来源、删除所需授权和日聚合计数；当前测试 Supabase 项目已执行该迁移，部署流程不会自动执行 SQL。它不修改 `user_projects`、Push 表或 Realtime。

## 3. 免费部署到 Cloudflare Pages

完整清单见 [`docs/cloudflare-deployment.md`](docs/cloudflare-deployment.md)，首次部署前检查见 [`docs/cloudflare-predeploy-report.md`](docs/cloudflare-predeploy-report.md)，Web Push 规划见 [`docs/pwa-web-push-plan.md`](docs/pwa-web-push-plan.md)。

1. 将项目推送到自己的 GitHub 私有仓库。
2. 在 <https://dash.cloudflare.com> 进入 Workers & Pages，创建 Pages 项目并连接 GitHub 仓库。
3. 构建设置：
   - Framework preset：`Vite`
   - Build command：`npm run build`
   - Build output directory：`dist`
4. 在 Pages 项目 Settings → Environment variables 中添加 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_PUBLISHABLE_KEY`（旧项目也可用 `VITE_SUPABASE_ANON_KEY`，代码兼容两者）。
5. 触发部署，使用 Cloudflare 分配的 `*.pages.dev` 地址访问。

不配置 Supabase 环境变量也可以部署本地模式演示，但数据只存在于当前浏览器，不会跨设备同步。

## 4. 当前功能

- 首页项目总览、项目统计、今日关注和近期到期任务。
- 内置两个示例项目，其中毕业设计示例包含 6 个阶段、22 个任务及任务步骤/注意事项/完成标准。
- 新建项目、编辑项目、复制项目、删除项目；统一项目管理页、筛选、归档和多维排序。
- 阶段增删改、拖动排序和完成标记；任务状态、优先级、重要程度和紧急程度。
- 任务详情工作台：多级执行清单、执行步骤、注意事项、完成标准、可编辑执行记录和参考资料。
- 多标签页/跨设备计时互斥与冲突时段保留；计时记录、番茄钟和实际耗时。
- 每日计划：手机端同一行左右分栏（时间轴 + 按项目分组的任务板），支持鼠标与触摸拖动任务到时间轴；已完成任务隐藏，可精确调整时间。
- 项目时间轴（甘特图）：自适应宽度、缩放、点击任务条打开详情。
- 日历月/周/日视图与四象限 Tab，日历任务使用项目主题色；桌面支持拖动改期，移动端提供“改期”日期选择。
- 常驻打卡：可选起止日期、同一天多次打卡、按日/周统计、单次记录删除。
- 任务计时、自动循环番茄钟（专注/短休/长休、轮次与长休间隔、阶段提示音/系统通知）、复盘统计、独立复盘历史、自动汇总与导出。
- 站内提醒：到期、逾期、高优先级任务（含无截止日期）与即将到期列表。
- 项目模板：内置模板、缩略图、编辑副本、保存为我的模板。
- JSON 数据导入与导出、离线草稿、云端冲突合并、Realtime 同步和恢复示例数据。
- 桌面、平板和手机响应式布局；手机端使用底部导航，二级页隐藏底部导航并提供返回，页面状态支持刷新与浏览器历史。
- PWA：manifest、192/512 PNG 图标、apple-touch-icon、Service Worker 预缓存和更新提示；Service Worker 仅在生产构建注册。

## 5. 当前版本边界

- 本地模式只在当前浏览器保存数据；清理浏览器存储会导致数据丢失，务必定期导出备份。
- 云端模式需要用户自行创建 Supabase 项目并填写环境变量。产品不提供公开注册；账号由管理员在 Supabase Auth 中预建，用户只登录。密码重置/账号恢复**暂缓**，由管理员在 Supabase 管理端处理；不开发忘记密码/邮件重置，也不开放公开注册。
- 任务提醒目前为页面内展示，已覆盖到期、逾期和高优先级任务（含无截止日期）；未来 N 天窗口与提醒分组尚未实现。**Web Push（P1-1）**客户端、Cloudflare Pages Functions、Web Crypto 发送、订阅/状态/退订和 SQL 迁移已实现并提交到 `preview/p1-1-web-push`；Preview 已配置 VAPID、执行 migration、部署，桌面端订阅和通知已验证。Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败，不宣称 Android 支持；Cron 定时推送尚无完整、可复核验收。测试通知入口已移除，不进入 P1-2。
- PWA manifest、192/512 PNG 图标、apple-touch-icon、Service Worker 预缓存和更新提示已配置；首次在线后的离线打开已实现预缓存。用户已在 Android 一加 Ace 5 Pro 完成 PWA 主要交互、离线修改/恢复、日历/每日计划/项目看板及触屏拖动；P0-2/P0-3 修复后尚未真机复测，完整物理 iPhone/Android、iOS Safari、更新和安全区报告仍待补充（iOS 本阶段非阻断）。
- 真实设备走查中发现过：不同任务修改仍可能冲突（Bug1，暂缓）、快速连续改状态偶尔卡住（Bug2）、长时间连接后同步中断（Bug3）。Bug2/Bug3 已完成代码和 Mock 修复，但真实设备复验不能直接视为通过。
- 日历已支持桌面拖动改期和移动端“改期”日期选择；项目看板及触屏拖动已有用户 Android 真机走查记录，更多机型和回归待补；任务跨阶段移动尚未实现。
- 复盘已支持自动汇总与单独导出；**统计趋势与周期对比（P1-2）**尚未实现。现有统计是完成率、本周完成、逾期、计划/实际耗时等当前汇总，不是周/月趋势。
- 真实 Supabase 已验收：Phase 26 C1–C8 合并/冲突/恢复、A 账号重置、A/B 只读隔离、Phase 27A reviews/checkin/timer；P0-2/P0-3 本地 Mock 已通过（Phase 28 13 项、Phase 29 8 项，单元测试 78 项）并已本地提交，但尚未 push/部署；P0-3 修复后的双设备 Realtime、中国大陆网络和生产页面仍待真实验收。当前主 JS 约 799.37KB，未拆包。
- 2026-12-07 本地回归中，`phase14_desktop_restore.py` 的 reviews 1280px 布局断言在 HEAD 基线同样失败（既有问题，不是 P0 回归）；`phase26_c8_restore_mock.py`、`phase27a_realflow_mock.py` 已使用本地固定备份运行通过，干净 clone 仍需先准备这些被忽略的备份。
- 当前项目数据采用单个 JSONB 文档保存，云端同步以整份项目集合为单位；产品定位为个人单用户，不追求多人协作或大规模分析。
- **P1 最新顺序**：P1-1 Web Push → P1-2 统计趋势与周期对比 → P1-3 DeepSeek AI 助手；账号恢复/密码重置暂缓。AI 写操作必须预览确认并复用现有业务函数。
- P2 Sidecar 和 P3 项目树关系化已暂停；仅当出现可测量瓶颈并满足重启条件时才重新评估，详见 [`docs/technical-roadmap.md`](docs/technical-roadmap.md)。
- 请勿将私密文件上传到公开仓库。`.env` 已建议加入 `.gitignore`。
