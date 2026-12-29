document.addEventListener('click', async event => {
  if (!event.isTrusted || !(event.target instanceof Element)) return
  const button = event.target.closest('button[data-planflow-traffic]')
  if (!button || button.disabled) return
  event.preventDefault()
  const send = detail => button.dispatchEvent(new CustomEvent('pf-traffic', {detail}))
  send({state:'started'})
  try {
    send(await chrome.runtime.sendMessage('read-traffic'))
  } catch {
    send({error:'extension'})
  }
}, true)
