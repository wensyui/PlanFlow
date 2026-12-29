// Runs in an isolated world, only in the tab created for this click.
async function readPage() {
  if (location.origin !== 'https://cdn.maxo.top') return {error:'page'}
  if (location.pathname.startsWith('/auth/') || document.querySelector('input[type=password]') && !document.body.innerText.includes('流量包剩余')) return {error:'login'}
  if (!/^\/user\/?$/.test(location.pathname)) return {error:'page'}
  const size = '([0-9]+(?:[.][0-9]+)?(?:[KMGT]i?)?B)'
  for (let i=0;i<10;i++) {
    const text = document.body.innerText.replace(/\s/g,'')
    function field(label, pattern) {
      const values = new Set(Array.from(text.matchAll(new RegExp(label+'[:：]?'+pattern,'gi')),m=>m[1]))
      return values.size===1 ? [...values][0] : null
    }
    const main = field('主套餐剩余','(?:\\[VIP[0-9]+\\])?'+size)
    const pack = field('流量包剩余',size)
    if (main && pack) return {main,pack,today:field('今日已用',size),reset:field('下次重置','([0-9]{4}-[0-9]{2}-[0-9]{2})')}
    await new Promise(resolve=>setTimeout(resolve,250))
  }
  return {error:'page'}
}

let running=false
async function query() {
  const tab=await chrome.tabs.create({url:'https://cdn.maxo.top/user',active:false})
  for(let i=0;i<60;i++){
    await new Promise(resolve=>setTimeout(resolve,250))
    const current=await chrome.tabs.get(tab.id)
    if(current.status!=='complete' || !current.url || current.url==='about:blank') continue
    const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:readPage})
    if(result?.error==='login') await chrome.tabs.update(tab.id,{active:true})
    else if(result?.main && result.pack){
      const done=await chrome.tabs.get(tab.id)
      if(!done.active && done.url===current.url) await chrome.tabs.remove(tab.id).catch(()=>{})
    }
    return result || {error:'page'}
  }
  return {error:'page'}
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message!=='read-traffic' || sender.frameId!==0 || new URL(sender.url).origin!=='https://planflow-c6a.pages.dev') return
  if(running){ reply({error:'busy'}); return }
  running=true
  query().then(reply,()=>reply({error:'page'})).finally(()=>{running=false})
  return true
})
