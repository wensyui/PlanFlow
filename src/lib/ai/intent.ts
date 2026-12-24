/**
 * Deterministic intent routing shared by the client context builder and the
 * Chat Gateway. The model never decides whether a request is an operation;
 * it only fills the structured result for an explicitly routed operation.
 */
export type AiChatIntent = 'chat' | 'query' | 'operation'

const EXPLANATION_PREFIX = /^(如何|怎么|怎样|为什么|为何|介绍|解释|说明|帮我看看怎么|如何把)/
const OPERATION_LEAD = /^(请|麻烦|帮我|给我|替我|把|将|创建|新建|新增|添加|增加|修改|更新|编辑|调整|删除|删掉|移除|重命名|标记|设置|改到|改为|改成)/
const OPERATION_VERB = /(创建|新建|新增|添加|增加|建一个|建个|加一个|加个|生成|构建|产出|制作|建立|搭建|修改|更新|编辑|调整|删除|删掉|移除|重命名|标记为|设置为|改到|改为|改成)/
const OPERATION_TARGET = /(任务|项目|阶段|子任务|打卡|常驻|截止日期|开始日期|结束日期|标题|描述|优先级|状态|分类)/
const QUERY_WORD = /(重要日|倒计时|正计时|纪念日|还有几天|有哪些|有什么|哪些|任务列表|待办|清单|项目列表|什么|多少|几个|查询|查一下|查查|看看|看一下|看下|进度|情况|完成率|统计|逾期|提醒|今天|今日|明天|后天|本周|这周|下周|本月|这个月|上个月|打卡情况|任务状态)/
const QUESTION_TAIL = /(吗|呢|怎么样|如何|怎么|为什么|多少|哪些|什么)[？?]?$/

function normalize(question: unknown): string {
  return typeof question === 'string' ? question.trim() : ''
}

export function isExplanationQuestion(question: unknown): boolean {
  const text = normalize(question)
  if (!text) return false
  if (EXPLANATION_PREFIX.test(text)) return true
  return /(怎么|如何|怎样|为什么|为何)/.test(text)
    && /(创建|新建|修改|删除|删掉|设置|改成|改为|改到)/.test(text)
}

export function isPotentialBusinessQuestion(question: unknown): boolean {
  const text = normalize(question)
  return /(项目|阶段|任务|子任务|打卡|常驻|计划|方案|安排|排期|截止日期|开始日期|结束日期)/.test(text)
}

export function isApprovalMessage(question: unknown): boolean {
  const text = normalize(question)
  return /^(批准|同意|确认|可以|继续|执行|开始|允许|写入|批准写入)(?:[\s，,。.!！]*(?:写入|执行|继续|创建|操作))?[。.!！\s]*$/.test(text)
}

export function isScheduleRequest(text: string): boolean {
  if (isExplanationQuestion(text)) return false
  const scheduleVerb = /(安排|排期|排程|追加时间段|加排|排进|排到|规划)/
  const scheduleContext = /(今天|今日|明天|后天|本周|这周|下周|上午|下午|晚上|任务|计划|时间|时段|空闲|待办|事项|\d{1,2}[:：]\d{2}|\d{1,2}点)/
  const scheduleAction = /(帮我|请|麻烦|给我|替我|把|将)|^(?:再|重新)?(安排|排期|排程|规划)|(安排到|排进|排到|安排一下|安排下|追加时间段|加排|排程到)/
  const scheduleQuery = /(有什么安排|有哪些安排|安排是什么|安排怎么样|安排得怎么样|看看.*安排|看看.*任务|如何安排|怎么安排|今天的安排|明天的安排)/
  return scheduleVerb.test(text) && scheduleContext.test(text) && scheduleAction.test(text) && !scheduleQuery.test(text)
}

/**
 * Operation requires an explicit imperative verb plus a business target.
 * Query words win over weak operation words, but an explicit "把…改成…" or
 * "创建一个…" remains an operation. Explanation questions stay chat.
 */
