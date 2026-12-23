// Map Gregorian date labels to lunar years. Month numbers are doubled so
// a leap month sorts immediately after the ordinary month of the same name.
const formatter = new Intl.DateTimeFormat('en-u-ca-chinese', {
  timeZone:'UTC',year:'numeric',month:'numeric',day:'numeric',
})
const partsCache=new Map<string,number>()
function lunarKey(date:string) {
  const cached=partsCache.get(date)
  if(cached!==undefined) return cached
  const parts=formatter.formatToParts(new Date(date))
  const value=(key:string)=>parts.find(part=>part.type===key)?.value??''
  const month=value('month')
  const key=Number(value('relatedYear'))*10000+(parseInt(month,10)*2+Number(month.endsWith('bis')))*100+Number(value('day'))
  if(partsCache.size>=4096) partsCache.clear()
  partsCache.set(date,key)
  return key
}
export const supportsLunar=formatter.resolvedOptions().calendar==='chinese'&&lunarKey('2024-02-10')===20240201

export function lunarLabel(date:string) {
  if(!supportsLunar) return '当前环境不支持农历'
  const key=lunarKey(date)
  const month=Math.floor(key%10000/100)
  return '农历'+(month%2?'闰':'')+Math.floor(month/2)+'月'+key%100+'日'
}

const iso=(day:number)=>new Date(day*86400000).toISOString().slice(0,10)
function anniversary(year:number,monthDay:number):string {
  const target=year*10000+monthDay
  let lo=Date.UTC(year,0,1)/86400000, hi=Date.UTC(year+1,2,1)/86400000
  while(lo<hi) {
    const mid=Math.floor((lo+hi)/2)
    if(lunarKey(iso(mid))<target) lo=mid+1
    else hi=mid
  }
  if(lunarKey(iso(lo))===target) return iso(lo)
  // A missing day 30 uses day 29. A missing leap month uses the regular one.
  if(Math.floor(monthDay/100)%2 && Math.floor(lunarKey(iso(lo-1))/100)!==Math.floor(target/100)) {
    return anniversary(year,monthDay-100)
  }
  return iso(lo-1)
}
export function nextLunarDay(original:string,today:string) {
  if(!supportsLunar) return original
  const monthDay=lunarKey(original)%10000
  const year=Math.floor(lunarKey(today)/10000)
  const current=anniversary(year,monthDay)
  return current>=today?current:anniversary(year+1,monthDay)
}
