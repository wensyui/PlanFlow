import { Check, Stamp } from 'lucide-react'
import { checkinLimitReached } from '../lib/checkin'
import type { CheckinTask } from '../types'

export function CheckinButton({task,count,active,onRecord,className}:{
  task:CheckinTask;count:number;active:boolean;onRecord:(task:CheckinTask)=>void;className:string
}) {
  const reached=checkinLimitReached(task,count)
  const label=reached?'已打卡':!active?'不可打卡':count?'再打卡':'打卡'
  const hint=!active?'今天不在有效日期范围':reached?'今日已打卡，明天再来':count?`今天已打卡 ${count} 次，可继续打卡`:'记录今天的打卡'
  return <button type="button" className={`checkin-action ${className}`} data-checked={count>0}
    disabled={!active||reached} title={`${task.title} · ${hint}`}
    onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}
    onClick={e=>{e.stopPropagation();onRecord(task)}}>
    {count?<Check size={15} aria-hidden="true"/>:<Stamp size={15} aria-hidden="true"/>}
    <span>{(reached||!active)&&<span className="checkin-day-prefix">今日</span>}{label}</span>
  </button>
}
