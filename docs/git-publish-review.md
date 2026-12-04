# PlanFlow 首次 GitHub 发布：提交前审查

- 日期：2026-12-04
- 范围：只做提交前审查；**未执行 `git add`、commit、push、reset、checkout、clean**
- 边界：未修改业务源码或 `.env.example`；按要求仅把 `package-lock.json` 的 `resolved` 地址规范到官方 registry，并新增/更新审查文档；未连接 Supabase，未执行 SQL
- 目标：确认哪些文件应进入首次 GitHub 提交、哪些必须排除，以及当前是否具备提交条件

---

## 1. 结论

**文件层面具备首次提交条件：P2 文档随首版提交、P2 SQL 草案保留本地、lockfile 已规范到官方 npm registry；干净 clone 的 `npm ci` + 构建已在临时副本通过。**

- 构建：`npm run build` 通过；
- 干净 clone 模拟：白名单运行时文件在临时目录使用官方 registry 执行 `npm ci --ignore-scripts`（81 包，10s）和 `npm run build` 通过；
- 测试：59/59 单元测试、104/104 本地 E2E 通过；
- 密钥：未发现 `.env`、真实测试账号密码或 service_role 进入候选提交文件；
- 构建产物、依赖目录、缓存、日志均被忽略或不存在；
- 关键未跟踪源码（`src/components/`、`src/lib/`、`public/_redirects`）已在白名单中；
- 远端 `origin` 当前**没有任何分支 ref**，首次 push 是初始发布；
- P2 文档提交、P2 SQL 草案本地保留、`.env.example` 空占位符已按你的要求确定；仍需你授权 commit/push。

---

## 2. 当前 Git 状态

| 项目 | 值 |
|---|---|
| 当前分支 | `main` |
| 远端 | `origin` → `https://github.com/wensyui/PlanFlow.git` |
| 本地最后提交 | `a368753 feat: complete phase 2 cloud sync and core features` |
| upstream | 未配置 |
| `origin/main` 本地 ref | 不存在 |
| 远端 heads | `git ls-remote --heads origin` 无返回；仓库当前看起来为空 |
| 本地与远端差异 | 无法按提交比较；远端无分支，首次 push 将建立远端 main |
| 已跟踪修改 | 17 个文件，全部为 `M`，无删除/重命名 |
| 未跟踪文件 | 45 个（源码、测试、文档、`_redirects`、P2 SQL 草案） |

`git diff --name-status` 未出现 `D`/`R`，没有已跟踪文件被删除或重命名。

### 2.1 远端空仓库与推送权限检查

```text
gh auth status
→ EXIT 127：当前环境未安装 gh CLI，不能用它检查认证

GIT_TERMINAL_PROMPT=0 git ls-remote --heads origin
→ EXIT 0，无输出：远端没有分支 ref，仓库当前看起来为空

GIT_TERMINAL_PROMPT=0 git push --dry-run -u origin main
→ EXIT 0
→ Would set upstream of 'main' to 'main' of 'origin'
→ * [new branch] main -> main
```

结论：

- 远端可读且无 heads，首次 push 不会覆盖远端已有分支；
- **GitHub 推送认证已由你手动配置并通过 `--dry-run` 验证**；
- 本轮只做了 dry-run，没有发送实际 push；
- `gh` CLI 未安装，因此无法提供 `gh auth status` 输出，但 Git HTTPS 推送认证正常。

---

## 3. 变更规模

```text
.env.example              1 +/-
.gitignore                2 +
package-lock.json      131 + / 131 -
README.md                23 + / 12 -
src/App.tsx            1231 + / 281 -
src/ErrorBoundary.tsx    11 + / 4 -
src/date.ts              36 +
src/merge.ts            238 + / 3 -
src/normalize.ts        311 + / 12 -
src/styles.css         1224 +
src/types.ts            108 + / 5 -
tests/README.md          35 + / 1 -
tests/e2e/phase1_fixes.py 13 + / 11 -
tests/e2e/phase2_sync.py  38 + / 4 -
tests/e2e/real_supabase.py 276 + / 9 -
tests/e2e/ui_smoke.py     22 + / 10 -
tests/unit.test.mjs       619 + / 1 -
```

