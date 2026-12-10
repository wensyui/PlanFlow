import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle, CheckCircle2, KeyRound, Loader2, Pencil, Plus, RefreshCw, Server, Star, Trash2, Zap,
} from 'lucide-react'
import {
  AiConfigApiError,
  createAiConfig,
  deleteAiConfig,
  listAiConfigs,
  listAiModels,
  setDefaultAiConfig,
  testAiConfig,
  updateAiConfig,
  type AiConfigCreateInput,
  type AiConfigUpdateInput,
  type AiConfigView,
  type AiModelOption,
} from '../../lib/ai/configApi'
import { EmptyState, Modal } from '../common'
import { AiServiceModal } from './aiServiceModal'
import { beginAiConfigsLoad, clearAiPageCache, getAiCacheEpoch, getCachedAiConfigs, isAiCacheEpochCurrent, setCachedAiConfigsIfCurrent } from '../../lib/ai/aiPageCache'

interface AiSettingsProps {
  userId: string | null
  userEmail: string | null
  cloudSession: boolean
  onLogin: () => void
  onNotify: (message: string) => void
  getAccessToken: () => Promise<string | null>
}

function errorMessage(error: unknown): string {
  if (error instanceof AiConfigApiError) {
    if (error.code === 'missing_config') return 'AI 服务端配置不完整，请联系管理员检查服务端变量。'
    if (error.code === 'ai_keyring_unavailable') return 'AI 配置加密暂不可用，请联系管理员检查服务端密钥。'
    return error.message
  }
  return error instanceof Error ? error.message : '操作失败，请稍后重试'
}

function baseHost(value: string): string {
  try {
    return new URL(value).host
  } catch {
    return value
  }
}

