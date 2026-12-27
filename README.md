<p align="center">
  <img src="public/icon.svg" alt="PlanFlow" width="88" height="88">
</p>

<h1 align="center">PlanFlow</h1>

<p align="center">
  个人项目规划与时间管理工具，支持多项目周排程、可选的多 Agent 复核和跨设备同步。
</p>

PlanFlow 帮你把多个项目的待办排进同一周。你可以先决定各项目的时间占比，再查看每天的安排、哪些任务可能延期，以及哪些任务还没排完。确认后，时间块才会写入日历。

核心项目管理可以在本地使用。接入 Supabase 后可登录并跨设备同步。AI 助手、Web Push 和 PWA 的配置见[快速开始](#快速开始)与[部署](#部署)。

## AG-3.4 · 多项目周排程与 Agent 协作

### 试排一周

在已启用 AI 助手和写操作的部署环境中登录，打开 **AI 助手**，发送「帮我重新安排未来七天计划」。

1. **分配时间**。例如将求职、应用开发、毕业设计设为 50%、30%、20%。锁定毕业设计后，把求职调到 60%，应用开发会自动变为 20%。桌面端可拖动分界线，手机端可用滑块或直接输入百分比。
2. **设置边界**。选择可用时段、每日预留、单任务每日上限和需要占用时间的打卡。可在「分析选项 → 规划记忆」保存常用占比，偏好按账号保存在当前浏览器。
3. **检查预览**。按天查看任务、所属项目和阶段，展开「目标与实际占比」对照本次排入的工时。对比不含打卡，也不代表已经投入的实际工时。若某项目可排工时不足，其他选中项目可以补位。
4. **确认排期**。预览阶段可以取消。确认时重新校验任务状态、时间冲突、数据指纹和候选有效期。保存请求超时时，本地只读预览不能直接执行。

同一项目默认按阶段和任务顺序推进。前序任务的剩余估时分配完毕后，后续任务才能排在它之后，真实完成状态保持不变。明确开启「允许并行」的任务可以提前安排。

### Supervisor 如何组织复核

周计划默认由本地算法生成，不消耗模型 Token。候选仍会保存到云端对话。勾选 **请 AI 复核重点任务** 后，Supervisor 最多发起 3 次串行模型调用。三个角色使用独立的系统提示词，按步骤传递结构化结果。

```mermaid
flowchart TD
    A[周计划设置与已有日程] --> B[本地排程与冲突检查]
    B --> C{开启复核且有合适任务?}
    C -->|否| G[保留本地方案]
    C -->|是| D[风险分析 · 选出重点任务]
    D --> E[项目规划 · 提出分段时长]
    E --> F{审核 Agent 同意且本地校验通过?}
    F -->|否| G
    F -->|是| H[在原有时段内拆分任务]
    G --> I[统一预览]
    H --> I
    I -->|用户确认并通过复检| J[写入日历]
```

| 角色 | 接收的数据 | 输出 |
| --- | --- | --- |
| 风险分析 | 最多 8 项符合条件的任务编号、期限、优先级和剩余工时 | 选出 1 项重点任务 |
| 项目规划 | 重点任务摘要及已分配的各段时长 | 以 15 分钟为单位的拆分建议 |
| 方案审核 | 重点任务、建议分段和原有时段摘要 | 同意或否决，并给出理由 |

复核只处理已排足工时且未排到期限之后的普通任务。专业调用使用编号代替任务名称，不附带完整项目或聊天历史。Supervisor 会复用缓存结果，检查调用预算，并在超时、输出无效或审核失败时保留本地排程。项目占比、顺序、休息和时间冲突由本地代码处理。

**主动提醒与执行复盘**。首页最多显示一条符合条件的未排期风险。周计划设置中的「执行复盘」比较最近 7 天和前 7 天的完成量，并列出近期排期已过但未完成的任务。至少 3 项任务有估时和实际工时且超过半数超时时，可选择将每日预留提高到 25%。

**代码入口** · [Supervisor 与仲裁](src/lib/ai/agent/supervisor.ts) · [时间分配](src/lib/ai/agent/week.ts) · [专业角色提示词](functions/_lib/ai/chatService.ts) · [排程校验](src/lib/schedulePlan.ts) · [执行复盘](src/lib/ai/agent/weekReview.ts)

## 核心功能

### 任务与项目管理

- 项目、阶段、任务和多级子任务管理。
- 任务状态、优先级、截止日期、标签、执行步骤、注意事项、完成标准和执行记录。
- 任务详情工作台、项目看板、筛选、排序、归档和 JSON 导入/导出。
- 项目模板和示例项目，可复制为自己的项目。

### 阶段与进度

- 按阶段组织任务，支持阶段排序、完成标记和阶段进度。
- 项目和阶段进度按任务完成数量计算，口径统一。
- 项目总览、近期到期任务、当前逾期和累计逾期历史。

### 日历、今日计划与时间轴

- 日历月/周/日视图和四象限视图。
- 每日计划：把任务安排到时间轴，支持鼠标和触摸拖动、15 分钟吸附、冲突检测和跨天时间块。
- 同一任务可拥有多个独立时间段；每个时间段可单独拖动、缩放、改时间、删除或拖出时间轴，不影响其他时间段。
- 已排期任务可再次拖入时间轴追加时间段；手机端待安排栏可收起/展开，日期选择保持紧凑。
- 任务可关联常驻打卡，任务详情和每日计划提供当天打卡入口。
- 项目时间轴/甘特图，支持缩放和点击任务查看详情。
- 今日页面汇总当天任务、计划和需要关注的事项。

### 跨设备数据同步

- 未配置 Supabase 时使用浏览器 `localStorage`，无需账号即可本地运行。
- 配置 Supabase 后，项目数据以用户为单位保存到云端，并通过 Realtime 接收其他设备的更新。
- 使用版本号 CAS、本地草稿、冲突合并、keep-both 副本和 tombstone 防复活降低多标签页/多设备写入冲突。
- 支持离线修改和恢复网络后的草稿恢复；云端同步以整份项目文档为单位。

### AI Chat、会话历史与上下文记忆

- 登录后可使用 AI 助手进行自然语言问答、任务查询和计划讨论。
- 会话按账号保存，后续提问会携带必要的会话上下文。
- 回答支持流式输出、Markdown 渲染和代码块展示。
- 查询使用客户端构建的本地数据快照；数据块在服务端按不可信内容处理，并带有边界标记。
- 助手会区分已回答、未回答和已取消的请求，优先回答当前仍然相关的问题。
- 当前消息决定本轮意图：明确的创建、修改、删除或安排请求进入操作候选；普通查询保持只读；询问“如何创建”解释为只读回答。
- 自然语言表达不必依赖固定关键词；规则识别负责高置信度路由，含糊或含业务对象的表达由同一次 AI 请求进行语义判断，不额外增加模型调用。
- 历史只读回答不会覆盖当前创建请求；历史待确认候选也不会让普通查询自动变成写操作。

### AI Write：自然语言操作与确认

- 支持任务创建/修改/删除、项目创建/修改、常驻打卡创建/修改/删除的自然语言候选操作。
- 支持智能任务拆解：从目标生成“项目 → 阶段 → 任务 → 多级子任务”的完整计划树候选，可在预览中编辑标题、日期、优先级、耗时和层级。
- 支持每日计划排期候选：在明确时间窗口内为一个或多个任务生成不重叠的时间块。
- 候选操作不会自动执行，必须在界面上预览并确认。
- 确认前会检查权限、目标资源、数据指纹和有效期；删除类操作需要二次确认。
- 最终写入复用现有业务函数和同步状态机，不由 AI 直接访问数据库。
- AI 服务端只负责鉴权、限流、协议校验和模型调用，不直接写业务数据。

### Web Push 提醒

- 支持浏览器订阅、订阅状态检查和退订。
- 设置页提供“发送测试通知”，只向当前浏览器订阅发送测试消息。
- Cloudflare Pages Functions 负责订阅管理和推送发送，独立 Cron Worker 可定时调用派发接口。
- 站内提醒仍然可用，Web Push 作为可选的系统通知补充。

### 手机端与网页端适配

- 桌面、平板和手机响应式布局。
- 手机端使用底部导航，二级页面提供返回层级和未保存表单确认。
- 日历改期、每日计划拖拽、项目看板和任务抽屉针对触摸操作做了适配。
- PWA：提供 manifest、应用图标、Service Worker 预缓存和更新提示；Service Worker 仅在生产构建注册。

## 项目截图

### 项目总览

![PlanFlow 项目总览](docs/screenshots/home.png)

### 每日计划

![PlanFlow 每日计划](docs/screenshots/schedule.png)

### 移动端

<p align="center">
  <img src="docs/screenshots/mobile.png" alt="PlanFlow 移动端首页" width="360">
</p>

### AI 任务拆解

![PlanFlow AI 任务拆解预览](docs/screenshots/ai-task-breakdown.png)

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 前端 | React 18、TypeScript 5.6、Vite 6 |
| UI | 手写全局 CSS、CSS 变量、`lucide-react` 图标 |
| Markdown | `react-markdown`、`remark-gfm`、`rehype-sanitize` |
| 云端 | Supabase Auth、Postgres、Row Level Security、Realtime |
| 服务端 API | Cloudflare Pages Functions |
| 定时任务 | Cloudflare Workers Cron Trigger |
| AI | OpenAI Compatible 协议适配器，可接入 DeepSeek 等服务 |
| 推送 | Web Push、Service Worker、VAPID、Web Crypto |
| 本地存储 | `localStorage`、云端草稿与 ACK 快照 |
| 路由 | 基于 URL hash 的应用内页面状态，无路由库 |
| PWA | manifest、Service Worker、离线预缓存、安装图标 |

数据层采用内嵌 JSON 结构：

```text
Project { stages: Stage[] }
Stage   { tasks: Task[] }
Task    { subtasks: Subtask[], steps, cautions, notes, resources }
Subtask { children?: Subtask[] }
```

## 架构概览

```text
浏览器 / PWA
  ├─ React SPA
  ├─ localStorage（本地模式、离线草稿）
  ├─ Supabase Auth / Postgres / Realtime（云端模式）
  └─ /api/* Cloudflare Pages Functions
       ├─ AI Provider（OpenAI Compatible / DeepSeek 等）
       └─ Web Push 订阅、状态、测试和 Cron 派发
```

生产环境由 Cloudflare Pages 托管静态资源和 Pages Functions。Web Push 的定时派发由独立 Worker 触发；Supabase 负责账号、数据、RLS 和 Realtime。

## 快速开始

### 环境要求

- Node.js 20 或更高版本
- npm
- 本地模式无需数据库或云服务账号

### 本地运行

```bash
git clone https://github.com/wensyui/PlanFlow.git
cd PlanFlow
npm install
cp .env.example .env
npm run dev
```

开发地址通常为：

```text
http://localhost:5173
```

`.env` 中不填写 Supabase 变量时，应用使用本地模式，数据只保存在当前浏览器。首次启动会加载示例项目；切换浏览器或清理站点数据前，请先导出 JSON 备份。

`npm run dev` 会通过 Vite 开发插件把同源 `/api/*` 请求交给 `functions/` 中的 Pages Functions，因此 AI、Push 等接口可以在本地联调；对应的服务端变量需要写入 `.env`。

### 构建与预览

```bash
npm run build
npm run preview
```

`npm run build` 会先执行 `tsc -b`，类型错误会中断构建。构建产物输出到 `dist/`。

### 常用检查

项目没有配置 `npm test` 或 lint 脚本，常用检查命令如下：

```bash
node tests/unit.test.mjs
node tests/ai-agent.test.mjs
node tests/ai-actions.test.mjs
npx tsc -p tsconfig.functions.json
node tests/server/push.test.mjs
```

周计划的[浏览器 Mock 回归](tests/e2e/ag34_week.py)覆盖桌面拖动、移动端占比调整、保存失败重试和七天预览。浏览器回归和真实 Supabase 测试是独立脚本，运行条件和账号边界见 [`tests/README.md`](tests/README.md)。真实 Supabase 测试默认不运行，需要单独授权并准备备份。

## 环境变量

前端变量必须以 `VITE_` 开头，会被打包进浏览器资源，只能存放公开配置。服务端变量不带 `VITE_` 前缀，本地开发写入 `.env`，生产环境配置为 Cloudflare Pages/Worker Secret。

### 前端公开变量

| 变量 | 用途 |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase 项目 URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable/anon 公钥；旧项目也可使用 `VITE_SUPABASE_ANON_KEY`，不要混填不同值 |
| `VITE_VAPID_PUBLIC_KEY` | Web Push 的公开 VAPID 公钥 |
| `VITE_AI_LAB_ENABLED` | 是否在构建中开放 AI 助手入口 |
| `VITE_AI_WRITE_LAB_ENABLED` | 是否在构建中开放 AI 写操作入口 |

### 服务端变量

| 变量 | 用途 |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Pages Functions 访问 Supabase 服务端数据，仅限服务端 Secret |
| `AI_CONFIG_KEYRING` | AI API Key 的服务端加密密钥环 |
| `AI_CONFIG_ACTIVE_KEY_VERSION` | 新加密使用的密钥版本 |
| `AI_USAGE_RECEIPT_SECRET` | AI 用量凭证签名 |
| `AI_CHAT_ENABLED` | 服务端 AI Chat 功能门禁 |
| `AI_WRITE_ENABLED` | 服务端 AI Write 功能门禁 |
| `AI_CHAT_ALLOWED_BRANCHES` | Preview 环境的 Chat 分支白名单，逗号分隔 |
| `AI_WRITE_ALLOWED_BRANCHES` | Preview 环境的 Write 分支白名单，逗号分隔 |
| `VAPID_PRIVATE_KEY_JWK` | Web Push 私钥 JWK，仅限服务端 Secret |
| `VAPID_SUBJECT` | Web Push VAPID subject |
| `PUSH_CRON_SECRET` | Pages 派发接口和 Cron Worker 共享的 Secret |
| `PUSH_REMINDER_HOUR` | 可选的推送提醒小时配置 |
| `AI_ALLOWED_PORTS` | 可选，AI Provider 允许的出站端口，默认 443 |
| `AI_REQUEST_TIMEOUT_MS` | 可选，AI 请求超时，服务端会限制范围 |

完整占位说明见 [`.env.example`](.env.example)。不要提交 `.env`、真实 Secret、API Key、数据库凭据或用户数据。

## 第三方依赖配置

### Supabase

1. 创建 Supabase 项目。
2. 在 SQL Editor 中执行 [`supabase/schema.sql`](supabase/schema.sql)，创建 `user_projects`、RLS、保存 RPC 和 Realtime publication。
3. 已有数据库只执行尚未应用的 [`supabase/migrations/`](supabase/migrations/) 文件；已经执行过的 migration 不要重复执行。回滚脚本位于 `supabase/rollbacks/`。
4. 在 Authentication 中关闭公开注册，由管理员预先创建账号；当前不提供账号自助注册和密码重置。
5. 配置 Site URL 和 Redirect URLs，加入本地开发地址与生产 Pages 地址。
6. 不要关闭 RLS。前端只能使用 publishable/anon 公钥，`service_role` 仅限服务端 Secret。

云端数据以用户为单位保存为一份 JSONB 文档，适合个人单用户场景。多标签页和多设备写入依靠版本 CAS、草稿、合并和 tombstone 处理，不等同于多人实时协作。

### Cloudflare Pages

1. 将仓库连接到 Cloudflare Pages。
2. 使用 Vite 预设，构建命令 `npm run build`，输出目录 `dist`，Node.js 20 或更高版本。
3. 配置前端公开变量和服务端 Secret。敏感值使用 Pages Secrets，不要写进仓库或 `VITE_` 变量。
4. `public/_redirects` 已配置 SPA 回退，直接刷新应用内路径时返回 `index.html`。
5. Pages Functions 从 `functions/` 自动构建；数据库 migration 不会随 Pages 部署自动执行，需要维护者在 Supabase 中手动完成。

### Cloudflare Workers / Cron

Web Push 的定时派发入口是 [`workers/push-cron.ts`](workers/push-cron.ts)。它只携带 `PUSH_CRON_SECRET` 调用 Pages 的 `/api/push/dispatch`，不直接访问数据库。

配置时需要在 Cloudflare 中：

- 部署独立 Worker 并配置 Cron Trigger。
- 设置 `PUSH_DISPATCH_URL` 指向生产环境的派发接口。
- 将 `PUSH_CRON_SECRET` 配置为加密 Secret，并与 Pages 环境保持一致。

仓库不保存 Cron Secret。Cron 定时推送的真实送达情况需要按部署环境单独验证。

### DeepSeek / OpenAI Compatible AI

PlanFlow 的 AI 层使用 OpenAI Compatible 协议，不绑定单一模型供应商。可以接入 DeepSeek 或其他兼容服务：

1. 登录后进入「AI 管理」，新建服务配置。
2. 填写服务商提供的 OpenAI 兼容 Base URL、模型 ID 和 API Key。
3. DeepSeek 常用模型示例包括 `deepseek-chat` 和 `deepseek-reasoner`，实际可用性以服务商文档和账号权限为准。
4. API Key 在服务端加密保存，浏览器只提交配置操作，不接收明文 Key。
5. 生产环境需要同时打开前端入口和服务端门禁；Preview 分支还需要匹配对应白名单。

AI 请求会经过 Pages Functions，服务端负责鉴权、限流、上下文大小限制和结构化协议校验。模型不会直接访问数据库，写操作必须经过候选预览、用户确认和客户端业务校验。

## 部署

### 1. 本地验证

```bash
npm install
npm run build
node tests/unit.test.mjs
npx tsc -p tsconfig.functions.json
```

确认构建成功后再推送。当前主包超过 500KB，Vite 可能给出包体积提示，这是已知的未拆包状态。

### 2. 配置云端

- 在 Supabase 执行所需 SQL，并配置 Auth URL、RLS 和管理员账号。
- 在 Cloudflare Pages 配置公开变量和 Secrets。
- 如需 Web Push 定时派发，再单独部署 Cron Worker 并配置 Secret。

### 3. 发布

如果 Cloudflare Pages 已连接 `main` 分支，推送到 `main` 会触发 Production 自动部署。也可以在 Cloudflare Dashboard 中手动重试或回滚历史部署。

部署后至少检查：

- 首页和任意应用内路径可以直接打开，不出现 404。
- 管理员预建账号可以登录，退出和账号切换正常。
- 项目、任务、日历、每日计划和复盘数据可以保存并刷新恢复。
- 两台设备登录同一账号后可以读取同一份数据，Realtime 更新可以被接收。
- PWA 在 HTTPS 下可以安装，首次在线加载后断网仍能打开。
- AI 状态接口、会话和候选操作按当前环境门禁工作。
- Web Push 订阅、状态检查和测试通知可用；Cron 派发需要单独验证。

完整清单见 [`docs/cloudflare-deployment.md`](docs/cloudflare-deployment.md)。

## 项目状态

PlanFlow 已具备可本地运行和可部署的完整主流程，但仍处于持续验证和迭代阶段。

| 模块 | 状态 |
| --- | --- |
| 项目、阶段、任务、子任务 | 已实现，覆盖主要 CRUD、级联状态和任务工作台 |
| 日历、每日计划、甘特图 | 已实现；移动端支持触摸拖动和改期 |
| 复盘、统计、打卡、计时、番茄钟 | 已实现；统计包含当前汇总、周期趋势和周期对比 |
| 本地模式与 JSON 备份 | 已实现 |
| Supabase 登录、RLS、云同步 | 已实现 CAS、草稿、冲突合并和 Realtime 路径；真实设备复验仍需持续补充 |
| AI Chat / 会话历史 | 已实现，包含流式输出、Markdown、上下文、会话保存和当前消息优先的语义意图路由 |
| 周计划与多 Agent 复核 | 已实现本地排程、可选的三角色串行复核、失败回退和统一预览 |
| AI Write | 已实现任务、项目、常驻打卡、计划创建和每日计划排期候选；包含预览、确认、二次确认和业务函数复用；真实模型环境验证仍需补充 |
| Web Push | 订阅、状态、测试通知和 Cron 派发代码已实现；真实定时送达和跨平台覆盖仍需验证 |
| PWA / 响应式 | 已实现；完整 iOS/Android 真机矩阵和部分系统手势仍需验证 |

## 已知限制

- 多 Agent 协作目前采用固定的周计划复核流程，尚未支持跨场景动态分派或审核失败后自主重规划。首页风险提醒会跳过已有排程的任务，包括仅排了部分工时的任务。

- 产品定位为个人单用户，不支持多人协作、团队权限、评论或通知中心。
- 云端以整份项目文档保存，数据量很大时同步和冲突合并的粒度仍然有限。
- 不提供公开注册；账号由管理员在 Supabase Auth 中创建，密码重置和账号恢复暂由管理员处理。
- AI 的实际回答质量、结构化输出和流式用量依赖具体服务商与模型。仓库自动化测试主要使用 Mock Provider，真实 DeepSeek 账号下的行为仍需按部署环境验证。
- AI Write 当前覆盖任务、项目、常驻打卡、`plan.create` 计划树和 `schedule.plan` 排期候选；服务端不直接写数据库，最终执行发生在客户端确认之后。
- Web Push 受浏览器、操作系统和厂商 Push 服务影响；不同 Android 设备的可用性可能不同。Cron 定时推送尚未形成完整的真实环境验收记录。
- 移动端和 PWA 已完成主要交互适配，但完整物理 iPhone/Android、系统返回手势、软键盘、安全区和更新流程仍需要真机矩阵验证。
- 统计趋势由当前项目数据重建，不是事件日志级历史；删除任务、修改日期或清理计时记录会改变历史结果。
- 任务暂不支持跨阶段移动；看板拖动只允许同阶段排序。
- 主 JavaScript 包尚未拆分，生产构建可能提示超过 500KB。
- 中国大陆网络下 Cloudflare Pages、Supabase Auth/Realtime 的可用性和延迟需要按实际运营商网络单独验证。

## 后续方向

- 完成 PWA、双设备 Realtime、Web Push 和中国大陆网络的真实环境验收。
- 补充部分排程的风险识别和周计划执行偏差分析，探索按用户需求动态选择专业 Agent。
- 增强 AI 助手的意图路由、任务拆解质量、复盘建议和更细粒度的操作覆盖，同时保持候选确认和业务校验边界。
- 完善 AI 服务端目标校验、审计记录和异常恢复能力。
- 优化构建拆包、首屏加载和大数据量下的同步性能。
- 评估统计的历史审计能力，以及账号恢复的管理员工具。
- 在真实使用反馈稳定后，再评估是否需要引入更复杂的数据关系或协作能力。

## 数据与安全

- 前端只允许使用 Supabase publishable/anon 公钥；`service_role`、VAPID 私钥和 AI Key 只能存在于服务端 Secret。
- Supabase RLS 是用户数据隔离的关键，不应关闭。
- AI API Key 由服务端加密保存，浏览器不接触明文 Key。
- AI 上下文只发送回答所需的本地查询快照；不要把不可信的 AI Provider 配置为服务端点。
- 所有业务写入走现有校验、权限和同步流程；AI 不能直接操作数据库。
- `.env`、测试备份、截图中的账号信息和真实用户数据不要提交到仓库。
- 本地模式清理浏览器存储会导致数据丢失，请定期导出 JSON 备份。

## 目录结构

```text
src/                React 应用、页面组件和纯逻辑模块
functions/          Cloudflare Pages Functions（AI、Push、鉴权）
workers/            Cloudflare Cron Worker 入口
supabase/           数据库 schema、migration 和 rollback
public/             PWA manifest、Service Worker、图标和 SPA 回退
tests/              单元测试、服务端测试和浏览器回归脚本
docs/               部署、PWA、移动端和路线图文档
```

## 相关文档

- [Cloudflare 部署清单](docs/cloudflare-deployment.md)
- [Web Push 规划](docs/pwa-web-push-plan.md)
- [移动端 UI 审查](docs/mobile-ui-audit.md)
- [技术路线图](docs/technical-roadmap.md)
- [测试说明](tests/README.md)

## 说明

PlanFlow 是一个个人项目，功能、接口和数据结构仍可能调整。README 中的“已实现”表示代码路径和本地验证已经存在，不等同于所有真实设备、网络和服务商环境都已验收通过。
