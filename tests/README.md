# PlanFlow 测试

本目录包含第一阶段修复的回归测试，不引入 npm 依赖。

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

测试使用本地 Mock，不连接真实 Supabase，也不会读写真实用户数据。
