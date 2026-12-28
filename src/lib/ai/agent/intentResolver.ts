import { readModelIntent, type PlanningIntent } from './compoundPlan'
import type { AgentReply } from './runtime'

export interface PlanningUsage {
  requests:number
  hits:number
  elapsedMs:number
  tokens:number|null
  cost:number|null
  failure?:'认证'|'请求'|'超时'|'解析'
  unrecorded?:boolean
}
export const localUsage:PlanningUsage={requests:0,hits:0,elapsedMs:0,tokens:0,cost:0}
type Attempt={key:string; usage:PlanningUsage; result?:PlanningIntent}
type Outcome={plan?:PlanningIntent;usage:PlanningUsage;cached:boolean}

// One entry per mounted account/configuration. Only validated extraction is reusable.
// Neither live matches nor simulated schedule data cross request boundaries.
export class IntentResolver {
  private last?:Attempt
  clear(){this.last=undefined}
  async resolve(initial:PlanningIntent,today:string,signal:AbortSignal,token:()=>Promise<string|null>,
    request:(auth:string,content:string)=>Promise<AgentReply>):Promise<Outcome>{
    const key=JSON.stringify([today,initial])
    const prev=this.last?.key===key?this.last:undefined
    const usage={...(prev?.usage??localUsage)}
    if(prev?.result){
      usage.hits++
      this.last={...prev,usage}
      return {plan:prev.result,usage,cached:true}
    }
    const entry:Attempt={key,usage}
    this.last=entry
    const started=performance.now()
    let phase:PlanningUsage['failure']='认证'
    let received=false
    try{
      const auth=await token()
      if(!auth||signal.aborted||this.last!==entry) throw new Error()
      phase='请求'
      usage.requests++
      const result=await request(auth,JSON.stringify({today,source:initial.source.trim()}))
      if(signal.aborted||this.last!==entry) throw new Error()
      received=true
      const count=result.usage?.totalTokens
      usage.tokens=usage.tokens!=null&&count!=null?usage.tokens+count:null
      usage.cost=usage.cost!=null&&result.costCny!=null?usage.cost+result.costCny:null
      if(result.usageRecorded!==true) usage.unrecorded=true
      phase='解析'
      const plan=readModelIntent(result.reply,initial)
      if(initial.items.length&&!plan.items.length) throw new Error()
      entry.result=plan
      delete usage.failure
    }catch(error){
      if(signal.aborted||this.last!==entry) throw error
      if(!received&&phase==='请求') usage.tokens=usage.cost=null
      usage.failure=error instanceof Error&&'code' in error&&error.code==='timeout'?'超时':phase
    }finally{
      usage.elapsedMs+=Math.round(performance.now()-started)
    }
    return {plan:entry.result,usage,cached:false}
  }
}
