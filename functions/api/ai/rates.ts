import { authenticate } from '../../_lib/auth'
import { checkRateLimit } from '../../_lib/rateLimit'
import { errorResponse, getRequestId, HttpError, json, methodNotAllowed, readJson } from '../../_lib/http'
import { AiAdminStore } from '../../_lib/ai/store'
import { refreshRates } from '../../_lib/ai/officialRates'
import { officialDeepSeek, type PriceMode } from '../../../src/lib/ai/deepseekRates'
import type { PagesContext } from '../../_lib/types'

export async function onRequest({request,env}:PagesContext){
  try{
    if(request.method!=='POST')return methodNotAllowed(['POST'])
    const {userId}=await authenticate(request,env)
    const {id,mode,force}=await readJson<{id:string;mode?:PriceMode;force?:boolean}>(request,4096)
    if(typeof id!=='string'||(mode!==undefined&&!['official','locked','manual'].includes(mode)))throw new HttpError(400,'invalid_request','价格设置无效')
    checkRateLimit('rates:'+userId,30,60000)
    if(force)checkRateLimit('rates-update:'+userId,3,60000)
    const store=new AiAdminStore(env,getRequestId(request))
    const config=await store.getProviderConfig(userId,id)
    if(!config||!officialDeepSeek(config.base_url))throw new HttpError(400,'invalid_request','仅支持 DeepSeek 官方地址')
    if(!config.price_mode)throw new HttpError(409,'invalid_request','请先完成价格数据库迁移')
    const current=mode??config.price_mode
    const result=force||current==='official'||mode==='locked'
      ?await refreshRates(store,!!force):{edition:await store.latestEdition(),failed:false}
    const locked=current==='locked'?(mode?result.edition?.id:config.locked_edition):null
    if(current==='locked'&&!locked)throw new HttpError(409,'invalid_request','暂无可锁定的价格')
    if(mode)await store.setRateMode(userId,id,mode,locked??null)
    const edition=locked?(await store.editions(1,'&id=eq.'+encodeURIComponent(locked)))[0]:result.edition
    return json({mode:current,edition,failed:result.failed,failures:'failures' in result?result.failures:[],history:await store.editions()})
  }catch(error){return errorResponse(error)}
}
