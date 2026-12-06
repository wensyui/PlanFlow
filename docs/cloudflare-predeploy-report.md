# Cloudflare Pages 首次部署前检查报告

> **历史快照说明：** 本文件正文记录 2026-12-04 首次部署前状态，其中的提交号、测试数量和“未 commit/未 push”结论仅代表当时。当前状态见下方「0. 当前状态（2026-12-06）」。

- 日期：2026-12-04
- 目标：首次部署当前版本到 Cloudflare Pages，进行真实环境验证；**不代表产品需求已全部完成**
- 状态：检查完成；**未 commit、未 push、未执行 SQL、未修改 Supabase、未修改业务代码**
- 技术路线：[`docs/technical-roadmap.md`](technical-roadmap.md)
- 部署清单：[`docs/cloudflare-deployment.md`](cloudflare-deployment.md)

---

## 0. 当前状态（2026-12-06）

| 检查项 | 当前结果 |
|---|---|
| 本地 `HEAD`（本阶段开始时） | `fcac4bf feat: complete phase 1 reliability, PWA and sync fixes`；提交后以 `git log` 为准 |
| `origin/main` | `e2e946a`（开始时 ahead 1 / behind 0） |
| 线上部署 | `https://planflow-c6a.pages.dev` 运行 `e2e946a` |
| 工作区 | 提交前有未提交修改；提交后仅保留明确排除的未跟踪文件 |
| `npm run build` | **通过**；JS 778.65KB（gzip 219.29KB），CSS 145.21KB；仅有 >500KB chunk 警告 |
| 单元测试 | **75/75 通过** |
| 安全闸门 | `real_supabase_guard_test.py` **通过** |
| 真实 Supabase | Phase 26 C1–C8、A 账号重置、A/B 只读隔离、Phase 27A reviews/checkin/timer **已通过** |
| 完整 Playwright E2E | 本轮未全量重跑 |
| `.env.example` | 空占位；测试变量均为空 |
| PWA | PNG 图标、预缓存、更新提示已在 `fcac4bf` 实现；线上 `e2e946a` 尚未包含这些修复 |
| 部署结论 | 代码/构建/安全无阻塞；完成文档与提交范围确认后可 commit；push 前需确认 Cloudflare 自动部署策略 |

**当前最重要的变化：**

1. 2026-12-04 报告中的“本地 main 为 `a368753`、构建必需文件未跟踪”已经过期；这些文件现已提交到 `fcac4bf`。
2. `a368753` 之后的 `e2e946a` 已部署到生产；`fcac4bf` 仍只在本地。
3. 日历拖动、PWA 首次离线、提醒补全、复盘导出/自动汇总等已在 `fcac4bf` 完成；本文第 10 节的旧缺口清单仅作历史记录。
4. 真实 Supabase 验收结果见 [`docs/phase26-real-merge-acceptance.md`](phase26-real-merge-acceptance.md)、[`docs/phase27-a-account-reset.md`](phase27-a-account-reset.md)、[`docs/phase27a-reviews-checkin-timer.md`](phase27a-reviews-checkin-timer.md)。

---

> 以下第 1–11 节为 2026-12-04 历史正文，提交号、测试数量、PWA 状态和“未部署”结论不代表当前状态；当前结论以第 0 节为准。

## 1. 结论摘要

| 检查项 | 结果 |
|---|---|
| `npm run build` | **通过** |
| 单元测试 | **59/59 通过** |
| 本地浏览器回归 | **Phase 1–9 + UI smoke 共 104 项通过** |
| 真实 Supabase 测试 | **未运行**（会写入真实数据，本轮禁止） |
| SPA `_redirects` | 内容正确，且已复制到 `dist` |
| PWA manifest / Service Worker / icon | 已复制到 `dist`，路径为根路径 |
| 环境变量读取 | 只读 `VITE_SUPABASE_URL` + publishable/anon key；未发现 service_role |
| 密钥泄漏 | 前端 bundle 含 Supabase URL + publishable key（公开配置，预期）；不含测试账号密码/service_role |
| Git 状态 | **有关键未提交/未跟踪文件；GitHub 构建不会包含当前工作区，无法代表当前版本** |
| 立即部署条件 | **不满足**；需要你明确授权 commit/push（或授权直接上传 `dist`） |

**最重要的部署阻塞：**