未跟踪源码/测试/文档约 45 个文件，其中：

- `src/components/`、`src/lib/`：当前应用运行必需；
- `public/_redirects`：SPA 回退必需；
- `tests/e2e/phase3–9`：回归测试；
- `docs/`：部署、路线和 P2 历史文档；
- `supabase/p2_sidecar_draft.sql`：暂停的 Sidecar SQL 草案，不是运行代码。

---

## 4. 提交白名单

### 4.1 必须提交：运行与构建

这些文件决定当前应用能否从 GitHub 干净构建：

```text
package.json
package-lock.json
vite.config.ts
tsconfig.json
tsconfig.app.json
index.html
.env.example
.gitignore
README.md

src/App.tsx
src/ErrorBoundary.tsx
src/cloudDraft.ts
src/data.ts
src/date.ts
src/main.tsx
src/merge.ts
src/normalize.ts
src/stableJson.ts
src/storage.ts
src/sw-register.ts
src/syncDecision.ts
src/taskStatus.ts
src/types.ts
src/vite-env.d.ts
src/styles.css

src/components/checkin.tsx
src/components/common.tsx
src/components/dataManagement.tsx
src/components/focus.tsx
src/components/gantt.tsx
src/components/home.tsx
src/components/pages.tsx
src/components/project-list.tsx
src/components/project-page.tsx
src/components/project.tsx
src/components/schedule.tsx
src/components/task.tsx

src/lib/actualHours.ts
src/lib/checkin.ts
src/lib/checklist.ts
src/lib/dataCleanup.ts
src/lib/legacyCleanup.ts
src/lib/meta.ts
src/lib/plan.ts
src/lib/reorder.ts
src/lib/restoreCopy.ts
src/lib/reviews.ts
src/lib/storageStats.ts
src/lib/summaries.ts
src/lib/templateDraft.ts
src/lib/timer.ts
src/lib/tombstones.ts
src/lib/validation.ts

public/icon.svg
public/manifest.webmanifest
public/sw.js
public/_redirects
```

### 4.2 应该提交：测试与发布文档

```text
tests/README.md
tests/unit.test.mjs
tests/e2e/phase1_fixes.py
tests/e2e/phase2_sync.py
tests/e2e/phase3_ux.py
tests/e2e/phase4_ux.py
tests/e2e/phase5_ux.py
tests/e2e/phase6_ux.py
tests/e2e/phase7_storage.py
tests/e2e/phase8_p1.py
tests/e2e/phase9_ui_polish.py
tests/e2e/ui_smoke.py
tests/e2e/real_supabase.py

docs/cloudflare-deployment.md
docs/cloudflare-predeploy-report.md
docs/technical-roadmap.md
docs/pwa-web-push-plan.md
docs/git-publish-review.md
```

这些不参与前端构建，但属于当前交付、测试和部署说明；建议随首版提交。

### 4.3 提交 P2 文档；SQL 草案本地保留

```text
docs/p2-sidecar-design.md
docs/p2-sidecar-b-precheck.md
docs/p2-sidecar-b0-runbook.md
```

- 三份 P2 文档已标记 PAUSED，随首版提交以保留设计/审查历史；
- `technical-roadmap.md` 的 P2 链接保持可用；
- **`supabase/p2_sidecar_draft.sql` 不提交**，保留在本地工作区；因此 P2 文档中指向该 SQL 的相对链接在 GitHub 上会失效，这是按你要求接受的取舍；
- 不执行该 SQL，不将其放入 `supabase/migrations/`。

### 4.4 已跟踪、无需额外处理

