import { ReminderPreview } from './reminderSettings'
import type { Project } from '../types'
import type { ReminderReceipt } from '../lib/webPush'
import { useEffect, useState } from 'react'
import { AlertTriangle, Bell, BellOff, CheckCircle2, Loader2 } from 'lucide-react'
import {
  PUSH_CONSENT_VERSION, SEPARATE_PUSH_CONSENT,
  getBrowserPushSubscription,
  getBrowserPushSubscriptionState,
  getPushPermission,
  isPushSupported,
  readPushOwner,
  rememberPushOwner,
  releaseBrowserPush,
  subscribeBrowserPush,
  type PushPermission,
} from '../lib/webPush'
import { removePushSubscription, getPushSubscriptionStatus, sendTestPush, submitPushSubscription } from '../lib/pushApi'

type WebPushPhase = 'checking' | 'login' | 'unconfigured' | 'unsupported' | 'denied' | 'ready' | 'subscribed' | 'saving' | 'error'

interface WebPushSettingsProps {
  projects: Project[]
  today: string
  minute: string
  userId: string | null
  userEmail: string | null
  cloudSession: boolean
  onLogin: () => void
  onNotify: (message: string) => void
  getAccessToken: () => Promise<string | null>
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function phaseText(phase: WebPushPhase, permission: PushPermission): string {
  if (phase === 'login') return '登录云端账号后可开启；同类浏览器在同一时区默认只提醒一次。'
  if (phase === 'unconfigured') return 'P1-1 服务端尚未配置 VAPID 公钥，当前继续使用站内提醒。'
  if (phase === 'unsupported') return '当前浏览器或页面不支持 Web Push；站内提醒仍可用。'
  if (phase === 'denied') return '通知权限已被拒绝，请在浏览器站点设置中重新允许；站内提醒仍可用。'
  if (phase === 'checking') return '正在检查当前设备的通知状态…'
  if (phase === 'saving') return '正在更新订阅…'
  if (phase === 'subscribed') return '已开启，按下方偏好和各项打卡设置提醒。'
  if (phase === 'error') return '系统通知连接失败，站内提醒仍可用。'
  if (permission === 'denied') return '通知权限已被拒绝；站内提醒仍可用。'
  return '未开启，当前只显示站内提醒。'
}

function phaseIcon(phase: WebPushPhase) {
  if (phase === 'checking' || phase === 'saving') return <Loader2 size={18} className="web-push-spinner"/>
  if (phase === 'subscribed') return <CheckCircle2 size={18}/>
  if (phase === 'denied' || phase === 'error' || phase === 'unconfigured') return <AlertTriangle size={18}/>
  if (phase === 'unsupported') return <BellOff size={18}/>
  return <Bell size={18}/>
}

export function WebPushSettings({projects,today,minute,userId,userEmail,cloudSession,onLogin,onNotify,getAccessToken}:WebPushSettingsProps) {
  const publicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() || ''
  const [phase, setPhase] = useState<WebPushPhase>('checking')
  const [message, setMessage] = useState('')
  const [receipts,setReceipts] = useState<ReminderReceipt[]>()
  const [grouped, setGrouped] = useState(false)
  const [testLoading, setTestLoading] = useState(false)
  const [testMessage, setTestMessage] = useState('')
  const permission = getPushPermission()

  useEffect(() => {
    let cancelled = false
    setReceipts(undefined)
    setGrouped(false)
    if (!cloudSession || !userId) {
      setPhase('login')
      setMessage('')
      return
    }
    if (!publicKey) {
      setPhase('unconfigured')
      setMessage('')
      return
    }
    if (!isPushSupported()) {
      setPhase('unsupported')
      setMessage('')
      return
    }
    if (permission === 'denied') {
      setPhase('denied')
      setMessage('')
      return
    }
    setPhase('checking')
    setMessage('')
    void (async () => {
      try {
        const state = await getBrowserPushSubscriptionState(publicKey)
        if (cancelled) return
        if (!state.subscription) {
          setPhase('ready')
          return
        }
        const owner = readPushOwner()
        if (owner && owner !== userId) {
          const released = await releaseBrowserPush(owner)
          if (!cancelled) setPhase(released.error ? 'error' : 'ready')
          if (released.error && !cancelled) setMessage(released.error)
          return
        }
        if (!state.matchesVapidKey) {
          setPhase('ready')
          setMessage('通知密钥已更新，请重新开启系统通知')
          return
        }
        const token = await getAccessToken()
        if (!token) {
          setPhase('login')
          setMessage('登录状态已失效，请重新登录')
          return
        }
        try {
          const serverStatus = await getPushSubscriptionStatus(state.subscription.endpoint, token)
          if (cancelled) return
          setReceipts(serverStatus.receipts)
          if (!serverStatus.configured) {
            setPhase('error')
            setMessage('服务端通知配置不可用，请稍后重试')
            return
          }
          if (serverStatus.current?.grouped) {
            setGrouped(true)
            setMessage('此订阅已合并，提醒发往最近有效的同类浏览器。若这是另一台设备，可单独开启。')
          }
          if (!serverStatus.current?.present || !serverStatus.current.enabled) {
            setPhase('ready')
            setMessage('服务端订阅不存在或已停用，请重新开启系统通知')
            return
          }
        } catch {
          if (cancelled) return
          setPhase('error')
          setMessage('无法确认服务端订阅状态，请重试或重新开启系统通知')
          return
        }
        rememberPushOwner(userId)
        setPhase('subscribed')
      } catch (error) {
        if (!cancelled) {
          setPhase('error')
          setMessage(errorMessage(error))
        }
      }
    })()
    return () => { cancelled = true }
  }, [cloudSession, userId, publicKey, permission])

  const disable = async () => {
    setPhase('saving')
    setMessage('')
    let cleanupError = ''
    try {
      const token = await getAccessToken()
      const existing = await getBrowserPushSubscription()
      if (existing && token) {
        try {
          await removePushSubscription(existing.endpoint, token)
        } catch (error) {
          cleanupError = errorMessage(error)
        }
      }
      const released = await releaseBrowserPush(userId || '')
      if (released.error) {
        setPhase('error')
        setMessage(released.error)
        onNotify(`本机退订失败：${released.error}`)
        return
      }
      setGrouped(false)
      setPhase('ready')
      if (cleanupError) onNotify(`本机已退订；服务端订阅清理失败：${cleanupError}`)
      else onNotify('系统通知已关闭')
    } catch (error) {
      setPhase('error')
      setMessage(errorMessage(error))
      onNotify(`关闭系统通知失败：${errorMessage(error)}`)
    }
  }

  const enable = async (separate = false) => {
    setPhase('saving')
    setMessage('')
    try {
      let currentPermission = getPushPermission()
      if (currentPermission === 'denied') {
        setPhase('denied')
        return
      }
      if (currentPermission !== 'granted') {
        currentPermission = await Notification.requestPermission()
      }
      if (currentPermission !== 'granted') {
        setPhase(currentPermission === 'denied' ? 'denied' : 'ready')
        setMessage('未授予通知权限；站内提醒仍可用。')
        return
      }
      const token = await getAccessToken()
      if (!token) {
        setPhase('login')
        onNotify('请先登录云端账号再开启系统通知')
        return
      }
      const subscription = await subscribeBrowserPush(publicKey)
      try {
        await submitPushSubscription({
          subscription,
          vapidPublicKey: publicKey,
          userAgent: navigator.userAgent,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          consentVersion: separate ? SEPARATE_PUSH_CONSENT : PUSH_CONSENT_VERSION,
        }, token)
      } catch (error) {
        if (grouped) throw error
        // Remove this browser's endpoint from the server if the write partially
        // succeeded, then drop the local subscription so the UI cannot show
        // "enabled" after a failed sync.
        await removePushSubscription(subscription.endpoint, token).catch(() => undefined)
        await releaseBrowserPush(userId || '')
        throw error
      }
      rememberPushOwner(userId || '')
      setPhase('subscribed')
      setGrouped(false)
      onNotify('系统通知已开启')
    } catch (error) {
      setPhase('error')
      setMessage(errorMessage(error))
      onNotify(`系统通知开启失败：${errorMessage(error)}`)
    }
  }

  async function testNotification() {
    if (testLoading) return
    setTestLoading(true)
    setTestMessage('')
    try {
      const token = await getAccessToken()
      if (!token) throw new Error('登录状态已失效，请重新登录后再试。')
      const existing = await getBrowserPushSubscription()
      if (!existing) throw new Error('当前浏览器没有可测试的 Push 订阅，请重新开启系统通知。')
      const result = await sendTestPush(existing.endpoint, token)
      if (result.ok) setTestMessage('测试通知已提交，请检查当前设备的系统通知')
      else if (result.invalid) setTestMessage('当前设备订阅已失效，请关闭后重新开启系统通知')
      else setTestMessage(`测试通知发送失败（HTTP ${result.status}），请检查网络或订阅状态`)
    } catch (error) {
      setTestMessage(errorMessage(error))
    } finally {
      setTestLoading(false)
    }
  }

  const toggle = () => {
    if (phase === 'login') {
      onLogin()
      return
    }
    if (phase === 'unconfigured' || phase === 'unsupported' || phase === 'denied' || phase === 'checking' || phase === 'saving') return
    if (phase === 'subscribed') void disable()
    else void enable()
  }

  useEffect(() => {
    const onResubscribed = () => setPhase('subscribed')
    window.addEventListener('planflow:push-resubscribed', onResubscribed)
    return () => window.removeEventListener('planflow:push-resubscribed', onResubscribed)
  }, [])

  const disabled = phase === 'checking' || phase === 'saving' || phase === 'unconfigured' || phase === 'unsupported' || phase === 'denied'
  const label = phase === 'subscribed' ? '关闭系统通知' : phase === 'login' ? '登录账号' : phase === 'error' ? '重试' : '开启系统通知'

  return <div className="web-push-setting" data-web-push-state={phase} aria-live="polite">
    <div className="setting-row web-push-row">
      <div className="setting-icon">{phaseIcon(phase)}</div>
      <div>
        <b>系统通知</b>
        <small>{grouped && phase === 'subscribed' ? '' : phaseText(phase, permission)}{message ? ` ${message}` : ''}</small>
        {userEmail && <small>当前账号：{userEmail} · 每个浏览器单独订阅</small>}
      </div>
      <button
        type="button"
        className={phase === 'subscribed' ? 'secondary-btn small' : 'primary-btn small'}
        onClick={toggle}
        disabled={disabled}
        data-web-push-action={phase === 'subscribed' ? 'disable' : 'enable'}
      >
        {phase === 'checking' || phase === 'saving' ? <Loader2 size={14} className="web-push-spinner"/> : null}
        {label}
      </button>
    </div>
    {phase === 'subscribed' && grouped && <div className="web-push-test"><button type="button" className="secondary-btn small" onClick={()=>void enable()}>改由此浏览器接收</button><button type="button" className="secondary-btn small" onClick={()=>void enable(true)}>在此设备单独开启</button></div>}
    {phase === 'subscribed' && !grouped && <div className="web-push-test">
      <button type="button" className="secondary-btn small" onClick={() => { void testNotification() }} disabled={testLoading} data-web-push-test>
        {testLoading ? '正在发送…' : '发送测试通知'}
      </button>
      {testMessage && <small>{testMessage}</small>}
    </div>}
    <ReminderPreview projects={projects} today={today} minute={minute} receipts={phase==='subscribed' && !grouped ? receipts : undefined}/>
    <p className="web-push-note">关闭系统通知只影响当前设备，站内提醒始终保留。需要 HTTPS 和已安装/已激活的 PWA。</p>
  </div>
}
