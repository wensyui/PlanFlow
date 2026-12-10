import { useEffect, useState, type FormEvent } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import type { AiConfigCreateInput, AiConfigUpdateInput, AiConfigView, AiModelOption } from '../../lib/ai/configApi'
import { Modal } from '../common'

interface AiServiceModalProps {
  config: AiConfigView | null
  onClose: () => void
  onSave: (input: AiConfigCreateInput | AiConfigUpdateInput) => Promise<void>
  onFetchModels?: (id: string) => Promise<AiModelOption[]>
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请稍后重试'
}

export function AiServiceModal({ config, onClose, onSave, onFetchModels }: AiServiceModalProps) {
  const editing = Boolean(config)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [defaultModelId, setDefaultModelId] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [isDefault, setIsDefault] = useState(false)
  const [models, setModels] = useState<AiModelOption[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [modelsError, setModelsError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setName(config?.name || '')
    setBaseUrl(config?.baseUrl || '')
    setApiKey('')
    setDefaultModelId(config?.defaultModelId || '')
    setEnabled(config?.enabled ?? true)
    setIsDefault(false)
    setModels([])
    setModelsError('')
    setError('')
  }, [config])

  const fetchModels = async () => {
    if (!config || !onFetchModels || modelsLoading) return
    setModelsLoading(true)
    setModelsError('')
    try {
      const options = await onFetchModels(config.id)
      setModels(options)
      if (options.length === 0) setModelsError('服务未返回模型，仍可手动填写模型 ID。')
    } catch (caught) {
      setModelsError(errorMessage(caught))
    } finally {
      setModelsLoading(false)
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const safeName = name.trim()
    const safeUrl = baseUrl.trim()
    const safeModel = defaultModelId.trim()
    const safeKey = apiKey.trim()
    if (!safeName) { setError('请填写服务名称'); return }
    if (!/^https:\/\//i.test(safeUrl)) { setError('Base URL 必须使用 HTTPS'); return }
    if (!editing && !safeKey) { setError('新建服务必须填写 API Key'); return }
    setSaving(true)
    try {
      if (config) {
        const input: AiConfigUpdateInput = {
          name: safeName,
          baseUrl: safeUrl,
          defaultModelId: safeModel,
          enabled,
          ...(safeKey ? { apiKey: safeKey } : {}),
        }
        await onSave(input)
      } else {
        const input: AiConfigCreateInput = {
          name: safeName,
          protocol: 'openai_compatible',
          baseUrl: safeUrl,
          defaultModelId: safeModel,
          apiKey: safeKey,
          enabled,
          isDefault,
        }
        await onSave(input)
      }
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  return <Modal title={editing ? '编辑 AI 服务' : '新增 AI 服务'} onClose={onClose}>
    <form className="form-stack ai-service-form" onSubmit={submit} data-ai-service-modal>
      <label>服务名称
        <input value={name} onChange={e => setName(e.target.value)} maxLength={80} required data-ai-config-name placeholder="例如：我的 DeepSeek 兼容服务" />
      </label>
      <label>协议类型
        <div className="ai-protocol-static">OpenAI Compatible</div>
      </label>
      <label>API Base URL
        <input value={baseUrl} onChange={e => setBaseUrl(e.target.value)} maxLength={2048} required spellCheck={false} data-ai-base-url placeholder="https://api.example.com/v1" />
        <small>必须使用 HTTPS；服务端会做 SSRF 和地址安全校验。</small>
      </label>
      <label>API Key
        <input
          type="password"
          value={apiKey}
          onChange={e => setApiKey(e.target.value)}
          autoComplete="new-password"
          maxLength={4096}
          data-ai-key-input
          placeholder={editing ? '留空不修改已保存的 Key' : '必填；仅提交到服务端加密保存'}
        />
        <small>{editing ? '留空表示继续使用原 Key；不会回显明文。' : '只发送到同源服务端，不写入浏览器存储。'}</small>
      </label>
      <label>模型 ID
        <input value={defaultModelId} onChange={e => setDefaultModelId(e.target.value)} maxLength={200} data-ai-model-input placeholder="例如：deepseek-chat" />
        <small>{editing ? '可手动填写，或获取该服务返回的模型列表。' : '下拉模型列表需要先保存服务；现在可直接手动填写。'}</small>
      </label>
      {editing && <div className="ai-model-picker">
        <button type="button" className="secondary-btn small" onClick={() => void fetchModels()} disabled={modelsLoading} data-ai-action="models">
          {modelsLoading ? <Loader2 size={13} className="ai-spinner" /> : <RefreshCw size={13} />}
          {modelsLoading ? '获取中…' : '获取模型列表'}
        </button>
        {modelsError && <p className="ai-inline-error" role="alert">{modelsError}</p>}
        {models.length > 0 && <div className="ai-model-options" role="listbox" aria-label="可用模型">
          {models.map(model => <button
            key={model.id}
            type="button"
            role="option"
            aria-selected={model.id === defaultModelId}
            className={`ai-model-option ${model.id === defaultModelId ? 'selected' : ''}`}
            onClick={() => setDefaultModelId(model.id)}
            data-ai-model-option={model.id}
          >
            <span>{model.id}</span>
            {model.name && model.name !== model.id && <small>{model.name}</small>}
            {model.id === defaultModelId && <CheckCircle2 size={12}/>}
          </button>)}
        </div>}
      </div>}
      <div className="ai-check-row" data-ai-checks>
        <label className="check-row"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)}/><span className="custom-check"/><span>启用此服务</span></label>
        {!editing && <label className="check-row"><input type="checkbox" checked={isDefault} onChange={e => setIsDefault(e.target.checked)} data-ai-default-flag/><span className="custom-check"/><span>设为默认服务</span></label>}
      </div>
      {error && <div className="form-error" role="alert" data-ai-form-error>{error}</div>}
      <div className="modal-actions">
        <button type="button" className="secondary-btn" onClick={onClose} disabled={saving} data-ai-action="cancel">取消</button>
        <button type="submit" className="primary-btn" disabled={saving} data-ai-action="save">
          {saving ? <Loader2 size={14} className="ai-spinner"/> : <CheckCircle2 size={14}/>}
          {saving ? '保存中…' : '保存'}
        </button>
      </div>
      <p className="ai-form-note"><AlertTriangle size={12}/> API Key 只用于服务端请求模型服务，不会显示在配置列表或浏览器存储中。</p>
    </form>
  </Modal>
}