```text
需求文档.md
CLAUDE.md
src/data.ts 等已跟踪文件
supabase/schema.sql
supabase/migrations/20261202_phase2_sync.sql
public/icon.svg
public/manifest.webmanifest
public/sw.js
```

这些文件当前没有未提交修改；首次发布自动包含已有版本。

---

## 5. 排除名单

### 5.1 绝对不能提交

```text
.env
.env.local
.env.development
.env.production
.env.*（.env.example 除外）
```

- `.env` 被 `.gitignore` 忽略；
- 内含真实 Supabase URL、publishable key、两套测试账号邮箱/密码；
- **不要把 `.env` 临时改名为其他名字再提交**。

### 5.2 构建产物、依赖、缓存

```text
node_modules/
dist/
dist-ssr/
.vite/
*.tsbuildinfo
coverage/
__pycache__/
*.pyc
```

- `dist/` 已生成但被忽略，不应提交；
- `node_modules/` 不提交；
- `tests/e2e/__pycache__/` 已存在但被忽略；
- `*.tsbuildinfo` 不提交。

### 5.3 日志、截图、测试产物、临时文件

```text
*.log
npm-debug.log*
*.har
*.webm
*.zip
*.png / *.jpg / *.jpeg（确认为截图时）
test-results/
playwright-report/
*.tmp
*.bak
*.sqlite
*.sqlite3
*.db
*.dump
.supabase/
supabase/.temp/
```

本轮扫描未发现这些文件进入未跟踪列表；仍应在提交前再次确认。

### 5.4 本地编辑器/系统文件

```text
.claude/settings.local.json
.idea/
.vscode/*（.vscode/extensions.json 例外）
.DS_Store
Thumbs.db
```

### 5.5 按你的要求保留本地，不提交

```text
supabase/p2_sidecar_draft.sql
```

- P2 已暂停，SQL 草案不进入首次 GitHub 发布；
- 保留在本地工作区，不删除；
- 不要 `git add`、不要 `git add -f`；
- 该文件不在 `supabase/migrations/`，不执行。

---

## 6. 敏感信息检查

### 6.1 `.env` 与 `.env.example`

- `.env` 存在，已被 `.gitignore` 忽略；
- `.env.example` 当前为**空值占位符**：

