import { dateFromDayNumber, dateToDayNumber, isDateString } from '../../../date'

export interface PlanGoal {
  kind: string
  subject: string
  hours: string
  duration: string
  rest: string
  start: string
  details: string[]
  ask?: string
}

function number(value: string): number {
  const digits = '零一二三四五六七八九'
  if (/^\d/.test(value)) return Number(value)
  const normalized = value.replace('两', '二')
  if (!normalized.includes('十')) return digits.indexOf(normalized)
  const [tens, ones] = normalized.split('十')
  return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0)
}
const hourPattern = /(?:每天|每日|一天|日均)?\s*(?:可投入|投入|学习|改为|改成|学|有)?\s*(\d+(?:\.\d+)?|[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两半])\s*(?:个)?(小时|分钟|h\b)(半)?/i
const lengthPattern = /(?:持续|为期|周期为?|共|改为|改成)?\s*(\d+|[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两])\s*(周|个月|天)/
const restPattern = /周末(?:也(?:要)?(?:学(?:习)?|安排)|不休息|休息|不排|不学(?:习)?)|仅工作日|周一至周五|每天都学|不休息|周[六日]休息/
const startPattern = /(?:从)?(今天|明天|后天|下周一|\d{4}-\d\d-\d\d)(?:[（(](\d{4}-\d\d-\d\d)[）)])?(?:起|开始)/
const deadline = /(?:截止到?|到|考试日期为?)\s*(\d{4}-\d\d-\d\d)/
const goalPattern = /^(?:请|帮我|给我|我想|我想要|能否|麻烦|再)*(?:创建|建立|新建|制定|做|生成|规划|设计)(?:一个|一份|个|份)?(.{0,35}?)(学习|备考|复习|训练|考研)(?:项目|计划)/
export function newTopic(text: string) {
  return goalPattern.test(text) || /^(?:换个话题|换个问题|另外|顺便|不说这个|(?:请|帮我|给我|请帮我)*(?:分析|查询|查看|看看|安排明天|安排今天|帮我安排|对比|比较|统计|列出|删除|新建|创建|清空|打开|把.+任务|修改.+任务)|(?:今天|明天|本周|下周|最近|我).*(?:什么任务|哪个项目|哪些|多少|空档|忙不忙|逾期|危险|进度|空闲|有空))/.test(text)
}

export function planInput(input: string, today: string, prior?: PlanGoal): PlanGoal | undefined {
  const match = input.match(goalPattern)
  if (!match && !prior) return
  // Preserve mixed daily limits and exact user-defined schedules for semantic parsing.
  if (match && /工作日.{0,10}小时.*周末.{0,10}小时|每周.{0,5}小时|每天最多|每天至少|每星期|隔天/.test(input)) return
  if (match && /无需追问|不要追问|直接生成|拆解成|自行安排/.test(input)) return
  const goal: PlanGoal = match ? {
    kind: match[2], subject: match[2] === '考研' ? '考研' : '',
    hours: '', duration: '', start: '', rest: '', details: [],
  } : { ...prior!, details: [...prior!.details], ask: undefined }
  const day = dateToDayNumber(today)!
  const content = match ? match[1] + '，' + input.slice(match[0].length) : input
  const parts = content.split(/[，,。；;\n]/)
  for (const part of parts) {
    const raw = part.trim()
    if (dateToDayNumber(raw) !== null) { goal.duration = '截止到' + raw; continue }
    let value = raw.replace(/^(补充要求|学习目标|目标|主题)[：:]/, '')
    value = value.replace(startPattern, (_, start, absolute) => {
      goal.start = absolute || (start.includes('-') ? start : dateFromDayNumber(day +
        (start === '下周一' ? 7 - (day + 3) % 7 : ['今天','明天','后天'].indexOf(start))))
      return ''
    }).replace(deadline, (_, end) => {
      goal.duration = '截止到' + end
      return ''
    }).replace(hourPattern, (_, amount, unit, half) => {
      const hours = ((amount === '半' ? 0.5 : number(amount)) + (half ? 0.5 : 0)) / (unit === '分钟' ? 60 : 1)
      if (!(hours > 0 && hours <= 24)) { goal.hours = ''; return '' }
      goal.hours = Number.isInteger(hours * 2) ? '每天 ' + hours + ' 小时' : '每天 ' + amount + ' ' + unit
      return ''
    }).replace(lengthPattern, (_, count, unit) => {
      goal.duration = number(count) > 0 ? '持续 ' + number(count) + ' ' + unit : ''
      return ''
    }).replace(restPattern, rule => {
      goal.rest = /周末休息|周末不排|周末不学|周一至周五|仅工作日/.test(rule) ? '周末休息' : rule
      return ''
    }).replace(/^(?:学习|我想学|想学|换成|改学|改成|改为|调整为|主题改为|目标改为|周期|的|：|:|\s)+/, '').trim()
    if (goal.start && !isDateString(goal.start)) { goal.ask = '请补充有效开始日期，例如从明天开始'; goal.start = '' }
    if (goal.duration.startsWith('截止到') && !isDateString(goal.duration.slice(3))) goal.duration = ''
    if (!value || /^(按默认直接生成预览|按默认|直接生成预览|重新生成|不变|其他不变|改为|改成)$/.test(value)) continue
    if (/^(?:零基础|初学者|有基础|不另建打卡|不用打卡|工作日)$/.test(value)) {
      if (!goal.details.includes(value)) goal.details.push(value)
      continue
    }
    if (!goal.subject || /^(?:换成|目标改为|主题改为|改学)/.test(part.trim())) goal.subject = value
    else if (!goal.details.includes(value)) goal.details.push(value)
  }
  if (goal.duration.startsWith('截止到') && goal.duration.slice(3) < (goal.start || today)) {
    goal.duration = ''
  }
  return goal
}

