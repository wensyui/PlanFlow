import { Check, Stamp } from 'lucide-react'
import { checkinLimitReached } from '../lib/checkin'
import type { CheckinTask } from '../types'

export function CheckinButton({task,count,active,onRecord,className}:{
  task:CheckinTask;count:number;active:boolean;onRecord:(task:CheckinTask,action:'record'|'cancel')=>void;className:string
}) {
  const reached=checkinLimitReached(task,count)
  const label=!active?'不可打卡':reached?'取消打卡':count?'再打卡':'打卡'
  const hint=!active?'今天不在有效日期范围':reached?'取消今天最近一次打卡':count?`今天已打卡 ${count} 次，可继续打卡`:'记录今天的打卡'
  return <button type="button" className={`checkin-action ${className}`} data-checked={count>0}
    disabled={!active} title={`${task.title} · ${hint}`}
    onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}
    onClick={e=>{e.stopPropagation();onRecord(task,reached?'cancel':'record')}}>
    {count?<Check size={15} aria-hidden="true"/>:<Stamp size={15} aria-hidden="true"/>}
    <span>{!active&&<span className="checkin-day-prefix">今日</span>}{label}</span>
  </button>
}