function formatTime(value: string | null): string {
  if (!value) return '未测试'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

function testLabel(config: AiConfigView): string {
  if (config.lastTestStatus === 'ok') return '连接正常'
  if (config.lastTestStatus === 'failed') return '连接失败'
  return '未测试'
}

export function AiSettings({ userId, userEmail, cloudSession, onLogin, onNotify, getAccessToken }: AiSettingsProps) {
  const cachedConfigs = userId ? getCachedAiConfigs(userId) : null
  const [configs, setConfigs] = useState<AiConfigView[]>(cachedConfigs ?? [])
  const [loading, setLoading] = useState(cachedConfigs === null)
  const [listError, setListError] = useState('')
  const [actionError, setActionError] = useState('')
  const [needLogin, setNeedLogin] = useState(false)
  const [editing, setEditing] = useState<AiConfigView | null | undefined>(undefined)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [defaultingId, setDefaultingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AiConfigView | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const requireToken = async () => {
    const token = await getAccessToken()
    if (!token) throw new AiConfigApiError('请先登录云端账号', 401, 'missing_token')
    return token
  }

  const loadConfigs = async () => {
    if (!cloudSession || !userId) {
      loadSeqRef.current += 1
      if (mountedRef.current) {
        setConfigs([])
        setLoading(false)
        setNeedLogin(false)
        setListError('')
      }
      clearAiPageCache()
      return
    }
    const hadCache = getCachedAiConfigs(userId) !== null
    const seq = ++loadSeqRef.current
    const epoch = beginAiConfigsLoad(userId)
    const accountEpoch = getAiCacheEpoch(userId)
    if (mountedRef.current) {
      setLoading(!hadCache)
      setListError('')
      setActionError('')
    }
    try {
      const token = await requireToken()
      if (seq !== loadSeqRef.current || !mountedRef.current || !isAiCacheEpochCurrent(accountEpoch)) return
      const list = await listAiConfigs(token)
      if (seq !== loadSeqRef.current || !mountedRef.current || !isAiCacheEpochCurrent(accountEpoch)) return
      setCachedAiConfigsIfCurrent(userId, list, epoch)
      setConfigs(list)
      setNeedLogin(false)
    } catch (error) {
      if (seq !== loadSeqRef.current || !mountedRef.current || !isAiCacheEpochCurrent(accountEpoch)) return
      if (error instanceof AiConfigApiError && (error.status === 401 || error.status === 403)) {
        clearAiPageCache(userId)
        setConfigs([])
        setNeedLogin(true)
      } else {
        setListError(errorMessage(error))
      }
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    void loadConfigs()
  }, [cloudSession, userId])

  const save = async (input: AiConfigCreateInput | AiConfigUpdateInput) => {
    const token = await requireToken()
    if (editing) {
      await updateAiConfig(editing.id, input as AiConfigUpdateInput, token)
      onNotify('AI 服务已更新')
    } else {
      await createAiConfig(input as AiConfigCreateInput, token)
      onNotify('AI 服务已创建')
    }
    setEditing(undefined)
    await loadConfigs()
  }

  const fetchModels = async (id: string): Promise<AiModelOption[]> => {
    const token = await requireToken()
    return await listAiModels(id, token)
  }

  const runTest = async (config: AiConfigView) => {
    if (testingId) return
    setTestingId(config.id)
    setActionError('')
    try {
      const token = await requireToken()
      const result = await testAiConfig(config.id, token)
      if (!mountedRef.current) return
      const next: AiConfigView = {
        ...config,
        lastTestStatus: result.status,
        lastTestAt: new Date().toISOString(),
        lastTestError: result.error || null,
        lastTestLatencyMs: result.latencyMs,
      }
      setConfigs(current => current.map(item => item.id === config.id ? next : item))
      onNotify(result.ok ? `连接成功，返回 ${result.modelCount ?? 0} 个模型` : `连接失败：${result.error || '请检查服务配置'}`)
    } catch (error) {
      if (mountedRef.current) setActionError(errorMessage(error))
    } finally {
      if (mountedRef.current) setTestingId(null)
    }
  }

  const makeDefault = async (config: AiConfigView) => {
    if (defaultingId || config.isDefault) return
    setDefaultingId(config.id)
    setActionError('')
    try {
      const token = await requireToken()
      await setDefaultAiConfig(config.id, token)
      onNotify('默认 AI 服务已切换')
      await loadConfigs()
    } catch (error) {
      if (mountedRef.current) setActionError(errorMessage(error))
    } finally {
      if (mountedRef.current) setDefaultingId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      const token = await requireToken()
      const result = await deleteAiConfig(deleteTarget.id, token)
      setDeleteTarget(null)
      onNotify(result.warning || (result.defaultConfigId ? 'AI 服务已删除，默认服务已切换' : 'AI 服务已删除'))
      await loadConfigs()
    } catch (error) {
      setDeleteError(errorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  if (!cloudSession || !userId || needLogin) {
    return <div className="ai-settings ai-settings-login" data-ai-state="login">
      <div className="ai-login-icon"><Server size={20}/></div>
      <div><b>{needLogin ? '登录状态已失效' : '登录后可配置 AI 服务'}</b><small>API Key 只提交到同源服务端加密保存，不会写入浏览器存储。</small></div>
      <button type="button" className="primary-btn small" onClick={onLogin}>{needLogin ? '重新登录' : '登录账号'}</button>
      {needLogin && <button type="button" className="secondary-btn small" onClick={() => void loadConfigs()}>重试</button>}
    </div>
  }

  return <div className="ai-settings" data-ai-state={loading ? 'loading' : configs.length ? 'ready' : listError ? 'error' : 'empty'}>
    <div className="ai-settings-toolbar">
      <button type="button" className="primary-btn small" onClick={() => { setActionError(''); setEditing(null) }} data-ai-action="add"><Plus size={14}/> 新增服务</button>
      <button type="button" className="secondary-btn small" onClick={() => void loadConfigs()} disabled={loading} data-ai-action="refresh"><RefreshCw size={13} className={loading ? 'ai-spinner' : ''}/> 刷新</button>
      {userEmail && <span className="ai-account-hint">当前账号：{userEmail}</span>}
    </div>
    {listError && <div className="ai-list-error" role="alert" data-ai-list-error>
      <AlertTriangle size={14}/>
      <span>{listError}</span>
      <button type="button" className="text-btn" onClick={() => void loadConfigs()}>重试</button>
    </div>}
    {actionError && <div className="ai-list-error" role="alert" data-ai-action-error><AlertTriangle size={14}/><span>{actionError}</span></div>}
    {loading ? <div className="ai-loading"><Loader2 size={17} className="ai-spinner"/> 正在加载 AI 服务…</div> : configs.length === 0 ? (listError ? null : <EmptyState
      icon={<Server/>}
      title="还没有 AI 服务"
      desc="添加一个 OpenAI Compatible 服务，API Key 只在服务端加密保存。"
      action={<button type="button" className="primary-btn small" onClick={() => setEditing(null)}><Plus size={14}/> 新增服务</button>}
    />) : <div className="ai-service-list">
      {configs.map(config => <article className="ai-service-card" key={config.id} data-ai-config-id={config.id} data-ai-default={config.isDefault ? 'true' : 'false'}>
        <div className="ai-service-head">
          <div>
            <div className="ai-service-title"><b>{config.name}</b>{config.isDefault && <span className="ai-badge default"><Star size={10}/> 默认</span>}{!config.enabled && <span className="ai-badge disabled">已停用</span>}</div>
            <small>OpenAI Compatible · {baseHost(config.baseUrl)}</small>
          </div>
          <span className={`ai-test-status ${config.lastTestStatus}`} data-ai-test-status={config.lastTestStatus}>{testLabel(config)}</span>
        </div>
        <div className="ai-service-meta">
          <div><span>模型</span><b>{config.defaultModelId || '未设置'}</b></div>
          <div><span>API Key</span><b><KeyRound size={12}/> {config.hasKey ? `•••• ${config.keyLast4}` : '未保存'}</b></div>
          <div><span>最近测试</span><b>{formatTime(config.lastTestAt)}</b></div>
        </div>
        {config.lastTestError && <p className="ai-test-error" data-ai-test-error>{config.lastTestError}</p>}
        <div className="ai-service-actions">
          <button type="button" className="secondary-btn small" onClick={() => setEditing(config)} data-ai-action="edit"><Pencil size={13}/> 编辑</button>
          <button type="button" className="secondary-btn small" onClick={() => void runTest(config)} disabled={testingId === config.id} data-ai-action="test">
            {testingId === config.id ? <Loader2 size={13} className="ai-spinner"/> : <Zap size={13}/>} {testingId === config.id ? '测试中…' : '测试连接'}
          </button>
          <button type="button" className="secondary-btn small" onClick={() => void makeDefault(config)} disabled={defaultingId === config.id || config.isDefault || !config.enabled} data-ai-action="default">
            {defaultingId === config.id ? <Loader2 size={13} className="ai-spinner"/> : <Star size={13}/>} {config.isDefault ? '默认服务' : '设为默认'}
          </button>
          <button type="button" className="danger-text ai-delete-btn" onClick={() => { setDeleteError(''); setDeleteTarget(config) }} data-ai-action="delete"><Trash2 size={13}/> 删除</button>
        </div>
      </article>)}
    </div>}
    {editing !== undefined && <AiServiceModal
      key={editing?.id || 'new'}
      config={editing}
      onClose={() => setEditing(undefined)}
      onSave={save}
      onFetchModels={editing ? fetchModels : undefined}
    />}
    {deleteTarget && <Modal title="删除 AI 服务" onClose={() => !deleting && setDeleteTarget(null)}>
      <div className="form-stack">
        <div className="ai-delete-warning"><AlertTriangle size={17}/><div><b>{deleteTarget.name}</b><small>将删除服务配置和已保存的加密 Key，不会影响项目、任务或统计数据。</small></div></div>
        {deleteError && <div className="form-error" role="alert" data-ai-delete-error>{deleteError}</div>}
        <div className="modal-actions">
          <button type="button" className="secondary-btn" onClick={() => setDeleteTarget(null)} disabled={deleting}>取消</button>
          <button type="button" className="danger-btn" onClick={() => void confirmDelete()} disabled={deleting} data-ai-action="confirm-delete">
            {deleting ? <Loader2 size={14} className="ai-spinner"/> : <Trash2 size={14}/>} {deleting ? '删除中…' : '确认删除'}
          </button>
        </div>
      </div>
    </Modal>}
  </div>
}