export function classifyAiIntent(question: unknown): AiChatIntent {
  const text = normalize(question)
  if (!text) return 'chat'
  if (isExplanationQuestion(text)) return 'chat'
  if (/临时任务|收集箱/.test(text) && /转入|移入|转到|移到|归入|放入|修改|改成|改为|改到|删除|移除|标记|设为/.test(text)) return 'operation'
  if (/重要日|倒计时|正计时|纪念日|生日/.test(text)&&/添加|增加|新建|创建|新增|删除|移除|修改|更新|改为|改到|改成|隐藏|显示|展示/.test(text)) return 'operation'
  if (/打卡|常驻/.test(text) && /提醒/.test(text) && /增加|添加|开启|取消|关闭|设置|改成|改为|修改|每天.{0,6}点提醒/.test(text)) return 'operation'
  const planExplicit = /(项目计划|学习计划|复习计划|备考计划|训练计划|考研计划|拆解[\s\S]{0,20}(目标|计划|项目|阶段|任务|子任务)|制定[\s\S]{0,20}(计划|方案)|设计[\s\S]{0,20}(计划|方案|路线)|规划[\s\S]{0,20}(计划|方案|路线图)|(规划|制定|拆解|设计)[\s\S]{0,30}(考研|复习|备考|学习|论文|课程|训练|习惯))/
  if (isScheduleRequest(text)) return 'operation'
  const dailySchedule = /(今天|今日|明天|后天|本周|这周|下周|上午|下午|晚上|空闲|排期|排进|排到|时间表)/
  if (planExplicit.test(text) && !dailySchedule.test(text)) return 'operation'
  const hasOperationVerb = OPERATION_VERB.test(text)
  const hasTarget = OPERATION_TARGET.test(text)
  const hasQueryWord = QUERY_WORD.test(text)
  const startsWithOperation = OPERATION_LEAD.test(text)
  const changePattern = /(把|将)[\s\S]{1,80}(改|修改|更新|调整|设置|标记|移动|删除|删掉|移除|重命名)/
  const explicitCreate = /(创建|新建|新增|添加|增加|生成|构建|产出|制作|建立|搭建)[\s\S]{0,40}(任务|项目|阶段|子任务|打卡|常驻|计划|方案)|(整理|组织|梳理|归纳|拆分|拆解|转化|做成|变成)[\s\S]{0,30}(成|为|一个)[\s\S]{0,12}(项目|计划|方案)/

  if (changePattern.test(text)) return 'operation'
  if (explicitCreate.test(text)) return 'operation'
  if (hasOperationVerb && hasTarget && (startsWithOperation || !hasQueryWord)) return 'operation'
  if (hasOperationVerb && hasTarget && startsWithOperation) return 'operation'

  if (hasQueryWord || QUESTION_TAIL.test(text)) return 'query'
  return 'chat'
}

/** Only implicit edits. Named targets and queries go through normal routing. */
export function checkinReminderEdit(input: string) {
  const text = input.replace(/[\s。，,！!]/g, '')
    .replace(/^(?:请|帮我|再|给这个打卡|给它|为它|加上|加个|加一个|增加|添加|设置|设为|改为|改成|把提醒改为|把提醒改成|一个)+/, '')
  if (/^(关闭|取消|停用)(每日|每天)?(打卡)?提醒$/.test(text)) return { reminderEnabled: false }
  const match = text.match(/^(?:每天|每日)?(早上|上午|中午|下午|晚上|凌晨)?(\d{1,2}|十[一二]?|[一二三四五六七八九两])(?:点(?:钟|整|(半|\d{1,2})分?)?|[:：](\d{2}))(?:的)?(?:打卡)?提醒(?:我)?(?:打卡)?$/)
  if (!match) return
  const raw = match[2].replace('两', '二')
  let hour = /^\d+$/.test(raw) ? Number(raw) : '零一二三四五六七八九十'.indexOf(raw)
  if (raw === '十一' || raw === '十二') hour = raw === '十一' ? 11 : 12
  const minute = match[3] === '半' ? 30 : Number(match[3] ?? match[4] ?? 0)
  if (hour > 23 || minute > 59 || (match[1] && hour > 12)) return
  if (/下午|晚上|中午/.test(match[1]) && hour < 12) hour += 12
  if (match[1] === '凌晨' && hour === 12) hour = 0
  return { reminderEnabled: true, reminderTime: String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0') }
}