export function clarification(goal: PlanGoal) {
  if (goal.ask) return { title: goal.ask, choices: goal.ask.includes('开始日期') ? ['从今天开始', '从明天开始'] :
    goal.ask.includes('生成失败') ? ['重新生成'] : /周期|几周|多久/.test(goal.ask) ? ['4 周', '8 周', '12 周', '按默认直接生成预览'] :
      /休息日|周末/.test(goal.ask) ? ['周末休息', '每天都学'] : ['按默认直接生成预览'] }
  if (!goal.subject) return { title: '想达成什么目标？', choices: goal.kind === '训练' ? ['跑步入门', '力量训练']
    : goal.hours || goal.duration || goal.rest ? ['Python 入门', '英语六级'] : ['Python 入门，每天 1 小时，周末休息', '英语六级，每天 2 小时，周末休息'] }
  if (!goal.hours) return { title: '每天能投入多久？', choices: ['每天 30 分钟', '每天 1 小时', '每天 2 小时'] }
  if (!goal.duration) return { title: '需要多长时间？也可以输入截止日期', choices: [
    ...(!goal.start ? ['明天开始', '下周一开始'] : []),
    ...(!goal.rest ? ['周末休息', '每天都学'] : []),
    '4 周', '8 周', '12 周',
  ] }
  return null
}

export function goalSummary(goal: PlanGoal) {
  return [goal.subject, goal.hours, goal.rest, goal.start && '从' + goal.start + '开始', goal.duration, ...goal.details].filter(Boolean).join('，')
}

export function planPrompt(goal: PlanGoal, today: string) {
  return '帮我创建一个' + goal.kind + (goal.kind === '学习' ? '项目，' : '计划，') + goalSummary({ ...goal, start: goal.start || today }) +
    '。按目标分阶段拆解为任务，遵守上述工时和休息日，直接生成项目预览。'
}

export interface ReferenceChoice { label: string; question: string }

export function resolveReference(input: string, reply: string, projects: { title: string; stages: { title: string; tasks: { title: string }[] }[] }[]): ReferenceChoice[] {
  const ref = input.match(/(?:刚才|上面|之前)?(?:提到的|说的|那个|这个|该|那项|这项)(项目|任务)/)
  if (!ref || !reply) return []
  const choices: ReferenceChoice[] = []
  function add(label: string, target: string) {
    choices.push({ label, question: input.replace(ref![0], () => target) })
  }
  const top = reply.match(/^\*\*建议先检查「([^」]+)」/)?.[1]
  for (const project of projects) {
    if (ref[1] === '项目') {
      if (project.title && (top ? top === project.title : reply.includes(project.title))) {
        add(project.title, '项目「' + project.title + '」')
      }
    } else {
      for (const stage of project.stages) for (const task of stage.tasks) {
        if (task.title && reply.includes(task.title)) {
          add([project.title, stage.title, task.title].join(' / '),
            '项目「' + project.title + '」阶段「' + stage.title + '」中的任务「' + task.title + '」')
        }
      }
    }
  }
  return choices
}
