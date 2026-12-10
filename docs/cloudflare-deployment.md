# Cloudflare Pages 部署清单

本文只描述部署步骤，不包含任何真实密钥。所有命令由项目维护者在本地执行。

> 当前状态（2026-12-08）：已知生产地址 `https://planflow-c6a.pages.dev`。P0-2/P0-3、P1-1 客户端/Pages Functions/Web Crypto/订阅/状态/退订/SQL 迁移和 Mock 已在本地提交；当前分支 `preview/p1-1-web-push`，收尾提交 `2258861`，远程分支仍为 `bb824a7`（未 push）。P1-1 Preview 已配置 VAPID、执行 migration、部署并完成桌面端订阅/通知验证；Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败，不泛化到所有 Android；Cron/Secret 尚无完整、可复核的真实定时推送验收。Preview-only 测试通知 UI/路由已移除。Production 未部署、未验收。

## 0. 当前部署状态与风险

| 项目 | 状态 |
|---|---|
| 生产地址 | `https://planflow-c6a.pages.dev` |
| 线上提交 | **待核实**。Cloudflare Pages 对 `99e69ca` 的检查记录为 `success`，但未核对生产页面实际运行提交 |
| 本地 HEAD | `preview/p1-1-web-push` 的 P1-1 代码收尾提交 `2258861`，文档收尾紧随其后；未 push |
| 本地与远端 | 本地预览分支领先 `origin/preview/p1-1-web-push`（远程仍为 `bb824a7`）；本地 `main` 领先 `origin/main`；均未 push |
| 工作区 | P0-2/P0-3、P1-1 客户端/服务端/诊断修复已提交；Preview-only 测试通知 UI/API/路由已移除；`.claude/`、`.wrangler/`、截图、workspace-status、P2 SQL、`wrangler.push-cron.preview.toml` 未跟踪 |
| 自动部署 | 若 Pages 连接 `main`，push 会触发生产部署；不希望立即上线时应先推临时分支或关闭自动部署 |
| 本轮操作 | P1-1 收尾：Commit A 诊断修复、移除测试通知、文档更新；unit 78、Phase 28 13、Phase 29 8、Phase 30 4、server 18 通过；构建 799.37KB JS；未 push/部署/执行 SQL/真实 Supabase |

## 1. 部署前检查

```bash
npm install
npm run build
npm run build   # 二次构建确认可重复
ls dist
```

确认：

- 构建成功，产物在 `dist/`。
- 当前主 JS 799.37KB（未拆包），CSS 146.08KB；Vite 可能给出大于 500KB 的提示，这是当前已知状态，不是构建失败。
- `VITE_SUPABASE_URL` 和公开的 publishable/anon 公钥已准备；推荐变量名 `VITE_SUPABASE_PUBLISHABLE_KEY`，代码同时兼容 `VITE_SUPABASE_ANON_KEY`，不要混填不同值。
- `.env`、`.env.*`、私钥文件均被 `.gitignore` 忽略；不要提交 `tests/e2e/.a-backups/`、`.c-backups/`、`.d-backups/`。
- 前端只允许使用 anon/public key，绝不能放入 `service_role` 或数据库密码。
- `public/_redirects` 已存在，内容为 `/* /index.html 200`，用于 SPA 直接刷新。
- `public/manifest.webmanifest`、`public/sw.js`、`public/icon.svg`、`public/icon-192.png`、`public/icon-512.png`、`public/apple-touch-icon.png` 均随构建复制到 `dist/`。
- 生产环境必须使用 HTTPS；Service Worker 只在生产构建注册。

## 2. GitHub 私有仓库

如果还没有远程仓库：

```bash
# 使用 GitHub CLI，创建私有仓库但不推送
gh repo create PlanFlow --private --source . --remote origin

# 或创建另一个远程名，避免覆盖已有 origin
gh repo create PlanFlow-private --private --source . --remote private
```

