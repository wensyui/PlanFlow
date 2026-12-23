import type { Project } from '../../../types'
import { dateFromDayNumber, dateToDayNumber } from '../../../date'
import { inboxId, inboxStage } from '../../inbox'
import { getPlanMeta } from '../../meta'
import { parseAiActionProposal, type AiActionChanges, type AiActionProposal } from '../actions/protocol'

interface Previous {
  operation?: unknown
  state?: string
  resultId?: string | null
}

// Only resolve fully specified destinations locally. Never infer a stage by its position.
export function transferSuggestion(projects: readonly Project[], input: string, previous?: Previous): AiActionProposal | string | undefined {
  const match = input.trim().match(/^(?:请|帮我|把|将|再)*(?:(?:临时任务|收集箱(?:里的|中的)?)\s*[「“]([^」”]+)[」”]|它|该任务|这条临时任务)?\s*(?:转入|转到|移入|移到|归入|放入)\s*(?:项目)?[「“]([^」”]+)[」”](?:项目)?(?:的)?(?:阶段)?[「“]([^」”]+)[」”](?:阶段)?[。！!]*$/)
  if (!match) return
  const [,name,projectTitle,stageTitle] = match
  let id: string | undefined
  if (!name) {
    const parsed = parseAiActionProposal(previous?.operation)
    if (!parsed.ok || !['task.create','task.update'].includes(parsed.value.type) || parsed.value.target.projectId !== inboxId) return
    if (previous?.state === 'pending') return '请先确认临时任务，再转入项目。'
    if (previous?.state !== 'applied' || !previous.resultId) return
    id = previous.resultId
  }
  const tasks = projects.find(p=>p.id===inboxId)?.stages.find(s=>s.id===inboxStage)?.tasks
    .filter(t=>name ? t.title===name : t.id===id)
  if (tasks?.length !== 1) return '临时任务不存在或重名，请在收集箱核对名称。'
  const destinations = projects.filter(p=>!p.isSystem && !p.isTemplate && p.title===projectTitle && !['archived','done'].includes(p.status))
  if (destinations.length !== 1) return '转入项目不可用或重名，请核对项目名称。'
  const stages = destinations[0].stages.filter(s=>s.title===stageTitle)
  if (stages.length !== 1) return '目标阶段不存在或重名，请核对阶段名称。'
  return {type:'task.transfer',target:{taskId:tasks[0].id,projectId:destinations[0].id,stageId:stages[0].id},changes:{}}
}

export function reviseItem(projects: readonly Project[], today: string, input: string, previous?: Previous): AiActionProposal | string | undefined {
  if (!previous || (previous.state !== 'pending' && previous.state !== 'applied')) return
  const parsed = parseAiActionProposal(previous.operation, {today})
  if (!parsed.ok) return
  const {type, target, changes} = parsed.value
  const day = type === 'important_day.create' || type === 'important_day.update'
  if (!day && !((type === 'task.create' || type === 'task.update') && target.projectId === inboxId)) return
  const pending = previous.state === 'pending'
  const patch: AiActionChanges = {}
  const clauses = input.replace(/\s/g,'').replace(/[。！!]+$/,'').split(/[，,、；;]/)
  for (const clause of clauses) {
    const text = clause.replace(/^(?:请|再|帮我|把它|将它|这个任务|这个重要日|它的|那就|那)+/,'')
    const date = text.match(/^(开始日期|开始时间|截止日期|截止时间|日期|截止|到期日)?(?:改为|改到|改成|设为|调整到|换到|定在|为|是|到)?(今天|明天|后天|\d{4}-\d\d-\d\d)$/)
    const priority = text.match(/^(?:优先级)?(?:调为|改为|改成|设为|设置为)?(高|中|低)(?:优先级)?$/)
    const title = text.match(/^(?:名称|名字|标题|改名)(?:改成|改为|改到|为|叫)(.+)$/)
    const repeat = text.match(/^(?:改为|改成|设为)?(每周|每月|每年|不再|取消|不)重复$/)
    const visible = text.match(/^(?:在)?(首页|日历)(?:上)?(显示|隐藏|不显示)$/) ?? text.match(/^(?:显示在|展示在)(首页|日历)$/)
    if (date && (date[1] || date[0] !== date[2])) {
      const offset = ['今天','明天','后天'].indexOf(date[2])
      const value = offset < 0 ? date[2] : dateFromDayNumber(dateToDayNumber(today)! + offset)
      if (day && date[1] && date[1] !== '日期') return
      if (day) patch.date = value
      else if (date[1]?.startsWith('开始')) patch.startDate = value
      else patch.dueDate = value
    } else if (title) patch.title = title[1]
    else if (!day && priority) patch.priority = priority[1] === '高' ? 'high' : priority[1] === '低' ? 'low' : 'medium'
    else if (!day && /^(?:标记为|改为|设为)(已完成|完成|进行中|待开始|暂停)$/.test(text))
      patch.status = text.endsWith('完成') ? 'done' : text.endsWith('暂停') ? 'paused' : text.endsWith('进行中') ? 'doing' : 'todo'
    else if (day && repeat) patch.repeat = repeat[1] === '每年' ? 'yearly' : repeat[1] === '每月' ? 'monthly' : repeat[1] === '每周' ? 'weekly' : 'none'
    else if (day && visible) patch[visible[1] === '首页' ? 'showOnHome' : 'showOnCalendar'] = !visible[2] || visible[2] === '显示'
    else return
  }
  if (pending) return {type,target,changes:{...changes,...patch}}
  const id = previous.resultId
  if (!id) return '未能定位刚才应用的对象，请明确指定名称。'
  if (day) {
    const item = getPlanMeta([...projects]).importantDays?.find(d=>d.id===id && !d.archived)
    if (!item) return '刚才的重要日已不存在或已归档。'
    return {type:'important_day.update',target:{dayTitle:item.title},changes:patch}
  }
  const task = projects.find(p=>p.id===inboxId)?.stages.find(s=>s.id===inboxStage)?.tasks.find(t=>t.id===id)
  if (!task) return '刚才的任务已不在收集箱中，请重新指定。'
  return {type:'task.update',target:{projectId:inboxId,stageId:inboxStage,taskId:id},changes:patch}
}
