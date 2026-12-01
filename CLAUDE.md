# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目现状

PlanFlow v1 已是一个可本地运行、可部署的 MVP，实现了项目/阶段/任务管理、任务工作台、日历、统计、JSON 备份、响应式布局，以及可选的 Supabase 云端同步。

- 根目录 `需求文档.md` 是最初需求来源，但**实现已偏离其技术栈与数据结构**，两者冲突时以现有代码为准（差异见文末）。
- 当前目录**不是 git 仓库**，部署链路规划为 GitHub → Cloudflare Pages。

## 常用命令

```bash
npm install          # 安装依赖
npm run dev          # 本地开发，默认 http://localhost:5173
npm run build        # 生产构建（先 tsc -b，类型错误会中断构建）
npm run preview      # 预览 dist
```

没有配置 lint、测试或格式化脚本，不要臆造 `npm test` / `npm run lint`。`tsconfig.app.json` 开启了 `strict` 和 `verbatimModuleSyntax`，类型导入必须写成 `import type`。

## 实际技术栈

- React 18 + TypeScript 5.6 + Vite 6
- `lucide-react` 图标、`@supabase/supabase-js` 云端同步
- 样式是**单个全局 `src/styles.css`**（手写 CSS 变量与类名），**没有** Tailwind / shadcn/ui
- **没有** Recharts / FullCalendar / react-router / IndexedDB —— 图表用原生 DOM，页面切换用 `useState` 枚举
- PWA：`public/manifest.webmanifest` + `public/sw.js`，Service Worker 仅在 PROD 注册

不要按需求文档擅自引入上述未安装的库，除非用户明确要求。

## 代码结构

这是一个**单文件前端**：

- `src/App.tsx` —— 全部页面与组件都在这里：`App` 及 `NavButton`、`Metric`、`Progress`、`ProjectCard`、`TaskLine`、`StageBlock`、`Modal`/`ProjectModal`/`TaskModal`、`TaskDrawer`、`CalendarPage`、`StatsPage`。没有路由，靠 `page: 'home' | 'projects' | 'calendar' | 'stats'` 切换。
- `src/types.ts` —— 领域类型 `Project / Stage / Task / Subtask`、`Status`、`Priority`。
- `src/data.ts` —— 内置示例数据 `demoProjects` 与深拷贝函数 `cloneDemo()`。
- `src/main.tsx` —— 注册 SW 并挂载；`src/sw-register.ts` —— 仅 `import.meta.env.PROD` 时注册。
- `supabase/schema.sql` —— 建表、RLS、Realtime 配置。
- 持久化与同步逻辑内联在 `App.tsx` 中，**没有独立的数据层或 store**。

`App.tsx` 的 JSX 写法很紧凑（长行、内联处理函数），编辑时沿用现有风格，不要大规模重构格式。

## 数据模型与关键规则

层级是**内嵌（嵌套 JSON）**，不是需求文档里的扁平关系表：

```
Project { stages: Stage[] }
Stage   { tasks: Task[] }
Task    { subtasks: Subtask[], steps: string[], cautions: string[], notes, resources }
```

- 字段名用 `title`（不是 `name`），项目颜色是 `color`，示例数据用 `isDemo` 标记。
- 枚举（实际值）：
  - `Status`：`todo` / `doing` / `done` / `paused`
  - `Priority`：`high` / `medium` / `low`
  - `Project.status`：`active` / `paused` / `done`
- **进度按任务数量计算**：`projectProgress = 已完成任务数 / 总任务数`；阶段同理，不看阶段比例。
- 级联规则（都在 `App.tsx` 中实现）：
  - 勾选全部子任务 → 任务自动置为 `done`；取消任一子任务时，若任务原本是 `done` 则降为 `doing`。
  - 任务标记为 `done` → 勾选其全部子任务；重新打开不会自动取消子任务。

## 写入与持久化（改动数据前必读）

所有写操作都必须走单一入口 `updateProjects(updater)`，它负责更新 React state 并持久化。不要绕过它直接 `setProjects` 写数据，否则不会保存。

两种模式由环境变量决定（`App.tsx` 顶部）：

- **本地模式**（未配置 Supabase）：状态存 `localStorage`，key 为 `planflow-v1-projects`；首次启动用 `cloneDemo()`。
- **云端模式**（配置了 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`）：登录后读写 Supabase 表 `user_projects`；**整个项目数组作为一份 JSONB 文档** upsert（`user_id` 为主键），并用 Realtime 订阅 `UPDATE`，收到推送时直接 `setProjects(incoming)`。云端是整份覆盖，不适合多人并发编辑同一账号。
- 配置了 Supabase 但未登录时，仍回退到 localStorage。
- 登录后 `loadCloud` 若发现无记录，会写入示例数据。

## Supabase 与安全

- `supabase/schema.sql` 创建 `user_projects`，开启 RLS，策略基于 `auth.uid() = user_id`，并加入 `supabase_realtime` publication。
- 前端只允许使用 anon/public key；**绝不能**把 `service_role` / secret key 写进 `.env`、代码或仓库。`.env.example` 里两个变量留空即本地模式。
- 修改云端同步逻辑后，需重新在 Supabase SQL Editor 执行相关 schema 变更。

## 样式与响应式

- 全部样式在 `src/styles.css`，采用 CSS 变量（`--accent`、`--line`、`--panel` 等）和语义类名（`.panel`、`.project-card`、`.stage-card`、`.task-drawer` 等）。新增 UI 优先复用现有类名。
- 实际断点：`max-width: 1100px`、`max-width: 767px`、`768px–1023px`。
- 桌面侧边栏 248px，可收起为 78px；手机端侧边栏变为抽屉 + 遮罩，弹窗变底部弹层，任务抽屉变全屏。

## 示例数据

`src/data.ts` 内置两个示例项目：`demo-thesis`（毕业设计，6 阶段 22 任务）和 `demo-learning`。二者都带 `isDemo: true`。项目可「复制为自己的项目」（会重新生成所有 id 并去掉 `isDemo`），也可「恢复示例数据」（`cloneDemo()` 覆盖当前数据）。`App` 初始 `activeProjectId` 为 `demo-thesis`，默认展开 `st2`、`st3`。

## 已知偏差与注意点

- 需求文档第八章规划了 Tailwind、shadcn/ui、Recharts、FullCalendar、IndexedDB 与规范化表结构，**均未落地**；不要把这些当成既有约定。
- 首页问候语的日期是硬编码的 `TUESDAY · DECEMBER 1, 2026`（`App.tsx` 的 `page === 'home'` 分支），需要时改为动态日期。
- 无自动化测试；验证改动靠 `npm run build` 通过 + 手动走查主要页面。

## 部署

Cloudflare Pages：Framework preset 选 Vite，Build command `npm run build`，输出目录 `dist`，环境变量填 `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`。不配置环境变量也可部署，但数据只存在当前浏览器。