也可以在 GitHub 网页创建空私有仓库，然后：

```bash
git remote add origin https://github.com/<你的账号>/<私有仓库>.git
# 或已有 origin 时：
git remote set-url origin https://github.com/<你的账号>/<私有仓库>.git
```

首次推送（需要你确认后自行执行，本轮不执行）：

```bash
git add <显式文件路径>   # 不要使用 git add . 或 git add -A
git commit -m "chore: prepare PlanFlow deployment"
git branch -M main
git push -u origin main
```

推送前必须确认：

- `git status` 中没有 `.env`、真实密钥、数据库导出或私人数据。
- `.env.example` 只保留占位符；不要把真实 URL/key 填进去。
- 仓库是 Private，除非你明确决定公开。

## 3. Supabase Auth 配置

在 Supabase Dashboard：

1. Authentication → URL Configuration。
2. Site URL 填生产地址：
   `https://<你的-pages-项目>.pages.dev`
3. Redirect URLs 至少加入：
   - `https://<你的-pages-项目>.pages.dev/**`
   - `http://localhost:5173/**`（本地开发）
4. 如果使用 Preview Deployment，加入 Cloudflare 给你的预览域名；Supabase 版本支持通配符时可加入 `https://*.pages.dev/**`，否则逐条添加。
5. 产品不提供公开注册：在 Authentication → Settings/Providers 关闭公开 Signup，由管理员在 Authentication → Users 预先创建账号；设置密码最小长度。邮箱确认策略按管理员需要配置，但不再作为产品注册流程。
6. 密码重置/账号自助恢复**暂缓**，由管理员在 Supabase Auth 管理端处理；不计入当前 P1。不要把登录页描述成支持注册或自助找回密码。
7. 不要关闭 RLS；确认 `supabase/schema.sql` 已执行过，并且 `user_projects` 的 RLS 策略基于 `auth.uid() = user_id`；修改同步逻辑后重新执行相关 migration。

本项目没有独立后端服务器，认证和 Realtime 全部由 Supabase 提供。

## 4. Cloudflare Pages

1. 登录 Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git。
2. 授权 GitHub，选择私有仓库。
3. 构建设置：
   - Framework preset：`Vite`
   - Build command：`npm run build`
   - Build output directory：`dist`
   - Node.js version：20 或更高
