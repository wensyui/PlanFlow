import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Priority } from '../types'
import { priorityLabel } from '../lib/plan'

export function NavButton({icon,label,active,collapsed,onClick,count}:{icon:ReactNode;label:string;active?:boolean;collapsed?:boolean;onClick:()=>void;count?:number}) {
  return <button className={`nav-item ${active?'active':''}`} data-nav={label} onClick={onClick} title={collapsed?label:undefined} aria-current={active?'page':undefined}>{icon}{!collapsed&&<><span>{label}</span>{count!==undefined&&<small>{count}</small>}</>}</button>
}

export function Metric({icon,label,value,hint,tone}:{icon:ReactNode;label:string;value:string;hint:string;tone:string}) {
  return <div className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div className="metric-copy"><span>{label}</span><b>{value}</b><small>{hint}</small></div></div>
}

export function Progress({value,color}:{value:number;color?:string}) {
  return <div className="progress-track" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}><div className="progress-fill" style={{width:`${value}%`,background:color||'var(--accent)'}}/></div>
}

export function PriorityDot({priority}:{priority:Priority}) {
  return <span className={`priority-dot ${priority}`} title={priorityLabel[priority]} aria-label={priorityLabel[priority]} role="img"/>
}

export function EmptyState({icon,title,desc,action}:{icon:ReactNode;title:string;desc:string;action?:ReactNode}) {
  return <div className="empty-state"><div className="empty-icon">{icon}</div><b>{title}</b><p>{desc}</p>{action}</div>
}

/**
 * Accessible modal: dialog semantics, Esc close, initial focus, focus trap and
 * focus restoration. Visual structure and class names stay unchanged.
 */
export function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const node = dialogRef.current
    const focusables = () => node
      ? Array.from(node.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      : []
    const first = node?.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select, button:not([data-modal-close])')
    ;(first || node)?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusables().filter(item => item.offsetParent !== null)
      if (items.length === 0) { event.preventDefault(); return }
      const active = document.activeElement as HTMLElement | null
      if (event.shiftKey && (active === items[0] || active === node)) {
        event.preventDefault(); items[items.length - 1].focus()
      } else if (!event.shiftKey && active === items[items.length - 1]) {
        event.preventDefault(); items[0].focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (previous?.isConnected) previous.focus()
    }
  }, [])

  return <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialogRef} tabIndex={-1}>
      <div className="modal-head"><h3 id={titleId}>{title}</h3><button type="button" className="icon-btn" onClick={onClose} data-modal-close aria-label="关闭弹窗"><X size={19}/></button></div>
      {children}
    </div>
  </div>
}

export function ConfirmDialog({title,message,confirmLabel,danger,onClose,onConfirm}:{title:string;message:string;confirmLabel:string;danger?:boolean;onClose:()=>void;onConfirm:()=>void}) {
  return <Modal title={title} onClose={onClose}><div className="form-stack"><p className="form-hint confirm-message">{message}</p><div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>取消</button><button type="button" className={danger?'danger-btn':'primary-btn'} onClick={onConfirm}>{confirmLabel}</button></div></div></Modal>
}
