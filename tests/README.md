# PlanFlow 测试

本目录包含本地回归测试，不引入 npm 依赖。

## 单元测试

```bash
node tests/unit.test.mjs
```

覆盖：

- `normalizeProjects` 对合法示例数据的 round-trip 与幂等性
- 扩展字段保留、危险键过滤
- 稀疏数据与旧版字符串字段兼容
- **B6**：`null` 日期计入修复报告且二次 normalize 不再变化
- 任务状态级联规则
- 本地日期函数

测试脚本使用项目内已安装的 `typescript` 将纯逻辑模块编译到系统临时目录，运行后清理。

## 浏览器回归测试

前置条件：

- Node.js 20+
- Python 3.10+
- `pip install playwright`
- 可用的 Chrome（脚本优先使用系统 Chrome；也可改为 `python -m playwright install chromium`）

运行全部本地回归：

```bash
python tests/e2e/phase1_fixes.py
python tests/e2e/phase2_sync.py
python tests/e2e/phase3_ux.py
python tests/e2e/phase4_ux.py
python tests/e2e/phase5_ux.py
python tests/e2e/phase6_ux.py
python tests/e2e/phase7_storage.py
python tests/e2e/phase8_p1.py
python tests/e2e/phase9_ui_polish.py
python tests/e2e/phase10_mobile.py
python tests/e2e/phase11_followup.py
python tests/e2e/phase12_round3.py
python tests/e2e/phase13_round4.py
python tests/e2e/phase14_desktop_restore.py
python tests/e2e/phase15_first_phase.py
python tests/e2e/phase16_pwa.py
python tests/e2e/ui_smoke.py
```

真实 Supabase 测试只使用 `.env` 中的专用测试账号：

```bash
python tests/e2e/real_supabase.py
```

脚本会：

1. 在随机端口启动 Mock Supabase、一个本地模式 Vite、一个云端模式 Vite；
2. 使用系统 Chrome 执行断言；
3. 结束时关闭所有进程。

覆盖：

| 编号 | 场景 |
|---|---|
| B1 | 云端数据需要 normalize 修复时显示“待同步”，手动上传后才显示“已同步” |
| B2 | 云端异常数据备份失败时阻止写入；备份恢复后可继续同步 |
| B3 | 保存请求在途时执行无内容变化的保存，状态不卡在“同步中” |
| B4 | 登出时存在未同步修改会提示；取消保留会话，确认先导出备份再退出 |
| B5 | 本地导入保存失败不应用数据；云端导入提示“正在同步”；云端错误时禁止导入 |
| R1 | 首次登录时本地有真实数据、云端也有数据：冲突选择；双方相同不冲突；云端无记录保留本地；示例数据正常登录；恢复会话不重复弹冲突 |
| 既有 | 加载竞态与冲突二次确认、账号切换、重试上限、连续保存合并、本地持久化、StrictMode 单次写入、损坏数据恢复、导入取消 |

Phase 3-6 覆盖响应式断点、删除确认、资源链接安全、每日计划、常驻打卡、四象限、
甘特图点击、模板视觉、390px 真机视口和移动端导航。

Phase 7 覆盖只读数据体检：JSON 字节数、项目/阶段/任务/执行清单/计时/专注/打卡/复盘
计数、最大项目与任务、localStorage 逐项估算与重复副本识别、navigator.storage
估算、256 KB/512 KB/900 KB 阈值、空数据、序列化失败、localStorage 被禁用、
390px 移动端布局、云端版本/更新时间/待同步状态，并验证查看统计不会修改原始数据。

Phase 8 覆盖独立「数据管理」页：归档恢复/永久删除、历史记录搜索/筛选/分页/批量选择、
已删除任务与跨月计时清理、工时按“月+项目+任务”幂等汇总、删除后全局工时不变、
打卡月度摘要、删除不强制下载、主动导出及失败停止/跳过、取消与本地写入失败不删除、
空副本识别与安全清理、主数据/草稿/ACK/应急/普通备份恢复、清理日志移除及旧日志迁移、
选择框对钩样式、顶部汇总卡片、390px 布局，以及云端草稿恢复入队、离线拒绝、同步失败重试、
CAS 冲突、刷新、重新登录和旧标签页草稿均不复活删除结果。

