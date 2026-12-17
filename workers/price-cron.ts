import { AiAdminStore } from '../functions/_lib/ai/store'
import { refreshRates } from '../functions/_lib/ai/officialRates'
import type { Env } from '../functions/_lib/types'

// Separate from Web Push. No public route and no access to provider API keys.
export default {
  async scheduled(_event:unknown,env:Env){
    const result=await refreshRates(new AiAdminStore(env),true)
    if(result.failed)throw new Error('DeepSeek pricing sync failed')
  }
}
