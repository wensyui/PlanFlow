export type PriceMode='manual'|'official'|'locked'
export type Rates={input:number;cached:number;output:number}
export type Tariff={peak:Rates;offpeak:Rates}
export type RateSheet=Record<string,Tariff>
export interface PriceEdition {
  id:string
  effective_at:string
  checked_at:string
  rates:RateSheet
}
export const PRICE_TTL=6*3600*1000
export function officialDeepSeek(url:string){
  return /^https:\/\/api\.deepseek\.com(?:\/(?:v1|anthropic))?\/?$/i.test(url)
}

// Published State Council holiday ranges. DeepSeek explicitly excludes weekends,
// including make-up workdays. Unknown calendar years are marked as estimates.
const holidays:Record<number,number[][]>={
  2026:[[101,103],[215,223],[404,406],[501,505],[619,621],[925,927],[1001,1007]],
  2027:[[101,103],[205,213],[403,405],[501,505],[609,609],[915,915],[1001,1007]],
}
export function chinaPeriod(at:number){
  const date=new Date(at+8*3600000)
  const ranges=holidays[date.getUTCFullYear()]
  const day=(date.getUTCMonth()+1)*100+date.getUTCDate()
  const hour=date.getUTCHours()
  const peak=date.getUTCDay()%6!==0&&!ranges?.some(([a,b])=>day>=a&&day<=b)
    &&((hour>=9&&hour<12)||(hour>=14&&hour<18))
  return {period:peak?'peak' as const:'offpeak' as const,known:!!ranges}
}
export function rateFor(edition:PriceEdition,model:string,at:number){
  const canonical=['deepseek-v4-flash','deepseek-v4-flash-vision-exp'].includes(model)?'deepseek-flash':model
  const {period,known}=chinaPeriod(at)
  const rates=edition.rates[canonical]?.[period]
  return rates?{...rates,period,known}:null
}