Phase 9 覆盖全站 select 的统一高度、圆角、箭头、字体、聚焦与禁用状态，
自定义菜单/搜索下拉的视觉，页面/弹窗/侧边栏/内部容器的滚动条，
以及 390px 下 select 高度、菜单边界、弹窗滚动和横向溢出。

Phase 10 覆盖移动端导航与历史：主页面底部导航、二级页隐藏导航并提供返回、
浏览器返回、刷新恢复、直达二级页的父级回退；320/360/375/390/430 视口无横向溢出、
打卡/统计/我的两列卡片、1280 桌面回归；每日计划时间轴与任务块对齐；
番茄钟自动循环、长休息、暂停/继续、提前结束、跳过、重置、刷新持久化与去重。

Phase 11 复核实际渲染：顶部搜索直接输入、我的页面无快捷入口、模板两列且隐藏长内容、
设置操作按钮与说明同行、数据管理仅一个返回、番茄钟设置折叠入口、四象限过滤已完成任务、
项目详情底部无“新建”、每日计划左右分栏与对齐、1280/1440 数据统计卡片 7+4 排布。

Phase 12 覆盖第三轮移动端重构：单行顶部搜索、我的单列模块、模板两列 + 三点菜单、打卡三点菜单、
项目详情低频操作菜单、数据/复盘筛选最多两列、统计与存储卡片四列、耗时格式化，以及
每日计划左右分栏和 390/320 触摸拖动（拖动、已安排任务移动、取消、冲突、刷新持久化）。

Phase 13 覆盖第四轮：全局自定义选择器（桌面浮层、移动弹窗、搜索、键盘/焦点/Esc/遮罩、原生
select 兼容、表单提交、320/390 边界与滚动），番茄钟数字输入在 320/360/375/390/430 的宽度、
44px 高度、居中与焦点态，每日计划按视口动态填满与 390/320 触摸上下边缘调整（15 分钟吸附、
实时时间、冲突/取消/越界不写入、刷新持久化），以及日历在 320/360/375/390/430 与桌面的恢复。

Phase 14 覆盖桌面隔离与第五轮微调：1280/1440 模板卡片恢复阶段结构说明、打卡卡片保持 1:1
正方形、复盘历史的搜索与筛选项单行排列；320/360/375/390/430 验证模板保持两列简洁卡片、
打卡保持两列正方形（桌面 46px / 手机 48px 数字，桌面标题 14px / 手机 13px）、复盘搜索独占一行且项目/月份/周三项同排居中、清除按钮居中，
并实际点击预览、记录详情和清除筛选。

Phase 15 覆盖第一阶段产品修复：模板递归重置与嵌套 ID、项目复制嵌套 ID、提醒覆盖无截止日期高优先级、今日/即将到期取消 5 条截断、桌面日历拖动与移动端日期改期、平板全局搜索、移动统计 2×2、番茄钟按秒计入/删除回减/跨标签幂等、备份提醒、复盘自动汇总与导出、本地多标签冲突。

Phase 16 覆盖生产预览 PWA：192/512 PNG 与 apple-touch-icon、manifest、首次在线后立即离线刷新、真实 Service Worker 更新提示与激活。

生成第三轮截图：

```bash
python tests/e2e/round3_screenshots.py
```

输出到 `docs/mobile-ui-shots/round3/`。

需要重新生成整改前后截图时：

```bash
python tests/e2e/layout_audit.py before
python tests/e2e/layout_audit.py after
```

截图与指标输出到 `docs/mobile-ui-shots/`。

除需要单独授权的 `real_supabase.py` 外，测试使用本地 Mock，不连接真实 Supabase，也不会读写真实用户数据。
