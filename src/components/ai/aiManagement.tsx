import { aiRequestJson } from '../../lib/ai/apiClient'
import { officialDeepSeek, rateFor } from '../../lib/ai/deepseekRates'
import { OfficialRatesPanel,costLabel,type RateStatus } from './officialRatesPanel'
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  AlertTriangle, BarChart3, CheckCircle2, ChevronRight, Loader2, Plus, RefreshCw,
  Settings2, Wallet,
} from 'lucide-react'
import { EmptyState, Modal, Select } from '../common'
import {
  AiConfigApiError, listAiConfigs, type AiConfigView,
} from '../../lib/ai/configApi'
import { AiApiError } from '../../lib/ai/apiClient'
import { formatAiCost, formatAiCostExact, formatAiPrice, formatAiTokens, formatAiUnknownCount } from '../../lib/ai/format'
import { createAiPrice, listAiPrices, updateAiPrice, type AiPriceCreateInput, type AiPriceUpdateInput, type AiPriceView } from '../../lib/ai/pricingApi'
import {
  createManualAiUsage, deleteManualAiUsage, getAiUsageOverview, listAiUsageEvents,
  type AiManualUsageInput, type AiUsageEventFilters,
} from '../../lib/ai/usageApi'
import { AI_USAGE_FEATURES, type AiFeature, type AiUsageEvent, type AiUsageOverview, type AiUsageStatus } from '../../lib/ai/types'
import { computeAiCost } from '../../lib/ai/cost'
import { resolvedTimeZone } from '../../lib/ai/usagePeriods'
import { demoConfigs, demoEvents, demoOverview, demoPrices } from '../../lib/ai/demo'
import { AiSettings } from './aiSettings'
import { beginAiConfigsLoad, clearAiPageCache, getAiCacheEpoch, getCachedAiConfigs, isAiCacheEpochCurrent, setCachedAiConfigsIfCurrent } from '../../lib/ai/aiPageCache'
import { AiTrendChart } from './aiTrendChart'
import { AiManagementMark } from './aiManagementMark'

const USAGE_FEATURE_LABELS: Record<string, string> = { query: '问答 / 查询', mutate: '操作候选' }
const usageFeatureOptions = AI_USAGE_FEATURES.map(value => <option key={value} value={value}>{USAGE_FEATURE_LABELS[value]}</option>)

interface AiAuthProps {
  userId: string | null
  userEmail: string | null
  cloudSession: boolean
  onLogin: () => void
  onNotify: (message: string) => void
  getAccessToken: () => Promise<string | null>
}

type AiTab = 'overview' | 'services' | 'pricing' | 'usage'
const TABS: Array<{ id: AiTab; label: string; icon: ReactNode }> = [
  { id: 'overview', label: '概览', icon: <BarChart3 size={14}/> },
  { id: 'services', label: '服务', icon: <Settings2 size={14}/> },
  { id: 'pricing', label: '价格', icon: <Wallet size={14}/> },
  { id: 'usage', label: '用量', icon: <ListIcon/> },
]

function ListIcon() {
  return <span className="ai-list-icon" aria-hidden="true">≡</span>
}

function errorText(error: unknown): string {
  if (error instanceof AiApiError || error instanceof AiConfigApiError) {
    if (error.code === 'missing_config') return 'AI 服务端配置不完整，请联系管理员检查服务端变量。'
    if (error.code === 'ai_keyring_unavailable') return 'AI 配置加密暂不可用，请联系管理员检查服务端密钥。'
    return error.message
  }
  return error instanceof Error ? error.message : '操作失败，请稍后重试'
}

function configLabel(config: AiConfigView): string {
  let host = config.baseUrl
  try { host = new URL(config.baseUrl).host } catch { /* keep raw */ }
  return `${config.name} · ${host}`
}

function dateTimeLocalValue(date = new Date()): string {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN')
}

function statsLimitText(value: number | undefined): string {
  return (value ?? 20_000).toLocaleString('en-US')
}

function sourceLabel(source: AiUsageEvent['usageSource']): string {
  if (source === 'manual') return '补记'
  if (source === 'provider') return '自动'
  if (source === 'estimated') return '估算'
  return '未知'
}

function AiDemoNotice({ reason }: { reason?: string }) {
  return <div className="ai-demo-notice" role="status"><span className="ai-demo-badge">演示数据</span><div><b>当前展示固定示例，不会写入真实数据库</b><small>{reason || 'AI 服务未连接或暂不可用。'} 登录并恢复 API 后会切换为真实数据；写操作已禁用。</small></div></div>
}

function AiDemoServices() {
  return <section className="panel settings-panel" data-ai-demo-services>
    <div className="panel-heading"><div><h3>AI 服务</h3><p>以下为演示配置，不会调用 Provider 或保存 Key。</p></div></div>
    <div className="ai-service-list">{demoConfigs.map(config => <article className="ai-service-card" key={config.id}><div className="ai-service-head"><div><div className="ai-service-title"><b>{config.name}</b>{config.isDefault && <span className="ai-badge default">默认</span>}</div><small>OpenAI Compatible · {config.baseUrl.replace('https://', '')}</small></div><span className="ai-test-status ok">演示</span></div><div className="ai-service-meta"><div><span>模型</span><b>{config.defaultModelId}</b></div><div><span>API Key</span><b>•••• demo</b></div><div><span>最近测试</span><b>演示数据</b></div></div><div className="ai-service-actions"><button type="button" className="secondary-btn small" disabled>编辑</button><button type="button" className="secondary-btn small" disabled>测试连接</button><button type="button" className="secondary-btn small" disabled>设为默认</button><button type="button" className="danger-text ai-delete-btn" disabled>删除</button></div></article>)}</div>
  </section>
}


