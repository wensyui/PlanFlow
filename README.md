# PlanFlow v1

一个可本地运行、可免费部署的个人项目规划与任务管理 Web 应用。第一版内置毕业设计示例项目，支持项目/阶段/任务管理、任务工作台、执行记录、日历、统计、JSON 备份，以及响应式手机布局。

## 1. 本地即开即用（无需 Supabase）

需要安装 Node.js 20 或更高版本。

```bash
npm install
npm run dev
```

终端会显示本地访问地址，通常是 `http://localhost:5173`。数据默认保存在当前浏览器的 localStorage 中。换浏览器或清除网站数据前，请先在「复盘与设置」导出 JSON 备份。

构建生产版本：

```bash
npm run build
npm run preview
```

## 2. 启用云端账号与多端同步

本项目使用 Supabase 免费方案。没有配置 Supabase 时，应用自动处于本地体验模式。

1. 在 <https://supabase.com> 创建项目。
2. 打开 Supabase 的 SQL Editor，将 `supabase/schema.sql` 全部执行。
3. 在 Supabase 项目设置中找到 Project URL 和 anon/public key。
4. 复制 `.env.example` 为 `.env`，填写：

```env
VITE_SUPABASE_URL=https://你的项目ID.supabase.co
VITE_SUPABASE_ANON_KEY=你的anon或publishable公钥
```

5. 重新启动开发服务。侧边栏出现「登录 / 注册」，注册并登录后会在云端创建用户项目数据。
6. 将同一账号用于手机和电脑，即可读取同一份项目数据。数据库 Realtime 需要在 SQL 中启用，脚本已包含 publication 配置。

**安全提示：** 前端只允许使用 Supabase anon/public key。绝对不要把 `service_role` / secret key 放入 `.env`、前端代码或 Git 仓库。RLS 是用户数据隔离的关键，不要关闭。

### 云端数据说明

第一版将一个用户的项目集合保存在 `user_projects.projects` JSONB 字段中，便于快速开发和备份。适合个人 MVP；若未来要做复杂协作、精细查询或大量数据，建议再拆分为 projects、stages、tasks 等关系表。

## 3. 免费部署到 Cloudflare Pages

1. 将项目推送到自己的 GitHub 仓库。
2. 在 <https://dash.cloudflare.com> 进入 Workers & Pages，创建 Pages 项目并连接 GitHub 仓库。
3. 构建设置：
   - Framework preset：`Vite`
   - Build command：`npm run build`
   - Build output directory：`dist`
4. 在 Pages 项目 Settings → Environment variables 中添加 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY`。
5. 触发部署，使用 Cloudflare 分配的 `*.pages.dev` 地址访问。

不配置 Supabase 环境变量也可以部署本地模式演示，但数据只存在于当前浏览器，不会跨设备同步。

## 4. 第一版功能

- 首页项目总览、项目统计、今日关注和近期到期任务。
- 内置两个示例项目，其中毕业设计示例包含 6 个阶段、22 个任务及任务步骤/注意事项/完成标准。
- 新建项目、编辑项目、复制项目、删除项目。
- 添加阶段、重命名阶段、删除阶段。
- 新建/编辑/删除任务，调整状态和优先级。
- 任务详情工作台：子任务勾选、执行步骤、注意事项、完成标准、执行记录。
- 日历视图、项目统计。
- JSON 数据导入与导出、恢复示例数据。
- 桌面、平板和手机响应式布局。

## 5. 当前版本边界

- 本地模式只在当前浏览器保存数据；清理浏览器存储会导致数据丢失，务必定期导出备份。
- 云端模式需要用户自行创建 Supabase 项目并填写环境变量。注册邮件验证策略由 Supabase Auth 设置决定。
- 任务提醒目前为页面内展示，尚未接入邮件、短信或系统推送。
- PWA manifest 已提供基础配置；离线编辑队列、冲突合并、应用图标完善和后台推送属于后续迭代。
- 当前项目数据采用单个 JSONB 文档保存，云端同步以整份项目集合为单位；不适合多人同时编辑同一个账号的数据。
- 请勿将私密文件上传到公开仓库。`.env` 已建议加入 `.gitignore`。
