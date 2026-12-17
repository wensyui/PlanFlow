import { PRICE_TTL, type PriceEdition, type RateSheet } from '../../../src/lib/ai/deepseekRates'

const SOURCE='https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'
function invalid():never{throw new Error('Unrecognized DeepSeek price table')}

// Only accept the documented two-column CNY tariff and six labelled rows.
// A changed column order, unit, tier schedule or missing cell must fail closed.
export function parseRates(html:string):RateSheet{
  const clean=(text:string)=>text.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi,'')
    .replace(/<[^>]+>|&nbsp;|\s/g,'').replace(/\(\d+\)/g,'')
  const table=html.match(/<table\b[^>]*>[\s\S]*?<\/table>/i)?.[0]??invalid()
  const rows=Array.from(table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi),row=>
    Array.from(row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi),cell=>clean(cell[1])))
  const header=rows[0]??[]
  if(header.join('|')!=='模型|deepseek-flash|deepseek-v4-pro')invalid()
  const text=clean(html)
  if(!text.includes('空闲时段价格为高峰时段价格的一半')||!text.includes('北京时间周一至周五')||!text.includes('中国法定节假日')||
    !/9:00[-–~至]12:00、14:00[-–~至]18:00/.test(text))invalid()
  const prices=rows.filter(row=>row.some(cell=>/^(空闲|高峰)时段$/.test(cell)))
  if(prices.length!==6)invalid()
  const labels=['百万tokens输入（缓存命中）','百万tokens输入（缓存未命中）','百万tokens输出']
  const values=prices.map((row,i)=>{
    if(row.at(-3)!==(i%2?'高峰时段':'空闲时段')||(!(i%2)&&row.at(-4)!==labels[i/2]))invalid()
    return row.slice(-2).map(cell=>{
      if(!/^\d+(\.\d{1,8})?元$/.test(cell))invalid()
      const value=Number(cell.slice(0,-1))
      if(!(value>0&&value<10000))invalid()
      return value
    })
  })
  for(const i of [0,2,4])if(values[i].some((value,col)=>value*2!==values[i+1][col]))invalid()
  return Object.fromEntries(header.slice(1).map((model,col)=>{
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
  try{
    const checked=new Date().toISOString()
    const response=await fetcher(SOURCE,{redirect:'error',signal:AbortSignal.timeout(4500),headers:{Accept:'text/html'}})
    if(!response.ok)invalid()
    const html=await response.text()
    if(html.length>500000)invalid()
    const rates=parseRates(html)
    return {edition:await store.publishEdition(rates,checked),failed:false}
  }catch{
    return {edition:previous,failed:true}
  }
}