```env
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

- 未修改 `.env.example`；当前内容符合“留空即本地模式”；
- 变量名从 `VITE_SUPABASE_ANON_KEY` 改为 `VITE_SUPABASE_PUBLISHABLE_KEY`，代码同时兼容两者；
- README 仍使用 `VITE_SUPABASE_ANON_KEY` 说明，存在文档命名不一致，但不影响运行。

### 6.2 候选文件扫描结果

- 用 `.env` 中的实际 URL/key/测试邮箱/密码对候选提交文件做精确扫描：**无命中**；
- `service_role`/`sb_secret`/`SUPABASE_SECRET` 只出现在文档说明或 Supabase SDK 字符串中，没有实际服务端 key；
- `PLANFLOW_TEST_*` 只作为变量名出现在测试脚本，没有值；
- `dist` 中嵌入了 Supabase URL + publishable key（Vite 公开配置，预期），未嵌入测试账号密码。

### 6.3 `.env.example` 风险

`.env.example` 已由你手动恢复为空值，当前不是密钥泄漏。提交时保留该空值即可。

---

## 7. 构建产物与忽略验证

| 检查 | 结果 |
|---|---|
| `dist/` 是否被跟踪 | 否；`git check-ignore` 命中 `.gitignore:5:dist` |
| `node_modules/` 是否被跟踪 | 否 |
| `__pycache__/` 是否被跟踪 | 否 |
| `*.tsbuildinfo` | 忽略 |
| 日志/截图/视频/HAR | 未发现 |
| `tests/e2e/__pycache__` | 存在但忽略 |
| `package-lock.json` | 已跟踪，保留 |
| `public/_redirects` | 未跟踪，**必须加入白名单** |

---

## 8. 删除/覆盖风险

- 已跟踪文件 diff 全部是 `M`，没有 `D`/`R`；没有删除用户原有文件；
- 新文件均为新增（`src/components/`、`src/lib/`、`_redirects`、docs、tests）；
- `.env.example` 被修改为新的变量名/空值；这是你手动实现的，保留；
- `README.md`、`src/App.tsx`、`styles.css` 等有大量修改，但属于当前工作版本；
- 没有发现提交会覆盖本地未跟踪用户文件的冲突；
- 提交后若远端是空仓库，首次 push 不会覆盖远端已有提交；若远端实际有其他提交，必须先确认再 push（当前 `ls-remote` 无 heads）。

---

## 9. 干净 clone / npm install 评估

### 9.1 已验证

- 当前工作区 `npm run build` 通过；
- 已在临时目录用白名单运行时文件模拟干净 clone：`npm ci --ignore-scripts` + `npm run build` 通过（临时目录已删除，未修改仓库）；
- 所有 `src` 相对 import 的目标都在白名单内；
- `package.json`、`package-lock.json`、Vite/TS 配置、`index.html`、`public` 均在白名单；
- 59 单元 + 104 本地 E2E 通过。

### 9.2 尚未覆盖的生产路径

已实际模拟干净 clone，但临时副本**没有复制 `.env`**。因此构建的是“无 Supabase 配置”的本地模式：Vite 将 `createClient` 相关代码 tree-shake，产物约 492 KB；当前工作区带 `.env` 的生产构建约 741 KB。两者都通过，但 Cloudflare 配置环境变量后会走 741 KB 的路径，需要在部署后确认 Supabase 客户端确实加载。

### 9.3 lockfile 规范结果

`package-lock.json` 已从 `registry.npmmirror.com` 规范到官方 registry：

```text
https://registry.npmjs.org/
```

- 131 条 `resolved` 地址全部替换；
- `lockfileVersion` 仍为 3；
- 132 个 package 条目不变；
- 所有 `version`、`integrity`、`dependencies` 结构不变；
- 仅 `resolved` host 变化，无依赖升级。

验证：

```text
npm ci --ignore-scripts --registry=https://registry.npmjs.org/
  → 81 packages，10s，0 vulnerabilities
npm run build
  → 通过（1660 modules，JSON 492.72 KB / gzip 141.88 KB）
```

临时目录已删除，未修改仓库。Cloudflare 首次构建仍应查看日志确认官方 registry 可访问。

---

## 10. 提交条件结论

### 具备的条件

- 构建和本地回归通过；
- 未发现真实密钥/测试账号密码进入候选文件；
- 构建产物、依赖、缓存已排除；
- 关键源码和 `_redirects` 在白名单；
- 远端当前无分支，首次 push 是初始发布，不会覆盖已有远端历史；push dry-run 认证通过。

### 仍需确认

1. P2 三份文档提交、P2 SQL 草案本地保留（已按你的要求确定）；
2. Cloudflare 实际环境变量构建仍需部署时确认；
3. `.env.example` 空值占位符保留（当前为你手动修改）；
4. 你确认白名单后，是否授权执行 `git add` / commit / push（认证已通过，仍需授权）。

### 明确结论

**文件层面具备首次提交条件：白名单运行时文件已在官方 registry 下通过干净 `npm ci` 和 `npm run build`；没有发现密钥泄漏。GitHub push dry-run 认证通过，等待你授权执行实际 commit/push。**

---

## 11. 建议的提交方式（等你授权后）

```text
# 仅示意，本轮不执行
git add <白名单文件...>
git status --short
git diff --cached --stat
git commit -m "feat: prepare PlanFlow for first Cloudflare Pages deployment"
git push -u origin main
```

不要使用 `git add .`，因为 `.env` 虽然被忽略，但白名单式提交更容易审计；也不要使用 `git add -f` 添加任何 `.env`/密钥文件。