export function AiManagementPage(props: AiAuthProps) {
  const { userId, cloudSession, onLogin, getAccessToken } = props
  const cachedConfigs = userId ? getCachedAiConfigs(userId) : null
  const [tab, setTab] = useState<AiTab>('overview')
  const [configs, setConfigs] = useState<AiConfigView[]>(cachedConfigs ?? [])
  const [configsLoading, setConfigsLoading] = useState(cachedConfigs === null)
  const [configsError, setConfigsError] = useState('')
  const [authExpired, setAuthExpired] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const loadSeqRef = useRef(0)

  const loadConfigs = async () => {
    if (!cloudSession || !userId) {
      setConfigs([])
      setConfigsLoading(false)
      setConfigsError('')
      clearAiPageCache()
      return
    }
    const hadCache = getCachedAiConfigs(userId) !== null
    const seq = ++loadSeqRef.current
    const epoch = beginAiConfigsLoad(userId)
    const accountEpoch = getAiCacheEpoch(userId)
    setConfigsLoading(!hadCache)
    setConfigsError('')
    try {
      const token = await getAccessToken()
      if (seq !== loadSeqRef.current || !isAiCacheEpochCurrent(accountEpoch)) return
      if (!token) {
        clearAiPageCache(userId)
        setConfigs([])
        setConfigsError('请先登录云端账号')
        setAuthExpired(true)
        return
      }
      const list = await listAiConfigs(token)
      if (seq !== loadSeqRef.current || !isAiCacheEpochCurrent(accountEpoch)) return
      setCachedAiConfigsIfCurrent(userId, list, epoch)
      setConfigs(list)
    } catch (error) {
      if (seq !== loadSeqRef.current || !isAiCacheEpochCurrent(accountEpoch)) return
      const expired = error instanceof AiConfigApiError && (error.status === 401 || error.status === 403)
      if (expired) {
        clearAiPageCache(userId)
        setConfigs([])
      }
      setConfigsError(errorText(error))
      setAuthExpired(expired)
    } finally {
      if (seq === loadSeqRef.current) setConfigsLoading(false)
    }
  }

  useEffect(() => { void loadConfigs() }, [cloudSession, userId])

  const demoFallback = !cloudSession || !userId || (Boolean(configsError) && !authExpired && configs.length === 0)
  const displayConfigs = demoFallback ? demoConfigs : configs
  const refresh = () => { setRefreshKey(value => value + 1); void loadConfigs() }

  return <div className="ai-page" data-ai-page>
    <div className="page-heading ai-page-heading"><div><div className="eyebrow">AI WORKSPACE</div><h1><span className="ai-page-title-mark"><AiManagementMark size={22}/></span>AI 管理</h1><p>服务配置、价格版本与用量费用。</p></div><div className="page-actions">{(!cloudSession || authExpired) && <button type="button" className="secondary-btn small" onClick={onLogin}>登录账号</button>}<button type="button" className="secondary-btn small" onClick={refresh} disabled={configsLoading}><RefreshCw size={14} className={configsLoading ? 'ai-spinner' : ''}/> 刷新</button></div></div>
    <div className="segmented ai-tabs" role="tablist" aria-label="AI 管理分区">
      {TABS.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)} data-ai-tab={item.id}>{item.icon} {item.label}</button>)}
    </div>
    {demoFallback && <AiDemoNotice reason={configsError || (!cloudSession ? '当前未登录云端账号。' : '配置读取失败。')}/>}
    {configsError && !demoFallback && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{configsError}</span></div>}
    {tab === 'overview' && <AiOverviewTab getAccessToken={getAccessToken} demo={demoFallback} refreshKey={refreshKey}/>}
    {tab === 'services' && (demoFallback ? <AiDemoServices/> : <section className="panel settings-panel"><div className="panel-heading"><div><h3>AI 服务</h3><p>配置 OpenAI Compatible 服务；API Key 只在服务端加密保存。</p></div></div><AiSettings {...props}/></section>)}
    {tab === 'pricing' && <AiPricingTab configs={displayConfigs} demo={demoFallback} refreshKey={refreshKey} getAccessToken={getAccessToken} onNotify={props.onNotify}/>}
    {tab === 'usage' && <AiUsageTab configs={displayConfigs} demo={demoFallback} refreshKey={refreshKey} getAccessToken={getAccessToken} onNotify={props.onNotify}/>}
  </div>
}