当前工作区中 `src/components/`、`src/lib/`、`public/_redirects` 等仍是未跟踪文件，`src/App.tsx` 等仍是未提交修改。当前本地 `main` 最后提交为 `a368753`；Cloudflare 从 GitHub 构建时只会拿到远端分支已提交内容，**绝不会包含当前未提交工作区**。无论远端是否已有其他提交，都不能代表当前版本；缺少 `src/components/`、`src/lib/` 时当前代码也无法构建。

补充：`git push --dry-run -u origin main` 返回 **EXIT 0**（`* [new branch] main -> main`），GitHub 推送认证已通过；仍未执行实际 push。

---

## 2. 构建与工具链检查

### 2.1 package.json / Vite

| 项目 | 实际值 | 结论 |
|---|---|---|
| `name` | `planflow-v1` | 正常 |
| 构建命令 | `npm run build` → `tsc -b && vite build` | 与 Cloudflare 文档一致 |
| Vite 配置 | `vite.config.ts` 仅 `react()` 插件 | 无自定义 `base`/`outDir`，使用默认根路径和 `dist` |
| 输出目录 | `dist` | 正确 |
| Node 本地版本 | `v22.22.2` | 构建通过；Cloudflare 建议设置 `NODE_VERSION=22` 或 20 |
| lockfile | `package-lock.json` 已跟踪 | Cloudflare 安装可复现 |
| 路由 | 无 react-router，`useState` 页面切换 | 不需要服务器路由；`_redirects` 仍用于直接访问路径回退 |

### 2.2 构建结果

```text
dist/index.html                 0.67 kB
dist/assets/index-*.css       107.75 kB (gzip 19.75 kB)
dist/assets/index-*.js        740.99 kB (gzip 207.33 kB)
Vite warning: JS chunk > 500 kB
```

- 构建成功，但 bundle 较大；Cloudflare 可部署，移动端/中国大陆网络首屏需实测。
- `dist` 被 `.gitignore` 忽略，不会提交。
- 构建产物包含 `_redirects`、`manifest.webmanifest`、`sw.js`、`icon.svg`、`assets/*`。

### 2.3 测试结果

| 测试 | 结果 |
|---|---|
| `node tests/unit.test.mjs` | 59/59 通过 |
| `tests/e2e/phase1_fixes.py` | 19 项通过 |
| `tests/e2e/phase2_sync.py` | 6 项通过 |
| `tests/e2e/phase3_ux.py` | 7 项通过 |
| `tests/e2e/phase4_ux.py` | 15 项通过 |
| `tests/e2e/phase5_ux.py` | 8 项通过 |
| `tests/e2e/phase6_ux.py` | 18 项通过 |
| `tests/e2e/phase7_storage.py` | 6 项通过 |
| `tests/e2e/phase8_p1.py` | 18 项通过 |
| `tests/e2e/phase9_ui_polish.py` | 3 项通过 |
| `tests/e2e/ui_smoke.py` | 4 项通过 |
| `tests/e2e/real_supabase.py` | **未运行**：会连接真实 Supabase 并写入测试数据，违反本轮边界 |

总计：**59 单元 + 104 本地 E2E 通过**。另在临时目录用运行时白名单模拟干净 clone：`npm ci --ignore-scripts` + `npm run build` 通过（临时目录已删除，未修改仓库）。

干净 clone 未复制 `.env`，因此构建的是无 Supabase 配置的本地模式，产物约 492 KB；当前工作区带 `.env` 的生产构建约 741 KB。Cloudflare 配置环境变量后会走包含 Supabase 客户端的较大产物，部署后需实际确认登录/云同步。

`package-lock.json` 已规范到官方 `https://registry.npmjs.org/`；临时目录使用官方 registry 执行 `npm ci --ignore-scripts`（81 包，10s）和 `npm run build` 通过。P2 SQL 草案 `supabase/p2_sidecar_draft.sql` 按当前决定保留本地，不进入首次 GitHub 发布。

---

## 3. 环境变量与密钥检查

### 3.1 读取方式

```ts
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY
```

- 只使用 `VITE_` 前缀的公开配置；
- 没有读取 `service_role`/数据库密码；
- 缺少 URL 或 key 时 `supabase = null`，进入本地模式；
- 前端 bundle 中的 Supabase URL/publishable key 是**公开配置**，不是服务端密钥。

