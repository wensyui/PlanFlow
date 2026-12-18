import { dateToDayNumber, isDateString } from '../../../date'
import { formatHours } from '../../actualHours'
import { readProjects, clipText } from '../commands/selectors'
import type { AiCommandContext } from '../commands'

export function wantsRiskRanking(question: string) {
  return /项目/.test(question) && /哪个|哪些|哪一个|最|排名|排序/.test(question) && /危险|风险|延期|来不及/.test(question)
}

export function riskRows(context: AiCommandContext) {
  if (!context.permissions.has('plan:read')) return []
  return readProjects(context, false).filter(p => p.status === 'active' || p.status === 'todo').flatMap(p => {
    const tasks = p.stages.flatMap(s => s.tasks).filter(t => t.status !== 'done')
    if (!tasks.length) return []
    const deadlines = tasks.map(t => t.dueDate).filter(isDateString).sort()
    return [{
      title: clipText(p.title, 80), count: tasks.length, end: isDateString(p.endDate) ? p.endDate : '',
      next: deadlines[0] ?? '', overdue: deadlines.filter(d => d < context.today).length,
      hours: tasks.reduce((sum, t) => sum + Math.max(0, (t.estimatedHours || 0) - (t.actualHours || 0)), 0),
      missing: tasks.filter(t => !t.estimatedHours || (t.actualHours || 0) >= t.estimatedHours).length,
    }]
  })
}

type Row = ReturnType<typeof riskRows>[number]

// The browser sends aggregate metrics only. Render the same report locally and on the authenticated route.
export function rankRisk(rows: unknown, today: unknown) {
  if (!isDateString(today) || !Array.isArray(rows) || rows.length > 500) return null
  if (!rows.length) return []
  const day = dateToDayNumber(today)!
  const ranked = []
  for (const item of rows as Row[]) {
    if (!item || typeof item.title !== 'string' || item.title.length > 80 ||
        ![item.count, item.overdue, item.missing].every(n => Number.isSafeInteger(n) && n >= 0 && n <= item.count) ||
        !Number.isFinite(item.hours) || item.hours < 0 || item.hours > 1e9 ||
        ![item.end, item.next].every(d => d === '' || isDateString(d))) return null
    const days = item.end ? dateToDayNumber(item.end)! - day : Infinity
    const due = item.next ? dateToDayNumber(item.next)! - day : Infinity
    const pressure = item.hours / Math.max(1, days + 1)
    const level = days < 0 ? 4 : item.overdue ? 3 : Math.min(days, due) <= 3 ? 2 : days < Infinity ? 1 : 0
    const title = item.title.replace(/[|\r\n*_<>`[\]\\]/g, ' ').trim() || '未命名项目'
    ranked.push({ ...item, sourceTitle: item.title, title, days, due, level, pressure })
  }
  ranked.sort((a, b) => b.level - a.level || b.overdue - a.overdue || b.pressure - a.pressure ||
    Math.min(a.days, a.due) - Math.min(b.days, b.due) || b.hours - a.hours || b.count - a.count)
  return ranked
}

export function riskReport(rows: unknown, today: unknown): string | null {
  const ranked = rankRisk(rows, today)
  if (!ranked || !Array.isArray(rows)) return null
  if (!ranked.length) return '当前没有包含未完成任务的进行中或待开始项目。'
  const top = ranked[0]
  const reason = top.days < 0 ? '项目已过截止日，仍有未完成任务' : top.overdue ? '有 ' + top.overdue + ' 项任务已逾期'
    : top.level === 2 ? '项目或任务将在 3 天内到期' : top.pressure > 0 ? '按剩余自然日摊算，每天约需 ' + formatHours(top.pressure) + ' 小时'
      : '日期或工时不足，暂时只能按已有信息排查'
  const table = ranked.slice(0, 20).map(r => '| ' + [r.title, r.end || '未设', r.next || '未设', r.count, r.overdue,
    (r.hours ? formatHours(r.hours) + 'h' : '—') + (r.missing ? '（' + r.missing + ' 项待估）' : '')].join(' | ') + ' |')
  return [
    '**建议先检查「' + top.title + '」**。' + reason + '。',
    '| 项目 | 项目截止 | 最近任务截止 | 未完成 | 逾期 | 剩余估时 |\n|---|---|---|---:|---:|---:|\n' + table.join('\n'),
    '截至 ' + today + '，比较了 ' + rows.length + ' 个进行中或待开始的项目' + (rows.length > 20 ? '，显示前 20 个' : '') +
      '。优先看项目超期、任务逾期和近期截止，再看日均工时压力。未设置截止日的项目可能被低估。',
    '剩余估时按每项未完成任务的预计工时减去已用工时计算。缺少估时或已用完预算的任务需重新估算，未计入小时数。',
  ].join('\n\n')
}
