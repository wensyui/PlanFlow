# Cloudflare Pages 部署清单

本文只描述部署步骤，不包含任何真实密钥。所有命令由项目维护者在本地执行。

> 当前状态（2026-12-06）：已知生产地址 `https://planflow-c6a.pages.dev` 运行提交 `e2e946a`。开始本阶段时本地 `HEAD` 为 `fcac4bf`，领先 `origin/main` 1 个提交；本次文档/代码提交后 HEAD 会继续前进，push 前以 `git log` 为准。若 Pages 仍连接 `main` 自动部署，push 会触发生产构建；本轮未 push、未部署。

## 0. 当前部署状态与风险

| 项目 | 状态 |
|---|---|
| 生产地址 | `https://planflow-c6a.pages.dev` |
| 线上提交 | `e2e946a feat: complete PlanFlow mobile UX, scheduling and desktop polish` |
| 本地 HEAD（本阶段开始时） | `fcac4bf feat: complete phase 1 reliability, PWA and sync fixes`；提交后以 `git log` 为准 |
| 本地与远端 | 开始时 `ahead 1 / behind 0`；可 fast-forward |
| 工作区 | 提交前有未提交修改；提交后仅保留明确排除的未跟踪文件（`.claude/`、截图、workspace-status、P2 SQL） |
| 自动部署 | 若 Pages 连接 `main`，push 会触发生产部署；不希望立即上线时应先推临时分支或关闭自动部署 |
| 本轮操作 | 未 push、未部署、未修改 Supabase |

## 1. 部署前检查

```bash
npm install
npm run build
npm run build   # 二次构建确认可重复
ls dist
```

确认：

- 构建成功，产物在 `dist/`。
- `VITE_SUPABASE_URL` 和公开的 publishable/anon 公钥已准备；推荐变量名 `VITE_SUPABASE_PUBLISHABLE_KEY`，代码同时兼容 `VITE_SUPABASE_ANON_KEY`。
- `.env`、`.env.*`、私钥文件均被 `.gitignore` 忽略。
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
6. 不要关闭 RLS；确认 `supabase/schema.sql` 已执行过，并且 `user_projects` 的 RLS 策略基于 `auth.uid() = user_id`。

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
5. 触发部署，访问 Cloudflare 提供的 `*.pages.dev` 地址。
6. 在 Supabase Auth 中把该地址补进 Site URL 和 Redirect URLs。
7. 自定义域名可选；绑定后同步更新 Supabase Auth 地址。

## 5. 部署后验收

- [ ] 首页能加载，刷新 `/#/...` 或任意路径不出现 404；`_redirects` 生效。
- [ ] 登录、退出正常；管理员预建账号可登录，产品不提供公开注册。
- [ ] 新建/编辑/删除项目，刷新后数据仍在。
- [ ] 两台设备登录同一账号，项目、任务、复盘、打卡、计时记录一致。
- [ ] Realtime 更新能在另一浏览器上下文出现。
- [ ] RLS：第二个测试账号看不到第一个账号的数据。
- [ ] JSON 导出/导入成功，导入前有确认。
- [ ] 手机 390px：导航、任务编辑、每日计划、打卡、项目列表、复盘、设置可操作。
- [ ] PWA：HTTPS 下可添加到主屏幕；首次在线加载后断网刷新仍可打开；静态资源版本更新后能提示并激活新 Service Worker。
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