### 3.2 本地 `.env`

- `.env` 存在，且被 `.gitignore` 忽略；
- 只检查变量名和值形态，未打印任何值；
- 包含：`VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、两套 `PLANFLOW_TEST_*`；
- key 为 publishable 类型，未发现 service_role/secret key；
- `PLANFLOW_TEST_*` **未被嵌入** `dist`（已验证）。

### 3.3 构建产物密钥扫描

- `dist/assets/*.js` 含 Supabase URL + publishable key：这是 Vite 构建时注入的公开配置，预期；
- 不含测试账号邮箱/密码；
- 未发现实际 `service_role` key；
- bundle 中的 `sb_secret_` 是 Supabase SDK 的类型判断字符串，不是实际密钥。

### 3.4 风险/需确认

- **`.env.example` 当前是非空占位值**（`https://html`、`sb_*`），与 README “留空即本地模式”不一致。它不是真实密钥，但复制为 `.env` 会误入云端模式。按你的要求**未修改**；提交前需你决定是否恢复为空。
- Cloudflare Pages 的构建环境不会读取本地 `.env`；必须在 Pages 环境变量中配置，且修改后重新部署。
- 本地 `npm run build` 生成的 `dist` 已包含本地 `.env` 的 URL/key；若直接上传 `dist`，会把本地配置带到部署环境。推荐通过 Cloudflare Git 构建，由 Pages 环境变量注入。

---

## 4. SPA、PWA 与静态资源检查

### 4.1 SPA 回退

`public/_redirects`：

```text
/* /index.html 200
```

已复制到 `dist/_redirects`，Cloudflare Pages 应能将直接访问路径回退到 `index.html`。

注意：当前应用没有 URL 路由，页面切换用 `useState`；`_redirects` 仍能避免直接刷新时 404，但直接访问子路径不会打开特定页面。

### 4.2 静态资源路径

- `dist/index.html` 使用根路径 `/assets/...`、`/manifest.webmanifest`、`/icon.svg`；
- `manifest.start_url` 为 `/`；
- `sw.js` 缓存 `/`、`/manifest.webmanifest`、`/icon.svg`；
- 适用于 Cloudflare Pages 根域名（`https://<project>.pages.dev/`）；
- 若未来部署到子路径，需要设置 Vite `base` 并同步修改所有绝对路径；当前不适用。

### 4.3 PWA / Service Worker

- `manifest.webmanifest`、`icon.svg`、`sw.js` 均已复制到 `dist`；
- Service Worker 仅在 `import.meta.env.PROD` 注册，Cloudflare 构建属于 PROD；
- `sw.js` 使用 network-first，失败时回退缓存或 `/`；
- 缓存名固定为 `planflow-static-v1`，没有版本提示/更新按钮。

风险：

- manifest 只有 SVG 图标（`sizes: any`），部分 Android/iOS 安装入口可能需要 192/512 PNG 或 `apple-touch-icon`；首次真机安装需验证。
- Service Worker 缓存名不随构建版本变化，离线时可能显示旧静态资源；需要真机验证更新流程。
- 没有 `_headers` 安全头（CSP/HSTS 等）；不是首次部署阻塞，但可作为后续加固。

---

## 5. Git 状态与部署阻塞

### 5.1 当前状态

| 项目 | 值 |
|---|---|
| 仓库 remote | `https://github.com/wensyui/PlanFlow.git` |
| 当前分支 | `main` |
| 本地 main 最后提交 | `a368753 feat: complete phase 2 cloud sync and core features` |
| 本地未提交修改 | `.env.example`、`README.md`、`src/App.tsx`、`src/merge.ts`、`src/normalize.ts`、`src/styles.css`、`src/types.ts`、测试文件等 |
| 未跟踪且构建必需 | `src/components/`、`src/lib/`、`public/_redirects` |
| 未跟踪但非构建必需 | `docs/`、`tests/e2e/phase3–9`、`supabase/p2_sidecar_draft.sql` |

### 5.2 结论

**当前未提交工作区不能通过 GitHub 构建发布。** 当前 `src/App.tsx` 引用未跟踪的 `src/components/` 和 `src/lib/`；当前 `public/_redirects` 也未跟踪。Cloudflare Pages 连接 GitHub 后只会构建远端分支的已提交内容，缺少这些文件会失败或得到旧版本；远端 main 的实际内容需在授权 push 后确认。

### 5.3 需要你授权后才能解决

- 将当前所有构建必需文件 commit 并 push 到 GitHub；
- 或授权使用 Cloudflare Pages Direct Upload 上传本地 `dist`（不推荐，因为 bundle 含本地 `.env` 配置，且失去 Git 自动部署）；
- 不要让我擅自 commit/push。

---

## 6. 需要你手动配置的事项

1. **授权 Git 提交/推送**：把当前工作区构建必需文件提交到 `main`（或指定分支）。
2. **Cloudflare 账号/项目**：创建 Pages 项目并授权 GitHub 仓库。
3. **环境变量**：
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`（或 `VITE_SUPABASE_ANON_KEY`；代码两者都支持，选一个即可）
   - 建议 `NODE_VERSION=22`（本地构建通过；Node 20 也可）
   - 不要填 service_role/secret key。
4. **Supabase Auth URL Configuration**：
   - Site URL 填 `https://<pages-project>.pages.dev`
   - Redirect URLs 加 `https://<pages-project>.pages.dev/**`
   - 保留 `http://localhost:5173/**`
   - 如使用 Preview 部署，加 Preview 域名；如绑定自定义域名，再加自定义域名。
5. **确认 Supabase 已有表/RLS**：不在本轮执行 SQL；部署前确认现有项目已执行 `supabase/schema.sql` 或 phase 2 迁移。
6. **`.env.example` 决策**：当前是非空占位值；提交前决定是否恢复为空。按你的要求未修改。
7. **PWA 图标**：如需更好的 Android/iOS 安装体验，后续补 192/512 PNG 和 `apple-touch-icon`；本轮不改代码。
8. **自定义域名**（可选）：绑定后同步更新 Supabase Auth URL。

---

## 7. Cloudflare Pages 创建步骤

> 前置条件：当前构建必需文件已 commit 并 push 到 GitHub。当前未执行。

1. 登录 Cloudflare Dashboard。
2. 进入 **Workers & Pages** → **Create application** → **Pages** → **Connect to Git**。
3. 选择 GitHub 仓库 `wensyui/PlanFlow`（生产前确认仓库为 Private）。
4. Production branch 选择 `main`。
5. 构建配置：
   - Framework preset：**Vite**
   - Build command：**`npm run build`**
   - Build output directory：**`dist`**
   - Root directory：留空（仓库根目录）
   - Node version：**22**（或 20）
6. 环境变量（Production；如启用 Preview，也配置 Preview）：
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`（或 `VITE_SUPABASE_ANON_KEY`）
   - `NODE_VERSION=22`
7. 点击 **Save and Deploy**。
8. 等待构建完成，记录 `https://<project>.pages.dev`。
9. 回到 Supabase Auth 配置 Site URL / Redirect URLs。
10. 重新部署一次（如环境变量是在首次部署后修改的）。

### 7.1 环境变量命名说明

代码优先读取 `VITE_SUPABASE_PUBLISHABLE_KEY`，回退到 `VITE_SUPABASE_ANON_KEY`。建议与当前 `.env` 一致使用 `VITE_SUPABASE_PUBLISHABLE_KEY`，不要同时混用不同值。

### 7.2 预览部署

如果启用 Preview Deployments，必须给 Preview 环境也配置 Supabase URL/key，否则预览站点会进入本地模式；同时把 Preview 域名加入 Supabase Auth 的 Redirect URLs，或只使用 Production 部署验收。

---

## 8. Supabase Auth 配置

不执行 SQL、不修改数据；只做 Dashboard 配置：

1. Authentication → URL Configuration。
2. **Site URL**：`https://<pages-project>.pages.dev`
3. **Redirect URLs**：
   - `https://<pages-project>.pages.dev/**`
   - `http://localhost:5173/**`
   - `https://*.pages.dev/**`（如 Supabase 版本支持通配符；否则逐条加 Preview 域名）
   - 自定义域名（如绑定）
4. 关闭公开 Signup，由管理员在 Supabase Auth → Users 预建账号；确认密码长度和邮箱确认策略。
5. 确认 `user_projects` 的 RLS 仍基于 `auth.uid() = user_id`；不要关闭 RLS。
6. 不在本轮执行 `supabase/schema.sql` 或任何 SQL；如现有项目尚未建表，需要你另行授权。

---

## 9. 部署后验收清单

### 9.1 基础访问

- [ ] 打开 `https://<pages-project>.pages.dev/` 首页加载。
- [ ] 直接访问 `/does-not-exist` 或任意子路径，不出现 Cloudflare 404，回退到 SPA。
- [ ] 刷新页面，静态资源 `/assets/*` 返回 200，无 MIME 错误。
- [ ] 浏览器控制台无未处理异常、无 service_role。

### 9.2 登录与云同步

- [ ] 管理员预建账号登录成功；公开注册已关闭；退出正常。
- [ ] 登录后显示云端状态；新建项目/任务，刷新后仍存在。
- [ ] 第二台设备/隐身窗口登录同一账号，能看到相同数据。
- [ ] 一台设备修改任务，另一台通过 Realtime 或刷新看到更新。
- [ ] 第二个测试账号看不到第一个账号的数据（RLS）。
- [ ] 断网编辑后恢复网络，离草稿/同步状态正确；冲突流程可处理。
- [ ] JSON 导出/导入成功。
- [ ] 退出登录后数据不串号。

### 9.3 PWA

- [ ] HTTPS 下 manifest 可加载。
- [ ] Service Worker 注册成功（Application → Service Workers）。
- [ ] 可添加到主屏幕/独立窗口启动（按设备实际能力）。
- [ ] 离线打开时缓存页面可用；更新后不长期停留在旧的静态资源。
- [ ] 移动端 390px：导航、任务编辑、每日计划、打卡、复盘、设置可操作。

### 9.4 性能与网络

- [ ] 记录首屏加载、JS/CSS 传输大小、Supabase 首次请求耗时。
- [ ] 中国大陆至少测试一个运营商网络；记录 DNS/TLS/首字节/失败。
- [ ] 大 bundle（约 741 KB JS）在移动网络下的首屏是否可接受；如不可接受，后续单独做代码分割，不在本轮改。
- [ ] Realtime 不稳定时有手动刷新/重试降级。

---

## 10. 历史未实现需求与优先级（2026-12-04 快照）

> 本表仅保留首次部署前记录；其中“日历拖动任务改日期”已在 `fcac4bf` 实现，PWA 首次离线、复盘导出/自动汇总、高优先级无截止日期提醒已完成；未来 N 天提醒窗口/分组仍未实现。当前状态以第 0 节和路线图为准。

> 首次部署不代表产品完成。完整路线见 [`docs/technical-roadmap.md`](technical-roadmap.md)。

| 需求 | 状态 | 优先级 |
|---|---|---|
| 浏览器系统级推送 | 未实现，仅有站内提醒和 PWA push 规划 | 产品确认后 |
| 日历拖动任务改日期 | 未实现（原需求标注可选） | 中 |
| 任务附件/图片/本地文件 | 仅链接型参考资料，无上传/本地路径 | 待产品决策 |
| 邮件/短信通知 | 未实现 | 低/暂不做 |
| AI 任务拆解/计划建议 | 未实现（原需求可选） | 低/暂不做 |
| 真实 Cloudflare/Supabase 双设备验收 | 本次部署后执行 | 本次部署目标 |
| 中国网络/移动端真机验收 | 未完成 | 本次部署后 |
| PWA 完整安装/更新体验 | 基础已有，真实设备未验收 | 本次部署后 |
| P2 Sidecar / P3 关系化 | 已暂停 | 不排期，满足重启条件再评估 |

---

## 11. 执行边界

本轮已完成：

- 读取配置、构建、测试、静态检查；
- 生成 `dist`（未提交）；
- 输出部署前报告。

本轮没有：

- 执行 SQL；
- 连接或修改 Supabase；
- 修改 `src/` 业务代码；
- 修改 `.env.example`；
- commit/push；
- 将未实现需求标记为完成。

**下一步需要你明确授权：**

1. 是否允许 commit/push 当前构建必需文件；
2. 是否授权创建 Cloudflare Pages 项目并部署；
3. 是否确认 Supabase Auth URL 配置；
4. 是否接受 `.env.example` 当前占位值，或授权恢复为空；
5. 是否在部署后运行真实 Supabase 双账号验收（会写入测试账号数据）。