function AiOverviewTab({ getAccessToken, demo, refreshKey }: { getAccessToken: () => Promise<string | null>; demo: boolean; refreshKey: number }) {
  const [overview, setOverview] = useState<AiUsageOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [localDemo, setLocalDemo] = useState(false)
  const timezone = useMemo(() => resolvedTimeZone(), [])

  const load = async () => {
    if (demo) {
      setOverview(demoOverview)
      setLocalDemo(true)
      setError('')
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const token = await getAccessToken()
      if (!token) throw new Error('请先登录云端账号')
      setOverview(await getAiUsageOverview(timezone, token))
      setLocalDemo(false)
    } catch (caught) {
      setError(errorText(caught))
      if (!overview) {
        setOverview(demoOverview)
        setLocalDemo(true)
      }
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { void load() }, [demo, refreshKey])

  if (loading && !overview) return <div className="ai-loading"><Loader2 size={17} className="ai-spinner"/> 正在加载用量概览…</div>
  if (!overview) return null
  const periods = overview.periods
  const cards: Array<[string, AiUsageOverview['periods']['today']]> = [['今日', periods.today], ['本周', periods.week], ['本月', periods.month], ['累计', periods.all]]
  const totalRequests = periods.all.requests
  return <div className={`ai-overview ${localDemo ? "is-demo" : ""}`} data-ai-overview>
    {localDemo && !demo && <AiDemoNotice reason={error || '用量 API 暂不可用。'}/>}
    {error && !localDemo && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{error}</span><button type="button" className="text-btn" onClick={() => void load()}>重试</button></div>}
    {overview.statsLimited && <div className="ai-list-error" role="status"><AlertTriangle size={14}/><span>当前统计最多覆盖 {statsLimitText(overview.statsLimit)} 条记录，更早的记录未计入统计；用量明细不受影响。</span></div>}
    <div className="ai-usage-cards">{cards.map(([label, summary]) => <article className="panel ai-usage-card" key={label}>
      <span>{label}费用</span>
      <b>{formatAiCost(summary.knownCostCny)}</b>
      <small>{summary.requests} 次请求 · {formatAiTokens(summary.totalTokens)} Token</small>
      {summary.unknownUsageCount > 0 && <em>含 {summary.unknownUsageCount} 条未知 Token</em>}{summary.unknownCostCount > 0 && <em>含 {summary.unknownCostCount} 条未知费用</em>}
    </article>)}</div>
    {totalRequests === 0 ? <section className="panel"><EmptyState icon={<BarChart3/>} title="还没有用量记录" desc="自动 AI 调用尚未启用，也可以先手工补记一笔用量。" action={<span className="muted-label">在「用量」页补记</span>}/></section> : <>
      <section className="panel ai-trend-panel">
        <div className="panel-heading"><div><h3>最近 30 天费用</h3><p>已知费用；未知费用单独计数</p></div><span className="muted-label">{timezone}</span></div>
        <AiTrendChart trend={overview.trend} timezone={timezone}/>
        <p className="stats-note">当前周期按 {timezone} 时区统计；累计与明细直接基于原始记录。未知费用不按 0 计算。</p>
      </section>
      <div className="ai-breakdown-grid">
        {(['provider', 'model', 'feature'] as const).map(kind => <section className="panel ai-breakdown" key={kind}><div className="panel-heading"><div><h3>{kind === 'provider' ? 'Provider' : kind === 'model' ? '模型' : '功能'}</h3><p>累计费用与未知费用</p></div></div>{overview.breakdown[kind].length === 0 ? <p className="muted-paragraph">暂无数据</p> : overview.breakdown[kind].map(row => <div className="ai-breakdown-row" key={row.key}><span><b>{row.label}</b><small>{row.requests} 次 · {formatAiTokens(row.totalTokens)} Token</small></span><strong>{formatAiCost(row.knownCostCny)}</strong>{row.unknownCostCount > 0 && <em>{formatAiUnknownCount(row.unknownCostCount)}</em>}</div>)}</section>)}
      </div>
    </>}
    <p className="stats-note">此处费用为按价格快照估算的参考值，不是 Provider 账单。未知 Token 或价格不会按 0 计入。</p>
  </div>
}

function AiPricingTab({ configs, demo, refreshKey, getAccessToken, onNotify }: { configs: AiConfigView[]; demo: boolean; refreshKey: number; getAccessToken: () => Promise<string | null>; onNotify: (message: string) => void }) {
  const [configId, setConfigId] = useState('')
  const [prices, setPrices] = useState<AiPriceView[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [localDemo, setLocalDemo] = useState(demo)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<AiPriceView | null>(null)
  useEffect(() => {
    if (!configId && configs[0]) setConfigId(configs[0].id)
  }, [configs, configId])
  const config = configs.find(item => item.id === configId)
  const load = async () => {
    if (!configId) return
    if (demo) {
      setPrices(demoPrices.filter(item => item.providerConfigId === configId))
      setLocalDemo(true); setError(''); setLoading(false)
      return
    }
    setLoading(true); setError('')
    try {
      const token = await getAccessToken()
      if (!token) throw new Error('请先登录云端账号')
      setPrices(await listAiPrices(configId, token))
      setLocalDemo(false)
    } catch (caught) {
      setError(errorText(caught))
      if (prices.length === 0) {
        setPrices(demoPrices.filter(item => item.providerConfigId === configId))
        setLocalDemo(true)
      }
    } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [configId, demo, refreshKey])
  if (configs.length === 0) return <section className="panel"><EmptyState icon={<Wallet/>} title="还没有 AI 服务" desc="先在「服务」页添加 Provider 配置，再设置模型价格。" action={<span className="muted-label">前往服务页</span>}/></section>
  const readOnly = demo || localDemo
  return <section className="panel ai-pricing-panel" data-ai-pricing>
    {localDemo && !demo && <AiDemoNotice reason={error || '价格 API 暂不可用。'}/>}
    {error && !localDemo && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{error}</span><button type="button" className="text-btn" onClick={() => void load()}>重试</button></div>}
    <div className="panel-heading"><div><h3>模型价格</h3><p>仅支持 CNY；当前价格可直接编辑，编辑不影响历史用量的价格快照。</p></div><button type="button" className="primary-btn small" onClick={() => { setEditing(null); setAdding(true) }} disabled={!config || readOnly} title={readOnly ? '演示模式不支持新增价格' : undefined}><Plus size={14}/> 新增价格</button></div>
    <label className="ai-inline-select">Provider 配置<Select value={configId} onChange={e => { setConfigId(e.target.value); setEditing(null); setAdding(false) }}>{configs.map(item => <option key={item.id} value={item.id}>{configLabel(item)}</option>)}</Select></label>
    {config&&!readOnly&&officialDeepSeek(config.baseUrl)&&<OfficialRatesPanel key={config.id} id={config.id} getToken={getAccessToken}/>}
    {loading ? <div className="ai-loading"><Loader2 size={16} className="ai-spinner"/> 正在加载价格…</div> : error ? <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{error}</span><button type="button" className="text-btn" onClick={() => void load()}>重试</button></div> : prices.length === 0 ? <EmptyState icon={<Wallet/>} title="尚未添加手动价格" desc="为当前 Provider 的模型添加输入、输出 Token 单价。" action={<button type="button" className="primary-btn small" onClick={() => setAdding(true)}>添加价格</button>}/> : <div className="ai-price-list">{prices.map(price => <article className={`ai-price-card ${price.effectiveTo === null ? 'current' : ''}`} key={price.id}><div><b>{price.model}</b>{price.effectiveTo === null ? <span className="ai-badge default">当前</span> : <span className="ai-badge disabled">历史</span>}{price.effectiveTo === null && !readOnly && <button type="button" className="text-btn ai-price-edit" onClick={() => { setAdding(false); setEditing(price) }} data-ai-price-edit={price.id}>编辑</button>}<small>生效 {formatDateTime(price.effectiveFrom)}{price.effectiveTo ? ` · 截至 ${formatDateTime(price.effectiveTo)}` : ''}</small></div><dl><div><dt>输入 / 百万</dt><dd>{formatAiPrice(price.inputPricePerMillion)}</dd></div><div><dt>缓存输入 / 百万</dt><dd>{price.cachedInputPricePerMillion === null ? '未设置' : formatAiPrice(price.cachedInputPricePerMillion)}</dd></div><div><dt>输出 / 百万</dt><dd>{formatAiPrice(price.outputPricePerMillion)}</dd></div></dl><small className="ai-price-version">版本 {price.pricingVersion} · CNY</small></article>)}</div>}
    {adding && config && !readOnly && <AiPriceModal config={config} onClose={() => setAdding(false)} onSave={async (input) => { const token = await getAccessToken(); if (!token) throw new Error('请先登录云端账号'); await createAiPrice(input as AiPriceCreateInput, token); onNotify('模型价格已保存'); setAdding(false); await load() }}/>}
    {editing && config && !readOnly && <AiPriceModal config={config} price={editing} onClose={() => setEditing(null)} onSave={async (input) => { const token = await getAccessToken(); if (!token) throw new Error('请先登录云端账号'); await updateAiPrice(input as AiPriceUpdateInput, token); onNotify('当前价格已更新'); setEditing(null); await load() }}/>}
  </section>
}

function AiPriceModal({ config, price, onClose, onSave }: { config: AiConfigView; price?: AiPriceView; onClose: () => void; onSave: (input: AiPriceCreateInput | AiPriceUpdateInput) => Promise<void> }) {
  const editing = Boolean(price)
  const [model, setModel] = useState(price?.model ?? config.defaultModelId ?? '')
  const [inputPrice, setInputPrice] = useState(price ? String(price.inputPricePerMillion) : '')
  const [cachedPrice, setCachedPrice] = useState(price?.cachedInputPricePerMillion === null || price?.cachedInputPricePerMillion === undefined ? '' : String(price.cachedInputPricePerMillion))
  const [outputPrice, setOutputPrice] = useState(price ? String(price.outputPricePerMillion) : '')
  const [effectiveFrom, setEffectiveFrom] = useState(price ? price.effectiveFrom : dateTimeLocalValue())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('')
    if (!editing && !model.trim()) { setError('请填写模型 ID'); return }
    const input = Number(inputPrice); const output = Number(outputPrice)
    const cached = cachedPrice.trim() ? Number(cachedPrice) : null
    if (!Number.isFinite(input) || input < 0 || !Number.isFinite(output) || output < 0 || (cached !== null && (!Number.isFinite(cached) || cached < 0))) { setError('单价必须是非负数'); return }
    if (!editing) {
      const date = new Date(effectiveFrom)
      if (Number.isNaN(date.getTime())) { setError('生效时间无效'); return }
      setSaving(true)
      try {
        await onSave({ providerConfigId: config.id, model: model.trim(), currency: 'CNY', inputPricePerMillion: input, cachedInputPricePerMillion: cached, outputPricePerMillion: output, effectiveFrom: date.toISOString() })
      } catch (caught) { setError(errorText(caught)) } finally { setSaving(false) }
      return
    }
    setSaving(true)
    try {
      await onSave({ id: price!.id, inputPricePerMillion: input, cachedInputPricePerMillion: cached, outputPricePerMillion: output })
    } catch (caught) { setError(errorText(caught)) } finally { setSaving(false) }
  }
  return <Modal title={editing ? '编辑当前价格' : '新增模型价格'} onClose={onClose}><form className="form-stack ai-price-form" onSubmit={submit} data-ai-price-form>
    <div className="ai-form-context">Provider：<b>{configLabel(config)}</b></div>
    {editing ? <>
      <div className="ai-form-context">模型：<b>{price!.model}</b></div>
      <div className="ai-form-context">生效时间：<b>{formatDateTime(price!.effectiveFrom)}</b>（只读）</div>
      <div className="ai-form-note">修改只影响之后保存的用量记录；已保存记录的价格快照和金额保持不变。</div>
    </> : <>
      <label>模型 ID<input value={model} onChange={e => setModel(e.target.value)} maxLength={200} placeholder="例如 deepseek-chat" data-ai-price-model/></label>
      <label>生效时间<input type="datetime-local" value={effectiveFrom} onChange={e => setEffectiveFrom(e.target.value)} required/></label>
    </>}
    <div className="form-two"><label>输入单价（元 / 百万 Token）<input type="number" min="0" step="0.000001" value={inputPrice} onChange={e => setInputPrice(e.target.value)} required data-ai-price-input/></label><label>输出单价（元 / 百万 Token）<input type="number" min="0" step="0.000001" value={outputPrice} onChange={e => setOutputPrice(e.target.value)} required data-ai-price-output/></label></div>
    <label>缓存输入单价（可选，元 / 百万 Token）<input type="number" min="0" step="0.000001" value={cachedPrice} onChange={e => setCachedPrice(e.target.value)} data-ai-price-cached/></label>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>取消</button><button type="submit" className="primary-btn" disabled={saving} data-ai-price-save>{saving ? '保存中…' : editing ? '保存修改' : '保存价格'}</button></div>
  </form></Modal>
}

function filterDemoEvents(filters: AiUsageEventFilters): AiUsageEvent[] {
  return demoEvents.filter(event =>
    (!filters.providerConfigId || event.providerConfigId === filters.providerConfigId)
    && (!filters.model || event.model.toLowerCase().includes(filters.model.toLowerCase()))
    && (!filters.feature || event.feature === filters.feature),
  )
}

function AiUsageTab({ configs, demo, refreshKey, getAccessToken, onNotify }: { configs: AiConfigView[]; demo: boolean; refreshKey: number; getAccessToken: () => Promise<string | null>; onNotify: (message: string) => void }) {
  const [filters, setFilters] = useState<AiUsageEventFilters>({ limit: 50, offset: 0 })
  const [events, setEvents] = useState<AiUsageEvent[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [localDemo, setLocalDemo] = useState(demo)
  const [selected, setSelected] = useState<AiUsageEvent | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AiUsageEvent | null>(null)
  const [backfill, setBackfill] = useState(false)
  const [mobileFilters, setMobileFilters] = useState(false)
  const load = async (nextFilters = filters) => {
    if (demo) {
      setEvents(filterDemoEvents(nextFilters))
      setHasMore(false); setLocalDemo(true); setError(''); setLoading(false)
      return
    }
    setLoading(true); setError('')
    try {
      const token = await getAccessToken(); if (!token) throw new Error('请先登录云端账号')
      const result = await listAiUsageEvents(nextFilters, token)
      setEvents(current => (nextFilters.offset ?? 0) > 0 ? [...current, ...result.events] : result.events)
      setHasMore(result.hasMore)
      setLocalDemo(false)
    } catch (caught) {
      setError(errorText(caught))
      if (events.length === 0) {
        setEvents(filterDemoEvents(nextFilters))
        setHasMore(false); setLocalDemo(true)
      }
    } finally { setLoading(false) }
  }
  useEffect(() => { void load({ ...filters, offset: 0 }) }, [filters.providerConfigId, filters.model, filters.feature, demo, refreshKey])
  const updateFilter = (patch: Partial<AiUsageEventFilters>) => { setFilters(current => ({ ...current, ...patch, offset: 0 })) }
  const loadMore = () => { const next = { ...filters, offset: events.length }; setFilters(next); void load(next) }
  const readOnly = demo || localDemo
  return <section className="panel ai-usage-panel" data-ai-usage>
    {localDemo && !demo && <AiDemoNotice reason={error || '用量 API 暂不可用。'}/>}
    {error && !localDemo && <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{error}</span><button type="button" className="text-btn" onClick={() => void load({ ...filters, offset: 0 })}>重试</button></div>}
    <div className="panel-heading"><div><h3>用量明细</h3><p>最近 6 个月原始记录；未知 Token 或费用不会被当作 0。</p></div><button type="button" className="primary-btn small" onClick={() => setBackfill(true)} disabled={readOnly} title={readOnly ? '演示模式不支持补记' : undefined}><Plus size={14}/> 补记用量</button></div>
    <div className="ai-usage-filter-bar"><button type="button" className="secondary-btn small ai-mobile-filter-toggle" onClick={() => setMobileFilters(true)}>筛选</button><div className={`ai-usage-filters ${mobileFilters ? 'mobile-open' : ''}`}><label>Provider<Select value={filters.providerConfigId || ''} onChange={e => updateFilter({ providerConfigId: e.target.value || undefined, model: undefined })}><option value="">全部服务</option>{configs.map(config => <option key={config.id} value={config.id}>{configLabel(config)}</option>)}</Select></label><label>模型<input value={filters.model || ''} onChange={e => updateFilter({ model: e.target.value || undefined })} placeholder="全部模型"/></label><label>功能<Select value={filters.feature || ''} onChange={e => updateFilter({ feature: (e.target.value || '') as AiFeature | '' })}><option value="">全部功能</option>{usageFeatureOptions}</Select></label><button type="button" className="text-btn" onClick={() => updateFilter({ providerConfigId: undefined, model: undefined, feature: undefined })}>清除筛选</button></div></div>
    {loading && events.length === 0 ? <div className="ai-loading"><Loader2 size={16} className="ai-spinner"/> 正在加载用量…</div> : error ? <div className="ai-list-error" role="alert"><AlertTriangle size={14}/><span>{error}</span><button type="button" className="text-btn" onClick={() => void load({ ...filters, offset: 0 })}>重试</button></div> : events.length === 0 ? <EmptyState icon={<ListIcon/>} title="还没有用量记录" desc="自动 AI 调用尚未启用；可以手工补记一笔用于验证统计。" action={<button type="button" className="primary-btn small" onClick={() => setBackfill(true)}>补记用量</button>}/> : <>
      <div className="ai-usage-desktop"><table className="ai-usage-table"><thead><tr><th>时间</th><th>服务 / 模型</th><th>功能</th><th>状态</th><th>Token</th><th>费用</th><th>来源</th></tr></thead><tbody>{events.map(event => <tr key={event.id} data-ai-usage-event={event.id} onClick={() => setSelected(event)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') setSelected(event) }}><td>{formatDateTime(event.occurredAt)}</td><td><b>{event.providerName}</b><small>{event.model}</small></td><td>{event.feature}</td><td><span className={`ai-usage-status ${event.status}`}>{event.status}</span></td><td>{formatAiTokens(event.totalTokens)}</td><td>{formatAiCost(event.totalCostCny, { precise: true })}</td><td><span className="ai-source-badge">{sourceLabel(event.usageSource)}</span></td></tr>)}</tbody></table></div>
      <div className="ai-usage-mobile">{events.map(event => <button type="button" className="ai-usage-mobile-card" key={event.id} data-ai-usage-card={event.id} onClick={() => setSelected(event)}><span className="ai-usage-mobile-top"><b>{event.providerName} / {event.model}</b><small>{formatDateTime(event.occurredAt)}</small></span><span className="ai-usage-mobile-meta"><span>{event.feature} · {event.status}</span><b>{formatAiCost(event.totalCostCny, { precise: true })}</b></span><span className="ai-usage-mobile-meta"><span>{formatAiTokens(event.totalTokens)} Token</span><span className="ai-source-badge">{sourceLabel(event.usageSource)}</span></span></button>)}</div>
      {hasMore && <div className="ai-load-more"><button type="button" className="secondary-btn small" onClick={loadMore} disabled={loading}>{loading ? '加载中…' : '加载更多'}</button></div>}
    </>}
    {mobileFilters && <Modal title="筛选用量" onClose={() => setMobileFilters(false)}><div className="form-stack ai-usage-filter-form" data-ai-usage-filter-form><label>Provider<Select value={filters.providerConfigId || ''} onChange={e => updateFilter({ providerConfigId: e.target.value || undefined })}><option value="">全部服务</option>{configs.map(config => <option key={config.id} value={config.id}>{configLabel(config)}</option>)}</Select></label><label>模型<input value={filters.model || ''} onChange={e => updateFilter({ model: e.target.value || undefined })} placeholder="全部模型"/></label><label>功能<Select value={filters.feature || ''} onChange={e => updateFilter({ feature: (e.target.value || '') as AiFeature | '' })}><option value="">全部功能</option>{usageFeatureOptions}</Select></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => { updateFilter({ providerConfigId: undefined, model: undefined, feature: undefined }); setMobileFilters(false) }}>清除</button><button type="button" className="primary-btn" onClick={() => setMobileFilters(false)}>完成</button></div></div></Modal>}
    {selected && <AiUsageDrawer event={selected} onClose={() => setSelected(null)} onDelete={!readOnly && selected.usageSource === 'manual' ? () => setDeleteTarget(selected) : undefined}/>}
    {deleteTarget && <AiDeleteModal event={deleteTarget} onClose={() => setDeleteTarget(null)} onSave={async () => { const token = await getAccessToken(); if (!token) throw new Error('请先登录云端账号'); await deleteManualAiUsage(deleteTarget.id, token); onNotify('补记已删除'); setDeleteTarget(null); setSelected(null); await load({ ...filters, offset: 0 }) }}/>}
    {backfill && !readOnly && <AiBackfillModal configs={configs} getAccessToken={getAccessToken} onClose={() => setBackfill(false)} onSave={async (input) => { const token = await getAccessToken(); if (!token) throw new Error('请先登录云端账号'); const result = await createManualAiUsage(input, token); onNotify(result.duplicate ? '该补记已存在' : '用量已补记'); if (!result.duplicate) { setBackfill(false); await load({ ...filters, offset: 0 }) } }}/>}
  </section>
}

function AiUsageDrawer({ event, onClose, onDelete }: { event: AiUsageEvent; onClose: () => void; onDelete?: () => void }) {
  return <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <aside className="task-drawer ai-usage-drawer" role="dialog" data-ai-usage-drawer aria-modal="true" aria-label="AI 用量详情">
      <div className="drawer-top"><div className="drawer-breadcrumb">AI 用量 <ChevronRight size={13}/> 详情</div><button type="button" className="icon-btn" onClick={onClose} aria-label="关闭用量详情">×</button></div>
      <div className="drawer-content">
        <div className="drawer-label">用量记录</div>
        <h2>{event.providerName} · {event.model}</h2>
        <div className="ai-usage-detail-grid">
          <div><span>时间</span><b>{formatDateTime(event.occurredAt)}</b></div><div><span>状态</span><b>{event.status}</b></div><div><span>功能</span><b>{event.feature}</b></div><div><span>来源</span><b>{sourceLabel(event.usageSource)}</b></div>
          <div><span>输入 Token</span><b>{formatAiTokens(event.inputTokens)}</b></div><div><span>缓存输入</span><b>{formatAiTokens(event.cachedInputTokens)}</b></div><div><span>输出 Token</span><b>{formatAiTokens(event.outputTokens)}</b></div><div><span>总 Token</span><b>{formatAiTokens(event.totalTokens)}</b></div>
          <div><span>缓存命中 / 百万</span><b>{formatAiPrice(event.cachedInputPricePerMillion)}</b></div><div><span>输入单价 / 百万</span><b>{formatAiPrice(event.inputPricePerMillion)}</b></div><div><span>输出单价 / 百万</span><b>{formatAiPrice(event.outputPricePerMillion)}</b></div><div><span>总费用</span><b>{formatAiCostExact(event.totalCostCny)}</b></div><div><span>费用状态</span><b>{costLabel(event)}</b></div>
        </div>
        <p className="stats-note">费用为请求发生时价格快照的估算值，不是 Provider 账单。未知 Token 或价格不会按 0 计算。</p>
        <p className="stats-note">记录 ID：{event.requestId}</p>
        {onDelete && <div className="modal-actions"><button type="button" className="danger-text" onClick={onDelete} data-ai-delete>删除补记</button></div>}
      </div>
    </aside>
  </div>
}

function AiDeleteModal({ event, onClose, onSave }: { event: AiUsageEvent; onClose: () => void; onSave: () => Promise<void> }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const submit = async (form: FormEvent) => {
    form.preventDefault(); setError(''); setSaving(true)
    try { await onSave() } catch (caught) { setError(errorText(caught)) } finally { setSaving(false) }
  }
  return <Modal title="删除补记" onClose={onClose}><form className="form-stack" onSubmit={submit}>
    <div className="ai-delete-warning"><AlertTriangle size={17}/><div><b>{event.providerName} · {event.model}</b><small>{formatDateTime(event.occurredAt)} · {formatAiCost(event.totalCostCny, { precise: true })}。删除后记录和统计都会立即移除，无法恢复；自动记录不能删除。</small></div></div>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>取消</button><button type="submit" className="danger-btn" disabled={saving} data-ai-delete-confirm>{saving ? '删除中…' : '确认删除'}</button></div>
  </form></Modal>
}

interface BackfillPreview {
  ok: boolean
  text: string
  total?: number | null
  input?: number | null
  cached?: number | null
  output?: number | null
}

function AiBackfillModal({ configs, getAccessToken, onClose, onSave }: { configs: AiConfigView[]; getAccessToken: () => Promise<string | null>; onClose: () => void; onSave: (input: AiManualUsageInput) => Promise<void> }) {
  const first = configs.find(config => config.enabled) || configs[0]
  const [configId, setConfigId] = useState(first?.id || '')
  const [model, setModel] = useState(first?.defaultModelId || '')
  const [feature, setFeature] = useState<AiFeature>('query')
  const [status, setStatus] = useState<AiUsageStatus>('success')
  const [occurredAt, setOccurredAt] = useState(dateTimeLocalValue())
  const [inputTokens, setInputTokens] = useState('')
  const [cachedTokens, setCachedTokens] = useState('0')
  const [outputTokens, setOutputTokens] = useState('')
  const [latency, setLatency] = useState('')
  const [errorCode, setErrorCode] = useState('')
  const [prices, setPrices] = useState<AiPriceView[]>([])
  const [tariff,setTariff]=useState<RateStatus|null>(null)
  const [pricesLoading, setPricesLoading] = useState(false)
  const [pricesError, setPricesError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const requestId = useRef(crypto.randomUUID())
  const config = configs.find(item => item.id === configId)
  const numberOrNull = (value: string): number | null => value.trim() ? Number(value) : null
  useEffect(() => {
    let cancelled = false
    if (!configId) { setPrices([]); setPricesError(''); return }
    setTariff(null); setPricesLoading(true); setPricesError('')
    const run = async () => {
      try {
        const token = await getAccessToken(); if (!token) throw new Error('请先登录云端账号')
        const rows = await listAiPrices(configId, token)
        if(config&&officialDeepSeek(config.baseUrl)){
          const data=await aiRequestJson<RateStatus>('/rates',token,{},{
            method:'POST',body:JSON.stringify({id:configId})
          })
          if(!cancelled)setTariff(data)
        }
        if (!cancelled) setPrices(rows)
      } catch (caught) {
        if (!cancelled) { setPrices([]); setPricesError(errorText(caught)) }
      } finally {
        if (!cancelled) setPricesLoading(false)
      }
    }
    void run()
    return () => { cancelled = true }
  }, [configId])
  const occurredMs = useMemo(() => new Date(occurredAt).getTime(), [occurredAt])
  const matchedPrice = useMemo(() => {
    if (!Number.isFinite(occurredMs)) return null
    const wanted = model.trim()
    if(tariff&&tariff.mode!=='manual'){
      const edition=tariff.mode==='locked'?tariff.edition:tariff.history.find(row=>Date.parse(row.effective_at)<=occurredMs)
      const rate=edition&&Date.parse(edition.effective_at)<=occurredMs?rateFor(edition,wanted,occurredMs):null
      if(rate)return {inputPricePerMillion:rate.input,cachedInputPricePerMillion:rate.cached,outputPricePerMillion:rate.output}
    }
    return prices.find(price => price.providerConfigId === configId && price.model === wanted
      && Date.parse(price.effectiveFrom) <= occurredMs
      && (price.effectiveTo === null || Date.parse(price.effectiveTo) > occurredMs)) ?? null
  }, [prices, configId, model, occurredMs,tariff])
  const preview = useMemo<BackfillPreview>(() => {
    const input = numberOrNull(inputTokens)
    const cached = numberOrNull(cachedTokens)
    const output = numberOrNull(outputTokens)
    const invalid = [input, cached, output].some(value => value !== null && (!Number.isFinite(value) || !Number.isInteger(value) || value < 0))
    if (invalid) return { ok: false, text: 'Token 必须是非负整数。' }
    if (input === null || output === null) return { ok: false, text: '输入和输出 Token 都填写后才能计算金额；留空会记为未知。' }
    if (!Number.isFinite(occurredMs)) return { ok: false, text: '发生时间无效。' }
    if (pricesLoading) return { ok: false, text: '正在加载价格…' }
    if (pricesError) return { ok: false, text: '价格读取失败，保存后仍由服务端计算；当前无法预览金额。' }
    if (!matchedPrice) return { ok: false, text: '未找到该模型在此时间的有效价格，金额将记为未知。请先在「价格」页添加。' }
    if (cached === null) return { ok: false, text: '缓存 Token 留空会记为未知；无缓存请填 0。' }
    if (cached > input) return { ok: false, text: '缓存 Token 不能大于输入 Token。' }
    const cost = computeAiCost({ inputTokens: input, cachedInputTokens: cached, outputTokens: output, totalTokens: null }, matchedPrice)
    if (cost.costStatus !== 'estimated') return { ok: false, text: '当前 Token 或价格无法计算金额，将记为未知。' }
    return { ok: true, text: '', total: cost.totalCostCny, input: cost.inputCostCny, cached: cost.cachedInputCostCny, output: cost.outputCostCny }
  }, [inputTokens, cachedTokens, outputTokens, occurredMs, pricesLoading, pricesError, matchedPrice])
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('')
    if (!configId) { setError('请选择 Provider 配置'); return }
    if (!model.trim()) { setError('请填写模型 ID'); return }
    if (!preview.ok && /Token 必须|缓存 Token 不能大于/.test(preview.text)) { setError(preview.text); return }
    const date = new Date(occurredAt)
    if (Number.isNaN(date.getTime())) { setError('发生时间无效'); return }
    setSaving(true)
    try {
      await onSave({ requestId: requestId.current, providerConfigId: configId, model: model.trim(), feature, status, occurredAt: date.toISOString(), inputTokens: numberOrNull(inputTokens), cachedInputTokens: numberOrNull(cachedTokens), outputTokens: numberOrNull(outputTokens), totalTokens: null, latencyMs: numberOrNull(latency), errorCode: errorCode.trim() || null })
    } catch (caught) { setError(errorText(caught)) } finally { setSaving(false) }
  }
  return <Modal title="补记用量" onClose={onClose}><form className="form-stack ai-backfill-form" onSubmit={submit} data-ai-backfill>
    <div className="ai-form-note">补记只用于新增手工记录；费用由服务端按发生时间的价格快照计算，下面只是核对用预览。</div>
    <label>Provider 配置<Select value={configId} onChange={e => { setConfigId(e.target.value); const next = configs.find(item => item.id === e.target.value); setModel(next?.defaultModelId || '') }}>{configs.map(item => <option key={item.id} value={item.id}>{configLabel(item)}</option>)}</Select></label>
    <label>模型 ID<input value={model} onChange={e => setModel(e.target.value)} maxLength={200} data-ai-backfill-model/></label>
    <div className="form-two"><label>功能<Select value={feature} onChange={e => setFeature(e.target.value as AiFeature)}>{usageFeatureOptions}</Select></label><label>状态<Select value={status} onChange={e => setStatus(e.target.value as AiUsageStatus)}><option value="success">成功</option><option value="invalid_output">无效输出</option><option value="provider_error">Provider 错误</option><option value="timeout">超时</option></Select></label></div>
    <label>发生时间<input type="datetime-local" value={occurredAt} onChange={e => setOccurredAt(e.target.value)} required/></label>
    <div className="form-three"><label>输入 Token<input type="number" min="0" step="1" value={inputTokens} onChange={e => setInputTokens(e.target.value)} placeholder="未知可留空" data-ai-backfill-input/></label><label>缓存输入 Token<input type="number" min="0" step="1" value={cachedTokens} onChange={e => setCachedTokens(e.target.value)} placeholder="无缓存请填 0" data-ai-backfill-cached/></label><label>输出 Token<input type="number" min="0" step="1" value={outputTokens} onChange={e => setOutputTokens(e.target.value)} placeholder="未知可留空" data-ai-backfill-output/></label></div>
    <p className="ai-form-note">无缓存请填 0；留空表示未知，不会按 0 计算。</p>
    <div className={`ai-cost-preview ${preview.ok ? 'ok' : 'unknown'}`} data-ai-backfill-preview>
      <div className="ai-cost-preview-head"><span>预计费用</span><b>{preview.ok ? formatAiCostExact(preview.total) : '无法计算'}</b></div>
      {preview.ok ? <dl><div><dt>输入</dt><dd>{formatAiCostExact(preview.input)}</dd></div><div><dt>缓存输入</dt><dd>{formatAiCostExact(preview.cached)}</dd></div><div><dt>输出</dt><dd>{formatAiCostExact(preview.output)}</dd></div></dl> : <p>{preview.text}</p>}
    </div>
    <div className="form-two"><label>延迟（毫秒，可选）<input type="number" min="0" step="1" value={latency} onChange={e => setLatency(e.target.value)}/></label><label>错误码（可选）<input value={errorCode} onChange={e => setErrorCode(e.target.value)} maxLength={100}/></label></div>
    {config && <p className="ai-form-note">当前配置：{configLabel(config)}。未知 Token 或价格会显示为「未知」，不会按 0 计算。</p>}
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>取消</button><button type="submit" className="primary-btn" disabled={saving} data-ai-backfill-save>{saving ? '保存中…' : '确认补记'}</button></div>
  </form></Modal>
}
