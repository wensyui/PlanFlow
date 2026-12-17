import { PRICE_TTL, type PriceEdition, type RateSheet } from '../../../src/lib/ai/deepseekRates'

const MARKDOWN='https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md'
const SOURCE='https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'
function invalid():never{throw new Error('Unrecognized DeepSeek price table')}

// Only accept the documented two-column CNY tariff and six labelled rows.
// A changed column order, unit, tier schedule or missing cell must fail closed.
export function parseRates(html:string):RateSheet{
  const clean=(text:string)=>text.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi,'')
    .replace(/<[^>]+>|&nbsp;|\s/g,'').replace(/\(\d+\)/g,'')
  const table=html.match(/<table\b[^>]*>[\s\S]*?<\/table>/i)?.[0]
  const rows=table?Array.from(table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi),row=>
    Array.from(row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi),cell=>clean(cell[1]))):
    html.split(/\r?\n/).filter(line=>line.trim().startsWith('|')).map(line=>
      line.trim().slice(1,-1).split('|').map(cell=>clean(cell).replace('输入/','输入')))
  const header=rows[0]??[]
  if(header.slice(0,-2).join('|')!==(table?'模型':'模型|模型|模型'))invalid()
  const models=header.slice(-2)
  if([...models].sort().join('|')!=='deepseek-flash|deepseek-v4-pro')invalid()
  const text=clean(html).replace(/：/g,':')
  if(!text.includes('空闲时段价格为高峰时段价格的一半')||!text.includes('北京时间周一至周五')||!text.includes('中国法定节假日')||
    !/9:00[-–~至]12:00、14:00[-–~至]18:00/.test(text))invalid()
  const prices=rows.filter(row=>row.some(cell=>/^(空闲|高峰)时段$/.test(cell)))
  if(prices.length!==6)invalid()
  const labels=['百万tokens输入（缓存命中）','百万tokens输入（缓存未命中）','百万tokens输出']
  const values=prices.map((row,i)=>{
    if(row.at(-3)!==(i%2?'高峰时段':'空闲时段')||((!table||!(i%2))&&row.at(-4)!==labels[Math.floor(i/2)]))invalid()
    return row.slice(-2).map(cell=>{
      if(!/^\d+(\.\d{1,8})?元$/.test(cell))invalid()
      const value=Number(cell.slice(0,-1))
      if(!(value>0&&value<10000))invalid()
      return value
    })
  })
  for(const i of [0,2,4])if(values[i].some((value,col)=>value*2!==values[i+1][col]))invalid()
  return Object.fromEntries(models.map((model,col)=>{
    const tier=(i:number)=>({cached:values[i][col],input:values[i+2][col],output:values[i+4][col]})
    return [model,{peak:tier(1),offpeak:tier(0)}]
  }))
}

export async function refreshRates(store:{
  latestEdition:(at?:string)=>Promise<PriceEdition|null>
  publishEdition:(rates:RateSheet,checked:string)=>Promise<PriceEdition>
},force=false,fetcher:typeof fetch=fetch){
  const previous=await store.latestEdition()
  if(!force&&previous&&Date.now()-Date.parse(previous.checked_at)<PRICE_TTL)return {edition:previous,failed:false}
  const start=Date.now()
  const checked=new Date(start).toISOString()
  const failures:{source:string;code:string;ms:number}[]=[]
  const fail=()=>{
    console.warn('deepseek_rate_sync_failed',JSON.stringify(failures))
    return {edition:previous,failed:true,failures}
  }
  for(const url of [MARKDOWN,SOURCE]){
    const source=url===MARKDOWN?'Markdown':'HTML'
    const attempt=Date.now()
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),10000)
    let code='NETWORK'
    let rates:RateSheet
    try{
      // workerd rejects redirect: 'error' without a compatibility flag.
      const response=await fetcher(url,{redirect:'manual',signal:controller.signal,
        headers:{Accept:url===MARKDOWN?'text/markdown, text/plain, */*':'text/html','Accept-Language':'zh-CN'}})
      if(response.status>=300&&response.status<400){code='REDIRECT_'+response.status;invalid()}
      if(!response.ok){code='HTTP_'+response.status;invalid()}
      const body=await response.text()
      code='INVALID_TABLE'
      if(body.length>500000)invalid()
      rates=parseRates(body)
    }catch(error){
      if(code==='NETWORK'&&error instanceof TypeError&&/invalid redirect/i.test(error.message))code='INVALID_REDIRECT_OPTION'
      failures.push({source,code:controller.signal.aborted?'TIMEOUT':code,ms:Date.now()-attempt})
      continue
    }finally{clearTimeout(timer)}
    try{
      return {edition:await store.publishEdition(rates,checked),failed:false}
    }catch(error){
      const status=error instanceof Error&&'status' in error?Number(error.status):0
      failures.push({source:'Supabase',code:status?'DB_RPC_'+status:'DB_RPC_FAILED',ms:Date.now()-start})
      return fail()
    }
  }
  return fail()
}