4. 环境变量（Production，必要时也配置 Preview）：
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`（推荐；代码兼容旧名 `VITE_SUPABASE_ANON_KEY`，不要混填不同值）
   - P1-1 Web Push：`VITE_VAPID_PUBLIC_KEY`（只放公钥；私钥只能放服务端 Secret，不能进入 Pages 前端变量）；服务端需 `VAPID_PRIVATE_KEY_JWK`、`VAPID_SUBJECT`、`PUSH_CRON_SECRET`、`SUPABASE_SERVICE_ROLE_KEY`（只放服务端 Secret）。
5. 触发部署，访问 Cloudflare 提供的 `*.pages.dev` 地址。
6. 在 Supabase Auth 中把该地址补进 Site URL 和 Redirect URLs。
7. 自定义域名可选；绑定后同步更新 Supabase Auth 地址。

### 4.1 P1-1 Web Push Functions/Cron（Preview 已验证，Cron 未完整验收）

- `functions/api/push/subscriptions.ts`、`status.ts`、`dispatch.ts` 由 Cloudflare Pages Functions 自动构建；`workers/push-cron.ts` 是独立 Cron Trigger Worker 入口。Preview 已部署并完成桌面端订阅/通知验证；Production 未部署、未验收。
- Pages Functions 没有原生 `scheduled` 入口；Cron 需要单独配置 Cloudflare Cron Trigger Worker、外部定时任务或 GitHub Actions，携带 `x-planflow-cron-secret` 调用 `/api/push/dispatch`。Cron/Secret 尚无完整、可复核的真实定时推送验收；此前出现过 `invalid_cron_secret`，不能写成已通过。
- Secrets：`SUPABASE_SERVICE_ROLE_KEY`、`VAPID_PRIVATE_KEY_JWK`、`PUSH_CRON_SECRET` 只能放 Pages/Worker Secret；`VAPID_SUBJECT`、`PUSH_REMINDER_HOUR` 可按环境配置；前端只使用 `VITE_VAPID_PUBLIC_KEY`。
- `supabase/migrations/20261207_p1_web_push.sql` 已在当前 Supabase 项目执行并验证，回滚脚本保留在 `supabase/rollbacks/20261207_p1_web_push_rollback.sql`；不要重复执行。Production Functions/Cron 未验收。
- Functions 的 Supabase 配置接受 `SUPABASE_URL` / `SUPABASE_ANON_KEY`，也兼容 `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY`；dispatch 额外必须有 `SUPABASE_SERVICE_ROLE_KEY`。仅配置四个 Web Push 变量时，订阅鉴权可能缺少 URL/anon，dispatch 一定会因缺少 service role 返回 503。
- `/api/push/dispatch` 只接受 Cron Secret；不要把它暴露给浏览器，也不要使用 anon key 调用发送端。
- Preview-only 的测试通知 UI、`/api/push/test`、`PUSH_TEST_ENABLED`/`CF_PAGES_BRANCH` 专用类型、`getOwnSubscriptionByEndpoint` 和测试路由用例已移除，不进入 P1-2；已部署 Preview 的旧测试路由需下次部署才会消失。

## 5. 部署后验收

> 以下清单是部署后必须人工完成的项目；P1-1 已在 Preview 完成桌面端订阅/通知验证，但 Android 一加 Ace 5 Pro 的 Chrome/Edge 受系统 Push Service/FCM 限制，Cron 和 Production 未验收，不能视为生产已通过。

- [ ] 生产页面实际运行提交与构建产物核对（当前只记录 Cloudflare Pages 对 `99e69ca` 的检查为 `success`，未核对页面内容）。
- [ ] 首页能加载，刷新 `/#/...` 或任意路径不出现 404；`_redirects` 生效。
- [ ] 登录、退出正常；管理员预建账号可登录，产品不提供公开注册；密码重置/账号恢复仍不可用。
- [ ] 新建/编辑/删除项目，刷新后数据仍在。
- [ ] 两台设备登录同一账号，项目、任务、复盘、打卡、计时记录一致。
- [ ] Realtime 更新能在另一浏览器上下文出现；断线重连和离线恢复可用。
- [ ] RLS：第二个测试账号看不到第一个账号的数据。
- [ ] JSON 导出/导入成功，导入前有确认。
- [ ] 手机 390px：导航、任务编辑、每日计划、打卡、项目列表、复盘、设置可操作。
- [ ] PWA：HTTPS 下可添加到主屏幕；首次在线加载后断网刷新仍可打开；静态资源版本更新后能提示并激活新 Service Worker；iOS 16.4+/Android 真机、安全区、手势已验证。
- [ ] 中国大陆网络测试（见下）。
- [ ] 浏览器控制台无私钥、无跨域错误、无未处理异常。

## 6. 中国大陆访问测试方案

Cloudflare Pages 在中国大陆的可用性和速度不稳定，不能仅凭海外网络访问成功判断可交付。建议：

1. DNS：分别用公共 DNS 和运营商 DNS 解析 `*.pages.dev` 或自定义域名，记录解析结果。
2. 网络：至少测试电信、联通、移动的 4G/5G 与家庭宽带；不要只测公司 Wi-Fi。
3. 工具：`curl -I -w "%{time_total}\n" https://<域名>`，记录 DNS、TLS、首字节时间；用浏览器 Performance 面板记录首屏。
4. 功能：分别完成登录、项目 CRUD、Realtime 双设备、文件导入导出、PWA 安装。
5. 失败降级：如果 `pages.dev` 不稳定，评估绑定自定义域名、国内对象存储/静态托管、或国内 CDN；国内节点/备案要求需要单独确认，不能假设备案自动完成。
6. Supabase 区域：记录 Auth/数据库所在区域到中国大陆的延迟；如果 Realtime 不稳定，准备手动刷新/重试和离线草稿策略。
7. 结果记录：日期、运营商、地区、设备、DNS、响应时间、失败截图；不要伪造公网验收。

