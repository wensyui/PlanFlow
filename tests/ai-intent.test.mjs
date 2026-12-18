import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = mkdtempSync(path.join(root, 'node_modules', '.tmp', 'planflow-ai-intent-'))

try {
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    tsc,
    path.join(root, 'src', 'lib', 'ai', 'intent.ts'),
    '--outDir', outDir,
    '--rootDir', root,
    '--module', 'commonjs',
    '--moduleResolution', 'node',
    '--target', 'es2022',
    '--skipLibCheck',
  ], { cwd: root, stdio: 'inherit' })

  const require = createRequire(import.meta.url)
  const { classifyAiIntent } = require(path.join(outDir, 'src', 'lib', 'ai', 'intent.js'))

  const cases = [
    ['再安排一次冲突时段', 'operation'],
    ['算了，要给这个六级备考打卡增加一个每日提醒，每天8点提醒打卡', 'operation'],
    ['如何设置打卡提醒', 'chat'],
    ['今天有什么任务', 'query'],
    ['今天有哪些任务', 'query'],
    ['明天有哪些任务', 'query'],
    ['帮我看看项目进度', 'query'],
    ['我有哪些打卡', 'query'],
    ['创建一个常驻打卡，名为洗澡，没有开始和截止日期', 'operation'],
    ['帮我创建一个任务', 'operation'],
    ['可以帮我创建一个任务吗', 'operation'],
    ['把新增手机电脑的截止日期改为12/15', 'operation'],
    ['把求职项目里的简历任务删除', 'operation'],
    ['帮我安排明天上午的任务', 'operation'],
    ['安排明天 9:00-12:00 的任务', 'operation'],
    ['把任务 A 安排到明天上午 9 点到 10 点', 'operation'],
    ['将未完成任务安排在明天下午', 'operation'],
    ['帮我把这些任务排进明天的空闲时间', 'operation'],
    ['请只使用任务「完善手机端说明」，把它安排到 2026-12-12 09:00–10:00', 'operation'],
    ['今天有什么安排', 'query'],
    ['明天的安排', 'query'],
    ['帮我看看今天的任务安排', 'query'],
    ['修改任务截止日期', 'operation'],
    ['删除常驻打卡洗澡', 'operation'],
    ['帮我制定一个考研复习计划', 'operation'],
    ['帮我把毕业论文拆解成阶段和任务', 'operation'],
    ['规划一个三个月的备考方案', 'operation'],
    ['创建一个学习计划项目', 'operation'],
    ['按照这个来生成新项目：求职项目', 'operation'],
    ['帮我建立一个求职计划', 'operation'],
    ['我准备开始求职，把这些事情整理成一个项目', 'operation'],
    ['将以下阶段和任务组织成项目', 'operation'],
    ['如何创建一个项目', 'chat'],
    ['如何制定学习计划', 'chat'],
    ['如何创建一个任务', 'chat'],
    ['怎么把任务删除', 'chat'],
    ['你好', 'chat'],
    ['介绍一下这个项目', 'chat'],
  ]
  for (const [question, expected] of cases) {
    assert.equal(classifyAiIntent(question), expected, question)
  }
  console.log(`PASS ${cases.length} intent routing cases`)
  console.log('ALL AI INTENT TESTS PASSED')
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