## 7. 回滚

- Cloudflare Pages 保留历史部署，可在 Deployments 中选择上一个版本回滚。
- Supabase 数据结构变更必须先备份；本项目当前不为部署新增 SQL。
- 回滚前先导出用户数据 JSON，避免前端版本与数据结构不匹配。

## 8. 当前功能与验收边界（2026-12-08）

- 已实现：项目/阶段/任务/多级子任务、任务工作台、日历、每日计划、甘特图、四象限、复盘统计、打卡、计时/番茄钟、模板、搜索、JSON 导入/导出、归档/清理/恢复、响应式布局、PWA manifest/图标/预缓存/更新提示。
- 已由用户实际走查（Android 一加 Ace 5 Pro，修复前基线）：PWA 主要交互、离线修改任务后恢复网络、日历、每日计划、项目看板及触屏拖动、双设备基础同步/断网恢复。P0-2/P0-3 修复后尚未真机复测，不能把这些记录当作修复后通过。
- 此前发现的 Bug1（不同任务修改仍可能冲突，暂缓）、Bug2（快速连续改状态偶尔卡住）、Bug3（长时间连接后同步中断）；Bug2/Bug3 代码 + Phase 29 Mock 已通过，真实设备复验待补。
- 已实现但待真机/报告补充：iOS 16.4+/Android 添加到主屏幕、独立窗口、首次离线、更新、安全区、手势。iOS 不作为本阶段阻断项；缺少完整真机报告不等于从未测试。
- 已实现但待真实网络验收：P0-3 修复后的双设备 Realtime、迟到请求、断线重连、离线恢复、中国大陆多运营商网络。
- P0-2/P0-3 代码已通过本地 Mock（Phase 28 13 项、Phase 29 8 项；unit 78 项；Phase 26 C8/Phase 27A realflow 使用本地固定备份运行通过），但本地提交尚未 push/部署；生产不能写成已验证。`phase14_desktop_restore.py` 的 reviews 1280px 断言在 HEAD 基线同样失败，属既有布局断言，不是 P0 回归。
- 部分实现：站内提醒（未来 N 天窗口/分组、每日汇总通知未实现）、看板（项目看板及触屏拖动已有用户 Android 走查，更多机型/回归待补）、统计（趋势/周期对比未实现，P1-2）。
- P1-1 Web Push 客户端、Pages Functions、Web Crypto 发送、订阅/状态/退订、SQL 迁移和 Mock 已实现并提交；Preview 已配置 VAPID、执行 migration、部署并完成桌面端订阅/通知验证。Android 一加 Ace 5 Pro 的 Chrome/Edge 在原生 Push Service/FCM 注册失败，不作为 PlanFlow 代码缺陷，也不能泛化到所有 Android；Cron/Secret 尚无完整、可复核的真实定时推送验收；Preview-only 测试通知入口已移除。
- 未实现：P1-3 DeepSeek AI 助手、任务跨阶段移动、构建拆包。
- 暂缓：账号恢复/密码重置由管理员通过 Supabase 管理端处理，不开放公开注册；不计入当前 P1。
- 明确不做：任务附件/对象存储、任务模板、邮件/短信、多人协作、P2 Sidecar、P3 关系化。
- P2 Sidecar 与 P3 关系化继续暂停；`supabase/p2_sidecar_draft.sql` 是 PAUSED 草案，不执行、不提交。
